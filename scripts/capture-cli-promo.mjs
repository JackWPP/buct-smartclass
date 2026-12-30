#!/usr/bin/env node
import fs from 'node:fs';
import fsPromises from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const { SummaryService } = requireDesktop('./src/summarize');
const buildDir = path.join(root, 'desktop', 'build', 'promo-cli');
const dataDir = path.join(buildDir, 'data');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
const courseId = 'promo-data-structures-demo';
const courseFile = path.join(root, 'artifacts', 'promo-knowledge-base', 'lesson.md');

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox'], {
    cwd: root, env, stdio: 'inherit', windowsHide: true,
  });
  child.once('error', (error) => { throw error; });
  child.once('exit', (code) => { process.exitCode = code ?? 1; });
} else {
  const { app, BrowserWindow, desktopCapturer, nativeImage } = requireDesktop('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(buildDir, 'profile'));
  const fail = (error) => {
    console.error(error && error.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  function sleep(ms) {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }

  function timeout(promise, milliseconds, label) {
    let timer;
    return Promise.race([
      promise,
      new Promise((_, reject) => { timer = setTimeout(() => reject(new Error(`${label}超时`)), milliseconds); }),
    ]).finally(() => clearTimeout(timer));
  }

  function runCli(args) {
    const result = spawnSync('python', ['smartclass.py', ...args], { cwd: root, encoding: 'utf8', timeout: 60000 });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || `CLI 失败：${args.join(' ')}`);
    return result.stdout;
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  async function main() {
    const result = JSON.parse(await fsPromises.readFile(path.join(sourceDir, 'summary.json'), 'utf8'));
    const frameDir = path.join(dataDir, 'summary-work', 'promo-demo', 'frames');
    await fsPromises.mkdir(frameDir, { recursive: true });
    for (const id of ['F001', 'F002']) {
      await fsPromises.copyFile(path.join(root, 'desktop', 'build', 'promo-brand', 'data', 'summary-work', 'promo-demo', 'frames', `${id}.png`), path.join(frameDir, `${id}.png`));
    }
    const service = new SummaryService({ dataDir, ffmpegPath: requireDesktop('ffmpeg-static') });
    const createdAt = new Date().toISOString();
    service.cache[courseId] = {
      result,
      evidenceFiles: { F001: path.join(frameDir, 'F001.png'), F002: path.join(frameDir, 'F002.png') },
      createdAt,
      configFingerprint: 'promo-cli-v1',
      signature: 'promo-cli-v1',
    };
    service._saveCache();
    await fsPromises.mkdir(path.dirname(courseFile), { recursive: true });

    const listOutput = runCli(['study', 'list', '--data-dir', dataDir]);
    const exportOutput = runCli(['study', 'export', courseId, '--format', 'markdown', '--output', courseFile, '--data-dir', dataDir]);
    const markdown = (await fsPromises.readFile(courseFile, 'utf8')).split(/\r?\n/).slice(0, 18).join('\n');
    const listData = JSON.parse(listOutput);
    const exportData = JSON.parse(exportOutput);
    const briefOutput = JSON.stringify({
      count: listData.count,
      artifacts: listData.items[0].artifacts,
      export: { format: exportData.format, bytes: exportData.output.bytes, attachments: exportData.attachments },
    }, null, 2);
    await fsPromises.writeFile(path.join(root, 'artifacts', 'promo-cli-output.txt'), `${listOutput}\n${exportOutput}\n${markdown}\n`, 'utf8');
    const command = [
      `$Host.UI.RawUI.WindowTitle = 'BUCT Study CLI'`,
      `Set-Location '${root}'`,
      `python smartclass.py study list --data-dir '${dataDir}'`,
      `python smartclass.py study export ${courseId} --format markdown --output '${courseFile}' --data-dir '${dataDir}'`,
      `Get-Content '${courseFile}' -TotalCount 18`,
    ].join('; ');
    const terminal = spawn('powershell.exe', ['-NoExit', '-Command', command], { cwd: root, stdio: 'ignore', windowsHide: false });
    let nativeCapture = false;
    let window;
    try {
      window = new BrowserWindow({
        width: 120, height: 90, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      await window.loadURL('about:blank');
      await sleep(9000);
      const sources = await timeout(desktopCapturer.getSources({
        types: ['window'], thumbnailSize: { width: 1600, height: 1000 },
      }), 15000, '读取 CLI 窗口');
      const source = sources.find((item) => item.name === 'BUCT Study CLI' || item.name.includes('BUCT Study CLI'));
      if (source) {
        const image = source.thumbnail;
        if (image.getSize().width < 500 || image.getSize().height < 300) throw new Error('CLI 窗口截图尺寸异常');
        await fsPromises.writeFile(path.join(sourceDir, 'cli.png'), image.toPNG());
        nativeCapture = true;
      }
    } catch (error) {
      console.error(`原生窗口捕获不可用，改用真实 CLI 输出渲染：${error.message}`);
    } finally {
      if (nativeCapture && window && !window.isDestroyed()) window.destroy();
      terminal.kill();
    }

    if (!nativeCapture) {
      const html = `<!doctype html><meta charset="utf-8"><style>
        *{box-sizing:border-box}body{margin:0;background:#0d1527;color:#d6e2ff;font-family:Consolas,'Microsoft YaHei',monospace}
        .window{width:1440px;height:960px;padding:0 28px;background:#0d1527}
        .bar{height:66px;display:flex;align-items:center;gap:10px;border-bottom:1px solid #263653;color:#8fa9d9;font-size:19px}
        .dot{width:12px;height:12px;border-radius:50%;background:#6f87ff}.title{margin-left:10px}
        .commands{padding:24px 0 10px;color:#98b8ff;font-size:20px;line-height:1.75}
        .cmd{color:#9ef0d2}.output{white-space:pre-wrap;word-break:break-word;font-size:18px;line-height:1.55;color:#d5e1fa}
      </style><div class="window"><div class="bar"><span class="dot"></span><span class="title">BUCT Study CLI · 实际命令输出</span></div>
      <div class="commands"><div><span class="cmd">&gt;</span> python smartclass.py study list --data-dir &lt; isolated-data &gt;</div><div><span class="cmd">&gt;</span> python smartclass.py study export ${courseId} --format markdown --output lesson.md</div></div>
      <pre class="output">${escapeHtml(briefOutput)}\n${escapeHtml(markdown.split(/\r?\n/).slice(0, 14).join('\n'))}</pre></div>`;
      const renderWindow = window || new BrowserWindow({
        width: 1440, height: 960, useContentSize: true, show: false,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false },
      });
      try {
        await renderWindow.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const cdp = renderWindow.webContents.debugger;
        cdp.attach('1.3');
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
        await renderWindow.webContents.executeJavaScript('document.fonts.ready');
        const image = await renderWindow.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 960, scaleFactor: 1 });
        await fsPromises.writeFile(path.join(sourceDir, 'cli.png'), image.toPNG());
      } finally {
        renderWindow.destroy();
      }
    }
    const cliImage = nativeImage.createFromPath(path.join(sourceDir, 'cli.png'));
    if (cliImage.isEmpty()) throw new Error('CLI 截图读取失败');
    console.log(JSON.stringify({ ok: true, nativeCapture, file: path.join(sourceDir, 'cli.png') }, null, 2));
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
