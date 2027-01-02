'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { AsyncSemaphore, HostLockCoordinator } = require('../src/host-lock');

function deferred() {
  let resolve;
  let reject;
  const promise = new Promise((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

test('AsyncSemaphore enforces concurrency limit, tracks counts, and releases on error or double-release', async () => {
  const sem = new AsyncSemaphore(1);
  assert.equal(sem.activeCount, 0);
  assert.equal(sem.pendingCount, 0);

  const release1 = await sem.acquire();
  assert.equal(sem.activeCount, 1);
  assert.equal(sem.pendingCount, 0);

  let secondAcquired = false;
  const p2 = sem.acquire().then((rel) => {
    secondAcquired = true;
    return rel;
  });
  assert.equal(sem.pendingCount, 1);
  assert.equal(secondAcquired, false);

  // Double-releasing first permit must not corrupt activeCount or double-grant.
  release1();
  release1();
  const release2 = await p2;
  assert.equal(secondAcquired, true);
  assert.equal(sem.activeCount, 1);
  assert.equal(sem.pendingCount, 0);
  release2();
  assert.equal(sem.activeCount, 0);

  // run() always releases in finally even when fn throws.
  await assert.rejects(() => sem.run(async () => {
    assert.equal(sem.activeCount, 1);
    throw new Error('boom');
  }), /boom/);
  assert.equal(sem.activeCount, 0);
  assert.equal(sem.pendingCount, 0);
});

test('AsyncSemaphore honors AbortSignal for queued and pre-aborted callers without leaking permits', async () => {
  const sem = new AsyncSemaphore(1);
  const preAborted = new AbortController();
  preAborted.abort();
  await assert.rejects(
    () => sem.acquire(preAborted.signal),
    (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError',
  );
  assert.equal(sem.activeCount, 0);

  const release1 = await sem.acquire();
  const ac2 = new AbortController();
  const p2 = sem.acquire(ac2.signal);
  const p3 = sem.acquire();
  assert.equal(sem.pendingCount, 2);

  ac2.abort();
  await assert.rejects(
    () => p2,
    (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError',
  );
  assert.equal(sem.pendingCount, 1);

  release1();
  const release3 = await p3;
  assert.equal(sem.activeCount, 1);
  assert.equal(sem.pendingCount, 0);
  release3();
  assert.equal(sem.activeCount, 0);
});

test('HostLockCoordinator.withLocalMediaLock serializes heavy local jobs and updates snapshot', async () => {
  const coord = new HostLockCoordinator({ localMediaConcurrency: 1 });
  const gate1 = deferred();
  const gate2 = deferred();
  const order = [];

  const job1 = coord.withLocalMediaLock(async () => {
    order.push('start-1');
    await gate1.promise;
    order.push('end-1');
    return 'one';
  }, { label: 'asr-1' });

  const job2 = coord.withLocalMediaLock(async () => {
    order.push('start-2');
    await gate2.promise;
    order.push('end-2');
    return 'two';
  }, { label: 'asr-2' });

  await new Promise((r) => setImmediate(r));
  assert.deepEqual(coord.getSnapshot(), {
    localMediaActive: 1,
    localMediaPending: 1,
    inFlightKeys: [],
  });
  assert.deepEqual(order, ['start-1']);

  gate1.resolve();
  assert.equal(await job1, 'one');
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(order, ['start-1', 'end-1', 'start-2']);

  gate2.resolve();
  assert.equal(await job2, 'two');
  assert.deepEqual(coord.getSnapshot(), {
    localMediaActive: 0,
    localMediaPending: 0,
    inFlightKeys: [],
  });
});

test('HostLockCoordinator.runSingleFlight shares work, detaches single aborted waiter, and aborts shared work only when all waiters abort', async () => {
  const coord = new HostLockCoordinator();
  const gate = deferred();
  let calls = 0;
  let sharedSignal = null;

  const acA = new AbortController();
  const acB = new AbortController();

  const pA = coord.runSingleFlight('lec-1', async (sig) => {
    calls += 1;
    sharedSignal = sig;
    await gate.promise;
    return 'shared-result';
  }, { signal: acA.signal });

  const pB = coord.runSingleFlight('lec-1', async () => {
    calls += 1;
    return 'should-not-run';
  }, { signal: acB.signal });

  assert.equal(calls, 0);
  await new Promise((r) => setImmediate(r));
  assert.equal(calls, 1);
  assert.deepEqual(coord.getSnapshot().inFlightKeys, ['lec-1']);

  // Aborting caller A must only detach A, NOT abort the underlying shared signal.
  acA.abort();
  await assert.rejects(() => pA, (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError');
  assert.equal(sharedSignal.aborted, false);

  gate.resolve();
  assert.equal(await pB, 'shared-result');
  assert.deepEqual(coord.getSnapshot().inFlightKeys, []);

  // Now verify that aborting ALL attached waiters aborts the underlying controller.
  const gate2 = deferred();
  let sharedSignal2 = null;
  const ac1 = new AbortController();
  const ac2 = new AbortController();
  const w1 = coord.runSingleFlight('lec-2', async (sig) => {
    sharedSignal2 = sig;
    await gate2.promise;
    if (sig.aborted) {
      throw Object.assign(new Error('cancelled'), { code: 'AI_CANCELLED' });
    }
    return 'done';
  }, { signal: ac1.signal });
  const w2 = coord.runSingleFlight('lec-2', async () => 'dup', { signal: ac2.signal });

  await new Promise((r) => setImmediate(r));
  ac1.abort();
  await assert.rejects(() => w1, (err) => err.code === 'AI_CANCELLED');
  assert.equal(sharedSignal2.aborted, false);

  ac2.abort();
  await assert.rejects(() => w2, (err) => err.code === 'AI_CANCELLED');
  assert.equal(sharedSignal2.aborted, true);

  gate2.resolve();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(coord.getSnapshot().inFlightKeys, []);
});

test('HostLockCoordinator.runSingleFlight with force waits for in-flight run to finish and honors abort while waiting', async () => {
  const coord = new HostLockCoordinator();
  const gate1 = deferred();
  const events = [];

  const first = coord.runSingleFlight('lec-force', async () => {
    events.push('first-start');
    await gate1.promise;
    events.push('first-end');
    return 'first';
  });

  // A forced caller that aborts while waiting must reject without cancelling the in-flight run.
  const acCancel = new AbortController();
  const cancelledForce = coord.runSingleFlight('lec-force', async () => {
    events.push('cancelled-force-should-not-run');
    return 'never';
  }, { force: true, signal: acCancel.signal });

  const forced = coord.runSingleFlight('lec-force', async () => {
    events.push('forced-start');
    return 'forced';
  }, { force: true });

  await new Promise((r) => setImmediate(r));
  assert.deepEqual(events, ['first-start']);

  acCancel.abort();
  await assert.rejects(() => cancelledForce, (err) => err.code === 'AI_CANCELLED' && err.name === 'AbortError');
  assert.deepEqual(events, ['first-start']);

  gate1.resolve();
  assert.equal(await first, 'first');
  assert.equal(await forced, 'forced');
  assert.deepEqual(events, ['first-start', 'first-end', 'forced-start']);
  assert.deepEqual(coord.getSnapshot().inFlightKeys, []);
});
