'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { performance } = require('node:perf_hooks');
const { DatabaseSync } = require('node:sqlite');

const { createContentRepository } = require('../src/content-repository');
const { sessionDate, groupCourses } = require('../src/aggregation');
const { MediaLibrary } = require('../src/media-library');
const { UnifiedMediaCacheService } = require('../src/media-cache-service');
const { TimelineFrameService } = require('../src/timeline-frame-service');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

function digest(value) {
  return crypto.createHash('sha256').update(value).digest('hex');
}

function referenceSessionDate(rawValue) {
  const raw = String(rawValue ?? '').replace(/\s+/g, ' ').trim();
  if (!raw) return 'undated';
  const pad2 = (v) => String(v).padStart(2, '0');
  const fmt = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw);
  if (dateOnly) {
    const y = Number(dateOnly[1]);
    const m = Number(dateOnly[2]);
    const d = Number(dateOnly[3]);
    const local = new Date(y, m - 1, d);
    return local.getFullYear() === y && local.getMonth() === m - 1 && local.getDate() === d
      ? `${dateOnly[1]}-${dateOnly[2]}-${dateOnly[3]}`
      : 'undated';
  }
  const normalized = /^\d{4}-\d{2}-\d{2} \d{2}:\d{2}/.test(raw) ? raw.replace(' ', 'T') : raw;
  const localNaive = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d+))?)?$/.exec(normalized);
  if (localNaive) {
    const y = Number(localNaive[1]);
    const m = Number(localNaive[2]);
    const d = Number(localNaive[3]);
    const h = Number(localNaive[4]);
    const min = Number(localNaive[5]);
    const s = Number(localNaive[6] || 0);
    const local = new Date(y, m - 1, d, h, min, s);
    return (
      local.getFullYear() === y
      && local.getMonth() === m - 1
      && local.getDate() === d
      && local.getHours() === h
      && local.getMinutes() === min
      && local.getSeconds() === s
    ) ? fmt(local) : 'undated';
  }
  const parsed = new Date(normalized);
  return Number.isFinite(parsed.getTime()) ? fmt(parsed) : 'undated';
}

