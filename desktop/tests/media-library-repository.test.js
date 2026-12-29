'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');

const { createContentRepository } = require('../src/content-repository');
const { MediaLibrary } = require('../src/media-library');

test('MediaLibrary hydrates from SQLite and queues targeted writes instead of rewriting JSON', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'buct-library-repo-'));
  const repo = await createContentRepository({ dataDir: path.join(root, 'data') });
  try {
    await repo.replaceCatalog([{ NewID: 'n1', Title: '第一讲', CourseName: '概率论', Teachers: '姜老师' }]);
    await repo.addTag({ scopeType: 'lecture', scopeId: 'n1', tag: '已存在' });
    await repo.updatePlayback({ lectureId: 'n1', assetKey: 'default', positionMs: 5000, durationMs: 10000, playbackRate: 1.5 });
    const library = new MediaLibrary({
      dataDir: path.join(root, 'data'),
      cacheDir: path.join(root, 'cache'),
      repository: repo,
      getFavorites: () => [],
    });
    await library.hydrate();
    assert.equal(library.getCatalog()[0].Title, '第一讲');
    assert.deepEqual(library.getTags('n1'), ['已存在']);
    assert.equal(library.getPlayback('n1').position, 5);

    library.recordCourse({ NewID: 'n1', CourseName: '概率论', Title: '更新后的第一讲', Extra: 'drop' });
    library.addTag('n1', '新标签');
    library.updatePlayback({ newId: 'n1', position: 8, duration: 10, playbackRate: 2, completed: false });
    library.setCatalog([{ NewID: 'n2', Title: '第二讲', CourseName: '线性代数', Teachers: '崔老师' }]);
    await library.flush();
    assert.equal((await repo.getCourse('n1')).Title, '更新后的第一讲');
    assert.deepEqual(await repo.listTags('lecture', 'n1'), ['已存在', '新标签']);
    assert.equal((await repo.getPlayback({ lectureId: 'n1' })).positionMs, 8000);
    assert.equal((await repo.getPlayback({ lectureId: 'n1' })).playbackRate, 2);
    assert.equal((await repo.getCatalog())[0].NewID, 'n2');
  } finally {
    await repo.close();
    await fsp.rm(root, { recursive: true, force: true });
  }
});
