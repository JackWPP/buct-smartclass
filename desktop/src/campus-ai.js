'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NetworkError } = require('./core');

const KINDS = new Set(['transcribe', 'summarize', 'knowledge']);
const MAX_IMAGE = 16 * 1024 * 1024;
const OUTPUT_NAME = /^[a-f0-9]{32}$/;
const IMAGE = /^[a-zA-Z0-9:_-]{1,96}\.(?:png|jpeg|jpg|webp)$/i;

function error(message, code = 'CAMPUS_AI_INPUT') {
  return new NetworkError(message, code);
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/(?:^path$|path$|url$|uri$|^token$|cookie|apikey|^signature$)/i.test(key))
      .map(([key, item]) => [key, sanitize(item)]));
  }
  if (typeof value === 'string') return value.replace(/https?:\/\/[^\s<>()]+\?[^\s<>()]+|file:\/\/[^\s<>()]+/gi, '[已隐藏的链接]');
  return value;
}

function claim(scope, submitId) {
  if (!/^[a-f0-9]{32}$/.test(scope || '')) throw error('校园主机会话不可用。', 'CAMPUS_AI_UNAVAILABLE');
  if (!/^[\da-f-]{36}$/i.test(submitId || '')) throw error('任务编号无效。');
  return createHash('sha256').update(scope).update(':').update(submitId).digest('hex').slice(0, 32);
}

function normalize(input) {
  if (!KINDS.has(input?.kind) || !Array.isArray(input.lectureIds)
      || !input.lectureIds.length || input.lectureIds.length > 300
      || input.lectureIds.some(id => typeof id !== 'string' || !/^[\da-f-]{32,36}$/i.test(id))) {
    throw error('请选择可由校园主机访问的智慧课堂录播。');
  }
  const scopeType = ['meeting', 'session', 'day', 'week', 'unit', 'course'].includes(input.scopeType) ? input.scopeType : 'meeting';
  return {
    kind: input.kind, lectureIds: [...new Set(input.lectureIds)],
    name: { transcribe: '录播转写', summarize: '录播与课次摘要', knowledge: '知识库综合生成' }[input.kind],
    scopeType,
    scopeKey: typeof input.scopeKey === 'string' ? input.scopeKey.slice(0, 120) : '',
    semesterStartDate: /^\d{4}-\d{2}-\d{2}$/.test(input.semesterStartDate || '') ? input.semesterStartDate : undefined,
    force: input.force === true,
  };
}

function snapshot(row) {
  return { id: row.id, state: row.state, progress: row.progress, stage: row.stage,
    kind: row.payload.kind, name: row.payload.name, lectureIds: row.payload.lectureIds, error: row.error };
}

class CampusAiHost {
  constructor({ repository, root, authorize, execute }) {
    this.repository = repository;
    this.root = path.join(root, 'campus-ai-results');
    this.authorize = authorize;
    this.execute = execute;
    this.active = null;
    this.closed = false;
  }

  async submit(scope, { submitId, ...input }) {
    const id = claim(scope, submitId);
    const existing = await this.repository.getAiJob(id);
    if (existing) return snapshot(existing);
    const args = normalize(input);
    await this.authorize(args.lectureIds);
    let row;
    try {
      row = await this.repository.createAiJob({ id, kind: 'campus-ai-host', subjectId: scope, payload: args });
    } catch (failure) {
      row = await this.repository.getAiJob(id);
      if (!row) throw failure;
    }
    this.tick(scope);
    return snapshot(row);
  }

  async own(scope, id) {
    const row = OUTPUT_NAME.test(id || '') ? await this.repository.getAiJob(id) : null;
    if (!scope || row?.kind !== 'campus-ai-host' || row.subjectId !== scope) {
      throw error('找不到此配对的任务。', 'CAMPUS_AI_NOT_FOUND');
    }
    return row;
  }

  async status(scope, id) { return snapshot(await this.own(scope, id)); }

  async cancel(scope, id) {
    const row = await this.own(scope, id);
    if (!['queued', 'running'].includes(row.state)) return snapshot(row);
    if (this.active?.id === id) this.active.controller.abort();
    return snapshot(await this.repository.updateAiJob(id, { state: 'cancelled' }));
  }

  tick(scope) {
    if (this.closed || this.active || !scope) return;
    const active = { id: null, scope, controller: new AbortController() };
    this.active = active;
    active.promise = this.run(active).catch(() => {}).finally(() => {
      if (this.active === active) this.active = null;
    });
  }

  async run(active) {
    const { scope, controller } = active;
    const { signal } = controller;
    const jobs = await this.repository.listAiJobs({ subjectId: scope });
    const job = jobs.reverse().find(row => row.kind === 'campus-ai-host' && row.state === 'queued');
    if (!job || signal.aborted) return;
    active.id = job.id;
    let progress = 0;
    let lastUpdate = 0;
    const update = (value, stage) => {
      if (signal.aborted || Date.now() - lastUpdate < 500) return;
      lastUpdate = Date.now();
      progress = Math.max(progress, Math.min(0.97, Number(value) || 0));
      this.repository.updateAiJob(job.id, { progress, stage }).catch(() => {});
    };
    await this.repository.updateAiJob(job.id, { state: 'running' });
    try {
      await this.authorize(job.payload.lectureIds);
      const result = await this.execute(job.payload, signal, update);
      signal.throwIfAborted();
      const output = path.join(this.root, job.id);
      await fs.mkdir(output, { recursive: true, mode: 0o700 });
      const files = [];
      for (const [name, source] of result.files) {
        if (!IMAGE.test(name)) continue;
        const image = await fs.readFile(source);
        if (image.length > MAX_IMAGE) throw new Error('Attachment too large');
        await fs.writeFile(path.join(output, name), image, { mode: 0o600 });
        files.push(name);
      }
      const manifest = { ...sanitize(result.payload), files };
      await fs.writeFile(path.join(output, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 });
      signal.throwIfAborted();
      await this.repository.updateAiJob(job.id, { state: 'complete', progress: 1, stage: 'complete' });
    } catch {
      await this.repository.updateAiJob(job.id, {
        state: signal.aborted ? 'cancelled' : 'failed',
        error: signal.aborted ? null : '校园端生成失败，请在校园电脑检查模型或录播状态。',
      });
    }
  }

