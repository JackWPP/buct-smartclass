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
const buildDir = path.join(root, 'desktop', 'build', 'promo-cli');
const dataDir = path.join(buildDir, 'data');
const vaultDir = path.join(dataDir, 'vault');
const exportDir = path.join(buildDir, 'exports');
const configPath = path.join(buildDir, 'demo-config.json');
const payloadPath = path.join(buildDir, 'captured-outputs.json');
const sourceDir = path.join(root, 'docs', 'assets', 'promo', 'sources');
const cliBin = path.join(root, 'cli', 'bin', 'buct-sc.js');
const courseId = 'demo-tree-01';
const knowledgeDocId = 'kb-ds-w3-mon';
const obsidianFile = path.join(exportDir, 'lesson.md');

function sanitizeText(text) {
  let out = String(text || '');
  const replacements = [
    [obsidianFile, './vault/lesson.md'],
    [obsidianFile.replaceAll('\\', '/'), './vault/lesson.md'],
    [exportDir, './vault'],
    [exportDir.replaceAll('\\', '/'), './vault'],
    [vaultDir, '<demo-data>/vault'],
    [vaultDir.replaceAll('\\', '/'), '<demo-data>/vault'],
    [dataDir, '<demo-data>'],
    [dataDir.replaceAll('\\', '/'), '<demo-data>'],
    [process.execPath, '<node>'],
    [process.execPath.replaceAll('\\', '/'), '<node>'],
    [root, '<repo>'],
    [root.replaceAll('\\', '/'), '<repo>'],
  ];
  for (const [needle, replacement] of replacements) {
    if (!needle) continue;
    out = out.split(needle).join(replacement);
  }
  return out;
}

