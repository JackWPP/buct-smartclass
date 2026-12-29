'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { createContentRepository } = require('../src/content-repository');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

test('legacy JSON migration is lossless, backs up originals, and is idempotent', async () => {
  const root = tempDir('buct-content-migrate-');
  try {
    fs.writeFileSync(path.join(root, 'favorites.json'), JSON.stringify([{ NewID: 'lecture-1', FavoritedAt: '2026-01-01T00:00:00.000Z' }, 'lecture-2']));
    fs.writeFileSync(path.join(root, 'media-library.json'), JSON.stringify({
      version: 1,
      catalog: [{ NewID: 'lecture-1', Title: '第一讲', Secret: 'drop me' }],
      courses: { 'lecture-2': { NewID: 'lecture-2', Title: '第二讲' } },
      tags: { 'lecture-1': ['重点', '#复习'] },
      playback: { 'lecture-1': { position: 12.5, duration: 100, playbackRate: 1.5, completed: false } },
    }));
    fs.writeFileSync(path.join(root, 'downloads.json'), JSON.stringify([{ id: 'task-1', state: 'paused' }]));
    fs.writeFileSync(path.join(root, 'cache-tasks.json'), JSON.stringify([{ id: 'cache-1', state: 'completed' }]));
    const repo = await createContentRepository({ dataDir: root });
    assert.equal((await repo.getCatalog())[0].Title, '第一讲');
    assert.equal((await repo.getCatalog())[0].Secret, undefined);
    assert.equal((await repo.getCourse('lecture-2')).Title, '第二讲');
    assert.deepEqual(await repo.listTags('lecture', 'lecture-1'), ['复习', '重点']);
    const favorites = await repo.listFavorites('course');
    assert.deepEqual(new Set(favorites.map((item) => item.scopeId)), new Set(['lecture-1', 'lecture-2']));
    const playback = await repo.getPlayback({ lectureId: 'lecture-1' });
    assert.equal(playback.positionMs, 12500);
    assert.equal(playback.durationMs, 100000);
    assert.equal(playback.playbackRate, 1.5);
    const backups = fs.readdirSync(path.join(root, 'migration-backup'));
    assert.equal(backups.length, 1);
    assert.ok(fs.existsSync(path.join(root, 'migration-backup', backups[0], 'media-library.json')));
    await repo.close();

    fs.writeFileSync(path.join(root, 'media-library.json'), JSON.stringify({ catalog: [{ NewID: 'should-not-import' }] }));
    const reopened = await createContentRepository({ dataDir: root });
    assert.equal((await reopened.getCatalog())[0].NewID, 'lecture-1');
    await reopened.close();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('tags, favorites, playback, notes, and screenshots enforce scope and persistence rules', async () => {
  const root = tempDir('buct-content-crud-');
  const repo = await createContentRepository({ dataDir: root });
  try {
    for (let index = 0; index < 20; index += 1) {
      await repo.addTag({ scopeType: 'lecture', scopeId: 'l1', tag: `标签${index}` });
    }
    await assert.rejects(repo.addTag({ scopeType: 'lecture', scopeId: 'l1', tag: 'overflow' }), /最多/);
    assert.equal((await repo.addTag({ scopeType: 'lecture', scopeId: 'l1', tag: '#标签0' })).length, 20);
    await repo.addTag({ scopeType: 'course', scopeId: 'c1', tag: '课程重点' });
    assert.deepEqual(await repo.listTags('course', 'c1'), ['课程重点']);
    await repo.removeTag({ scopeType: 'lecture', scopeId: 'l1', tag: '标签0' });
    assert.equal((await repo.listTags('lecture', 'l1')).includes('标签0'), false);

    assert.equal((await repo.toggleFavorite({ scopeType: 'lecture', scopeId: 'l1' })).favorite, true);
    assert.equal((await repo.toggleFavorite({ scopeType: 'lecture', scopeId: 'l1' })).favorite, false);

    const updated = await repo.updatePlayback({
      lectureId: 'l1',
      assetKey: 'asset-a',
      positionMs: 5500,
      durationMs: 10000,
      playbackRate: 9,
      completed: false,
    });
    assert.equal(updated.playbackRate, 4);
    assert.equal((await repo.getPlayback({ lectureId: 'l1', assetKey: 'other' })).positionMs, 0);
    await repo.updatePlayback({ lectureId: 'l1', positionMs: 99999, durationMs: 10000 });
    assert.equal((await repo.getPlayback({ lectureId: 'l1' })).positionMs, 10000);

    const note = await repo.createNote({ lectureId: 'l1', positionMs: 1200, body: '第一版' });
    await repo.updateNote(note.id, { body: '修改后的草稿', draft: false });
    const shotOne = await repo.addScreenshot({
      lectureId: 'l1',
      assetKey: 'asset-a',
      positionMs: 1300,
      filePath: path.join(root, 'shot-1.png'),
      noteId: note.id,
    });
    await repo.addScreenshot({ lectureId: 'l1', positionMs: 1500, filePath: path.join(root, 'shot-2.png') });
    assert.equal((await repo.listScreenshots('l1')).length, 2);
    assert.equal((await repo.listScreenshots('l1')).find((shot) => shot.id === shotOne.id).noteId, note.id);
    await repo.deleteNote(note.id);
    assert.equal((await repo.listNotes('l1')).length, 0);
    assert.equal((await repo.listNotes('l1', { includeDeleted: true })).length, 1);
    assert.equal((await repo.listScreenshots('l1')).find((shot) => shot.id === shotOne.id).noteId, null);
    await repo.deleteScreenshot(shotOne.id);
    assert.equal((await repo.listScreenshots('l1')).length, 1);
    await repo.close();

    const reopened = await createContentRepository({ dataDir: root });
    assert.equal((await reopened.listScreenshots('l1')).length, 1);
    assert.equal((await reopened.getPlayback({ lectureId: 'l1', assetKey: 'asset-a' })).positionMs, 5500);
    await reopened.close();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('media assets keep chunk manifests, content digests, and device export metadata', async () => {
  const root = tempDir('buct-content-assets-');
  const repo = await createContentRepository({ dataDir: root });
  try {
    const asset = await repo.upsertMediaAsset({
      assetKey: 'asset_abcdefgh',
      lectureId: 'l1',
      mode: 'VGA',
      title: '课件',
      parts: [{ index: 0, size: 100 }],
      totalBytes: 100,
      state: 'ready',
    });
    assert.equal(asset.mode, 'VGA');
    await repo.markChunkComplete({
      assetKey: asset.assetKey,
      partIndex: 0,
      chunkIndex: 0,
      bytes: 100,
      sha256: digest('payload'),
    });
    assert.equal((await repo.listCompletedChunks(asset.assetKey))[0].bytes, 100);
    assert.equal((await repo.listResumableMediaAssets()).length, 1);
    const updated = await repo.setMediaAssetState(asset.assetKey, 'complete', {
      contentDigest: 'abc',
      exportedPath: path.join(root, 'out.mp4'),
    });
    assert.equal(updated.state, 'complete');
    assert.equal(updated.contentDigest, 'abc');
    assert.equal((await repo.listResumableMediaAssets()).length, 0);
    assert.equal(await repo.removeMediaAsset(asset.assetKey), true);
    assert.deepEqual(await repo.listCompletedChunks(asset.assetKey), []);
    assert.equal(await repo.getMediaAsset(asset.assetKey), null);
    await assert.rejects(repo.markChunkComplete({
      assetKey: 'missing-key',
      partIndex: 0,
      chunkIndex: 0,
      bytes: 1,
      sha256: digest('x'),
    }), /不存在/);
    await repo.close();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('AI jobs and stage states survive worker restarts and concurrent calls return in order', async () => {
  const root = tempDir('buct-content-ai-');
  const repo = await createContentRepository({ dataDir: root });
  try {
    const jobs = await Promise.all(Array.from({ length: 12 }, (_, index) => repo.createAiJob({
      kind: 'summary',
      subjectId: 'l1',
      stage: 'queued',
      payload: { index },
    })));
    assert.equal(new Set(jobs.map((job) => job.id)).size, 12);
    const target = jobs[0];
    await repo.updateAiJob(target.id, { stage: 'transcribe', state: 'running', progress: 0.4, payload: { index: 0, chunk: 2 } });
    await repo.putAiState({
      key: 'summary:l1:transcribe',
      kind: 'transcribe',
      subjectId: 'l1',
      fingerprint: 'fp-1',
      data: { chunks: [{ start: 0, text: '第一段' }] },
    });
    await repo.close();

    const reopened = await createContentRepository({ dataDir: root });
    const stored = await reopened.getAiJob(target.id);
    assert.equal(stored.stage, 'transcribe');
    assert.equal(stored.payload.chunk, 2);
    assert.equal(stored.progress, 0.4);
    const state = await reopened.getAiState('summary:l1:transcribe');
    assert.equal(state.data.chunks[0].text, '第一段');
    assert.equal((await reopened.listAiJobs({ subjectId: 'l1' })).length, 12);
    await reopened.close();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
