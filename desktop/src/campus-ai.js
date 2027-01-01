'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NetworkError } = require('./core');

const KINDS = new Set(['transcribe', 'summarize', 'knowledge']);
const MAX_IMAGE = 16 * 1024 * 1024;
const OUTPUT_NAME = /^[a-f0-9]{32}$/;
const IMAGE = /^[a-zA-Z0-9:_-]{1,96}\.(?:png|jpeg|jpg|webp)$/i;
const ACTIVE = new Set(['queued', 'running']);
const UNAVAILABLE = new Set(['CAMPUS_AI_INPUT', 'CAMPUS_AI_UNAVAILABLE', 'AUTH_REQUIRED']);
const HOST_FAILURES = {
  ASR_MODEL_MISSING: '校园主机缺少转写模型，请在校园主机的 AI 设置中安装或选择模型。',
  CAMPUS_AI_TRANSCRIPT: '校园主机未生成完整转写，请检查主机的转写模型后重试。',
  CAMPUS_AI_INPUT: '校园主机已无法访问这些录播。',
  AUTH_REQUIRED: '校园主机的登录已过期，请重新扫码。',
};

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
  if (!/^[a-f0-9]{32}$/.test(scope || '')) throw error('校园主机需要重新扫码。', 'AUTH_REQUIRED');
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
    trackMode: ['auto', 'VGA'].includes(input.trackMode) ? input.trackMode : undefined,
    streamNoCache: input.streamNoCache !== false,
    scopeType,
    scopeKey: typeof input.scopeKey === 'string' ? input.scopeKey.slice(0, 120) : '',
    semesterStartDate: /^\d{4}-\d{2}-\d{2}$/.test(input.semesterStartDate || '') ? input.semesterStartDate : undefined,
    force: input.force === true,
  };
}

function snapshot(row) {
  return { id: row.id, state: row.state, progress: row.progress, stage: row.stage,
    kind: row.payload.kind, name: row.payload.name, lectureIds: row.payload.lectureIds, error: row.error,
    retryable: row.kind === 'campus-ai-client' && Boolean(row.payload.remoteId) &&
      ((row.state === 'failed' && row.stage === 'import-error') || (row.state === 'complete' && !row.payload.imported)) };
}

class CampusAiHost {
  constructor({ repository, root, authorize, execute, onUpdate = () => {} }) {
    this.repository = repository;
    this.root = path.join(root, 'campus-ai-results');
    this.authorize = authorize;
    this.execute = execute;
    this.onUpdate = onUpdate;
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
    this.onUpdate(row);
    this.tick(scope);
    return snapshot(row);
  }

  async own(scope, id) {
    if (!scope) throw error('校园主机需要重新扫码。', 'AUTH_REQUIRED');
    const row = OUTPUT_NAME.test(id || '') ? await this.repository.getAiJob(id) : null;
    if (row?.kind !== 'campus-ai-host' || row.subjectId !== scope) {
      throw error('找不到此配对的任务。', 'CAMPUS_AI_NOT_FOUND');
    }
    return row;
  }

  async status(scope, id) { return snapshot(await this.own(scope, id)); }

  async list(scope) {
    if (!scope) return [];
    return (await this.repository.listAiJobs({ subjectId: scope })).filter(row => row.kind === 'campus-ai-host').map(snapshot);
  }

  async update(id, patch) {
    const row = await this.repository.updateAiJob(id, patch);
    this.onUpdate(row);
    return row;
  }

