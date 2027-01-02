'use strict';

const path = require('node:path');
const { Worker } = require('node:worker_threads');

class ContentRepository {
  constructor({ dataDir } = {}) {
    if (!dataDir) throw new Error('内容仓库缺少数据目录。');
    this.dataDir = path.resolve(dataDir);
    const workerPath = path.join(__dirname, 'content-repository-worker.js')
      .replace(`${path.sep}app.asar${path.sep}`, `${path.sep}app.asar.unpacked${path.sep}`);
    this.worker = new Worker(workerPath, {
      workerData: { dataDir: this.dataDir },
    });
    this.pending = new Map();
    this.sequence = 0;
    this.closed = false;
    this.ready = new Promise((resolve, reject) => {
      let settled = false;
      const onMessage = (message) => {
        if (message?.type === 'ready' && !settled) {
          settled = true;
          this.worker.off('message', onMessage);
          resolve(this);
        }
      };
      const onError = (error) => {
        if (!settled) {
          settled = true;
          reject(error);
        }
      };
      this.worker.on('message', onMessage);
      this.worker.once('error', onError);
      this.worker.once('exit', (code) => {
        if (!settled) {
          settled = true;
          reject(new Error(`内容仓库 worker 启动失败（退出码 ${code}）。`));
        }
      });
    });
    this.worker.on('message', (message) => this._onMessage(message));
    this.worker.on('error', (error) => this._rejectAll(error));
    this.worker.on('exit', (code) => {
      this.closed = true;
      this._rejectAll(new Error(`内容仓库 worker 已退出（退出码 ${code}）。`));
    });
  }

  _onMessage(message) {
    if (!message || message.type !== 'result') return;
    const pending = this.pending.get(message.id);
    if (!pending) return;
    this.pending.delete(message.id);
    if (message.ok) pending.resolve(message.value);
    else {
      const error = new Error(message.error?.message || '内容仓库操作失败。');
      error.code = message.error?.code || 'REPOSITORY_ERROR';
      if (message.error?.stack) error.stack = message.error.stack;
      pending.reject(error);
    }
  }

  _rejectAll(error) {
    for (const pending of this.pending.values()) pending.reject(error);
    this.pending.clear();
  }

  _call(method, ...args) {
    if (this.closed) return Promise.reject(new Error('内容仓库已关闭。'));
    this.sequence += 1;
    const id = this.sequence;
    return new Promise((resolve, reject) => {
      this.pending.set(id, { resolve, reject });
      this.worker.postMessage({ type: 'call', id, method, args });
    });
  }

  async close() {
    if (this.closed) return;
    try {
      await this._call('close');
    } catch {
      // The worker may already have exited.
    }
    this.closed = true;
    try { await this.worker.terminate(); } catch { /* ignore */ }
  }
}

const METHODS = [
  'listTags', 'listAllTags', 'addTag', 'removeTag',
  'listFavorites', 'toggleFavorite',
  'replaceCatalog', 'getCatalog', 'upsertCourse', 'getCourse', 'getCourseMap',
  'getPlayback', 'updatePlayback',
  'listNotebook', 'listNotes', 'createNote', 'updateNote', 'deleteNote',
  'listScreenshots', 'getScreenshot', 'addScreenshot', 'deleteScreenshot',
  'upsertMediaAsset', 'getMediaAsset', 'listMediaAssets', 'setMediaAssetState',
  'markChunkComplete', 'listCompletedChunks', 'removeMediaAsset', 'listResumableMediaAssets',
  'updateMediaAssetRetention',
  'createAiJob', 'updateAiJob', 'transitionAiJob', 'getAiJob', 'listAiJobs', 'recoverStaleAiJobs',
  'createPipelineJob', 'updatePipelineJob', 'getPipelineJob', 'listPipelineJobs', 'deletePipelineJob',
  'upsertPipelineJobItem', 'listPipelineJobItems', 'updatePipelineJobItem', 'recoverStalePipelineJobs',
  'putAiState', 'getAiState', 'deleteAiState', 'listAiStates', 'listAiTombstones',
  'putKnowledgeDoc', 'getKnowledgeDoc', 'listKnowledgeDocs', 'searchKnowledgeDocs', 'deleteKnowledgeDoc',
  'getLibrarySnapshot',
];

for (const method of METHODS) {
  ContentRepository.prototype[method] = function callRepository(...args) {
    return this._call(method, ...args);
  };
}

async function createContentRepository(options = {}) {
  const repository = new ContentRepository(options);
  let timer;
  try {
    await Promise.race([
      repository.ready,
      new Promise((_, reject) => {
        timer = setTimeout(() => reject(new Error('内容仓库初始化超时（30 秒）。请检查数据目录和安全软件拦截记录。')), 30000);
      }),
    ]);
    return repository;
  } catch (error) {
    repository.closed = true;
    try { await repository.worker.terminate(); } catch { /* ignore */ }
    throw error;
  } finally {
    clearTimeout(timer);
  }
}

module.exports = { ContentRepository, createContentRepository, METHODS };
