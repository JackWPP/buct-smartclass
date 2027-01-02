'use strict';

const { EventEmitter } = require('node:events');
const { sessionDate, sessionKey: buildSessionKey, courseKey: buildCourseKey } = require('./aggregation');

const STEP_POOLS = {
  cache: 'network',
  download: 'network',
  transcribe: 'local',
  summarize: 'llm',
  export: 'local',
};

const AUTH_ERROR_CODES = new Set([
  'AUTH_REQUIRED',
  'WEBVPN_AUTH_REQUIRED',
  'SESSION_EXPIRED',
  'SessionExpired',
]);

const CANCEL_ERROR_CODES = new Set([
  'TASK_CANCELLED',
  'ABORT_ERR',
  'AI_CANCELLED',
]);

const NON_RETRYABLE_HTTP_STATUSES = new Set([
  400,
  401,
  403,
  404,
  422,
]);

const NON_RETRYABLE_ERROR_CODES = new Set([
  'NON_RETRYABLE',
  'INVALID_INPUT',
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
]);

function nowIso() {
  return new Date().toISOString();
}

function isAuthError(error) {
  if (!error) return false;
  return AUTH_ERROR_CODES.has(error.code) || error.name === 'SessionExpired';
}

function isCancelError(error) {
  if (!error) return false;
  return CANCEL_ERROR_CODES.has(error.code) || error.name === 'AbortError';
}

function isRetryableError(error) {
  if (!error) return false;
  if (isAuthError(error) || isCancelError(error)) return false;
  if (error.retryable === false) return false;
  const httpStatus = Number(error.httpStatus ?? error.status);
  if (NON_RETRYABLE_HTTP_STATUSES.has(httpStatus)) return false;
  if (NON_RETRYABLE_ERROR_CODES.has(error.code)) return false;
  return true;
}

function computeSummary(items = []) {
  let completed = 0;
  let failed = 0;
  let running = 0;
  let queued = 0;
  let retryWait = 0;
  let blockedAuth = 0;
  let cancelled = 0;
  let paused = 0;
  let totalProgress = 0;
  for (const item of items) {
    totalProgress += Number(item.progress) || 0;
    if (item.status === 'completed') completed += 1;
    else if (item.status === 'failed') failed += 1;
    else if (item.status === 'running') running += 1;
    else if (item.status === 'queued') queued += 1;
    else if (item.status === 'retry_wait') retryWait += 1;
    else if (item.status === 'blocked_auth') blockedAuth += 1;
    else if (item.status === 'cancelled') cancelled += 1;
    else if (item.status === 'paused') paused += 1;
  }
  const total = items.length;
  return {
    total,
    completed,
    failed,
    running,
    queued,
    retryWait,
    blockedAuth,
    cancelled,
    paused,
    progress: total > 0 ? totalProgress / total : 0,
  };
}

class PipelineService extends EventEmitter {
  constructor({
    contentRepository,
    runners = {},
    onActiveChanged = null,
    onDiskPreflight = null,
    onKeepAlive = null,
    keepAliveIntervalMs = 8 * 60 * 1000,
    concurrency = {},
    retryBaseMs = 1500,
    retryMaxMs = 5 * 60 * 1000,
    maxAttempts = 3,
    heartbeatThrottleMs = 15000,
  } = {}) {
    super();
    if (!contentRepository) throw new Error('PipelineService 缺少 contentRepository。');
    this.contentRepository = contentRepository;
    this.runners = { ...runners };
    this.onActiveChanged = typeof onActiveChanged === 'function' ? onActiveChanged : null;
    this.onDiskPreflight = typeof onDiskPreflight === 'function' ? onDiskPreflight : null;
    this.onKeepAlive = typeof onKeepAlive === 'function' ? onKeepAlive : null;
    this.keepAliveIntervalMs = Math.max(10, Number(keepAliveIntervalMs) || (8 * 60 * 1000));
    this.concurrency = {
      network: Math.max(1, Number(concurrency.network) || 1),
      local: Math.max(1, Number(concurrency.local) || 1),
      llm: Math.max(1, Number(concurrency.llm) || 2),
    };
    this.retryBaseMs = Math.max(10, Number(retryBaseMs) || 1500);
    this.retryMaxMs = Math.max(this.retryBaseMs, Number(retryMaxMs) || 5 * 60 * 1000);
    this.maxAttempts = Math.max(1, Number(maxAttempts) || 3);
    this.heartbeatThrottleMs = Math.max(10, Number(heartbeatThrottleMs) || 15000);

    this.started = false;
    this.networkAuthBlocked = false;
    this.activeRuns = new Map(); // itemId -> { jobId, itemId, step, pool, controller, runToken, promise }
    this.deletingJobs = new Set();
    this._poolCounts = { network: 0, local: 0, llm: 0 };
    this._scheduling = false;
    this._rescheduleRequested = false;
    this._retryTimer = null;
    this._keepAliveTimer = null;
    this._keepAliveInFlight = false;
    this._lastActive = false;
  }

