#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const outputDir = path.join(root, 'docs', 'assets', 'promo');
const releaseUrl = process.env.BUCT_PROMO_URL || 'https://github.com/JackWPP/buct-smartclass/releases/tag/v0.6.0';
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';

if (!process.versions.electron) {
  const electron = requireDesktop('electron');
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  const names = ['readme-banner', 'xiaohongshu-01-cover', 'xiaohongshu-02-study', 'moments-01-player', 'moments-02-review'];
  const targets = only ? [only] : names;
  if (targets.some((name) => !names.includes(name))) throw new Error(`未知图片：${targets.join(', ')}`);
  for (const name of targets) {
    const code = await new Promise((resolve, reject) => {
      const child = spawn(electron, [fileURLToPath(import.meta.url), '--no-sandbox', '--only', name], {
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
  const { app, BrowserWindow } = requireDesktop('electron');
  const QRCode = requireDesktop('qrcode');
  app.disableHardwareAcceleration();
  const profileDir = path.join(root, 'desktop', 'build', 'promo-renderer');
  app.setPath('userData', profileDir);
  const fail = (error) => {
    console.error(error && error.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  async function renderPromos() {
  const dataUrl = async (name, type) => `data:${type};base64,${(await fs.readFile(path.join(root, 'docs', 'assets', name))).toString('base64')}`;
  const assets = {
    player: await dataUrl('screenshot-player.webp', 'image/webp'),
    study: await dataUrl('screenshot-study.webp', 'image/webp'),
    evidence: await dataUrl('screenshot-evidence.webp', 'image/webp'),
    icon: await dataUrl('icon.png', 'image/png'),
    qr: await QRCode.toDataURL(releaseUrl, { errorCorrectionLevel: 'M', margin: 4, width: 256 }),
  };

  function page({
    width, height, dark, title, subtitle, image, shotTop, shotWidth, shotX = null,
    titleSize, titleWidth = null, footer, footerSmall, chips = '', qr = false, showVersion = true,
  }) {
    const left = width === 1600 ? 72 : width === 1080 ? 48 : 60;
    const titleTop = width === 1600 ? 142 : width === 1080 ? 142 : 174;
    const subtitleTop = width === 1600 ? 332 : width === 1080 ? 224 : 402;
    const shotLeft = shotX == null ? (width - shotWidth) / 2 : shotX;
    const palette = dark ? {
      text: '#F7F9FF', muted: '#C6D2F7', accent: '#BFC8FF',
      background: 'radial-gradient(ellipse at 100% 0%, #384798 0%, transparent 52%),radial-gradient(ellipse at 0% 100%, #15355b 0%, transparent 58%),linear-gradient(135deg,#111938,#162850 70%,#1d346a)',
      pill: 'rgba(255,255,255,.11)', border: 'rgba(255,255,255,.22)',
    } : {
      text: '#142047', muted: '#5B6888', accent: '#6355DB',
      background: 'radial-gradient(ellipse at 100% 0%, #d9dcff 0%, transparent 52%),radial-gradient(ellipse at 0% 100%, #d7efff 0%, transparent 58%),linear-gradient(135deg,#f8faff,#eaf0ff)',
      pill: '#E2E7FF', border: '#D8E0F7',
    };
    return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{font-family:'Microsoft YaHei UI','Microsoft YaHei','Noto Sans CJK SC','PingFang SC',sans-serif;background:${palette.background};color:${palette.text};-webkit-font-smoothing:antialiased}
.page{position:relative;width:100%;height:100%;overflow:hidden}
.brand{position:absolute;left:${left}px;top:${width === 1080 ? 42 : 52}px;display:flex;align-items:center;gap:16px}
.logo{width:${width === 1080 ? 44 : 56}px;height:${width === 1080 ? 44 : 56}px;object-fit:contain;background:#6558F5;border-radius:16px}
.brand-name{font-size:${width === 1080 ? 23 : 29}px;font-weight:700;letter-spacing:.5px}.brand-sub{font-size:${width === 1080 ? 11 : 14}px;letter-spacing:3px;margin-top:5px;color:${palette.muted}}
.version{position:absolute;right:${left}px;top:${width === 1080 ? 44 : 56}px;padding:10px 18px;border:1px solid ${palette.border};border-radius:99px;background:${palette.pill};font-size:${width === 1080 ? 16 : 20}px;color:${palette.muted};white-space:nowrap}
h1{position:absolute;left:${left}px;top:${titleTop}px;width:${titleWidth ? `${titleWidth}px` : `calc(100% - ${left * 2}px)`};margin:0;font-size:${titleSize}px;line-height:1.14;letter-spacing:-2px;font-weight:800}
.subtitle{position:absolute;left:${left}px;top:${subtitleTop}px;width:${titleWidth ? `${titleWidth}px` : `calc(100% - ${left * 2}px)`};font-size:${width === 1080 ? 25 : width === 1600 ? 27 : 31}px;line-height:1.65;color:${palette.muted};font-weight:400}
.shot{position:absolute;left:${shotLeft}px;top:${shotTop}px;width:${shotWidth}px;aspect-ratio:1.19;border-radius:24px;overflow:hidden;background:#fff;border:2px solid ${dark ? 'rgba(255,255,255,.45)' : '#fff'};box-shadow:0 26px 64px rgba(20,31,82,.24)}
.shot img{display:block;width:100%;height:100%;object-fit:cover;object-position:100% 50%}
.footer{position:absolute;left:${left}px;right:${left}px;bottom:${width === 1080 ? 24 : 34}px;display:flex;align-items:flex-end;justify-content:space-between;gap:22px}
.footer-main{font-size:${width === 1080 ? 24 : width === 1600 ? 25 : 29}px;font-weight:700;line-height:1.5;max-width:${titleWidth ? `${titleWidth}px` : '100%'};color:${palette.text}}
.footer-small{margin-top:9px;font-size:${width === 1080 ? 18 : width === 1600 ? 20 : 22}px;line-height:1.5;color:${palette.muted}}
.qr{flex:none;width:${width === 1080 ? 92 : 112}px;padding:7px;border-radius:14px;background:#fff;text-align:center;box-shadow:0 10px 30px rgba(20,31,82,.14)}
.qr img{display:block;width:100%;height:auto}.qr span{display:block;color:#253053;font-size:${width === 1080 ? 13 : 16}px;margin-top:4px;line-height:1.3}
.chips{position:absolute;left:${left}px;right:${left}px;top:1418px;display:flex;gap:14px}.chip{flex:1;padding:14px 8px;border-radius:14px;background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(255,255,255,.78)'};border:1px solid ${palette.border};text-align:center;font-size:23px;color:${palette.text};white-space:nowrap}
</style><div class="page">
  <div class="brand"><img class="logo" src="${assets.icon}"><div><div class="brand-name">BUCT 智慧课堂</div><div class="brand-sub">CLASSROOM RECAST</div></div></div>
  ${showVersion ? '<div class="version">v0.6.0 · Windows x64</div>' : ''}
  <h1>${title}</h1><div class="subtitle">${subtitle}</div>
  <div class="shot"><img src="${image}"></div>
  ${chips}
  <div class="footer"><div><div class="footer-main">${footer}</div><div class="footer-small">${footerSmall}</div></div>${qr ? `<div class="qr"><img src="${assets.qr}"><span>发布页</span></div>` : ''}</div>
</div></html>`;
  }

  const specs = [
    {
      name: 'readme-banner', format: 'jpg', width: 1600, height: 640, dark: true,
      title: '让课堂录播<br>成为复习助手', titleSize: 68, titleWidth: 680,
      subtitle: '双视角播放 · 本地 ASR<br>证据化总结 · 思维导图 · 自测问答',
      image: assets.player, shotTop: 26, shotWidth: 700, shotX: 836,
      footer: '从课堂视频，到可回跳的复习资料',
      footerSmall: 'v0.6.0 · Windows EXE · Python CLI · GitHub 开源',
      showVersion: false,
    },
    {
      name: 'xiaohongshu-01-cover', format: 'png', width: 1242, height: 1656, dark: true,
      title: '把课堂录播<br>变成复习资料', titleSize: 88,
      subtitle: '双视角播放 · 本地 ASR · 证据化课程总结<br>思维导图 · 自测问答 · 带图笔记',
      image: assets.player, shotTop: 492, shotWidth: 1122,
      footer: '从看视频，到真正复习', footerSmall: 'Windows 10/11 x64 · 本地持久化 · GitHub 开源', qr: true,
    },
    {
      name: 'xiaohongshu-02-study', format: 'png', width: 1242, height: 1656, dark: false,
      title: '一节长课，<br>最后留下什么？', titleSize: 84,
      subtitle: '一条可以回到原句与课件画面的复习路径。',
      image: assets.study, shotTop: 464, shotWidth: 1122,
      chips: '<div class="chips"><div class="chip">01 · 原句</div><div class="chip">02 · 课件帧</div><div class="chip">03 · 思维导图</div><div class="chip">04 · 自测导出</div></div>',
      footer: '每一条结论，都有复习依据', footerSmall: 'Markdown / Obsidian / 完整学习包', qr: true,
    },
    {
      name: 'moments-01-player', format: 'png', width: 1080, height: 1080, dark: true,
      title: '双视角，看清课堂重点', titleSize: 56,
      subtitle: '教师画面 + 课件录屏，自由切换、聚合与对照。',
      image: assets.player, shotTop: 292, shotWidth: 740,
      footer: '课堂播放 + AI 复习助手', footerSmall: 'Windows EXE · 本地持久化 · 重启续播', qr: true,
    },
    {
      name: 'moments-02-review', format: 'png', width: 1080, height: 1080, dark: false,
      title: '结论，都能回到那一秒', titleSize: 54,
      subtitle: '原句 / 课件帧 / 思维导图 / 自测题，都能定位到视频。',
      image: assets.evidence, shotTop: 292, shotWidth: 740,
      footer: '带图笔记与 Markdown 学习包', footerSmall: 'TinyASR · SenseVoice · DeepSeek 校订', qr: true,
    },
  ];

  console.error('[promo] assets ready');
  await app.whenReady();
  console.error('[promo] Electron ready');
  await fs.mkdir(outputDir, { recursive: true });
  await fs.mkdir(profileDir, { recursive: true });
  const results = [];
  for (const spec of specs) {
    if (only && spec.name !== only) continue;
    console.error(`[promo] create ${spec.name}`);
    const window = new BrowserWindow({
      width: spec.width, height: spec.height, useContentSize: true, enableLargerThanScreen: true,
      show: false, backgroundColor: spec.dark ? '#111938' : '#F4F7FF',
      webPreferences: {
        offscreen: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
        backgroundThrottling: false, paintWhenInitiallyHidden: true,
      },
    });
    try {
      const html = page(spec);
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
        width: spec.width, height: spec.height, deviceScaleFactor: 1, mobile: false,
      });
      console.error(`[promo] loaded ${spec.name}`);
      await window.webContents.executeJavaScript(`(async()=>{
        await document.fonts.ready;
        await Promise.all([...document.images].map((image)=>image.complete ? Promise.resolve() : new Promise((resolve,reject)=>{image.addEventListener('load',resolve,{once:true});image.addEventListener('error',()=>reject(new Error('图片加载失败')),{once:true});})));
        const footer = document.querySelector('.footer').getBoundingClientRect();
        const shot = document.querySelector('.shot').getBoundingClientRect();
        const chips = document.querySelector('.chips')?.getBoundingClientRect();
        if (shot.left < 0 || shot.right > innerWidth || shot.top < 0 || shot.bottom > innerHeight) throw new Error('宣传图布局越界 '+JSON.stringify({width:innerWidth,height:innerHeight,shot:{left:shot.left,top:shot.top,width:shot.width,height:shot.height,bottom:shot.bottom},footerTop:footer.top}));
        if (${spec.shotX == null ? 'true' : 'false'} && shot.bottom > footer.top - 8) throw new Error('截图与页脚重叠');
        if (chips && (chips.top < shot.bottom || chips.bottom > footer.top)) throw new Error('标签布局越界');
        for (const selector of ['h1','.subtitle','.version','.footer-main','.footer-small','.chip']) {
          for (const element of document.querySelectorAll(selector)) {
            if (element.scrollWidth > element.clientWidth + 1) throw new Error('文字溢出：'+selector+' '+element.textContent);
          }
        }
        return {shotBottom:shot.bottom,footerTop:footer.top};
      })()`);
      console.error(`[promo] layout ${spec.name}`);
      const image = await window.webContents.capturePage({ x: 0, y: 0, width: spec.width, height: spec.height, scaleFactor: 1 });
      console.error(`[promo] captured ${spec.name}`);
      const normalized = image.getSize().width === spec.width && image.getSize().height === spec.height
        ? image : image.resize({ width: spec.width, height: spec.height, quality: 'best' });
      const target = path.join(outputDir, `${spec.name}.${spec.format}`);
      const bytes = spec.format === 'jpg' ? normalized.toJPEG(92) : normalized.toPNG();
      await fs.writeFile(target, bytes);
      results.push({ file: path.relative(root, target), width: spec.width, height: spec.height, bytes: bytes.length });
    } finally {
      window.destroy();
    }
  }
  console.log(JSON.stringify({ ok: true, releaseUrl, results }, null, 2));
  app.quit();
  }

  app.whenReady().then(renderPromos).catch(fail);
}
