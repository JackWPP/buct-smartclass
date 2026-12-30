#!/usr/bin/env node
// Read-only release preflight: validates version consistency and computes the
// release asset manifest from the checked-out repository configuration.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SEMVER_PATTERN = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;
const TAG_PATTERN = /^v\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/;

function usage() {
  return [
    'Usage: node scripts/release-preflight.mjs [options]',
    '',
    'Options:',
    '  --tag <vX.Y.Z>         Validate this release tag (default: v<desktop/package.json version>)',
    '  --json                 Print a machine-readable manifest to stdout',
    '  --notes-out <file>     Also write the resolved release notes body to <file>',
    '  -h, --help             Show this help',
    '',
    'This script only reads repository files. It never edits package manifests,',
    'CHANGELOG.md, or release notes.',
  ].join('\n');
}

function parseArgs(argv) {
  const options = { tag: null, json: false, requireInstaller: false, notesOut: null, help: false };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--json') options.json = true;
    else if (arg === '-h' || arg === '--help') options.help = true;
    else if (arg === '--tag') {
      index += 1;
      if (index >= argv.length || !argv[index] || argv[index].startsWith('--')) {
        throw new Error('--tag requires a value such as v0.5.0');
      }
      options.tag = argv[index];
    } else if (arg.startsWith('--tag=')) {
      options.tag = arg.slice('--tag='.length);
      if (!options.tag) throw new Error('--tag requires a non-empty value');
    } else if (arg === '--notes-out') {
      index += 1;
      if (index >= argv.length || !argv[index] || argv[index].startsWith('--')) {
        throw new Error('--notes-out requires a file path');
      }
      options.notesOut = argv[index];
    } else if (arg.startsWith('--notes-out=')) {
      options.notesOut = arg.slice('--notes-out='.length);
      if (!options.notesOut) throw new Error('--notes-out requires a non-empty value');
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return options;
}

function readRepoFile(relativePath) {
  return readFileSync(path.join(repoRoot, relativePath), 'utf8').replace(/^\uFEFF/, '');
}

function firstString(...values) {
  return values.find((value) => typeof value === 'string' && value.trim() !== '');
}

function parsePyproject(text) {
  const result = {};
  let section = '';
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    const header = /^\[([^\]]+)\]\s*(?:#.*)?$/.exec(line);
    if (header) {
      section = header[1].trim();
      continue;
    }
    if (section !== 'project') continue;
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (!pair) continue;
    const key = pair[1];
    const value = pair[2] ?? pair[3];
    if (key === 'name' || key === 'version') {
      if (key in result && result[key] !== value) {
        throw new Error(`pyproject.toml [project].${key} 出现多个不同值`);
      }
      result[key] = value;
    }
  }
  return result;
}

