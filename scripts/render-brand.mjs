#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const buildDir = path.join(root, 'desktop', 'build', 'promo-brand');
const frameTarget = process.argv.includes('--frame') ? process.argv[process.argv.indexOf('--frame') + 1] : '';

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const names = ['F001', 'F002', 'teacher', 'logo'];
  for (const name of frameTarget ? [frameTarget] : names) {
    if (!names.includes(name)) throw new Error(`未知素材：${name}`);
    const code = await new Promise((resolve, reject) => {
      const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox', '--frame', name], {
        cwd: root, env, stdio: 'inherit', windowsHide: true,
      });
      child.once('error', reject);
      child.once('exit', (status) => resolve(status ?? 1));
    });
    if (code !== 0) {
      process.exitCode = code;
      break;
    }
  }
} else {
  const { app, BrowserWindow, nativeImage } = requireDesktop('electron');
  app.disableHardwareAcceleration();
  app.setPath('userData', path.join(buildDir, `profile-${frameTarget || 'shared'}`));
  const fail = (error) => {
    console.error(error && error.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  const logo = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256">
    <defs>
      <linearGradient id="brand-bg" x1="32" y1="20" x2="226" y2="238" gradientUnits="userSpaceOnUse">
        <stop stop-color="#8B7CFF"/><stop offset=".52" stop-color="#6558EF"/><stop offset="1" stop-color="#3E9DE8"/>
      </linearGradient>
      <linearGradient id="brand-book" x1="70" y1="70" x2="182" y2="187" gradientUnits="userSpaceOnUse">
        <stop stop-color="#FFFFFF"/><stop offset="1" stop-color="#DDF5FF"/>
      </linearGradient>
    </defs>
    <rect x="16" y="16" width="224" height="224" rx="64" fill="url(#brand-bg)"/>
    <path d="M128 76c-19-13-41-15-63-7v96c23-8 45-5 63 8 18-13 40-16 63-8V69c-22-8-44-6-63 7Z" fill="url(#brand-book)"/>
    <path d="M128 76v97" stroke="#B5C9FF" stroke-width="5" stroke-linecap="round"/>
    <path d="m112 104 48 25-48 25Z" fill="#6558EF"/>
    <circle cx="195" cy="59" r="14" fill="#9EF0D2"/>
    <path d="m190 59 4 4 8-10" stroke="#153C45" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </svg>`;

  const slides = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs><linearGradient id="bg" x2="1" y2="1"><stop stop-color="#F7F9FF"/><stop offset="1" stop-color="#E6EEFF"/></linearGradient></defs>
    <rect width="1280" height="720" fill="url(#bg)"/>
    <rect x="64" y="54" width="10" height="72" rx="5" fill="#6558EF"/>
    <text x="104" y="105" font-family="Microsoft YaHei" font-size="46" font-weight="700" fill="#172347">树的遍历</text>
    <text x="104" y="151" font-family="Microsoft YaHei" font-size="23" fill="#69779B">先序遍历 · 根节点 → 左子树 → 右子树</text>
    <g stroke="#92A5E5" stroke-width="5" fill="none">
      <path d="M633 253 463 391M659 253l165 138M450 454l-90 98M480 454l92 98"/>
      <path d="m621 265 12-12-1 18M670 247l-11 12-1-18M437 442l13 12 1-18M492 442l-12 12-1-18" stroke="#6558EF"/>
    </g>
    <g font-family="Microsoft YaHei" font-size="31" font-weight="700" text-anchor="middle">
      <circle cx="646" cy="226" r="57" fill="#6558EF"/><text x="646" y="237" fill="#fff">A · 根</text>
      <circle cx="457" cy="428" r="55" fill="#DCE5FF"/><text x="457" y="439" fill="#33427B">B · 左</text>
      <circle cx="824" cy="428" r="55" fill="#DDF4FF"/><text x="824" y="439" fill="#245376">C · 右</text>
      <circle cx="360" cy="589" r="47" fill="#EDF1FF"/><text x="360" y="600" fill="#53628A">D</text>
      <circle cx="570" cy="589" r="47" fill="#EDF1FF"/><text x="570" y="600" fill="#53628A">E</text>
    </g>
    <rect x="943" y="213" width="259" height="342" rx="26" fill="#FFFFFF" stroke="#D7E1FA"/>
    <text x="984" y="275" font-family="Microsoft YaHei" font-size="25" font-weight="700" fill="#6558EF">访问顺序</text>
    <text x="984" y="341" font-family="Microsoft YaHei" font-size="35" font-weight="700" fill="#1E315B">A → B → C</text>
    <text x="984" y="402" font-family="Microsoft YaHei" font-size="23" fill="#667699">先看根节点</text>
    <text x="984" y="451" font-family="Microsoft YaHei" font-size="23" fill="#667699">再看左右子树</text>
    <text x="984" y="512" font-family="Microsoft YaHei" font-size="21" fill="#8794B2">合成课件 · 功能演示</text>
  </svg>`;

  const slides2 = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <rect width="1280" height="720" fill="#F6F8FF"/>
    <rect x="64" y="54" width="10" height="72" rx="5" fill="#3E9DE8"/>
    <text x="104" y="105" font-family="Microsoft YaHei" font-size="46" font-weight="700" fill="#172347">中序遍历</text>
    <text x="104" y="151" font-family="Microsoft YaHei" font-size="23" fill="#69779B">左子树 → 根节点 → 右子树</text>
    <g font-family="Microsoft YaHei" font-size="26" font-weight="700">
      <rect x="80" y="229" width="320" height="300" rx="26" fill="#E7ECFF"/>
      <rect x="480" y="229" width="320" height="300" rx="26" fill="#E4F4FF"/>
      <rect x="880" y="229" width="320" height="300" rx="26" fill="#E5F8F0"/>
      <text x="130" y="300" fill="#6558EF">01</text><text x="130" y="356" fill="#253766">左子树</text>
      <text x="530" y="300" fill="#2781B9">02</text><text x="530" y="356" fill="#253766">根节点</text>
      <text x="930" y="300" fill="#288E73">03</text><text x="930" y="356" fill="#253766">右子树</text>
    </g>
    <g stroke="#8A9DE3" stroke-width="4" fill="none"><path d="M420 379h38M820 379h38"/><path d="m447 367 12 12-12 12M847 367l12 12-12 12" stroke="#6558EF"/></g>
    <text x="132" y="435" font-family="Microsoft YaHei" font-size="24" fill="#65759A">先完成左侧访问</text>
    <text x="532" y="435" font-family="Microsoft YaHei" font-size="24" fill="#65759A">记录当前节点</text>
    <text x="932" y="435" font-family="Microsoft YaHei" font-size="24" fill="#65759A">最后访问右侧</text>
    <rect x="80" y="592" width="1120" height="62" rx="20" fill="#FFF" stroke="#DCE4F8"/>
    <text x="640" y="633" text-anchor="middle" font-family="Microsoft YaHei" font-size="25" fill="#3F5079">把节点顺序与视频中的讲解一一对照</text>
  </svg>`;

  const teacher = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
    <defs><linearGradient id="tbg" x2="1" y2="1"><stop stop-color="#1B2A4D"/><stop offset="1" stop-color="#0C162C"/></linearGradient></defs>
    <rect width="1280" height="720" fill="url(#tbg)"/>
    <circle cx="177" cy="181" r="155" fill="#263B68" opacity=".55"/>
    <circle cx="1100" cy="624" r="260" fill="#142C54" opacity=".65"/>
    <rect x="437" y="90" width="701" height="442" rx="28" fill="#162846" stroke="#3B5687" stroke-width="3"/>
    <text x="501" y="163" font-family="Microsoft YaHei" font-size="27" fill="#A6BEEA">数据结构 · 树的遍历</text>
    <text x="501" y="240" font-family="Microsoft YaHei" font-size="42" font-weight="700" fill="#FFFFFF">先理解顺序，再写代码</text>
    <path d="M503 293h470M503 335h385M503 377h435" stroke="#6F87B4" stroke-width="12" stroke-linecap="round" opacity=".7"/>
    <rect x="503" y="423" width="272" height="57" rx="15" fill="#6558EF"/>
    <text x="639" y="461" text-anchor="middle" font-family="Microsoft YaHei" font-size="25" fill="#FFFFFF">根 → 左 → 右</text>
    <circle cx="240" cy="272" r="66" fill="#AFC3E9"/>
    <path d="M121 494c10-117 57-164 119-164s110 47 120 164Z" fill="#6D82B3"/>
    <path d="M300 439c55 6 97 0 136-21" stroke="#AFC3E9" stroke-width="19" stroke-linecap="round"/>
    <circle cx="438" cy="414" r="17" fill="#AFC3E9"/>
    <text x="89" y="579" font-family="Microsoft YaHei" font-size="25" fill="#C5D5F6">教师画面</text>
    <text x="89" y="622" font-family="Microsoft YaHei" font-size="21" fill="#7F97C4">矢量人物 · 合成演示</text>
    <rect x="437" y="568" width="701" height="62" rx="20" fill="#203A64"/>
    <text x="787" y="609" text-anchor="middle" font-family="Microsoft YaHei" font-size="24" fill="#D6E4FF">与课件画面保持同步</text>
  </svg>`;

  async function loadPage(window, content, width, height) {
    const html = `<html><head><meta charset="utf-8"><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}svg{display:block}</style></head><body>${content}</body></html>`;
    await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
    const cdp = window.webContents.debugger;
    cdp.attach('1.3');
    await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
    await window.webContents.executeJavaScript('document.fonts.ready');
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  function encodeIco(images) {
    const header = Buffer.alloc(6 + images.length * 16);
    header.writeUInt16LE(0, 0);
    header.writeUInt16LE(1, 2);
    header.writeUInt16LE(images.length, 4);
    let offset = header.length;
    images.forEach((image, index) => {
      const entry = 6 + index * 16;
      header.writeUInt8(image.width === 256 ? 0 : image.width, entry);
      header.writeUInt8(image.height === 256 ? 0 : image.height, entry + 1);
      header.writeUInt8(0, entry + 2);
      header.writeUInt8(0, entry + 3);
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(image.bytes.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += image.bytes.length;
    });
    return Buffer.concat([header, ...images.map((image) => image.bytes)]);
  }

  async function main() {
    const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
    const mediaDir = path.join(buildDir, 'media');
    const frameDir = path.join(buildDir, 'data', 'summary-work', 'promo-demo', 'frames');
    await fs.mkdir(sourceDir, { recursive: true });
    await fs.mkdir(mediaDir, { recursive: true });
    await fs.mkdir(frameDir, { recursive: true });
    await fs.writeFile(path.join(root, 'docs', 'assets', 'brand-mark.svg'), logo, 'utf8');

    for (const spec of [
      { name: 'F001', content: slides },
      { name: 'F002', content: slides2 },
      { name: 'teacher', content: teacher },
    ]) {
      if (frameTarget && frameTarget !== spec.name) continue;
      const window = new BrowserWindow({
        width: 1280, height: 720, useContentSize: true, show: false,
        backgroundColor: '#F4F7FF',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
      });
      try {
        await loadPage(window, spec.content, 1280, 720);
        const image = await window.webContents.capturePage({ x: 0, y: 0, width: 1280, height: 720, scaleFactor: 1 });
        const png = image.toPNG();
        await fs.writeFile(path.join(frameDir, `${spec.name}.png`), png);
        await fs.writeFile(path.join(sourceDir, `${spec.name}.png`), png);
        const ffmpeg = requireDesktop('ffmpeg-static');
        const output = path.join(mediaDir, `${spec.name}.mp4`);
        const result = spawnSync(ffmpeg, [
          '-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', path.join(frameDir, `${spec.name}.png`),
          '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '12', '-r', '30',
          '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
          '-c:a', 'aac', '-movflags', '+faststart', '-shortest', output,
        ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
        if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || '视频生成失败');
      } finally {
        window.destroy();
      }
    }

    if (!frameTarget || frameTarget === 'logo') {
    const window = new BrowserWindow({
      width: 256, height: 256, useContentSize: true, show: false, transparent: true, backgroundColor: '#00000000',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, offscreen: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
    });
    try {
      await loadPage(window, logo, 256, 256);
      const image = await window.webContents.capturePage({ x: 0, y: 0, width: 256, height: 256, scaleFactor: 1 });
      const png = image.toPNG();
      await fs.writeFile(path.join(root, 'desktop', 'assets', 'icon.png'), png);
      await fs.writeFile(path.join(root, 'docs', 'assets', 'icon.png'), nativeImage.createFromBuffer(png).resize({ width: 128, height: 128 }).toPNG());
      const icoImages = [16, 32, 48, 256].map((size) => ({
        width: size, height: size, bytes: nativeImage.createFromBuffer(png).resize({ width: size, height: size }).toPNG(),
      }));
      await fs.writeFile(path.join(root, 'desktop', 'assets', 'icon.ico'), encodeIco(icoImages));
    } finally {
      window.destroy();
    }
    }
    console.log(JSON.stringify({ ok: true, sourceDir, mediaDir, frameDir }, null, 2));
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
