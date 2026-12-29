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
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