  async cancel(scope, id) {
    const row = await this.own(scope, id);
    if (!ACTIVE.has(row.state)) return snapshot(row);
    if (this.active?.id === id) {
      this.active.cancelled = true;
      this.active.controller.abort();
    }
    return snapshot(await this.update(id, { state: 'cancelled' }));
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
      this.update(job.id, { progress, stage }).catch(() => {});
    };
    await this.update(job.id, { state: 'running', error: null });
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
      await this.update(job.id, { state: 'complete', progress: 1, stage: 'complete' });
    } catch (failure) {
      if (!signal.aborted && failure?.code === 'AUTH_REQUIRED') {
        await this.update(job.id, { state: 'queued', stage: 'waiting-session', progress: 0, error: HOST_FAILURES.AUTH_REQUIRED });
        return;
      }
      await this.update(job.id, {
        state: signal.aborted ? (active.cancelled ? 'cancelled' : 'queued') : 'failed',
        ...(signal.aborted && !active.cancelled ? { progress: 0, stage: 'queued' } : {}),
        error: signal.aborted ? null : HOST_FAILURES[failure?.code] || '校园端生成失败，请在校园电脑检查模型或录播状态。',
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
    this.submitting = new Set();
  }

  async submit(input) {
    const args = normalize(input);
    const relay = this.getRelay();
    if (!relay?.shared) throw error('请先连接校园主机。', 'CAMPUS_AI_UNAVAILABLE');
    const id = randomUUID();
    this.submitting.add(id);
    try {
      const row = await this.repository.createAiJob({
        id, kind: 'campus-ai-client', subjectId: relay.state?.scope || null, payload: { ...args, remoteId: null },
      });
      try {
        const remote = await relay.call('ai-submit', { ...row.payload, submitId: row.id }, 60000);
        return await this.update(row, remote, this.pendingImport(remote));
      } catch (failure) {
        if (UNAVAILABLE.has(failure.code)) {
          await this.repository.updateAiJob(row.id, { state: 'rejected' });
          throw failure;
        }
        return this.defer(row, failure);
      }
    } finally {
      this.submitting.delete(id);
    }
  }

  async list() {
    return (await this.repository.listAiJobs()).filter(row => row.kind === 'campus-ai-client' && row.state !== 'rejected')
      .map(snapshot);
  }

  async cancel(id) {
    const row = await this.repository.getAiJob(id);
    if (row?.kind !== 'campus-ai-client' || !ACTIVE.has(row.state)) return;
    if (row.stage === 'syncing') return;
    const next = await this.repository.updateAiJob(row.id, { stage: 'cancelling', error: null });
    this.onUpdate(next);
    return this.sync();
  }

  async retryImport(id) {
    const row = await this.repository.getAiJob(id);
    if (row?.kind !== 'campus-ai-client' || !snapshot(row).retryable) return;
    const next = await this.repository.updateAiJob(id, { state: 'running', stage: 'syncing', error: null });
    this.onUpdate(next);
    this.sync()?.catch(() => {});
  }

  pendingImport(remote) {
    return remote.state === 'complete' ? { state: 'running', stage: 'syncing' } : {};
  }

  async defer(row, failure) {
    const current = await this.repository.getAiJob(row.id);
    if (!ACTIVE.has(current?.state)) return current;
    const stage = current.stage === 'cancelling' || current.stage === 'syncing' ? current.stage : 'reconnecting';
    const message = failure.code === 'AUTH_REQUIRED'
      ? '校园主机需要重新扫码，登录后继续同步。' : '校园主机暂时无法连接，恢复后继续同步。';
    if (current.stage === stage && current.error === message) return current;
    const next = await this.repository.updateAiJob(row.id, { stage, error: message });
    this.onUpdate(next);
    return next;
  }

  async update(row, remote, patch = {}) {
    const next = await this.repository.updateAiJob(row.id, {
      state: remote.state, progress: remote.progress, stage: remote.stage, error: remote.error || null,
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
    const scope = relay.state.scope;
    const stillConnected = () => this.getRelay() === relay && relay.state.scope === scope;
    const rows = await this.repository.listAiJobs();
    for (let row of rows) {
      if (!stillConnected()) return;
      if (row.kind !== 'campus-ai-client' || (!ACTIVE.has(row.state) && row.state !== 'interrupted') || this.submitting.has(row.id)
          || (row.subjectId && row.subjectId !== scope)) continue;
      try {
        const remote = row.payload.remoteId
          ? await relay.call(row.stage === 'cancelling' ? 'ai-cancel' : 'ai-status', { id: row.payload.remoteId })
          : await relay.call('ai-submit', { ...row.payload, submitId: row.id }, 60000);
        if (!stillConnected()) return;
        const wasCancelling = row.stage === 'cancelling';
        row = await this.repository.getAiJob(row.id);
        if (row.stage === 'cancelling' && ACTIVE.has(remote.state) && (!wasCancelling || !row.payload.remoteId)) {
          await this.update(row, remote, { stage: 'cancelling' });
          continue;
        }
        if (remote.state === 'complete') {
          if (!OUTPUT_NAME.test(remote.id)) throw error('成果编号无效。', 'CAMPUS_AI_NOT_FOUND');
          row = await this.update(row, remote, this.pendingImport(remote));
          const bundle = await relay.call('ai-result', { id: remote.id });
          try {
            if (!Array.isArray(bundle?.files)) throw new Error('Invalid manifest');
            const folder = path.join(this.root, remote.id);
            const files = new Map();
            await fs.mkdir(folder, { recursive: true, mode: 0o700 });
            for (const name of bundle.files) {
              if (!IMAGE.test(name)) throw new Error('Invalid remote attachment');
              if (!stillConnected()) return;
              const file = path.join(folder, name.replaceAll(':', '_'));
              const stat = await fs.stat(file).catch(() => null);
              if (!stat?.isFile()) {
                const data = await relay.call('ai-result', { id: remote.id, file: name });
                const bytes = Buffer.from(data, 'base64');
                if (!bytes.length || bytes.length > MAX_IMAGE) throw new Error('Invalid attachment size');
                await fs.writeFile(file + '.part', bytes, { mode: 0o600 });
                await fs.rename(file + '.part', file);
              }
              files.set(name, file);
            }
            if (!stillConnected()) return;
            await this.importResult(bundle, files, row.id);
          } catch (failure) {
            if (failure instanceof NetworkError) throw failure;
            const next = await this.repository.updateAiJob(row.id, {
              state: 'failed', stage: 'import-error', error: '成果已生成，但未能保存到本机。请重试同步。',
            });
            this.onUpdate(next);
            continue;
          }
        }
        await this.update(row, remote, remote.state === 'complete'
          ? { payload: { ...row.payload, remoteId: remote.id, imported: true } } : {});
      } catch (failure) {
        if (!stillConnected()) return;
        if (['CAMPUS_AI_INPUT', 'CAMPUS_AI_NOT_FOUND', 'CAMPUS_RELAY_RESULT_TOO_LARGE'].includes(failure.code)) {
          const next = await this.repository.updateAiJob(row.id, { state: 'failed', stage: 'failed', error: failure.message });
          this.onUpdate(next);
        } else {
          await this.defer(row, failure);
        }
      }
    }
  }
}

module.exports = { CampusAiHost, CampusAiClient };