  async result(scope, id, file = null) {
    const row = await this.own(scope, id);
    if (row.state !== 'complete') throw error('成果尚未就绪。', 'CAMPUS_AI_NOT_FOUND');
    const folder = path.join(this.root, id);
    const manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
    if (file === null) return manifest;
    if (!IMAGE.test(file) || !manifest.files.includes(file)) throw error('找不到此证据附件。', 'CAMPUS_AI_NOT_FOUND');
    return (await fs.readFile(path.join(folder, file))).toString('base64');
  }

  async stop() {
    this.closed = true;
    this.active?.controller.abort();
    await this.active?.promise;
  }
}

class CampusAiClient {
  constructor({ repository, root, getRelay, importResult, onUpdate }) {
    this.repository = repository;
    this.root = path.join(root, 'campus-ai-imports');
    this.getRelay = getRelay;
    this.importResult = importResult;
    this.onUpdate = onUpdate;
    this.syncing = null;
  }

  async submit(input) {
    normalize(input);
    const relay = this.getRelay();
    if (!relay?.shared) throw error('请先连接校园主机。', 'CAMPUS_AI_UNAVAILABLE');
    const row = await this.repository.createAiJob({
      id: randomUUID(), kind: 'campus-ai-client', payload: { ...normalize(input), remoteId: null },
    });
    try {
      const remote = await relay.call('ai-submit', { ...row.payload, submitId: row.id }, 60000);
      return this.update(row, remote);
    } catch (failure) {
      if (failure.code === 'CAMPUS_AI_INPUT' || failure.code === 'AUTH_REQUIRED' || failure.code === 'CAMPUS_AI_UNAVAILABLE') {
        await this.repository.updateAiJob(row.id, { state: 'rejected' });
        throw failure;
      }
      this.onUpdate(row);
      return row; // The next sync retries with the original submission ID.
    }
  }

  async list() {
    return (await this.repository.listAiJobs()).filter(row => row.kind === 'campus-ai-client' && row.state !== 'rejected')
      .map(snapshot);
  }

  async cancel(id) {
    const row = await this.repository.getAiJob(id);
    if (row?.kind !== 'campus-ai-client' || !['queued', 'running'].includes(row.state)) return;
    await this.repository.updateAiJob(row.id, { stage: 'cancelling' });
    return this.sync();
  }

  async update(row, remote, patch = {}) {
    const next = await this.repository.updateAiJob(row.id, {
      state: remote.state, progress: remote.progress, stage: remote.stage, error: remote.error,
      payload: { ...row.payload, remoteId: remote.id },
      ...patch,
    });
    this.onUpdate(next);
    return next;
  }

  sync() {
    if (this.syncing) return this.syncing;
    const relay = this.getRelay();
    if (!relay?.state?.scope) return;
    this.syncing = this.refresh(relay).finally(() => { this.syncing = null; });
    return this.syncing;
  }

  async refresh(relay) {
    const rows = await this.repository.listAiJobs();
    for (const row of rows.filter(row => row.kind === 'campus-ai-client' && ['queued', 'running'].includes(row.state))) {
      if (this.getRelay() !== relay) return;
      try {
        const remote = row.payload.remoteId
          ? await relay.call(row.stage === 'cancelling' ? 'ai-cancel' : 'ai-status', { id: row.payload.remoteId })
          : await relay.call('ai-submit', { ...row.payload, submitId: row.id });
        if (row.stage === 'cancelling' && !row.payload.remoteId) {
          await this.update(row, remote, { stage: 'cancelling' });
          continue;
        }
        if (remote.state === 'complete') {
          if (!OUTPUT_NAME.test(remote.id)) throw error('成果编号无效。', 'CAMPUS_AI_NOT_FOUND');
          await this.update(row, remote, { state: 'running', stage: 'syncing' });
          const bundle = await relay.call('ai-result', { id: remote.id });
          const folder = path.join(this.root, remote.id);
          const files = new Map();
          await fs.mkdir(folder, { recursive: true, mode: 0o700 });
          for (const name of bundle.files) {
            if (!IMAGE.test(name)) throw new Error('Invalid remote attachment');
            const file = path.join(folder, name);
            const data = await relay.call('ai-result', { id: remote.id, file });
            const bytes = Buffer.from(data, 'base64');
            if (bytes.length > MAX_IMAGE) throw new Error('Attachment too large');
            await fs.writeFile(file, bytes, { mode: 0o600 });
            files.set(name, file);
          }
          if (this.getRelay() !== relay) return;
          await this.importResult(bundle, files, row.id);
        }
        await this.update(row, remote);
      } catch (failure) {
        if (['CAMPUS_AI_INPUT', 'CAMPUS_AI_NOT_FOUND'].includes(failure.code)) {
          const next = await this.repository.updateAiJob(row.id, { state: 'failed', error: failure.message });
          this.onUpdate(next);
        }
        // Transport loss leaves the row pending so a reconnect retries the same operation.
      }
    }
  }
}

module.exports = { CampusAiHost, CampusAiClient };
