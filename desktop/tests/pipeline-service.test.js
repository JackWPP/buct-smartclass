'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { createContentRepository } = require('../src/content-repository');
const { PipelineService, isRetryableError } = require('../src/pipeline-service');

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

test('SummaryService.transcribeOnly shares cache workDir with generate, and single-segment HTTP frames use input-seeking (-ss before -i)', async () => {
  const { SummaryService } = require('../src/summarize');
  const { createOnlineStudyInput } = require('../src/online-study-input');
  const dir = tempDir('buct-transcribe-only-');
  try {
    const manifest = {
      title: '单段在线课',
      duration: 120,
      parts: [{
        index: 0,
        duration: 120,
        size: 1000000,
        trackName: 'Video1',
        url: 'http://127.0.0.1:18080/stream/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/0',
        directUrl: 'http://127.0.0.1:18080/stream-direct/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/0',
        audioUrl: 'http://127.0.0.1:18080/stream-audio/aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa/0',
      }],
    };
    const asset = { assetKey: 'single-seg-key', mode: 'auto', state: 'ready' };
    const audioInput = createOnlineStudyInput({ manifest, asset, workRoot: dir, useAudioStream: true });
    const directInput = createOnlineStudyInput({ manifest, asset, workRoot: dir, useDirectStream: true });
    assert.equal(audioInput.filePath, manifest.parts[0].audioUrl);
    assert.equal(directInput.filePath, manifest.parts[0].directUrl);
    assert.equal(audioInput.inputFingerprint, directInput.inputFingerprint);
    assert.equal(audioInput.parts.length, 1);

    const extractedCalls = [];
    const summary = new SummaryService({
      dataDir: path.join(dir, 'data'),
      ffmpegPath: 'fake-ffmpeg',
      probeDuration: async () => 120,
      frameExtractor: async (_bin, args) => {
        extractedCalls.push(args);
        const out = args[args.length - 1];
        fs.writeFileSync(out, `frame-${extractedCalls.length}`);
        return { stderr: '' };
      },
    });
    summary.saveSettings({ asrProvider: 'tinyasr', visionEnabled: false });

    // Mock transcription sidecar
    let asrCalls = 0;
    summary.transcription._extractWholeWav = async (_in, target) => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.alloc(128, 1));
      return target;
    };
    summary.transcription.tinyAsr = {
      async transcribe(wavPath) {
        asrCalls += 1;
        assert.ok(fs.existsSync(wavPath), 'temp wav should exist during ASR');
        return { segments: [{ startMs: 0, endMs: 5000, text: '测试转写句子' }], threads: 2 };
      },
    };

    const transcript = await summary.transcribeOnly({
      newId: 'lec-single',
      filePath: audioInput.filePath,
      duration: 120,
      inputFingerprint: audioInput.inputFingerprint,
      cacheFree: true,
    });
    assert.equal(transcript.complete, true);
    assert.equal(transcript.segments.length, 1);
    assert.equal(asrCalls, 1);

    // Temp shared-audio WAV must be cleaned up after cacheFree: true
    const workDirEntries = fs.readdirSync(path.join(dir, 'data', 'summary-work'));
    assert.equal(workDirEntries.length, 1);
    const sharedAudioDir = path.join(dir, 'data', 'summary-work', workDirEntries[0], 'shared-audio');
    assert.equal(fs.existsSync(sharedAudioDir), false, 'shared-audio must be deleted in cacheFree mode');

    // Second transcribeOnly hits cached transcript without re-running ASR
    const cachedTranscript = await summary.transcribeOnly({
      newId: 'lec-single',
      filePath: directInput.filePath,
      duration: 120,
      inputFingerprint: directInput.inputFingerprint,
      cacheFree: true,
    });
    assert.equal(cachedTranscript.segments[0].text, '测试转写句子');
    assert.equal(asrCalls, 1, 'subsequent call with same fingerprint must hit cached transcript');

    // Single-segment loopback HTTP URL routes through _extractOnlineFrames with -ss BEFORE -i
    const frameWorkDir = path.join(dir, 'frames-work');
    const frameResult = await summary._extractFrames(directInput.filePath, frameWorkDir, 120, null, null, { force: true });
    assert.ok(frameResult.frames.length >= 1);
    assert.ok(extractedCalls.length >= 1);
    for (const args of extractedCalls) {
      const ssIdx = args.indexOf('-ss');
      const iIdx = args.indexOf('-i');
      assert.ok(ssIdx >= 0 && iIdx > ssIdx, `expected -ss before -i for HTTP Range seek, got: ${args.join(' ')}`);
    }

    // Verify cacheFree retains temp WAV on transient error (default keepChunksOnError !== false) for resume
    summary.transcription.tinyAsr = {
      async transcribe(wavPath) {
        assert.ok(fs.existsSync(wavPath));
        throw new Error('simulated ASR failure');
      },
    };
    await assert.rejects(
      () => summary.transcribeOnly({
        newId: 'lec-fail',
        filePath: audioInput.filePath,
        duration: 120,
        inputFingerprint: audioInput.inputFingerprint,
        cacheFree: true,
        force: true,
      }),
      /simulated ASR failure/,
    );
    const failDirs = fs.readdirSync(path.join(dir, 'data', 'summary-work')).filter((n) => n.startsWith('lec-fail-'));
    assert.equal(failDirs.length, 1);
    assert.equal(
      fs.existsSync(path.join(dir, 'data', 'summary-work', failDirs[0], 'shared-audio')),
      true,
      'shared-audio should be retained on transient error so retry skips re-extraction',
    );

    // Verify cancellation still cleans up temp WAV even in cacheFree mode
    const cancelCtrl = new AbortController();
    summary.transcription.tinyAsr = {
      async transcribe(wavPath) {
        assert.ok(fs.existsSync(wavPath));
        cancelCtrl.abort();
        const err = new Error('cancelled');
        err.code = 'AI_CANCELLED';
        throw err;
      },
    };
    await assert.rejects(
      () => summary.transcribeOnly({
        newId: 'lec-fail',
        filePath: audioInput.filePath,
        duration: 120,
        inputFingerprint: audioInput.inputFingerprint,
        signal: cancelCtrl.signal,
        cacheFree: true,
        force: true,
      }),
      (err) => err && err.code === 'AI_CANCELLED',
    );
    assert.equal(
      fs.existsSync(path.join(dir, 'data', 'summary-work', failDirs[0], 'shared-audio')),
      false,
      'shared-audio must be deleted on cancellation when cacheFree is true',
    );
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService onKeepAlive fires while active, swallows transient errors, reports auth errors, and stops when idle or stopped', async () => {
  const dir = tempDir('buct-pipe-keepalive-');
  const repo = await createContentRepository({ dataDir: dir });
  let keepAliveCalls = 0;
  const authEvents = [];
  let releaseStep = null;
  let stepStarted = false;

  const pipeline = new PipelineService({
    contentRepository: repo,
    keepAliveIntervalMs: 35,
    onKeepAlive: async () => {
      keepAliveCalls += 1;
      if (keepAliveCalls === 2) {
        throw new Error('ECONNRESET transient network blip');
      }
      if (keepAliveCalls === 4) {
        const err = new Error('session expired');
        err.code = 'SESSION_EXPIRED';
        throw err;
      }
    },
    runners: {
      transcribe: async ({ signal }) => {
        stepStarted = true;
        await new Promise((resolve, reject) => {
          releaseStep = resolve;
          signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })), { once: true });
        });
        return { ok: true };
      },
    },
  });
  pipeline.on('keepalive_auth_error', (ev) => authEvents.push(ev));

  try {
    await pipeline.start();
    // 1) Idle: keep-alive must NOT fire before any active run
    await new Promise((r) => setTimeout(r, 110));
    assert.equal(keepAliveCalls, 0, 'keepAlive must not fire while pipeline is idle');

    // 2) Active local step: keep-alive fires repeatedly, survives transient error (#2), and emits auth error (#4)
    const job = await pipeline.enqueueJob({
      name: '长时本地转写',
      scope: 'lecture',
      lectures: [{ NewID: 'ka-1', Title: '长课' }],
      steps: ['transcribe'],
    });
    await waitFor(() => stepStarted);
    await waitFor(() => keepAliveCalls >= 4, { timeoutMs: 2000, intervalMs: 20 });

    assert.ok(keepAliveCalls >= 4);
    assert.equal(authEvents.length, 1);
    assert.equal(authEvents[0].errorCode, 'SESSION_EXPIRED');
    assert.equal(pipeline.networkAuthBlocked, true);
    // Running local step is still alive and finishes cleanly
    releaseStep();
    await waitFor(async () => {
      const current = await pipeline.getJob(job.id);
      return current && current.status === 'completed';
    });
    assert.equal(pipeline.isActive(), false);

    // 3) Once idle again, keep-alive timer MUST be cleared and stop firing
    const countAfterIdle = keepAliveCalls;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(keepAliveCalls, countAfterIdle, 'keepAlive must stop firing once pipeline returns to idle');

    // 4) Stopping while active immediately clears keep-alive timer
    stepStarted = false;
    releaseStep = null;
    await pipeline.enqueueJob({
      name: '中断测试',
      scope: 'lecture',
      lectures: [{ NewID: 'ka-2', Title: '将被停止' }],
      steps: ['transcribe'],
    });
    await waitFor(() => stepStarted);
    await pipeline.stop();
    const countAfterStop = keepAliveCalls;
    await new Promise((r) => setTimeout(r, 120));
    assert.equal(keepAliveCalls, countAfterStop, 'keepAlive must stop firing after pipeline.stop()');
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService does not flap active or reset keepAlive timer across consecutive batch items', async () => {
  const dir = tempDir('buct-pipe-noflap-');
  const repo = await createContentRepository({ dataDir: dir });
  const activeEvents = [];
  let keepAliveCalls = 0;

  const pipeline = new PipelineService({
    contentRepository: repo,
    keepAliveIntervalMs: 90,
    onKeepAlive: async () => {
      keepAliveCalls += 1;
    },
    onActiveChanged: (active) => activeEvents.push(active),
    concurrency: { network: 1, local: 1, llm: 1 },
    runners: {
      transcribe: async () => {
        // Each item takes 45ms (< 90ms keepAliveIntervalMs); 4 items = ~180ms total.
        // If active flapped between items, keepAliveTimer would reset every 45ms and NEVER fire!
        await new Promise((r) => setTimeout(r, 45));
        return { ok: true };
      },
    },
  });

  try {
    await pipeline.start();
    const job = await pipeline.enqueueJob({
      name: '连续4讲无抖动测试',
      scope: 'course',
      lectures: [
        { NewID: 'nf-1', Title: '第1讲' },
        { NewID: 'nf-2', Title: '第2讲' },
        { NewID: 'nf-3', Title: '第3讲' },
        { NewID: 'nf-4', Title: '第4讲' },
      ],
      steps: ['transcribe'],
    });

    await waitFor(async () => {
      const current = await pipeline.getJob(job.id);
      return current && current.status === 'completed';
    }, { timeoutMs: 4000, intervalMs: 15 });

    await waitFor(() => activeEvents.length >= 2 && activeEvents[activeEvents.length - 1] === false, { timeoutMs: 1000, intervalMs: 15 });
    assert.deepEqual(activeEvents, [true, false], `expected single [true, false] transition without flapping, got ${JSON.stringify(activeEvents)}`);
    assert.ok(keepAliveCalls >= 1, `keepAlive must fire across consecutive short items without resetting (got ${keepAliveCalls})`);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService pauseJob awaits clean abort, resets progress, ignores post-abort progress, and stale recovery resets running stepStates', async () => {
  const dir = tempDir('buct-pipe-pause-reset-');
  const repo = await createContentRepository({ dataDir: dir });
  let runnerStarted = false;
  let runnerCleanedUp = false;
  let savedUpdateProgress = null;

  const pipeline = new PipelineService({
    contentRepository: repo,
    runners: {
      transcribe: async ({ signal, updateProgress }) => {
        runnerStarted = true;
        savedUpdateProgress = updateProgress;
        await updateProgress(0.45);
        await new Promise((resolve, reject) => {
          signal.addEventListener('abort', () => {
            setTimeout(() => {
              runnerCleanedUp = true;
              const err = new Error('已取消本地语音识别。');
              err.code = 'AI_CANCELLED';
              reject(err);
            }, 60);
          }, { once: true });
        });
        return { ok: true };
      },
    },
  });

  try {
    await pipeline.start();
    const job = await pipeline.enqueueJob({
      name: '暂停进度重置测试',
      scope: 'lecture',
      lectures: [{ NewID: 'pr-1', Title: '暂停课时' }],
      steps: ['transcribe'],
    });
    await waitFor(() => runnerStarted);
    await waitFor(async () => {
      const j = await pipeline.getJob(job.id);
      return j && j.items[0].progress >= 0.4;
    });

    const paused = await pipeline.pauseJob(job.id);
    assert.equal(runnerCleanedUp, true, 'pauseJob must wait for abortable runner cleanup before returning');
    assert.equal(paused.status, 'paused');
    assert.equal(paused.items[0].status, 'queued');
    assert.equal(paused.items[0].stepStates.transcribe.status, 'pending');
    assert.equal(paused.items[0].stepStates.transcribe.progress, 0);
    assert.equal(paused.items[0].progress, 0);

    // Late updateProgress after abort must be ignored
    await savedUpdateProgress(0.8);
    const afterLate = await pipeline.getJob(job.id);
    assert.equal(afterLate.items[0].progress, 0);
    assert.equal(afterLate.items[0].stepStates.transcribe.status, 'pending');

    // Verify recoverStalePipelineJobs resets stale stepStates running -> pending and progress -> 0
    const crashJob = await repo.createPipelineJob({ name: '硬崩测试', scope: 'lecture', steps: ['transcribe', 'summarize'], status: 'running' });
    const crashItem = await repo.upsertPipelineJobItem({
      jobId: crashJob.id,
      lectureId: 'cr-1',
      status: 'running',
      currentStep: 'summarize',
      progress: 0.75,
      stepStates: {
        transcribe: { status: 'completed', progress: 1, attempts: 0 },
        summarize: { status: 'running', progress: 0.5, attempts: 0 },
      },
    });
    const rec = await repo.recoverStalePipelineJobs();
    assert.equal(rec.itemsRecovered, 1);
    const recoveredItems = await repo.listPipelineJobItems(crashJob.id);
    const recovered = recoveredItems.find((i) => i.id === crashItem.id);
    assert.equal(recovered.status, 'queued');
    assert.equal(recovered.stepStates.transcribe.status, 'completed');
    assert.equal(recovered.stepStates.summarize.status, 'pending');
    assert.equal(recovered.stepStates.summarize.progress, 0);
    assert.equal(recovered.progress, 0.5);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('SummaryService.transcribeOnly persists completed transcript to repository ai_states without clobbering existing summary', async () => {
  const { SummaryService } = require('../src/summarize');
  const dir = tempDir('buct-transcribe-persist-');
  const repo = await createContentRepository({ dataDir: dir });
  try {
    const audioFile = path.join(dir, 'sample.mp4');
    fs.writeFileSync(audioFile, Buffer.alloc(256, 7));

    // Pre-existing summary data should be preserved when transcript is updated
    await repo.putAiState({
      key: 'summary:lec-persist',
      kind: 'study-summary',
      subjectId: 'lec-persist',
      data: { overview: '既有概览', sections: [{ title: '已有章节' }], meta: { customTag: 'keep-me' } },
    });

    const summary = new SummaryService({
      dataDir: path.join(dir, 'data'),
      ffmpegPath: 'fake-ffmpeg',
      probeDuration: async () => 1800,
      repository: repo,
    });
    summary.saveSettings({ asrProvider: 'sensevoice', visionEnabled: false });
    summary.transcription._extractWholeWav = async (_in, target) => {
      fs.mkdirSync(path.dirname(target), { recursive: true });
      fs.writeFileSync(target, Buffer.alloc(128, 1));
      return target;
    };
    summary.transcription.senseVoice = {
      async transcribe() {
        return { segments: [{ startMs: 1000, endMs: 5000, text: '持久化转写验证' }], threads: 4 };
      },
    };

    await summary.transcribeOnly({
      newId: 'lec-persist',
      filePath: audioFile,
      title: '测试课时',
      courseName: '高等数学',
      teacher: '张老师',
      duration: 1800,
      cacheFree: true,
    });

    const state = await repo.getAiState('summary:lec-persist');
    assert.ok(state && state.data);
    assert.equal(state.data.overview, '既有概览');
    assert.equal(state.data.meta.customTag, 'keep-me');
    assert.equal(state.data.meta.title, '测试课时');
    assert.equal(state.data.meta.duration, 1800);
    assert.equal(state.data.transcript.used, true);
    assert.equal(state.data.transcript.complete, true);
    assert.equal(state.data.transcript.segments[0].text, '持久化转写验证');
  } finally {
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('isRetryableError classifies non-retryable HTTP statuses and domain error codes accurately', () => {
  for (const status of [400, 401, 403, 404, 422]) {
    assert.equal(isRetryableError(Object.assign(new Error(`HTTP ${status}`), { httpStatus: status })), false);
    assert.equal(isRetryableError(Object.assign(new Error(`HTTP ${status}`), { status })), false);
  }
  for (const status of [429, 500, 502, 503, 504]) {
    assert.equal(isRetryableError(Object.assign(new Error(`HTTP ${status}`), { httpStatus: status })), true);
  }
  const nonRetryableCodes = [
    'AI_MODEL_REQUIRED',
    'ASR_MODEL_MISSING',
    'AI_PROVIDER_INVALID',
    'AI_ENDPOINT_INVALID',
    'AI_ENDPOINT_UNSAFE',
    'ASR_INPUT_MISSING',
    'MEDIA_DURATION_UNKNOWN',
    'CAMPUS_AI_INPUT',
    'CAMPUS_AI_CONFLICT',
    'CAMPUS_AI_NOT_FOUND',
    'CHECKPOINT_CORRUPT',
  ];
  for (const code of nonRetryableCodes) {
    assert.equal(isRetryableError(Object.assign(new Error(code), { code })), false, `expected ${code} to be non-retryable`);
  }
  assert.equal(isRetryableError(Object.assign(new Error('transient'), { code: 'ECONNRESET' })), true);
});

test('PipelineService honors retryAfterMs clamping, emits structured step_retry_wait/step_failed events, and skips retry for non-retryable errors', async () => {
  const dir = tempDir('buct-pipe-taxonomy-');
  const repo = await createContentRepository({ dataDir: dir });
  const events = [];
  let rateLimitAttempts = 0;
  let nonRetryAttempts = 0;

  const pipeline = new PipelineService({
    contentRepository: repo,
    retryBaseMs: 20,
    retryMaxMs: 900,
    maxAttempts: 2,
    runners: {
      summarize: async ({ item }) => {
        if (item.lectureId === 'rl-1') {
          rateLimitAttempts += 1;
          const err = new Error('rate limited');
          err.httpStatus = 429;
          err.code = 'RATE_LIMITED';
          err.retryAfterMs = 100; // clamped up to 500ms
          throw err;
        }
        nonRetryAttempts += 1;
        const err = new Error('model missing');
        err.code = 'AI_MODEL_REQUIRED';
        throw err;
      },
    },
  });
  pipeline.on('update', (ev) => events.push(ev));

  try {
    await pipeline.start();
    const nonRetryJob = await pipeline.enqueueJob({
      name: '不可重试失败测试',
      scope: 'lecture',
      lectures: [{ NewID: 'nr-1', Title: '缺模型' }],
      steps: ['summarize'],
    });
    await waitFor(async () => (await pipeline.getJob(nonRetryJob.id))?.status === 'failed');
    assert.equal(nonRetryAttempts, 1, 'non-retryable error must fail on first attempt');
    const nrFailed = events.find((e) => e.reason === 'step_failed' && e.jobId === nonRetryJob.id);
    assert.ok(nrFailed);
    assert.equal(nrFailed.status, 'failed');
    assert.equal(nrFailed.errorCode, 'AI_MODEL_REQUIRED');
    assert.equal(nrFailed.attempt, 1);
    assert.equal(nrFailed.maxAttempts, 2);

    const beforeRl = Date.now();
    const rlJob = await pipeline.enqueueJob({
      name: '429 Retry-After 测试',
      scope: 'lecture',
      lectures: [{ NewID: 'rl-1', Title: '限流课时' }],
      steps: ['summarize'],
    });
    await waitFor(() => events.some((e) => e.reason === 'step_retry_wait' && e.jobId === rlJob.id));
    const retryWaitEv = events.find((e) => e.reason === 'step_retry_wait' && e.jobId === rlJob.id);
    assert.equal(retryWaitEv.status, 'retry_wait');
    assert.equal(retryWaitEv.errorCode, 'RATE_LIMITED');
    assert.equal(retryWaitEv.attempt, 1);
    assert.equal(retryWaitEv.maxAttempts, 2);
    const scheduledDelayMs = Date.parse(retryWaitEv.nextRetryAt) - beforeRl;
    assert.ok(scheduledDelayMs >= 450 && scheduledDelayMs <= 1200, `expected retryAfterMs clamped to [500, 900], got ~${scheduledDelayMs}ms`);

    await waitFor(async () => (await pipeline.getJob(rlJob.id))?.status === 'failed', { timeoutMs: 4000 });
    assert.equal(rateLimitAttempts, 2);
    const rlFailed = events.find((e) => e.reason === 'step_failed' && e.jobId === rlJob.id);
    assert.ok(rlFailed);
    assert.equal(rlFailed.attempt, 2);
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService deduplicates active jobs with same sorted lectureIds and steps, and reconciles terminal cancelled jobs', async () => {
  const dir = tempDir('buct-pipe-dedup-');
  const repo = await createContentRepository({ dataDir: dir });
  let releaseFirst = null;
  let released = false;
  let started = false;
  const pipeline = new PipelineService({
    contentRepository: repo,
    runners: {
      cache: async ({ signal }) => {
        started = true;
        if (released) return { ok: true };
        await new Promise((resolve, reject) => {
          releaseFirst = () => { released = true; resolve(); };
          signal.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { code: 'AI_CANCELLED' })), { once: true });
        });
        return { ok: true };
      },
    },
  });

  try {
    await pipeline.start();
    const first = await pipeline.enqueueJob({
      name: '批处理A',
      scope: 'course',
      lectures: [{ NewID: 'L2', Title: '第2节' }, { NewID: 'L1', Title: '第1节' }],
      steps: ['cache'],
    });
    await waitFor(() => started);

    // Same lectures in different order + same steps => deduplicated
    const dup = await pipeline.enqueueJob({
      name: '批处理A重复',
      scope: 'course',
      lectures: [{ NewID: 'L1', Title: '第1节' }, { NewID: 'L2', Title: '第2节' }],
      steps: ['cache'],
    });
    assert.equal(dup.id, first.id);
    assert.equal(dup.deduplicated, true);

    // Explicit allowDuplicate or force creates a new job
    const forced = await pipeline.enqueueJob({
      name: '强制重复',
      scope: 'course',
      lectures: [{ NewID: 'L1', Title: '第1节' }, { NewID: 'L2', Title: '第2节' }],
      steps: ['cache'],
      options: { force: true },
    });
    assert.notEqual(forced.id, first.id);
    assert.notEqual(forced.deduplicated, true);

    // Cancel forced job while running/queued -> awaits clean abort
    const cancelledForced = await pipeline.cancelJob(forced.id);
    assert.equal(cancelledForced.status, 'cancelled');
    releaseFirst?.();
    await waitFor(async () => (await pipeline.getJob(first.id))?.status === 'completed');

    // Terminal state reconciliation: all-cancelled job becomes 'cancelled'
    const allCancelJob = await repo.createPipelineJob({ name: '全取消对账', scope: 'lecture', steps: ['cache'], status: 'running' });
    await repo.upsertPipelineJobItem({ jobId: allCancelJob.id, lectureId: 'c1', status: 'cancelled', stepStates: {} });
    // Partial completed + cancelled job becomes 'completed'
    const mixedJob = await repo.createPipelineJob({ name: '混合终态对账', scope: 'course', steps: ['cache'], status: 'running' });
    await repo.upsertPipelineJobItem({ jobId: mixedJob.id, lectureId: 'm1', status: 'completed', stepStates: {} });
    await repo.upsertPipelineJobItem({ jobId: mixedJob.id, lectureId: 'm2', status: 'cancelled', stepStates: {} });

    await pipeline._runSchedulePass();
    assert.equal((await pipeline.getJob(allCancelJob.id)).status, 'cancelled');
    assert.equal((await pipeline.getJob(mixedJob.id)).status, 'completed');
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('PipelineService guards updateCheckpoint/heartbeat against stale runs and removeJob races cleanly', async () => {
  const dir = tempDir('buct-pipe-race-');
  const repo = await createContentRepository({ dataDir: dir });
  let savedUpdateCheckpoint = null;
  let savedHeartbeat = null;
  let runnerStarted = false;
  let cleanupFinished = false;

  const pipeline = new PipelineService({
    contentRepository: repo,
    heartbeatThrottleMs: 25,
    runners: {
      transcribe: async ({ signal, updateProgress, updateCheckpoint, heartbeat }) => {
        runnerStarted = true;
        savedUpdateCheckpoint = updateCheckpoint;
        savedHeartbeat = heartbeat;
        await updateProgress(0.3);
        await new Promise((r) => setTimeout(r, 35));
        await heartbeat();
        await new Promise((resolve, reject) => {
          const onAbort = () => {
            setTimeout(() => {
              cleanupFinished = true;
              reject(Object.assign(new Error('aborted'), { code: 'AI_CANCELLED' }));
            }, 40);
          };
          if (signal.aborted) {
            onAbort();
            return;
          }
          signal.addEventListener('abort', onAbort, { once: true });
        });
        return { ok: true };
      },
    },
  });

  try {
    await pipeline.start();
    const job = await pipeline.enqueueJob({
      name: '心跳与删除竞态测试',
      scope: 'lecture',
      lectures: [{ NewID: 'hb-1', Title: '长课时' }],
      steps: ['transcribe'],
    });
    await waitFor(() => runnerStarted);
    await waitFor(async () => {
      const current = await pipeline.getJob(job.id);
      return Boolean(current?.items?.[0]?.checkpoint?.lastHeartbeatAt);
    });
    const firstHb = (await pipeline.getJob(job.id)).items[0].checkpoint.lastHeartbeatAt;
    assert.ok(typeof firstHb === 'string' && !Number.isNaN(Date.parse(firstHb)));

    // Pause, then verify late updateCheckpoint & heartbeat are ignored
    await pipeline.pauseJob(job.id);
    assert.equal(cleanupFinished, true);
    await savedUpdateCheckpoint({ staleKey: 'must-not-write' });
    const hbResult = await savedHeartbeat({ force: true });
    assert.equal(hbResult, false);
    const pausedJob = await pipeline.getJob(job.id);
    assert.equal(pausedJob.items[0].checkpoint.staleKey, undefined);

    // Resume and immediately removeJob while active -> no crash and clean DB deletion
    runnerStarted = false;
    cleanupFinished = false;
    await pipeline.resumeJob(job.id);
    await waitFor(() => runnerStarted);
    const removed = await pipeline.removeJob(job.id);
    assert.equal(removed, true);
    assert.equal(cleanupFinished, true);
    assert.equal(await pipeline.getJob(job.id), null);
    // Late writes after delete must silently no-op without throwing
    await savedUpdateCheckpoint({ afterDelete: true });
    await savedHeartbeat({ force: true });
  } finally {
    await pipeline.stop();
    await repo.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('TimelineFrameService escalates SIGTERM to SIGKILL with AI_CANCELLED and dispose awaits queue idle; visual-evidence-collector reports sanitized warnings', async () => {
  const { EventEmitter } = require('node:events');
  const { TimelineFrameService } = require('../src/timeline-frame-service');
  const { sampleFrames } = require('../src/visual-evidence-collector');
  const dir = tempDir('buct-tl-vec-');
  const input = path.join(dir, 'sample.mp4');
  fs.writeFileSync(input, Buffer.alloc(64));

  try {
    const killSignals = [];
    let childStarted = false;
    const service = new TimelineFrameService({
      dataDir: dir,
      ffmpegPath: 'fake-ffmpeg',
      killGraceMs: 40,
      spawnImpl: () => {
        childStarted = true;
        const child = new EventEmitter();
        child.stderr = new EventEmitter();
        child.kill = (sig) => {
          killSignals.push(sig);
          if (sig === 'SIGKILL') {
            setImmediate(() => child.emit('close', null));
          }
          // Intentionally ignore SIGTERM to verify SIGKILL escalation
        };
        return child;
      },
    });

    const controller = new AbortController();
    const request = service._request({ lectureId: 'l1', trackId: 'main', input, positionMs: 1000 });
    const runPromise = service._runFfmpeg(request, path.join(dir, 'out.jpg'), controller.signal);
    await waitFor(() => childStarted);
    controller.abort();
    await assert.rejects(runPromise, (err) => err && err.code === 'AI_CANCELLED');
    assert.deepEqual(killSignals, ['SIGTERM', 'SIGKILL']);

    // dispose() returns a Promise awaiting queue.idle()
    let queueFinished = false;
    const queued = service.queue.run(async () => {
      await new Promise((r) => setTimeout(r, 40));
      queueFinished = true;
    });
    await service.dispose();
    await queued;
    assert.equal(queueFinished, true);

    // visual-evidence-collector sampleFrames records sanitized warning diagnostics instead of silently swallowing
    const warnings = [];
    const callbackWarnings = [];
    const frames = await sampleFrames(input, 'VGA', {
      cacheDir: path.join(dir, 'vec-cache'),
      ffmpegPath: path.join(dir, 'nonexistent-ffmpeg-binary'),
      lectureId: 'lec-warn',
      warnings,
      onWarning: (w) => callbackWarnings.push(w),
    });
    assert.deepEqual(frames, []);
    assert.equal(warnings.length, 1);
    assert.equal(callbackWarnings.length, 1);
    assert.equal(warnings[0].stage, 'sampleFrames');
    assert.equal(warnings[0].lectureId, 'lec-warn');
    assert.equal(warnings[0].track, 'VGA');
    assert.ok(warnings[0].code);
    assert.ok(warnings[0].message);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
