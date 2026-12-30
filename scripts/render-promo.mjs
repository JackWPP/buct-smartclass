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
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const names = ['readme-banner', 'xiaohongshu-01-cover', 'xiaohongshu-02-player', 'xiaohongshu-03-asr', 'xiaohongshu-04-review', 'xiaohongshu-05-evidence', 'xiaohongshu-06-agent', 'moments-01-player', 'moments-02-review'];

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
  const fail = (error) => {
    console.error(error && error.stack || error);
    app.exit(1);
  };
  process.on('uncaughtException', fail);
  process.on('unhandledRejection', fail);

  function page({
    assets, width, height, dark, title, subtitle, image, shotTop, shotWidth, shotRatio, shotX = null, shot2 = null,
    titleSize, titleWidth = null, footer, footerSmall, chips = '', chipsTop = 0, panel = '', showVersion = true,
  }) {
    const left = width === 1600 ? 72 : width === 1080 ? 48 : 60;
    const titleTop = width === 1600 ? 142 : width === 1080 ? 142 : 174;
    const subtitleTop = width === 1600 ? 332 : width === 1080 ? 224 : 402;
    const shotLeft = shotX == null ? (width - shotWidth) / 2 : shotX;
    const palette = dark ? {
      text: '#F7F9FF', muted: '#C6D2F7',
      background: 'radial-gradient(ellipse at 100% 0%, #384798 0%, transparent 52%),radial-gradient(ellipse at 0% 100%, #15355b 0%, transparent 58%),linear-gradient(135deg,#111938,#162850 70%,#1d346a)',
      pill: 'rgba(255,255,255,.11)', border: 'rgba(255,255,255,.22)',
    } : {
      text: '#142047', muted: '#5B6888',
      background: 'radial-gradient(ellipse at 100% 0%, #d9dcff 0%, transparent 52%),radial-gradient(ellipse at 0% 100%, #d7efff 0%, transparent 58%),linear-gradient(135deg,#f8faff,#eaf0ff)',
      pill: '#E2E7FF', border: '#D8E0F7',
    };
    return `<!doctype html>
<html lang="zh-CN"><meta charset="utf-8"><style>
*{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}
body{font-family:'Microsoft YaHei UI','Microsoft YaHei','Noto Sans CJK SC','PingFang SC',sans-serif;background:${palette.background};color:${palette.text};-webkit-font-smoothing:antialiased}
.page{position:relative;width:100%;height:100%;overflow:hidden}
.brand{position:absolute;left:${left}px;top:${width === 1080 ? 42 : 52}px;display:flex;align-items:center;gap:16px}
.logo{width:${width === 1080 ? 44 : 56}px;height:${width === 1080 ? 44 : 56}px;object-fit:contain}
.brand-name{font-size:${width === 1080 ? 23 : 29}px;font-weight:700;letter-spacing:.5px}.brand-sub{font-size:${width === 1080 ? 11 : 14}px;letter-spacing:3px;margin-top:5px;color:${palette.muted}}
.version{position:absolute;right:${left}px;top:${width === 1080 ? 44 : 56}px;padding:10px 18px;border:1px solid ${palette.border};border-radius:99px;background:${palette.pill};font-size:${width === 1080 ? 16 : 20}px;color:${palette.muted};white-space:nowrap}
h1{position:absolute;left:${left}px;top:${titleTop}px;width:${titleWidth ? `${titleWidth}px` : `calc(100% - ${left * 2}px)`};margin:0;font-size:${titleSize}px;line-height:1.14;letter-spacing:-2px;font-weight:800}
.subtitle{position:absolute;left:${left}px;top:${subtitleTop}px;width:${titleWidth ? `${titleWidth}px` : `calc(100% - ${left * 2}px)`};font-size:${width === 1080 ? 25 : width === 1600 ? 27 : 31}px;line-height:1.65;color:${palette.muted};font-weight:400}
.shot{position:absolute;left:${shotLeft}px;top:${shotTop}px;width:${shotWidth}px;aspect-ratio:${shotRatio};border-radius:24px;overflow:hidden;background:#fff;border:2px solid ${dark ? 'rgba(255,255,255,.45)' : '#fff'};box-shadow:0 26px 64px rgba(20,31,82,.24)}
.shot img{display:block;width:100%;height:100%;object-fit:cover;object-position:50% 50%}
.footer{position:absolute;left:${left}px;right:${left}px;bottom:${width === 1080 ? 24 : 34}px;display:flex;align-items:flex-end;justify-content:space-between;gap:22px}
.footer-main{font-size:${width === 1080 ? 24 : width === 1600 ? 25 : 29}px;font-weight:700;line-height:1.5;max-width:${titleWidth ? `${titleWidth}px` : '100%'};color:${palette.text}}
.footer-small{margin-top:9px;font-size:${width === 1080 ? 18 : width === 1600 ? 20 : 22}px;line-height:1.5;color:${palette.muted}}
.chips{position:absolute;left:${left}px;right:${left}px;top:${chipsTop}px;display:flex;gap:14px}.chip{flex:1;padding:14px 8px;border-radius:14px;background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(255,255,255,.78)'};border:1px solid ${palette.border};text-align:center;font-size:23px;color:${palette.text};white-space:nowrap}
.feature-panel{position:absolute;left:${left}px;right:${left}px;padding:26px 30px;border:1px solid ${palette.border};border-radius:24px;background:${dark ? 'rgba(255,255,255,.08)' : 'rgba(255,255,255,.7)'}}
.panel-title{font-size:36px;line-height:1.4;font-weight:800;letter-spacing:-1px}.panel-copy{margin-top:12px;font-size:23px;line-height:1.65;color:${palette.muted}}
</style><div class="page">
  <div class="brand"><img class="logo" src="${assets.icon}"><div><div class="brand-name">BUCT 智慧课堂</div><div class="brand-sub">CLASSROOM RECAST</div></div></div>
  ${showVersion ? '<div class="version">v0.6.0 · Windows x64</div>' : ''}
  <h1>${title}</h1><div class="subtitle">${subtitle}</div>
  <div class="shot"><img src="${image}"></div>
  ${shot2 ? `<div class="shot second" style="left:${shotLeft}px;top:${shot2.top}px;width:${shot2.width}px;aspect-ratio:${shot2.ratio}"><img src="${shot2.image}" style="object-position:${shot2.objectPosition || '50% 50%'}"></div>` : ''}
  ${chips}${panel}
  <div class="footer"><div><div class="footer-main">${footer}</div><div class="footer-small">${footerSmall}</div></div></div>
</div></html>`;
  }

  async function renderPromos() {
    const dataUrl = async (name) => `data:image/png;base64,${(await fs.readFile(path.join(root, 'docs', 'assets', name))).toString('base64')}`;
    const assets = {
      player: await dataUrl('promo/sources/player.png'),
      study: await dataUrl('promo/sources/study.png'),
      evidence: await dataUrl('promo/sources/evidence.png'),
      courses: await dataUrl('promo/sources/courses.png'),
      downloads: await dataUrl('promo/sources/downloads.png'),
      mindmap: await dataUrl('promo/sources/mindmap.png'),
      transcript: await dataUrl('promo/sources/transcript.png'),
      cli: await dataUrl('promo/sources/cli.png'),
      icon: await dataUrl('icon.png'),
    };
    const ratio = (name) => {
      const size = nativeImage.createFromPath(path.join(root, 'docs', 'assets', 'promo', 'sources', name)).getSize();
      return size.width / size.height;
    };
    const specs = [
      {
        name: 'readme-banner', format: 'jpg', width: 1600, height: 640, dark: true,
        title: '把智慧课堂，<br>变成你的复习知识库', titleSize: 68, titleWidth: 680,
        subtitle: '双视角播放 · 本地 ASR<br>收藏与标签 · CLI + Agent',
        image: assets.player, shotTop: 70, shotWidth: 700, shotRatio: 1.625, shotX: 836,
        footer: '从课堂视频，到可回跳的复习资料',
        footerSmall: 'v0.6.0 · Windows EXE · Python CLI · GitHub 开源', showVersion: false,
      },
      {
        name: 'xiaohongshu-01-cover', format: 'png', width: 1242, height: 1656, dark: true,
        title: '一学期录播，<br>变成能回跳的复习库', titleSize: 88,
        subtitle: '打通智慧课堂 · 本地 ASR · 收藏与标签<br>让 Agent 帮你组建整门课的知识库',
        image: assets.player, shotTop: 520, shotWidth: 1122, shotRatio: 1.625,
        chips: '<div class="chips"><div class="chip">双视角播放</div><div class="chip">本地 ASR</div><div class="chip">证据化总结</div></div>', chipsTop: 1235,
        panel: '<div class="feature-panel" style="top:1330px"><div class="panel-title">把课堂，变成你的复习路径</div><div class="panel-copy">原句、课件帧、思维导图和自测，都能回到视频中的具体时刻。</div></div>',
        footer: '从看视频，到真正复习', footerSmall: 'Windows 10/11 x64 · 本地持久化 · GitHub 开源',
      },
      {
        name: 'xiaohongshu-02-player', format: 'png', width: 1242, height: 1656, dark: true,
        title: '先把上课这件事，<br>变得顺手', titleSize: 88,
        subtitle: '教师画面 + 课件录屏，切换、聚合、对照，同步看。',
        image: assets.player, shotTop: 480, shotWidth: 1122, shotRatio: 1.625,
        chips: '<div class="chips"><div class="chip">双视角</div><div class="chip">在线播放</div><div class="chip">断点续播</div></div>', chipsTop: 1235,
        panel: '<div class="feature-panel" style="top:1330px"><div class="panel-title">双视角播放，<br>让讲解和课件同步出现</div><div class="panel-copy">支持在线播放、WebVPN、倍速、AB 循环和时间点预览。</div></div>',
        footer: '在线播放 / WebVPN / 本地续播', footerSmall: '把上课这件事，先变得顺手',
      },
      {
        name: 'xiaohongshu-03-asr', format: 'png', width: 1242, height: 1656, dark: false,
        title: '让每句话，<br>都长成复习资料', titleSize: 88,
        subtitle: '本地 ASR + DeepSeek 校订<br>原句、章节与画面互相关联。',
        image: assets.transcript, shotTop: 520, shotWidth: 1122, shotRatio: ratio('transcript.png'),
        chips: '<div class="chips"><div class="chip">TinyASR</div><div class="chip">SenseVoice</div><div class="chip">DeepSeek</div><div class="chip">句级时间</div></div>', chipsTop: 880,
        panel: '<div class="feature-panel" style="top:1100px"><div class="panel-title">转写只是开始，<br>重点还要能回跳</div><div class="panel-copy">按句搜索、点击原句回跳，再用分层总结整理章节、知识点和自测题。</div></div>',
        footer: '语音转写 · 证据化总结', footerSmall: '逐字稿 · 章节 · 术语 · 自测问答',
      },
      {
        name: 'xiaohongshu-04-review', format: 'png', width: 1242, height: 1656, dark: false,
        title: '收藏、标签、下载，<br>把重点留在自己手里', titleSize: 84,
        subtitle: '喜欢就收藏，难点做标签，断点也能接着下。',
        image: assets.courses, shotTop: 470, shotWidth: 1122, shotRatio: ratio('courses.png'),
        shot2: { image: assets.downloads, top: 1000, width: 1122, ratio: 2.7, objectPosition: '50% 20%' },
        chips: '<div class="chips"><div class="chip">收藏</div><div class="chip">标签</div><div class="chip">下载</div><div class="chip">续传</div></div>', chipsTop: 1440,
        footer: '收藏、标签、下载与续传', footerSmall: '让复习进度也有自己的位置',
      },
      {
        name: 'xiaohongshu-05-evidence', format: 'png', width: 1242, height: 1656, dark: true,
        title: '每个结论，<br>都能回到那一秒', titleSize: 88,
        subtitle: '原句、课件帧、思维导图和自测，共享同一条时间轴。',
        image: assets.mindmap, shotTop: 480, shotWidth: 1122, shotRatio: ratio('mindmap.png'),
        chips: '<div class="chips"><div class="chip">原句有 ID</div><div class="chip">画面有证据</div><div class="chip">复习有路径</div></div>', chipsTop: 1330,
        footer: '每一条结论，都有复习依据', footerSmall: '思维导图 · 自测问答 · 带图笔记导出',
      },
      {
        name: 'xiaohongshu-06-agent', format: 'png', width: 1242, height: 1656, dark: true,
        title: '把一门课，<br>交给 Agent 建成知识库', titleSize: 84,
        subtitle: 'CLI 读取已有转写和总结<br>导出 Markdown / Obsidian / 完整学习包。',
        image: assets.cli, shotTop: 520, shotWidth: 1122, shotRatio: ratio('cli.png'),
        chips: '<div class="chips"><div class="chip">sc study list</div><div class="chip">sc study show</div><div class="chip">sc study export</div></div>', chipsTop: 1300,
        panel: '<div class="feature-panel" style="top:1360px"><div class="panel-title">让 Agent 复用已有学习成果</div><div class="panel-copy">真实执行 CLI 查询与导出，复用桌面端的转写、总结和课件证据。</div></div>',
        footer: 'CLI + Agent Skill', footerSmall: '组建整门课的知识库',
      },
      {
        name: 'moments-01-player', format: 'png', width: 1080, height: 1080, dark: true,
        title: '双视角，看清课堂重点', titleSize: 56,
        subtitle: '教师画面 + 课件录屏，自由切换、聚合与对照。',
        image: assets.player, shotTop: 292, shotWidth: 860, shotRatio: 1.625,
        chips: '<div class="chips"><div class="chip">切换</div><div class="chip">聚合</div><div class="chip">对照</div></div>', chipsTop: 855,
        footer: '课堂播放 + AI 复习助手', footerSmall: 'Windows EXE · 本地持久化 · 重启续播',
      },
      {
        name: 'moments-02-review', format: 'png', width: 1080, height: 1080, dark: false,
        title: '结论，都能回到那一秒', titleSize: 54,
        subtitle: '原句、课件帧、思维导图和自测，都能定位到视频。',
        image: assets.evidence, shotTop: 292, shotWidth: 860, shotRatio: 1.6,
        chips: '<div class="chips"><div class="chip">原句回跳</div><div class="chip">课件证据</div><div class="chip">自测复习</div></div>', chipsTop: 855,
        footer: '带图笔记与 Markdown 学习包', footerSmall: 'TinyASR · SenseVoice · DeepSeek 校订',
      },
    ];

    const results = [];
    for (const spec of specs) {
      if (only && spec.name !== only) continue;
      const profileDir = path.join(root, 'desktop', 'build', `promo-${spec.name}`);
      app.setPath('userData', profileDir);
      const window = new BrowserWindow({
        width: spec.width, height: spec.height, useContentSize: true, enableLargerThanScreen: true,
        show: false, backgroundColor: spec.dark ? '#111938' : '#F4F7FF',
        webPreferences: {
          offscreen: false, sandbox: true, contextIsolation: true, nodeIntegration: false,
          backgroundThrottling: false, paintWhenInitiallyHidden: true,
        },
      });
      try {
        await fs.mkdir(profileDir, { recursive: true });
        await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(page({ assets, ...spec }))}`);
        const cdp = window.webContents.debugger;
        cdp.attach('1.3');
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', {
          width: spec.width, height: spec.height, deviceScaleFactor: 1, mobile: false,
        });
        await window.webContents.executeJavaScript(`(async()=>{
          await document.fonts.ready;
          await Promise.all([...document.images].map((image)=>image.complete ? Promise.resolve() : new Promise((resolve,reject)=>{image.addEventListener('load',resolve,{once:true});image.addEventListener('error',()=>reject(new Error('图片加载失败')),{once:true});})));
          const footer = document.querySelector('.footer').getBoundingClientRect();
          const shot = document.querySelector('.shot').getBoundingClientRect();
          const chips = document.querySelector('.chips')?.getBoundingClientRect();
          const panel = document.querySelector('.feature-panel')?.getBoundingClientRect();
          const second = document.querySelector('.shot.second')?.getBoundingClientRect();
          const contentBottom = second ? second.bottom : shot.bottom;
          if (second && (second.left < 0 || second.right > innerWidth || second.top < 0 || second.bottom > footer.top - 8)) throw new Error('第二张截图布局越界');
          if (shot.left < 0 || shot.right > innerWidth || shot.top < 0 || shot.bottom > innerHeight) throw new Error('宣传图布局越界');
          if (${spec.shotX == null ? 'true' : 'false'} && shot.bottom > footer.top - 8) throw new Error('截图与页脚重叠');
          if (chips && (chips.top < contentBottom || chips.bottom > footer.top)) throw new Error('标签布局越界');
          if (panel && (panel.top < contentBottom || panel.bottom > footer.top)) throw new Error('功能卡片布局越界');
          for (const selector of ['h1','.subtitle','.version','.footer-main','.footer-small','.chip']) {
            for (const element of document.querySelectorAll(selector)) {
              if (element.scrollWidth > element.clientWidth + 1) throw new Error('文字溢出：'+selector+' '+element.textContent);
            }
          }
          return {shotBottom:shot.bottom,footerTop:footer.top};
        })()`);
        const image = await window.webContents.capturePage({ x: 0, y: 0, width: spec.width, height: spec.height, scaleFactor: 1 });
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
    console.log(JSON.stringify({ ok: true, results }, null, 2));
    app.quit();
  }

  app.whenReady().then(renderPromos).catch(fail);
}