  isActive() {
    return this.activeRuns.size > 0;
  }

  _clearKeepAliveTimer() {
    if (this._keepAliveTimer) {
      clearInterval(this._keepAliveTimer);
      this._keepAliveTimer = null;
    }
  }

  _ensureKeepAliveTimer() {
    if (!this.onKeepAlive || !this.started || !this.isActive() || this._keepAliveTimer) return;
    this._keepAliveTimer = setInterval(() => {
      this._runKeepAlive();
    }, this.keepAliveIntervalMs);
    if (typeof this._keepAliveTimer.unref === 'function') this._keepAliveTimer.unref();
  }

  async _runKeepAlive() {
    if (!this.onKeepAlive || !this.started || !this.isActive() || this._keepAliveInFlight) return;
    this._keepAliveInFlight = true;
    try {
      await this.onKeepAlive();
    } catch (error) {
      if (isAuthError(error)) {
        const errorCode = String(error?.code || error?.name || 'AUTH_REQUIRED');
        const errorMessage = String(error?.message || '会话已过期，请重新登录。');
        this.networkAuthBlocked = true;
        this.emit('keepalive_auth_error', { errorCode, errorMessage });
        this._emitUpdate({ reason: 'keepalive_auth_error', errorCode, errorMessage });
      }
      // Swallow transient network errors so a single blip never crashes running local steps.
    } finally {
      this._keepAliveInFlight = false;
    }
  }

  _syncActiveFlag({ deferIdleWhileScheduling = true } = {}) {
    const active = this.isActive();
    if (!active && deferIdleWhileScheduling && this.started && this._lastActive && (this._scheduling || this._rescheduleRequested)) {
      return;
    }
    if (active) this._ensureKeepAliveTimer();
    else this._clearKeepAliveTimer();
    if (active !== this._lastActive) {
      this._lastActive = active;
      if (this.onActiveChanged) {
        try { this.onActiveChanged(active); } catch { /* ignore hook errors */ }
      }
    }
  }

  _emitUpdate(payload = {}) {
    this._syncActiveFlag();
    this.emit('update', {
      active: this.isActive(),
      networkAuthBlocked: this.networkAuthBlocked,
      ...payload,
    });
  }

  _clearRetryTimer() {
    if (this._retryTimer) {
      clearTimeout(this._retryTimer);
      this._retryTimer = null;
    }
  }

  _armRetryTimer(earliestMs) {
    this._clearRetryTimer();
    if (!this.started || !Number.isFinite(earliestMs)) return;
    const delay = Math.max(15, earliestMs - Date.now());
    this._retryTimer = setTimeout(() => {
      this._retryTimer = null;
      this._schedule();
    }, delay);
    if (typeof this._retryTimer.unref === 'function') this._retryTimer.unref();
  }

  async start() {
    if (this.started) return this;
    this.started = true;
    if (typeof this.contentRepository.recoverStalePipelineJobs === 'function') {
      await this.contentRepository.recoverStalePipelineJobs();
    }
    if (typeof this.contentRepository.recoverStaleAiJobs === 'function') {
      await this.contentRepository.recoverStaleAiJobs();
    }
    this._emitUpdate({ reason: 'started' });
    this._schedule();
    return this;
  }

  async stop() {
    this.started = false;
    this._clearRetryTimer();
    this._clearKeepAliveTimer();
    const running = [...this.activeRuns.values()];
    for (const run of running) {
      try { run.controller.abort(); } catch { /* ignore */ }
    }
    if (running.length) {
      await Promise.allSettled(running.map((run) => run.promise));
    }
    this._emitUpdate({ reason: 'stopped' });
  }

