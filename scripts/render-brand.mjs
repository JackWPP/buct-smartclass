#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const { resolveBinary } = requireDesktop('./src/download-manager');
const buildDir = path.join(root, 'desktop', 'build', 'promo-brand');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');

const brandSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="256" height="256" viewBox="0 0 256 256" role="img" aria-labelledby="title desc">
  <title id="title">Classroom Recast</title>
  <desc id="desc">纸墨风格的阅读者、书本与植物新叶标志</desc>
  <rect x="10" y="10" width="236" height="236" rx="54" fill="#F8F9F5" stroke="#141513" stroke-width="4"/>
  <path d="M128 69C113 67 102 58 99 43c16-1 27 7 29 24Zm2 0c2-17 13-26 29-26-2 16-12 25-29 26Z" fill="#8BC41C"/>
  <path d="M129 70V55" fill="none" stroke="#466A0A" stroke-width="5" stroke-linecap="round"/>
  <path d="M96 119c-3-10-1-24 5-32 7-10 17-14 28-14 12 0 23 5 29 15 5 8 6 21 2 31l-9 17h-44Z" fill="#FFFFFF" stroke="#141513" stroke-width="7" stroke-linejoin="round"/>
  <path d="M98 105c-5-16 3-29 16-34 17-7 37 0 44 15 3 6 4 13 2 20l-10-8-3-13c-8 9-20 13-35 12l-5 12Z" fill="#141513"/>
  <path d="M48 143c30-3 57 4 80 24 23-20 50-27 80-24l-5 60c-28-2-53 4-75 19-22-15-47-21-75-19Z" fill="#FFFFFF" stroke="#141513" stroke-width="7" stroke-linejoin="round"/>
  <path d="M128 167v54" fill="none" stroke="#141513" stroke-width="6" stroke-linecap="round"/>
  <path d="m143 174 28 16-28 16Z" fill="#466A0A"/>
  <path d="M69 160h29M69 174h22" fill="none" stroke="#71736E" stroke-width="5" stroke-linecap="round"/>
</svg>`;

function lessonSvg(variant = 1) {
  const second = variant === 2;
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#FFFFFF"/>
  <rect x="32" y="32" width="1216" height="656" rx="20" fill="#F8F9F5" stroke="#E5E7E0"/>
  <path d="M92 82v68" stroke="#8BC41C" stroke-width="8" stroke-linecap="round"/>
  <text x="122" y="112" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="38" font-weight="600" fill="#141513">${second ? '中序遍历' : '树的遍历'}</text>
  <text x="122" y="151" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="20" fill="#71736E">${second ? '左子树 → 根节点 → 右子树' : '先序遍历 · 根节点 → 左子树 → 右子树'}</text>
  <text x="1128" y="102" text-anchor="end" font-family="Consolas,monospace" font-size="16" letter-spacing="2" fill="#466A0A">DATA STRUCTURES / 03</text>
  ${second ? `
  <g font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif">
    <g fill="#FFFFFF" stroke="#DDE1D7"><rect x="100" y="226" width="320" height="294" rx="14"/><rect x="480" y="226" width="320" height="294" rx="14"/><rect x="860" y="226" width="320" height="294" rx="14"/></g>
    <g font-size="18" fill="#466A0A"><text x="136" y="274">01 / LEFT</text><text x="516" y="274">02 / ROOT</text><text x="896" y="274">03 / RIGHT</text></g>
    <g font-size="34" font-weight="600" fill="#141513"><text x="136" y="342">左子树</text><text x="516" y="342">根节点</text><text x="896" y="342">右子树</text></g>
    <g font-size="21" fill="#71736E"><text x="136" y="395">先完成左侧访问</text><text x="516" y="395">记录当前节点</text><text x="896" y="395">最后访问右侧</text></g>
    <path d="M136 447h224M516 447h224M896 447h224" stroke="#E5E7E0"/>
    <g font-size="17" fill="#2B2C28"><text x="136" y="481">L</text><text x="516" y="481">A</text><text x="896" y="481">R</text></g>
  </g>` : `
  <g fill="none" stroke="#A9B09F" stroke-width="3"><path d="M548 294 383 410M578 294l163 116M369 463l-74 81M397 463l75 81"/></g>
  <g font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" text-anchor="middle">
    <circle cx="563" cy="251" r="53" fill="#8BC41C"/><text x="563" y="261" font-size="28" font-weight="600" fill="#141513">A · 根</text>
    <circle cx="383" cy="438" r="48" fill="#FFFFFF" stroke="#141513" stroke-width="2"/><text x="383" y="448" font-size="25" fill="#141513">B · 左</text>
    <circle cx="741" cy="438" r="48" fill="#F2F7E9" stroke="#466A0A" stroke-width="2"/><text x="741" y="448" font-size="25" fill="#466A0A">C · 右</text>
    <circle cx="295" cy="574" r="38" fill="#FFFFFF" stroke="#E5E7E0" stroke-width="2"/><text x="295" y="583" font-size="22" fill="#2B2C28">D</text>
    <circle cx="472" cy="574" r="38" fill="#FFFFFF" stroke="#E5E7E0" stroke-width="2"/><text x="472" y="583" font-size="22" fill="#2B2C28">E</text>
  </g>
  <rect x="914" y="215" width="242" height="356" rx="14" fill="#FFFFFF" stroke="#E5E7E0"/>
  <text x="950" y="269" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="19" fill="#466A0A">访问顺序</text>
  <text x="950" y="330" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="31" font-weight="600" fill="#141513">A → B → C</text>
  <path d="M950 361h170" stroke="#E5E7E0"/>
  <g font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="19" fill="#71736E"><text x="950" y="408">先看根节点</text><text x="950" y="450">再看左右子树</text><text x="950" y="492">逐层展开路径</text></g>`}
  <rect x="92" y="628" width="1096" height="1" fill="#E5E7E0"/>
  <text x="92" y="660" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="15" fill="#71736E">合成课件 · 仅用于产品功能演示</text>
  <circle cx="1168" cy="654" r="6" fill="#8BC41C"/>
</svg>`;
}

const teacherSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <rect width="1280" height="720" fill="#F2F7E9"/>
  <rect x="32" y="32" width="1216" height="656" rx="20" fill="#F8F9F5" stroke="#DDE1D7"/>
  <text x="86" y="100" font-family="Consolas,monospace" font-size="17" letter-spacing="2" fill="#466A0A">TEACHER VIEW / SYNTHETIC</text>
  <circle cx="267" cy="299" r="76" fill="#FFFFFF" stroke="#141513" stroke-width="5"/>
  <path d="M195 282c3-63 34-91 76-91 39 0 69 28 72 77-22-8-40-25-49-46-18 29-48 48-99 60Z" fill="#141513"/>
  <path d="M128 560c11-134 63-194 139-194s128 60 139 194Z" fill="#FFFFFF" stroke="#141513" stroke-width="5"/>
  <path d="M374 463c64 9 113-1 153-32" fill="none" stroke="#141513" stroke-width="13" stroke-linecap="round"/>
  <rect x="497" y="166" width="634" height="394" rx="16" fill="#FFFFFF" stroke="#E5E7E0"/>
  <text x="549" y="229" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="22" fill="#71736E">数据结构 · 树的遍历</text>
  <text x="549" y="298" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="38" font-weight="600" fill="#141513">先理解顺序，再写代码</text>
  <path d="M549 356h462M549 401h388M549 446h424" stroke="#DDE1D7" stroke-width="10" stroke-linecap="round"/>
  <rect x="549" y="487" width="220" height="42" rx="6" fill="#F2F7E9"/>
  <text x="659" y="516" text-anchor="middle" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="20" fill="#466A0A">根 → 左 → 右</text>
  <path d="M108 620h1060" stroke="#DDE1D7"/>
  <text x="108" y="653" font-family="Microsoft YaHei UI,Microsoft YaHei,sans-serif" font-size="16" fill="#71736E">矢量示意 · 非真实人物 · 合成课堂</text>
