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
  await assert.rejects(service.synthesize({ lectures, limits: { maxTurns: 0 }, resume: false }), /write failed/);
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
