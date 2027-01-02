'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const fs = require('node:fs/promises');
const os = require('node:os');
const { promisify } = require('node:util');
const { execFile } = require('node:child_process');
const { createContentRepository } = require('../src/content-repository');
const { WeeklySynthesisService, groupByMeeting, groupByWeek, teachingWeek, bellSlot } = require('../src/weekly-synthesis-service');
const { collectVisualEvidence } = require('../src/visual-evidence-collector');
const { resolveBinary } = require('../src/download-manager');

async function fixture(t) {
  const dataDir = await fs.mkdtemp(path.join(os.tmpdir(), 'weekly-pi-'));
  const vaultRoot = path.join(dataDir, 'vault');
  const repository = await createContentRepository({ dataDir });
  t.after(async () => {
    await repository.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const lectures = ['条件概率', '独立性', '全概率公式'].map((Title, i) => ({
    NewID: String(i + 1), CourseName: '概率论/统计', Teachers: '李', Title,
    StartTime: '2026-12-' + (21 + 2 * i) + ' 08:00:00', Duration: 5400,
    transcript: { segments: [
      { startMs: 1000, endMs: 3000, text: Title + '的定义' },
      { startMs: 5000, endMs: 6200, text: '条件概率的应用' },
    ] },
  }));
  const image = async name => {
    const file = path.join(dataDir, name + '.png');
    await fs.writeFile(file, name);
    return file;
  };
  const slide = await image('slide');
  lectures[0].workDir = dataDir;
  const frames = [{ id: 'F001', time: 42, path: path.basename(slide) }];
  await fs.writeFile(path.join(dataDir, 'frames.json'), JSON.stringify({ frames }));
  lectures[0].evidenceFiles = { F001: slide };
  lectures[1].blackboard = [{ filePath: await image('board'), startMs: 7000 }];
  lectures[1].evidenceFiles = { F001: await image('second-slide') };
  lectures[2].tracks = { Video1: 'missing.mp4', VGA: 'https://offline.invalid/video' };
  await repository.createNote({ lectureId: '3', positionMs: 2300, body: '先划分样本空间', draft: false });
  await repository.addScreenshot({ lectureId: '3', filePath: await image('screen'), positionMs: 2550 });
  return { dataDir, vaultRoot, repository, lectures };
}

function plan(name, args = {}) {
  return { name, arguments: args };
}

const section = {
  title: '条件概率如何连接三讲', body: '用条件概率解释独立性，再按划分计算全概率。',
  evidence: ['L1:T001', 'L1:P01', 'L2:B01', 'L3:T001', 'L3:N01', 'L3:S01'],
};

const final = {
  overview: '从定义、判别到应用',
  conceptGraph: [{ from: '条件概率', to: '独立性', relation: '比较条件概率和原概率', evidence: ['L1:T001', 'L2:T001'] }],
  derivations: [{ title: '独立性', steps: 'P(A∩B)=P(A)P(B)', evidence: ['L2:B01'] }],
  quiz: [{ question: '应用全概率公式的第一步？', answer: '划分样本空间', evidence: ['L3:N01'] }],
  glossary: [{ term: '条件概率', definition: '给定条件下事件的概率', evidence: ['L1:T001'] }],
};

function mockGateway() {
  const images = [];
  const results = [];
  let requests = 0;
  return {
    images, results,
    get requests() { return requests; },
    async chat(config, options) {
      if (options.phase === 'weekly-vision') {
        images.push(options.messages[0].content[1].image_url.url);
        return { text: 'P(A∩B)=P(A)P(B)' };
      }
      requests++;
      const previous = options.messages.filter(item => item.role === 'tool');
      const reply = calls => ({ toolCalls: calls.map((fn, i) => ({
        id: 'c' + requests + '_' + i, type: 'function', function: { name: fn.name, arguments: JSON.stringify(fn.arguments) },
      })) });
      if (!previous.length) return reply([
        plan('list_bundle_lectures'), plan('read_transcript_slice', { lectureId: '2', offset: 1, limit: 1 }),
        plan('search_bundle_transcripts', { query: '条件概率' }), plan('list_visual_evidence'),
        plan('inspect_visual_frame', { id: 'L2:B01' }), plan('read_student_notes'),
        plan('write_knowledge_section', { ...section, evidence: ['L4:T001'] }),
        plan('write_knowledge_section', section),
      ]);
      results.push(...previous.map(item => JSON.parse(item.content)));
      return reply([plan('finalize_knowledge_doc', final)]);
    },
  };
}

function afternoon(lectures) {
  const starts = ['14:20', '15:15', '16:05'];
  const stops = ['15:05', '16:00', '16:50'];
  return lectures.map((item, i) => ({
    ...item, Duration: 2700, ClassRoomName: 'A阶-204',
    StartTime: '2026-12-21 ' + starts[i] + ':00', StopTime: '2026-12-21 ' + stops[i] + ':00',
  }));
}

test('teaching week, staggered bell slots and meeting boundaries are independent of calendar year', () => {
  assert.equal(teachingWeek('2027-01-04', '2026-12-30'), 2);
  assert.equal(teachingWeek('2026-12-29', '2026-12-30'), null);
  assert.equal(teachingWeek('2026-12-20', null), null);
  assert.equal(bellSlot('08:00').period, 1);
  assert.equal(bellSlot('12:20'), null);
  assert.equal(bellSlot('13:50', { campus: 'changping' }).period, 6);
  assert.equal(bellSlot('16:30').period, 9);
  assert.equal(bellSlot('18:00').period, 10);
  assert.equal(bellSlot('19:40').end, '20:25');
  const periods = afternoon(['1', '2', '3'].map(NewID => ({ NewID, CourseName: '统计' })));
  const morning = time => ({ ...periods[0], StartTime: '2026-12-21 ' + time, StopTime: null, NewID: time });
  const groups = groupByMeeting([morning('10:40'), ...periods.toReversed(), morning('08:00'), morning('08:50')], {
    semester: { startDate: '2026-08-24' },
  });
  assert.deepEqual(groups.map(item => item.lectureCount), [2, 1, 3]);
  assert.deepEqual(groups.at(-1).periods, [6, 7, 8]);
  assert.equal(groups.at(-1).label, '第 18 周 · 周一 下午 第 6-8 节 · 14:20-16:50 · A阶-204');
  assert.equal(groupByMeeting([{ ...periods[0], ClassRoomName: 'B' }, periods[1]]).length, 2);
  assert.equal(groupByMeeting([periods[0], { ...periods[1], CourseName: '化学' }]).length, 2);
});

test('one meeting is the primary synthesis scope with chronological period references and semester metadata', async t => {
  const input = await fixture(t);
  const lectures = afternoon(input.lectures);
  const service = new WeeklySynthesisService({ ...input, gateway: mockGateway() });
  const row = await service.synthesize({ lectures: lectures.toReversed(), semesterStartDate: '2026-08-24' });
  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.equal(row.scopeType, 'meeting');
  assert.equal(row.doc.meetings[0].teachingWeek, 18);
  assert.deepEqual(row.doc.lectures.map(lecture => lecture.period), [6, 7, 8]);
  assert.match(row.title, /第 18 周 · 周一 下午 第 6-8 节 · 14:20-16:50 · A阶-204/);
  assert.match(row.markdown, /scopeType: "meeting"/);
  assert.match(row.markdown, /"teachingWeek":18/);
  assert.deepEqual((await input.repository.listKnowledgeDocs({ scopeType: 'meeting' }))[0].lectureIds, ['1', '2', '3']);
  await assert.rejects(service.synthesize({ lectures: input.lectures, scopeType: 'meeting' }));
  const unit = await service.synthesize({ lectures: input.lectures, scopeType: 'unit', scopeKey: 'chapter-1' });
  assert.equal(unit.doc.meetings.length, 3);
  assert.equal(unit.scopeType, 'unit');
  const course = await service.synthesize({ lectures: input.lectures, scopeType: 'course' });
  assert.equal(course.scopeType, 'course');
  assert.equal((await input.repository.listKnowledgeDocs()).length, 3);
});

test('ISO week uses local calendar dates, ISO year boundaries and distinct courses', () => {
  const inputs = ['2026-12-27', '2026-12-21', '2026-12-23', '2027-01-01', '2027-01-04']
    .map((date, i) => ({ date, id: String(i), CourseName: '数学' }));
  const groups = groupByWeek([...inputs, { date: '2026-12-21', id: 'x', CourseName: '化学' }]);
  const math = groups.filter(item => item.courseKey.includes('数学'));
  assert.deepEqual(math.map(item => item.weekKey), ['2026-W52', '2026-W53', '2027-W01']);
  assert.equal(math[0].label, '2026 第52周 · 12/21–12/27 · 3 讲');
  assert.deepEqual(math[0].lectures.map(item => item.id), ['1', '2', '0']);
  assert.equal(groups.length, 4);
  assert.equal(groupByWeek([{ id: 'undated' }])[0].weekKey, 'undated');
});

test('three-lecture synthesis validates evidence, caches VLM and publishes a portable vault with SQLite search', async t => {
  const input = await fixture(t);
  const { repository, lectures, vaultRoot } = input;
  const gateway = mockGateway();
  const service = new WeeklySynthesisService({ ...input, gateway });
  const row = await service.synthesize({ lectures: lectures.toReversed() });
  assert.equal(row.engine, 'pi-agent', row.fallbackReason);
  assert.equal(row.scopeKey, '2026-W52');
  assert.deepEqual(row.lectureIds, ['1', '2', '3']);
  assert.equal(gateway.results[0].length, 3);
  assert.equal(gateway.results[1].items[0].id, 'L2:T002');
  assert.equal(gateway.results[1].items[0].startMs, 5000);
  assert.equal(gateway.results[2].total, 4);
  assert.equal(gateway.results[3].total, 4);
  assert.equal(gateway.results[3].items[0].startMs, 42000);
  assert.doesNotMatch(JSON.stringify(gateway.results[3]), /filePath|digest/);
  assert.match(gateway.results[4].caption, /P\(A/);
  assert.equal(gateway.results[5].items[0].text, '先划分样本空间');
  assert.match(gateway.results[6].error, /evidence/);
  assert.equal(row.doc.sections.length, 1);
  assert.deepEqual(row.doc.conceptGraph, final.conceptGraph);
  assert.deepEqual(row.doc.quiz, final.quiz);
  assert.equal(row.doc.evidence.find(item => item.id === 'L3:S01').source, 'student_screenshot');
  assert.deepEqual(row.doc.evidence.filter(item => item.asset).map(item => item.id), ['L1:P01', 'L2:B01', 'L3:S01']);
  assert.equal(row.doc.evidence.find(item => item.id === 'L2:B01').caption, gateway.results[4].caption);
  const dir = path.dirname(row.vaultPath);
  assert.equal(await fs.readFile(row.vaultPath, 'utf8'), row.markdown);
  assert.match(row.markdown, /^---\ntitle: /);
  assert.match(row.markdown, /scopeKey: "2026-W52"/);
  assert.match(row.markdown, /L2:B01/);
  assert.match(row.markdown, /先划分样本空间/);
  assert.deepEqual(JSON.parse(await fs.readFile(path.join(dir, 'document.json'))), row.doc);
  assert.deepEqual(await fs.readdir(path.join(dir, 'assets')), ['L1-P01.png', 'L2-B01.png', 'L3-S01.png']);
  assert.equal(await fs.readFile(path.join(dir, 'assets', 'L2-B01.png'), 'utf8'), 'board');
  assert.doesNotMatch(JSON.stringify(row.doc), /filePath/);
  assert.deepEqual(await repository.getKnowledgeDoc(row.id), row);
  assert.equal((await repository.listKnowledgeDocs({ courseKey: row.courseKey, scopeType: 'week' })).length, 1);
  assert.equal((await repository.searchKnowledgeDocs('样本空间'))[0].id, row.id);
  assert.deepEqual(await repository.searchKnowledgeDocs('%'), []);
  assert.equal((await repository.listKnowledgeDocs({ scopeType: 'day' })).length, 0);
  const again = await service.synthesize({ lectures });
  assert.equal(again.createdAt, row.createdAt);
  assert.equal(gateway.requests, 2);
  await service.synthesize({ lectures, resume: false });
  assert.equal(gateway.images.length, 1);
  assert.match(gateway.images[0], /^data:image\/png;base64,/);
  const manifest = JSON.parse(await fs.readFile(path.join(vaultRoot, 'manifest.json')));
  assert.equal(manifest.documents.length, 1);
  assert.equal(path.resolve(vaultRoot, manifest.documents[0].vaultPath), row.vaultPath);
  assert.equal(await repository.deleteKnowledgeDoc(row.id), true);
  assert.equal(await repository.getKnowledgeDoc(row.id), null);
});

test('offline and turn-limit fallback preserve real citations, notes, cached frames and lecture order', async t => {
  const input = await fixture(t);
  const { lectures } = input;
  const service = new WeeklySynthesisService({ ...input, gateway: { chat: async () => { throw new Error('offline'); } } });
  const offline = await service.synthesize({ lectures });
  assert.equal(offline.engine, 'extractive');
  assert.equal(offline.doc.sections.length, 3);
  assert.equal(offline.doc.conceptGraph.length, 2);
  assert.match(offline.markdown, /条件概率的应用/);
  assert.match(offline.markdown, /先划分样本空间/);
  assert.ok(offline.doc.derivations[0].evidence.includes('L2:B01'));
  const limited = await service.synthesize({ lectures, limits: { maxTurns: 0 } });
  assert.equal(limited.markdown, offline.markdown);
  assert.deepEqual(limited.doc.evidence, offline.doc.evidence);
  const single = await service.synthesize({ lectures: [lectures[2]], scopeType: 'day' });
  assert.equal(single.scopeKey, '2026-12-25');
  assert.equal(single.doc.sections.length, 1);
  await assert.rejects(service.synthesize({ lectures, scopeType: 'day' }));
  await assert.rejects(service.synthesize({ lectures, abortSignal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('rate limit during finalization resumes saved sections, then replaces the fallback', async t => {
  const input = await fixture(t);
  const gateway = mockGateway();
  const chat = gateway.chat.bind(gateway);
  let throttled = false;
  gateway.chat = async (config, options) => {
    if (!throttled && options.messages.some(item => item.role === 'tool')) {
      throttled = true;
      throw Object.assign(new Error('rate limited'), { httpStatus: 429 });
    }
    return chat(config, options);
  };
  const first = await new WeeklySynthesisService({ ...input, gateway }).synthesize({ lectures: input.lectures });
  assert.equal(first.engine, 'extractive');
  assert.equal(first.doc.fallbackReason, 'rate_limit');
  const recovered = await new WeeklySynthesisService({ ...input, gateway }).synthesize({ lectures: input.lectures });
  assert.equal(recovered.id, first.id);
  assert.equal(recovered.engine, 'pi-agent');
  assert.equal(recovered.doc.sections.length, 1);
  assert.equal(gateway.images.length, 1);
  assert.equal(gateway.requests, 2);
  assert.equal((await input.repository.listKnowledgeDocs()).length, 1);
});

test('publishing restores the prior document and manifest if SQLite fails', async t => {
  const input = await fixture(t);
  const { repository, lectures } = input;
  const service = new WeeklySynthesisService({ ...input, gateway: mockGateway() });
  const row = await service.synthesize({ lectures });
  const previous = await fs.readFile(path.join(input.vaultRoot, 'manifest.json'), 'utf8');
  repository.putKnowledgeDoc = async () => { throw new Error('write failed'); };
  await assert.rejects(service.synthesize({ lectures, limits: { maxTurns: 0 }, resume: false, allowFallbackOverwrite: true }), /write failed/);
  assert.equal(await fs.readFile(row.vaultPath, 'utf8'), row.markdown);
  assert.equal(await fs.readFile(path.join(input.vaultRoot, 'manifest.json'), 'utf8'), previous);
  assert.equal((await repository.getKnowledgeDoc(row.id)).engine, 'pi-agent');
});

test('local dual-track sampling, duplicate removal and offline cache reuse', async t => {
  const workDir = await fs.mkdtemp(path.join(__dirname, '.weekly-pi-'));
  t.after(() => fs.rm(workDir, { recursive: true, force: true }));
  const configured = resolveBinary('ffmpeg');
  const binary = await fs.access(configured).then(() => configured, () => 'ffmpeg');
  const file = path.join(workDir, 'lecture.mp4');
  const cacheDir = path.join(workDir, 'frames');
  await promisify(execFile)(binary, ['-nostdin', '-loglevel', 'error', '-f', 'lavfi', '-i',
    'color=blue:s=112x112:r=2:d=3', '-pix_fmt', 'yuv420p', file], { windowsHide: true });
  const lectures = [{ id: 'class', duration: 3, tracks: { VGA: file, Video1: file } }];
  const frames = await collectVisualEvidence(lectures, { cacheDir, maxFrames: 3, ffmpegPath: binary });
  assert.deepEqual(frames.map(item => item.id), ['L1:P01', 'L1:B01']);
  await fs.unlink(file);
  const cached = await collectVisualEvidence(lectures, { cacheDir, maxFrames: 3, ffmpegPath: 'missing.exe' });
  assert.deepEqual(cached, frames);
});

test('read_transcript_outline and high-limit maxChars read_transcript_slice paginate long lectures efficiently', async t => {
  const input = await fixture(t);
  const longSegments = Array.from({ length: 120 }, (_, i) => ({
    startMs: i * 10000,
    endMs: i * 10000 + 8000,
    text: `第${i + 1}段讲解概率与随机变量性质` + '内容'.repeat(40),
  }));
  const lectures = [{
    ...input.lectures[0],
    NewID: 'long-1',
    transcript: { segments: longSegments },
  }];
  const seen = {};
  const gateway = {
    async chat(_config, { messages }) {
      const toolResults = messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
      if (!toolResults.length) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'read_transcript_outline', arguments: JSON.stringify({ lectureId: 'L1', windowSec: 180 }) } },
            { id: 'c2', type: 'function', function: { name: 'read_transcript_slice', arguments: JSON.stringify({ lectureId: 'L1', offset: 0, limit: 120, maxChars: 5000 }) } },
          ],
        };
      }
      seen.outline = toolResults[0];
      seen.slice = toolResults[1];
      return {
        toolCalls: [
          { id: 'c3', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify({ title: '长讲次', body: '总结。', evidence: ['L1:T001'] }) } },
          { id: 'c4', type: 'function', function: { name: 'finalize_knowledge_doc', arguments: JSON.stringify({
            overview: '概览', conceptGraph: [], derivations: [],
            quiz: [{ question: '问', answer: '答', evidence: ['L1:T001'] }],
            glossary: [{ term: '术语', definition: '定义', evidence: ['L1:T001'] }],
          }) } },
        ],
      };
    },
  };
  const service = new WeeklySynthesisService({ ...input, gateway });
  const row = await service.synthesize({ lectures, scopeType: 'meeting' });
  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.equal(seen.outline.length, 1);
  assert.equal(seen.outline[0].totalSegments, 120);
  assert.ok(seen.outline[0].windows.length >= 6);
  assert.ok(seen.slice.items.length > 40 && seen.slice.items.length < 120, `expected maxChars pagination >40 and <120, got ${seen.slice.items.length}`);
  assert.equal(seen.slice.next, seen.slice.items.length);
  assert.equal(seen.slice.total, 120);
});

test('PI Agent capture_video_frame dynamically captures, deduplicates, enforces session cap, and persists into Knowledge Vault assets', async t => {
  const dataDir = await fs.mkdtemp(path.join(__dirname, '.weekly-dyn-'));
  const vaultRoot = path.join(dataDir, 'vault');
  const repository = await createContentRepository({ dataDir });
  t.after(async () => {
    await repository.close();
    await fs.rm(dataDir, { recursive: true, force: true });
  });
  const configured = resolveBinary('ffmpeg');
  const ffmpeg = await fs.access(configured).then(() => configured, () => 'ffmpeg');

  // Verify capture_video_frame is NOT registered when lectures have no playable tracks
  let toolsWithoutTracks = [];
  const noTrackService = new WeeklySynthesisService({
    repository,
    vaultRoot,
    ffmpegPath: ffmpeg,
    gateway: {
      async chat(_config, options) {
        if (options.phase === 'pi-agent') toolsWithoutTracks = (options.tools || []).map(item => item.function.name);
        return mockGateway().chat(_config, options);
      },
    },
  });
  await noTrackService.synthesize({
    lectures: [{
      NewID: 'no-track-1',
      CourseName: '概率论',
      Teachers: '李',
      Title: '无视频讲',
      StartTime: '2026-12-25 08:00:00',
      Duration: 5400,
      tracks: { Video1: 'missing.mp4', VGA: 'https://offline.invalid/video' },
      transcript: { segments: [{ startMs: 1000, endMs: 3000, text: '测试文本' }] },
    }],
    scopeType: 'day',
    limits: { maxTurns: 1 },
  });
  assert.ok(!toolsWithoutTracks.includes('capture_video_frame'), 'capture_video_frame must NOT be registered without playable tracks');

  // Create a 9-second multi-color MP4 (red 0-3s, green 3-6s, blue 6-9s) for dynamic capture
  const vgaVideo = path.join(dataDir, 'vga.mp4');
  const boardVideo = path.join(dataDir, 'board.mp4');
  await promisify(execFile)(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=red:s=320x180:r=5:d=3',
    '-f', 'lavfi', '-i', 'color=c=green:s=320x180:r=5:d=3',
    '-f', 'lavfi', '-i', 'color=c=blue:s=320x180:r=5:d=3',
    '-filter_complex', '[0:v][1:v][2:v]concat=n=3:v=1:a=0[v]',
    '-map', '[v]', '-g', '5', '-pix_fmt', 'yuv420p', vgaVideo,
  ], { windowsHide: true });
  await promisify(execFile)(ffmpeg, [
    '-nostdin', '-loglevel', 'error', '-y',
    '-f', 'lavfi', '-i', 'color=c=yellow:s=320x180:r=5:d=6',
    '-g', '5', '-pix_fmt', 'yuv420p', boardVideo,
  ], { windowsHide: true });

  const lecture = {
    NewID: 'dyn-1',
    CourseName: '线性代数',
    Teachers: '张老师',
    Title: '特征值与对角化',
    StartTime: '2026-12-22 08:00:00',
    Duration: 9,
    tracks: { VGA: vgaVideo, Video1: boardVideo },
    transcript: {
      segments: [
        { startMs: 1000, endMs: 3000, text: '先看特征多项式的定义' },
        { startMs: 7000, endMs: 9000, text: '这里黑板和课件给出了完整的对角化证明' },
      ],
    },
  };

  let registeredTools = [];
  let systemPromptText = '';
  let visionCalls = 0;
  const toolOutputs = [];
  let turn = 0;

  const gateway = {
    async chat(_config, options) {
      if (options.phase === 'weekly-vision') {
        visionCalls += 1;
        return { text: `VLM识别结果#${visionCalls}: A=PΛP^{-1}` };
      }
      if (!registeredTools.length) {
        registeredTools = (options.tools || []).map(item => item.function.name);
        systemPromptText = options.messages[0]?.content || '';
      }
      turn += 1;
      const toolMsgs = options.messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
      if (turn === 1) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'capture_video_frame', arguments: JSON.stringify({ lectureId: 'L1', track: 'ppt', timeSec: 7.5 }) } },
            { id: 'c2', type: 'function', function: { name: 'capture_video_frame', arguments: JSON.stringify({ lectureId: 'L1', track: 'ppt', timeSec: 7.5 }) } },
            { id: 'c3', type: 'function', function: { name: 'capture_video_frame', arguments: JSON.stringify({ lectureId: 'L1', track: 'blackboard', timeSec: 4, inspect: false }) } },
            { id: 'c4', type: 'function', function: { name: 'capture_video_frame', arguments: JSON.stringify({ lectureId: 'L1', track: 'ppt', timeSec: 1 }) } },
          ],
        };
      }
      toolOutputs.push(...toolMsgs);
      const capturedPpt = toolMsgs[0];
      const capturedBoard = toolMsgs[2];
      return {
        toolCalls: [
          {
            id: 'c5',
            type: 'function',
            function: {
              name: 'write_knowledge_section',
              arguments: JSON.stringify({
                title: '相似对角化定理',
                body: `结合动态补抓的课件 ${capturedPpt.id} 与板书 ${capturedBoard.id}，满足 A=PΛP^{-1}。`,
                evidence: ['L1:T001', capturedPpt.id, capturedBoard.id],
              }),
            },
          },
          {
            id: 'c6',
            type: 'function',
            function: {
              name: 'finalize_knowledge_doc',
              arguments: JSON.stringify({
                overview: `本节覆盖特征值与相似对角化（见 ${capturedPpt.id}）。`,
                conceptGraph: [],
                derivations: [{ title: '对角化推导', steps: 'A=PΛP^{-1}', evidence: [capturedPpt.id] }],
                quiz: [{ question: '可对角化的充要条件？', answer: '有 n 个线性无关的特征向量', evidence: ['L1:T001', capturedPpt.id] }],
                glossary: [{ term: '相似对角化', definition: '存在可逆矩阵 P 使 P^{-1}AP=Λ', evidence: [capturedPpt.id] }],
              }),
            },
          },
        ],
      };
    },
  };

  const service = new WeeklySynthesisService({ repository, vaultRoot, gateway, ffmpegPath: ffmpeg });
  // Pre-sample only 1 frame per track (mid-video green) so 7.5s blue is genuinely new, and cap dynamic captures at 3!
  const row = await service.synthesize({
    lectures: [lecture],
    scopeType: 'meeting',
    visualOptions: { maxFrames: 1, maxDynamicCaptures: 3 },
  });

  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.ok(registeredTools.includes('capture_video_frame'), 'capture_video_frame must be registered for playable tracks');
  assert.match(systemPromptText, /capture_video_frame/);

  // 1st call: new ppt frame (blue @ 7.5s) with VLM inspection
  assert.equal(toolOutputs[0].source, 'ppt');
  assert.equal(toolOutputs[0].startMs, 7500);
  assert.equal(toolOutputs[0].reused, false);
  assert.match(toolOutputs[0].id, /^L1:P\d+$/);
  assert.match(toolOutputs[0].caption, /A=PΛP/);

  // 2nd call: same timestamp deduplicated by digest (reused=true, same ID, VLM cache hit!)
  assert.equal(toolOutputs[1].id, toolOutputs[0].id);
  assert.equal(toolOutputs[1].reused, true);
  assert.equal(visionCalls, 1, 'VLM inspection must be cached on duplicate digest and skipped when inspect=false');

  // 3rd call: blackboard frame with inspect=false
  assert.equal(toolOutputs[2].source, 'blackboard');
  assert.match(toolOutputs[2].id, /^L1:B\d+$/);

  // 4th call: exceeds maxDynamicCaptures=3 session cap
  assert.match(toolOutputs[3].error, /limit reached/i);

  // Verify dynamically captured frames are persisted into Knowledge Vault assets/
  const docDir = path.dirname(row.vaultPath);
  const assets = await fs.readdir(path.join(docDir, 'assets'));
  const expectedPptAsset = toolOutputs[0].id.replace(':', '-') + '.jpg';
  const expectedBoardAsset = toolOutputs[2].id.replace(':', '-') + '.jpg';
  assert.ok(assets.includes(expectedPptAsset), `expected ${expectedPptAsset} in vault assets: ${assets.join(', ')}`);
  assert.ok(assets.includes(expectedBoardAsset), `expected ${expectedBoardAsset} in vault assets: ${assets.join(', ')}`);
  assert.equal(row.doc.evidence.find(item => item.id === toolOutputs[0].id).caption, toolOutputs[0].caption);
  assert.match(row.markdown, new RegExp(expectedPptAsset.replace('.', '\\.')));
});