test('content repository configures performance PRAGMAs, covering indexes, and accurate queries', async () => {
  const root = tempDir('buct-perf-repo-');
  const repo = await createContentRepository({ dataDir: root });
  try {
    // Seed catalog for batched getCourseMap
    const seedCourses = Array.from({ length: 620 }, (_, i) => ({
      NewID: `c-${i}`,
      Title: `课程 ${i}`,
      CourseName: `课程名 ${i % 10}`,
    }));
    await repo.replaceCatalog(seedCourses);
    const courseMap = await repo.getCourseMap(['c-0', 'c-501', 'c-619', 'c-501', 'missing']);
    assert.deepEqual(Object.keys(courseMap).sort(), ['c-0', 'c-501', 'c-619']);
    assert.equal(courseMap['c-501'].Title, '课程 501');

    // Notes & listNotebook
    const draft = await repo.createNote({ lectureId: 'l1', positionMs: 100, body: '草稿', draft: true });
    assert.equal(draft.draft, true);
    const n1 = await repo.createNote({ lectureId: 'l1', positionMs: 200, body: '笔记1', draft: false });
    const n2 = await repo.createNote({ lectureId: 'l2', positionMs: 300, body: '笔记2', draft: false });
    await repo.updateNote(n1.id, { body: '笔记1-更新' });
    await repo.deleteNote(n2.id);
    const notebook = await repo.listNotebook();
    assert.equal(notebook.length, 1);
    assert.equal(notebook[0].id, n1.id);
    assert.equal(notebook[0].body, '笔记1-更新');

    // Screenshots
    const shot = await repo.addScreenshot({ lectureId: 'l1', positionMs: 500, filePath: path.join(root, 's.png'), width: 1280, height: 720 });
    assert.equal(shot.width, 1280);
    assert.equal((await repo.getScreenshot(shot.id)).id, shot.id);

    // Media assets & listResumableMediaAssets
    await repo.upsertMediaAsset({ assetKey: 'asset_ready_1', lectureId: 'l1', state: 'ready', parts: [{ index: 0, size: 100 }], totalBytes: 100 });
    await repo.upsertMediaAsset({ assetKey: 'asset_done_1', lectureId: 'l2', state: 'complete', parts: [{ index: 0, size: 200 }], totalBytes: 200 });
    await repo.markChunkComplete({ assetKey: 'asset_ready_1', partIndex: 0, chunkIndex: 0, bytes: 50, sha256: digest('a') });
    assert.equal((await repo.listMediaAssets()).length, 2);
    assert.deepEqual((await repo.listResumableMediaAssets()).map((a) => a.assetKey), ['asset_ready_1']);
    await repo.close();

    // Verify persistent indexes and WAL mode directly on SQLite file
    const db = new DatabaseSync(path.join(root, 'content.db'), { readOnly: true });
    try {
      const journalMode = db.prepare('PRAGMA journal_mode').get().journal_mode;
      assert.equal(String(journalMode).toLowerCase(), 'wal');
      const indexes = new Set(
        db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map((row) => row.name),
      );
      for (const expectedIndex of [
        'notes_notebook',
        'media_assets_by_lecture_state',
        'media_assets_by_updated',
        'playback_by_updated',
        'favorites_by_scope',
      ]) {
        assert.ok(indexes.has(expectedIndex), `missing index ${expectedIndex}`);
      }
    } finally {
      db.close();
    }

    // Verify worker PRAGMA tuning source constants
    const workerSrc = fs.readFileSync(path.join(__dirname, '../src/content-repository-worker.js'), 'utf8');
    assert.match(workerSrc, /PRAGMA\s+journal_mode\s*=\s*WAL/i);
    assert.match(workerSrc, /PRAGMA\s+synchronous\s*=\s*NORMAL/i);
    assert.match(workerSrc, /PRAGMA\s+temp_store\s*=\s*MEMORY/i);
    assert.match(workerSrc, /PRAGMA\s+cache_size\s*=\s*-16000/i);
    assert.match(workerSrc, /PRAGMA\s+busy_timeout\s*=\s*5000/i);
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('sessionDate fast-path matches Date reference across formats and groupCourses scales on 1000 lectures', () => {
  const samples = [
    '2026-10-15 08:00:00',
    '2026-10-15T14:30:00',
    '2026-10-15 08:00',
    '2026-10-15T14:30',
    '2026-10-15T14:30:45.123',
    '2026-10-15 14:30:45.987654',
    '2026-10-15',
    ' 2026-10-15 08:00:00 ',
    '2026-10-15  08:00:00',
    '2024-02-29 23:59:59',
    '2026-02-29 08:00:00',
    '2026-02-30',
    '2026-13-01 08:00:00',
    '2026-10-15 24:00:00',
    '2026-10-15 12:60:00',
    '2026-10-15 12:00:60',
    '2026-10-15T23:30:00Z',
    '2026-10-15T00:15:00+08:00',
    '2026-10-15T23:30:00-05:00',
    '2026/10/15 08:00:00',
    'not-a-date',
    '',
    '   ',
    null,
    undefined,
  ];
  for (const sample of samples) {
    assert.equal(
      sessionDate({ StartTime: sample }),
      referenceSessionDate(sample),
      `mismatch for sample: ${JSON.stringify(sample)}`,
    );
  }

  const courses = Array.from({ length: 1000 }, (_, i) => ({
    NewID: `lec-${i}`,
    CourseName: `课程 ${i % 20}`,
    Teachers: `教师${i % 10}`,
    Title: `课程 ${i % 20} 教师${i % 10} 2026-10-${String((i % 28) + 1).padStart(2, '0')} 08:00:00-09:40:00`,
    StartTime: `2026-10-${String((i % 28) + 1).padStart(2, '0')} ${String(8 + (i % 10)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00`,
    StopTime: `2026-10-${String((i % 28) + 1).padStart(2, '0')} ${String(9 + (i % 10)).padStart(2, '0')}:${String((i % 6) * 10).padStart(2, '0')}:00`,
    Duration: 2700,
    ClassRoomName: 'A-101',
  }));
  const media = courses.slice(0, 500).map((c) => ({
    newId: c.NewID,
    local: true,
    cached: false,
    localSize: 1024,
    cacheSize: 0,
    duration: 2700,
    position: 1350,
    completed: false,
  }));

  // Warmup
  groupCourses(courses, { media });
  const t0 = performance.now();
  const groups = groupCourses(courses, { media });
  const elapsedMs = performance.now() - t0;

  assert.equal(groups.length, 20);
  assert.ok(elapsedMs < 100, `groupCourses(1000) took ${elapsedMs.toFixed(2)}ms (expected < 100ms)`);
  for (const group of groups) {
    for (let i = 1; i < group.lectures.length; i += 1) {
      assert.ok(group.lectures[i - 1].StartTime >= group.lectures[i].StartTime);
    }
    for (const session of group.sessions) {
      for (let i = 1; i < session.lectures.length; i += 1) {
        assert.ok(session.lectures[i - 1].StartTime <= session.lectures[i].StartTime);
      }
    }
  }
});

test('mediaLibrary.listMedia handles large catalogs cleanly, getPlayableSource skips unrelated stats, and flush is a no-op when clean', async () => {
  const root = tempDir('buct-perf-lib-');
  try {
    const dataDir = path.join(root, 'data');
    const cacheDir = path.join(root, 'cache');
    const dlDir = path.join(root, 'dl');
    fs.mkdirSync(dlDir, { recursive: true });
    fs.mkdirSync(cacheDir, { recursive: true });

    const sampleCount = 200;
    const catalog = [];
    const downloadTasks = [];
    const cacheTasks = [];
    for (let i = 0; i < sampleCount; i += 1) {
      const id = `lec-${i}`;
      const dlPath = path.join(dlDir, `${id}.mp4`);
      const cPath = path.join(cacheDir, `${id}.mp4`);
      fs.writeFileSync(dlPath, Buffer.alloc(16, i % 250));
      fs.writeFileSync(cPath, Buffer.alloc(8, i % 250));
      catalog.push({
        NewID: id,
        CourseName: `课程 ${i % 10}`,
        Title: `第 ${i} 讲`,
        Teachers: '张老师',
        StartTime: `2026-10-${String((i % 28) + 1).padStart(2, '0')} 08:00:00`,
        Duration: 1800,
      });
      downloadTasks.push({ id: `d-${i}`, newId: id, state: 'completed', primary: dlPath, files: [dlPath], duration: 1800, mode: 'auto' });
      cacheTasks.push({ id: `c-${i}`, newId: id, state: 'completed', primary: cPath, files: [cPath], workDir: cacheDir, duration: 1800, mode: 'VGA' });
    }

    const lib = new MediaLibrary({ dataDir, cacheDir, getFavorites: () => [{ NewID: 'lec-5' }] });
    lib.setCatalog(catalog);
    await lib.flush(); // clean no-op

    const items = lib.listMedia(downloadTasks, cacheTasks);
    assert.equal(items.length, sampleCount);
    const lec5 = items.find((item) => item.newId === 'lec-5');
    assert.equal(lec5.local, true);
    assert.equal(lec5.cached, true);
    assert.equal(lec5.favorite, true);
    assert.equal(lec5.localSize, 16);
    assert.equal(lec5.cacheSize, 8);
    assert.equal('_sortKey' in lec5, false);

    // Count statSync calls for getPlayableSource
    const originalStatSync = fs.statSync;
    let statCalls = 0;
    fs.statSync = (...args) => {
      statCalls += 1;
      return originalStatSync(...args);
    };
    try {
      const target = lib.getPlayableSource('lec-42', downloadTasks, cacheTasks);
      assert.equal(target.newId, 'lec-42');
      assert.equal(statCalls, 2, `expected 2 statSync calls (dl+cache), got ${statCalls}`);
    } finally {
      fs.statSync = originalStatSync;
    }
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('media cache coalesces concurrent _asset lookups and summarizes bytes from SQLite without assetBytes scan', async () => {
  const root = tempDir('buct-perf-cache-');
  try {
    let getAssetCalls = 0;
    const assets = new Map([[
      'asset_perf_1',
      {
        assetKey: 'asset_perf_1',
        lectureId: 'lec-1',
        mode: 'auto',
        retention: 'ephemeral',
        state: 'ready',
        parts: [{ index: 0, size: 128 }],
      },
    ]]);
    const chunks = [
      { assetKey: 'asset_perf_1', partIndex: 0, chunkIndex: 0, bytes: 64, sha256: digest('a') },
      { assetKey: 'asset_perf_1', partIndex: 0, chunkIndex: 1, bytes: 64, sha256: digest('b') },
    ];
    const repository = {
      async getMediaAsset(key) {
        getAssetCalls += 1;
        await new Promise((resolve) => setTimeout(resolve, 10));
        return assets.get(key) ? structuredClone(assets.get(key)) : null;
      },
      async listMediaAssets() {
        return [...assets.values()].map((a) => structuredClone(a));
      },
      async listCompletedChunks(key) {
        return key === 'asset_perf_1' ? chunks.map((c) => structuredClone(c)) : [];
      },
    };
    const engine = new UnifiedMediaCacheService({
      cacheRoot: path.join(root, 'cache'),
      repository,
      createClient: () => ({ baseUrl: 'http://127.0.0.1:1', timeout: 1000 }),
    });
    await engine.init();

    const loaded = await Promise.all(Array.from({ length: 6 }, () => engine._asset('asset_perf_1')));
    assert.equal(loaded.length, 6);
    assert.equal(getAssetCalls, 1, `expected 1 coalesced getMediaAsset call, got ${getAssetCalls}`);

    let diskWalks = 0;
    engine.store.assetBytes = async () => {
      diskWalks += 1;
      return 999999;
    };
    const summary = await engine.getStorageSummary();
    assert.equal(diskWalks, 0);
    assert.equal(summary.totalBytes, 128);
    assert.equal(summary.chunkCount, 2);
    engine.dispose();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});

test('timeline preview memory cache hits perform zero disk existsSync/statSync calls', async () => {
  const root = tempDir('buct-perf-timeline-');
  try {
    const input = path.join(root, 'video.mp4');
    fs.writeFileSync(input, Buffer.alloc(16));
    const tinyJpeg = Buffer.from('ffd8ffe000104a46494600010100000100010000ffd9', 'hex');
    const service = new TimelineFrameService({
      dataDir: root,
      ffmpegPath: 'fake',
      spawnImpl: (_cmd, args) => {
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = () => {};
        setImmediate(() => {
          fs.writeFileSync(args[args.length - 1], tinyJpeg);
          child.emit('close', 0);
        });
        return child;
      },
    });
    const first = await service.getPreview({ lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 5000 });
    assert.equal(first.cached, 'none');

    const origExists = fs.existsSync;
    const origStat = fs.statSync;
    let syscalls = 0;
    fs.existsSync = (...args) => { syscalls += 1; return origExists(...args); };
    fs.statSync = (...args) => { syscalls += 1; return origStat(...args); };
    try {
      const hit = await service.getPreview({ lectureId: 'l1', trackId: 'main', input, durationMs: 20000, positionMs: 5100 });
      assert.equal(hit.cached, 'memory');
      assert.equal(syscalls, 0, `expected 0 sync disk checks on memory hit, got ${syscalls}`);
    } finally {
      fs.existsSync = origExists;
      fs.statSync = origStat;
    }
    service.dispose();
  } finally {
    await fsp.rm(root, { recursive: true, force: true });
  }
});
