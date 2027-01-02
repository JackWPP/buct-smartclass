'use strict';

const { createHash, randomUUID } = require('node:crypto');
const fsSync = require('node:fs');
const fs = require('node:fs/promises');
const path = require('node:path');
const { NetworkError } = require('./core');

const KINDS = new Set(['transcribe', 'summarize', 'knowledge']);
const MAX_IMAGE = 16 * 1024 * 1024;
const MAX_MANIFEST = 64 * 1024 * 1024;
const OUTPUT_NAME = /^[a-f0-9]{32}$/;
const IMAGE = /^[a-zA-Z0-9:_-]{1,96}\.(?:png|jpeg|jpg|webp)$/i;
const ACTIVE = new Set(['queued', 'running']);
const UNAVAILABLE = new Set(['CAMPUS_AI_INPUT', 'CAMPUS_AI_UNAVAILABLE', 'AUTH_REQUIRED', 'CAMPUS_AI_CONFLICT']);
const RETRY_BACKOFF_MS = 15000;
const HOST_FAILURES = {
  ASR_MODEL_MISSING: '校园主机缺少转写模型，请在校园主机的 AI 设置中安装或选择模型。',
  CAMPUS_AI_TRANSCRIPT: '校园主机未生成完整转写，请检查主机的转写模型后重试。',
  CAMPUS_AI_INPUT: '校园主机已无法访问这些录播。',
  AUTH_REQUIRED: '校园主机的登录已过期，请重新扫码。',
};
const SENSITIVE_PARAM = /^(?:(?:access|refresh|id|session|security|auth|csrf|xsrf)?_?token|sig|sign|signature|auth|auth_?key|api_?key|key|cookie|ticket|credential|expires|x-amz-(?:signature|credential|security-token)|ossaccesskeyid)$/i;
const SENSITIVE_PARAM_PART = /(?:^|[_.-])(?:token|sig|sign|auth|key|cookie|ticket|credential|expires|signature)(?:$|[_.-])/i;
const MIME_BY_EXT = {
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
};

function error(message, code = 'CAMPUS_AI_INPUT') {
  return new NetworkError(message, code);
}

function hasSensitiveQueryParam(rawUrl) {
  const qIndex = rawUrl.indexOf('?');
  if (qIndex === -1) return false;
  const query = rawUrl.slice(qIndex + 1).split('#')[0];
  for (const pair of query.split('&')) {
    if (!pair) continue;
    const eqIndex = pair.indexOf('=');
    const name = (eqIndex === -1 ? pair : pair.slice(0, eqIndex)).trim();
    if (!name) continue;
    const snake = name.replace(/([a-z0-9])([A-Z])/g, '$1_$2');
    if (SENSITIVE_PARAM.test(name) || SENSITIVE_PARAM_PART.test(snake)) return true;
  }
  return false;
}

function sanitize(value) {
  if (Array.isArray(value)) return value.map(sanitize);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value)
      .filter(([key]) => !/(?:^path$|path$|url$|uri$|^token$|cookie|apikey|^signature$)/i.test(key))
      .map(([key, item]) => [key, sanitize(item)]));
  }
  if (typeof value === 'string') {
    return value
      .replace(/file:\/\/[^\s<>()]+/gi, '[已隐藏的链接]')
      .replace(/https?:\/\/[^\s<>()]+\?[^\s<>()]+/gi, (match) => (hasSensitiveQueryParam(match) ? '[已隐藏的链接]' : match));
  }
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
  const titles = Array.isArray(input.titles)
    ? input.titles.slice(0, 10).map((t) => sanitize(String(t || '')).slice(0, 80))
    : [];
  return {
    kind: input.kind,
    lectureIds: [...new Set(input.lectureIds)],
    name: { transcribe: '录播转写', summarize: '录播与课次摘要', knowledge: '知识库综合生成' }[input.kind],
    trackMode: ['auto', 'VGA'].includes(input.trackMode) ? input.trackMode : undefined,
    streamNoCache: input.streamNoCache !== false,
    scopeType,
    scopeKey: typeof input.scopeKey === 'string' ? input.scopeKey.slice(0, 120) : '',
    semesterStartDate: /^\d{4}-\d{2}-\d{2}$/.test(input.semesterStartDate || '') ? input.semesterStartDate : undefined,
    force: input.force === true,
    titles,
  };
}

