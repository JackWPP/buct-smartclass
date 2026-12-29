'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { createUpstreamFixture, createTestPayload } = require('./helpers/upstream-fixture');

function bytesFor(buffer) {
  return Buffer.from(buffer);
}

test('fixture serves exact byte ranges and counts only bytes actually sent', async () => {
  const upstream = await createUpstreamFixture({ size: 128 * 1024 });
  try {
    const response = await fetch(upstream.url('/range'), { headers: { Range: 'bytes=100-1099' } });
    assert.equal(response.status, 206);
    assert.equal(response.headers.get('content-range'), `bytes 100-1099/${128 * 1024}`);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, 1000);
    assert.deepEqual(body, upstream.fixture.payload.subarray(100, 1100));
    assert.equal(upstream.fixture.bytesSent, 1000);
  } finally {
    await upstream.close();
  }
});

test('no-range fixture returns the whole body with 200 even when Range is requested', async () => {
  const upstream = await createUpstreamFixture({ size: 32 * 1024 });
  try {
    const response = await fetch(upstream.url('/no-range?chunk=4096'), { headers: { Range: 'bytes=1000-1999' } });
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('content-range'), null);
    const body = Buffer.from(await response.arrayBuffer());
    assert.equal(body.length, 32 * 1024);
    assert.equal(upstream.fixture.bytesSent, 32 * 1024);
  } finally {
    await upstream.close();
  }
});

test('drop fixture cuts the first response and allows a later Range request to recover', async () => {
  const upstream = await createUpstreamFixture({ size: 64 * 1024 });
  try {
    let failed = false;
    try {
      const response = await fetch(upstream.url('/drop?after=2000'));
      await response.arrayBuffer();
    } catch {
      failed = true;
    }
    assert.equal(failed, true);
    assert.equal(upstream.fixture.abortedResponses, 1);
    assert.equal(upstream.fixture.bytesSent, 2000);
    const retry = await fetch(upstream.url('/drop'), { headers: { Range: 'bytes=2000-' } });
    assert.equal(retry.status, 206);
    const tail = Buffer.from(await retry.arrayBuffer());
    assert.deepEqual(tail, upstream.fixture.payload.subarray(2000));
  } finally {
    await upstream.close();
  }
});

test('expire fixture can be toggled to emulate a refreshed signed URL', async () => {
  const upstream = await createUpstreamFixture({ size: 4096, expired: true });
  try {
    assert.equal((await fetch(upstream.url('/expire'))).status, 403);
    upstream.fixture.expired = false;
    assert.equal((await fetch(upstream.url('/expire'))).status, 200);
  } finally {
    await upstream.close();
  }
});

test('test payload is deterministic across calls', () => {
  assert.deepEqual(createTestPayload(2048, 'seed'), bytesFor(createTestPayload(2048, 'seed')));
  assert.notDeepEqual(createTestPayload(2048, 'seed'), createTestPayload(2048, 'other'));
});
