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

test('three background tasks use the default capacity and a seek gets the reserved slot', async () => {
  const scheduler = new FetchScheduler();
  assert.equal(scheduler.currentConcurrency, 4);
  assert.equal(scheduler.maxConcurrency, 6);
  assert.equal(scheduler.backgroundConcurrency, 3);
  const started = [];
  const releases = new Map();
  const run = (name) => async () => {
    started.push(name);
    await new Promise((resolve) => releases.set(name, resolve));
    return { bytes: 0 };
  };
  const background = ['background-1', 'background-2', 'background-3', 'background-4']
    .map((name) => scheduler.prefetch(name, { assetKey: 'asset', priority: 2, run: run(name) }));
  await tick();
  assert.deepEqual(started, ['background-1', 'background-2', 'background-3']);
  assert.equal(scheduler.stats.peakBackgroundActive, 3);

  const seek = scheduler.scheduleDemand('seek', { assetKey: 'asset', priority: 0, run: run('seek') });
  await tick();
  assert.deepEqual(started, ['background-1', 'background-2', 'background-3', 'seek']);
  assert.equal(scheduler.active.size, 4);
  releases.get('seek')();
  await seek.promise;
  assert.equal(started.includes('background-4'), false, 'the demand slot stays reserved after a seek finishes');

  releases.get('background-1')();
  await background[0];
  await tick();
  assert.deepEqual(started, ['background-1', 'background-2', 'background-3', 'seek', 'background-4']);
  for (const release of releases.values()) release();
  await Promise.all(background);
  scheduler.dispose();
});

test('active playback limits new background work so a second track has a free slot', async () => {
  const scheduler = new FetchScheduler({ concurrency: 4, maxConcurrency: 6 });
  const started = [];
  const releases = new Map();
  const run = (name) => async () => {
    started.push(name);
    await new Promise((resolve) => releases.set(name, resolve));
    return { bytes: 0 };
  };
  const primary = scheduler.scheduleDemand('primary', { assetKey: 'primary', priority: 0, run: run('primary') });
  const background = ['look-ahead-1', 'look-ahead-2', 'look-ahead-3']
    .map((name) => scheduler.prefetch(name, { assetKey: 'primary', priority: 1, run: run(name) }));
  await tick();
  assert.deepEqual(started, ['primary', 'look-ahead-1', 'look-ahead-2']);

  const secondary = scheduler.scheduleDemand('secondary', { assetKey: 'secondary', priority: 0, run: run('secondary') });
  await tick();
  assert.deepEqual(started, ['primary', 'look-ahead-1', 'look-ahead-2', 'secondary']);
  assert.equal(scheduler.active.size, 4);
  for (const release of releases.values()) release();
  await Promise.all([primary.promise, secondary.promise]);
  await tick();
  for (const release of releases.values()) release();
  await Promise.all(background);
  scheduler.dispose();
});

test('relayed playback reserves the other fetch slots from whole-file downloads', async () => {
  let streaming = true;
  const scheduler = new FetchScheduler({ getFillConcurrency: () => streaming ? 1 : undefined });
  const releases = new Map();
  const addFill = (key) => scheduler.scheduleDemand(key, {
    priority: 2,
    run: () => new Promise((resolve) => releases.set(key, resolve)),
  });
  const first = addFill('first');
  const upcoming = addFill('upcoming');
  const distant = addFill('distant');
  await tick();
  assert.deepEqual([...releases.keys()], ['first']);

  const lookahead = scheduler.prefetch('upcoming', { priority: 1, run: assert.fail });
  await tick();
  assert.deepEqual([...releases.keys()], ['first', 'upcoming']);
  streaming = false;
  releases.get('first')();
  await first.promise;
  await tick();
  assert.deepEqual([...releases.keys()], ['first', 'upcoming', 'distant']);
  releases.get('upcoming')();
  releases.get('distant')();
  await Promise.all([lookahead, upcoming.promise, distant.promise]);
  scheduler.dispose();
});

test('seeking drops the playback boost from queued download chunks outside the new window', async () => {
  const scheduler = new FetchScheduler({ concurrency: 1, maxConcurrency: 1 });
  let release;
  const playback = scheduler.scheduleDemand('playing', {
    assetKey: 'video', run: () => new Promise((resolve) => { release = resolve; }),
  });
  const order = [];
  const add = (key) => scheduler.scheduleDemand(key, { assetKey: 'video', priority: 2, run: () => order.push(key) });
  const old = add('old');
  const next = add('next');
  scheduler.prefetch('old', { assetKey: 'video', priority: 1, run: assert.fail });
  scheduler.setFocus('video', ['next']);
  scheduler.prefetch('next', { assetKey: 'video', priority: 1, run: assert.fail });
  await tick();
  release();
  await Promise.all([playback.promise, old.promise, next.promise]);
  assert.deepEqual(order, ['next', 'old']);
  scheduler.dispose();
});

test('a task failure retains adaptive slowdown and resets the success streak', async () => {
  const scheduler = new FetchScheduler({ concurrency: 4, maxConcurrency: 6 });
  scheduler.successStreak = 2;
  const waiter = scheduler.scheduleDemand('broken-chunk', {
    assetKey: 'asset',
    run: async () => { throw new Error('mock transport failure'); },
  });
  await assert.rejects(waiter.promise, /mock transport failure/);
  assert.equal(scheduler.currentConcurrency, 3);
  assert.equal(scheduler.successStreak, 0);
  assert.equal(scheduler.stats.failed, 1);
  scheduler.dispose();
});