  async enqueueJob({
    name = '批处理任务',
    scope = 'lecture',
    scopeMeta = null,
    lectures = [],
    steps = ['cache'],
    options = {},
  } = {}) {
    if (!Array.isArray(lectures) || lectures.length === 0) {
      throw new Error('批处理任务至少需要 1 个课时。');
    }
    if (!Array.isArray(steps) || steps.length === 0) {
      throw new Error('批处理任务至少需要 1 个步骤。');
    }
    const normalizedSteps = steps.map((step) => String(step || '').trim()).filter(Boolean);
    for (const step of normalizedSteps) {
      if (!STEP_POOLS[step]) throw new Error(`不支持的流水线步骤：${step}`);
    }
    const requestedLectureIds = lectures
      .map((lecture) => String(lecture?.NewID || lecture?.lectureId || lecture?.id || ''))
      .filter(Boolean);
    if (!options?.force && options?.allowDuplicate !== true && requestedLectureIds.length > 0) {
      const targetLectureKey = JSON.stringify([...requestedLectureIds].sort());
      const targetStepsKey = JSON.stringify(normalizedSteps);
      const activeStatuses = new Set(['queued', 'running', 'paused']);
      const existingJobs = await this.contentRepository.listPipelineJobs();
      for (const existingJob of existingJobs) {
        if (!activeStatuses.has(existingJob.status) || this.deletingJobs.has(existingJob.id)) continue;
        const existingSteps = Array.isArray(existingJob.steps) ? existingJob.steps : [];
        if (JSON.stringify(existingSteps) !== targetStepsKey) continue;
        const existingItems = await this.contentRepository.listPipelineJobItems(existingJob.id);
        const existingLectureKey = JSON.stringify(
          existingItems.map((it) => String(it.lectureId || '')).filter(Boolean).sort(),
        );
        if (existingLectureKey === targetLectureKey) {
          return { ...existingJob, items: existingItems, summary: computeSummary(existingItems), deduplicated: true };
        }
      }
    }
    if (this.onDiskPreflight) {
      const check = await this.onDiskPreflight({ name, scope, scopeMeta, lectures, steps: normalizedSteps, options });
      if (check && check.ok === false) {
        const error = new Error(check.message || '磁盘空间不足，无法启动批处理任务。');
        error.code = 'DISK_SPACE_LOW';
        throw error;
      }
    }
    const job = await this.contentRepository.createPipelineJob({
      name: String(name || '批处理任务'),
      scope: String(scope || 'lecture'),
      scopeMeta,
      steps: normalizedSteps,
      options: options || {},
      status: 'queued',
    });
    const maxAttempts = Math.max(1, Number(options?.maxAttempts) || this.maxAttempts);
    const items = [];
    for (let i = 0; i < lectures.length; i += 1) {
      const lecture = lectures[i] || {};
      const lectureId = String(lecture.NewID || lecture.lectureId || lecture.id || '');
      if (!lectureId) continue;
      const stepStates = {};
      for (const step of normalizedSteps) {
        stepStates[step] = {
          status: 'pending',
          progress: 0,
          attempts: 0,
          errorCode: null,
          errorMessage: null,
          result: null,
          updatedAt: nowIso(),
        };
      }
      const item = await this.contentRepository.upsertPipelineJobItem({
        jobId: job.id,
        lectureId,
        sessionKey: lecture.sessionKey || buildSessionKey(lecture),
        courseKey: lecture.courseKey || buildCourseKey(lecture),
        title: lecture.Title || lecture.title || lectureId,
        date: lecture.date || sessionDate(lecture),
        orderIndex: i,
        status: 'queued',
        currentStep: normalizedSteps[0],
        stepStates,
        progress: 0,
        attempts: 0,
        maxAttempts,
        checkpoint: {},
      });
      items.push(item);
    }
    if (!items.length) {
      await this.contentRepository.deletePipelineJob(job.id);
      throw new Error('没有有效的课时 ID 可加入队列。');
    }
    this._emitUpdate({ reason: 'enqueued', jobId: job.id });
    if (this.started) this._schedule();
    return { ...job, items, summary: computeSummary(items) };
  }

  async _hydrateJob(job) {
    if (!job) return null;
    const items = await this.contentRepository.listPipelineJobItems(job.id);
    return { ...job, items, summary: computeSummary(items) };
  }

  async listJobs() {
    const jobs = await this.contentRepository.listPipelineJobs();
    const hydrated = [];
    for (const job of jobs) hydrated.push(await this._hydrateJob(job));
    return hydrated;
  }

  async getJob(id) {
    const job = await this.contentRepository.getPipelineJob(String(id || ''));
    return this._hydrateJob(job);
  }

  _abortJobRuns(jobId) {
    const aborted = [];
    for (const run of this.activeRuns.values()) {
      if (run.jobId === jobId) {
        aborted.push(run);
        try { run.controller.abort(); } catch { /* ignore */ }
      }
    }
    return aborted;
  }

  _isRunCurrent(jobId, itemId, runToken) {
    if (this.deletingJobs.has(jobId)) return false;
    const active = this.activeRuns.get(itemId);
    return Boolean(active && active.runToken === runToken);
  }

  async _waitForAbortedRuns(abortedRuns, timeoutMs = 3000) {
    if (!abortedRuns.length) return;
    let guardTimer = null;
    await Promise.race([
      Promise.allSettled(abortedRuns.map((run) => run.promise)),
      new Promise((resolve) => {
        guardTimer = setTimeout(resolve, timeoutMs);
        if (typeof guardTimer.unref === 'function') guardTimer.unref();
      }),
    ]);
    if (guardTimer) clearTimeout(guardTimer);
  }

