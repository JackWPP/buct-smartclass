#!/usr/bin/env node
import fs from 'node:fs/promises';
import path from 'node:path';
import process from 'node:process';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const requireDesktop = createRequire(path.join(root, 'desktop', 'package.json'));
const outputDir = path.join(root, 'docs', 'assets', 'promo');
const only = process.argv.includes('--only') ? process.argv[process.argv.indexOf('--only') + 1] : '';
const names = [
  'readme-banner', 'xiaohongshu-01-cover', 'xiaohongshu-02-player', 'xiaohongshu-03-asr',
  'xiaohongshu-04-review', 'xiaohongshu-05-evidence', 'xiaohongshu-06-agent',
  'moments-01-player', 'moments-02-review',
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

  const header = (index, section) => `<header class="mast" data-bound>
    <div class="identity"><img src="__ICON__" alt=""><div><b>BUCT 智慧课堂</b><span>CLASSROOM RECAST</span></div></div>
    <div class="issue"><span>${section}</span><b>${index}</b></div>
  </header>`;
  const footer = (right = 'PAPER & INK / LOCAL FIRST') => `<footer class="footer" data-bound><span>合成课程 · 无真实个人信息</span><span>${right}</span></footer>`;
  const frame = (image, height, label = 'SYNTHETIC COURSE', position = 'top') => `<figure class="appframe" data-bound>
    <div class="windowbar"><i></i><span>${label}</span><b>CLASSROOM RECAST</b></div>
    <img src="${image}" style="height:${height}px;object-position:${position}" alt="纸墨课程学习界面">
  </figure>`;
  const metrics = (items) => `<section class="metrics" data-bound>${items.map(([value, label]) => `<div><strong>${value}</strong><span>${label}</span></div>`).join('')}</section>`;
  const chips = (items) => `<div class="chips" data-bound>${items.map((item) => `<span>${item}</span>`).join('')}</div>`;
  const title = (text, subtitle = '') => `<div class="hero" data-bound><h1 data-fit>${text}</h1>${subtitle ? `<p data-fit>${subtitle}</p>` : ''}</div>`;

  const css = `
    :root{font-family:'PingFang SC','HarmonyOS Sans SC','Source Han Sans SC','Noto Sans CJK SC','Microsoft YaHei UI','Microsoft YaHei',sans-serif;color-scheme:light}
    *{box-sizing:border-box}html,body{margin:0;width:100%;height:100%;overflow:hidden}body{-webkit-font-smoothing:antialiased;text-rendering:optimizeLegibility}
    .page{--bg:#F8F9F5;--surface:#FFFFFF;--ink:#141513;--text:#2B2C28;--sub:#71736E;--line:#E5E7E0;--tint:#F2F7E9;--green:#8BC41C;--accent:#466A0A;position:relative;width:100%;height:100%;overflow:hidden;background:var(--bg);color:var(--ink)}
    .page.dark{--bg:#181A17;--surface:#1D1F1B;--ink:#F5F6EF;--text:#EBECE5;--sub:#B5B8AC;--line:#373A33;--tint:#29331B;--green:#B3DF60;--accent:#B3DF60;color-scheme:dark}
    .poster{padding:54px 64px 38px}.square{padding:44px 48px 32px}.banner{padding:48px 60px 34px}
    .mast{height:58px;display:flex;align-items:center;justify-content:space-between;border-bottom:1px solid var(--line);padding-bottom:18px}
    .identity{display:flex;align-items:center;gap:13px}.identity img{width:45px;height:45px}.identity b{display:block;font-size:19px;font-weight:600;letter-spacing:.5px}.identity span{display:block;margin-top:2px;font:11px/1.3 Consolas,monospace;letter-spacing:2.1px;color:var(--sub)}
    .issue{display:flex;align-items:center;gap:22px;font-family:Consolas,monospace}.issue span{font-size:12px;letter-spacing:2px;color:var(--sub)}.issue b{font-size:30px;line-height:1;font-weight:400;color:var(--accent)}
    .hero{margin-top:46px;position:relative}.hero h1{margin:0;font-size:72px;line-height:1.16;letter-spacing:-3px;font-weight:600}.hero h1 em{font-style:normal;color:var(--accent)}.hero p{margin:20px 0 0;font-size:25px;line-height:1.6;color:var(--sub);letter-spacing:.2px}
    .shots{margin-top:36px}.appframe{margin:0;border:1px solid var(--line);border-radius:13px;overflow:hidden;background:#FFFFFF;color:#141513}
    .windowbar{height:34px;display:flex;align-items:center;gap:9px;padding:0 14px;background:#F8F9F5;border-bottom:1px solid #E5E7E0;color:#71736E;font:10px/1 Consolas,monospace;letter-spacing:1.3px}.windowbar i{display:block;width:7px;height:7px;background:#8BC41C;border-radius:50%}.windowbar b{margin-left:auto;font-weight:400;color:#466A0A}.appframe>img{display:block;width:100%;object-fit:cover}
    .metrics{display:grid;grid-template-columns:repeat(3,1fr);margin-top:26px;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}.metrics>div{padding:19px 20px 18px}.metrics>div+div{border-left:1px solid var(--line)}.metrics strong{display:block;font:600 25px/1.2 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}.metrics span{display:block;margin-top:8px;font-size:16px;color:var(--sub)}
    .chips{display:flex;gap:10px;margin-top:22px;flex-wrap:wrap}.chips span{padding:10px 16px;background:var(--tint);border:1px solid var(--line);border-radius:4px;color:var(--accent);font-size:16px}.chips span:nth-child(odd){background:var(--surface)}
    .note{margin-top:20px;padding:17px 20px;border-left:3px solid var(--green);background:var(--tint);font-size:18px;line-height:1.6;color:var(--text)}
    .footer{position:absolute;left:64px;right:64px;bottom:34px;display:flex;justify-content:space-between;padding-top:16px;border-top:1px solid var(--line);font:11px/1.4 Consolas,'Microsoft YaHei UI',sans-serif;letter-spacing:1.2px;color:var(--sub)}
    .square .footer{left:48px;right:48px;bottom:28px}.square .mast{height:48px;padding-bottom:14px}.square .identity img{width:36px;height:36px}.square .identity b{font-size:16px}.square .identity span{font-size:9px}.square .issue b{font-size:24px}.square .issue span{font-size:10px}
    .square .hero{margin-top:32px}.square .hero h1{font-size:48px;line-height:1.2;letter-spacing:-2px}.square .hero p{font-size:20px;margin-top:13px;line-height:1.5}.square .shots{margin-top:26px}.square .windowbar{height:28px;font-size:8px}.square .chips{margin-top:18px;gap:8px}.square .chips span{font-size:13px;padding:8px 12px}
    .stack{display:grid;gap:18px}.duo{display:grid;gap:16px}.agent-flow{display:grid;grid-template-columns:1fr auto 1fr auto 1fr;align-items:center;gap:14px;margin-top:24px;border-top:1px solid var(--line);padding-top:22px}.agent-flow div{font:600 16px/1.5 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--accent)}.agent-flow div span{display:block;font:13px/1.5 'Microsoft YaHei UI',sans-serif;color:var(--sub);margin-top:4px}.agent-flow b{font-weight:400;color:var(--sub)}.fine{font-size:13px;line-height:1.6;color:var(--sub);margin-top:15px}
    .banner .mast{height:52px}.banner .identity img{width:40px;height:40px}.banner .identity b{font-size:18px}.banner .issue b{font-size:26px}
    .banner-copy{position:absolute;left:60px;top:166px;width:600px}.banner-copy .eyebrow{font:12px/1.4 Consolas,monospace;letter-spacing:2.5px;color:var(--accent);margin-bottom:24px}.banner-copy h1{font-size:59px;line-height:1.2;letter-spacing:-2.5px;font-weight:600;margin:0}.banner-copy p{font-size:23px;line-height:1.65;color:var(--sub);margin:22px 0 0}.banner-copy .rule{width:54px;height:5px;background:var(--green);margin:28px 0 22px}.banner-copy small{font:13px/1.8 Consolas,'Microsoft YaHei UI',sans-serif;color:var(--sub);letter-spacing:.8px}
    .banner-shot{position:absolute;left:706px;top:129px;width:834px}.banner .footer{left:60px;right:60px;bottom:30px}
    .botanical{position:absolute;right:62px;top:124px;width:92px;height:92px;color:var(--green);opacity:.8}.botanical path{stroke:currentColor;stroke-width:2;fill:none;stroke-linecap:round;stroke-linejoin:round}
  `;

  function documentFor(spec) {
    return `<!doctype html><html lang="zh-CN"><meta charset="utf-8"><style>${css}</style><body><div class="page ${spec.kind} ${spec.dark ? 'dark' : ''}">${spec.body}</div></body></html>`;
  }

  function normalizePng(png, width, height) {
    const result = spawnSync(requireDesktop('ffmpeg-static'), [
      '-hide_banner', '-loglevel', 'error', '-i', 'pipe:0', '-vf', `scale=${width}:${height}:flags=lanczos`,
      '-frames:v', '1', '-f', 'image2pipe', '-c:v', 'png', 'pipe:1',
    ], { input: png, windowsHide: true, timeout: 30000, maxBuffer: 48 * 1024 * 1024 });
    if (result.error || result.status !== 0 || !result.stdout?.length) throw new Error(result.error?.message || result.stderr?.toString() || 'PNG 尺寸归一化失败');
    return result.stdout;
  }

  async function renderPromos() {
    const dataUrl = async (name) => `data:image/png;base64,${(await fs.readFile(path.join(root, 'docs', 'assets', name))).toString('base64')}`;
    const [player, study, transcript, mindmap, review, tasks, cli, icon] = await Promise.all([
      dataUrl('promo/sources/player.png'), dataUrl('promo/sources/study.png'),
      dataUrl('promo/sources/transcript.png'), dataUrl('promo/sources/mindmap.png'),
      dataUrl('promo/sources/review.png'), dataUrl('promo/sources/tasks.png'), dataUrl('promo/sources/cli.png'), dataUrl('icon.png'),
    ]);
    const specs = [
      {
        name: 'readme-banner', format: 'jpg', kind: 'banner', width: 1600, height: 800,
        body: `${header('00', 'FLAGSHIP STUDY WORKBENCH')}
          <div class="banner-copy" data-bound><div class="eyebrow">DAY VIEW · AI GUIDE · KNOWLEDGE VAULT</div><h1 data-fit>把课堂录播，<br>读成<em style="font-style:normal;color:var(--accent)">自己的知识。</em></h1><div class="rule"></div><p data-fit>按天连播 · 五页签学习工作台<br>本地转写与云端校订 · CLI + Agent</p><small>WINDOWS NSIS / PORTABLE · macOS · PYTHON CLI</small></div>
          <div class="banner-shot">${frame(player, 574, 'DAY-AGGREGATED COURSE VIEW')}</div>
          ${footer('CLASSROOM RECAST / PAPER & INK')}`,
      },
      {
        name: 'xiaohongshu-01-cover', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('01', 'COURSE LIBRARY / DAY VIEW')}${title('一天的课，<br><em>一次学完。</em>', '按天聚合三节课，连播、下载、转写，不再逐节点。')}
          <div class="shots">${frame(player, 688, 'DAY VIEW / 3 PERIODS')}</div>
          ${metrics([['03 课时', '同一天自动归为一组'], ['05 页签', '导读、笔记、逐字稿、导图、自测'], ['01 知识库', '笔记与证据留在本机']])}${footer()}`,
      },
      {
        name: 'xiaohongshu-02-player', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('02', 'MINIMAL PLAYER / CONTINUOUS PLAY')}${title('三节连播，<br>把一天读成<em>一条线。</em>', '课件录屏与教师画面可切换；收藏、标签和续播共用课程进度。')}
          <div class="shots">${frame(player, 704, 'PLAY / DOWNLOAD / TRANSCRIBE')}</div>
          ${chips(['整天连播', '当天下载', '免下载流式总结', 'A/B 难点循环'])}
          <div class="note" data-bound>09.15 · 3 课时 · 2h 15m<br><span style="color:var(--sub)">一组完成一天的观看、导出与 AI 学习流程。</span></div>${footer()}`,
      },
      {
        name: 'xiaohongshu-03-asr', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('03', 'AI STUDY WORKBENCH / EVIDENCE')}${title('五个页签，<br>把课堂<em>读薄。</em>', 'AI 导读关联原句与关键帧；笔记、逐字稿、导图和自测共享时间轴。')}
          <div class="shots">${frame(study, 726, 'AI GUIDE / VERIFIABLE KEYFRAMES')}</div>
          ${chips(['AI 导读', '笔记与截图', '逐字稿', '思维导图', '自测与问答'])}
          <div class="note" data-bound>F001 + T001 · 结论有证据，点击即可回跳。<br><span style="color:var(--sub)">AI 内容仅供复习参考，关键公式与数字仍需核对课堂原文。</span></div>${footer()}`,
      },
      {
        name: 'xiaohongshu-04-review', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('04', 'UNIFIED TASKS / OVERNIGHT PIPELINE')}${title('队列挂上，<br>明早<em>接着复习。</em>', '下载、分块缓存、转写和导出统一编排；整天课程可一次加入。')}
          <div class="shots">${frame(tasks, 704, 'TASKS / CACHE / BATCH PIPELINE')}</div>
          ${metrics([['下载 + 缓存', '同源分块，进度统一'], ['stream-no-cache', '在线分段读取，不强制整课保存'], ['夜间批处理', '完成、暂停与失败项都可恢复']])}${footer()}`,
      },
      {
        name: 'xiaohongshu-05-evidence', format: 'png', kind: 'poster', width: 1242, height: 1656,
        body: `${header('05', 'MINDMAP / FLASHCARDS / Q&A')}${title('不只记住，<br>还能<em>当场自测。</em>', '思维导图整理结构，自测卡核对理解；每个答案都有原句或课件依据。')}
          <div class="shots stack">${frame(review, 348, 'FLASHCARDS / EVIDENCE-BACKED ANSWERS')}${frame(mindmap, 438, 'INTERACTIVE MINDMAP / TIME LINKS')}</div>
          ${chips(['可折叠分支', '答案依据', '掌握状态', '课程追问'])}${footer()}`,
      },
      {
        name: 'xiaohongshu-06-agent', format: 'png', kind: 'poster', width: 1242, height: 1656, dark: true,
        body: `${header('06', 'CLI / AGENT / OPEN KNOWLEDGE BASE')}${title('让课程离开播放器，<br>进入<em>你的知识库。</em>', '可安装 CLI 读取本地学习成果，导出 Markdown、Obsidian 与完整学习包。')}
          <div class="shots">${frame(cli, 650, 'REAL CLI OUTPUT / SYNTHETIC DATA')}</div>
          <div class="agent-flow" data-bound><div>LOCAL VAULT<span>转写 · 证据 · 笔记</span></div><b>→</b><div>CLI + SKILL<span>list / show / export</span></div><b>→</b><div>AI AGENTS<span>检索 · 整理 · 追问</span></div></div>
          <div class="fine" data-bound>MCP 客户端可通过 shell 工具调用 CLI；本仓库不内置 MCP Server。学习接口只读已有成果，不读取会话或 API Key。</div>${footer('AGENT-NATIVE / SOURCE AVAILABLE')}`,
      },
      {
        name: 'moments-01-player', format: 'png', kind: 'square', width: 1080, height: 1080,
        body: `${header('01', 'DAY VIEW')}${title('一天的课，一次学完。', '三节课一组，连播、下载、转写一次完成。')}
          <div class="shots">${frame(player, 600, 'PAPER & INK / COURSE PLAYER')}</div>
          ${chips(['按天聚合', '连续播放', '五页签工作台'])}${footer()}`,
      },
      {
        name: 'moments-02-review', format: 'png', kind: 'square', width: 1080, height: 1080,
        body: `${header('02', 'EVIDENCE & REVIEW')}${title('每个答案，都能回到那一秒。', '自测卡、逐字稿与课件证据共享同一条时间轴。')}
          <div class="shots duo">${frame(review, 286, 'FLASHCARDS / Q&A')}${frame(transcript, 192, 'SEARCHABLE TRANSCRIPT')}</div>
          ${chips(['原句回跳', '课件证据', '带图笔记导出'])}${footer()}`,
      },
    ];

    const results = [];
    for (const spec of specs) {
      if (only && spec.name !== only) continue;
      const profileDir = path.join(root, 'desktop', 'build', `paper-promo-${spec.name}`);
      app.setPath('userData', profileDir);
      await fs.mkdir(profileDir, { recursive: true });
      const window = new BrowserWindow({
        width: spec.width, height: spec.height, useContentSize: true, enableLargerThanScreen: true,
        show: false, backgroundColor: spec.dark ? '#181A17' : '#F8F9F5',
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
      });
      try {
        const html = documentFor(spec).replaceAll('__ICON__', icon);
        await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
        const cdp = window.webContents.debugger;
        cdp.attach('1.3');
        await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: spec.width, height: spec.height, deviceScaleFactor: 1, mobile: false });
        await window.webContents.executeJavaScript(`(async()=>{
          await document.fonts.ready;
          await Promise.all([...document.images].map((image)=>image.complete&&image.naturalWidth ? Promise.resolve() : new Promise((resolve,reject)=>{image.addEventListener('load',resolve,{once:true});image.addEventListener('error',()=>reject(new Error('图片加载失败')),{once:true});})));
          const page=document.querySelector('.page').getBoundingClientRect();
          if(page.width!==innerWidth||page.height!==innerHeight)throw new Error('画布尺寸异常');
          for(const element of document.querySelectorAll('[data-fit]')){
            if(element.scrollWidth>element.clientWidth+1)throw new Error('文字溢出：'+element.textContent);
          }
          for(const element of document.querySelectorAll('[data-bound]')){
            const r=element.getBoundingClientRect();
            if(r.left < -1 || r.top < -1 || r.right > innerWidth+1 || r.bottom > innerHeight+1)throw new Error('布局越界：'+element.className+' '+JSON.stringify({left:r.left,top:r.top,right:r.right,bottom:r.bottom}));
          }
          return {width:innerWidth,height:innerHeight};
        })()`);
        await new Promise((resolve) => setTimeout(resolve, 120));
        const captured = await window.webContents.capturePage({ x: 0, y: 0, width: spec.width, height: spec.height });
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
