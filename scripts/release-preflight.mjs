#!/usr/bin/env node
// Read-only release preflight: validates version consistency and computes the
// release asset manifest from the checked-out repository configuration.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const INSTALLER_SCRIPT = 'dist:win:installer';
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
    '  --require-installer    Require desktop/package.json scripts["dist:win:installer"]',
    '                         and build.nsis.artifactName (used by the release workflow)',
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
    else if (arg === '--require-installer') options.requireInstaller = true;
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

  const baseVars = { version, productName, name: pkg.name || productName, winExecutableName };
  const expand = (template, vars) => safeFilename(expandTemplate(template, vars), 'artifactName');
  const genericTemplate = firstString(build.artifactName) || '${productName}-${version}.${ext}';

  const zipName = safeFilename(`${winExecutableName}-${version}-win-x64.zip`, 'Windows ZIP 文件名');

  const installerScriptConfigured = Boolean(
    pkg.scripts && typeof pkg.scripts[INSTALLER_SCRIPT] === 'string' && pkg.scripts[INSTALLER_SCRIPT].trim(),
  );
  const installerTemplateConfigured = Boolean(firstString(build.nsis?.artifactName));
  if (requireInstaller) {
    if (!installerScriptConfigured) {
      throw new Error(`desktop/package.json scripts 缺少 "${INSTALLER_SCRIPT}"；发布工作流依赖该稳定脚本名`);
    }
    if (!installerTemplateConfigured) {
      throw new Error('desktop/package.json 未配置 build.nsis.artifactName，无法稳定定位安装包');
    }
  } else {
    if (!installerScriptConfigured) {
      warnings.push(`desktop/package.json scripts 缺少 "${INSTALLER_SCRIPT}"；发布前需补齐，否则发布工作流会失败`);
    }
    if (!installerTemplateConfigured) {
      warnings.push('desktop/package.json 未配置 build.nsis.artifactName；当前按约定推算安装包名');
    }
  }
  const installerTemplate = firstString(build.nsis?.artifactName) || '${winExecutableName}-${version}-win-x64-setup.${ext}';
  const installerName = expand(installerTemplate, { ...baseVars, arch: 'x64', ext: 'exe' });

  const macTemplate = firstString(build.mac?.artifactName, genericTemplate);
  const dmgName = expand(macTemplate, { ...baseVars, arch: 'arm64', ext: 'dmg' });
  const macZipName = expand(macTemplate, { ...baseVars, arch: 'arm64', ext: 'zip' });

  if (!project.name) throw new Error('pyproject.toml [project].name 缺失，无法推算 Python 资产名');
  const normalizedProjectName = project.name.toLowerCase().replace(/[-_.]+/g, '_');
  const wheelName = safeFilename(`${normalizedProjectName}-${version}-py3-none-any.whl`, 'wheel 文件名');
  const sdistName = safeFilename(`${normalizedProjectName}-${version}.tar.gz`, 'sdist 文件名');

  const sourceOfferName = safeFilename(`${winExecutableName}-${version}-FFmpeg-SOURCE-OFFER.txt`, 'FFmpeg SOURCE-OFFER 文件名');
  const checksumName = 'SHA256SUMS.txt';
  const macChecksumName = safeFilename(`${winExecutableName}-${version}-macOS-SHA256SUMS.txt`, 'macOS 校验文件名');
  const sourceOfferPath = 'desktop/build/macos-arm64/SOURCE-OFFER.txt';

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
    { id: 'windows-zip', platform: 'windows', kind: 'primary', name: zipName, buildPath: `${outputRel}/${zipName}` },
    { id: 'macos-dmg', platform: 'macos', kind: 'primary', name: dmgName, buildPath: `${outputRel}/${dmgName}` },
    { id: 'macos-zip', platform: 'macos', kind: 'primary', name: macZipName, buildPath: `${outputRel}/${macZipName}` },
    { id: 'macos-checksums', platform: 'macos', kind: 'primary', name: macChecksumName, buildPath: `${outputRel}/${macChecksumName}` },
    { id: 'python-wheel', platform: 'python', kind: 'primary', name: wheelName, buildPath: `${outputRel}/${wheelName}` },
    { id: 'python-sdist', platform: 'python', kind: 'primary', name: sdistName, buildPath: `${outputRel}/${sdistName}` },
    { id: 'macos-source-offer', platform: 'macos', kind: 'legal', name: sourceOfferName, buildPath: sourceOfferPath },
  ];
  assertUniqueNames([...assets.map((asset) => asset.name), ...legal.map((entry) => entry.name), checksumName]);

  const greenDir = `desktop/build/windows-green/${winExecutableName}-${version}-win-x64`;
  const macAppPath = `${outputRel}/mac-arm64/${productName}.app`;

  return {
    tag,
    version,
    semverPrerelease: version.includes('-'),
    sources,
    releaseNotes: notes,
    installer: {
      script: INSTALLER_SCRIPT,
      scriptConfigured: installerScriptConfigured,
      artifactNameConfigured: installerTemplateConfigured,
      name: installerName,
      buildPath: `${outputRel}/${installerName}`,
    },
    checksumFile: checksumName,
    macChecksumFile: macChecksumName,
    assets,
    legal,
    windows: {
      installerScript: INSTALLER_SCRIPT,
      installerScriptConfigured,
      installerArtifactNameConfigured: installerTemplateConfigured,
      greenDir,
      launcherPath: `${greenDir}/${winExecutableName}.exe`,
      packagedExePath: `${greenDir}/${winExecutableName}-Electron.exe`,
      greenMarkerPath: `${greenDir}/.buct-green`,
    },
    macos: {
      appPath: macAppPath,
      sourceOfferPath,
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
  let project = null;
  let cliVersion = null;
  let changelogText = null;

  try {
    pkg = JSON.parse(readRepoFile('desktop/package.json'));
  } catch (error) {
    errors.push(`无法读取/解析 desktop/package.json：${error.message}`);
  }
  try {
    project = parsePyproject(readRepoFile('pyproject.toml'));
  } catch (error) {
    errors.push(`无法读取/解析 pyproject.toml：${error.message}`);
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
  const projectVersion = typeof project?.version === 'string' ? project.version : null;
  const rawTag = options.tag !== null ? options.tag.trim() : (desktopVersion ? `v${desktopVersion}` : null);

  if (!desktopVersion) errors.push('desktop/package.json 缺少 version 字段');
  else if (!SEMVER_PATTERN.test(desktopVersion)) errors.push(`desktop/package.json version 不是受支持的语义化版本：${desktopVersion}`);
  if (!projectVersion) errors.push('pyproject.toml [project].version 缺失');
  if (!cliVersion) errors.push('smartclass.py CLI_VERSION 缺失');
  if (!rawTag || !TAG_PATTERN.test(rawTag)) {
    errors.push(`tag 必须匹配 vX.Y.Z 或 vX.Y.Z-prerelease，当前为：${rawTag ?? '(缺失)'}`);
  } else if (desktopVersion && rawTag !== `v${desktopVersion}`) {
    errors.push(`tag ${rawTag} 与 desktop/package.json version ${desktopVersion} 不一致（应为 v${desktopVersion}）`);
  }
  if (projectVersion && desktopVersion && projectVersion !== desktopVersion) {
    errors.push(`pyproject.toml [project].version ${projectVersion} 与 desktop/package.json version ${desktopVersion} 不一致`);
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
    pythonProject: 'pyproject.toml',
    cli: 'smartclass.py',
    changelog: 'CHANGELOG.md',
    tag: rawTag,
    changelogFound,
    desktopVersion,
    projectVersion,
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
  console.log(`  desktop/package.json: ${sources.desktopVersion}`);
  console.log(`  pyproject.toml:       ${sources.projectVersion}`);
  console.log(`  smartclass.py:        ${sources.cliVersion}`);
  console.log(`  CHANGELOG.md:         ${sources.changelogFound ? `## [${desktopVersion}]` : 'missing'}`);
  console.log(`  release notes:        ${manifest.releaseNotes.source}`);
  console.log(`  installer script:     ${manifest.installer.script} (${manifest.installer.scriptConfigured && manifest.installer.artifactNameConfigured ? 'configured' : 'NOT configured'})`);
  console.log(`  installer:            ${manifest.installer.buildPath}`);
  console.log(`  checksum file:        ${manifest.checksumFile}`);
  console.log('  expected release assets:');
  for (const asset of manifest.assets) console.log(`    - ${asset.name} (${asset.platform}/${asset.kind})`);
  for (const entry of manifest.legal) console.log(`    - ${entry.name} (repository legal file)`);
  for (const warning of manifest.warnings) console.error(`Warning: ${warning}`);
}

main();
