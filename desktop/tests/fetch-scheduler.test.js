'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { FetchScheduler, TaskCancelledError } = require('../src/fetch-scheduler');

function tick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('demand work jumps ahead of queued prefetch and shares one underlying fetch', async () => {
  const started = [];
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const scheduler = new FetchScheduler({ concurrency: 1, maxConcurrency: 1, backgroundConcurrency: 1 });
  const run = (name) => async () => {
    started.push(name);
    await gate;
    return { bytes: 1024 };
  };
  const low = scheduler.prefetch('low', { assetKey: 'a', priority: 2, run: run('low') });
  const highOne = scheduler.scheduleDemand('high', { assetKey: 'a', priority: 0, run: run('high') });
  const highTwo = scheduler.scheduleDemand('high', { assetKey: 'a', priority: 0, run: run('high') });
  await tick();
  assert.deepEqual(started, ['low']);
  release();
  await low;
  const result = await Promise.all([highOne.promise, highTwo.promise]);
  assert.deepEqual(result.map((item) => item.bytes), [1024, 1024]);
  assert.equal(started.filter((name) => name === 'high').length, 1);
  assert.deepEqual(started, ['low', 'high']);
  scheduler.dispose();
});

test('cancelling one waiter does not reject another waiter for the same chunk', async () => {
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  let runs = 0;
  const scheduler = new FetchScheduler({ concurrency: 1, maxConcurrency: 1 });
  const run = async () => {
    runs += 1;
    await gate;
    return { bytes: 99 };
  };
  const one = scheduler.scheduleDemand('chunk', { assetKey: 'a', run });
  const two = scheduler.scheduleDemand('chunk', { assetKey: 'a', run });
  one.cancel();
  await assert.rejects(one.promise, (error) => error instanceof TaskCancelledError);
  release();
  assert.deepEqual(await two.promise, { bytes: 99 });
  assert.equal(runs, 1);
  scheduler.dispose();
});

test('setFocus drops queued speculative chunks outside the window but preserves demand', async () => {
  const started = [];
  const blockers = [];
  const scheduler = new FetchScheduler({ concurrency: 1, maxConcurrency: 1 });
  const run = (name) => async () => {
    started.push(name);
    await new Promise((resolve) => blockers.push(resolve));
    return { bytes: 1 };
  };
  const first = scheduler.scheduleDemand('blocker', { assetKey: 'a', run: run('blocker') });
  await tick();
  const oldPrefetch = scheduler.prefetch('a:old', { assetKey: 'a', priority: 1, run: run('old') });
  const keptPrefetch = scheduler.prefetch('a:kept', { assetKey: 'a', priority: 1, run: run('kept') });
  const demand = scheduler.scheduleDemand('a:demand', { assetKey: 'a', priority: 0, run: run('demand') });
  scheduler.setFocus('a', ['a:kept', 'a:demand']);
  await assert.rejects(oldPrefetch, (error) => error instanceof TaskCancelledError);
  assert.equal(started.includes('old'), false);
  blockers.shift()();
  await first.promise;
  await tick();
  blockers.shift()();
  assert.deepEqual(await demand.promise, { bytes: 1 });
  await tick();
  blockers.shift()();
  await keptPrefetch;
  assert.deepEqual(started, ['blocker', 'demand', 'kept']);
  scheduler.dispose();
});

test('scheduler reports active work per asset and rejects waiters on dispose', async () => {
  const scheduler = new FetchScheduler({ concurrency: 1, maxConcurrency: 1 });
  let release;
  const gate = new Promise((resolve) => { release = resolve; });
  const waiter = scheduler.scheduleDemand('one', {
    assetKey: 'asset-1',
    run: async () => { await gate; return { bytes: 1 }; },
  });
  const second = scheduler.scheduleDemand('two', {
    assetKey: 'asset-2',
    run: async () => ({ bytes: 1 }),
  });
  await tick();
  assert.equal(scheduler.isActiveAsset('asset-1'), true);
  assert.equal(scheduler.isActiveAsset('asset-2'), true);
  scheduler.dispose();
  await assert.rejects(waiter.promise, (error) => error instanceof TaskCancelledError);
  await assert.rejects(second.promise, (error) => error instanceof TaskCancelledError);
  release();
});