test('validateItem auto-unions valid inline evidence IDs, rejects unknown inline IDs, and makeBundle prefers resolved media duration', async t => {
  const input = await fixture(t);
  const lec = {
    ...input.lectures[0],
    NewID: 'rm-dur-1',
    Duration: 5397, // inflated doubled server Duration
    result: { meta: { duration: 2698 } }, // real deduplicated duration
  };
  let seenLectures = null;
  let unknownErr = null;
  let turn = 0;
  const gateway = {
    async chat(_config, { messages }) {
      turn += 1;
      const toolMsgs = messages.filter(m => m.role === 'tool').map(m => JSON.parse(m.content));
      if (turn === 1) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'list_bundle_lectures', arguments: '{}' } },
            // Mention L1:T002 in body while only listing L1:T001 in evidence -> must auto-union L1:T002!
            { id: 'c2', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify({
              title: '自动合并正文有效引用',
              body: '定义见 L1:T001，应用见 L1:T002。',
              evidence: ['L1:T001'],
            }) } },
            // Mention non-existent L1:T999 in body -> must still reject!
            { id: 'c3', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify({
              title: '非法引用应拒绝',
              body: '幻觉引用 L1:T999。',
              evidence: ['L1:T001'],
            }) } },
          ],
        };
      }
      seenLectures = toolMsgs[0];
      unknownErr = toolMsgs[2]?.error;
      return {
        toolCalls: [{
          id: 'c4',
          type: 'function',
          function: {
            name: 'finalize_knowledge_doc',
            arguments: JSON.stringify({
              overview: '概述',
              conceptGraph: [],
              derivations: [],
              quiz: [{ question: '问', answer: '答', evidence: ['L1:T001'] }],
              glossary: [{ term: '术语', definition: '定义', evidence: ['L1:T001'] }],
            }),
          },
        }],
      };
    },
  };
  const service = new WeeklySynthesisService({ ...input, gateway });
  const row = await service.synthesize({ lectures: [lec], scopeType: 'meeting' });
  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.equal(seenLectures[0].duration, 2698, 'list_bundle_lectures must report resolved media duration (2698), not inflated catalog Duration (5397)');
  assert.deepEqual(row.doc.sections[0].evidence, ['L1:T001', 'L1:T002']);
  assert.match(String(unknownErr || ''), /Unknown evidence L1:T999/);
});

