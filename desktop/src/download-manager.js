'use strict';

const { EventEmitter } = require('node:events');
const { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { pipeline } = require('node:stream/promises');
const {
  SmartClassClient,
  SmartClassError,
  SessionExpired,
  PauseRequested,
  humanSize,
  humanDuration,
  safeFilename,
  USER_AGENT,
  openStream,
} = require('./core');
const { resolveMediaPlan } = require('./media-plan');

const { mediaInputArguments } = require('./online-study-input');

const ACTIVE_STATES = new Set(['queued', 'downloading', 'merging']);

function asarUnpackedPath(candidate) {
  const value = String(candidate || '');
  const marker = `${path.sep}app.asar${path.sep}`;
  const replacement = `${path.sep}app.asar.unpacked${path.sep}`;
  return value.includes(marker) ? value.replace(marker, replacement) : value;
}

function resolveBinary(kind) {
  const override = kind === 'ffmpeg' ? process.env.BUCT_FFMPEG_PATH : process.env.BUCT_FFPROBE_PATH;
  if (override && fs.existsSync(override)) return override;
  if (process.platform === 'darwin') {
    if (process.resourcesPath) {
      const bundled = path.join(process.resourcesPath, 'media-tools', kind);
      if (fs.existsSync(bundled)) return bundled;
    }
    const devBundled = path.join(__dirname, '..', 'build', 'macos-arm64', kind);
    if (fs.existsSync(devBundled)) return devBundled;
    for (const candidate of [`/opt/homebrew/bin/${kind}`, `/usr/local/bin/${kind}`]) {
      if (fs.existsSync(candidate)) return candidate;
    }
    return kind;
  }
  try {
    if (kind === 'ffmpeg') {
      const candidate = require('ffmpeg-static');
      if (candidate) {
        const unpacked = asarUnpackedPath(candidate);
        if (fs.existsSync(unpacked)) return unpacked;
      }
    } else {
      const mod = require('ffprobe-static');
      const candidate = typeof mod === 'string' ? mod : mod.path;
      if (candidate) {
        const unpacked = asarUnpackedPath(candidate);
        if (fs.existsSync(unpacked)) return unpacked;
      }
    }
  } catch {
    // 回退到 PATH
  }
  return kind;
}

function runProbe(binary, args, timeoutMs = 30000) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let child;
    try {
      child = spawn(binary, args, { windowsHide: true });
    } catch (error) {
      resolve({ code: -1, stdout: '', stderr: error.message || String(error) });
      return;
    }
    let done = false;
    const finish = (value) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      resolve(value);
    };
    const timer = setTimeout(() => {
      try {
        child.kill();
      } catch {
        // ignore
      }
      finish({ code: -1, stdout, stderr: 'timeout' });
    }, timeoutMs);
    child.stdout.on('data', (chunk) => {
      stdout += chunk.toString('utf8');
    });
    child.stderr.on('data', (chunk) => {
      stderr += chunk.toString('utf8');
    });
    child.on('error', () => finish({ code: -1, stdout, stderr }));
    child.on('close', (code) => finish({ code, stdout, stderr }));
  });
}

async function ffprobeDuration(filePath, ffprobePath = null) {
  const binary = ffprobePath || resolveBinary('ffprobe');
  const inputArgs = mediaInputArguments(filePath);
  const result = await runProbe(binary, [
    '-v', 'error',
    '-show_entries', 'format=duration',
    '-of', 'default=noprint_wrappers=1:nokey=1',
    ...inputArgs,
  ]);
  if (result.code !== 0) return null;
  const value = Number(result.stdout.trim());
  return Number.isFinite(value) ? value : null;
}

