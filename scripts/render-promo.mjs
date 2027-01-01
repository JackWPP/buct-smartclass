#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const { resolveBinary } = requireDesktop('./src/download-manager');
const outputDir = path.join(root, 'docs', 'assets', 'promo');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const names = [
  'readme-banner',
  'readme-feature-grid',
  'readme-architecture-v07',
  'xiaohongshu-01-cover',
  'xiaohongshu-02-timetable',
  'xiaohongshu-03-dualview',
  'xiaohongshu-04-audiostream',
  'xiaohongshu-05-vault',
  'xiaohongshu-06-review',
  'xiaohongshu-07-agent',
  'xiaohongshu-08-download',
  'moments-01-player',
  'moments-02-review',
];

if (!process.versions.electron) {
  const env = { ...process.env };
  delete env.ELECTRON_RUN_AS_NODE;
  for (const name of only ? [only] : names) {
    if (!names.includes(name)) throw new Error(`未知图片：${name}`);
    const code = await new Promise((resolve, reject) => {
      const child = spawn(requireDesktop('electron'), [fileURLToPath(import.meta.url), '--no-sandbox', '--only', name], {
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
  app.on('window-all-closed', () => {});
  const fail = (error) => {
    console.error(error?.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  const header = (index, section, subtitle = 'CLASSROOM RECAST · V0.8.0') => `<header class="mast" data-bound>
    <div class="identity"><img src="__ICON__" alt=""><div><b>BUCT 智慧课堂</b><span>${subtitle}</span></div></div>
    <div class="issue"><span>${section}</span><b>${index}</b></div>
  </header>`;

  const footer = (left = '合成课程演示 · 无真实个人信息', right = 'PAPER & INK / LOCAL FIRST') =>
    `<footer class="footer" data-bound><span>${left}</span><span>${right}</span></footer>`;

  const frame = (image, height, label = 'SYNTHETIC COURSE', position = 'left top', darkFrame = false, extraClass = '') =>
    `<figure class="appframe ${darkFrame ? 'darkframe' : ''} ${extraClass}" data-bound>
      <div class="windowbar"><i></i><span>${label}</span><b>V0.8.0</b></div>
      <img src="${image}" style="height:${height}px;object-position:${position}" alt="纸墨课程学习界面">
    </figure>`;

  const metrics = (items) => `<section class="metrics" data-bound>${items.map(([value, label]) => `<div><strong data-fit>${value}</strong><span data-fit>${label}</span></div>`).join('')}</section>`;
  const chips = (items) => `<div class="chips" data-bound>${items.map((item) => `<span>${item}</span>`).join('')}</div>`;
  const title = (text, subtitle = '', eyebrow = '') => `<div class="hero" data-bound>${eyebrow ? `<div class="eyebrow-pill" data-fit>${eyebrow}</div>` : ''}<h1 data-fit>${text}</h1>${subtitle ? `<p data-fit>${subtitle}</p>` : ''}</div>`;

  const css = `
    :root{font-family:'PingFang SC','HarmonyOS Sans SC','Source Han Sans SC','Noto Sans CJK SC','Microsoft YaHei UI','Microsoft YaHei',sans-serif;color-scheme:light}
    *{box-sizing:border-box}
    html,body{margin:0;width:100%;height:100%;overflow:hidden}
    body{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
    .page{--bg:#F8F9F5;--surface:#FFFFFF;--ink:#141513;--text:#2B2C28;--sub:#71736E;--line:#E5E7E0;--tint:#F2F7E9;--green:#8BC41C;--accent:#466A0A;position:relative;width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--ink)}
    .page.dark{--bg:#181A17;--surface:#1D1F1B;--ink:#F5F6EF;--text:#EBECE5;--sub:#B5B8AC;--line:#373A33;--tint:#252E1A;--green:#B3DF60;--accent:#B3DF60;color-scheme:dark}

    .poster{padding:48px 60px 36px}
    .square{padding:38px 44px 28px}
    .banner{padding:40px 56px 28px}
    .gridpage{padding:32px 54px 24px}
    .archpage{padding:30px 54px 22px}

    .mast{height:54px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:14px}
    .identity{display:flex;align-items:center;gap:13px}
    .identity img{width:42px;height:42px;border-radius:10px}
    .identity b{display:block;font-size:19px;font-weight:600;letter-spacing:.4px}
    .identity span{display:block;margin-top:2px;font:11px/1.3 Consolas,monospace;letter-spacing:2px;color:var(--sub)}
    .issue{display:flex;align-items:center;gap:18px;font-family:Consolas,monospace}
    .issue span{font-size:12px;letter-spacing:1.8px;color:var(--sub)}
    .issue b{font-size:28px;line-height:1;font-weight:500;color:var(--accent)}

    .hero{margin-top:34px;position:relative}
    .eyebrow-pill{display:inline-flex;align-items:center;gap:8px;padding:7px 14px;border-radius:999px;background:var(--tint);border:1px solid var(--line);color:var(--accent);font:600 14px/1.2 Consolas,'Microsoft YaHei UI',sans-serif;letter-spacing:.8px;margin-bottom:16px}
    .hero h1{margin:0;font-size:64px;line-height:1.17;letter-spacing:-2.4px;font-weight:700}
    .hero h1 em{font-style:normal;color:var(--accent)}
    .hero p{margin:16px 0 0;font-size:23px;line-height:1.56;color:var(--sub);letter-spacing:.1px}

    .shots{margin-top:28px;position:relative}
    .appframe{margin:0;border:1px solid var(--line);border-radius:13px;overflow:hidden;background:#FFFFFF;color:#141513}
    .appframe.darkframe{background:#181A17;border-color:#373A33;color:#EBECE5}
    .windowbar{height:32px;display:flex;align-items:center;gap:9px;padding:0 14px;background:#F8F9F5;border-bottom:1px solid #E5E7E0;color:#71736E;font:10px/1 Consolas,monospace;letter-spacing:1.2px}
    .appframe.darkframe .windowbar{background:#21241F;border-bottom-color:#373A33;color:#B5B8AC}
    .windowbar i{display:block;width:7px;height:7px;background:#8BC41C;border-radius:50%;flex:none}
    .appframe.darkframe .windowbar i{background:#B3DF60}
    .windowbar b{margin-left:auto;font-weight:500;color:#466A0A}
    .appframe.darkframe .windowbar b{color:#B3DF60}
    .appframe>img{display:block;width:100%;object-fit:cover}

    .metrics{display:grid;grid-template-columns:repeat(3,1fr);margin-top:22px;border-top:1px solid var(--line);border-bottom:1px solid var(--line);background:var(--surface)}
    .metrics>div{padding:17px 18px 16px}
    .metrics>div+div{border-left:1px solid var(--line)}
    .metrics strong{display:block;font:700 24px/1.22 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}
    .metrics span{display:block;margin-top:6px;font-size:15px;line-height:1.4;color:var(--sub)}

    .chips{display:flex;gap:10px;margin-top:20px;flex-wrap:wrap}
    .chips span{padding:9px 15px;background:var(--tint);border:1px solid var(--line);border-radius:6px;color:var(--accent);font-size:15px;font-weight:500}
    .chips span:nth-child(odd){background:var(--surface);color:var(--ink)}
    .page.dark .chips span:nth-child(odd){background:#222520;color:#F5F6EF}

    .note{margin-top:18px;padding:15px 18px;border-left:3px solid var(--green);background:var(--tint);border-radius:0 8px 8px 0;font-size:17px;line-height:1.58;color:var(--text)}
    .note span{display:block;margin-top:3px;font-size:15px;color:var(--sub)}

    .footer{position:absolute;left:60px;right:60px;bottom:28px;display:flex;justify-content:space-between;padding-top:14px;border-top:1px solid var(--line);font:11px/1.4 Consolas,'Microsoft YaHei UI',sans-serif;letter-spacing:1.1px;color:var(--sub)}
    .banner .footer{left:56px;right:56px;bottom:24px}
    .gridpage .footer{left:54px;right:54px;bottom:20px}
    .archpage .footer{left:54px;right:54px;bottom:18px}
    .square .footer{left:44px;right:44px;bottom:22px}

    /* README Banner (1600x800) */
    .banner .mast{height:48px;padding-bottom:12px}
    .banner .identity img{width:38px;height:38px}
    .banner .identity b{font-size:17px}
    .banner .issue b{font-size:24px}
    .banner-grid{margin-top:26px;display:grid;grid-template-columns:612px 1fr;gap:34px;align-items:start}
    .banner-copy{padding-top:18px}
    .banner-copy .eyebrow{display:inline-flex;align-items:center;gap:8px;padding:6px 12px;border-radius:999px;background:var(--tint);border:1px solid var(--line);font:600 12px/1.2 Consolas,monospace;letter-spacing:1.6px;color:var(--accent);margin-bottom:20px}
    .banner-copy h1{font-size:56px;line-height:1.18;letter-spacing:-2.4px;font-weight:700;margin:0}
    .banner-copy h1 em{font-style:normal;color:var(--accent)}
    .banner-copy .rule{width:52px;height:5px;background:var(--green);border-radius:3px;margin:24px 0 20px}
    .banner-copy p{font-size:20px;line-height:1.62;color:var(--text);margin:0}
    .banner-pills{display:flex;gap:8px;margin-top:22px;flex-wrap:wrap}
    .banner-pills span{padding:7px 12px;border-radius:6px;background:var(--surface);border:1px solid var(--line);font:600 13px/1.2 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}
    .banner-copy small{display:block;margin-top:22px;font:12px/1.6 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--sub);letter-spacing:.7px}
    .banner-stage{position:relative;height:584px}
    .banner-main{position:relative;z-index:1}
    .banner-inset{position:absolute;right:12px;bottom:0;width:438px;z-index:2;box-shadow:0 16px 38px rgba(20,21,19,.13)}

    /* README 2x2 Feature Grid (1600x980) */
    .gridpage .mast{height:46px;padding-bottom:12px}
    .gridpage .identity img{width:36px;height:36px}
    .gridpage .identity b{font-size:17px}
    .gridpage .issue b{font-size:22px}
    .feature-grid{margin-top:18px;display:grid;grid-template-columns:repeat(2,1fr);gap:18px}
    .fcard{background:var(--surface);border:1px solid var(--line);border-radius:13px;padding:15px 17px 15px;display:flex;flex-direction:column;gap:11px}
    .fcard-head{display:flex;align-items:baseline;gap:11px}
    .fcard-num{flex:none;padding:3px 9px;border-radius:5px;background:var(--tint);border:1px solid var(--line);font:700 13px/1.2 Consolas,monospace;color:var(--accent)}
    .fcard-title{font-size:19px;font-weight:700;color:var(--ink);letter-spacing:-.3px}
    .fcard-sub{margin-left:auto;font-size:13px;color:var(--sub)}
    .fcard-shot{border:1px solid var(--line);border-radius:9px;overflow:hidden;background:#F8F9F5}
    .fcard-shot.darkshot{background:#181A17;border-color:#373A33}
    .fcard-shot img{display:block;width:100%;height:316px;object-fit:cover}

    /* README Architecture v0.8.0 (1600x680) */
    .archpage .mast{height:44px;padding-bottom:11px}
    .archpage .identity img{width:34px;height:34px}
    .archpage .identity b{font-size:16px}
    .archpage .issue b{font-size:20px}
    .arch-grid{margin-top:18px;display:grid;grid-template-columns:560px 1fr;gap:26px;align-items:stretch}
    .arch-art{background:var(--surface);border:1px solid var(--line);border-radius:14px;overflow:hidden;display:flex;flex-direction:column}
    .arch-art img{display:block;width:100%;height:404px;object-fit:cover;object-position:center}
    .arch-kpis{flex:1;display:grid;grid-template-columns:repeat(3,1fr);background:var(--tint);border-top:1px solid var(--line)}
    .arch-kpis>div{padding:15px 14px;display:flex;flex-direction:column;justify-content:center}
    .arch-kpis>div+div{border-left:1px solid var(--line)}
    .arch-kpis strong{font:700 24px/1.15 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}
    .arch-kpis span{margin-top:5px;font-size:13px;color:var(--sub)}
    .arch-right{display:flex;flex-direction:column;justify-content:center;gap:18px}
    .arch-lead h2{margin:0;font-size:28px;line-height:1.28;letter-spacing:-.8px;font-weight:700}
    .arch-lead h2 em{font-style:normal;color:var(--accent)}
    .arch-lead p{margin:8px 0 0;font-size:15px;line-height:1.52;color:var(--sub)}
    .stages{margin-top:0;display:grid;gap:13px}
    .stage{display:grid;grid-template-columns:42px 1fr auto;gap:14px;align-items:center;padding:15px 17px;background:var(--surface);border:1px solid var(--line);border-radius:11px}
    .stage-num{width:38px;height:38px;border-radius:9px;background:var(--tint);border:1px solid var(--line);display:flex;align-items:center;justify-content:center;font:700 15px/1 Consolas,monospace;color:var(--accent)}
    .stage-body b{display:block;font-size:16px;font-weight:700;color:var(--ink)}
    .stage-body span{display:block;margin-top:3px;font-size:13px;line-height:1.45;color:var(--sub)}
    .stage-tag{padding:6px 11px;border-radius:6px;background:var(--tint);border:1px solid var(--line);font:600 12px/1.2 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent);white-space:nowrap}

    /* Xiaohongshu Cover Collage */
    .cover-stage{position:relative;margin-top:24px;height:864px}
    .cover-art{border:1px solid var(--line);border-radius:15px;overflow:hidden;background:var(--surface)}
    .cover-art img{display:block;width:100%;height:500px;object-fit:cover;object-position:center 48%}
    .cover-preview{position:absolute;left:24px;right:24px;bottom:0;z-index:2;box-shadow:0 18px 42px rgba(20,21,19,.12)}

    /* Audio Stream Slide 04 Split Artwork + Meter */
    .audio-hero{display:grid;grid-template-columns:540px 1fr;gap:18px;align-items:stretch}
    .audio-art{border:1px solid var(--line);border-radius:13px;overflow:hidden;background:var(--surface)}
    .audio-art img{display:block;width:100%;height:282px;object-fit:cover;object-position:center}
    .audio-card{background:var(--surface);border:1px solid var(--line);border-radius:13px;padding:22px 24px;display:flex;flex-direction:column;justify-content:space-between}
    .audio-card .tag{font:600 12px/1.2 Consolas,monospace;letter-spacing:1.4px;color:var(--accent)}
    .bar-row{margin-top:12px}
    .bar-meta{display:flex;justify-content:space-between;font-size:15px;color:var(--text);margin-bottom:7px}
    .bar-meta b{font-family:Consolas,'Microsoft YaHei UI',sans-serif}
    .bar-track{height:14px;border-radius:999px;background:#ECEEE8;overflow:hidden}
    .bar-fill{height:100%;border-radius:999px}
    .bar-fill.full{width:100%;background:#C9CDC2}
    .bar-fill.slim{width:6.5%;min-width:18px;background:var(--green)}
    .audio-saving{margin-top:14px;padding:12px 14px;border-radius:9px;background:var(--tint);border:1px solid var(--line);display:flex;align-items:baseline;justify-content:space-between}
    .audio-saving strong{font:700 28px/1 Consolas,monospace;color:var(--accent)}
    .audio-saving span{font-size:14px;color:var(--text)}

    /* Stacked Dual Frames */
    .stack{display:grid;gap:16px}

    /* Dark Agent Flow */
    .agent-flow{display:grid;grid-template-columns:1fr auto 1fr auto 1fr;align-items:center;gap:12px;margin-top:20px;border-top:1px solid var(--line);padding-top:18px}
    .agent-flow div{padding:12px 14px;border-radius:9px;background:var(--surface);border:1px solid var(--line);font:700 15px/1.35 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}
    .agent-flow div span{display:block;font:400 13px/1.45 'Microsoft YaHei UI',sans-serif;color:var(--sub);margin-top:4px}
    .agent-flow b{font-weight:400;color:var(--sub);font-size:18px}
    .fine{font-size:14px;line-height:1.58;color:var(--sub);margin-top:14px}

    /* Slide 08 Download Quickstart */
    .steps3{margin-top:20px;display:grid;grid-template-columns:repeat(3,1fr);gap:14px}
    .step-card{background:var(--surface);border:1px solid var(--line);border-radius:11px;padding:16px 16px 15px}
    .step-card i{display:inline-block;font:700 12px/1.2 Consolas,monospace;padding:4px 8px;border-radius:5px;background:var(--tint);color:var(--accent);font-style:normal}
    .step-card b{display:block;margin-top:10px;font-size:18px;font-weight:700;color:var(--ink)}
    .step-card p{margin:6px 0 0;font-size:14px;line-height:1.5;color:var(--sub)}
    .plat-grid{margin-top:16px;display:grid;grid-template-columns:repeat(2,1fr);gap:12px}
    .plat-card{background:var(--surface);border:1px solid var(--line);border-radius:10px;padding:13px 16px;display:flex;flex-direction:column;gap:4px}
    .plat-card b{font-size:16px;font-weight:700;color:var(--ink)}
    .plat-card span{font:13px/1.45 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--sub)}
    .dl-bar{margin-top:16px;padding:14px 18px;border-radius:10px;background:var(--tint);border:1px solid var(--line);display:flex;align-items:center;justify-content:space-between;font-size:15px;color:var(--text)}
    .dl-bar b{font-family:Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}

    /* WeChat Moments Square (1080x1080) */
    .square .mast{height:46px;padding-bottom:12px}
    .square .identity img{width:34px;height:34px}
    .square .identity b{font-size:16px}
    .square .identity span{font-size:9px;letter-spacing:1.6px}
    .square .issue b{font-size:22px}
    .square .issue span{font-size:10px}
    .square .hero{margin-top:24px}
    .square .hero h1{font-size:44px;line-height:1.18;letter-spacing:-1.8px}
    .square .hero p{font-size:19px;margin-top:10px;line-height:1.48}
    .square .shots{margin-top:20px}
    .square .windowbar{height:27px;font-size:9px}
    .square .chips{margin-top:16px;gap:8px}
    .square .chips span{font-size:14px;padding:8px 13px}
    .sq-stage{position:relative;height:598px}
    .sq-inset{position:absolute;right:12px;bottom:0;width:458px;z-index:2;box-shadow:0 16px 36px rgba(20,21,19,.14)}
    .sq-pair{display:grid;grid-template-columns:1fr 1fr;gap:14px}
    .sq-strip{margin-top:14px;display:grid;grid-template-columns:270px 1fr;background:var(--surface);border:1px solid var(--line);border-radius:12px;overflow:hidden}
    .sq-strip img{display:block;width:100%;height:192px;object-fit:cover;object-position:center}
    .sq-strip-body{padding:16px 20px;display:grid;gap:10px;align-content:center;border-left:1px solid var(--line)}
    .sq-stat{display:flex;align-items:baseline;gap:12px}
    .sq-stat strong{font:700 20px/1.2 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent);min-width:118px}
    .sq-stat span{font-size:14px;color:var(--text)}
  `;

  function documentFor(spec) {
    return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style><body><div class="page ${spec.kind} ${spec.dark ? 'dark' : ''}">${spec.body}</div></body></html>`;
  }

  function normalizePng(png, width, height) {
    const result = spawnSync(resolveBinary('ffmpeg'), [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale=${width}:${height}:flags=lanczos`,
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
    ], { input: png, windowsHide: true, timeout: 30000, maxBuffer: 48 * 1024 * 1024 });
    if (result.error || result.status !== 0 || !result.stdout?.length) throw new Error(result.error?.message || result.stderr?.toString() || 'PNG 尺寸归一化失败');
    return result.stdout;
  }

  async function renderPromos() {
    const dataUrl = async (rel) => {
      const ext = path.extname(rel).toLowerCase();
      const mime = ext === '.jpg' || ext === '.jpeg' ? 'image/jpeg' : 'image/png';
      return `data:${mime};base64,${(await fs.readFile(path.join(root, 'docs', 'assets', rel))).toString('base64')}`;
    };

    const [
      timetable, dualview, vault, cli, mcp, tasks, courses, study, mindmap,
      heroDesk, audioEditorial, icon,
    ] = await Promise.all([
      dataUrl('promo/sources/timetable.png'),
      dataUrl('promo/sources/dualview.png'),
      dataUrl('promo/sources/vault.png'),
      dataUrl('promo/sources/cli.png'),
      dataUrl('promo/sources/mcp.png'),
      dataUrl('promo/sources/tasks.png'),
      dataUrl('promo/sources/courses.png'),
      dataUrl('promo/sources/study.png'),
      dataUrl('promo/sources/mindmap.png'),
      dataUrl('promo/illustrations/hero-desk-v07.jpg'),
      dataUrl('promo/illustrations/audio-stream-editorial.jpg'),
      dataUrl('icon.png'),
    ]);

    const specs = [
      // 1. README Hero Banner (1600x800, JPEG)
      {
        name: 'readme-banner', format: 'jpg', kind: 'banner', width: 1600, height: 800,
        body: `${header('00', 'V0.8.0 · FLAGSHIP STUDY WORKBENCH')}
          <div class="banner-grid">
            <div class="banner-copy" data-bound>
              <div class="eyebrow">V0.8.0 · PAPER &amp; INK · LOCAL FIRST</div>
              <h1 data-fit>把课堂录播，<br>读成<em>自己的知识。</em></h1>
              <div class="rule"></div>
              <p data-fit>Tailscale 双机绑定 · 校园主机 AI<br>7 天课表 · 双画面 · 纯音频转写 · PI 知识库</p>
              <div class="banner-pills" data-bound>
                <span>共享登录与录播中转</span>
                <span>PI 一次课讲义</span>
                <span>9 工具内置 MCP</span>
              </div>
              <small data-fit>WINDOWS X64 (NSIS / PORTABLE / ZIP) · macOS ARM64 (DMG) · CLI</small>
            </div>
            <div class="banner-stage" data-bound>
              <div class="banner-main">${frame(timetable, 476, '7-DAY TIMETABLE · CLASS MEETING', 'left top')}</div>
              <div class="banner-inset">${frame(dualview, 252, 'DUAL-VIEW · 并排对照', 'center 62%')}</div>
            </div>
          </div>
          ${footer('真实纸墨界面 + 合成课程数据 · 无真实个人信息', 'BUCT SMARTCLASS v0.8.0 / PAPER & INK')}`,
      },

      // 2. README 2x2 Feature Grid (1600x980, PNG)
      {
        name: 'readme-feature-grid', format: 'png', kind: 'gridpage', width: 1600, height: 980,
        body: `${header('01–04', 'V0.8.0 · FOUR FLAGSHIP VIEWS')}
          <div class="feature-grid">
            <article class="fcard" data-bound>
              <div class="fcard-head">
                <span class="fcard-num">01</span>
                <span class="fcard-title" data-fit>7 天智能课表 · 一次课聚合</span>
                <span class="fcard-sub">一键连播 / 下载 / PI 总结</span>
              </div>
              <div class="fcard-shot"><img src="${timetable}" style="object-position:left top" alt="7 天智能课表"></div>
            </article>
            <article class="fcard" data-bound>
              <div class="fcard-head">
                <span class="fcard-num">02</span>
                <span class="fcard-title" data-fit>板书 + PPT 双画面同步</span>
                <span class="fcard-sub">并排对照 / 画中画 / 互换视角</span>
              </div>
              <div class="fcard-shot"><img src="${dualview}" style="object-position:center 78%" alt="双画面同步播放"></div>
            </article>
            <article class="fcard" data-bound>
              <div class="fcard-head">
                <span class="fcard-num">03</span>
                <span class="fcard-title" data-fit>PI Agent 一次课知识库</span>
                <span class="fcard-sub">跨讲锚点 · 板书推导 · Markdown Vault</span>
              </div>
              <div class="fcard-shot"><img src="${vault}" style="object-position:left top" alt="PI Agent 知识库"></div>
            </article>
            <article class="fcard" data-bound>
              <div class="fcard-head">
                <span class="fcard-num">04</span>
                <span class="fcard-title" data-fit>Node CLI + 内置 MCP</span>
                <span class="fcard-sub">Obsidian 导出 · 9 工具 stdio JSON-RPC</span>
              </div>
              <div class="fcard-shot darkshot"><img src="${cli}" style="object-position:left top" alt="Node CLI 与 MCP"></div>
            </article>
          </div>
          ${footer('真实纸墨桌面端与 Node CLI 实录（合成课程数据）', 'CLASSROOM RECAST v0.8.0 / FEATURE MATRIX')}`,
      },

      // 3. README Architecture Diagram (1600x680, PNG)
      {
        name: 'readme-architecture-v07', format: 'png', kind: 'archpage', width: 1600, height: 680,
        body: `${header('FLOW', 'ZERO-CACHE AUDIO-FIRST ARCHITECTURE')}
          <div class="arch-grid">
            <section class="arch-art" data-bound>
              <img src="${audioEditorial}" alt="纯音频零缓存流水线示意">
              <div class="arch-kpis">
                <div><strong>−97.6%</strong><span>带宽节省（实测）</span></div>
                <div><strong>17 MB</strong><span>替代 734 MB 录播</span></div>
                <div><strong>0 落盘</strong><span>零 MP4 缓存占用</span></div>
              </div>
            </section>
            <section class="arch-right" data-bound>
              <div class="arch-lead">
                <h2 data-fit>734 MB 录播 → <em>17 MB 纯音频直取</em>，不下载视频也能出讲义</h2>
                <p data-fit>从虚拟音轨切片、Range 双机位抽帧到本地多核转写与 PI 知识库持久化，全链路零冗余缓存。</p>
              </div>
              <div class="stages">
                <div class="stage">
                  <div class="stage-num">01</div>
                  <div class="stage-body">
                    <b>/stream-audio/ 纯音频直取 + Range 双机位抽帧</b>
                    <span>仅解析 MP4 MOOV 与 AAC 音轨，按时间点 Range 按需截取 PPT 与板书关键帧。</span>
                  </div>
                  <span class="stage-tag">17 MB · −97.6%</span>
                </div>
                <div class="stage">
                  <div class="stage-num">02</div>
                  <div class="stage-body">
                    <b>SenseVoice / TinyASR 多核本地转写</b>
                    <span>离线输出句级时间戳与术语修正，支持 12 课时夜间队列断点续跑与自动释放缓存。</span>
                  </div>
                  <span class="stage-tag">本地离线 · 稳态</span>
                </div>
                <div class="stage">
                  <div class="stage-num">03</div>
                  <div class="stage-body">
                    <b>PI Agent 一次课多模态合成讲义</b>
                    <span>跨连堂 3 节融合逐字稿、PPT 与 capture_video_frame 补抓板书，生成可回跳证据锚点。</span>
                  </div>
                  <span class="stage-tag">T… / F… 回跳</span>
                </div>
                <div class="stage">
                  <div class="stage-num">04</div>
                  <div class="stage-body">
                    <b>本地 Vault 持久化 · Obsidian / ZIP / MCP 输出</b>
                    <span>写入 SQLite 与 Markdown 知识库，一键导出 4 种学习格式或通过 buct-sc mcp 直连外部 Agent。</span>
                  </div>
                  <span class="stage-tag">9 工具 · 3 资源</span>
                </div>
              </div>
            </section>
          </div>
          ${footer('带宽实测基于标准单节 1080p 课堂录播 · 全链路本地优先', 'AUDIO-FIRST PIPELINE / V0.8.0')}`,
      },

      // 4. Xiaohongshu 01 Cover (1242x1656)
      {
        name: 'xiaohongshu-01-cover', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('01', 'V0.8.0 · WIN & MAC FREE')}
          ${title(
            '北化人期末救命！<br><em>17MB 免下载转写</em>＋AI 写讲义',
            '7 天课表连堂聚合 · 板书+PPT 双画面 · AI 读 PPT 补抓板书 · 本地知识库',
            'BUCT 智慧课堂 v0.8.0 · Win & Mac 双端免费下载'
          )}
          <div class="cover-stage" data-bound>
            <div class="cover-art"><img src="${heroDesk}" alt="暖纸墨韵学习书桌"></div>
            <div class="cover-preview">${frame(timetable, 412, 'CLASSROOM RECAST v0.8.0 / 7-DAY TIMETABLE', 'left top')}</div>
          </div>
          ${metrics([
            ['97.6% 省流', '734MB 录播只拉 17MB 纯音频'],
            ['一次课 3 节聚合', '7 天课表一键连播与 PI 总结'],
            ['Win & Mac 双端', 'NSIS / Portable / Apple Silicon'],
          ])}
          ${footer('合成课程演示 · 零真实个人信息', 'SLIDE 01 / 08 · PAPER & INK')}`,
      },

      // 5. Xiaohongshu 02 Timetable (1242x1656)
      {
        name: 'xiaohongshu-02-timetable', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('02', 'TIMETABLE · CLASS MEETING')}
          ${title(
            '连堂三节，<br>自动聚成<em>一次课。</em>',
            '不再一节一节点开视频！7 天智能课表按周次与节次自动归组，学习进度一眼看清。'
          )}
          <div class="shots">${frame(timetable, 748, '7-DAY TIMETABLE / CLASS MEETING GRID', 'left top')}</div>
          ${chips(['一键整次课连播', '整次课批量下载', '一键 PI 智能总结', '自动同步学习进度'])}
          <div class="note" data-bound>第 3 周 周一 3–5 节 · 3 课时 · 09:50–12:15<span>课表卡片直达播放、下载与 PI 总结，考前找课时间归零。</span></div>
          ${footer('合成课程演示 · 无真实个人信息', 'SLIDE 02 / 08 · TIMETABLE')}`,
      },

      // 6. Xiaohongshu 03 Dual-View (1242x1656)
      {
        name: 'xiaohongshu-03-dualview', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('03', 'DUAL-VIEW · SYNC PLAYBACK')}
          ${title(
            '板书 + PPT，<br><em>双画面</em>同步对照。',
            '课件录屏与教师黑板画面毫秒级对齐；支持并排对照、画中画与主副视角一键互换。'
          )}
          <div class="shots">${frame(dualview, 748, 'DUAL-VIEW / VGA + VIDEO1 SYNCHRONIZED', 'center center')}</div>
          ${chips(['并排对照', '画中画 PiP', '主副视角互换', '倍速与 A/B 快捷键'])}
          <div class="note" data-bound>一边对照 PPT 公式，一边紧盯黑板推导，告别来回切机位。<span>支持时间点原画面截图，板书细节一键收进课堂笔记。</span></div>
          ${footer('合成课程演示 · 无真实个人信息', 'SLIDE 03 / 08 · DUAL-VIEW')}`,
      },

      // 7. Xiaohongshu 04 Pure Audio Stream (1242x1656)
      {
        name: 'xiaohongshu-04-audiostream', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('04', 'ZERO-CACHE · PURE AUDIO')}
          ${title(
            '只拉 <em>17MB 纯音频</em>，<br>不存 734MB 视频。',
            '独创 /stream-audio/ 虚拟纯音频直取，只抓音轨与关键帧；12 课时通宵队列稳态跑完。'
          )}
          <div class="shots">
            <div class="audio-hero" data-bound>
              <div class="audio-art"><img src="${audioEditorial}" alt="纯音频提取示意"></div>
              <div class="audio-card">
                <div>
                  <div class="tag">BANDWIDTH COMPARISON · 实测单节 1080P</div>
                  <div class="bar-row">
                    <div class="bar-meta"><span>传统整课视频下载</span><b>734 MB</b></div>
                    <div class="bar-track"><div class="bar-fill full"></div></div>
                  </div>
                  <div class="bar-row">
                    <div class="bar-meta"><span>/stream-audio/ 纯音频直取</span><b style="color:var(--accent)">17 MB</b></div>
                    <div class="bar-track"><div class="bar-fill slim"></div></div>
                  </div>
                </div>
                <div class="audio-saving">
                  <strong>−97.6%</strong>
                  <span>流量直降 · 零 MP4 落盘</span>
                </div>
              </div>
            </div>
            <div style="margin-top:16px">${frame(tasks, 524, 'UNIFIED QUEUE / 12-LECTURE ZERO-CACHE BATCH', 'left 46%')}</div>
          </div>
          ${metrics([
            ['97.6% 省流', '仅拉取 2.4% 流量完成转写'],
            ['0 MP4 落盘', '免下载零缓存不占电脑硬盘'],
            ['12 课时稳态队列', '断网续传 · 通宵批处理'],
          ])}
          ${footer('合成课程演示 · 实测基于标准 1080p 课堂录播', 'SLIDE 04 / 08 · STREAM-AUDIO')}`,
      },

      // 8. Xiaohongshu 05 PI Agent Vault (1242x1656)
      {
        name: 'xiaohongshu-05-vault', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('05', 'PI AGENT · KNOWLEDGE VAULT')}
          ${title(
            'AI 自己读 PPT、<br><em>补抓板书</em>、写讲义。',
            '嵌入式 PI Agent 聚合一次完整课的语音、课件与笔记，遇到缺失推导主动补帧核验。'
          )}
          <div class="shots">${frame(vault, 748, 'PI KNOWLEDGE VAULT / CLASS MEETING SYNTHESIS', 'left top')}</div>
          ${chips(['自动纠错专业术语', 'capture_video_frame 补帧', '板书公式推导', '考前自测题'])}
          <div class="note" data-bound>L1:P01 · L2:T012 · 每条结论均附跨讲可点击证据锚点。<span>点一下直接回到对应课时精确秒数；AI 输出仍建议核对课堂原文。</span></div>
          ${footer('合成课程演示 · 无真实个人信息', 'SLIDE 05 / 08 · PI VAULT')}`,
      },

      // 9. Xiaohongshu 06 Workbench & 4-Format Export (1242x1656)
      {
        name: 'xiaohongshu-06-review', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('06', '5-TAB WORKBENCH · 4 FORMATS')}
          ${title(
            '每个结论，都能点回<br><em>原课那一秒。</em>',
            '导读、笔记、逐字稿、思维导图与自测共享时间轴；四种格式一键导出，沉淀成个人知识库。'
          )}
          <div class="shots stack">
            ${frame(study, 454, 'AI GUIDE / CLICKABLE INLINE T001 & F001 ANCHORS', 'left top')}
            ${frame(mindmap, 388, 'INTERACTIVE MINDMAP / TIME-LINKED BRANCHES', 'left top')}
          </div>
          ${chips(['可点击内联锚点', 'Markdown', 'Obsidian 双链', 'JSON 结构化', 'ZIP 完整学习包'])}
          <div class="note" data-bound>看导图理清全章脉络，点锚点直跳原课核对公式与原话。<span>全部笔记与截图留在本地 SQLite + Markdown 目录，不锁平台。</span></div>
          ${footer('合成课程演示 · 无真实个人信息', 'SLIDE 06 / 08 · WORKBENCH')}`,
      },

      // 10. Xiaohongshu 07 Agent-Native CLI & MCP (1242x1656, Dark Ink)
      {
        name: 'xiaohongshu-07-agent', format: 'png', kind: 'poster', width: 1242, height: 1656, dark: true,
        body: `${header('07', 'AGENT-NATIVE · CLI & MCP', 'BUCT-SC · STDIO JSON-RPC 2.0')}
          ${title(
            '课堂知识库，<br><em>连上 MCP 客户端。</em>',
            '自带 Node CLI（buct-sc）与内置 stdio MCP Server，让 AI 编程助手直接检索你的课堂笔记。'
          )}
          <div class="shots stack">
            ${frame(cli, 424, 'BUCT-SC NODE CLI / STUDY LIST · OBSIDIAN · MCP CONFIG', 'left top', true)}
            ${frame(mcp, 452, 'BUCT-SC MCP / 9 TOOLS · 3 LIVE RESOURCES', 'left top', true)}
          </div>
          <div class="agent-flow" data-bound>
            <div>LOCAL VAULT<span>SQLite · Markdown 知识库</span></div>
            <b>→</b>
            <div>BUCT-SC MCP<span>9 工具 · 3 只读资源</span></div>
            <b>→</b>
            <div>AI CLIENTS<span>标准 MCP 客户端</span></div>
          </div>
          <div class="fine" data-bound>只读脱敏边界：MCP 与学习接口只读已保存的课堂讲义、逐字稿与笔记，绝不访问会话 Cookie、WebVPN ticket 或 LLM API Key。</div>
          ${footer('真实 Node CLI & MCP 协议响应（合成课程数据）', 'SLIDE 07 / 08 · AGENT-NATIVE')}`,
      },

      // 11. Xiaohongshu 08 Win & Mac Quickstart (1242x1656, ZERO QR codes)
      {
        name: 'xiaohongshu-08-download', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('08', 'QUICKSTART · WIN & MAC')}
          ${title(
            '<em>Win &amp; Mac 双端</em>，<br>三步上手免费用。',
            '在 GitHub Releases 获取 v0.8.0 和 SHA-256 校验文件。校外可通过 Tailscale 双机绑定访问课程。'
          )}
          <div class="shots">${frame(courses, 558, 'COURSE LIBRARY / READY IN 60 SECONDS', 'left top')}</div>
          <section class="steps3" data-bound>
            <div class="step-card">
              <i>STEP 01</i>
              <b>下载对应系统包</b>
              <p>前往 GitHub Releases v0.8.0 获取安装包并核对校验和。</p>
            </div>
            <div class="step-card">
              <i>STEP 02</i>
              <b>扫码或连 WebVPN</b>
              <p>手机智慧课堂扫码登录；校外一键启用内置 WebVPN 认证。</p>
            </div>
            <div class="step-card">
              <i>STEP 03</i>
              <b>课表一键出讲义</b>
              <p>选中连堂课程，纯音频省流转写并生成 PI 一次课知识库。</p>
            </div>
          </section>
          <section class="plat-grid" data-bound>
            <div class="plat-card">
              <b>Windows 10 / 11 x64</b>
              <span>NSIS 安装包 · Portable 单文件 · 绿色 ZIP</span>
            </div>
            <div class="plat-card">
              <b>macOS 13+ Apple Silicon</b>
              <span>arm64 DMG 镜像 · ZIP（内置 FFmpeg 9.1）</span>
            </div>
            <div class="plat-card">
              <b>Node CLI + 内置 MCP</b>
              <span>buct-sc（Node 22.5+ · 9 工具 stdio Server）</span>
            </div>
            <div class="plat-card">
              <b>Python 零依赖 CLI</b>
              <span>sc / sc.cmd / wheel（Python 3.10+ 跨平台）</span>
            </div>
          </section>
          <div class="dl-bar" data-bound>
            <span>GitHub 搜索：<b>JackWPP/buct-smartclass</b> → Releases <b>v0.8.0</b></span>
            <span>独立第三方 · MITNC-1.0</span>
          </div>
          ${footer('无二维码 · 请认准 GitHub Releases 官方构建与校验和', 'SLIDE 08 / 08 · DOWNLOAD')}`,
      },

      // 12. WeChat Moments 01 (1080x1080)
      {
        name: 'moments-01-player', format: 'png', kind: 'square', width: 1080, height: 1080,
        body: `${header('01', 'V0.8.0 · TIMETABLE & DUAL-VIEW')}
          ${title(
            '连堂课表＋<em>双画面对照</em>。',
            '7 天智能课表自动合并三节连堂，板书与 PPT 同步播放。'
          )}
          <div class="shots sq-stage" data-bound>
            <div>${frame(timetable, 494, '7-DAY TIMETABLE / CLASS MEETING', 'left top')}</div>
            <div class="sq-inset">${frame(dualview, 274, 'DUAL-VIEW · 并排对照', 'center 62%')}</div>
          </div>
          ${chips(['7 天课表聚合', '板书+PPT 并排对照', '一键连播与 PI 总结'])}
          ${footer('合成课程演示 · Win & Mac v0.8.0', 'MOMENTS 01 / 02')}`,
      },

      // 13. WeChat Moments 02 (1080x1080)
      {
        name: 'moments-02-review', format: 'png', kind: 'square', width: 1080, height: 1080,
        body: `${header('02', 'V0.8.0 · PI VAULT & MCP')}
          ${title(
            '17MB 纯音频转写，<em>直进知识库。</em>',
            '省流 97.6% 免缓存生成一次课讲义，内置 MCP 直连外部 AI 助手。'
          )}
          <div class="shots">
            <div class="sq-pair">
              ${frame(vault, 324, 'PI KNOWLEDGE VAULT', 'left top')}
              ${frame(mcp, 324, 'BUILT-IN MCP SERVER', 'left top', true)}
            </div>
            <div class="sq-strip" data-bound>
              <img src="${audioEditorial}" alt="纯音频省流示意">
              <div class="sq-strip-body">
                <div class="sq-stat"><strong>−97.6% 省流</strong><span>17MB 纯音频替代 734MB 视频</span></div>
                <div class="sq-stat"><strong>0 MP4 落盘</strong><span>12 课时夜间免缓存队列稳态</span></div>
                <div class="sq-stat"><strong>9 工具 MCP</strong><span>一键接入 MCP 客户端</span></div>
              </div>
            </div>
          </div>
          ${chips(['纯音频省流 97.6%', 'PI 一次课讲义', 'Node CLI + 内置 MCP'])}
          ${footer('合成课程演示 · 零真实个人信息', 'MOMENTS 02 / 02')}`,
      },
    ];

    const results = [];
    for (const spec of specs) {
      if (only && spec.name !== only) continue;
      const profileDir = path.join(root, 'desktop', 'build', `paper-promo-${spec.name}`);
      app.setPath('userData', profileDir);
      await fs.mkdir(profileDir, { recursive: true });
      const htmlPath = path.join(profileDir, 'render.html');
      const html = documentFor(spec).replaceAll('__ICON__', icon);
      await fs.writeFile(htmlPath, html, 'utf8');

      const window = new BrowserWindow({
        width: spec.width, height: spec.height, useContentSize: true, enableLargerThanScreen: true,
        show: false, backgroundColor: spec.dark ? '#181A17' : '#F8F9F5',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
      });
      try {
        await window.loadFile(htmlPath);
        const cdp = window.webContents.debugger;
        cdp.attach('1.3');
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: spec.width, height: spec.height, deviceScaleFactor: 1, mobile: false });
        await window.webContents.executeJavaScript(`(async()=>{
          await document.fonts.ready;
          await Promise.all([...document.images].map(image => image.decode()));
          const page=document.querySelector('.page').getBoundingClientRect();
          if(page.width!==innerWidth||page.height!==innerHeight)throw new Error('画布尺寸异常');
          for(const element of document.querySelectorAll('[data-fit]')){
            if(element.scrollWidth>element.clientWidth+1)throw new Error('文字溢出：'+element.textContent+' ('+element.scrollWidth+'>'+element.clientWidth+')');
          }
          const footerEl=document.querySelector('.footer');
          const footerRect=footerEl?footerEl.getBoundingClientRect():null;
          for(const element of document.querySelectorAll('[data-bound]')){
            const r=element.getBoundingClientRect();
            if(r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1){
              throw new Error('布局越界：'+element.className+' '+JSON.stringify({left:r.left,top:r.top,right:r.right,bottom:r.bottom}));
            }
            if(footerRect && element !== footerEl && !element.contains(footerEl) && r.bottom > footerRect.top - 6){
              throw new Error('与页脚重叠：'+element.className+' bottom='+Math.round(r.bottom)+' footerTop='+Math.round(footerRect.top));
            }
          }
          return {width:innerWidth,height:innerHeight};
        })()`);
        await window.webContents.executeJavaScript('new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))');
        const screenshot = await cdp.sendCommand('Page.captureScreenshot', {
          format: 'png',
          captureBeyondViewport: true,
          clip: { x: 0, y: 0, width: spec.width, height: spec.height, scale: 1 },
        });
        const captured = nativeImage.createFromBuffer(Buffer.from(screenshot.data, 'base64'));
        const size = captured.getSize();
        const png = size.width === spec.width && size.height === spec.height ? captured.toPNG() : normalizePng(captured.toPNG(), spec.width, spec.height);
        const bytes = spec.format === 'jpg' ? nativeImage.createFromBuffer(png).toJPEG(94) : png;
        const target = path.join(outputDir, `${spec.name}.${spec.format}`);
        await fs.mkdir(outputDir, { recursive: true });
        await fs.writeFile(target, bytes);
        results.push({ file: path.relative(root, target), width: spec.width, height: spec.height, bytes: bytes.length });
      } finally {
        window.destroy();
      }
    }
    console.log(JSON.stringify({ ok: true, results }, null, 2));
    app.quit();
  }

  app.whenReady().then(renderPromos).catch(fail);
}