</svg>`;

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const code = await new Promise((resolve, reject) => {
    const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox'], {
      cwd: root, env, stdio: 'inherit', windowsHide: true,
    });
    child.once('error', reject);
    child.once('exit', (status) => resolve(status ?? 1));
  });
  if (code !== 0) process.exitCode = code;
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

  async function captureSvg(svg, width, height, transparent = false) {
    const window = new BrowserWindow({
      width, height, useContentSize: true, show: false, transparent,
      backgroundColor: transparent ? '#00000000' : '#FFFFFF',
      webPreferences: {
        sandbox: true, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, paintWhenInitiallyHidden: true,
      },
    });
    try {
      const html = `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;width:${width}px;height:${height}px;overflow:hidden}svg{display:block}</style>${svg}`;
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
      await window.webContents.executeJavaScript('document.fonts.ready');
      const image = await window.webContents.capturePage({ x: 0, y: 0, width, height, scaleFactor: 1 });
      return image.toPNG();
    } finally {
      window.destroy();
    }
  }

  function rasterize(png, width, height) {
    const result = spawnSync(resolveBinary('ffmpeg'), [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0',
      '-vf', `scale=${width}:${height}:flags=lanczos`, '-frames:v', '1',
      '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
    ], { input: png, windowsHide: true, timeout: 30000, maxBuffer: 32 * 1024 * 1024 });
    if (result.error || result.status !== 0 || !result.stdout?.length) {
      throw new Error(result.error?.message || result.stderr?.toString() || `无法生成 ${width}×${height} PNG`);
    }
    return result.stdout;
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
      header.writeUInt16LE(1, entry + 4);
      header.writeUInt16LE(32, entry + 6);
      header.writeUInt32LE(image.bytes.length, entry + 8);
      header.writeUInt32LE(offset, entry + 12);
      offset += image.bytes.length;
    });
    return Buffer.concat([header, ...images.map((image) => image.bytes)]);
  }

  async function main() {
    const mediaDir = path.join(buildDir, 'media');
    const frameDir = path.join(buildDir, 'data', 'summary-work', 'promo-demo', 'frames');
    await Promise.all([
      fs.mkdir(sourceDir, { recursive: true }),
      fs.mkdir(mediaDir, { recursive: true }),
      fs.mkdir(frameDir, { recursive: true }),
      fs.mkdir(path.join(root, 'desktop', 'assets'), { recursive: true }),
    ]);
    await Promise.all([
      fs.writeFile(path.join(root, 'docs', 'assets', 'brand-mark.svg'), brandSvg, 'utf8'),
      fs.writeFile(path.join(root, 'desktop', 'renderer', 'course-library', 'favicon.svg'), brandSvg, 'utf8'),
    ]);

    const iconCapture = await captureSvg(brandSvg.replaceAll('width="256" height="256"', 'width="1024" height="1024"'), 1024, 1024, true);
    const icon1024 = rasterize(iconCapture, 1024, 1024);
    await Promise.all([
      fs.writeFile(path.join(root, 'docs', 'assets', 'icon.png'), icon1024),
      fs.writeFile(path.join(root, 'desktop', 'assets', 'icon.png'), rasterize(iconCapture, 512, 512)),
    ]);
    const sizes = [16, 24, 32, 48, 64, 128, 256];
    const icoImages = sizes.map((size) => ({ width: size, height: size, bytes: rasterize(iconCapture, size, size) }));
    await fs.writeFile(path.join(root, 'desktop', 'assets', 'icon.ico'), encodeIco(icoImages));

    const generated = [];
    for (const spec of [
      { name: 'F001', content: lessonSvg(1) },
      { name: 'F002', content: lessonSvg(2) },
      { name: 'teacher', content: teacherSvg },
    ]) {
      const png = rasterize(await captureSvg(spec.content, 1280, 720), 1280, 720);
      const frame = path.join(frameDir, `${spec.name}.png`);
      await Promise.all([
        fs.writeFile(frame, png),
        fs.writeFile(path.join(sourceDir, `${spec.name}.png`), png),
      ]);
      const output = path.join(mediaDir, `${spec.name}.mp4`);
      const result = spawnSync(resolveBinary('ffmpeg'), [
        '-hide_banner', '-loglevel', 'error', '-y', '-loop', '1', '-i', frame,
        '-f', 'lavfi', '-i', 'anullsrc=r=16000:cl=mono', '-t', '12', '-r', '30',
        '-c:v', 'libx264', '-threads', '1', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-movflags', '+faststart', '-shortest', output,
      ], { encoding: 'utf8', windowsHide: true, timeout: 60000 });
      if (result.error || result.status !== 0) throw new Error(result.error?.message || result.stderr || '视频生成失败');
      generated.push({ name: spec.name, width: 1280, height: 720, bytes: png.length });
    }
    console.log(JSON.stringify({
      ok: true,
      icons: { docs: 1024, desktop: 512, ico: sizes },
      generated,
    }, null, 2));
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