class DownloadManager extends EventEmitter {
  constructor({ storePath, getCookieHeader, getWebVpn = () => null, getRoute = null, getEngine = null, createClient = null }) {
    super();
    this.storePath = storePath;
    this.getCookieHeader = getCookieHeader;
    this.getWebVpn = getWebVpn;
    this.getRoute = getRoute;
    this.createClient = createClient;
    this.getEngine = getEngine;
    this.tasks = this._load();
    this.activeId = null;
    this.control = null;
    this._lastEmitAt = 0;
    this._lastSaveAt = 0;
    this._emitTimer = null;
    let repaired = false;
    for (const task of this.tasks) {
      if (ACTIVE_STATES.has(task.state)) {
        task.state = 'paused';
        task.error = '上次任务未完成，点击“继续”可断点续传。';
        task.errorCode = null;
        if (task.progress) {
          task.progress.speed = 0;
          task.progress.eta = null;
        }
        task.updatedAt = new Date().toISOString();
        repaired = true;
      }
    }
    if (repaired) this._save();
  }

  _load() {
    try {
      if (fs.existsSync(this.storePath)) {
        const data = JSON.parse(fs.readFileSync(this.storePath, 'utf8'));
        if (Array.isArray(data)) return data;
      }
    } catch {
      // 损坏的下载记录不应阻断启动
    }
    return [];
  }

