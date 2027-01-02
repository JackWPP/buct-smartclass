'use strict';

class TaskCancelledError extends Error {
  constructor(message = '预取任务已取消。') {
    super(message);
    this.name = 'TaskCancelledError';
    this.code = 'TASK_CANCELLED';
  }
}

/**
 * A small, dependency-free priority scheduler for chunk fetches.
 *
 * Demand waiters receive their own promise so one consumer can stop waiting
 * (for example after a seek) without rejecting another consumer of the same
 * chunk. Prefetch tasks carry no waiter and may be dropped by `setFocus`.
 */
class FetchScheduler {
  constructor({
    fetch,
    concurrency = 4,
    maxConcurrency = 6,
    backgroundConcurrency = 3,
    getFillConcurrency = null,
  } = {}) {
    this.fetch = typeof fetch === 'function' ? fetch : null;
    this.maxConcurrency = Math.max(1, Number(maxConcurrency) || 6);
    this.minConcurrency = 1;
    this.currentConcurrency = Math.max(1, Math.min(this.maxConcurrency, Number(concurrency) || 4));
    this.backgroundConcurrency = Math.max(1, Number(backgroundConcurrency) || 3);
    this.getFillConcurrency = getFillConcurrency;
    this.tasks = new Map();
    this.queue = [];
    this.active = new Map();
    this.seq = 0;
    this.successStreak = 0;
    this.stats = {
      started: 0,
      succeeded: 0,
      failed: 0,
      cancelled: 0,
      peakActive: 0,
      peakBackgroundActive: 0,
    };
  }

  _createTask(key, { assetKey = '', priority = 1, run }) {
    if (typeof run !== 'function') throw new TypeError('调度任务必须提供 run 函数。');
    let task = this.tasks.get(key);
    if (task) {
      if (priority < task.priority) task.priority = priority;
      return task;
    }
    let resolveTask;
    let rejectTask;
    const promise = new Promise((resolve, reject) => {
      resolveTask = resolve;
      rejectTask = reject;
    });
    // A prefetch may legitimately have no consumer awaiting its promise.
    promise.catch(() => {});
    task = {
      key,
      assetKey,
      priority,
      seq: this.seq,
      run,
      waiters: new Set(),
      promise,
      resolveTask,
      rejectTask,
      running: false,
      cancelled: false,
    };
    this.seq += 1;
    this.tasks.set(key, task);
    this.queue.push(task);
    this._pump();
    return task;
  }

  _addWaiter(task, priority) {
    let resolveWaiter;
    let rejectWaiter;
    const promise = new Promise((resolve, reject) => {
      resolveWaiter = resolve;
      rejectWaiter = reject;
    });
    const waiter = { resolve: resolveWaiter, reject: rejectWaiter, settled: false, priority };
    task.waiters.add(waiter);
    return {
      promise,
      cancel: () => {
        if (waiter.settled) return;
        waiter.settled = true;
        task.waiters.delete(waiter);
        waiter.reject(new TaskCancelledError('等待已取消。'));
        if (!task.running && task.waiters.size === 0 && this.tasks.has(task.key)) {
          task.cancelled = true;
          this.tasks.delete(task.key);
          this.stats.cancelled += 1;
        }
      },
    };
  }

  /**
   * Schedule a chunk needed by a caller. Returned handles can be cancelled
   * independently; the underlying fetch continues while another waiter needs it.
   */
  scheduleDemand(key, options = {}) {
    const priority = options.priority ?? 0;
    const task = this._createTask(key, { ...options, priority });
    // A demand request can promote an earlier low-priority prefetch.
    const waiter = this._addWaiter(task, priority);
    this._pump();
    return waiter;
  }

  /**
   * Start a background fetch. The returned promise resolves with the task
   * result, but callers are not required to await it.
   */
  prefetch(key, options = {}) {
    const task = this._createTask(key, { ...options, priority: options.priority ?? 2 });
    task.priority = Math.min(task.priority, options.priority ?? 2);
    this._pump();
    return task.promise;
  }

  /**
   * Drop queued speculative work outside the current look-ahead window.
   * Active requests are allowed to finish; finished bytes remain useful in
   * the cache and no upstream connection is wasted.
   */
  setFocus(assetKey, keepKeys) {
    const keep = new Set(keepKeys);
    for (const task of [...this.tasks.values()]) {
      if (task.assetKey !== assetKey || task.running || task.priority < 1 || keep.has(task.key)) continue;
      if (task.waiters.size > 0) {
        // Drop the old playback boost while retaining the queued download.
        if (task.priority === 1) task.priority = Math.min(...Array.from(task.waiters, (waiter) => waiter.priority));
        continue;
      }
      task.cancelled = true;
      this.tasks.delete(task.key);
      if (task.rejectTask) task.rejectTask(new TaskCancelledError());
      this.stats.cancelled += 1;
    }
  }

