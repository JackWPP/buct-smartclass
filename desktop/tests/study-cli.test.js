'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const JSZip = require('jszip');
const { createContentRepository } = require('../src/content-repository');

const script = path.resolve(__dirname, '../../scripts/study-cli.mjs');
const newId = '0123456789abcdef0123456789abcdef';
const pixel = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=', 'base64');

function runCli(args, extraEnv = {}) {
  return spawnSync(process.execPath, ['--no-warnings', script, ...args], {
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, BUCT_APP_DATA_DIR: '', ...extraEnv },
  });
}

function success(result) {
  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.stderr, '');
  return JSON.parse(result.stdout);
}

function assertAbsent(output, values) {
  for (const value of values) {
    assert.equal(output.includes(value), false, `stdout leaked ${value}`);
    assert.equal(output.includes(JSON.stringify(value).slice(1, -1)), false, `escaped stdout leaked ${value}`);
  }
}

test('study CLI discovers, reads and exports existing artifacts without leaking cache internals', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-cli-'));
  const dataDir = path.join(root, 'data');
  const workDir = path.join(dataDir, 'summary-work', newId);
  const evidencePath = path.join(workDir, 'frames', 'F001.png');
  const screenshotPath = path.join(dataDir, 'screenshots', newId, 'capture.png');
  fs.mkdirSync(path.dirname(evidencePath), { recursive: true });
  fs.mkdirSync(path.dirname(screenshotPath), { recursive: true });
  fs.writeFileSync(evidencePath, pixel);
  fs.writeFileSync(screenshotPath, pixel);
  let repository = await createContentRepository({ dataDir });
  let note;
  let screenshot;
  try {
    await repository.upsertCourse({
      NewID: newId,
      Title: '拉普拉斯变换',
      CourseName: '信号与系统',
      Teachers: '测试教师',
      StartTime: '2026-12-01 08:00:00',
      StopTime: '2026-12-01 09:35:00',
      Duration: 5700,
      ClassRoomName: 'D-415',
      TeachingBuildingName: '二教',
      Cover: 'https://media.example.invalid/cover?token=RAW_MEDIA_TOKEN',
    });
    note = await repository.createNote({ lectureId: newId, positionMs: 12000, body: '个人笔记：核对积分上下限。', draft: false });
    screenshot = await repository.addScreenshot({
      lectureId: newId,
      positionMs: 12000,
      filePath: screenshotPath,
      width: 1,
      height: 1,
      noteId: note.id,
    });
  } finally {
    await repository.close();
  }
  const result = {
    overview: '本讲介绍拉普拉斯变换。',
    keyPointItems: [{ text: '掌握积分定义', evidence: ['T001'] }],
    keyPoints: ['掌握积分定义'],
    sections: [{ title: '定义', summary: '介绍积分定义。', evidence: ['T001', 'F001'], start: '0:01', end: '0:05', startMs: 1000, endMs: 5000, verified: true }],
    terms: [{ term: '收敛域', explanation: '使积分收敛的复变量范围。', evidence: ['T001'] }],
    questionItems: [{ question: '定义是什么？', answer: '按课堂给出的积分式作答。', evidence: ['T001'] }],
    questions: ['定义是什么？'],
    limitations: '公式需要回看板书。',
    evidence: [
      { id: 'T001', kind: 'transcript', time: 1, end: 5, startMs: 1000, endMs: 5000, label: '定义', text: '拉普拉斯变换的积分定义。' },
      { id: 'F001', kind: 'frame', time: 2, end: 4, startMs: 2000, endMs: 4000, label: '板书' },
    ],
    mindmap: { title: '拉普拉斯变换', children: [] },
    meta: {
      duration: 12,
      generatedAt: '2026-12-01T12:00:00.000Z',
      baseUrl: 'https://llm.example.invalid/v1?apiKey=TOP_SECRET_API_KEY',
      originalMediaUrl: 'https://media.example.invalid/video?token=RAW_MEDIA_TOKEN',
    },
    transcript: {
      used: true,
      complete: true,
      reason: '',
      model: 'fixture-asr',
      text: '拉普拉斯变换的积分定义。',
      timePrecision: 'segment',
      segments: [{ id: 'T001', startMs: 1000, endMs: 5000, start: 1, end: 5, text: '拉普拉斯变换的积分定义。' }],
    },
  };
  const cache = {
    [newId]: {
      signature: 'https://media.example.invalid/source?token=RAW_MEDIA_TOKEN',
      configFingerprint: 'TOP_SECRET_API_KEY',
      filePath: path.join(root, 'private-media.mp4'),
      workDir,
      cookie: 'TOP_SECRET_COOKIE',
      evidenceFiles: { F001: evidencePath, T001: path.join(root, 'outside.png') },
      createdAt: '2026-12-01T12:00:00.000Z',
      result,
    },
  };
  const cacheText = JSON.stringify(cache, null, 2);
  fs.writeFileSync(path.join(dataDir, 'summaries.json'), cacheText, 'utf8');
  const outputDir = path.join(root, 'out');
  try {
    const listedResult = runCli(['list', '--data-dir', dataDir]);
    const listed = success(listedResult);
    assert.equal(listed.schemaVersion, 1);
    assert.equal(listed.count, 1);
    assert.equal(listed.items[0].course.title, '拉普拉斯变换');
    assert.deepEqual(listed.items[0].artifacts, { summary: true, transcriptSegments: 1, notes: 1, screenshots: 1, evidenceImages: 1 });
    assertAbsent(listedResult.stdout, [root, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN', 'media.example.invalid']);

    const shownResult = runCli(['show', newId, '--data-dir', dataDir]);
    const shown = success(shownResult);
    assert.equal(shown.schemaVersion, 1);
    assert.equal(shown.transcript.segments[0].text, '拉普拉斯变换的积分定义。');
    assert.equal(shown.transcript.segments[0].startMs, 1000);
    assert.equal(shown.summary.sections[0].title, '定义');
    assert.equal(shown.summary.questionItems[0].answer, '按课堂给出的积分式作答。');
    assert.equal(shown.notes[0].body, '个人笔记：核对积分上下限。');
    assert.equal(shown.screenshots[0].positionMs, 12000);
    assert.equal(shown.screenshots[0].available, true);
    assert.deepEqual(shown.evidenceImages, [{ id: 'F001', positionMs: 2000 }]);
    assert.equal(shown.screenshots[0].filePath, undefined);
    assert.equal(shown.summary.meta.baseUrl, undefined);
    assert.equal(shown.summary.meta.originalMediaUrl, undefined);
    assertAbsent(shownResult.stdout, [root, evidencePath, screenshotPath, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN', 'media.example.invalid']);
    assert.equal(fs.readFileSync(path.join(dataDir, 'summaries.json'), 'utf8'), cacheText);

    repository = await createContentRepository({ dataDir });
    assert.equal((await repository.listNotes(newId)).length, 1);
    assert.equal((await repository.listScreenshots(newId)).length, 1);
    assert.equal((await repository.getCourse(newId)).Title, '拉普拉斯变换');
    await repository.close();
    repository = null;

    const markdownPath = path.join(outputDir, 'lesson.md');
    const markdownResult = runCli(['export', newId, '--format', 'markdown', '--output', markdownPath, '--data-dir', dataDir]);
    const markdownExport = success(markdownResult);
    assert.equal(markdownExport.format, 'markdown');
    assert.deepEqual(markdownExport.attachments, { evidenceImages: 1, screenshots: 1 });
    const markdown = fs.readFileSync(markdownPath, 'utf8');
    assert.match(markdown, /## 语音转写/);
    assert.match(markdown, /## 个人笔记/);
    assert.match(markdown, /!\[F001\]\(<lesson\.assets\/evidence\/F001\.png>\)/);
    assert.match(markdown, /!\[课堂截图/);
    assert.deepEqual(fs.readFileSync(path.join(outputDir, 'lesson.assets', 'evidence', 'F001.png')), pixel);
    assert.deepEqual(fs.readFileSync(path.join(outputDir, 'lesson.assets', 'notes', `${screenshot.id}.png`)), pixel);
    assertAbsent(markdownResult.stdout, [evidencePath, screenshotPath, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN']);
    assertAbsent(markdown, [root, evidencePath, screenshotPath, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN']);

    const obsidianPath = path.join(outputDir, 'obsidian.md');
    success(runCli(['export', newId, '--format=obsidian', `--output=${obsidianPath}`, `--data-dir=${dataDir}`]));
    assert.match(fs.readFileSync(obsidianPath, 'utf8'), /^---\ntitle:/);
    assert.ok(fs.existsSync(path.join(outputDir, 'obsidian.assets', 'evidence', 'F001.png')));

    const zipPath = path.join(outputDir, 'lesson.zip');
    success(runCli(['export', newId, '--format', 'zip', '--output', zipPath, '--data-dir', dataDir]));
    const zip = await JSZip.loadAsync(fs.readFileSync(zipPath));
    assert.ok(zip.file('assets/evidence/F001.png'));
    assert.ok(zip.file(`assets/notes/${screenshot.id}.png`));
    assert.ok(zip.file('transcript.vtt'));
    assert.match(await zip.file('personal-notes.json').async('string'), /个人笔记/);
    const zippedDocument = await zip.file('study-document.json').async('string');
    assertAbsent(zippedDocument, [root, evidencePath, screenshotPath, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN']);

    const jsonPath = path.join(outputDir, 'lesson.json');
    success(runCli(['export', newId, '--format', 'json', '--output', jsonPath, '--data-dir', dataDir]));
    const exportedJsonText = fs.readFileSync(jsonPath, 'utf8');
    const exportedJson = JSON.parse(exportedJsonText);
    assert.equal(exportedJson.schemaVersion, 1);
    assert.equal(exportedJson.newId, newId);
    assert.equal(exportedJson.transcript.segments[0].text, '拉普拉斯变换的积分定义。');
    assert.equal(exportedJson.screenshots[0].available, true);
    assert.equal(exportedJson.screenshots[0].filePath, undefined);
    assertAbsent(exportedJsonText, [root, evidencePath, screenshotPath, 'TOP_SECRET_COOKIE', 'TOP_SECRET_API_KEY', 'RAW_MEDIA_TOKEN']);
  } finally {
    if (repository) await repository.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('study CLI validates arguments and does not initialize a repository for an empty directory', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-empty-'));
  try {
    const missingOption = runCli(['list']);
    assert.equal(missingOption.status, 2);
    assert.equal(missingOption.stdout, '');
    assert.equal(JSON.parse(missingOption.stderr).error.code, 'INVALID_ARGUMENTS');

    const listed = success(runCli(['list', '--data-dir', root]));
    assert.deepEqual(listed, { schemaVersion: 1, count: 0, items: [] });
    assert.equal(fs.existsSync(path.join(root, 'content.db')), false);
    assert.deepEqual(fs.readdirSync(root), []);

    const missingStudy = runCli(['show', 'missing', '--data-dir', root]);
    assert.equal(missingStudy.status, 1);
    assert.equal(missingStudy.stdout, '');
    assert.equal(JSON.parse(missingStudy.stderr).error.code, 'STUDY_NOT_FOUND');

    const environmentList = runCli(['list'], { BUCT_APP_DATA_DIR: root });
    assert.deepEqual(success(environmentList), { schemaVersion: 1, count: 0, items: [] });

    // Subcommand --help and help work
    const subHelp = runCli(['list', '--help']);
    assert.equal(subHelp.status, 0);
    assert.match(subHelp.stdout, /用法/);

    // Explicit --data-dir is redacted in error messages
    const missingDir = path.join(root, 'secret-private-dir');
    const missingErr = runCli(['list', '--data-dir', missingDir]);
    assert.equal(missingErr.status, 1);
    assert.equal(missingErr.stderr.includes('secret-private-dir'), false);

    // Plural secret keys (cookies, tokens, apiKeys) are stripped by safeValue
    const { safeValue } = require('../src/study-cli');
    const cleaned = safeValue({
      title: 'Keep',
      cookies: ['c1'],
      tokens: ['t1'],
      apiKeys: ['k1'],
      nested: { session: 's', tickets: ['tk'], overview: 'ok' },
    });
    assert.deepEqual(cleaned, { title: 'Keep', nested: { overview: 'ok' } });
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('study CLI lists, shows, and exports Class Meeting knowledge_docs and ai_states without leaking vaultPath', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-study-kdoc-'));
  const dataDir = path.join(root, 'data');
  const vaultDir = path.join(dataDir, 'vault', '物权法', 'meeting-2026-09-14-0800-test');
  const assetPath = path.join(vaultDir, 'assets', 'L1-P01.png');
  fs.mkdirSync(path.dirname(assetPath), { recursive: true });
  fs.writeFileSync(assetPath, pixel);
  const lec1 = '0937ce607dac4ed7a162d0666727428e';
  const docId = 'ef250065a632ba2a9464349522ca33ef8ee0da25f5154cc5ddb748b4922b0660';
  const mdPath = path.join(vaultDir, 'index.md');
  const mdText = `---\ntitle: "物权法 · 第 3 周"\nlectureIds: ["${lec1}"]\n---\n\n# 物权法\n\n物权客体特定原则。\n\n![L1:P01](assets/L1-P01.png)\n`;
  fs.writeFileSync(mdPath, mdText, 'utf8');

  const repository = await createContentRepository({ dataDir });
  try {
    await repository.putAiState({
      key: `summary:${lec1}`,
      kind: 'summary',
      subjectId: lec1,
      data: {
        meta: { title: '物权法 08:00-08:45', courseName: '物权法', duration: 2688 },
        transcript: {
          used: true,
          complete: true,
          engine: 'sensevoice-small',
          text: '[T001 0:27] 物权的客体是特定物',
          segments: [{ id: 'T001', startMs: 27000, endMs: 31000, start: 27, end: 31, text: '物权的客体是特定物' }],
        },
      },
    });
    await repository.putKnowledgeDoc({
      id: docId,
      scopeType: 'meeting',
      scopeKey: '2026-09-14-0800-test',
      courseKey: '物权法::陈传法',
      courseName: '物权法',
      title: '物权法 · 第 3 周',
      dateRange: { start: '2026-09-14', end: '2026-09-14' },
      lectureIds: [lec1],
      engine: 'pi-agent',
      vaultPath: mdPath,
      markdown: mdText,
      doc: {
        overview: '物权客体特定原则概述。',
        sections: [{ title: '一、客体特定', body: '正文引用 L1:P01 与 L1:T001。', evidence: ['L1:P01', 'L1:T001'] }],
        conceptGraph: [{ from: '物权客体', to: '特定原则', relation: '界定', evidence: ['L1:T001'] }],
        derivations: [{ title: '原则推导', steps: '步骤一', evidence: ['L1:P01'] }],
        quiz: [{ question: '物权的客体是什么？', answer: '特定物。', evidence: ['L1:T001'] }],
        glossary: [{ term: '特定物', definition: '具有独立特征之物。', evidence: ['L1:T001'] }],
        evidence: [
          { id: 'L1:P01', source: 'ppt', startMs: 20000, asset: 'assets/L1-P01.png', caption: '课件正文' },
          { id: 'L1:T001', source: 'transcript', startMs: 27000, text: '物权的客体是特定物' },
        ],
      },
    });
  } finally {
    await repository.close();
  }

  try {
    const listed = success(runCli(['list', '--data-dir', dataDir]));
    assert.equal(listed.count, 1);
    assert.equal(listed.items[0].newId, docId);
    assert.equal(listed.items[0].source, 'knowledge_doc');
    assert.deepEqual(listed.items[0].lectureIds, [lec1]);

    // Lookup by lectureId resolves matching Class Meeting knowledgeDoc + lecture transcript
    const byLectureRes = runCli(['show', lec1, '--data-dir', dataDir]);
    const byLecture = success(byLectureRes);
    assert.equal(byLecture.source, 'knowledge_doc');
    assert.equal(byLecture.documentId, docId);
    assert.equal(byLecture.summary.overview, '物权客体特定原则概述。');
    assert.equal(byLecture.transcript.segments[0].text, '物权的客体是特定物');
    assert.equal(byLecture.evidenceImages.length, 1);
    assert.equal(byLecture.evidenceImages[0].asset, 'assets/L1-P01.png');
    assertAbsent(byLectureRes.stdout, [root, mdPath, assetPath]);

    // Lookup by documentId also works
    const byDoc = success(runCli(['show', docId, '--data-dir', dataDir]));
    assert.equal(byDoc.documentId, docId);

    // Export markdown, obsidian, json & zip from knowledgeDoc with copied assets and zero path leaks
    const outMd = path.join(root, 'out', 'meeting.md');
    const expMd = success(runCli(['export', lec1, '--format', 'markdown', '--output', outMd, '--data-dir', dataDir]));
    assert.equal(expMd.format, 'markdown');
    assert.equal(expMd.attachments.evidenceImages, 1);
    const mdContent = fs.readFileSync(outMd, 'utf8');
    assert.match(mdContent, /物权客体特定原则/);
    assert.match(mdContent, /!\[L1:P01\]\(meeting\.assets\/L1-P01\.png\)/);
    assert.deepEqual(fs.readFileSync(path.join(root, 'out', 'meeting.assets', 'L1-P01.png')), pixel);
    assertAbsent(mdContent, [root, mdPath, assetPath]);

    const outObs = path.join(root, 'out', 'meeting-obs.md');
    const expObs = success(runCli(['export', docId, '--format', 'obsidian', '--output', outObs, '--data-dir', dataDir]));
    assert.equal(expObs.format, 'obsidian');
    assert.equal(expObs.attachments.evidenceImages, 1);
    const obsContent = fs.readFileSync(outObs, 'utf8');
    assert.match(obsContent, /^---\ntitle:/);
    assert.match(obsContent, /tags:\n  - BUCT智慧课堂\n  - AI复习笔记/);
    assert.match(obsContent, /> \[!summary\] 课程概览/);
    assert.match(obsContent, /> \[!question\]- 物权的客体是什么？/);
    assert.match(obsContent, /!\[L1:P01\]\(meeting-obs\.assets\/L1-P01\.png\)/);
    assert.deepEqual(fs.readFileSync(path.join(root, 'out', 'meeting-obs.assets', 'L1-P01.png')), pixel);
    assertAbsent(obsContent, [root, mdPath, assetPath]);

    const outJson = path.join(root, 'out', 'meeting.json');
    success(runCli(['export', docId, '--format', 'json', '--output', outJson, '--data-dir', dataDir]));
    const jsonText = fs.readFileSync(outJson, 'utf8');
    assertAbsent(jsonText, [root, mdPath, assetPath]);

    const outZip = path.join(root, 'out', 'meeting.zip');
    success(runCli(['export', docId, '--format', 'zip', '--output', outZip, '--data-dir', dataDir]));
    const zip = await JSZip.loadAsync(fs.readFileSync(outZip));
    assert.ok(zip.file('index.md'));
    assert.ok(zip.file('obsidian.md'));
    assert.ok(zip.file('mindmap.md'));
    assert.ok(zip.file('study-document.json'));
    assert.ok(zip.file('assets/L1-P01.png'));
    assert.ok(zip.file('transcript.vtt'));
    assert.ok(zip.file('transcript.srt'));
    assert.match(await zip.file('obsidian.md').async('string'), /> \[!summary\] 课程概览/);
    assert.match(await zip.file('mindmap.md').async('string'), /核心章节/);
    assert.match(await zip.file('transcript.vtt').async('string'), /物权的客体是特定物/);
    assertAbsent(await zip.file('study-document.json').async('string'), [root, mdPath, assetPath]);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