  _save() {
    try {
      fs.mkdirSync(path.dirname(this.storePath), { recursive: true });
      const tmp = `${this.storePath}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify(this.tasks, null, 2), 'utf8');
      fs.renameSync(tmp, this.storePath);
      this._lastSaveAt = Date.now();
    } catch {
      // 磁盘写失败不阻断下载，内存状态仍可用于 UI
    }
  }

  list() {
    return JSON.parse(JSON.stringify(this.tasks));
  }

  _emitChanged(force = false) {
    const now = Date.now();
    if (!force && now - this._lastEmitAt < 180) return;
    this._lastEmitAt = now;
    this.emit('update', this.list());
    if (force || now - this._lastSaveAt >= 1000) this._save();
  }

  activeTask() {
    return this.tasks.find((task) => task.id === this.activeId) || null;
  }

  isPauseRequested(taskId = null) {
    if (!this.control) return false;
    if (taskId && this.control.taskId !== taskId) return false;
    return Boolean(this.control.pauseRequested);
  }

  enqueue({ newId, title = '录播', teacher = '', mode = 'auto', outDir, course = null }) {
    if (!newId) throw new SmartClassError('缺少录播 NewID。');
    if (!outDir) throw new SmartClassError('未设置保存目录。');
    const now = new Date().toISOString();
    const task = {
      id: randomUUID(),
      newId,
      title,
      teacher,
      course: course && typeof course === 'object' ? { ...course } : null,
      mode,
      trackLabel: { auto: '主画面', VGA: '课件录屏优先', all: '全部机位' }[mode] || mode,
      outDir,
      createdAt: now,
      updatedAt: now,
      state: 'queued',
      progress: { overall: 0, currentFile: 0, totalFiles: 0, downloaded: 0, total: 0, speed: 0, eta: null, currentName: '' },
      files: [],
      primary: null,
      workDir: null,
      size: 0,
      duration: null,
      error: null,
      errorCode: null,
      warning: null,
      engineVersion: 2,
      assetKey: null,
    };
    this.tasks.unshift(task);
    this._save();
    this._emitChanged(true);
    this.pump();
    return task.id;
  }

  pump() {
    if (this.activeId) return;
    const task = this.tasks.find((item) => item.state === 'queued');
    if (!task) return;
    this.activeId = task.id;
    this.control = {
      taskId: task.id,
      pauseRequested: false,
      request: null,
      child: null,
    };
    this._runTask(task)
      .catch((error) => {
        // _runTask 内部已记录预期错误；这里只兜底未知异常。
        try {
          task.state = 'failed';
          task.error = `意外错误：${error.message}`;
          task.errorCode = null;
          task.updatedAt = new Date().toISOString();
          this._save();
          this._emitChanged(true);
        } catch {
          // ignore
        }
      })
      .finally(() => {
        this.activeId = null;
        this.control = null;
        this._save();
        this._emitChanged(true);
        setImmediate(() => this.pump());
      });
  }

  pause(id) {
    const task = this.tasks.find((item) => item.id === id);
    if (!task) return false;
    if (task.state === 'queued') {
      task.state = 'paused';
      task.error = null;
      task.errorCode = null;
      task.updatedAt = new Date().toISOString();
      this._save();
      this._emitChanged(true);
      return true;
    }
    if (this.activeId === id && this.control && ['downloading', 'merging'].includes(task.state)) {
      this.control.pauseRequested = true;
      task.state = 'paused';
      task.error = null;
      task.errorCode = null;
      if (task.progress) {
        task.progress.speed = 0;
        task.progress.eta = null;
      }
      task.updatedAt = new Date().toISOString();
      this._emitChanged(true);
      try {
        if (this.control.request) this.control.request.destroy(new PauseRequested());
      } catch {
        // ignore
      }
      try {
        if (this.control.child) this.control.child.kill();
      } catch {
        // ignore
      }
      try {
        if (task.engineVersion === 2 && task.assetKey && this.control.engine) {
          this.control.engine.pauseAsset(task.assetKey);
        }
      } catch {
        // pauseAsset is best-effort; the task flag still prevents a new pump.
      }
      return true;
    }
    return false;
  }

  resume(id) {
    const task = this.tasks.find((item) => item.id === id);
    if (!task) return false;
    if (this.activeId === id) {
      // 点击“暂停”后后台可能还在收尾；此时立即“继续”则排队等收尾结束自动重启。
      if (this.control && this.control.pauseRequested && task.state === 'paused') {
        task.state = 'queued';
        task.error = null;
        task.errorCode = null;
        task.warning = null;
        task.updatedAt = new Date().toISOString();
        this._save();
        this._emitChanged(true);
        return true;
      }
      return false;
    }
    if (!['paused', 'failed'].includes(task.state)) return false;
    task.state = 'queued';
    task.error = null;
    task.errorCode = null;
    task.warning = null;
    task.updatedAt = new Date().toISOString();
    this._save();
    this._emitChanged(true);
    this.pump();
    return true;
  }

  remove(id) {
    if (this.activeId === id) this.pause(id);
    const before = this.tasks.length;
    this.tasks = this.tasks.filter((item) => item.id !== id);
    if (this.tasks.length !== before) {
      this._save();
      this._emitChanged(true);
      return true;
    }
    return false;
  }

  async _interruptibleDelay(ms, taskId) {
    const end = Date.now() + ms;
    while (Date.now() < end) {
      if (this.isPauseRequested(taskId)) throw new PauseRequested();
      await new Promise((resolve) => setTimeout(resolve, Math.min(100, Math.max(1, end - Date.now()))));
    }
    if (this.isPauseRequested(taskId)) throw new PauseRequested();
  }

  _setProgress(task, patch) {
    task.progress = { ...(task.progress || {}), ...patch };
    task.updatedAt = new Date().toISOString();
    this._emitChanged(false);
  }

  async _downloadAttempt(client, task, track, url, partPath, destination, offset, expectedSize, completedBase, totalExpected, fileIndex, totalFiles) {
    const headers = {
      'User-Agent': USER_AGENT,
      Referer: `${client.baseUrl}/`,
      Accept: '*/*',
    };
    if (offset > 0) headers.Range = `bytes=${offset}-`;
    const { response } = await openStream(url, {
      method: 'GET',
      headers,
      timeout: client.timeout,
      webvpn: client.webvpn || null,
      getRoute: client.getRoute,
      onRequest: (request) => {
        if (this.control) this.control.request = request;
      },
    });

    const status = response.statusCode || 0;
    if (offset > 0 && status === 200) {
      offset = 0;
      fs.rmSync(partPath, { force: true });
    } else if (status !== 200 && status !== 206) {
      response.resume();
      if (status === 403 || status === 401) throw new SmartClassError('下载链接已失效，请点击“继续”重新获取链接。');
      throw new SmartClassError(`视频服务器返回 HTTP ${status}。`);
    }
    let total = expectedSize || null;
    const contentRange = String(response.headers['content-range'] || '');
    const rangeMatch = contentRange.match(/\/(\d+)$/);
    if (rangeMatch) total = Number(rangeMatch[1]);
    else if (response.headers['content-length']) total = offset + Number(response.headers['content-length']);
    if (expectedSize && total && Math.abs(total - expectedSize) > 1) {
      response.resume();
      throw new SmartClassError(`远端文件大小 ${total} 与预期 ${expectedSize} 不一致。`);
    }
    const append = offset > 0 && status === 206;
    if (!append) offset = 0;
    const flags = append ? 'a' : 'w';

    let downloaded = offset;
    let lastAt = Date.now();
    let lastBytes = downloaded;
    let lastUiAt = 0;
    let smoothedSpeed = Number(task.progress?.speed) || 0;
    response.on('data', (chunk) => {
      downloaded += chunk.length;
      const now = Date.now();
      if (now - lastUiAt >= 180) {
        const elapsed = Math.max(0.001, (now - lastAt) / 1000);
        const instant = Math.max(0, downloaded - lastBytes) / elapsed;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instant * 0.35 : instant;
        lastAt = now;
        lastBytes = downloaded;
        lastUiAt = now;
        const ratio = total ? Math.min(1, downloaded / total) : 0;
        const overall = totalExpected > 0
          ? Math.min(1, (completedBase + downloaded) / totalExpected)
          : Math.min(1, ((fileIndex - 1) + ratio) / Math.max(1, totalFiles));
        const eta = total && smoothedSpeed > 0 ? (total - downloaded) / smoothedSpeed : null;
        this._setProgress(task, {
          overall,
          currentFile: fileIndex,
          totalFiles,
          downloaded,
          total: total || 0,
          speed: smoothedSpeed,
          eta,
          currentName: track.name,
        });
      }
    });

    try {
      await pipeline(response, fs.createWriteStream(partPath, { flags }));
    } catch (error) {
      if (this.isPauseRequested(task.id) || error instanceof PauseRequested) throw new PauseRequested();
      throw new SmartClassError(`下载中断：${error.message}`);
    }

    const actual = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
    if (total && actual !== total) {
      throw new SmartClassError(`下载不完整：${humanSize(actual)} / ${humanSize(total)}，将自动续传。`);
    }
    if (actual <= 0) throw new SmartClassError('下载结果为空。');
    fs.renameSync(partPath, destination);
    this._setProgress(task, {
      overall: totalExpected > 0 ? Math.min(1, (completedBase + actual) / totalExpected) : fileIndex / Math.max(1, totalFiles),
      downloaded: actual,
      total: total || actual,
      speed: 0,
      eta: 0,
    });
    return actual;
  }

  async _downloadFile(client, task, track, destination, completedBase, totalExpected, fileIndex, totalFiles) {
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    if (fs.existsSync(destination)) {
      const existing = fs.statSync(destination).size;
      if (existing > 0 && (!track.size || existing === track.size)) {
        this._setProgress(task, {
          overall: totalExpected > 0 ? Math.min(1, (completedBase + existing) / totalExpected) : fileIndex / Math.max(1, totalFiles),
          currentFile: fileIndex,
          totalFiles,
          downloaded: existing,
          total: track.size || existing,
          speed: 0,
          eta: 0,
          currentName: track.name,
        });
        return existing;
      }
      // 已落盘的旧文件与本次远端长度不一致，重新下载，避免错误拼接。
      fs.rmSync(destination, { force: true });
    }
    const partPath = `${destination}.part`;
    let lastError = null;
    for (let attempt = 1; attempt <= 4; attempt += 1) {
      if (this.isPauseRequested(task.id)) throw new PauseRequested();
      const offset = fs.existsSync(partPath) ? fs.statSync(partPath).size : 0;
      if (track.size && offset === track.size && offset > 0) {
        fs.renameSync(partPath, destination);
        return offset;
      }
      try {
        return await this._downloadAttempt(
          client, task, track, track.url, partPath, destination,
          offset, track.size || null, completedBase, totalExpected, fileIndex, totalFiles,
        );
      } catch (error) {
        if (error instanceof PauseRequested || this.isPauseRequested(task.id)) throw new PauseRequested();
        lastError = error;
        if (attempt < 4) {
          task.error = `网络波动，正在重试（${attempt}/3）…`;
          task.updatedAt = new Date().toISOString();
          this._emitChanged(true);
          await this._interruptibleDelay(Math.min(1000 * 2 ** (attempt - 1), 8000), task.id);
        }
      }
    }
    throw new SmartClassError(`下载 ${track.name} 失败：${lastError ? lastError.message : '未知错误'}`);
  }

  async _processMerge(task, workDir, downloaded, segments, ffmpegPath) {
    const trackSeq = downloaded.map((item) => item.track.name).join('-');
    const mergedName = safeFilename(`${task.title}__${trackSeq}`, 240);
    const merged = path.join(workDir, `${mergedName}.mp4`);
    const tmpOut = merged.replace(/\.mp4$/i, '.merging.mp4');
    const listPath = path.join(workDir, '.concat.txt');
    const lines = downloaded.map((item) => {
      const rel = path.relative(workDir, item.path).replace(/\\/g, '/').replace(/'/g, "'\\''");
      return `file '${rel}'`;
    });
    fs.writeFileSync(listPath, `${lines.join('\n')}\n`, 'utf8');
    fs.rmSync(tmpOut, { force: true });
    this._emitChanged(true);
    let stderr = '';
    const code = await new Promise((resolve, reject) => {
      const child = spawn(
        ffmpegPath,
        ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', listPath, '-c', 'copy', '-movflags', '+faststart', tmpOut],
        { windowsHide: true, stdio: ['ignore', 'ignore', 'pipe'] },
      );
      if (this.control) this.control.child = child;
      child.stderr.on('data', (chunk) => {
        stderr += chunk.toString('utf8');
      });
      child.on('error', reject);
      child.on('close', resolve);
    }).catch((error) => {
      throw new SmartClassError(`无法启动 ffmpeg：${error.message}`);
    });
    if (this.isPauseRequested(task.id)) {
      fs.rmSync(tmpOut, { force: true });
      throw new PauseRequested();
    }
    if (code !== 0 || !fs.existsSync(tmpOut) || fs.statSync(tmpOut).size === 0) {
      fs.rmSync(tmpOut, { force: true });
      const detail = stderr.trim().split(/\r?\n/).pop() || `退出码 ${code}`;
      throw new SmartClassError(`ffmpeg 合并失败：${detail}。分段文件已保留，可点击“继续”重试。`);
    }
    fs.rmSync(merged, { force: true });
    fs.renameSync(tmpOut, merged);
    fs.rmSync(listPath, { force: true });
    return merged;
  }

  async _runTask(task) {
    if (task.engineVersion === 2 && typeof this.getEngine === 'function') {
      return this._runTaskV2(task);
    }
    return this._runTaskLegacy(task);
  }

  async _runTaskV2(task) {
    try {
      task.state = 'downloading';
      task.error = null;
      task.errorCode = null;
      task.warning = null;
      task.updatedAt = new Date().toISOString();
      const engine = await this.getEngine();
      if (!engine) throw new SmartClassError('统一媒体引擎尚未就绪，请稍后重试。');
      this.control.engine = engine;
      const stream = await engine.open({ lectureId: String(task.newId), mode: task.mode });
      task.assetKey = stream.assetKey;
      task.title = String(stream.title || task.title);
      task.duration = Number(stream.duration) || task.duration || null;
      const asset = await engine.getAssetInfo(stream.assetKey);
      const parts = Array.isArray(asset.parts) ? asset.parts : [];
      if (!parts.length) throw new SmartClassError('这条录播没有可下载的视频分段。');
      const totalExpected = Number(asset.totalBytes) || parts.reduce((sum, part) => sum + (Number(part.size) || 0), 0);
      const workDir = path.join(task.outDir, safeFilename(`${task.title}__${String(task.newId).slice(0, 8)}`));
      fs.mkdirSync(workDir, { recursive: true });
      task.workDir = workDir;
      fs.writeFileSync(path.join(workDir, 'video.json'), JSON.stringify({
        newId: String(task.newId),
        title: task.title,
        mode: task.mode,
        resolvedAt: new Date().toISOString(),
        parts: parts.map((part) => ({
          index: part.index,
          segmentIndex: part.segmentIndex,
          trackName: part.trackName,
          size: part.size,
          duration: part.duration,
        })),
      }, null, 2), 'utf8');

      const downloadedAtStart = await engine.getCompletedBytes(stream.assetKey);
      let downloaded = downloadedAtStart;
      let lastAt = Date.now();
      let lastBytes = downloaded;
      let lastUiAt = 0;
      let smoothedSpeed = 0;
      this._setProgress(task, {
        overall: totalExpected > 0 ? Math.min(1, downloaded / totalExpected) : 0,
        currentFile: 1,
        totalFiles: parts.length,
        downloaded,
        total: totalExpected,
        speed: 0,
        eta: null,
        currentName: '分块下载',
      });
      this._emitChanged(true);

      const onChunk = (record) => {
        if (!record || record.assetKey !== stream.assetKey) return;
        if (this.isPauseRequested(task.id)) return;
        downloaded += Number(record.bytes) || 0;
        const now = Date.now();
        if (now - lastUiAt < 180) return;
        const elapsed = Math.max(0.001, (now - lastAt) / 1000);
        const instant = Math.max(0, downloaded - lastBytes) / elapsed;
        smoothedSpeed = smoothedSpeed > 0 ? smoothedSpeed * 0.65 + instant * 0.35 : instant;
        lastAt = now;
        lastBytes = downloaded;
        lastUiAt = now;
        this._setProgress(task, {
          overall: totalExpected > 0 ? Math.min(1, downloaded / totalExpected) : 0,
          downloaded,
          total: totalExpected,
          speed: smoothedSpeed,
          eta: smoothedSpeed > 0 && totalExpected > downloaded ? (totalExpected - downloaded) / smoothedSpeed : 0,
          currentName: '分块下载',
        });
      };
      engine.on('chunk', onChunk);
      try {
        await engine.fill(stream.assetKey, { priority: 2 });
      } catch (error) {
        if (this.isPauseRequested(task.id) || error?.code === 'TASK_CANCELLED') throw new PauseRequested();
        throw new SmartClassError(`分块下载失败：${error.message}`);
      } finally {
        engine.off('chunk', onChunk);
      }
      if (this.isPauseRequested(task.id)) throw new PauseRequested();

      const actualBytes = await engine.getCompletedBytes(stream.assetKey);
      task.state = 'merging';
      this._setProgress(task, {
        overall: 1,
        downloaded: actualBytes,
        total: totalExpected || actualBytes,
        speed: 0,
        eta: 0,
        currentName: '正在导出文件',
      });
      this._emitChanged(true);

      let outputs;
      let finalDuration = null;
      if (parts.length === 1) {
        const destination = path.join(workDir, `${safeFilename(task.title)}.mp4`);
        await engine.exportPart(stream.assetKey, 0, destination, { overwrite: true });
        outputs = [destination];
        finalDuration = await ffprobeDuration(destination) || task.duration;
      } else {
        const partsDir = path.join(workDir, 'parts');
        fs.mkdirSync(partsDir, { recursive: true });
        const downloadedParts = [];
        for (let index = 0; index < parts.length; index += 1) {
          if (this.isPauseRequested(task.id)) throw new PauseRequested();
          const part = parts[index];
          const destination = path.join(
            partsDir,
            `seg${String(part.segmentIndex || index + 1).padStart(2, '0')}_${part.trackName || 'Video1'}.mp4`,
          );
          await engine.exportPart(stream.assetKey, part.index, destination, { overwrite: true });
          downloadedParts.push({
            segment: { index: part.segmentIndex || index + 1, duration: part.duration },
            track: { name: part.trackName || 'Video1' },
            path: destination,
          });
        }
        if (task.mode === 'all') {
          outputs = downloadedParts.map((item) => item.path);
          finalDuration = task.duration;
        } else {
          if (this.isPauseRequested(task.id)) throw new PauseRequested();
          this._setProgress(task, { currentName: '正在合并分段' });
          this._emitChanged(true);
          const merged = await this._processMerge(task, workDir, downloadedParts, parts, resolveBinary('ffmpeg'));
          finalDuration = await ffprobeDuration(merged);
          const expectedDuration = parts.reduce((sum, part) => sum + (Number(part.duration) || 0), 0);
          const deviation = finalDuration != null && expectedDuration > 0 ? Math.abs(finalDuration - expectedDuration) : 0;
          if (finalDuration != null && expectedDuration > 0 && deviation > Math.max(10, expectedDuration * 0.03)) {
            task.warning = `合并后时长 ${humanDuration(finalDuration)} 与分段总时长偏差较大，分段已保留，请检查成片。`;
            outputs = [merged, ...downloadedParts.map((item) => item.path)];
          } else {
            outputs = [merged];
            for (const item of downloadedParts) fs.rmSync(item.path, { force: true });
            try { fs.rmdirSync(partsDir); } catch { /* ignore */ }
          }
        }
      }

      const totalSize = outputs.filter((file) => fs.existsSync(file)).reduce((sum, file) => sum + fs.statSync(file).size, 0);
      task.files = outputs;
      task.primary = outputs[0];
      task.size = totalSize;
      task.duration = finalDuration ?? task.duration;
      task.state = 'completed';
      task.error = null;
      task.errorCode = null;
      task.completedAt = new Date().toISOString();
      task.updatedAt = task.completedAt;
      task.progress = { ...(task.progress || {}), overall: 1, speed: 0, eta: 0, downloaded: totalSize, total: totalSize };
      this._save();
      this._emitChanged(true);
    } catch (error) {
      if (error instanceof PauseRequested || this.isPauseRequested(task.id)) {
        if (task.state !== 'queued') task.state = 'paused';
        task.error = null;
        task.errorCode = null;
        if (task.progress) {
          task.progress.speed = 0;
          task.progress.eta = null;
        }
        task.updatedAt = new Date().toISOString();
        this._save();
        this._emitChanged(true);
        return;
      }
      task.state = 'failed';
      task.error = error.message || String(error);
      task.errorCode = error instanceof SessionExpired ? 'AUTH_REQUIRED' : (error.code || null);
      if (task.progress) {
        task.progress.speed = 0;
        task.progress.eta = null;
      }
      task.updatedAt = new Date().toISOString();
      this._save();
      this._emitChanged(true);
      if (task.errorCode === 'AUTH_REQUIRED') this.emit('auth-required', task.error);
      else if (task.errorCode === 'WEBVPN_AUTH_REQUIRED') this.emit('webvpn-required', task.error);
    }
  }

  async _runTaskLegacy(task) {
    try {
      task.state = 'downloading';
      task.error = null;
      task.errorCode = null;
      task.warning = null;
      task.updatedAt = new Date().toISOString();
      const webvpn = typeof this.getWebVpn === 'function' ? this.getWebVpn() : null;
      const client = this.createClient?.() || new SmartClassClient({ cookieHeader: this.getCookieHeader(), webvpn, getRoute: this.getRoute });
      await client.syncClock();
      const resolved = await resolveMediaPlan(client, task.newId, task.mode);
      const { segments, ordered, totalExpected } = resolved;
      task.title = String(resolved.title || task.title);
      task.duration = resolved.duration || task.duration || null;
      const workDir = path.join(task.outDir, resolved.workDirName);
      fs.mkdirSync(workDir, { recursive: true });
      task.workDir = workDir;
      fs.writeFileSync(path.join(workDir, 'video.json'), JSON.stringify(resolved.plan, null, 2), 'utf8');

      const singleOutput = ordered.length === 1;
      const singlePath = path.join(workDir, `${safeFilename(task.title)}.mp4`);
      let completedBytes = 0;
      const downloaded = [];
      this._setProgress(task, { overall: 0, currentFile: 0, totalFiles: ordered.length, downloaded: 0, total: totalExpected, speed: 0, eta: null, currentName: '' });

      for (let i = 0; i < ordered.length; i += 1) {
        if (this.isPauseRequested(task.id)) throw new PauseRequested();
        const { segment, track } = ordered[i];
        const destination = singleOutput
          ? singlePath
          : path.join(workDir, 'parts', `seg${String(segment.index).padStart(2, '0')}_${track.name}.mp4`);
        const size = await this._downloadFile(client, task, track, destination, completedBytes, totalExpected, i + 1, ordered.length);
        completedBytes += size;
        downloaded.push({ segment, track, path: destination });
      }

      let outputs;
      let finalDuration = null;
      if (singleOutput) {
        outputs = [singlePath];
        finalDuration = await ffprobeDuration(singlePath);
      } else if (task.mode === 'all') {
        outputs = downloaded.map((item) => item.path);
      } else {
        if (this.isPauseRequested(task.id)) throw new PauseRequested();
        task.state = 'merging';
        this._setProgress(task, { overall: 1, speed: 0, eta: 0, currentName: '正在合并分段' });
        this._emitChanged(true);
        const merged = await this._processMerge(task, workDir, downloaded, segments, resolveBinary('ffmpeg'));
        finalDuration = await ffprobeDuration(merged);
        const expectedDuration = segments.reduce((sum, segment) => sum + (Number(segment.duration) || 0), 0);
        const deviation = finalDuration != null && expectedDuration > 0 ? Math.abs(finalDuration - expectedDuration) : 0;
        if (finalDuration != null && expectedDuration > 0 && deviation > Math.max(10, expectedDuration * 0.03)) {
          task.warning = `合并后时长 ${humanDuration(finalDuration)} 与分段总时长偏差较大，分段已保留，请检查成片。`;
          outputs = [merged, ...downloaded.map((item) => item.path)];
        } else {
          outputs = [merged];
          for (const item of downloaded) fs.rmSync(item.path, { force: true });
          try {
            fs.rmdirSync(path.join(workDir, 'parts'));
          } catch {
            // 目录非空或不存在均可忽略
          }
        }
      }

      const totalSize = outputs.filter((file) => fs.existsSync(file)).reduce((sum, file) => sum + fs.statSync(file).size, 0);
      task.files = outputs;
      task.primary = outputs[0];
      task.size = totalSize;
      task.duration = finalDuration ?? task.duration;
      task.state = 'completed';
      task.error = null;
      task.errorCode = null;
      task.completedAt = new Date().toISOString();
      task.updatedAt = new Date().toISOString();
      task.progress = { ...(task.progress || {}), overall: 1, speed: 0, eta: 0, downloaded: totalSize, total: totalSize };
      this._save();
      this._emitChanged(true);
    } catch (error) {
      if (error instanceof PauseRequested || this.isPauseRequested(task.id)) {
        if (task.state !== 'queued') task.state = 'paused';
        task.error = null;
        task.errorCode = null;
        if (task.progress) {
          task.progress.speed = 0;
          task.progress.eta = null;
        }
        task.updatedAt = new Date().toISOString();
        this._save();
        this._emitChanged(true);
        return;
      }
      task.state = 'failed';
      task.error = error.message || String(error);
      task.errorCode = error instanceof SessionExpired ? 'AUTH_REQUIRED' : (error.code || null);
      if (task.progress) {
        task.progress.speed = 0;
        task.progress.eta = null;
      }
      task.updatedAt = new Date().toISOString();
      this._save();
      this._emitChanged(true);
      if (task.errorCode === 'AUTH_REQUIRED') this.emit('auth-required', task.error);
      else if (task.errorCode === 'WEBVPN_AUTH_REQUIRED') this.emit('webvpn-required', task.error);
    }
  }
}

module.exports = { DownloadManager, resolveBinary, ffprobeDuration, asarUnpackedPath };