test('knowledgeMarkdown demotes nested headings inside section bodies and VLM captions without touching code fences, and write_knowledge_section omits echoed body', async t => {
  const { normalizeMarkdownHeadings } = require('../src/knowledge-vault');
  const sampleBody = [
    '## 1.1 子标题',
    '正文',
    '```python',
    '# code comment should stay unchanged',
    '```',
    '### 1.1.1 孙标题',
  ].join('\n');
  const normalized = normalizeMarkdownHeadings(sampleBody, 3);
  assert.match(normalized, /^### 1\.1 子标题/m);
  assert.match(normalized, /^# code comment should stay unchanged$/m);
  assert.match(normalized, /^#### 1\.1\.1 孙标题/m);

  const input = await fixture(t);
  let writeAck = null;
  let turn = 0;
  const gateway = {
    async chat(_cfg, options) {
      if (options.phase === 'weekly-vision') return { text: '# 幻灯片一级标题\n\n公式 $E=mc^2$' };
      turn += 1;
      const toolMsgs = options.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
      if (turn === 1) {
        return {
          toolCalls: [
            { id: 'c1', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L1:P01"}' } },
            { id: 'c2', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify({
              title: '第一章 测试标题层级',
              body: '## 1.1 错误的二级子标题\n\n正文引用 L1:P01 与 L1:T001。',
              evidence: ['L1:P01', 'L1:T001'],
            }) } },
          ],
        };
      }
      writeAck = toolMsgs[1];
      return {
        toolCalls: [{
          id: 'c3',
          type: 'function',
          function: {
            name: 'finalize_knowledge_doc',
            arguments: JSON.stringify({
              overview: '概述',
              conceptGraph: [],
              derivations: [{ title: '推导', steps: '# 推导内一级标题\n步骤', evidence: ['L1:P01'] }],
              quiz: [{ question: '问', answer: '答', evidence: ['L1:T001'] }],
              glossary: [{ term: '术语', definition: '定义', evidence: ['L1:T001'] }],
            }),
          },
        }],
      };
    },
  };
  const service = new WeeklySynthesisService({ ...input, gateway });
  const row = await service.synthesize({ lectures: [input.lectures[0]], scopeType: 'meeting' });
  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.equal(writeAck.saved, true);
  assert.equal(writeAck.savedCount, 1);
  assert.deepEqual(writeAck.savedTitles, ['第一章 测试标题层级']);
  assert.equal(writeAck.body, undefined, 'write_knowledge_section tool message must not echo section body');
  assert.match(row.markdown, /^### 1\.1 错误的二级子标题$/m);
  assert.match(row.markdown, /^#### 推导内一级标题$/m);
  assert.match(row.markdown, /^#### 幻灯片一级标题$/m);
  assert.doesNotMatch(row.markdown, /^# 幻灯片一级标题$/m);
  // Inline valid evidence citations in body become clickable anchor links without breaking code blocks
  assert.match(row.markdown, /正文引用 \[L1:P01\]\(#L1-P01\) 与 \[L1:T001\]\(#L1-T001\)。/);
  const { linkInlineEvidence } = require('../src/knowledge-vault');
  const linked = linkInlineEvidence('见 L1:P01、`L1:P01`、[L1:P01](#L1-P01)、L1:T999\n```\nL1:P01\n```', new Set(['L1:P01']));
  assert.equal(linked, '见 [L1:P01](#L1-P01)、`L1:P01`、[L1:P01](#L1-P01)、L1:T999\n```\nL1:P01\n```');
  // Default vaultRoot matches CLI/Electron vault directory ("vault")
  const defaultSvc = new WeeklySynthesisService({ repository: input.repository, gateway });
  assert.equal(defaultSvc.vault.root, path.join(input.dataDir, 'vault'));
});

test('WeeklySynthesisService latches vision-unsupported text models and retries truncated vision captions', async t => {
  // 1. Vision-unsupported text-only model: latches on first HTTP 400 and skips further network calls
  const input1 = await fixture(t);
  let visionHttpCalls = 0;
  let turn1 = 0;
  const textOnlyGateway = {
    async chat(_cfg, options) {
      if (options.phase === 'weekly-vision') {
        visionHttpCalls += 1;
        throw Object.assign(new Error('HTTP 400: unknown variant `image_url`, expected `text`'), {
          code: 'AI_HTTP_ERROR',
          httpStatus: 400,
        });
      }
      turn1 += 1;
      if (turn1 === 1) {
        return {
          toolCalls: [
            { id: 'v1', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L1:P01"}' } },
            { id: 'v2', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L2:B01"}' } },
          ],
        };
      }
      if (turn1 === 2) {
        return {
          toolCalls: [
            { id: 'v3', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L2:P01"}' } },
            { id: 's1', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify({
              title: '纯文本模式整理', body: '即使视觉模型不支持图片，仍可基于转写完成整理 L1:T001 L2:T001 L3:T001。',
              evidence: ['L1:T001', 'L2:T001', 'L3:T001'],
            }) } },
          ],
        };
      }
      return {
        toolCalls: [{ id: 'f1', type: 'function', function: { name: 'finalize_knowledge_doc', arguments: JSON.stringify(final) } }],
      };
    },
  };
  const svc1 = new WeeklySynthesisService({ ...input1, gateway: textOnlyGateway });
  const row1 = await svc1.synthesize({ lectures: input1.lectures });
  assert.equal(row1.engine, 'pi-agent', row1.doc.fallbackReason);
  // Turn 1 runs v1 & v2 concurrently (at most 2 HTTP calls), Turn 2 v3 is latched and makes 0 additional HTTP calls
  assert.ok(visionHttpCalls <= 2, `expected latched vision skip after first turn, got ${visionHttpCalls} calls`);

  // 2. Vision AI_OUTPUT_TRUNCATED retries once with higher maxTokens=6400 and concise prompt
  const input2 = await fixture(t);
  const visionMaxTokens = [];
  let turn2 = 0;
  const retryVisionGateway = {
    async chat(_cfg, options) {
      if (options.phase === 'weekly-vision') {
        visionMaxTokens.push(options.maxTokens);
        if (visionMaxTokens.length === 1) {
          throw Object.assign(new Error('truncated'), { code: 'AI_OUTPUT_TRUNCATED' });
        }
        return { text: '简明转写：条件概率公式' };
      }
      turn2 += 1;
      if (turn2 === 1) {
        return {
          toolCalls: [
            { id: 'v1', type: 'function', function: { name: 'inspect_visual_frame', arguments: '{"id":"L1:P01"}' } },
            { id: 's1', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify(section) } },
          ],
        };
      }
      return {
        toolCalls: [{ id: 'f1', type: 'function', function: { name: 'finalize_knowledge_doc', arguments: JSON.stringify(final) } }],
      };
    },
  };
  const svc2 = new WeeklySynthesisService({ ...input2, gateway: retryVisionGateway });
  const row2 = await svc2.synthesize({ lectures: input2.lectures });
  assert.equal(row2.engine, 'pi-agent', row2.doc.fallbackReason);
  assert.deepEqual(visionMaxTokens, [3200, 6400]);
  assert.equal(row2.doc.evidence.find((e) => e.id === 'L1:P01').caption, '简明转写：条件概率公式');
});

test('write_knowledge_section rejects duplicate section titles and guides the agent forward', async t => {
  const input = await fixture(t);
  let turn = 0;
  let dupError = '';
  const gateway = {
    async chat(_cfg, options) {
      if (options.phase === 'weekly-vision') return { text: '课件内容' };
      turn += 1;
      if (turn === 1) {
        return {
          toolCalls: [
            { id: 's1', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify(section) } },
            { id: 's2', type: 'function', function: { name: 'write_knowledge_section', arguments: JSON.stringify(section) } },
          ],
        };
      }
      const toolMsgs = options.messages.filter((m) => m.role === 'tool').map((m) => JSON.parse(m.content));
      dupError = toolMsgs[1]?.error || '';
      return {
        toolCalls: [{ id: 'f1', type: 'function', function: { name: 'finalize_knowledge_doc', arguments: JSON.stringify(final) } }],
      };
    },
  };
  const svc = new WeeklySynthesisService({ ...input, gateway });
  const row = await svc.synthesize({ lectures: input.lectures });
  assert.equal(row.engine, 'pi-agent', row.doc.fallbackReason);
  assert.equal(row.doc.sections.length, 1);
  assert.match(dupError, /已保存，请勿重复提交/);
});

test('WeeklySynthesisService protects existing pi-agent vault documents from extractive overwrite and preserves checkpoint for resume', async t => {
  const input = await fixture(t);
  const { repository, lectures } = input;
  const goodService = new WeeklySynthesisService({ ...input, gateway: mockGateway() });
  const original = await goodService.synthesize({ lectures });
  assert.equal(original.engine, 'pi-agent');
  const originalMarkdown = await fs.readFile(original.vaultPath, 'utf8');

  // Re-running with a rate-limited failure during finalization must NOT overwrite existing pi-agent doc
  const retryGateway = mockGateway();
  const baseChat = retryGateway.chat.bind(retryGateway);
  let throttled = false;
  retryGateway.chat = async (config, options) => {
    if (!throttled && options.messages.some((m) => m.role === 'tool')) {
      throttled = true;
      throw Object.assign(new Error('rate limited at https://api.example.com/v1/chat?api_key=secret123'), { httpStatus: 429 });
    }
    return baseChat(config, options);
  };
  const failingService = new WeeklySynthesisService({ ...input, gateway: retryGateway });
  await assert.rejects(
    failingService.synthesize({ lectures, resume: false }),
    (err) => err.code === 'rate_limit'
      && err.resumable === true
      && err.preservedExisting === true
      && err.httpStatus === 429
      && !/secret123/.test(err.detail)
      && /\[redacted\]/.test(err.detail),
  );
  // Existing pi-agent vault doc & markdown are completely untouched
  assert.equal((await repository.getKnowledgeDoc(original.id)).engine, 'pi-agent');
  assert.equal(await fs.readFile(original.vaultPath, 'utf8'), originalMarkdown);

  // Resuming from the preserved checkpoint succeeds and updates to pi-agent without re-running turn 1
  const resumed = await failingService.synthesize({ lectures, resume: true });
  assert.equal(resumed.id, original.id);
  assert.equal(resumed.engine, 'pi-agent');
  assert.equal(retryGateway.requests, 2);
});

test('WeeklySynthesisService stores sanitized fallbackDetail on extractive fallback and honors allowFallbackOverwrite', async t => {
  const input = await fixture(t);
  const { lectures } = input;
  const leakyGateway = {
    async chat() {
      throw Object.assign(
        new Error('HTTP 401: invalid api_key=sk-topsecret1234567890 Bearer eyJhbGciOiJIUzI1NiJ9 at https://llm.example.com/v1/chat?token=abc&sig=xyz'),
        { code: 'AI_AUTH_ERROR', httpStatus: 401 },
      );
    },
  };
  // 1. Fresh fallback (no existing pi-agent doc) records sanitized fallbackDetail
  const svc = new WeeklySynthesisService({ ...input, gateway: leakyGateway });
  const fallbackDoc = await svc.synthesize({ lectures });
  assert.equal(fallbackDoc.engine, 'extractive');
  assert.equal(fallbackDoc.doc.fallbackReason, 'AI_AUTH_ERROR');
  assert.ok(fallbackDoc.doc.fallbackDetail);
  assert.doesNotMatch(fallbackDoc.doc.fallbackDetail, /sk-topsecret1234567890|eyJhbGciOiJIUzI1NiJ9|token=abc|sig=xyz/);
  assert.match(fallbackDoc.doc.fallbackDetail, /\[redacted\]/);

  // 2. Replace with pi-agent, then explicitly allowFallbackOverwrite: true -> overwrites with sanitized detail
  const good = await new WeeklySynthesisService({ ...input, gateway: mockGateway() }).synthesize({ lectures, resume: false });
  assert.equal(good.engine, 'pi-agent');
  const overwritten = await svc.synthesize({ lectures, resume: false, allowFallbackOverwrite: true });
  assert.equal(overwritten.engine, 'extractive');
  assert.equal(overwritten.doc.fallbackReason, 'AI_AUTH_ERROR');
  assert.doesNotMatch(overwritten.doc.fallbackDetail, /sk-topsecret1234567890|token=abc/);
});
