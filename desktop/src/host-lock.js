'use strict';

function createLockCancelledError(message = '已取消等待执行锁。') {
  return Object.assign(new Error(message), {
    code: 'AI_CANCELLED',
    name: 'AbortError',
  });
}

function waitForSettlement(promise, signal) {
  if (signal?.aborted) return Promise.reject(createLockCancelledError());
  return new Promise((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      reject(createLockCancelledError());
    };
    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    const done = () => {
      if (settled) return;
      settled = true;
      signal?.removeEventListener('abort', onAbort);
      resolve();
    };
    Promise.resolve(promise).then(done, done);
  });
}

class AsyncSemaphore {
  constructor(limit = 1) {
    this.limit = Math.max(1, Math.trunc(Number(limit) || 1));
    this._active = 0;
    this._queue = [];
  }

  get activeCount() {
    return this._active;
  }

  get pendingCount() {
    return this._queue.length;
  }

  _makeReleaser() {
    let released = false;
    return () => {
      if (released) return;
      released = true;
      this._release();
    };
  }

  _release() {
    while (this._queue.length > 0) {
      const waiter = this._queue.shift();
      if (waiter.settled) continue;
      waiter.settled = true;
      waiter.signal?.removeEventListener('abort', waiter.onAbort);
      waiter.resolve(this._makeReleaser());
      return;
    }
    this._active = Math.max(0, this._active - 1);
  }

  acquire(signal = null) {
    if (signal?.aborted) {
      return Promise.reject(createLockCancelledError());
    }
    if (this._active < this.limit) {
      this._active += 1;
      return Promise.resolve(this._makeReleaser());
    }
    return new Promise((resolve, reject) => {
      const waiter = {
        resolve,
        reject,
        signal,
        settled: false,
        onAbort: null,
      };
      const onAbort = () => {
        if (waiter.settled) return;
        waiter.settled = true;
        const index = this._queue.indexOf(waiter);
        if (index >= 0) this._queue.splice(index, 1);
        reject(createLockCancelledError());
      };
      waiter.onAbort = onAbort;
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      this._queue.push(waiter);
    });
  }

  async run(fn, signal = null) {
    const release = await this.acquire(signal);
    try {
      return await fn();
    } finally {
      release();
    }
  }
}

class HostLockCoordinator {
  constructor({ localMediaConcurrency = 1 } = {}) {
    this.localMediaSemaphore = new AsyncSemaphore(localMediaConcurrency);
    this._inFlight = new Map();
  }

  async withLocalMediaLock(fn, { signal = null, label = '' } = {}) {
    void label;
    return this.localMediaSemaphore.run(() => fn(), signal);
  }

  _attachToEntry(entry, signal = null) {
    if (signal?.aborted) {
      return Promise.reject(createLockCancelledError());
    }
    entry.waiters += 1;
    return new Promise((resolve, reject) => {
      let settled = false;
      const onAbort = () => {
        if (settled) return;
        settled = true;
        entry.waiters = Math.max(0, entry.waiters - 1);
        if (entry.waiters === 0 && !entry.controller.signal.aborted) {
          entry.controller.abort();
        }
        reject(createLockCancelledError());
      };
      if (signal) {
        signal.addEventListener('abort', onAbort, { once: true });
      }
      entry.promise.then(
        (value) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          entry.waiters = Math.max(0, entry.waiters - 1);
          resolve(value);
        },
        (error) => {
          if (settled) return;
          settled = true;
          signal?.removeEventListener('abort', onAbort);
          entry.waiters = Math.max(0, entry.waiters - 1);
          reject(error);
        },
      );
    });
  }

  async runSingleFlight(key, fn, { force = false, signal = null } = {}) {
    const flightKey = String(key || '');
    if (!flightKey) throw new Error('runSingleFlight 缺少有效的 key。');

    while (this._inFlight.has(flightKey)) {
      const existing = this._inFlight.get(flightKey);
      if (!force && !existing.controller.signal.aborted) {
        return this._attachToEntry(existing, signal);
      }
      if (signal?.aborted) throw createLockCancelledError();
      await waitForSettlement(existing.promise, signal);
    }

    if (signal?.aborted) throw createLockCancelledError();

    const controller = new AbortController();
    const entry = {
      key: flightKey,
      controller,
      waiters: 0,
      promise: null,
    };
    const workPromise = Promise.resolve()
      .then(() => fn(controller.signal))
      .finally(() => {
        if (this._inFlight.get(flightKey) === entry) {
          this._inFlight.delete(flightKey);
        }
      });
    // Prevent unhandled rejection when all callers abort and detach before the work finishes.
    workPromise.catch(() => {});
    entry.promise = workPromise;
    this._inFlight.set(flightKey, entry);

    return this._attachToEntry(entry, signal);
  }

  getSnapshot() {
    return {
      localMediaActive: this.localMediaSemaphore.activeCount,
      localMediaPending: this.localMediaSemaphore.pendingCount,
      inFlightKeys: [...this._inFlight.keys()],
    };
  }
}

module.exports = {
  AsyncSemaphore,
  HostLockCoordinator,
  createLockCancelledError,
};