  async pauseJob(id) {
    const jobId = String(id || '');
    const job = await this.contentRepository.getPipelineJob(jobId);
    if (!job) return null;
    if (['completed', 'cancelled'].includes(job.status)) return this._hydrateJob(job);
    await this.contentRepository.updatePipelineJob(jobId, { status: 'paused' });
    const abortedRuns = this._abortJobRuns(jobId);
    await this._waitForAbortedRuns(abortedRuns, 3000);
    const items = await this.contentRepository.listPipelineJobItems(jobId);
    for (const item of items) {
      if (item.status === 'running') {
        const nextStates = { ...(item.stepStates || {}) };
        let statesChanged = false;
        for (const [stepName, st] of Object.entries(nextStates)) {
          if (st?.status === 'running') {
            nextStates[stepName] = { ...st, status: 'pending', progress: 0, updatedAt: nowIso() };
            statesChanged = true;
          }
        }
        const progress = statesChanged ? this._computeItemProgress(job, nextStates) : item.progress;
        await this.contentRepository.updatePipelineJobItem(item.id, {
          status: 'queued',
          ...(statesChanged ? { stepStates: nextStates, progress } : {}),
        });
      }
    }
    this._emitUpdate({ reason: 'paused', jobId });
    return this.getJob(jobId);
  }

  async resumeJob(id) {
    const jobId = String(id || '');
    const job = await this.contentRepository.getPipelineJob(jobId);
    if (!job) return null;
    if (['completed', 'cancelled'].includes(job.status)) return this._hydrateJob(job);
    const items = await this.contentRepository.listPipelineJobItems(jobId);
    for (const item of items) {
      if (item.status === 'paused' || (!this.networkAuthBlocked && item.status === 'blocked_auth')) {
        const nextStates = { ...(item.stepStates || {}) };
        if (item.currentStep && nextStates[item.currentStep]?.status === 'blocked_auth') {
          nextStates[item.currentStep] = {
            ...nextStates[item.currentStep],
            status: 'pending',
            errorCode: null,
            errorMessage: null,
            updatedAt: nowIso(),
          };
        }
        await this.contentRepository.updatePipelineJobItem(item.id, {
          status: 'queued',
          stepStates: nextStates,
          errorCode: null,
          errorMessage: null,
          nextRetryAt: null,
        });
      }
    }
    await this.contentRepository.updatePipelineJob(jobId, {
      status: 'queued',
      finishedAt: null,
      errorMessage: null,
    });
    this._emitUpdate({ reason: 'resumed', jobId });
    if (this.started) this._schedule();
    return this.getJob(jobId);
  }

  async cancelJob(id) {
    const jobId = String(id || '');
    const job = await this.contentRepository.getPipelineJob(jobId);
    if (!job) return null;
    await this.contentRepository.updatePipelineJob(jobId, {
      status: 'cancelled',
      finishedAt: nowIso(),
    });
    const abortedRuns = this._abortJobRuns(jobId);
    await this._waitForAbortedRuns(abortedRuns, 3000);
    const items = await this.contentRepository.listPipelineJobItems(jobId);
    for (const item of items) {
      if (item.status !== 'completed' && item.status !== 'cancelled') {
        await this.contentRepository.updatePipelineJobItem(item.id, {
          status: 'cancelled',
          nextRetryAt: null,
        });
      }
    }
    this._emitUpdate({ reason: 'cancelled', jobId });
    return this.getJob(jobId);
  }

  async retryFailed(id) {
    const jobId = String(id || '');
    const job = await this.contentRepository.getPipelineJob(jobId);
    if (!job) return null;
    const items = await this.contentRepository.listPipelineJobItems(jobId);
    let resetCount = 0;
    for (const item of items) {
      if (item.status === 'failed') {
        const nextStates = { ...(item.stepStates || {}) };
        for (const step of job.steps || []) {
          if (nextStates[step] && (nextStates[step].status === 'failed' || nextStates[step].status === 'retry_wait')) {
            nextStates[step] = {
              ...nextStates[step],
              status: 'pending',
              attempts: 0,
              errorCode: null,
              errorMessage: null,
              updatedAt: nowIso(),
            };
          }
        }
        await this.contentRepository.updatePipelineJobItem(item.id, {
          status: 'queued',
          stepStates: nextStates,
          attempts: 0,
          nextRetryAt: null,
          errorCode: null,
          errorMessage: null,
        });
        resetCount += 1;
      }
    }
    if (resetCount > 0 || ['failed', 'partial_failed'].includes(job.status)) {
      await this.contentRepository.updatePipelineJob(jobId, {
        status: 'queued',
        finishedAt: null,
        errorMessage: null,
      });
    }
    this._emitUpdate({ reason: 'retry_failed', jobId, resetCount });
    if (this.started) this._schedule();
    return this.getJob(jobId);
  }

