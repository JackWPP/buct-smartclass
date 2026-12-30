'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createContentRepository } = require('../src/content-repository');
const { PipelineService } = require('../src/pipeline-service');

function tempDir(prefix) {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

async function waitFor(predicate, { timeoutMs = 4000, intervalMs = 20 } = {}) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await predicate()) return;
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
  throw new Error('Timed out waiting for condition.');
}

test('PipelineService chains steps, persists jobs in SQLite, and toggles onActiveChanged', async () => {
  const dir = tempDir('buct-pipe-');
  const repo = await createContentRepository({ dataDir: dir });
  const activeEvents = [];
  const callLog = [];
  const pipeline = new PipelineService({
    contentRepository: repo,
    onActiveChanged: (active) => activeEvents.push(active),
    runners: {
      cache: async ({ item }) => {
        callLog.push(`cache:${item.lectureId}`);
        return { assetKey: `asset-${item.lectureId}` };
      },
      transcribe: async ({ item, stepResults }) => {
        callLog.push(`transcribe:${item.lectureId}:${stepResults.cache.assetKey}`);
        return { transcriptId: `tr-${item.lectureId}` };
      },
      summarize: async ({ item, stepResults }) => {
        callLog.push(`summarize:${item.lectureId}:${stepResults.transcribe.transcriptId}`);
        return { summaryId: `sum-${item.lectureId}` };
      },
    },
    concurrency: { network: 1, local: 1, llm: 2 },
  });

  try {
    await pipeline.start();
    const job = await pipeline.enqueueJob({
      name: '10-15 复习流水线',
      scope: 'session',
      scopeMeta: { date: '2026-10-15' },
      lectures: [
        { NewID: 'L1', CourseName: '高数', Teachers: '王老师', Title: '第1节', StartTime: '2026-10-15 08:00:00' },
        { NewID: 'L2', CourseName: '高数', Teachers: '王老师', Title: '第2节', StartTime: '2026-10-15 09:00:00' },
      ],
      steps: ['cache', 'transcribe', 'summarize'],
    });

    await waitFor(async () => {
      const current = await pipeline.getJob(job.id);
      return current && current.status === 'completed';
    });

    const finished = await pipeline.getJob(job.id);
    assert.equal(finished.summary.completed, 2);
    assert.equal(finished.summary.failed, 0);
    assert.ok(callLog.includes('cache:L1'));
    assert.ok(callLog.includes('transcribe:L1:asset-L1'));
    assert.ok(callLog.includes('summarize:L1:tr-L1'));
    assert.equal(activeEvents[0], true);
    assert.equal(activeEvents[activeEvents.length - 1], false);
    assert.equal(pipeline.isActive(), false);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService blocks only network pool on AUTH_REQUIRED while local/llm continue', async () => {
  const dir = tempDir('buct-pipe-auth-');
  const repo = await createContentRepository({ dataDir: dir });
  let authFixed = false;
  let localRanWhileBlocked = false;
  const pipeline = new PipelineService({
    contentRepository: repo,
    runners: {
      cache: async ({ item }) => {
        if (!authFixed) {
          const error = new Error('WebVPN 会话过期');
          error.code = 'WEBVPN_AUTH_REQUIRED';
          throw error;
        }
        return { assetKey: `ok-${item.lectureId}` };
      },
      transcribe: async ({ item }) => {
        if (!authFixed) localRanWhileBlocked = true;
        return { text: `transcript-${item.lectureId}` };
      },
    },
  });

  try {
    await pipeline.start();
    const networkJob = await pipeline.enqueueJob({
      name: '网络抓取',
      scope: 'lecture',
      lectures: [{ NewID: 'net-1', Title: '待缓存' }],
      steps: ['cache'],
    });

    await waitFor(async () => {
      const j = await pipeline.getJob(networkJob.id);
      return j && j.status === 'blocked_auth';
    });
    assert.equal(pipeline.networkAuthBlocked, true);

    // Enqueue a local-only job while network is blocked; it MUST complete!
    const localJob = await pipeline.enqueueJob({
      name: '本地转写',
      scope: 'lecture',
      lectures: [{ NewID: 'loc-1', Title: '已缓存' }],
      steps: ['transcribe'],
    });

    await waitFor(async () => {
      const j = await pipeline.getJob(localJob.id);
      return j && j.status === 'completed';
    });
    assert.equal(localRanWhileBlocked, true);

    // Restoring auth unblocks and completes the network job
    authFixed = true;
    const restored = await pipeline.notifyAuthRestored();
    assert.equal(restored.requeued, 1);

    await waitFor(async () => {
      const j = await pipeline.getJob(networkJob.id);
      return j && j.status === 'completed';
    });
    assert.equal(pipeline.networkAuthBlocked, false);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService retries transient errors with backoff and supports retryFailed', async () => {
  const dir = tempDir('buct-pipe-retry-');
  const repo = await createContentRepository({ dataDir: dir });
  let attempts = 0;
  let shouldFailAlways = true;
  const pipeline = new PipelineService({
    contentRepository: repo,
    retryBaseMs: 25,
    retryMaxMs: 80,
    maxAttempts: 2,
    runners: {
      cache: async () => {
        attempts += 1;
        if (shouldFailAlways || attempts === 1) {
          throw new Error('temporary network blip');
        }
        return { ok: true };
      },
    },
  });

  try {
    await pipeline.start();
    const job = await pipeline.enqueueJob({
      name: '重试测试',
      scope: 'lecture',
      lectures: [{ NewID: 'r1', Title: '重试课时' }],
      steps: ['cache'],
    });

    await waitFor(async () => {
      const j = await pipeline.getJob(job.id);
      return j && j.status === 'failed';
    });
    assert.equal(attempts, 2);

    shouldFailAlways = false;
    await pipeline.retryFailed(job.id);
    await waitFor(async () => {
      const j = await pipeline.getJob(job.id);
      return j && j.status === 'completed';
    });
    assert.equal(attempts, 3);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService recovers stale running pipeline and ai jobs on start and checks disk preflight', async () => {
  const dir = tempDir('buct-pipe-recover-');
  const repo = await createContentRepository({ dataDir: dir });
  try {
    const staleJob = await repo.createPipelineJob({
      name: '崩溃遗留任务',
      scope: 'lecture',
      steps: ['cache'],
      status: 'running',
    });
    const staleItem = await repo.upsertPipelineJobItem({
      jobId: staleJob.id,
      lectureId: 's1',
      status: 'running',
      currentStep: 'cache',
      stepStates: { cache: { status: 'running', progress: 0.4, attempts: 0 } },
    });
    const staleAi = await repo.createAiJob({ kind: 'summary', subjectId: 's1', state: 'running' });

    let ranAfterRecovery = false;
    const pipeline = new PipelineService({
      contentRepository: repo,
      onDiskPreflight: async () => ({ ok: false, message: '空间不足' }),
      runners: {
        cache: async () => {
          ranAfterRecovery = true;
          return { ok: true };
        },
      },
    });
    await pipeline.start();
    await waitFor(async () => {
      const j = await pipeline.getJob(staleJob.id);
      return j && j.status === 'completed';
    });
    assert.equal(ranAfterRecovery, true);
    const aiAfter = await repo.getAiJob(staleAi.id);
    assert.equal(aiAfter.state, 'interrupted');

    // Disk preflight blocks enqueueJob cleanly
    await assert.rejects(
      () => pipeline.enqueueJob({ name: 'too big', lectures: [{ NewID: 'x' }], steps: ['cache'] }),
      /空间不足/,
    );
    assert.ok(staleItem.id);
    await pipeline.stop();
  } finally {
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('content repository persists retention column on media_assets', async () => {
  const dir = tempDir('buct-repo-ret-');
  const repo = await createContentRepository({ dataDir: dir });
  try {
    await repo.upsertMediaAsset({
      assetKey: 'assetkey_12345678',
      lectureId: 'lec-1',
      mode: 'auto',
      parts: [],
      totalBytes: 100,
    });
    const initial = await repo.getMediaAsset('assetkey_12345678');
    assert.equal(initial.retention, 'ephemeral');
    assert.equal(initial.pinned, false);

    const pinned = await repo.updateMediaAssetRetention('assetkey_12345678', 'pinned');
    assert.equal(pinned.retention, 'pinned');
    assert.equal(pinned.pinned, true);

    const exported = await repo.updateMediaAssetRetention('assetkey_12345678', 'exported', {
      exportedPath: 'C:/tmp/out.mp4',
    });
    assert.equal(exported.retention, 'exported');
    assert.equal(exported.pinned, false);
    assert.equal(exported.exportedPath, 'C:/tmp/out.mp4');
  } finally {
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