function escapeHtml(text) {
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

function runNodeCli(args, env, stdinText = null) {
  const res = spawnSync(process.execPath, [cliBin, ...args], {
    cwd: root,
    env,
    input: stdinText ?? undefined,
    encoding: 'utf8',
    timeout: 60000,
    windowsHide: true,
  });
  if (res.error || res.status !== 0) {
    throw new Error(res.error?.message || res.stderr || res.stdout || `buct-sc failed: ${args.join(' ')}`);
  }
  return res.stdout;
}

async function prepareAndRunRealCli() {
  const { SummaryService } = requireDesktop('./src/summarize');
  const { createContentRepository } = requireDesktop('./src/content-repository');

  await fs.rm(buildDir, { recursive: true, force: true });
  await Promise.all([
    fs.mkdir(dataDir, { recursive: true }),
    fs.mkdir(vaultDir, { recursive: true }),
    fs.mkdir(exportDir, { recursive: true }),
    fs.mkdir(sourceDir, { recursive: true }),
  ]);

  const result = JSON.parse(await fs.readFile(path.join(sourceDir, 'summary.json'), 'utf8'));
  const frameDir = path.join(dataDir, 'summary-work', 'promo-demo', 'frames');
  await fs.mkdir(frameDir, { recursive: true });
  for (const id of ['F001', 'F002']) {
    const srcFrame = path.join(root, 'desktop', 'build', 'promo-brand', 'data', 'summary-work', 'promo-demo', 'frames', `${id}.png`);
    await fs.copyFile(srcFrame, path.join(frameDir, `${id}.png`));
  }

  // 1. Seed summaries.json via real SummaryService
  const service = new SummaryService({ dataDir, ffmpegPath: resolveBinary('ffmpeg') });
  service.cache[courseId] = {
    result,
    evidenceFiles: {
      F001: path.join(frameDir, 'F001.png'),
      F002: path.join(frameDir, 'F002.png'),
    },
    createdAt: result.meta.createdAt,
    configFingerprint: 'synthetic-paper-promo-v070',
    signature: 'synthetic-paper-promo-v070',
  };
  service._saveCache();

  // 2. Seed SQLite ContentRepository with course + note + real knowledge_docs row
  const kbDoc = {
    overview: '覆盖数据结构第 3 周周一 3–5 节共 3 课时，汇总先序、中序与后序遍历推导与可回跳证据。',
    sections: [
      {
        title: '先序遍历与中序遍历访问骨架',
        body: '先序遍历遵循根→左→右，中序遍历遵循左→根→右；两者结合可唯一重构二叉树。',
        evidence: ['L1:P01', 'L1:T001', 'L2:T002'],
      },
    ],
    derivations: [
      {
        title: '先序 + 中序唯一重构二叉树',
        steps: '以先序首节点划定中序左右区间，递归建树，时间复杂度 O(n)。',
        evidence: ['L1:P01', 'L2:T002'],
      },
    ],
    conceptGraph: [
      { from: '先序遍历', to: '中序序列划分', relation: '先序确定根节点，中序确定左右子树边界', evidence: ['L1:P01'] },
    ],
    glossary: [{ term: '树的高度', definition: '从根节点到最远叶子节点的边数。', evidence: ['L1:T001'] }],
    quiz: [{ question: '先序遍历首先访问哪个节点？', answer: '首先访问根节点，再访问左子树与右子树。', evidence: ['L1:T001'] }],
    evidence: [
      { id: 'L1:P01', lectureId: courseId, startMs: 0, source: 'ppt', caption: '先序遍历示意图 A → B → C' },
      { id: 'L1:T001', lectureId: courseId, startMs: 4000, source: 'transcript', text: '先序遍历先访问根节点，再依次访问左子树和右子树。' },
      { id: 'L2:T002', lectureId: 'demo-tree-02', startMs: 8000, source: 'transcript', text: '中序遍历遵循左子树、根节点、右子树顺序。' },
    ],
  };
  const kbMarkdown = [
    '---',
    'title: "数据结构 · 第 3 周 周一 3–5 节（树与二叉树遍历）"',
    'courseName: "数据结构"',
    `lectureIds: ["${courseId}", "demo-tree-02", "demo-tree-03"]`,
    'engine: "pi-agent"',
    '---',
    '',
    '# 数据结构 · 第 3 周 周一 3–5 节（树与二叉树遍历）',
    '',
    '## 课堂转写与证据锚点',
    '',
    '- [00:04] L1:T001 · 先序遍历先访问根节点，再依次访问左子树和右子树，可用于唯一重构二叉树。',
    '- [00:08] L2:T002 · 中序遍历先访问左子树，再访问根节点，最后访问右子树。',
    '',
  ].join('\n');

  const kbVaultFile = path.join(vaultDir, '数据结构', 'meeting-w3-mon', 'index.md');
  await fs.mkdir(path.dirname(kbVaultFile), { recursive: true });
  await fs.writeFile(kbVaultFile, kbMarkdown, 'utf8');

  const repo = await createContentRepository({ dataDir });
  try {
    await repo.upsertCourse({
      NewID: courseId,
      Title: '树的遍历 · 先序',
      CourseName: '数据结构',
      Teachers: '示例课程组',
      StartTime: '2026-09-21 09:50',
      StopTime: '2026-09-21 10:35',
      Duration: 2700,
      TeachingBuildingName: '示例楼',
      ClassRoomName: 'A-204',
    });
    await repo.createNote({
      lectureId: courseId,
      positionMs: 4000,
      body: '先序遍历先访问根节点，把访问顺序与课件帧一起复习。',
      draft: false,
    });
    await repo.putKnowledgeDoc({
      id: knowledgeDocId,
      scopeType: 'meeting',
      scopeKey: 'demo-data-structures::2026-09-21::morning',
      courseKey: 'demo-data-structures',
      courseName: '数据结构',
      title: '数据结构 · 第 3 周 周一 3–5 节（树与二叉树遍历）',
      dateRange: { start: '2026-09-21', end: '2026-09-21' },
      lectureIds: [courseId, 'demo-tree-02', 'demo-tree-03'],
      doc: kbDoc,
      markdown: kbMarkdown,
      vaultPath: kbVaultFile,
      engine: 'pi-agent',
    });
  } finally {
    await repo.close();
  }

  // Write isolated CLI config so buct-sc mcp NEVER reads real user config/data
  await fs.writeFile(
    configPath,
    JSON.stringify({ mode: 'auto', dataDir, vaultDir }, null, 2),
    'utf8',
  );
  const isolatedEnv = {
    ...process.env,
    BUCT_APP_DATA_DIR: dataDir,
    BUCT_SC_CONFIG: configPath,
  };

  // 3. Execute REAL buct-sc CLI commands
  const listRaw = runNodeCli(['study', 'list', '--data-dir', dataDir], isolatedEnv);
  const exportRaw = runNodeCli(
    ['study', 'export', courseId, '--format', 'obsidian', '--output', obsidianFile, '--data-dir', dataDir],
    isolatedEnv,
  );
  const mcpConfigRaw = runNodeCli(['mcp', 'config', '--json'], isolatedEnv);
  const obsidianMd = await fs.readFile(obsidianFile, 'utf8');

  // 4. Execute REAL piped JSON-RPC session against `node cli/bin/buct-sc.js mcp`
  const rpcRequests = [
    {
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'agent-client', version: '1.0.0' } },
    },
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 3, method: 'resources/list', params: {} },
    {
      jsonrpc: '2.0',
      id: 4,
      method: 'tools/call',
      params: { name: 'smartclass_search_transcripts', arguments: { query: '先序遍历' } },
    },
  ];
  const rpcInput = rpcRequests.map((m) => JSON.stringify(m)).join('\n') + '\n';
  const rpcRaw = runNodeCli(['mcp'], isolatedEnv, rpcInput);
  const rpcResponses = rpcRaw
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => JSON.parse(line));

  const listData = JSON.parse(listRaw);
  const exportData = JSON.parse(exportRaw);
  const mcpConfigData = JSON.parse(mcpConfigRaw, (_key, value) => typeof value === 'string' ? sanitizeText(value) : value);

  const initResp = rpcResponses.find((r) => r.id === 1)?.result;
  const toolsResp = rpcResponses.find((r) => r.id === 2)?.result;
  const resourcesResp = rpcResponses.find((r) => r.id === 3)?.result;
  const searchResp = rpcResponses.find((r) => r.id === 4)?.result;

  if (!listData.items?.length || listData.count < 2) {
    throw new Error('Expected both summary and knowledge_doc in study list output');
  }
  if (!toolsResp?.tools || toolsResp.tools.length !== 9) {
    throw new Error(`Expected 9 MCP tools, got ${toolsResp?.tools?.length}`);
  }
  if (!resourcesResp?.resources || resourcesResp.resources.length !== 3) {
    throw new Error(`Expected 3 MCP resources, got ${resourcesResp?.resources?.length}`);
  }
  const searchStructured = searchResp?.structuredContent || JSON.parse(searchResp?.content?.[0]?.text || '{}');
  if (!searchStructured?.items?.length) {
    throw new Error('Expected at least 1 hit from smartclass_search_transcripts');
  }

  const captured = {
    listData,
    exportData,
    mcpConfigData,
    obsidianPreview: sanitizeText(obsidianMd).split(/\r?\n/).slice(0, 22).join('\n'),
    rpc: {
      init: initResp,
      tools: toolsResp.tools,
      resources: resourcesResp.resources,
      search: searchStructured,
    },
  };
  await fs.writeFile(payloadPath, JSON.stringify(captured, null, 2), 'utf8');
  await fs.mkdir(path.join(root, 'artifacts'), { recursive: true });
  await fs.writeFile(
    path.join(root, 'artifacts', 'promo-cli-output.txt'),
    sanitizeText(`${listRaw}\n${exportRaw}\n${mcpConfigRaw}\n${rpcRaw}\n`),
    'utf8',
  );
  console.log(`cli: verified real buct-sc study list (${listData.count} items), obsidian export, mcp config, and stdio MCP (${toolsResp.tools.length} tools, ${resourcesResp.resources.length} resources, ${searchStructured.count} search hits)`);
}