  async removeJob(id) {
    const jobId = String(id || '');
    this.deletingJobs.add(jobId);
    try {
      const abortedRuns = this._abortJobRuns(jobId);
      await this._waitForAbortedRuns(abortedRuns, 3000);
      const removed = await this.contentRepository.deletePipelineJob(jobId);
      this._emitUpdate({ reason: 'removed', jobId });
      return removed;
    } finally {
      this.deletingJobs.delete(jobId);
    }
  }

  async notifyAuthRestored() {
    this.networkAuthBlocked = false;
    const jobs = await this.contentRepository.listPipelineJobs();
    let requeued = 0;
    for (const job of jobs) {
      if (job.status === 'paused' || job.status === 'cancelled' || job.status === 'completed') continue;
      const items = await this.contentRepository.listPipelineJobItems(job.id);
      let touched = false;
      for (const item of items) {
        if (item.status !== 'blocked_auth') continue;
        const nextStates = { ...(item.stepStates || {}) };
        for (const step of job.steps || []) {
          if (nextStates[step]?.status === 'blocked_auth') {
            nextStates[step] = {
              ...nextStates[step],
              status: 'pending',
              errorCode: null,
              errorMessage: null,
              updatedAt: nowIso(),
            };
          }
        }
        await this.contentRepository.updatePipelineJobItem(item.id, {
          status: 'queued',
          stepStates: nextStates,
          errorCode: null,
          errorMessage: null,
          nextRetryAt: null,
        });
        touched = true;
        requeued += 1;
      }
      if (touched || job.status === 'blocked_auth') {
        await this.contentRepository.updatePipelineJob(job.id, {
          status: 'queued',
          errorMessage: null,
        });
      }
    }
    this._emitUpdate({ reason: 'auth_restored', requeued });
    if (this.started) this._schedule();
    return { requeued };
  }

  _nextStepForItem(job, item) {
    const steps = Array.isArray(job.steps) ? job.steps : [];
    const states = item.stepStates || {};
    for (const step of steps) {
      const status = states[step]?.status || 'pending';
      if (status !== 'completed' && status !== 'skipped') return step;
    }
    return null;
  }

  _computeItemProgress(job, stepStates) {
    const steps = Array.isArray(job.steps) ? job.steps : [];
    if (!steps.length) return 1;
    let total = 0;
    for (const step of steps) {
      const st = stepStates?.[step];
      if (!st) continue;
      if (st.status === 'completed' || st.status === 'skipped') total += 1;
      else total += Math.max(0, Math.min(1, Number(st.progress) || 0));
    }
    return total / steps.length;
  }

  _schedule() {
    if (!this.started) return;
    if (this._scheduling) {
      this._rescheduleRequested = true;
      return;
    }
    this._scheduling = true;
    this._runSchedulePass()
      .catch(() => {})
      .finally(() => {
        this._scheduling = false;
        if (this._rescheduleRequested && this.started) {
          this._rescheduleRequested = false;
          this._schedule();
        } else {
          this._syncActiveFlag({ deferIdleWhileScheduling: false });
        }
      });
  }

