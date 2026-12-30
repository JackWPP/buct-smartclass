#!/usr/bin/env node
import fs from 'node:fs/promises';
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
const courseId = 'demo-tree-01';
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
  const { app, BrowserWindow } = requireDesktop('electron');
  app.disableHardwareAcceleration();
  app.on('window-all-closed', () => {});
  app.setPath('userData', path.join(buildDir, 'profile'));
  const fail = (error) => {
    console.error(error?.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  function runCli(args) {
    const result = spawnSync('python', ['smartclass.py', ...args], { cwd: root, encoding: 'utf8', timeout: 60000 });
    if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || `CLI 失败：${args.join(' ')}`);
    return result.stdout;
  }

  function escapeHtml(text) {
    return String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  }

  async function main() {
    const result = JSON.parse(await fs.readFile(path.join(sourceDir, 'summary.json'), 'utf8'));
    const frameDir = path.join(dataDir, 'summary-work', 'promo-demo', 'frames');
    await fs.mkdir(frameDir, { recursive: true });
    for (const id of ['F001', 'F002']) {
      await fs.copyFile(path.join(root, 'desktop', 'build', 'promo-brand', 'data', 'summary-work', 'promo-demo', 'frames', `${id}.png`), path.join(frameDir, `${id}.png`));
    }
    const service = new SummaryService({ dataDir, ffmpegPath: requireDesktop('ffmpeg-static') });
    service.cache[courseId] = {
      result,
      evidenceFiles: { F001: path.join(frameDir, 'F001.png'), F002: path.join(frameDir, 'F002.png') },
      createdAt: result.meta.createdAt,
      configFingerprint: 'synthetic-paper-promo-v2',
      signature: 'synthetic-paper-promo-v2',
    };
    service._saveCache();
    await fs.mkdir(path.dirname(courseFile), { recursive: true });

    const listOutput = runCli(['study', 'list', '--data-dir', dataDir]);
    const exportOutput = runCli(['study', 'export', courseId, '--format', 'markdown', '--output', courseFile, '--data-dir', dataDir]);
    console.log('cli: real study list/export completed');
    const markdown = (await fs.readFile(courseFile, 'utf8')).split(/\r?\n/).slice(0, 18).join('\n');
    const listData = JSON.parse(listOutput);
    const exportData = JSON.parse(exportOutput);
    const briefOutput = JSON.stringify({
      schemaVersion: listData.schemaVersion,
      count: listData.count,
      lectureId: listData.items[0].lectureId,
      artifacts: listData.items[0].artifacts,
      export: { format: exportData.format, bytes: exportData.output.bytes, attachments: exportData.attachments },
    }, null, 2);
    await fs.writeFile(path.join(root, 'artifacts', 'promo-cli-output.txt'), `${listOutput}\n${exportOutput}\n${markdown}\n`, 'utf8');

    const html = `<!doctype html><meta charset="utf-8"><style>
      *{box-sizing:border-box}html,body{margin:0;width:1440px;height:960px;overflow:hidden}
      body{background:#F8F9F5;color:#141513;font-family:Consolas,'Microsoft YaHei UI',monospace;-webkit-font-smoothing:antialiased}
      .window{height:960px;padding:0 38px;background:#F8F9F5}
      .bar{height:82px;display:flex;align-items:center;gap:10px;border-bottom:1px solid #DDE1D7;color:#71736E;font-size:17px;letter-spacing:.3px}
      .mark{width:25px;height:25px;border:1.5px solid #141513;border-radius:7px;display:grid;place-items:center;color:#466A0A;font-size:14px;font-weight:700}
      .title{margin-left:8px}.mode{margin-left:auto;color:#466A0A;font-size:15px}
      .commands{padding:26px 0 17px;font-size:18px;line-height:1.85;color:#2B2C28}
      .cmd{color:#466A0A;font-weight:700}.path{color:#71736E}
      .output{margin:0;padding:24px 26px;background:#FFFFFF;border:1px solid #E5E7E0;border-radius:10px;white-space:pre-wrap;word-break:break-word;font-size:16px;line-height:1.5;color:#2B2C28;height:700px;overflow:hidden}
      .foot{display:flex;justify-content:space-between;margin-top:18px;color:#71736E;font-size:14px}.live{color:#466A0A}
    </style><div class="window"><div class="bar"><span class="mark">⌁</span><span class="title">BUCT Study CLI · local knowledge vault</span><span class="mode">READ-ONLY STUDY INTERFACE</span></div>
    <div class="commands"><div><span class="cmd">›</span> sc study list <span class="path">--data-dir &lt;isolated-demo&gt;</span></div><div><span class="cmd">›</span> sc study export ${courseId} --format markdown <span class="path">--output lesson.md</span></div></div>
    <pre class="output">${escapeHtml(briefOutput)}\n${escapeHtml(markdown.split(/\r?\n/).slice(0, 15).join('\n'))}</pre>
    <div class="foot"><span>合成课程 · 实际 CLI 输出 · 无账号 / Cookie / 学号</span><span class="live">JSON → MARKDOWN → OBSIDIAN</span></div></div>`;
    const window = new BrowserWindow({
      width: 1440, height: 960, useContentSize: true, enableLargerThanScreen: true,
      show: false, backgroundColor: '#F8F9F5',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
    });
    try {
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Page.enable');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
      await window.webContents.executeJavaScript('document.fonts.ready');
      const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 960 });
      const bytes = image.toPNG();
      if (bytes.length < 1000) throw new Error('CLI 截图读取失败');
      await fs.mkdir(sourceDir, { recursive: true });
      await fs.writeFile(path.join(sourceDir, 'cli.png'), bytes);
      console.log(JSON.stringify({ ok: true, synthetic: true, realCliOutput: true, file: path.join(sourceDir, 'cli.png') }, null, 2));
    } finally {
      window.destroy();
    }
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
