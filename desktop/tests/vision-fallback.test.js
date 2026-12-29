'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { SummaryService } = require('../src/summarize');

function harness() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-vision-fallback-'));
  const frames = Array.from({ length: 4 }, (_, index) => {
    const filePath = path.join(root, `frame-${index}.jpg`);
    fs.writeFileSync(filePath, Buffer.from([index + 1]));
    return { id: `F00${index + 1}`, time: index * 150, path: filePath };
  });
  const service = new SummaryService({ dataDir: root, ffmpegPath: 'fake', getApiKey: () => '' });
  service.saveSettings({ visionProvider: 'openai-compatible', visionBaseUrl: 'http://127.0.0.1:3210/v1', visionModel: 'mock' });
  return { root, frames, service };
}

test('truncated vision batches split and cache individual frames without duplicate calls', async () => {
  const { root, frames, service } = harness();
  const sizes = [];
  service._chat = async (messages, options) => {
    const count = messages[1].content.filter((part) => part.type === 'image_url').length;
    sizes.push(count);
    if (count > 1 || options.maxTokens < 3000) {
      const error = new Error('truncated');
      error.code = 'AI_OUTPUT_TRUNCATED';
      throw error;
    }
    return '课件标题与定义';
  };
  try {
    const notes = await service._describeFrames(frames, { title: '测试课程' }, null, null, root);
    assert.equal(notes.length, 1);
    assert.ok(sizes.includes(4));
    assert.ok(sizes.filter((size) => size === 1).length >= 5);
    assert.match(notes[0], /F001/);
    assert.match(notes[0], /课件标题与定义/);
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'vision-notes.json'), 'utf8'));
    assert.equal(Object.keys(persisted.partialNotes).length, 4);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('partial vision results resume only the unfinished frame', async () => {
  const { root, frames, service } = harness();
  service._chat = async (messages) => {
    const text = messages[1].content[0].text;
    const error = new Error('truncated');
    error.code = 'AI_OUTPUT_TRUNCATED';
    if (messages[1].content.length > 2 || text.includes('F004')) throw error;
    return '已完成画面';
  };
  try {
    await assert.rejects(service._describeFrames(frames, { title: '测试课程' }, null, null, root), /truncated/);
    const persisted = JSON.parse(fs.readFileSync(path.join(root, 'vision-notes.json'), 'utf8'));
    assert.deepEqual(Object.keys(persisted.partialNotes).sort(), ['F001', 'F002', 'F003']);
    const resumed = new SummaryService({ dataDir: root, ffmpegPath: 'fake', getApiKey: () => '' });
    resumed.saveSettings({ visionProvider: 'openai-compatible', visionBaseUrl: 'http://127.0.0.1:3210/v1', visionModel: 'mock' });
    const prompts = [];
    resumed._chat = async (messages) => {
      prompts.push(messages[1].content[0].text);
      return '最后一张画面';
    };
    const notes = await resumed._describeFrames(frames, { title: '测试课程' }, null, null, root);
    assert.equal(prompts.length, 1);
    assert.ok(prompts[0].includes('F004'));
    assert.ok(!prompts.some((text) => /F001|F002|F003/.test(text)));
    assert.match(notes[0], /最后一张画面/);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