  async _runSchedulePass() {
    const allJobs = await this.contentRepository.listPipelineJobs();
    // Run FIFO by createdAt ascending
    const orderedJobs = [...allJobs].sort((a, b) => String(a.createdAt || '').localeCompare(String(b.createdAt || '')));
    const now = Date.now();
    let earliestRetryMs = Infinity;

    for (const job of orderedJobs) {
      if (!this.started) break;
      if (job.status === 'paused' || job.status === 'cancelled' || job.status === 'completed' || job.status === 'failed' || job.status === 'partial_failed') {
        continue;
      }
      const items = await this.contentRepository.listPipelineJobItems(job.id);
      let hasActiveOrRunnable = false;
      let hasBlockedAuth = false;
      let hasFailed = false;
      let completedCount = 0;
      let cancelledCount = 0;

      for (const item of items) {
        if (item.status === 'completed') {
          completedCount += 1;
          continue;
        }
        if (item.status === 'failed') {
          hasFailed = true;
          continue;
        }
        if (item.status === 'cancelled') {
          cancelledCount += 1;
          continue;
        }
        if (this.activeRuns.has(item.id)) {
          hasActiveOrRunnable = true;
          continue;
        }
        if (item.status === 'blocked_auth') {
          if (this.networkAuthBlocked) {
            hasBlockedAuth = true;
            continue;
          }
          // Check if the item's next step is actually a local/llm step
          const checkStep = this._nextStepForItem(job, item);
          if (!checkStep || STEP_POOLS[checkStep] === 'network') {
            hasBlockedAuth = true;
            continue;
          }
        }
        if (item.status === 'retry_wait' && item.nextRetryAt) {
          const retryMs = Date.parse(item.nextRetryAt);
          if (Number.isFinite(retryMs) && retryMs > now) {
            hasActiveOrRunnable = true;
            if (retryMs < earliestRetryMs) earliestRetryMs = retryMs;
            continue;
          }
        }
        const nextStep = this._nextStepForItem(job, item);
        if (!nextStep) {
          await this.contentRepository.updatePipelineJobItem(item.id, {
            status: 'completed',
            currentStep: null,
            progress: 1,
          });
          completedCount += 1;
          continue;
        }
        const pool = STEP_POOLS[nextStep];
        if (pool === 'network' && this.networkAuthBlocked) {
          hasBlockedAuth = true;
          continue;
        }
        hasActiveOrRunnable = true;
        if (this._poolCounts[pool] >= this.concurrency[pool]) continue;

        this._dispatchItemStep(job, item, nextStep, pool);
      }

      if (!hasActiveOrRunnable) {
        const liveItems = items.length;
        if (completedCount === liveItems && liveItems > 0) {
          await this.contentRepository.updatePipelineJob(job.id, {
            status: 'completed',
            finishedAt: nowIso(),
          });
          this._emitUpdate({ reason: 'job_completed', jobId: job.id });
        } else if (hasBlockedAuth) {
          if (job.status !== 'blocked_auth') {
            await this.contentRepository.updatePipelineJob(job.id, {
              status: 'blocked_auth',
            });
            this._emitUpdate({ reason: 'job_blocked_auth', jobId: job.id });
          }
        } else if (hasFailed) {
          const finalStatus = completedCount > 0 ? 'partial_failed' : 'failed';
          await this.contentRepository.updatePipelineJob(job.id, {
            status: finalStatus,
            finishedAt: nowIso(),
          });
          this._emitUpdate({ reason: 'job_failed', jobId: job.id });
        } else if (liveItems > 0 && completedCount + cancelledCount === liveItems) {
          const finalStatus = completedCount > 0 ? 'completed' : 'cancelled';
          await this.contentRepository.updatePipelineJob(job.id, {
            status: finalStatus,
            finishedAt: nowIso(),
          });
          this._emitUpdate({
            reason: finalStatus === 'completed' ? 'job_completed' : 'job_cancelled',
            jobId: job.id,
          });
        }
      }
    }

    if (Number.isFinite(earliestRetryMs)) this._armRetryTimer(earliestRetryMs);
  }

  _dispatchItemStep(job, item, step, pool) {
    const controller = new AbortController();
    const runToken = Symbol('pipeline-run');
    this._poolCounts[pool] += 1;
    const run = {
      jobId: job.id,
      itemId: item.id,
      step,
      pool,
      controller,
      runToken,
      promise: null,
    };
    this.activeRuns.set(item.id, run);
    this._syncActiveFlag();

    run.promise = this._executeStep(job, item, step, controller, runToken)
      .catch(() => {})
      .finally(() => {
        if (this.activeRuns.get(item.id)?.runToken === runToken) {
          this.activeRuns.delete(item.id);
        }
        this._poolCounts[pool] = Math.max(0, this._poolCounts[pool] - 1);
        if (this.started) this._schedule();
        this._emitUpdate({ reason: 'step_settled', jobId: job.id, itemId: item.id, step });
      });
  }