  cancelQueuedAsset(assetKey) {
    let cancelled = 0;
    for (const task of [...this.tasks.values()]) {
      if (task.assetKey !== assetKey || task.running) continue;
      task.cancelled = true;
      this.tasks.delete(task.key);
      const error = new TaskCancelledError('缓存任务已暂停。');
      task.rejectTask(error);
      for (const waiter of [...task.waiters]) {
        waiter.settled = true;
        waiter.reject(error);
      }
      task.waiters.clear();
      cancelled += 1;
    }
    this.stats.cancelled += cancelled;
    return cancelled;
  }

  _activeCounts() {
    let demandActive = 0;
    let backgroundActive = 0;
    let fillActive = 0;
    for (const task of this.active.values()) {
      if (task.priority >= 2) fillActive += 1;
      if ((task.priority ?? 0) >= 1) backgroundActive += 1;
      else demandActive += 1;
    }
    return { demandActive, backgroundActive, fillActive };
  }

  _nextTask() {
    const { demandActive, backgroundActive, fillActive } = this._activeCounts();
    const desiredDemandReserve = demandActive > 0 ? 2 : 1;
    const demandReserve = Math.min(desiredDemandReserve, Math.max(0, this.currentConcurrency - 1));
    const backgroundLimit = Math.min(
      this.backgroundConcurrency,
      Math.max(1, this.currentConcurrency - demandReserve),
    );
    const fillLimit = this.getFillConcurrency?.() ?? backgroundLimit;
    let bestIndex = -1;
    for (let index = 0; index < this.queue.length; index += 1) {
      const task = this.queue[index];
      if (task.cancelled) continue;
      if ((task.priority ?? 0) >= 1 && backgroundActive >= backgroundLimit) continue;
      if (task.priority >= 2 && fillActive >= fillLimit) continue;
      if (bestIndex < 0) {
        bestIndex = index;
        continue;
      }
      const best = this.queue[bestIndex];
      if (task.priority < best.priority || (task.priority === best.priority && task.seq < best.seq)) {
        bestIndex = index;
      }
    }
    return bestIndex;
  }

  _pump() {
    while (this.active.size < this.currentConcurrency) {
      const index = this._nextTask();
      if (index < 0) break;
      const [task] = this.queue.splice(index, 1);
      if (!task || task.cancelled) continue;
      task.running = true;
      this.active.set(task.key, task);
      this.stats.started += 1;
      this.stats.peakActive = Math.max(this.stats.peakActive, this.active.size);
      const { backgroundActive } = this._activeCounts();
      this.stats.peakBackgroundActive = Math.max(this.stats.peakBackgroundActive, backgroundActive);
      this._runTask(task);
    }
  }

  _runTask(task) {
    const startedAt = Date.now();
    Promise.resolve()
      .then(() => task.run(task))
      .then((result) => {
        const elapsed = Math.max(1, Date.now() - startedAt);
        const bytes = Number(result?.bytes) || 0;
        this.active.delete(task.key);
        this.tasks.delete(task.key);
        task.running = false;
        this.stats.succeeded += 1;
        if (bytes > 0 && bytes / elapsed > 256 && elapsed < 5000 && this.queue.length > 0) {
          this.successStreak += 1;
        } else {
          this.successStreak = 0;
        }
        if (this.successStreak >= 3 && this.currentConcurrency < this.maxConcurrency) {
          this.currentConcurrency += 1;
          this.successStreak = 0;
        }
        task.resolveTask(result);
        for (const waiter of [...task.waiters]) {
          waiter.settled = true;
          waiter.resolve(result);
        }
        task.waiters.clear();
        this._pump();
      })
      .catch((error) => {
        this.active.delete(task.key);
        this.tasks.delete(task.key);
        task.running = false;
        this.stats.failed += 1;
        this.successStreak = 0;
        this.currentConcurrency = Math.max(this.minConcurrency, this.currentConcurrency - 1);
        task.rejectTask(error);
        for (const waiter of [...task.waiters]) {
          waiter.settled = true;
          waiter.reject(error);
        }
        task.waiters.clear();
        this._pump();
      });
  }

  isActiveAsset(assetKey) {
    for (const task of this.tasks.values()) {
      if (task.assetKey === assetKey) return true;
    }
    return false;
  }

  async idle() {
    while (this.active.size > 0 || this.queue.some((task) => !task.cancelled)) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
  }

  dispose() {
    for (const task of [...this.tasks.values()]) {
      task.cancelled = true;
      task.rejectTask(new TaskCancelledError('调度器已关闭。'));
      for (const waiter of task.waiters) {
        waiter.settled = true;
        waiter.reject(new TaskCancelledError('调度器已关闭。'));
      }
      task.waiters.clear();
    }
    this.tasks.clear();
    this.queue = [];
  }
}

module.exports = { FetchScheduler, TaskCancelledError };