function payloadDigest(args) {
  const canonical = {
    kind: args.kind,
    lectureIds: [...(args.lectureIds || [])].sort(),
    force: Boolean(args.force),
    trackMode: args.trackMode || null,
    scopeType: args.scopeType || 'meeting',
    scopeKey: args.scopeKey || '',
    semesterStartDate: args.semesterStartDate || null,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

function snapshot(row) {
  const payload = row.payload || {};
  return {
    id: row.id,
    state: row.state,
    progress: row.progress,
    stage: row.stage,
    kind: payload.kind,
    name: payload.name,
    lectureIds: payload.lectureIds,
    lectureCount: payload.lectureIds?.length || 0,
    titles: payload.titles || [],
    role: row.kind === 'campus-ai-host' ? 'host' : 'client',
    imported: Boolean(payload.imported),
    createdAt: row.createdAt || null,
    updatedAt: row.updatedAt || null,
    error: row.error,
    retryable: row.kind === 'campus-ai-client' && Boolean(payload.remoteId) &&
      ((row.state === 'failed' && row.stage === 'import-error') || (row.state === 'complete' && !payload.imported)),
  };
}

async function transitionJob(repository, id, allowedStates, patch) {
  if (typeof repository.transitionAiJob === 'function') {
    return repository.transitionAiJob(id, allowedStates, patch);
  }
  const current = await repository.getAiJob(id);
  if (!current) return { updated: false, row: null };
  if (Array.isArray(allowedStates) && allowedStates.length && !allowedStates.includes(current.state)) {
    return { updated: false, row: current };
  }
  const row = await repository.updateAiJob(id, patch);
  return { updated: true, row };
}

function sha256Buffer(buffer) {
  return createHash('sha256').update(buffer).digest('hex');
}

async function sha256File(filePath) {
  return new Promise((resolve, reject) => {
    const hash = createHash('sha256');
    const stream = fsSync.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

function parseByteRange(rangeHeader, totalSize) {
  const match = /^bytes=(\d*)-(\d*)$/i.exec(String(rangeHeader || '').trim());
  if (!match || (!match[1] && !match[2]) || totalSize <= 0) {
    const err = error('请求的字节范围无效。', 'RANGE_NOT_SATISFIABLE');
    err.totalSize = totalSize;
    throw err;
  }
  let start;
  let end;
  if (match[1] === '') {
    const suffix = Number(match[2]);
    if (!Number.isSafeInteger(suffix) || suffix <= 0) {
      const err = error('请求的字节范围无效。', 'RANGE_NOT_SATISFIABLE');
      err.totalSize = totalSize;
      throw err;
    }
    start = Math.max(0, totalSize - suffix);
    end = totalSize - 1;
  } else {
    start = Number(match[1]);
    end = match[2] === '' ? totalSize - 1 : Math.min(totalSize - 1, Number(match[2]));
  }
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 0 || start >= totalSize || end < start) {
    const err = error('请求的字节范围无效。', 'RANGE_NOT_SATISFIABLE');
    err.totalSize = totalSize;
    throw err;
  }
  return { start, end, length: end - start + 1 };
}

async function writeAtomicFile(filePath, content, mode = 0o600) {
  const tmp = `${filePath}.tmp`;
  await fs.writeFile(tmp, content, { mode });
  await fs.rename(tmp, filePath);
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
    this.retryTimer = null;
  }

  async submit(scope, { submitId, ...input }) {
    const id = claim(scope, submitId);
    const args = normalize(input);
    const digest = payloadDigest(args);
    const existing = await this.repository.getAiJob(id);
    if (existing) {
      if (existing.payload?.payloadDigest && existing.payload.payloadDigest !== digest) {
        throw error('相同任务编号的请求参数不一致。', 'CAMPUS_AI_CONFLICT');
      }
      return snapshot(existing);
    }
    if (!args.force) {
      const jobs = await this.repository.listAiJobs({ subjectId: scope });
      const duplicate = jobs.find(
        (row) => row.kind === 'campus-ai-host' && ACTIVE.has(row.state) && row.payload?.payloadDigest === digest,
      );
      if (duplicate) return snapshot(duplicate);
    }
    await this.authorize(args.lectureIds);
    let row;
    try {
      row = await this.repository.createAiJob({
        id,
        kind: 'campus-ai-host',
        subjectId: scope,
        payload: { ...args, payloadDigest: digest },
      });
    } catch (failure) {
      row = await this.repository.getAiJob(id);
      if (!row) throw failure;
      if (row.payload?.payloadDigest && row.payload.payloadDigest !== digest) {
        throw error('相同任务编号的请求参数不一致。', 'CAMPUS_AI_CONFLICT');
      }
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

  async transition(id, allowedStates, patch) {
    const result = await transitionJob(this.repository, id, allowedStates, patch);
    if (result.updated && result.row) this.onUpdate(result.row);
    return result;
  }

  async cancel(scope, id) {
    const row = await this.own(scope, id);
    if (!ACTIVE.has(row.state)) return snapshot(row);
    if (this.active?.id === id) {
      this.active.cancelled = true;
      this.active.controller.abort();
    }
    const result = await this.transition(id, ['queued', 'running'], { state: 'cancelled' });
    return snapshot(result.row || row);
  }

  tick(scope) {
    if (this.closed || this.active || !scope) return;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
    const active = { id: null, scope, controller: new AbortController() };
    this.active = active;
    active.promise = this.run(active).catch(() => {}).finally(() => {
      if (this.active === active) this.active = null;
      if (!this.closed) {
        this._scheduleNext(scope).catch(() => {});
      }
    });
  }

  async _scheduleNext(scope) {
    if (this.closed || this.active || !scope) return;
    const jobs = await this.repository.listAiJobs({ subjectId: scope });
    const queued = jobs.filter((row) => row.kind === 'campus-ai-host' && row.state === 'queued');
    if (!queued.length) return;
    const now = Date.now();
    const ready = queued.some((row) => !row.payload?.nextRetryAt || Number(row.payload.nextRetryAt) <= now);
    if (ready) {
      setImmediate(() => this.tick(scope));
      return;
    }
    const earliest = Math.min(...queued.map((row) => Number(row.payload?.nextRetryAt) || now));
    const delay = Math.max(50, earliest - now);
    if (!this.retryTimer && !this.closed) {
      this.retryTimer = setTimeout(() => {
        this.retryTimer = null;
        this.tick(scope);
      }, delay);
      this.retryTimer.unref?.();
    }
  }

  async run(active) {
    const { scope, controller } = active;
    const { signal } = controller;
    const now = Date.now();
    const jobs = await this.repository.listAiJobs({ subjectId: scope });
    const job = [...jobs].reverse().find(
      (row) => row.kind === 'campus-ai-host'
        && row.state === 'queued'
        && (!row.payload?.nextRetryAt || Number(row.payload.nextRetryAt) <= now),
    );
    if (!job || signal.aborted) return;
    const started = await this.transition(job.id, ['queued'], {
      state: 'running',
      error: null,
      payload: { ...job.payload, nextRetryAt: null },
    });
    if (!started.updated) return;
    active.id = job.id;
    let progress = 0;
    let lastUpdate = 0;
    const update = (value, stage) => {
      if (signal.aborted || active.cancelled || Date.now() - lastUpdate < 500) return;
      lastUpdate = Date.now();
      progress = Math.max(progress, Math.min(0.97, Number(value) || 0));
      this.transition(job.id, ['running'], { progress, stage }).catch(() => {});
    };
    try {
      try {
        await this.authorize(job.payload.lectureIds);
      } catch (authFailure) {
        if (!signal.aborted && authFailure?.code !== 'CAMPUS_AI_INPUT' && authFailure?.code !== 'AUTH_REQUIRED') {
          authFailure._transientAuthorize = true;
        }
        throw authFailure;
      }
      const result = await this.execute(job.payload, signal, update);
      signal.throwIfAborted();
      const output = path.join(this.root, job.id);
      await fs.mkdir(output, { recursive: true, mode: 0o700 });
      const files = [];
      const fileDigests = {};
      for (const [name, source] of result.files) {
        if (!IMAGE.test(name)) continue;
        const image = await fs.readFile(source);
        if (image.length > MAX_IMAGE) throw new Error('Attachment too large');
        await writeAtomicFile(path.join(output, name), image, 0o600);
        files.push(name);
        fileDigests[name] = { sha256: sha256Buffer(image), size: image.length };
      }
      const manifest = { ...sanitize(result.payload), files, fileDigests };
      await writeAtomicFile(path.join(output, 'manifest.json'), JSON.stringify(manifest), 0o600);
      signal.throwIfAborted();
      await this.transition(job.id, ['running'], { state: 'complete', progress: 1, stage: 'complete' });
    } catch (failure) {
      if (signal.aborted) {
        if (active.cancelled) {
          await this.transition(job.id, ['running', 'queued'], { state: 'cancelled', error: null });
        } else {
          await this.transition(job.id, ['running'], { state: 'queued', progress: 0, stage: 'queued', error: null });
        }
        return;
      }
      if (failure?.code === 'AUTH_REQUIRED') {
        await this.transition(job.id, ['running'], {
          state: 'queued',
          stage: 'waiting-session',
          progress: 0,
          error: HOST_FAILURES.AUTH_REQUIRED,
          payload: { ...job.payload, nextRetryAt: Date.now() + RETRY_BACKOFF_MS },
        });
        return;
      }
      if (failure?._transientAuthorize) {
        await this.transition(job.id, ['running'], {
          state: 'queued',
          stage: 'waiting-network',
          progress: 0,
          error: '校园端网络暂时异常，稍后自动重试。',
          payload: { ...job.payload, nextRetryAt: Date.now() + RETRY_BACKOFF_MS },
        });
        return;
      }
      await this.transition(job.id, ['running'], {
        state: 'failed',
        error: HOST_FAILURES[failure?.code] || '校园端生成失败，请在校园电脑检查模型或录播状态。',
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

  async openResultStream(scope, id, file, { method = 'GET', range } = {}) {
    const row = await this.own(scope, id);
    if (row.state !== 'complete') throw error('成果尚未就绪。', 'CAMPUS_AI_NOT_FOUND');
    if (file !== 'manifest.json' && !IMAGE.test(file || '')) {
      throw error('找不到此证据附件。', 'CAMPUS_AI_NOT_FOUND');
    }
    const folder = path.join(this.root, id);
    let manifest;
    try {
      manifest = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
    } catch {
      throw error('找不到此成果清单。', 'CAMPUS_AI_NOT_FOUND');
    }
    if (file !== 'manifest.json' && (!Array.isArray(manifest.files) || !manifest.files.includes(file))) {
      throw error('找不到此证据附件。', 'CAMPUS_AI_NOT_FOUND');
    }
    const filePath = path.join(folder, file);
    let stat;
    try {
      stat = await fs.stat(filePath);
    } catch {
      throw error('找不到此成果文件。', 'CAMPUS_AI_NOT_FOUND');
    }
    const totalSize = stat.size;
    const ext = path.extname(file).toLowerCase();
    const contentType = MIME_BY_EXT[ext] || 'application/octet-stream';
    const sha256 = (file !== 'manifest.json' && manifest.fileDigests?.[file]?.sha256)
      || await sha256File(filePath);
    if (range) {
      const { start, end, length } = parseByteRange(range, totalSize);
      return {
        stream: method === 'HEAD' ? null : fsSync.createReadStream(filePath, { start, end }),
        size: length,
        length,
        totalSize,
        contentType,
        sha256,
        statusCode: 206,
        contentRange: `bytes ${start}-${end}/${totalSize}`,
      };
    }
    return {
      stream: method === 'HEAD' ? null : fsSync.createReadStream(filePath),
      size: totalSize,
      length: totalSize,
      totalSize,
      contentType,
      sha256,
      statusCode: 200,
      contentRange: null,
    };
  }

  async pruneExpiredResults(maxAgeMs = 30 * 24 * 3600 * 1000) {
    let entries;
    try {
      entries = await fs.readdir(this.root, { withFileTypes: true });
    } catch {
      return { removed: 0 };
    }
    const now = Date.now();
    let removed = 0;
    for (const entry of entries) {
      if (!entry.isDirectory() || !OUTPUT_NAME.test(entry.name)) continue;
      if (this.active?.id === entry.name) continue;
      const folder = path.join(this.root, entry.name);
      const manifestStat = await fs.stat(path.join(folder, 'manifest.json')).catch(() => null);
      const dirStat = manifestStat || await fs.stat(folder).catch(() => null);
      if (!dirStat) continue;
      if (now - dirStat.mtimeMs > maxAgeMs) {
        await fs.rm(folder, { recursive: true, force: true });
        removed += 1;
      }
    }
    return { removed };
  }

  async stop() {
    this.closed = true;
    if (this.retryTimer) {
      clearTimeout(this.retryTimer);
      this.retryTimer = null;
    }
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
    this.syncPending = false;
    this.submitting = new Set();
    this.downloadControllers = new Map();
  }

  async submit(input) {
    const args = normalize(input);
    const digest = payloadDigest(args);
    const relay = this.getRelay();
    if (!relay?.shared) throw error('请先连接校园主机。', 'CAMPUS_AI_UNAVAILABLE');
    const scope = relay.state?.scope || null;
    if (!args.force) {
      const jobs = await this.repository.listAiJobs();
      const duplicate = jobs.find(
        (row) => row.kind === 'campus-ai-client'
          && ACTIVE.has(row.state)
          && row.stage !== 'cancelling'
          && (!scope || !row.subjectId || row.subjectId === scope)
          && row.payload?.payloadDigest === digest,
      );
      if (duplicate) return duplicate;
    }
    const id = randomUUID();
    this.submitting.add(id);
    try {
      const row = await this.repository.createAiJob({
        id,
        kind: 'campus-ai-client',
        subjectId: scope,
        payload: { ...args, payloadDigest: digest, remoteId: null },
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
    const next = await this.repository.updateAiJob(row.id, { stage: 'cancelling', error: null });
    this.onUpdate(next);
    this.downloadControllers.get(id)?.abort();
    return this.sync();
  }

  async _verifyCachedFile(filePath, expectedSha256) {
    const stat = await fs.stat(filePath).catch(() => null);
    if (!stat?.isFile() || stat.size <= 0 || stat.size > MAX_IMAGE) return false;
    if (expectedSha256) {
      const actual = await sha256File(filePath).catch(() => null);
      if (actual !== expectedSha256) return false;
    }
    return true;
  }

  async _tryLocalImport(row) {
    const remoteId = row.payload?.remoteId;
    if (!remoteId || !OUTPUT_NAME.test(remoteId)) return null;
    const folder = path.join(this.root, remoteId);
    let bundle;
    try {
      bundle = JSON.parse(await fs.readFile(path.join(folder, 'manifest.json'), 'utf8'));
    } catch {
      return null;
    }
    if (!Array.isArray(bundle?.files)) return null;
    const files = new Map();
    for (const name of bundle.files) {
      if (!IMAGE.test(name)) return null;
      const localFile = path.join(folder, name.replaceAll(':', '_'));
      const expectedSha = bundle.fileDigests?.[name]?.sha256 || null;
      if (!await this._verifyCachedFile(localFile, expectedSha)) return null;
      files.set(name, localFile);
    }
    try {
      await this.importResult(bundle, files, row.id);
      const done = await this.repository.updateAiJob(row.id, {
        state: 'complete',
        progress: 1,
        stage: 'complete',
        error: null,
        payload: { ...row.payload, remoteId, imported: true },
      });
      this.onUpdate(done);
      return done;
    } catch {
      const failed = await this.repository.updateAiJob(row.id, {
        state: 'failed',
        stage: 'import-error',
        error: '成果已生成，但未能保存到本机。请重试同步。',
      });
      this.onUpdate(failed);
      return failed;
    }
  }

  async retryImport(id) {
    const row = await this.repository.getAiJob(id);
    if (row?.kind !== 'campus-ai-client' || !snapshot(row).retryable) return;
    const next = await this.repository.updateAiJob(id, { state: 'running', stage: 'syncing', error: null });
    this.onUpdate(next);
    const localResult = await this._tryLocalImport(next);
    if (localResult) return localResult;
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
    if (this.syncing) {
      this.syncPending = true;
      return this.syncing;
    }
    const relay = this.getRelay();
    if (!relay?.state?.scope) return;
    this.syncing = this.refresh(relay).finally(() => {
      this.syncing = null;
      if (this.syncPending) {
        this.syncPending = false;
        this.sync()?.catch(() => {});
      }
    });
    return this.syncing;
  }

  async _fetchManifest(relay, remoteId, signal) {
    if (typeof relay.openAiResult === 'function') {
      let activeRequest = null;
      const onAbort = () => activeRequest?.destroy(error('下载已取消。', 'TASK_CANCELLED'));
      signal?.addEventListener('abort', onAbort, { once: true });
      try {
        signal?.throwIfAborted();
        const { response } = await relay.openAiResult(remoteId, 'manifest.json', {
          onRequest: (req) => { activeRequest = req; },
        });
        if (response.statusCode === 404) {
          response.resume();
          throw error('成果尚未就绪。', 'CAMPUS_AI_NOT_FOUND');
        }
        if (response.statusCode === 401) {
          response.resume();
          throw error('校园端会话已过期，请重新扫码。', 'AUTH_REQUIRED');
        }
        if (response.statusCode !== 200) {
          response.resume();
          throw error('下载成果清单失败。', 'CAMPUS_RELAY_ERROR');
        }
        const chunks = [];
        let size = 0;
        for await (const chunk of response) {
          const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
          size += buf.length;
          if (size > MAX_MANIFEST) throw error('校园电脑返回的数据过大。', 'CAMPUS_RELAY_RESULT_TOO_LARGE');
          chunks.push(buf);
        }
        const bundle = JSON.parse(Buffer.concat(chunks, size).toString('utf8'));
        return { bundle, streamSupported: true };
      } catch (failure) {
        if (failure?.code !== 'CAMPUS_RELAY_UNSUPPORTED') throw failure;
      } finally {
        signal?.removeEventListener('abort', onAbort);
      }
    }
    const bundle = await relay.call('ai-result', { id: remoteId });
    return { bundle, streamSupported: false };
  }

  async _streamAttachmentOnce(relay, remoteId, name, partFile, allowResume, signal) {
    let offset = 0;
    if (allowResume) {
      const partStat = await fs.stat(partFile).catch(() => null);
      if (partStat?.isFile() && partStat.size > 0 && partStat.size < MAX_IMAGE) {
        offset = partStat.size;
      }
    }
    let activeRequest = null;
    const onAbort = () => activeRequest?.destroy(error('下载已取消。', 'TASK_CANCELLED'));
    signal?.addEventListener('abort', onAbort, { once: true });
    try {
      signal?.throwIfAborted();
      const { response } = await relay.openAiResult(remoteId, name, {
        range: offset > 0 ? `bytes=${offset}-` : undefined,
        onRequest: (req) => { activeRequest = req; },
      });
      if (response.statusCode === 416) {
        response.resume();
        await fs.rm(partFile, { force: true });
        return { retryFull: true, serverSha256: null, resumed: false };
      }
      if (response.statusCode === 404) {
        response.resume();
        throw error('找不到此证据附件。', 'CAMPUS_AI_NOT_FOUND');
      }
      if (response.statusCode === 401) {
        response.resume();
        throw error('校园端会话已过期，请重新扫码。', 'AUTH_REQUIRED');
      }
      if (response.statusCode !== 200 && response.statusCode !== 206) {
        response.resume();
        throw error('下载证据附件失败。', 'CAMPUS_RELAY_ERROR');
      }
      const resumed = response.statusCode === 206 && offset > 0;
      const baseOffset = resumed ? offset : 0;
      const expectedLength = response.headers['content-length'] != null ? Number(response.headers['content-length']) : null;
      const handle = await fs.open(partFile, resumed ? 'a' : 'w', 0o600);
      let written = 0;
      try {
        for await (const chunk of response) {
          written += chunk.length;
          if (baseOffset + written > MAX_IMAGE) {
            await handle.close();
            await fs.rm(partFile, { force: true });
            throw new Error('Invalid attachment size');
          }
          await handle.write(chunk);
        }
      } finally {
        await handle.close().catch(() => {});
      }
      if (Number.isFinite(expectedLength) && written < expectedLength) {
        throw error('附件下载中断，稍后继续。', 'CAMPUS_RELAY_ERROR');
      }
      const finalSize = baseOffset + written;
      if (finalSize <= 0 || finalSize > MAX_IMAGE) {
        await fs.rm(partFile, { force: true });
        throw new Error('Invalid attachment size');
      }
      return { retryFull: false, serverSha256: response.headers['x-buct-sha256'] || null, resumed };
    } finally {
      signal?.removeEventListener('abort', onAbort);
    }
  }

  async _downloadAttachment(relay, remoteId, name, targetFile, expectedSha256, streamSupported, signal) {
    if (await this._verifyCachedFile(targetFile, expectedSha256)) return;
    await fs.rm(targetFile, { force: true });
    const partFile = `${targetFile}.part`;
    if (streamSupported && typeof relay.openAiResult === 'function') {
      try {
        let outcome = await this._streamAttachmentOnce(relay, remoteId, name, partFile, true, signal);
        if (outcome.retryFull) {
          outcome = await this._streamAttachmentOnce(relay, remoteId, name, partFile, false, signal);
        }
        const wantSha = expectedSha256 || outcome.serverSha256 || null;
        if (wantSha) {
          let actualSha = await sha256File(partFile);
          if (actualSha !== wantSha && outcome.resumed) {
            await fs.rm(partFile, { force: true });
            outcome = await this._streamAttachmentOnce(relay, remoteId, name, partFile, false, signal);
            actualSha = await sha256File(partFile);
          }
          if (actualSha !== wantSha) {
            await fs.rm(partFile, { force: true });
            throw new Error('Attachment SHA-256 mismatch');
          }
        }
        await fs.rename(partFile, targetFile);
        return;
      } catch (failure) {
        if (failure?.code !== 'CAMPUS_RELAY_UNSUPPORTED') throw failure;
      }
    }
    const data = await relay.call('ai-result', { id: remoteId, file: name });
    const bytes = Buffer.from(data, 'base64');
    if (!bytes.length || bytes.length > MAX_IMAGE) throw new Error('Invalid attachment size');
    if (expectedSha256 && sha256Buffer(bytes) !== expectedSha256) {
      throw new Error('Attachment SHA-256 mismatch');
    }
    await fs.writeFile(partFile, bytes, { mode: 0o600 });
    await fs.rename(partFile, targetFile);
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
        let remote = row.payload.remoteId
          ? await relay.call(row.stage === 'cancelling' ? 'ai-cancel' : 'ai-status', { id: row.payload.remoteId })
          : await relay.call('ai-submit', { ...row.payload, submitId: row.id }, 60000);
        if (!stillConnected()) return;
        const wasCancelling = row.stage === 'cancelling';
        row = await this.repository.getAiJob(row.id);
        if (row.stage === 'cancelling' && ACTIVE.has(remote.state) && (!wasCancelling || !row.payload.remoteId)) {
          row = await this.update(row, remote, { stage: 'cancelling' });
          if (remote.id && stillConnected()) {
            remote = await relay.call('ai-cancel', { id: remote.id });
            if (!stillConnected()) return;
            row = await this.repository.getAiJob(row.id);
          } else {
            continue;
          }
        }
        if (remote.state === 'complete') {
          if (!OUTPUT_NAME.test(remote.id)) throw error('成果编号无效。', 'CAMPUS_AI_NOT_FOUND');
          if (row.stage === 'cancelling') {
            const cancelled = await this.repository.updateAiJob(row.id, { state: 'cancelled', stage: 'cancelled', error: null });
            this.onUpdate(cancelled);
            continue;
          }
          row = await this.update(row, remote, this.pendingImport(remote));
          const controller = new AbortController();
          this.downloadControllers.set(row.id, controller);
          try {
            const { bundle, streamSupported } = await this._fetchManifest(relay, remote.id, controller.signal);
            if (!Array.isArray(bundle?.files)) throw new Error('Invalid manifest');
            const folder = path.join(this.root, remote.id);
            const files = new Map();
            await fs.mkdir(folder, { recursive: true, mode: 0o700 });
            await writeAtomicFile(path.join(folder, 'manifest.json'), JSON.stringify(bundle), 0o600);
            for (const name of bundle.files) {
              if (!IMAGE.test(name)) throw new Error('Invalid remote attachment');
              if (!stillConnected()) return;
              controller.signal.throwIfAborted();
              const file = path.join(folder, name.replaceAll(':', '_'));
              const expectedSha = bundle.fileDigests?.[name]?.sha256 || null;
              await this._downloadAttachment(relay, remote.id, name, file, expectedSha, streamSupported, controller.signal);
              files.set(name, file);
            }
            if (!stillConnected()) return;
            controller.signal.throwIfAborted();
            await this.importResult(bundle, files, row.id);
          } catch (failure) {
            if (controller.signal.aborted) {
              const latest = await this.repository.getAiJob(row.id);
              if (latest?.stage === 'cancelling') {
                const cancelled = await this.repository.updateAiJob(row.id, { state: 'cancelled', stage: 'cancelled', error: null });
                this.onUpdate(cancelled);
                continue;
              }
            }
            if (failure instanceof NetworkError) throw failure;
            const next = await this.repository.updateAiJob(row.id, {
              state: 'failed', stage: 'import-error', error: '成果已生成，但未能保存到本机。请重试同步。',
            });
            this.onUpdate(next);
            continue;
          } finally {
            if (this.downloadControllers.get(row.id) === controller) {
              this.downloadControllers.delete(row.id);
            }
          }
        }
        await this.update(row, remote, remote.state === 'complete'
          ? { payload: { ...row.payload, remoteId: remote.id, imported: true } } : {});
      } catch (failure) {
        if (!stillConnected()) return;
        if (['CAMPUS_AI_INPUT', 'CAMPUS_AI_NOT_FOUND', 'CAMPUS_AI_CONFLICT', 'CAMPUS_RELAY_RESULT_TOO_LARGE'].includes(failure.code)) {
          const next = await this.repository.updateAiJob(row.id, { state: 'failed', stage: 'failed', error: failure.message });
          this.onUpdate(next);
        } else {
          await this.defer(row, failure);
        }
      }
    }
  }
}

module.exports = { CampusAiHost, CampusAiClient, payloadDigest, sanitize };