  async _executeStep(job, item, step, controller, runToken) {
    if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
    const liveJob = await this.contentRepository.getPipelineJob(job.id);
    if (!liveJob || !this._isRunCurrent(job.id, item.id, runToken)) return;
    const runner = this.runners[step];
    const now = nowIso();
    let stepStates = { ...(item.stepStates || {}) };
    let checkpoint = { ...(item.checkpoint || {}) };
    let lastHeartbeatMs = 0;
    const stepState = {
      ...(stepStates[step] || {}),
      status: 'running',
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    };
    stepStates[step] = stepState;

    if (liveJob.status !== 'running') {
      await this.contentRepository.updatePipelineJob(job.id, {
        status: 'running',
        startedAt: liveJob.startedAt || now,
      });
    }
    if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
    await this.contentRepository.updatePipelineJobItem(item.id, {
      status: 'running',
      currentStep: step,
      stepStates,
      nextRetryAt: null,
      errorCode: null,
      errorMessage: null,
    });
    this._emitUpdate({ reason: 'step_started', jobId: job.id, itemId: item.id, step });

    if (typeof runner !== 'function') {
      const error = new Error(`未配置步骤执行器：${step}`);
      error.code = 'NON_RETRYABLE';
      error.retryable = false;
      await this._handleStepError(job, item, step, stepStates, checkpoint, error, controller, runToken);
      return;
    }

    const stepResults = {};
    for (const s of job.steps || []) {
      if (stepStates[s]?.status === 'completed' && stepStates[s].result !== undefined) {
        stepResults[s] = stepStates[s].result;
      }
    }

    const heartbeat = async ({ force = false } = {}) => {
      if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return false;
      const nowMs = Date.now();
      if (!force && lastHeartbeatMs > 0 && (nowMs - lastHeartbeatMs) < this.heartbeatThrottleMs) return false;
      const latestJob = await this.contentRepository.getPipelineJob(job.id);
      if (!latestJob || controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return false;
      lastHeartbeatMs = nowMs;
      checkpoint = { ...checkpoint, lastHeartbeatAt: new Date(nowMs).toISOString() };
      await this.contentRepository.updatePipelineJobItem(item.id, { checkpoint });
      return true;
    };

    const updateProgress = async (fraction) => {
      if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
      const latestJob = await this.contentRepository.getPipelineJob(job.id);
      if (!latestJob || controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
      const clamped = Math.max(0, Math.min(1, Number(fraction) || 0));
      const nowMs = Date.now();
      const iso = new Date(nowMs).toISOString();
      stepStates = {
        ...stepStates,
        [step]: { ...stepStates[step], progress: clamped, updatedAt: iso },
      };
      const progress = this._computeItemProgress(job, stepStates);
      const patch = { stepStates, progress };
      if (lastHeartbeatMs === 0 || (nowMs - lastHeartbeatMs) >= this.heartbeatThrottleMs) {
        lastHeartbeatMs = nowMs;
        checkpoint = { ...checkpoint, lastHeartbeatAt: iso };
        patch.checkpoint = checkpoint;
      }
      if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
      await this.contentRepository.updatePipelineJobItem(item.id, patch);
      this._emitUpdate({ reason: 'progress', jobId: job.id, itemId: item.id, step, progress });
    };

    const updateCheckpoint = async (patch) => {
      if (!patch || typeof patch !== 'object') return;
      if (controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
      const latestJob = await this.contentRepository.getPipelineJob(job.id);
      if (!latestJob || controller.signal.aborted || !this._isRunCurrent(job.id, item.id, runToken)) return;
      checkpoint = { ...checkpoint, ...patch };
      await this.contentRepository.updatePipelineJobItem(item.id, { checkpoint });
    };

    try {
      const result = await runner({
        job,
        item,
        step,
        options: job.options || {},
        checkpoint,
        stepResults,
        signal: controller.signal,
        updateProgress,
        updateCheckpoint,
        heartbeat,
      });
      await this._handleStepComplete(job, item, step, stepStates, checkpoint, result, controller, runToken);
    } catch (error) {
      await this._handleStepError(job, item, step, stepStates, checkpoint, error, controller, runToken);
    }
  }

  async _handleStepComplete(job, item, step, stepStates, checkpoint, result, controller, runToken) {
    if (!this._isRunCurrent(job.id, item.id, runToken)) return;
    if (controller.signal.aborted) {
      await this._handleAbort(job.id, item.id, step, stepStates, checkpoint, runToken);
      return;
    }
    const latestJob = await this.contentRepository.getPipelineJob(job.id);
    if (!latestJob || !this._isRunCurrent(job.id, item.id, runToken)) return;
    const nextStates = {
      ...stepStates,
      [step]: {
        ...stepStates[step],
        status: 'completed',
        progress: 1,
        errorCode: null,
        errorMessage: null,
        result: result === undefined ? null : result,
        updatedAt: nowIso(),
      },
    };
    const nextCheckpoint = result && typeof result === 'object'
      ? { ...checkpoint, [step]: result }
      : checkpoint;
    const nextStep = this._nextStepForItem(latestJob, { ...item, stepStates: nextStates });
    const progress = this._computeItemProgress(latestJob, nextStates);
    await this.contentRepository.updatePipelineJobItem(item.id, {
      status: nextStep ? 'queued' : 'completed',
      currentStep: nextStep,
      stepStates: nextStates,
      checkpoint: nextCheckpoint,
      progress,
      attempts: 0,
      nextRetryAt: null,
      errorCode: null,
      errorMessage: null,
    });
  }

  async _handleAbort(jobId, itemId, step, stepStates, checkpoint, runToken = null) {
    if (this.deletingJobs.has(jobId)) return;
    if (runToken && this.activeRuns.get(itemId)?.runToken !== runToken) return;
    const latestJob = await this.contentRepository.getPipelineJob(jobId);
    if (!latestJob || this.deletingJobs.has(jobId)) return;
    if (runToken && this.activeRuns.get(itemId)?.runToken !== runToken) return;
    const nextStates = {
      ...stepStates,
      [step]: {
        ...(stepStates[step] || {}),
        status: 'pending',
        progress: 0,
        updatedAt: nowIso(),
      },
    };
    const nextStatus = latestJob.status === 'cancelled' ? 'cancelled' : 'queued';
    const progress = this._computeItemProgress(latestJob, nextStates);
    await this.contentRepository.updatePipelineJobItem(itemId, {
      status: nextStatus,
      stepStates: nextStates,
      progress,
      checkpoint,
      nextRetryAt: null,
    });
  }

  async _handleStepError(job, item, step, stepStates, checkpoint, error, controller, runToken = null) {
    if (runToken && !this._isRunCurrent(job.id, item.id, runToken)) return;
    if (this.deletingJobs.has(job.id)) return;
    if (controller.signal.aborted || isCancelError(error)) {
      await this._handleAbort(job.id, item.id, step, stepStates, checkpoint, runToken);
      return;
    }
    const latestJob = await this.contentRepository.getPipelineJob(job.id);
    if (!latestJob || this.deletingJobs.has(job.id)) return;
    if (runToken && !this._isRunCurrent(job.id, item.id, runToken)) return;

    const code = String(error?.code || error?.name || 'STEP_FAILED');
    const message = String(error?.message || error || '步骤执行失败。');

    if (isAuthError(error)) {
      this.networkAuthBlocked = true;
      const nextStates = {
        ...stepStates,
        [step]: {
          ...(stepStates[step] || {}),
          status: 'blocked_auth',
          errorCode: code,
          errorMessage: message,
          updatedAt: nowIso(),
        },
      };
      await this.contentRepository.updatePipelineJobItem(item.id, {
        status: 'blocked_auth',
        currentStep: step,
        stepStates: nextStates,
        checkpoint,
        errorCode: code,
        errorMessage: message,
        nextRetryAt: null,
      });
      this._emitUpdate({ reason: 'auth_blocked', jobId: job.id, itemId: item.id, step, errorCode: code });
      return;
    }

    const maxAttempts = Math.max(1, Number(item.maxAttempts) || this.maxAttempts);
    const attempts = (Number(stepStates[step]?.attempts) || 0) + 1;

    if (isRetryableError(error) && attempts < maxAttempts) {
      const retryAfterRaw = Number(error?.retryAfterMs);
      let delayMs;
      if (Number.isFinite(retryAfterRaw) && retryAfterRaw > 0) {
        delayMs = Math.min(this.retryMaxMs, Math.max(500, Math.round(retryAfterRaw)));
      } else {
        const exp = Math.min(this.retryMaxMs, this.retryBaseMs * (2 ** Math.max(0, attempts - 1)));
        const jitter = Math.random() * Math.min(exp * 0.25, 1000);
        delayMs = Math.round(exp + jitter);
      }
      const nextRetryAt = new Date(Date.now() + delayMs).toISOString();
      const nextStates = {
        ...stepStates,
        [step]: {
          ...(stepStates[step] || {}),
          status: 'retry_wait',
          attempts,
          errorCode: code,
          errorMessage: message,
          updatedAt: nowIso(),
        },
      };
      await this.contentRepository.updatePipelineJobItem(item.id, {
        status: 'retry_wait',
        currentStep: step,
        stepStates: nextStates,
        checkpoint,
        attempts,
        nextRetryAt,
        errorCode: code,
        errorMessage: message,
      });
      this._armRetryTimer(Date.now() + delayMs);
      this._emitUpdate({
        reason: 'step_retry_wait',
        jobId: job.id,
        itemId: item.id,
        step,
        status: 'retry_wait',
        errorCode: code,
        errorMessage: message,
        attempt: attempts,
        maxAttempts,
        nextRetryAt,
      });
      return;
    }

    const nextStates = {
      ...stepStates,
      [step]: {
        ...(stepStates[step] || {}),
        status: 'failed',
        attempts,
        errorCode: code,
        errorMessage: message,
        updatedAt: nowIso(),
      },
    };
    await this.contentRepository.updatePipelineJobItem(item.id, {
      status: 'failed',
      currentStep: step,
      stepStates: nextStates,
      checkpoint,
      attempts,
      nextRetryAt: null,
      errorCode: code,
      errorMessage: message,
    });
    this._emitUpdate({
      reason: 'step_failed',
      jobId: job.id,
      itemId: item.id,
      step,
      status: 'failed',
      errorCode: code,
      errorMessage: message,
      attempt: attempts,
      maxAttempts,
    });
  }
}

module.exports = {
  PipelineService,
  STEP_POOLS,
  isAuthError,
  isRetryableError,
  computeSummary,
};