function parseUvLockPackageVersion(text, packageName) {
  const packages = [];
  let current = null;
  let inPackage = false;
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim();
    if (!line || line.startsWith('#')) continue;
    if (line === '[[package]]') {
      current = {};
      packages.push(current);
      inPackage = true;
      continue;
    }
    if (/^\[/.test(line)) {
      inPackage = false;
      continue;
    }
    if (!inPackage || !current) continue;
    const pair = /^([A-Za-z0-9_-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')\s*(?:#.*)?$/.exec(line);
    if (!pair) continue;
    const key = pair[1];
    const value = pair[2] ?? pair[3];
    if (key === 'name' || key === 'version') current[key] = value;
  }
  const matches = packages.filter((entry) => entry.name === packageName);
  if (matches.length === 0) return null;
  const versions = [...new Set(matches.map((entry) => entry.version).filter(Boolean))];
  if (versions.length !== 1) {
    throw new Error(`uv.lock 中包 ${packageName} 的 version 数量异常（找到 ${versions.length} 个）`);
  }
  return versions[0];
}

function changelogHeadings(lines) {
  const headings = [];
  for (let index = 0; index < lines.length; index += 1) {
    if (!/^##\s+\[/.test(lines[index])) continue;
    const heading = /^##\s+\[([^\]]+)\]/.exec(lines[index]);
    headings.push({ index, version: heading ? heading[1].trim() : '' });
  }
  return headings;
}

function extractChangelogSection(text, version) {
  const lines = text.split(/\r?\n/);
  const headings = changelogHeadings(lines);
  const matches = headings.filter((heading) => heading.version === version || heading.version === `v${version}`);
  if (matches.length === 0) return null;
  if (matches.length > 1) {
    throw new Error(`CHANGELOG.md 中版本 ${version} 的标题出现多次，无法确定发布说明`);
  }
  const nextHeading = headings.find((heading) => heading.index > matches[0].index);
  const markdown = lines
    .slice(matches[0].index + 1, nextHeading ? nextHeading.index : lines.length)
    .join('\n')
    .trim();
  return { source: `CHANGELOG.md#${version}`, markdown };
}

function expandTemplate(template, variables) {
  return template.replace(/\$\{([^}]+)\}/g, (_, key) => {
    if (!(key in variables)) throw new Error(`artifactName 使用了不支持的占位符 \${${key}}`);
    return String(variables[key]);
  });
}

function safeFilename(name, label) {
  if (typeof name !== 'string' || !name.trim()) throw new Error(`${label} 为空`);
  if (name !== name.trim()) throw new Error(`${label} 含首尾空白：${JSON.stringify(name)}`);
  if (/[\\/]/.test(name) || name === '.' || name === '..' || name.includes('\0')) {
    throw new Error(`${label} 必须是单个安全文件名，不能包含目录：${name}`);
  }
  if (name.includes('${')) throw new Error(`${label} 仍有未展开的占位符：${name}`);
  return name;
}

function assertUniqueNames(names) {
  const seen = new Set();
  for (const name of names) {
    if (seen.has(name)) throw new Error(`发布资产文件名冲突：${name}`);
    seen.add(name);
  }
}

function buildManifest({ pkg, project, tag, version, notes, sources, requireInstaller, warnings }) {
  const build = pkg.build;
  if (!build || typeof build !== 'object') throw new Error('desktop/package.json 缺少 build 配置');
  const productName = firstString(build.productName, pkg.productName, pkg.name);
  if (!productName) throw new Error('无法从 desktop/package.json 确定 productName');
  const winExecutableName = firstString(build.win?.executableName) || productName.replace(/\s+/g, '-');
  const outputSetting = firstString(build.directories?.output) || 'dist';
  const desktopAbs = path.join(repoRoot, 'desktop');
  const outputAbs = path.resolve(desktopAbs, outputSetting);
  const outputRel = path.relative(repoRoot, outputAbs).split(path.sep).join('/');
  if (!outputRel || outputRel === '.' || outputRel.startsWith('..') || path.isAbsolute(outputRel)) {
    throw new Error(`directories.output 必须指向仓库内部目录，当前为：${outputSetting}`);
  }

  const baseVars = { version, productName, name: pkg.name || productName, winExecutableName, arch: 'x64' };
  const expand = (template, vars) => safeFilename(expandTemplate(template, vars), 'artifactName');
  const zipName = expand(firstString(build.win?.artifactName) || `${winExecutableName}-${version}-win-x64.\${ext}`, { ...baseVars, ext: 'zip' });
  const installerName = expand(firstString(build.nsis?.artifactName, build.win?.artifactName) || `${winExecutableName}-${version}-win-x64-setup.\${ext}`, { ...baseVars, ext: 'exe' });
  const portableName = expand(firstString(build.portable?.artifactName) || `${winExecutableName}-${version}-portable.\${ext}`, { ...baseVars, ext: 'exe' });
  if (build.portable?.unpackDirName !== true) throw new Error('portable.unpackDirName 必须为 true：electron-builder 26.18.0 会省略 UNPACK_DIR_NAME，使用每次启动唯一的 $PLUGINSDIR；false 会生成固定目录名');

  const macBuild = build.mac;
  if (!macBuild || typeof macBuild !== 'object') throw new Error('desktop/package.json 缺少 build.mac 配置');
  if (!existsSync(path.join(repoRoot, 'scripts/fetch-mac-media-tools.sh'))) {
    throw new Error('缺少 macOS 媒体工具拉取脚本：scripts/fetch-mac-media-tools.sh');
  }
  const macBaseVars = { version, productName, name: pkg.name || productName, arch: 'arm64' };
  const macDmgName = expand(firstString(macBuild.artifactName) || `BUCT-SmartClass-${version}-macOS-\${arch}.\${ext}`, { ...macBaseVars, ext: 'dmg' });
  const macZipName = expand(firstString(macBuild.artifactName) || `BUCT-SmartClass-${version}-macOS-\${arch}.\${ext}`, { ...macBaseVars, ext: 'zip' });

  if (!project.name) throw new Error('pyproject.toml [project].name 缺失，无法推算 Python 资产名');
  const normalizedProjectName = project.name.toLowerCase().replace(/[-_.]+/g, '_');
  const wheelName = safeFilename(`${normalizedProjectName}-${version}-py3-none-any.whl`, 'wheel 文件名');
  const sdistName = safeFilename(`${normalizedProjectName}-${version}.tar.gz`, 'sdist 文件名');

  const checksumName = `SHA256SUMS_v${version}.txt`;

  const legal = [
    { id: 'license', sourcePath: 'LICENSE', name: 'LICENSE' },
    { id: 'third-party-notices', sourcePath: 'THIRD_PARTY_NOTICES.md', name: 'THIRD_PARTY_NOTICES.md' },
    { id: 'ffmpeg-gpl-license', sourcePath: 'third_party/licenses/ffmpeg-GPL-3.0.txt', name: 'ffmpeg-GPL-3.0.txt' },
  ];
  for (const entry of legal) {
    if (!existsSync(path.join(repoRoot, entry.sourcePath))) {
      throw new Error(`缺少许可证/声明文件：${entry.sourcePath}`);
    }
  }

  const assets = [
    { id: 'windows-installer', platform: 'windows', kind: 'primary', name: installerName, buildPath: `${outputRel}/${installerName}` },
    { id: 'windows-portable', platform: 'windows', kind: 'primary', name: portableName, buildPath: `${outputRel}/${portableName}` },
    { id: 'windows-zip', platform: 'windows', kind: 'fallback', name: zipName, buildPath: `${outputRel}/${zipName}` },
    { id: 'windows-installer-sha256', platform: 'windows', kind: 'checksum', name: `${installerName}.sha256`, buildPath: `${outputRel}/${installerName}.sha256` },
    { id: 'windows-portable-sha256', platform: 'windows', kind: 'checksum', name: `${portableName}.sha256`, buildPath: `${outputRel}/${portableName}.sha256` },
    { id: 'windows-zip-sha256', platform: 'windows', kind: 'checksum', name: `${zipName}.sha256`, buildPath: `${outputRel}/${zipName}.sha256` },
    { id: 'macos-dmg', platform: 'macos', kind: 'primary', name: macDmgName, buildPath: `${outputRel}/${macDmgName}` },
    { id: 'macos-zip', platform: 'macos', kind: 'fallback', name: macZipName, buildPath: `${outputRel}/${macZipName}` },
    { id: 'macos-dmg-sha256', platform: 'macos', kind: 'checksum', name: `${macDmgName}.sha256`, buildPath: `${outputRel}/${macDmgName}.sha256` },
    { id: 'macos-zip-sha256', platform: 'macos', kind: 'checksum', name: `${macZipName}.sha256`, buildPath: `${outputRel}/${macZipName}.sha256` },
    { id: 'python-wheel', platform: 'python', kind: 'primary', name: wheelName, buildPath: `${outputRel}/${wheelName}` },
    { id: 'python-sdist', platform: 'python', kind: 'primary', name: sdistName, buildPath: `${outputRel}/${sdistName}` },
  ];
  assertUniqueNames([...assets.map((asset) => asset.name), ...legal.map((entry) => entry.name), checksumName]);

  const greenDir = `desktop/build/windows-green/${winExecutableName}-${version}-win-x64`;

  return {
    tag,
    version,
    semverPrerelease: version.includes('-'),
    sources,
    releaseNotes: notes,
    checksumFile: checksumName,
    assets,
    legal,
    windows: {
      greenDir,
      launcherPath: `${greenDir}/${winExecutableName}.exe`,
      packagedExePath: `${greenDir}/${winExecutableName}-Electron.exe`,
      greenMarkerPath: `${greenDir}/.buct-green`,
      installerExePath: `${outputRel}/${installerName}`,
      installerVerification: 'release/windows-installer-<version>.json',
      portableExePath: `${outputRel}/${portableName}`,
      portableVerification: 'release/windows-portable-<version>.json',
    },
    macos: {
      dmgPath: `${outputRel}/${macDmgName}`,
      zipPath: `${outputRel}/${macZipName}`,
      mediaToolsScript: 'scripts/fetch-mac-media-tools.sh',
    },
    warnings,
  };
}

function fail(errors) {
  console.error('Release preflight failed:');
  for (const error of errors) console.error(`  - ${error}`);
  process.exit(1);
}

function main() {
  let options;
  try {
    options = parseArgs(process.argv.slice(2));
  } catch (error) {
    console.error(`release-preflight: ${error.message}`);
    console.error(usage());
    process.exit(2);
  }
  if (options.help) {
    console.log(usage());
    return;
  }

  const errors = [];
  const warnings = [];
  let pkg = null;
  let desktopLock = null;
  let project = null;
  let uvLockVersion = null;
  let cliVersion = null;
  let changelogText = null;

  try {
    pkg = JSON.parse(readRepoFile('desktop/package.json'));
  } catch (error) {
    errors.push(`无法读取/解析 desktop/package.json：${error.message}`);
  }
  try {
    desktopLock = JSON.parse(readRepoFile('desktop/package-lock.json'));
  } catch (error) {
    errors.push(`无法读取/解析 desktop/package-lock.json：${error.message}`);
  }
  try {
    project = parsePyproject(readRepoFile('pyproject.toml'));
  } catch (error) {
    errors.push(`无法读取/解析 pyproject.toml：${error.message}`);
  }
  try {
    uvLockVersion = parseUvLockPackageVersion(readRepoFile('uv.lock'), project?.name || 'buct-smartclass');
    if (!uvLockVersion) {
      errors.push(`uv.lock 中未找到根包 ${project?.name || 'buct-smartclass'} 的 version 定义`);
    }
  } catch (error) {
    errors.push(`无法读取/解析 uv.lock：${error.message}`);
  }
  try {
    const matches = [...readRepoFile('smartclass.py').matchAll(/^CLI_VERSION\s*=\s*(["'])([^"']+)\1\s*(?:#.*)?$/gm)];
    if (matches.length === 0) errors.push('smartclass.py 中未找到唯一的 CLI_VERSION 定义');
    else if (matches.length > 1) errors.push('smartclass.py 中 CLI_VERSION 出现多次，无法确定版本');
    else cliVersion = matches[0][2];
  } catch (error) {
    errors.push(`无法读取 smartclass.py：${error.message}`);
  }
  try {
    changelogText = readRepoFile('CHANGELOG.md');
  } catch (error) {
    errors.push(`无法读取 CHANGELOG.md：${error.message}`);
  }

  const desktopVersion = typeof pkg?.version === 'string' ? pkg.version : null;
  const desktopLockVersion = typeof desktopLock?.version === 'string' ? desktopLock.version : null;
  const desktopLockRootVersion = typeof desktopLock?.packages?.['']?.version === 'string' ? desktopLock.packages[''].version : null;
  const projectVersion = typeof project?.version === 'string' ? project.version : null;
  const rawTag = options.tag !== null ? options.tag.trim() : (desktopVersion ? `v${desktopVersion}` : null);

  if (!desktopVersion) errors.push('desktop/package.json 缺少 version 字段');
  else if (!SEMVER_PATTERN.test(desktopVersion)) errors.push(`desktop/package.json version 不是受支持的语义化版本：${desktopVersion}`);
  if (!desktopLockVersion) errors.push('desktop/package-lock.json 缺少顶层 version 字段');
  if (!projectVersion) errors.push('pyproject.toml [project].version 缺失');
  if (!cliVersion) errors.push('smartclass.py CLI_VERSION 缺失');
  if (!rawTag || !TAG_PATTERN.test(rawTag)) {
    errors.push(`tag 必须匹配 vX.Y.Z 或 vX.Y.Z-prerelease，当前为：${rawTag ?? '(缺失)'}`);
  } else if (desktopVersion && rawTag !== `v${desktopVersion}`) {
    errors.push(`tag ${rawTag} 与 desktop/package.json version ${desktopVersion} 不一致（应为 v${desktopVersion}）`);
  }
  if (desktopLockVersion && desktopVersion && desktopLockVersion !== desktopVersion) {
    errors.push(`desktop/package-lock.json version ${desktopLockVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
  }
  if (desktopLockRootVersion && desktopVersion && desktopLockRootVersion !== desktopVersion) {
    errors.push(`desktop/package-lock.json packages[""].version ${desktopLockRootVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
  }
  if (projectVersion && desktopVersion && projectVersion !== desktopVersion) {
    errors.push(`pyproject.toml [project].version ${projectVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
  }
  if (uvLockVersion && desktopVersion && uvLockVersion !== desktopVersion) {
    errors.push(`uv.lock 包 ${project?.name || 'buct-smartclass'} version ${uvLockVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
  }
  if (cliVersion && desktopVersion && cliVersion !== desktopVersion) {
    errors.push(`smartclass.py CLI_VERSION ${cliVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
  }

  let changelogSection = null;
  let changelogFound = false;
  if (changelogText !== null && desktopVersion) {
    try {
      changelogSection = extractChangelogSection(changelogText, desktopVersion);
      changelogFound = changelogSection !== null;
      if (!changelogSection) {
        errors.push(`CHANGELOG.md 缺少对应版本 ${desktopVersion} 的 "## [${desktopVersion}]" 段落`);
      }
    } catch (error) {
      errors.push(error.message);
    }
  }

  if (errors.length > 0 || !desktopVersion || !rawTag || !project) fail(errors);

  let notes = null;
  const customNotesPath = `release/RELEASE_NOTES_${rawTag}.md`;
  if (existsSync(path.join(repoRoot, customNotesPath))) {
    try {
      const customNotes = readRepoFile(customNotesPath).trim();
      if (!customNotes) {
        errors.push(`${customNotesPath} 为空；请写入发布说明或删除该文件以回退到 CHANGELOG.md`);
      } else {
        notes = { source: customNotesPath, markdown: customNotes };
      }
    } catch (error) {
      errors.push(`无法读取 ${customNotesPath}：${error.message}`);
    }
  } else if (changelogSection) {
    if (!changelogSection.markdown) errors.push(`CHANGELOG.md 的 ${desktopVersion} 段落为空`);
    else notes = changelogSection;
  } else {
    errors.push(`缺少发布说明：${customNotesPath} 不存在，且 CHANGELOG.md 没有 ${desktopVersion} 段落`);
  }

  const sources = {
    desktopPackage: 'desktop/package.json',
    desktopLock: 'desktop/package-lock.json',
    pythonProject: 'pyproject.toml',
    uvLock: 'uv.lock',
    cli: 'smartclass.py',
    changelog: 'CHANGELOG.md',
    tag: rawTag,
    changelogFound,
    desktopVersion,
    desktopLockVersion,
    projectVersion,
    uvLockVersion,
    cliVersion,
  };

  let manifest = null;
  try {
    if (!notes) throw new Error('没有可用的发布说明');
    manifest = buildManifest({
      pkg,
      project,
      tag: rawTag,
      version: desktopVersion,
      notes,
      sources,
      requireInstaller: options.requireInstaller,
      warnings,
    });
  } catch (error) {
    errors.push(`生成发布资产清单失败：${error.message}`);
  }
  if (errors.length > 0 || !manifest) fail(errors);

  if (options.notesOut) {
    const target = path.resolve(repoRoot, options.notesOut);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, `${manifest.releaseNotes.markdown}\n`, 'utf8');
  }

  if (options.json) {
    console.log(JSON.stringify(manifest, null, 2));
    return;
  }

  console.log(`Release preflight OK: ${manifest.tag} (version ${manifest.version})`);
  console.log(`  desktop/package.json:      ${sources.desktopVersion}`);
  console.log(`  desktop/package-lock.json: ${sources.desktopLockVersion}`);
  console.log(`  pyproject.toml:            ${sources.projectVersion}`);
  console.log(`  uv.lock:                   ${sources.uvLockVersion}`);
  console.log(`  smartclass.py:             ${sources.cliVersion}`);
  console.log(`  CHANGELOG.md:              ${sources.changelogFound ? `## [${desktopVersion}]` : 'missing'}`);
  console.log(`  release notes:             ${manifest.releaseNotes.source}`);
  console.log('  Windows build script:      dist:win (portable EXE + NSIS installer + green ZIP)');
  console.log(`  NSIS installer:            ${manifest.assets.find((asset) => asset.id === 'windows-installer')?.buildPath}`);
  console.log(`  portable EXE:              ${manifest.assets.find((asset) => asset.id === 'windows-portable')?.buildPath}`);
  console.log(`  green ZIP fallback:        ${manifest.assets.find((asset) => asset.id === 'windows-zip')?.buildPath}`);
  console.log(`  macOS arm64 DMG:           ${manifest.assets.find((asset) => asset.id === 'macos-dmg')?.buildPath}`);
  console.log(`  macOS arm64 ZIP:           ${manifest.assets.find((asset) => asset.id === 'macos-zip')?.buildPath}`);
  console.log(`  checksum file:             ${manifest.checksumFile}`);
  console.log('  expected release assets:');
  for (const asset of manifest.assets) console.log(`    - ${asset.name} (${asset.platform}/${asset.kind})`);
  for (const entry of manifest.legal) console.log(`    - ${entry.name} (repository legal file)`);
  for (const warning of manifest.warnings) console.error(`Warning: ${warning}`);
}

main();