function buildCliHtml(data) {
  const listBrief = JSON.stringify({
    schemaVersion: data.listData.schemaVersion,
    count: data.listData.count,
    items: data.listData.items.map((item) => ({
      newId: item.newId,
      source: item.source || 'summary',
      ...(item.scopeType ? { scopeType: item.scopeType } : {}),
      course: item.course.courseName || '数据结构',
      title: item.course.title || '数据结构 · 树与图',
      artifacts: `${item.artifacts.transcriptSegments} segs · ${item.artifacts.notes} notes · ${item.artifacts.evidenceImages} frames`,
    })),
  }, null, 2);

  const exportBrief = JSON.stringify({
    format: data.exportData.format,
    output: { path: './vault/lesson.md', bytes: data.exportData.output?.bytes },
    attachments: data.exportData.attachments,
  }, null, 2);

  const mcpCfgText = JSON.stringify(data.mcpConfigData, null, 2);

  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    html,body{margin:0;width:1440px;height:960px;overflow:hidden}
    body{background:#121411;color:#EFF2EA;font-family:Consolas,'Cascadia Mono','Microsoft YaHei UI',monospace;-webkit-font-smoothing:antialiased}
    .shell{height:960px;padding:24px 34px 22px;display:flex;flex-direction:column;gap:16px;background:radial-gradient(1100px 540px at 88% -8%,rgba(139,196,28,.11),transparent 62%),#121411}
    .bar{height:52px;display:flex;align-items:center;gap:12px;border-bottom:1px solid #262A23;padding-bottom:12px}
    .dots{display:flex;gap:7px}.dot{width:11px;height:11px;border-radius:50%;background:#2E332A}.dot.on{background:#8BC41C}
    .title{font-size:16px;color:#D8DDD1;font-weight:600;margin-left:6px;letter-spacing:.2px}
    .badge{margin-left:auto;font-size:13px;color:#A6DC3C;background:rgba(139,196,28,.12);border:1px solid rgba(139,196,28,.32);padding:4px 12px;border-radius:999px;letter-spacing:.6px}
    .grid{flex:1;min-height:0;display:grid;grid-template-columns:1.04fr 0.96fr;gap:18px}
    .col{display:flex;flex-direction:column;gap:14px;min-height:0;min-width:0}
    .pane{background:#191C17;border:1px solid #292E25;border-radius:12px;padding:16px 20px;display:flex;flex-direction:column;min-height:0;min-width:0}
    .pane.grow{flex:1}
    .cmdLine{font-size:14.2px;color:#EFF2EA;margin-bottom:10px;display:flex;align-items:center;gap:8px;white-space:nowrap;overflow:hidden}
    .prompt{color:#9AD429;font-weight:700}
    .flag{color:#8FA07E}
    pre{margin:0;font-family:inherit;font-size:12.8px;line-height:1.45;color:#D8DDD1;white-space:pre-wrap;word-break:break-word;overflow:hidden}
    .md{color:#E4E8DE;border-top:1px dashed #2C3128;padding-top:12px;margin-top:12px}
    .foot{height:28px;display:flex;align-items:center;justify-content:space-between;color:#848B7D;font-size:13px;border-top:1px solid #232720;padding-top:10px}
    .foot strong{color:#A6DC3C;font-weight:600}
  </style>
  <div class="shell">
    <header class="bar">
      <div class="dots"><span class="dot on"></span><span class="dot"></span><span class="dot"></span></div>
      <span class="title">buct-sc · Node CLI &amp; Local Study Vault</span>
      <span class="badge">REAL CLI OUTPUT · OBSIDIAN · MCP</span>
    </header>
    <main class="grid">
      <section class="col">
        <div class="pane grow">
          <div class="cmdLine"><span class="prompt">$</span><span>buct-sc study list</span><span class="flag">--data-dir &lt;demo-data&gt;</span></div>
          <pre>${escapeHtml(listBrief)}</pre>
        </div>
        <div class="pane">
          <div class="cmdLine"><span class="prompt">$</span><span>buct-sc mcp config</span><span class="flag">--json</span></div>
          <pre>${escapeHtml(mcpCfgText)}</pre>
        </div>
      </section>
      <section class="col">
        <div class="pane grow">
          <div class="cmdLine"><span class="prompt">$</span><span>buct-sc study export ${courseId}</span><span class="flag">--format obsidian -o lesson.md</span></div>
          <pre>${escapeHtml(exportBrief)}</pre>
          <pre class="md">${escapeHtml(data.obsidianPreview)}</pre>
        </div>
      </section>
    </main>
    <footer class="foot">
      <span>合成课程示例 · 真实 Node CLI (buct-sc) 输出 · 无真实账号 / Cookie / 本地路径</span>
      <strong>STUDY LIST → OBSIDIAN CALLOUTS → MCP CONFIG</strong>
    </footer>
  </div>`;
}

function buildMcpHtml(data) {
  const { init, tools, resources, search } = data.rpc;
  const preferredHit =
    search.items.find((item) => item.source === 'knowledge_docs' && item.timestamp)
    || search.items.find((item) => item.source === 'vault' && item.timestamp)
    || search.items.find((item) => item.timestamp)
    || search.items[0];
  const secondaryHit = search.items.find((item) => item !== preferredHit && item.source !== preferredHit.source) || null;
  const cleanHit = (item) => ({
    source: item.source,
    ...(item.file ? { file: item.file } : {}),
    ...(item.documentId ? { documentId: item.documentId } : {}),
    lectureId: item.lectureId || courseId,
    timestamp: item.timestamp || '00:04',
    excerpt: sanitizeText(String(item.excerpt || '').replace(/\s+/g, ' ').trim()).slice(0, 48) + '…',
  });
  const searchDisplay = JSON.stringify({
    query: search.query,
    count: search.count,
    items: [cleanHit(preferredHit), ...(secondaryHit ? [cleanHit(secondaryHit)] : [])],
  }, null, 2);

  const initDisplay = JSON.stringify({
    protocolVersion: init.protocolVersion,
    serverInfo: init.serverInfo,
    capabilities: init.capabilities,
  }, null, 2);

  const toolRows = tools
    .map((t, idx) => `<div class="toolRow"><span class="idx">${String(idx + 1).padStart(2, '0')}</span><span class="tname">${escapeHtml(t.name)}</span><span class="tdesc">${escapeHtml(t.description)}</span></div>`)
    .join('');
  const resourceRows = resources
    .map((r) => `<div class="resChip"><b>${escapeHtml(r.uri)}</b><span>${escapeHtml(r.name)}</span></div>`)
    .join('');

  return `<!doctype html><meta charset="utf-8"><style>
    *{box-sizing:border-box}
    html,body{margin:0;width:1440px;height:960px;overflow:hidden}
    body{background:#121411;color:#EFF2EA;font-family:Consolas,'Cascadia Mono','Microsoft YaHei UI',monospace;-webkit-font-smoothing:antialiased}
    .shell{height:960px;padding:24px 34px 22px;display:flex;flex-direction:column;gap:16px;background:radial-gradient(1080px 520px at 14% -10%,rgba(139,196,28,.12),transparent 62%),#121411}
    .bar{height:52px;display:flex;align-items:center;gap:12px;border-bottom:1px solid #262A23;padding-bottom:12px}
    .dots{display:flex;gap:7px}.dot{width:11px;height:11px;border-radius:50%;background:#2E332A}.dot.on{background:#8BC41C}
    .title{font-size:16px;color:#D8DDD1;font-weight:600;margin-left:6px}
    .badge{margin-left:auto;font-size:13px;color:#A6DC3C;background:rgba(139,196,28,.12);border:1px solid rgba(139,196,28,.32);padding:4px 12px;border-radius:999px;letter-spacing:.6px}
    .grid{flex:1;min-height:0;display:grid;grid-template-columns:1fr 1fr;gap:18px}
    .col{display:flex;flex-direction:column;gap:14px;min-height:0;min-width:0}
    .pane{background:#191C17;border:1px solid #292E25;border-radius:12px;padding:16px 20px;display:flex;flex-direction:column;min-height:0;min-width:0}
    .pane.grow{flex:1}
    .cmdLine{font-size:14px;color:#EFF2EA;margin-bottom:10px;display:flex;align-items:center;gap:8px;white-space:nowrap;overflow:hidden}
    .prompt{color:#9AD429;font-weight:700}
    .meta{color:#8FA07E}
    .toolList{display:flex;flex-direction:column;gap:8px;margin-top:4px}
    .toolRow{display:grid;grid-template-columns:24px 232px minmax(0,1fr);align-items:baseline;gap:10px;padding:7px 10px;background:#141712;border:1px solid #252A22;border-radius:8px;font-size:12.5px}
    .idx{color:#788371;font-size:11.5px}
    .tname{color:#A6DC3C;font-weight:600}
    .tdesc{color:#C8CEC0;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
    .resRow{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:10px;margin-top:6px}
    .resChip{background:#141712;border:1px solid #262C22;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:4px;min-width:0}
    .resChip b{color:#A6DC3C;font-size:12.2px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
    .resChip span{color:#9BA394;font-size:12px}
    pre{margin:0;font-family:inherit;font-size:12.6px;line-height:1.48;color:#D8DDD1;white-space:pre-wrap;word-break:break-word;overflow-wrap:anywhere;overflow:hidden}
    .rpcReq{color:#9AD429;font-size:12.2px;line-height:1.45;background:#141712;border:1px solid #252A22;border-radius:8px;padding:9px 12px;margin-bottom:10px;white-space:pre-wrap;overflow-wrap:anywhere}
    .foot{height:28px;display:flex;align-items:center;justify-content:space-between;color:#848B7D;font-size:13px;border-top:1px solid #232720;padding-top:10px}
    .foot strong{color:#A6DC3C;font-weight:600}
  </style>
  <div class="shell">
    <header class="bar">
      <div class="dots"><span class="dot on"></span><span class="dot"></span><span class="dot"></span></div>
      <span class="title">buct-sc mcp · Built-in stdio JSON-RPC 2.0 Server</span>
      <span class="badge">${tools.length} TOOLS · ${resources.length} RESOURCES · STDIO MCP</span>
    </header>
    <main class="grid">
      <section class="col">
        <div class="pane grow">
          <div class="cmdLine"><span class="prompt">→</span><span>tools/list</span><span class="meta">(${tools.length} registered MCP tools)</span></div>
          <div class="toolList">${toolRows}</div>
        </div>
        <div class="pane">
          <div class="cmdLine"><span class="prompt">→</span><span>resources/list</span><span class="meta">(${resources.length} live local resources)</span></div>
          <div class="resRow">${resourceRows}</div>
        </div>
      </section>
      <section class="col">
        <div class="pane">
          <div class="cmdLine"><span class="prompt">$</span><span>buct-sc mcp</span><span class="meta">← initialize handshake</span></div>
          <pre>${escapeHtml(initDisplay)}</pre>
        </div>
        <div class="pane grow">
          <div class="cmdLine"><span class="prompt">→</span><span>tools/call</span><span class="meta">smartclass_search_transcripts</span></div>
          <div class="rpcReq">{"jsonrpc":"2.0","id":4,"method":"tools/call",
 "params":{"name":"smartclass_search_transcripts","arguments":{"query":"先序遍历"}}}</div>
          <pre>${escapeHtml(searchDisplay)}</pre>
        </div>
      </section>
    </main>
    <footer class="foot">
      <span>真实 buct-sc mcp stdio JSON-RPC 响应 · 隔离合成 SQLite + Vault · 附带可回跳时间戳</span>
      <strong>ZERO NETWORK · LOCAL KNOWLEDGE GRAPH</strong>
    </footer>
  </div>`;
}

if (!process.versions.electron) {
  await prepareAndRunRealCli();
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

  async function renderPng(html, outFile) {
    const window = new BrowserWindow({
      width: 1440, height: 960, useContentSize: true, enableLargerThanScreen: true,
      show: false, backgroundColor: '#121411',
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false, paintWhenInitiallyHidden: true },
    });
    try {
      await window.loadURL(`data:text/html;charset=utf-8,${encodeURIComponent(html)}`);
      const cdp = window.webContents.debugger;
      cdp.attach('1.3');
      await cdp.sendCommand('Page.enable');
      await cdp.sendCommand('Emulation.setDeviceMetricsOverride', { width: 1440, height: 960, deviceScaleFactor: 1, mobile: false });
      await window.webContents.executeJavaScript('document.fonts.ready');
      await window.webContents.executeJavaScript('new Promise((r)=>requestAnimationFrame(()=>requestAnimationFrame(r)))');
      let image;
      let lastError;
      for (let attempt = 0; attempt < 4; attempt += 1) {
        try {
          window.webContents.invalidate();
          await new Promise((r) => setTimeout(r, 100 + attempt * 150));
          image = await window.webContents.capturePage({ x: 0, y: 0, width: 1440, height: 960 });
          break;
        } catch (error) {
          lastError = error;
          await new Promise((r) => setTimeout(r, 300));
        }
      }
      if (!image) throw lastError;
      const size = image.getSize();
      const bytes = image.toPNG();
      if (bytes.length < 1000) throw new Error(`截图读取失败: ${outFile}`);
      await fs.writeFile(outFile, bytes);
      return { file: path.relative(root, outFile), width: size.width, height: size.height, bytes: bytes.length };
    } finally {
      window.destroy();
    }
  }

  async function main() {
    const data = JSON.parse(await fs.readFile(payloadPath, 'utf8'));
    await fs.mkdir(sourceDir, { recursive: true });
    const captures = [
      await renderPng(buildCliHtml(data), path.join(sourceDir, 'cli.png')),
      await renderPng(buildMcpHtml(data), path.join(sourceDir, 'mcp.png')),
    ];
    console.log(JSON.stringify({ ok: true, synthetic: true, realCliOutput: true, captures }, null, 2));
    app.quit();
  }

  app.whenReady().then(main).catch(fail);
}
