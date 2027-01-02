'use strict';

const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  ipcMain,
  clipboard,
  safeStorage,
  shell,
  nativeTheme,
  screen,
  nativeImage,
  powerSaveBlocker,
  powerMonitor,
} = require('electron');
const QRCode = require('qrcode');
const {
  SmartClassClient,
  SessionExpired,
  NetworkError,
  QR_PAYLOAD_TEMPLATE,
  inspectVideo,
  publicInfo,
  sanitizeCourse,
  WebVpnAuthRequired,
  rawRequest,
  DEFAULT_BASE_URL,
} = require('./src/core');
const {
  JsonStore, SecureJsonStore, CredentialStore, safeStorageUnavailableMessage,
  isSafeStorageAvailableAsync, encryptStringSafeAsync, decryptStringSafeAsync,
  readEncryptedFile, writeEncryptedFile,
} = require('./src/store');
const { DownloadManager, resolveBinary } = require('./src/download-manager');
const { WebVpnManager } = require('./src/webvpn');
const { CampusRelay } = require('./src/campus-relay');
const { CampusSession, SharedCampusClient, IDLE_INTERVAL } = require('./src/campus-session');
const { CampusAiHost, CampusAiClient } = require('./src/campus-ai');
const { KnowledgeVault } = require('./src/knowledge-vault');
const { fingerprint } = require('./src/pi-agent-runtime');
const { MediaLibrary, resolveLocalDownloadSource, sanitizeCourseSnapshot } = require('./src/media-library');
const { catalogSemesters, campusMeetings, searchCampus, normalizeSemesters } = require('./src/core');
const { WeeklySynthesisService } = require('./src/weekly-synthesis-service');
const { groupCourses, selectLectures, sessionDate } = require('./src/aggregation');
const { buildSessionTimeline } = require('./src/session-timeline');
const { LocalMediaServer } = require('./src/media-server');
const { SummaryService } = require('./src/summarize');
const { createContentRepository } = require('./src/content-repository');
const { UnifiedMediaCacheService } = require('./src/media-cache-service');
const { ScreenshotService } = require('./src/screenshot-service');
const { FORMATS, safeName, writeStudyExport, exportStudyToDirectory } = require('./src/study-export');
const { PipelineService } = require('./src/pipeline-service');
const { SenseVoiceModelManager } = require('./src/sensevoice-model-manager');
const { TinyAsrModelManager } = require('./src/tinyasr-model-manager');
const { TimelineFrameService, SerialQueue, resolveMediaTimestamp } = require('./src/timeline-frame-service');
const { createOnlineStudyInput, resolveOnlineVisualTracks } = require('./src/online-study-input');
const { HostLockCoordinator } = require('./src/host-lock');
const { version: APP_VERSION } = require('./package.json');

const APP_NAME = 'BUCT 智慧课堂 · 播放与复习助手';

const cliArgs = process.argv.slice(app.isPackaged ? 1 : 2);
function argValue(name) {
  const idx = cliArgs.indexOf(name);
  return idx >= 0 && idx + 1 < cliArgs.length ? cliArgs[idx + 1] : null;
}

const dataDirOverride = argValue('--data-dir') || process.env.BUCT_APP_DATA_DIR;
if (dataDirOverride) app.setPath('userData', path.resolve(dataDirOverride));

// portable 与绿色版统一使用 electron-builder 的 appId（见 package.json build.appId）作为 AUMID；
// 启动器与 BUCT-SmartClass-Electron.exe 是两个不同的可执行文件，
// 显式使用相同值，任务栏才能把窗口归到同一个应用。
if (process.platform === 'win32') app.setAppUserModelId('cn.edu.buct.smartclass.desktop');

// 由 Windows 原生启动器拉起时，portable 外壳等待并在需要时结束启动器。
// 启动器结束后应用同步正常退出，避免核心进程残留并占用运行目录里的文件。
function watchLauncher(rawPid) {
  const pid = Number.parseInt(rawPid || '', 10);
  if (!Number.isInteger(pid) || pid <= 0 || pid === process.pid) return;
  const timer = setInterval(() => {
    let alive = true;
    try {
      process.kill(pid, 0);
    } catch {
      alive = false;
    }
    if (!alive) {
      clearInterval(timer);
      app.quit();
    }
  }, 1000);
  timer.unref();
}

let mainWindow = null;
let setupComplete = false;
let revealRequested = false;
let credentials = null;
let favoritesStore = null;
let settingsStore = null;
let webvpn = null;
let campusSession = null;
let campusAiHost = null;
let campusAiClient = null;
let tray = null;
let backgroundTimer = null;
let sessionCheckedAt = 0;
let restoreAttemptAt = 0;
let pathCheckedAt = 0;
let sharedPoll = null;
let sharedView = '';
let workspaceScope = null;
let workspaceSwitch = null;
const workspaceCalls = new Set();
const campusRelay = new CampusRelay(undefined, {
  diagnostic: ({ phase, code, status, elapsedMs }) => {
    console.warn('[智慧课堂中转]', { phase, status, elapsedMs, code: /^[A-Z0-9_]{1,48}$/.test(code || '') ? code : 'UPSTREAM_ERROR' });
  },
  control: {
    call: (operation, params) => dispatchCampusOperation(operation, params),
    media: (token, options) => campusSession.media(token, options),
    aiResultStream: (jobId, file, opts) => {
      if (!campusRelay.host || !campusSession || !campusAiHost) {
        throw new NetworkError('校园中转未开启。', 'CAMPUS_AI_UNAVAILABLE');
      }
      if (workspaceSwitch || (settingsStore.get().localAccountWorkspace || null) !== workspaceScope) {
        throw new NetworkError('校园电脑正在切换账号，请稍后重试。', 'CAMPUS_RELAY_TIMEOUT');
      }
      return campusAiHost.openResultStream(campusSession.state().scope, jobId, file, opts);
    },
  },
  onChange: () => {
    if (setupComplete && !quitFinalizing) setImmediate(() => syncCampusState().catch(() => {}));
  },
});
let manager = null;
let cacheManager = null;
let mediaLibrary = null;
let mediaServer = null;
let contentRepository = null;
let mediaEngine = null;
let screenshotService = null;
let timelineFrameService = null;
let frameQueue = null;
let favoriteCourses = [];
let summaryService = null;
const apiKeyRoles = ['text', 'vision', 'asr'];
const apiKeyCache = new Map();
const summarySettingsQueue = new SerialQueue();
let apiKeysHydration;
let webvpnHydration;
let credentialHydration;
let pairingHydration;
let secureStorageHydration;
let encryptedStoragePaths = [];
let secureStorageProbe = null;
let secureStorageNotification = null;
let senseVoiceModelManager = null;
let tinyAsrModelManager = null;
let loginState = null;
let startupError = null;
const hostLock = new HostLockCoordinator({ localMediaConcurrency: 1 });
const summaryJobs = new Map();
let campusAuthVideosCache = null;
let mediaUpdateTimer = null;
let runtimeCapabilities = null;
let mediaServerPromise = null;
let mediaInfrastructurePromise = null;
let sessionValidationPromise = null;
let sessionValidationScheduled = false;
const engineFillJobs = new Map();
let engineFillUpdateTimer = null;
let pipelineService = null;
let powerSaveBlockerId = null;
let quitFinalizing = false;
let routeFallbackBusy = false;
let lastRouteFallbackAt = 0;
const execFileAsync = promisify(execFile);

function send(channel, payload) {
  if (channel === 'summary:update' && payload?.newId) studyIndex.delete(String(payload.newId));
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function scheduleMediaUpdate() {
  if (mediaUpdateTimer) return;
  mediaUpdateTimer = setTimeout(() => {
    mediaUpdateTimer = null;
    send('media:updated');
  }, 250);
}

async function readEncryptedSettingAsync(filePath) {
  const raw = readEncryptedFile(filePath);
  if (!raw) return '';
  try {
    if (!await isSafeStorageAvailableAsync(safeStorage)) return '';
    const { result, shouldReEncrypt } = await decryptStringSafeAsync(safeStorage, Buffer.from(raw.slice(4), 'base64'));
    if (shouldReEncrypt) {
      try {
        const encrypted = await encryptStringSafeAsync(safeStorage, result);
        if (readEncryptedFile(filePath) === raw) writeEncryptedFile(filePath, encrypted);
      } catch {
        // Keep the decrypted key available if rotation fails.
      }
    }
    return result;
  } catch {
    console.warn(`[BUCT] 无法解密加密配置 ${path.basename(filePath)}（钥匙串可能未解锁或授权已变更）`);
    return '';
  }
}

async function writeEncryptedSettingAsync(filePath, value) {
  const key = String(value || '').trim();
  if (!key) {
    fs.rmSync(filePath, { force: true });
    return;
  }
  if (!await isSafeStorageAvailableAsync(safeStorage).catch(() => false)) {
    throw new Error(safeStorageUnavailableMessage('LLM API Key'));
  }
  writeEncryptedFile(filePath, await encryptStringSafeAsync(safeStorage, key));
}

function probeSecureStorageAvailability() {
  if (!secureStorageProbe) {
    secureStorageProbe = isSafeStorageAvailableAsync(safeStorage).catch(() => {
      secureStorageProbe = null;
      return false;
    });
  }
  return secureStorageProbe;
}

async function bootstrapSecureStorage() {
  const probe = secureStorageProbe || (encryptedStoragePaths.some(readEncryptedFile)
    ? probeSecureStorageAvailability()
    : null);
  let availability = null;
  const availabilityReady = probe?.then((available) => { availability = available; });
  let timer;
  try {
    await Promise.race([
      Promise.all([secureStorageHydration, availabilityReady]),
      new Promise((resolve) => {
        timer = setTimeout(resolve, 1500);
      }),
    ]);
    if (probe && availability === null && secureStorageNotification !== probe) {
      secureStorageNotification = probe;
      probe.then((available) => send('runtime:secureStorage', { available })).catch(() => {});
    }
    return availability;
  } finally {
    clearTimeout(timer);
  }
}

function serializeError(error) {
  let code = error && error.code ? String(error.code) : 'APP_ERROR';
  if (error instanceof SessionExpired) code = 'AUTH_REQUIRED';
  const transportCode = /^[A-Z0-9_]{1,48}$/.test(error?.transportCode || '') ? error.transportCode : undefined;
  return { code, message: error && error.message ? String(error.message) : String(error), ...(transportCode ? { transportCode } : {}) };
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    if (workspaceSwitch) await workspaceSwitch.catch(() => {});
    const call = Promise.resolve().then(() => fn(...args));
    workspaceCalls.add(call);
    try {
      return { ok: true, data: await call };
    } catch (error) {
      return { ok: false, error: serializeError(error) };
    } finally {
      workspaceCalls.delete(call);
    }
  });
}

function sharedClientMode() {
  return campusRelay.client?.shared || (!campusRelay.host && campusRelay.saved?.role === 'client'
    && campusRelay.saved.shared && !campusRelay.saved.paused);
}

function currentUser() {
  return sharedClientMode() ? campusRelay.client?.state?.user || null : credentials.load()?.user || null;
}

function hasSession() {
  return sharedClientMode() ? Boolean(campusRelay.client?.state?.user) : Boolean(storedCookie());
}

function workspaceRoot() {
  const base = app.getPath('userData');
  return workspaceScope ? path.join(base, 'paired-workspaces', workspaceScope) : base;
}

function storedCookie() {
  return sharedClientMode() ? '' : credentials.load()?.cookieHeader || '';
}

function webVpnEnabled() {
  return !campusRelay.client && !campusRelay.host && !sharedClientMode()
    && Boolean(settingsStore && settingsStore.get().webvpnEnabled);
}

function campusRoute() {
  return { relay: campusRelay.client, webvpn: webVpnEnabled() ? webvpn : null };
}

function createClient(cookieHeader = storedCookie()) {
  if (sharedClientMode()) {
    if (!campusRelay.client?.shared) throw new NetworkError('校园中转正在重连，请稍后重试。', 'CAMPUS_RELAY_DISCONNECTED');
    return new SharedCampusClient(campusRelay.client);
  }
  const route = campusRoute();
  return new SmartClassClient({
    cookieHeader,
    getRoute: () => route,
  });
}

async function renderQr(guid, ttl) {
  const payload = QR_PAYLOAD_TEMPLATE.replace('{guid}', guid);
  const dataUrl = await QRCode.toDataURL(payload, {
    errorCorrectionLevel: 'M', margin: 2, width: 300,
    color: { dark: '#0B1220', light: '#FFFFFF' },
  });
  return { guid, ttl, dataUrl };
}

async function dispatchCampusOperation(operation, params = {}) {
  if (!campusRelay.host || !campusSession) throw new NetworkError('校园中转未开启。');
  if (!['state', 'qr-start', 'qr-poll'].includes(operation)
      && (workspaceSwitch || (settingsStore.get().localAccountWorkspace || null) !== workspaceScope)) {
    throw new NetworkError('校园电脑正在切换账号，请稍后重试。', 'CAMPUS_RELAY_TIMEOUT');
  }
  const data = params && typeof params === 'object' ? params : {};
  switch (operation) {
    case 'state':
      return campusSession.state();
    case 'qr-start': {
      const challenge = await campusSession.startQr();
      return { guid: challenge.guid, ttl: Math.max(1, Math.ceil((challenge.expiresAt - Date.now()) / 1000)) };
    }
    case 'qr-poll':
      return campusSession.pollQr(data.guid);
    case 'courses':
      return campusSession.withSession(async client => {
        await client.syncClock();
        return client.getMyVideos({ sort: ['StartTime', 'Title', 'VideoViewTimes'].includes(data.sort) ? data.sort : 'StartTime' });
      });
    case 'semesters':
      return campusSession.withSession(client => client.getSchoolYears());
    case 'video':
      return campusSession.video(data.id);
    case 'ai-submit':
      return campusAiHost.submit(campusSession.state().scope, data);
    case 'ai-status':
      return campusAiHost.status(campusSession.state().scope, data.id);
    case 'ai-cancel':
      return campusAiHost.cancel(campusSession.state().scope, data.id);
    case 'ai-result':
      return campusAiHost.result(campusSession.state().scope, data.id, data.file ?? null);
    case 'ai-catalog': {
      const scope = campusSession.state().scope;
      if (!scope) throw new SessionExpired();
      const [states, docs] = await Promise.all([
        contentRepository.listAiStates({ limit: 2000 }),
        contentRepository.listKnowledgeDocs({ limit: 500 }),
      ]);
      const summaries = [];
      const transcripts = [];
      for (const row of states) {
        if (!row?.key?.startsWith('summary:') || !row.data || typeof row.data !== 'object') continue;
        const lectureId = row.subjectId || row.key.slice('summary:'.length).split(':')[0];
        if (!lectureId) continue;
        const payload = row.data;
        const hasSummary = (typeof payload.overview === 'string' && payload.overview.trim().length > 0)
          || (Array.isArray(payload.sections) && payload.sections.length > 0);
        const hasTranscript = Boolean(payload.transcript?.complete)
          || (Array.isArray(payload.transcript?.segments) && payload.transcript.segments.length > 0);
        if (hasSummary) {
          summaries.push({
            lectureId,
            key: row.key,
            updatedAt: row.updatedAt,
            generatedAt: payload.meta?.generatedAt || row.updatedAt,
            title: payload.title || payload.meta?.title || '',
          });
        }
        if (hasTranscript) {
          transcripts.push({
            lectureId,
            key: row.key,
            updatedAt: row.updatedAt,
            transcriptUpdatedAt: payload.meta?.transcriptUpdatedAt || row.updatedAt,
            segments: payload.transcript?.segments?.length || 0,
            complete: Boolean(payload.transcript?.complete),
          });
        }
      }
      const knowledge = docs.map((d) => ({
        id: d.id,
        scopeType: d.scopeType,
        scopeKey: d.scopeKey,
        courseKey: d.courseKey,
        courseName: d.courseName,
        title: d.title,
        engine: d.engine,
        lectureIds: d.lectureIds,
        updatedAt: d.updatedAt,
      }));
      return { scope, summaries, transcripts, knowledge };
    }
    case 'ai-changes': {
      const scope = campusSession.state().scope;
      if (!scope) throw new SessionExpired();
      const since = typeof data.since === 'string' && data.since.trim() ? data.since.trim() : null;
      const cursor = new Date().toISOString();
      const [aiStates, allDocs, tombstones] = await Promise.all([
        contentRepository.listAiStates({ since, limit: 500 }),
        contentRepository.listKnowledgeDocs({ limit: 500 }),
        contentRepository.listAiTombstones({ since, limit: 500 }),
      ]);
      return {
        cursor,
        aiStates: aiStates.filter((row) => row?.key && !row.key.startsWith('campus:sync-cursor:')),
        knowledgeDocs: allDocs
          .filter((d) => !since || (d.updatedAt && d.updatedAt > since))
          .map(({ vaultPath, ...rest }) => rest),
        tombstones,
      };
    }
    default:
      throw new NetworkError('校园中转不支持此操作。');
  }
}

async function syncCampusState() {
  if (sharedPoll || quitFinalizing) return sharedPoll;
  sharedPoll = (async () => {
    await Promise.all([credentialHydration, pairingHydration]);
    if (quitFinalizing) return;
    if (!campusRelay.client && !campusRelay.host && Date.now() - restoreAttemptAt >= 15000) {
      restoreAttemptAt = Date.now();
      await campusRelay.restore();
    }
    if (campusRelay.host) await campusSession.prepare();
    if ((campusRelay.client || campusRelay.host) && Date.now() - pathCheckedAt >= 15000) {
      pathCheckedAt = Date.now();
      campusRelay.refreshPath().catch(() => {});
    }
    const relay = campusRelay.client;
    if (relay?.shared) {
      try {
        const state = await relay.call('state', {}, 6000);
        if (campusRelay.client !== relay) return;
        relay.state = state;
        relay.reconnecting = false;
        if (/^[a-f0-9]{32}$/.test(state.scope || '') && campusRelay.saved?.scope !== state.scope) {
          await campusRelay.remember({ ...campusRelay.saved, scope: state.scope });
        }
      } catch {
        relay.reconnecting = true; // Keep the shared account while reconnecting.
      }
    }
    const pendingScope = sharedClientMode() ? relay?.state?.scope || campusRelay.saved?.scope || 'pending'
      : settingsStore.get().localAccountWorkspace;
    const nextScope = pendingScope ? (/^[a-f0-9]{32}$/.test(pendingScope) ? pendingScope : 'pending') : null;
    if (nextScope !== workspaceScope && !workspaceSwitch) {
      workspaceSwitch = changeWorkspace(nextScope).finally(() => { workspaceSwitch = null; });
      await workspaceSwitch;
      if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.reload();
    }
    const hostScope = campusRelay.host ? campusSession.state().scope : null;
    if (campusAiHost?.active && campusAiHost.active.scope !== hostScope) campusAiHost.active.controller.abort();
    if (hostScope) campusAiHost?.tick(hostScope);
    campusAiClient?.sync()?.catch(() => {});
    const active = campusRelay.host || campusRelay.client;
    const state = {
      shared: Boolean(sharedClientMode() || campusRelay.host),
      connected: Boolean(active),
      reconnecting: Boolean(campusRelay.client?.reconnecting),
      mode: campusRelay.host ? 'host' : campusRelay.client ? 'client' : 'idle',
      savedRole: campusRelay.saved?.role || '',
      paused: Boolean(campusRelay.saved?.paused),
      ...(active ? { localIp: active.localIp, peerIp: active.peerIp, port: active.port } : {}),
      user: currentUser(),
      pendingAccount: Boolean(campusSession?.pendingAccount),
    };
    const view = JSON.stringify(state);
    if (sharedView !== view) {
      sharedView = view;
      send('campusRelay:state', state);
      updateBackgroundTray();
    }
  })().finally(() => { sharedPoll = null; });
  return sharedPoll;
}

function webVpnInfo() {
  return { ...webvpn.describe(), enabled: webVpnEnabled() };
}

function ensureDownloadDir(dir = workspaceScope
  ? path.join(settingsStore.get().downloadDir, `双机绑定-${workspaceScope}`) : settingsStore.get().downloadDir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    throw new Error(`无法创建或访问下载目录“${dir}”：${error.message}。请在下载管理中更改保存位置。`);
  }
  return dir;
}

async function binaryAvailableAsync(kind) {
  try {
    const binary = resolveBinary(kind);
    if (path.isAbsolute(binary)) fs.accessSync(binary, fs.constants.X_OK);
    await execFileAsync(binary, ['-version'], {
      timeout: 10000,
      windowsHide: true,
      maxBuffer: 1024 * 1024,
    });
    return true;
  } catch {
    return false;
  }
}

async function probeRuntime() {
  const [ffmpeg, ffprobe] = await Promise.all([
    binaryAvailableAsync('ffmpeg'),
    binaryAvailableAsync('ffprobe'),
  ]);
  runtimeCapabilities = { ffmpegAvailable: ffmpeg && ffprobe, ffmpeg, ffprobe };
  send('runtime:capabilities', runtimeCapabilities);
  return runtimeCapabilities;
}

async function directRouteReachable() {
  try {
    const response = await rawRequest(`${DEFAULT_BASE_URL}/`, {
      method: 'HEAD',
      timeout: 6000,
      maxBytes: 1024,
    });
    return Number(response.statusCode) > 0 && Number(response.statusCode) < 500;
  } catch {
    return false;
  }
}

async function recoverMediaRoute({ error } = {}) {
  if (campusRelay.client || campusRelay.host || sharedClientMode() || routeFallbackBusy || Date.now() - lastRouteFallbackAt < 15000) return false;
  routeFallbackBusy = true;
  try {
    if (webVpnEnabled()) {
      if (!(await directRouteReachable()) || campusRelay.client) return false;
      settingsStore.set({ ...settingsStore.get(), webvpnEnabled: false });
      lastRouteFallbackAt = Date.now();
      send('route:changed', {
        route: 'direct',
        message: 'WebVPN 传输失败，已自动切换到校园直连。',
        webVpn: webVpnInfo(),
      });
      return true;
    }
    const check = await webvpn.validateSaved();
    if (check.state !== 'valid' || campusRelay.client) return false;
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
    lastRouteFallbackAt = Date.now();
    send('route:changed', {
      route: 'webvpn',
      message: `校园直连不可用，已自动切换到 WebVPN（${error?.message ? '网络错误' : '传输失败'}）。`,
      webVpn: webVpnInfo(),
    });
    return true;
  } catch {
    return false;
  } finally {
    routeFallbackBusy = false;
  }
}

async function validateStoredSession() {
  if (sharedClientMode()) return currentUser();
  if (campusRelay.host) {
    try { await campusSession.keepAlive(true); } catch (error) {
      if (error instanceof SessionExpired) send('session:validated', { user: null, expired: true });
    }
    return currentUser();
  }
  if (sessionValidationPromise) return sessionValidationPromise;
  sessionValidationPromise = (async () => {
    const stored = credentials.load();
    if (!stored || !stored.cookieHeader) return null;
    try {
      const client = createClient(stored.cookieHeader);
      await client.syncClock();
      const user = await client.whoami();
      if (!user) {
        credentials.clear();
        send('session:validated', { user: null, expired: true });
        return null;
      }
      await credentials.saveAsync(client.getCookieHeader(), user);
      send('session:validated', { user, expired: false });
      return user;
    } catch (error) {
      if (error instanceof SessionExpired) {
        credentials.clear();
        send('session:validated', { user: null, expired: true });
        return null;
      }
      return stored.user || null;
    }
  })();
  try {
    return await sessionValidationPromise;
  } finally {
    sessionValidationPromise = null;
  }
}

function resolveLocalAsrCli() {
  if (process.env.BUCT_WHISPER_CLI) return process.env.BUCT_WHISPER_CLI;
  const managed = path.join(
    app.getPath('userData'), 'ai-tools', 'whisper', process.platform === 'win32' ? 'whisper-cli.exe' : 'whisper-cli',
  );
  if (fs.existsSync(managed)) return managed;
  if (process.platform === 'darwin') {
    for (const candidate of ['/opt/homebrew/bin/whisper-cli', '/usr/local/bin/whisper-cli']) {
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return managed;
}

function isExecutableFile(filePath) {
  try {
    if (!filePath || !fs.statSync(filePath).isFile()) return false;
    fs.accessSync(filePath, fs.constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

function resolveMacNodeForScript(binCandidate) {
  const candidates = [];
  if (binCandidate) candidates.push(path.join(path.dirname(binCandidate), 'node'));
  candidates.push('/opt/homebrew/bin/node', '/usr/local/bin/node');
  for (const dir of String(process.env.PATH || '').split(path.delimiter)) {
    if (dir) candidates.push(path.join(dir, 'node'));
  }
  for (const candidate of candidates) {
    if (isExecutableFile(candidate)) return candidate;
  }
  return null;
}

function resolveMacMcpServerConfig(dataDir) {
  const pathDirs = String(process.env.PATH || '').split(path.delimiter).filter(Boolean);
  const binCandidates = [
    '/opt/homebrew/bin/buct-sc',
    '/usr/local/bin/buct-sc',
    path.join(os.homedir(), '.local', 'bin', 'buct-sc'),
    ...pathDirs.map((dir) => path.join(dir, 'buct-sc')),
  ];
  const seen = new Set();
  for (const candidate of binCandidates) {
    if (!candidate || seen.has(candidate)) continue;
    seen.add(candidate);
    if (!fs.existsSync(candidate)) continue;
    let resolved;
    try {
      resolved = fs.realpathSync(candidate);
    } catch {
      continue;
    }
    if (!resolved.endsWith('.js')) continue;
    const nodePath = resolveMacNodeForScript(candidate);
    if (nodePath) {
      return {
        cliCommand: candidate,
        cliInstalled: true,
        mcpJson: {
          mcpServers: {
            'buct-smartclass': {
              command: nodePath,
              args: [resolved, 'mcp'],
              env: { BUCT_APP_DATA_DIR: dataDir },
            },
          },
        },
      };
    }
  }
  const devScript = path.join(__dirname, '..', 'cli', 'bin', 'buct-sc.js');
  if (!app.isPackaged && fs.existsSync(devScript)) {
    let resolved = devScript;
    try { resolved = fs.realpathSync(devScript); } catch { /* ignore */ }
    const nodePath = resolveMacNodeForScript(null);
    if (nodePath) {
      return {
        cliCommand: 'buct-sc',
        cliInstalled: true,
        mcpJson: {
          mcpServers: {
            'buct-smartclass': {
              command: nodePath,
              args: [resolved, 'mcp'],
              env: { BUCT_APP_DATA_DIR: dataDir },
            },
          },
        },
      };
    }
  }
  return {
    cliCommand: 'buct-sc',
    cliInstalled: false,
    mcpJson: {
      mcpServers: {
        'buct-smartclass': {
          command: 'buct-sc',
          args: ['mcp'],
          env: {
            BUCT_APP_DATA_DIR: dataDir,
            PATH: '/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
          },
        },
      },
    },
  };
}

function getSummaryService() {
  if (!summaryService) {
    summaryService = new SummaryService({
      dataDir: path.join(workspaceRoot(), 'data'),
      settingsDir: path.join(app.getPath('userData'), 'data'),
      ffmpegPath: resolveBinary('ffmpeg'),
      ffprobePath: resolveBinary('ffprobe'),
      getApiKey: (role = 'text') => apiKeyCache.get(role) || apiKeyCache.get('legacy')
        || (role === 'asr' ? process.env.DEEPSEEK_API_KEY || '' : ''),
      setApiKey: () => { throw new Error('请通过 summary:saveSettings 异步保存 API Key。'); },
      repository: contentRepository,
      localAsrCli: resolveLocalAsrCli(),
      localAsrModel: process.env.BUCT_WHISPER_MODEL || path.join(app.getPath('userData'), 'models', 'ggml-small.bin'),
    });
  }
  return summaryService;
}

async function readStudy(newId) {
  const id = String(newId || '');
  const cached = getSummaryService().getCached(id);
  const state = await contentRepository.getAiState(`summary:${id}`);
  if (!state?.data?.transcript) return cached;
  return { ...(cached || state.data), transcript: state.data.transcript };
}

function getSenseVoiceModelManager() {
  if (!senseVoiceModelManager) {
    senseVoiceModelManager = new SenseVoiceModelManager({
      dataDir: path.join(app.getPath('userData'), 'data', 'models'),
      onUpdate: (status) => send('models:sensevoiceUpdate', status),
    });
  }
  return senseVoiceModelManager;
}

function getTinyAsrModelManager() {
  if (!tinyAsrModelManager) {
    tinyAsrModelManager = new TinyAsrModelManager({
      dataDir: path.join(app.getPath('userData'), 'data', 'models'),
      onUpdate: (status) => send('models:tinyasrUpdate', status),
    });
  }
  return tinyAsrModelManager;
}

async function ensureLocalMediaServer() {
  if (mediaServer) return mediaServer;
  if (!mediaServerPromise) {
    const server = new LocalMediaServer({
      getSource: (newId) => mediaLibrary.getPlayableSource(newId, manager.list(), cacheManager.list()),
    });
    mediaServerPromise = server.start().then(() => {
      mediaServer = server;
      return server;
    }).finally(() => {
      mediaServerPromise = null;
    });
  }
  return mediaServerPromise;
}

async function ensureMediaInfrastructure() {
  if (mediaServer && mediaEngine) return true;
  if (!mediaInfrastructurePromise) {
    mediaInfrastructurePromise = (async () => {
      const server = await ensureLocalMediaServer();
      const engine = new UnifiedMediaCacheService({
        cacheRoot: path.join(workspaceRoot(), 'media-cache-v2'),
        repository: contentRepository,
        createClient: () => createClient(),
        chunkSize: 2 * 1024 * 1024,
        concurrency: 4,
        maxConcurrency: 6,
        getFillConcurrency: () => campusRelay.client ? 1 : undefined,
        lookaheadChunks: 6,
        getLookaheadChunks: (normal) => campusRelay.client && campusRelay.client.route !== 'direct' ? 2 : normal,
        onTransportFailure: recoverMediaRoute,
      });
      await engine.init();
      engine.setMediaServer(server);
      server.setStreamHandler((req, res, parsed) => engine.handleRequest(req, res, parsed));
      engine.on('refreshed', () => scheduleMediaUpdate());
      engine.store.on('chunk', (record) => {
        const job = engineFillJobs.get(record.assetKey);
        if (!job) return;
        const added = Number(record.bytes) || 0;
        const nextBytes = job.downloadedBytes + added;
        job.downloadedBytes = job.totalBytes > 0 ? Math.min(job.totalBytes, nextBytes) : nextBytes;
        const elapsedSec = Math.max(0.2, (Date.now() - job.startedAt) / 1000);
        job.speed = job.downloadedBytes / elapsedSec;
        job.eta = job.speed > 0 && job.totalBytes > job.downloadedBytes
          ? (job.totalBytes - job.downloadedBytes) / job.speed
          : 0;
        scheduleEngineFillUpdate();
      });
      mediaEngine = engine;
      startupError = null;
      return true;
    })().catch((error) => {
      mediaEngine = null;
      startupError = `本地媒体服务启动失败：${error.message}`;
      throw error;
    }).finally(() => {
      mediaInfrastructurePromise = null;
    });
  }
  return mediaInfrastructurePromise;
}

async function reloadFavoriteCourses() {
  const rows = await contentRepository.listFavorites('course');
  const legacy = Array.isArray(favoritesStore?.get()) ? favoritesStore.get() : [];
  const legacyById = new Map(legacy.map((item) => [String(item.NewID || item.newId || item.id || item), item]));
  const ids = rows.map((row) => row.scopeId);
  const courses = await contentRepository.getCourseMap(ids);
  favoriteCourses = rows.map((row) => ({
    ...(legacyById.get(row.scopeId) || {}),
    ...(courses[row.scopeId] || {}),
    NewID: row.scopeId,
    FavoritedAt: row.createdAt,
  }));
  return favoriteCourses;
}

function mergeEngineAssets(items, assets) {
  const merged = [...items];
  const byId = new Map(merged.map((item) => [String(item.newId), item]));
  for (const asset of assets || []) {
    if (!asset || asset.state === 'removed') continue;
    const id = String(asset.lectureId || '');
    if (!id) continue;
    let item = byId.get(id);
    if (!item) {
      if (asset.state !== 'complete' && !asset.pinned && !asset.exportedPath) continue;
      const course = mediaLibrary.getCourse(id) || {};
      item = {
        id,
        newId: id,
        title: course.Title || asset.title || '未命名录播',
        courseName: course.CourseName || '',
        teacher: course.Teachers || '',
        startTime: course.StartTime || '',
        duration: Number(course.Duration) || Number(asset.duration) || 0,
        cover: course.Cover || '',
        course,
        filePath: asset.exportedPath || null,
        size: Number(asset.totalBytes) || 0,
        mode: asset.mode || 'auto',
        taskId: asset.assetKey,
        local: false,
        cached: true,
        localSize: 0,
        cacheSize: Number(asset.totalBytes) || 0,
        localTaskId: null,
        cacheTaskId: asset.assetKey,
        assetKey: asset.assetKey,
        sources: [],
        tags: mediaLibrary.getTags(id),
        favorite: favoriteCourses.some((entry) => String(entry.NewID) === id),
        position: mediaLibrary.getPlayback(id).position,
        completed: mediaLibrary.getPlayback(id).completed,
        playbackRate: mediaLibrary.getPlayback(id).playbackRate,
        lastPlayedAt: mediaLibrary.getPlayback(id).lastPlayedAt,
        completedAt: asset.updatedAt || null,
      };
      byId.set(id, item);
      merged.push(item);
    }
    const offlineReady = asset.state === 'complete' || Boolean(asset.exportedPath && fs.existsSync(asset.exportedPath));
    item.cached = Boolean(item.cached || offlineReady);
    item.streaming = !offlineReady;
    if (offlineReady) item.cacheSize = Math.max(Number(item.cacheSize) || 0, Number(asset.totalBytes) || 0);
    item.assetsByMode = item.assetsByMode || {};
    item.assetsByMode[asset.mode || 'auto'] = {
      assetKey: asset.assetKey,
      mode: asset.mode || 'auto',
      state: asset.state,
      retention: asset.retention || (asset.exportedPath ? 'exported' : (asset.pinned ? 'pinned' : 'ephemeral')),
      offlineReady,
      totalBytes: Number(asset.totalBytes) || 0,
      exportedPath: asset.exportedPath || null,
    };
    if (!item.assetKey || offlineReady) {
      item.assetKey = asset.assetKey;
      item.cacheTaskId = asset.assetKey;
    }
    item.sources = Array.isArray(item.sources) ? item.sources : [];
    if (!item.sources.some((source) => source.assetKey === asset.assetKey)) {
      item.sources.push({
        source: 'engine',
        assetKey: asset.assetKey,
        size: Number(asset.totalBytes) || 0,
        mode: asset.mode || 'auto',
        completedAt: asset.updatedAt || null,
      });
    }
  }
  return merged.sort((a, b) => String(b.lastPlayedAt || b.startTime || '').localeCompare(String(a.lastPlayedAt || a.startTime || '')));
}

function engineFillTaskList() {
  return [...engineFillJobs.values()].map((job) => ({
    id: job.assetKey,
    newId: job.lectureId,
    title: job.title || '录播',
    mode: job.mode || 'auto',
    trackLabel: { auto: '主画面', VGA: '课件录屏优先', all: '全部机位' }[job.mode] || job.mode,
    outDir: '',
    state: job.state,
    progress: {
      overall: job.totalBytes > 0 ? Math.min(1, job.downloadedBytes / job.totalBytes) : 0,
      downloaded: job.downloadedBytes,
      total: job.totalBytes,
      speed: job.speed || 0,
      eta: job.eta || null,
      currentName: '分块缓存',
    },
    files: job.exportedPath ? [job.exportedPath] : [],
    primary: job.exportedPath || null,
    error: job.error || null,
    warning: null,
    assetKey: job.assetKey,
  }));
}

function scheduleEngineFillUpdate(force = false) {
  if (!force && engineFillUpdateTimer) return;
  const flush = () => {
    engineFillUpdateTimer = null;
    send('media:cacheUpdate', [...engineFillTaskList(), ...cacheManager.list()]);
    scheduleMediaUpdate();
  };
  if (force) flush();
  else engineFillUpdateTimer = setTimeout(flush, 250);
}

function startEngineFill(assetKey, metadata = {}) {
  if (!mediaEngine) throw new Error('媒体引擎尚未就绪。');
  const existing = engineFillJobs.get(assetKey);
  if (existing && existing.state === 'downloading') return existing;
  if (existing && existing.state === 'completed') return existing;
  const job = existing || {
    assetKey,
    lectureId: String(metadata.lectureId || ''),
    title: metadata.title || '录播',
    mode: metadata.mode || 'auto',
    downloadedBytes: 0,
    totalBytes: Number(metadata.totalBytes) || 0,
    exportedPath: metadata.exportedPath || null,
  };
  Object.assign(job, {
    ...metadata,
    state: 'downloading',
    error: null,
    startedAt: Date.now(),
    speed: 0,
    eta: null,
  });
  engineFillJobs.set(assetKey, job);
  scheduleEngineFillUpdate(true);
  Promise.resolve()
    .then(() => mediaEngine.fill(assetKey, { priority: 2 }))
    .then(async (result) => {
      job.state = 'completed';
      job.downloadedBytes = Number(result.totalBytes) || job.downloadedBytes;
      job.totalBytes = Number(result.totalBytes) || job.totalBytes;
      job.contentDigest = result.contentDigest;
      scheduleEngineFillUpdate(true);
      scheduleMediaUpdate();
    })
    .catch((error) => {
      if (error?.code === 'TASK_CANCELLED') job.state = 'paused';
      else {
        job.state = 'failed';
        job.error = error?.message || String(error);
        if (error?.code === 'AUTH_REQUIRED' || /登录|会话/.test(job.error)) send('auth:required', job.error);
        if (error?.code === 'WEBVPN_AUTH_REQUIRED') send('webvpn:required', job.error);
      }
      scheduleEngineFillUpdate(true);
      scheduleMediaUpdate();
    });
  return job;
}

function screenshotRoot() {
  return path.join(workspaceRoot(), 'data', 'screenshots');
}

function isInsideDirectory(root, target) {
  const relative = path.relative(path.resolve(root), path.resolve(String(target || '')));
  return Boolean(relative) && !relative.startsWith('..') && !path.isAbsolute(relative);
}

function screenshotPayload(row, { includeThumbnail = true } = {}) {
  if (!row) return null;
  const result = { ...row };
  if (!includeThumbnail || !row.filePath || !fs.existsSync(row.filePath)) return result;
  try {
    const image = nativeImage.createFromPath(row.filePath);
    if (image.isEmpty()) return result;
    const size = image.getSize();
    result.width = result.width || size.width;
    result.height = result.height || size.height;
    const thumb = size.width > 480 ? image.resize({ width: 480 }) : image;
    result.thumbnail = `data:image/jpeg;base64,${thumb.toJPEG(78).toString('base64')}`;
  } catch {
    // A missing/broken screenshot should not break the whole notes panel.
  }
  return result;
}

function screenshotDataUrl(row) {
  if (!row?.filePath || !fs.existsSync(row.filePath)) throw new Error('截图文件不存在。');
  const image = nativeImage.createFromPath(row.filePath);
  if (image.isEmpty()) throw new Error('截图文件损坏，无法读取。');
  return image.toDataURL();
}

async function resolveScreenshotInput({ newId, assetKey = null, positionMs = 0, trackId = null, viewSessionId = null, downloadTaskId = null }) {
  const id = String(newId || '');
  if (!id) throw new Error('缺少录播 NewID。');
  let asset = null;
  let selectedTrackId = String(trackId || 'default');
  if (viewSessionId) {
    await ensureMediaInfrastructure();
    try {
      const selected = await mediaEngine.getAnalysisTrack(viewSessionId, trackId || 'VGA');
      asset = selected.asset;
      selectedTrackId = selected.track.id;
    } catch (error) {
      if (!/双视角播放会话/.test(String(error?.message || ''))) throw error;
    }
  }
  if (!asset && assetKey) {
    asset = await contentRepository.getMediaAsset(String(assetKey));
    if (asset && String(asset.lectureId) !== id) throw new Error('媒体视角与课程不匹配。');
  }
  if (!asset && !viewSessionId) {
    const tasks = manager.list();
    const download = !assetKey && downloadTaskId != null
      ? resolveLocalDownloadSource(mediaLibrary, downloadTaskId, id, tasks)
      : null;
    const local = download?.source || mediaLibrary.getPlayableSource(id, tasks, cacheManager.list());
    if (local?.filePath) {
      const duration = Number(local.duration) || 0;
      return {
        input: local.filePath,
        parts: [{ filePath: local.filePath, duration }],
        assetKey: download?.assetKey || local.mode || 'default',
        trackId: selectedTrackId,
        positionMs: Math.max(0, Math.round(Number(positionMs) || 0)),
        lectureId: id,
      };
    }
  }
  await ensureMediaInfrastructure();
  if (!asset) {
    const assets = await contentRepository.listMediaAssets();
    asset = assets
      .filter((item) => String(item.lectureId) === id && item.state !== 'removed'
        && (!trackId || item.mode === trackId))
      .sort((a, b) => {
        const score = (item) => (item.state === 'complete' ? 2 : 0) + (item.pinned ? 1 : 0);
        return score(b) - score(a);
      })[0];
  }
  if (!asset) throw new Error('这条录播还没有可截图的媒体，请先打开在线播放或下载。');
  selectedTrackId = trackId || asset.mode || selectedTrackId;
  if (asset.exportedPath && fs.existsSync(asset.exportedPath)) {
    return {
      input: asset.exportedPath,
      parts: [{ filePath: asset.exportedPath, duration: Number(asset.duration) || 0 }],
      assetKey: asset.assetKey,
      trackId: selectedTrackId,
      positionMs: Math.max(0, Math.round(Number(positionMs) || 0)),
      lectureId: id,
    };
  }
  const manifest = await mediaEngine.openAsset(asset.assetKey);
  const mapped = resolveMediaTimestamp(manifest.parts, positionMs);
  if (!mapped.part?.url) throw new Error('当前媒体没有可用的画面分段。');
  return {
    input: mapped.part.url,
    parts: manifest.parts,
    assetKey: asset.assetKey,
    trackId: selectedTrackId,
    positionMs: mapped.positionMs,
    partPositionMs: mapped.partPositionMs,
    partIndex: mapped.partIndex,
    lectureId: id,
  };
}

async function importCliSession(filePath) {
  const raw = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!raw || !Array.isArray(raw.cookies)) throw new Error('不是有效的 CLI 会话文件。');
  const cookieHeader = raw.cookies.map((cookie) => `${cookie.name}=${cookie.value}`).join('; ');
  const client = createClient(cookieHeader);
  await client.syncClock();
  const user = await client.whoami();
  if (!user) throw new Error('导入的会话已失效，请重新扫码登录。');
  if (!client.hasAuthCookie()) throw new Error('会话文件中没有有效的登录 Cookie。');
  await credentials.saveAsync(client.getCookieHeader(), user);
  return user;
}

function configureApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    {
      label: app.name || APP_NAME,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: '设置…',
          accelerator: 'CmdOrCtrl+,',
          click: () => {
            revealMainWindow();
            send('app:openSettings');
          },
        },
        { type: 'separator' },
        { role: 'services' },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: '视图',
      submenu: [
        { role: 'reload' },
        { role: 'forceReload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { type: 'separator' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]));
}

function resolveUiEntry() {
  if (cliArgs.includes('--classic-ui')) return 'index.html';
  if (cliArgs.includes('--course-library')) return 'course-library/index.html';
  if (settingsStore?.get()?.uiMode === 'classic') return 'index.html';
  return 'course-library/index.html';
}

function resolveWindowBackground(entry) {
  if (entry === 'course-library/index.html') {
    const theme = settingsStore?.get()?.uiTheme;
    const isDark = theme === 'dark' || (theme !== 'light' && nativeTheme.shouldUseDarkColors);
    return isDark ? '#181a17' : '#ffffff';
  }
  return '#F5F7FB';
}

function applyWindowTheme(entry, uiTheme) {
  nativeTheme.themeSource = (uiTheme === 'dark' || uiTheme === 'light') ? uiTheme : 'system';
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.setBackgroundColor(resolveWindowBackground(entry));
  }
}

function createWindow() {
  if (mainWindow && !mainWindow.isDestroyed()) return mainWindow;
  const entry = resolveUiEntry();
  applyWindowTheme(entry, settingsStore?.get()?.uiTheme);
  const { width: workWidth, height: workHeight } = screen.getPrimaryDisplay().workAreaSize;
  const minWidth = Math.min(1120, workWidth);
  const minHeight = Math.min(720, workHeight);
  const width = Math.max(minWidth, Math.min(1440, workWidth - 80));
  const height = Math.max(minHeight, Math.min(920, workHeight - 80));
  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth,
    minHeight,
    center: true,
    show: false,
    backgroundColor: resolveWindowBackground(entry),
    title: APP_NAME,
    icon: path.join(__dirname, 'assets', process.platform === 'win32' ? 'icon.ico' : 'icon.png'),
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
      spellcheck: false,
    },
  });
  const showWindow = () => {
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.isVisible()) mainWindow.show();
  };
  mainWindow.once('ready-to-show', showWindow);
  mainWindow.webContents.once('did-finish-load', showWindow);
  const showFallbackTimer = setTimeout(showWindow, 3000);
  if (typeof showFallbackTimer.unref === 'function') showFallbackTimer.unref();
  mainWindow.once('show', () => clearTimeout(showFallbackTimer));
  mainWindow.once('closed', () => clearTimeout(showFallbackTimer));
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:')) event.preventDefault();
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', entry));
  mainWindow.webContents.once('did-finish-load', () => {
    probeRuntime().catch(() => {});
  });
  if (process.env.BUCT_DEVTOOLS === '1' || cliArgs.includes('--devtools')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  mainWindow.on('close', (event) => {
    if (!quitFinalizing && tray && settingsStore.get().backgroundEnabled !== false) {
      event.preventDefault();
      mainWindow?.hide();
    }
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
  return mainWindow;
}

function revealMainWindow() {
  // setup() 尚未完成时不能加载渲染层：它会立即调用尚未注册的 IPC。
  // 初次启动完成 setup 后会统一建窗，因此重复双击只需等待，不得另建窗口。
  if (!setupComplete) {
    revealRequested = true;
    return;
  }
  revealRequested = false;
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  if (!mainWindow.isVisible()) mainWindow.show();
  mainWindow.focus();
}

function updateBackgroundTray() {
  if (settingsStore.get().backgroundEnabled === false) {
    tray?.destroy();
    tray = null;
    return;
  }
  if (!tray) {
    const icon = nativeImage.createFromPath(path.join(__dirname, 'assets', 'icon.png')).resize({ width: 18, height: 18 });
    tray = new Tray(icon);
    tray.setToolTip('BUCT 智慧课堂');
    tray.on('click', revealMainWindow);
  }
  const active = Boolean(campusRelay.host || campusRelay.client);
  tray.setContextMenu(Menu.buildFromTemplate([
    { label: '打开窗口', click: revealMainWindow },
    { label: active ? '暂停双机绑定' : '恢复双机绑定', enabled: active || Boolean(campusRelay.saved), click: () => {
      if (active) campusRelay.pause().catch(() => {});
      else campusRelay.restore(true).catch(() => {});
    } },
    { type: 'separator' },
    { label: '退出', click: () => app.quit() },
  ]));
}

function loginItemOptions() {
  if (process.platform !== 'win32') return {};
  const launcher = process.env.PORTABLE_EXECUTABLE_FILE || path.join(path.dirname(process.execPath), 'BUCT-SmartClass.exe');
  return { path: launcher, args: ['--start-in-tray'] };
}

function loginItemState() {
  if (!app.isPackaged || !['win32', 'darwin'].includes(process.platform)) return { supported: false };
  const options = loginItemOptions();
  if (options.path && !fs.existsSync(options.path)) return { supported: false };
  const state = app.getLoginItemSettings(options);
  return { supported: true, enabled: state.openAtLogin, approval: state.status || '' };
}

async function tickBackground(force = false) {
  if (force) restoreAttemptAt = 0;
  await syncCampusState().catch(() => {});
  if (sharedClientMode()) return;
  if (campusRelay.host) {
    await campusSession.keepAlive(force).catch(() => {});
    return;
  }
  const stored = credentials.load();
  if (!stored || (!force && Date.now() - Math.max(Date.parse(stored.savedAt) || 0, sessionCheckedAt) < IDLE_INTERVAL)) return;
  sessionCheckedAt = Date.now();
  await validateStoredSession();
}

async function mediaListPayload() {
  const tasks = manager.list();
  const cacheTasks = [...engineFillTaskList(), ...cacheManager.list()];
  const assets = await contentRepository.listMediaAssets();
  const items = mergeEngineAssets(mediaLibrary.listMedia(tasks, cacheTasks), assets);
  return {
    items,
    cacheTasks,
    tags: mediaLibrary.getTagsMap(),
    allTags: mediaLibrary.getAllTags(),
    cache: {
      dir: mediaLibrary.cacheDir,
      ...mediaLibrary.cacheStats(cacheTasks),
    },
    settings: {
      progressivePlayback: Boolean(settingsStore.get().progressivePlayback),
      autoplayNext: settingsStore.get().autoplayNext !== false,
    },
  };
}

function localPlaybackPayload(newId) {
  return playbackForSource(
    mediaLibrary.getPlayableSource(String(newId), manager.list(), cacheManager.list()),
    String(newId),
  );
}

function playbackForSource(source, newId = source?.newId) {
  if (!mediaServer || !source) return null;
  const local = mediaServer.registerLocalSource(source, newId);
  const duration = Number(source.duration) || Number(local.duration) || 0;
  return {
    mode: 'local',
    newId: source.newId,
    downloadTaskId: source.localTaskId || null,
    title: source.title,
    duration,
    media: source,
    parts: [{
      index: 0,
      url: local.url,
      duration,
      trackName: source.mode || 'auto',
      size: local.size,
    }],
  };
}

let semesters = [];
let semesterStamp = 0;
let semesterFetch;
const synthesisJobs = new Map();
const studyIndex = new Map();

async function listSemesters() {
  const file = path.join(contentRepository.dataDir, 'semesters.json');
  const fallback = () => semesters.length ? semesters : catalogSemesters(mediaLibrary.getCatalog());
  if (Date.now() - semesterStamp < 3600000 || !hasSession()) return fallback();
  if (!semesterFetch) {
    semesterFetch = (async () => {
      const client = createClient();
      await client.syncClock();
      const fresh = await client.getSchoolYears();
      if (fresh.length) {
        semesters = fresh;
        semesterStamp = Date.now();
        await fsp.writeFile(file, JSON.stringify(fresh), 'utf8');
      }
    })().catch(() => {}).finally(() => { semesterFetch = null; });
  }
  const deadline = semesters.length ? 1000 : 4500;
  let timer;
  try {
    await Promise.race([semesterFetch, new Promise(resolve => { timer = setTimeout(resolve, deadline); })]);
  } finally {
    clearTimeout(timer);
  }
  return fallback();
}

function meetingCatalog(options) {
  const { semesterStartDate, semesterStopDate, week } = options || {};
  const catalog = mediaLibrary.getCatalog().filter(lecture => {
    if (!semesterStartDate && !semesterStopDate) return true;
    const date = sessionDate(lecture);
    return (!semesterStartDate || date >= semesterStartDate) && (!semesterStopDate || date <= semesterStopDate);
  }).map(lecture => ({
    ...lecture, media: mediaLibrary.getPlayback(lecture.NewID),
  }));
  return campusMeetings(catalog, { semesterStartDate, semesterStopDate, week, semesters });
}

// Retain only searchable text and timestamps. The repository runs SQLite in its own worker.
async function searchGlobal(value) {
  const query = String(value || '').trim().slice(0, 200);
  if (!query) return [];
  const catalog = mediaLibrary.getCatalog();
  const studies = new Map();
  const [notes, documents] = await Promise.all([
    contentRepository.listNotebook(), contentRepository.searchKnowledgeDocs(query, { limit: 16 }),
  ]);
  for (let start = 0; start < catalog.length; start += 16) {
    await Promise.all(catalog.slice(start, start + 16).map(async lecture => {
      const id = String(lecture.NewID);
      if (!studyIndex.has(id)) {
        const lookup = contentRepository.getAiState('summary:' + id).then(row => {
          const data = row?.data;
          if (!data) return null;
          const segments = data.transcript?.segments || data.transcript?.chunks || [];
          return {
            overview: data.overview, sections: data.sections,
            evidence: data.evidence?.map(({ id, startMs }) => ({ id, startMs })),
            transcript: { segments: segments.map(({ text, body, startMs, start }) => ({ text: text || body, startMs, start })) },
          };
        });
        studyIndex.set(id, lookup);
        lookup.catch(() => studyIndex.delete(id));
      }
      const data = await studyIndex.get(id);
      if (data) studies.set(id, data);
    }));
  }
  return searchCampus(query, { catalog, notes, studies, documents });
}

async function synthesizeKnowledge({ lectureIds, scopeType = 'meeting', semesterStartDate, scopeKey } = {}, { signal, update } = {}) {
  if (!Array.isArray(lectureIds) || !lectureIds.length) throw new Error('请选择课时。');
  const catalog = new Map(mediaLibrary.getCatalog().map(l => [String(l.NewID), l]));
  const lectures = lectureIds.map(id => catalog.get(String(id)));
  if (lectures.some(l => !l)) throw new Error('目录已更新，请重新选择课时。');
  if (!['meeting', 'week', 'day', 'course', 'session', 'unit'].includes(scopeType)) throw new Error('不支持的总结范围。');
  const job = scopeType + ':' + (scopeType === 'unit' ? String(scopeKey || '').trim() + ':' : '') + lectureIds.map(String).sort().join(',');
  if (synthesisJobs.has(job)) throw new Error('正在整理这组课时。');
  const controller = new AbortController();
  const onCallerAbort = () => controller.abort();
  if (signal) {
    if (signal.aborted) controller.abort();
    else signal.addEventListener('abort', onCallerAbort, { once: true });
  }
  const run = (async () => {
    const report = (phase, extra = {}) => {
      send('knowledge:update', { job, phase, ...extra });
      if (update) update(phase === 'saved' ? 0.95 : Math.min(0.90, (extra.turn || 0) / 30 + 0.1), phase);
    };
    const pinnedTokens = [];
    const pinToken = (tok) => {
      if (tok && mediaEngine?.pinSession) {
        mediaEngine.pinSession(tok);
        pinnedTokens.push(tok);
      }
    };
    const unpinAll = () => {
      for (const tok of pinnedTokens) {
        mediaEngine?.closeSession?.(tok) ?? mediaEngine?.unpinSession?.(tok);
      }
      pinnedTokens.length = 0;
    };
    try {
      controller.signal.throwIfAborted();
      report('loading');
      const summaryService = getSummaryService();
      let enrichedLectures = lectures;
      try {
        await ensureMediaInfrastructure();
        if (mediaEngine) {
          const visualWorkRoot = path.join(workspaceRoot(), 'data', 'summary-media');
          enrichedLectures = await Promise.all(lectures.map(async (lecture) => {
            const { tracks } = await resolveOnlineVisualTracks({
              mediaService: mediaEngine,
              lectureId: String(lecture.NewID),
              course: lecture,
              workRoot: visualWorkRoot,
              pinToken,
            });
            return Object.keys(tracks).length
              ? { ...lecture, tracks: { ...(lecture.tracks || {}), ...tracks } }
              : lecture;
          }));
        }
      } catch {
        // 离线或尚未登录时继续仅使用已有转写/笔记/本地图像进行整理。
      }
      controller.signal.throwIfAborted();
      const service = new WeeklySynthesisService({
        repository: contentRepository, summaryService, gateway: summaryService.gateway,
        textConfig: summaryService._providerConfig('text'), visionConfig: summaryService._providerConfig('vision'),
        ffmpegPath: resolveBinary('ffmpeg'), vaultRoot: path.join(contentRepository.dataDir, 'vault'),
      });
      const date = sessionDate(lectures[0]);
      const term = semesters.find(s => s.startDate <= date && date <= s.stopDate);
      const row = await service.synthesize({
        lectures: enrichedLectures, scopeType, semesterStartDate: semesterStartDate || term?.startDate,
        scopeKey: scopeType === 'unit' ? String(scopeKey || '').trim() : undefined,
        abortSignal: controller.signal,
        onEvent: ({ type, turn, name }) => report(type, { turn, maxTurns: 32, name }),
      });
      report('saved', { docId: row.id, engine: row.engine });
      return { id: row.id, engine: row.engine };
    } catch (error) {
      const cancelled = controller.signal.aborted || error?.name === 'AbortError' || error?.code === 'AI_CANCELLED';
      report('failed', {
        cancelled,
        error: error?.message || String(error),
        code: error?.code || (cancelled ? 'AI_CANCELLED' : null),
        resumable: Boolean(error?.resumable),
        preservedExisting: Boolean(error?.preservedExisting),
        detail: error?.detail || '',
      });
      throw error;
    } finally {
      signal?.removeEventListener('abort', onCallerAbort);
      unpinAll();
      if (synthesisJobs.get(job)?.controller === controller) synthesisJobs.delete(job);
    }
  })();
  synthesisJobs.set(job, { controller, promise: run });
  return run;
}

function prefersCampusAi() {
  return Boolean(sharedClientMode() && settingsStore.get().aiExecution === 'campus');
}

async function trySubmitCampusAi(input, enabled = prefersCampusAi()) {
  if (!enabled) return { remote: null, fallbackReason: null };
  // Additional notes or screenshots created on this computer are used by the local knowledge workflow.
  if (input.kind === 'knowledge') {
    for (const id of input.lectureIds || []) {
      if ((await contentRepository.listNotes(id)).length) {
        return { remote: null, fallbackReason: 'local_notes' };
      }
      if ((await contentRepository.listScreenshots(id)).length) {
        return { remote: null, fallbackReason: 'local_screenshots' };
      }
    }
  }
  if (!campusAiClient || !campusRelay.client?.shared) {
    throw new NetworkError('校园主机正在重连，请稍后提交 AI 任务。', 'CAMPUS_RELAY_DISCONNECTED');
  }
  const titles = Array.isArray(input.titles) && input.titles.length
    ? input.titles
    : (Array.isArray(input.lectureIds) ? input.lectureIds : [])
      .slice(0, 10)
      .map((id) => String(mediaLibrary?.getCourse?.(id)?.Title || '').trim())
      .filter(Boolean);
  try {
    const remote = await campusAiClient.submit({ ...input, titles });
    return { remote, fallbackReason: null };
  } catch (error) {
    if (error.code === 'CAMPUS_AI_INPUT') {
      return { remote: null, fallbackReason: 'campus_unavailable_input' };
    }
    throw error;
  }
}

async function submitCampusAi(input, enabled = prefersCampusAi()) {
  const { remote } = await trySubmitCampusAi(input, enabled);
  return remote;
}

async function runPipelineCampusAi(kind, { job, item, options, checkpoint, signal, updateProgress, updateCheckpoint }) {
  if (!job) return null;
  const key = kind + 'CampusJob';
  let id = checkpoint[key];
  const enabled = options?.aiExecution ? options.aiExecution === 'campus' : prefersCampusAi();
  if (!id && !enabled) return null;
  if (!id) {
    const remote = await submitCampusAi({
      kind, lectureIds: [item.lectureId], force: options?.force,
      trackMode: options?.trackMode, streamNoCache: options?.streamNoCache,
    }, enabled);
    if (!remote) return null;
    id = remote.id;
    await updateCheckpoint({ [key]: id });
  }
  let retriedImport = false;
  try {
    for (;;) {
      signal.throwIfAborted();
      const row = await contentRepository.getAiJob(id);
      if (row?.state === 'complete') return { campusJobId: id };
      if (row?.state === 'failed' && row?.stage === 'import-error') {
        if (!retriedImport && campusAiClient) {
          retriedImport = true;
          await campusAiClient.retryImport(id);
          const afterRetry = await contentRepository.getAiJob(id);
          if (afterRetry?.state === 'complete') return { campusJobId: id };
          if (afterRetry && ['queued', 'running'].includes(afterRetry.state)) {
            await updateProgress(Math.min(afterRetry.progress, 0.97));
            await require('node:timers/promises').setTimeout(2000, undefined, { signal });
            continue;
          }
        }
        const failure = new Error('校园主机成果已生成，但保存到本机失败，请重试同步。');
        failure.code = 'CAMPUS_AI_IMPORT_ERROR';
        failure.retryable = true;
        throw failure;
      }
      if (!row || !['queued', 'running'].includes(row.state)) {
        await updateCheckpoint({ [key]: null });
        const failure = new Error(row?.error || '校园主机的任务已结束。');
        failure.retryable = false;
        throw failure;
      }
      await updateProgress(Math.min(row.progress, 0.97));
      await require('node:timers/promises').setTimeout(2000, undefined, { signal });
    }
  } finally {
    if (signal.aborted && (await contentRepository.getPipelineJob(job.id))?.status === 'cancelled') {
      campusAiClient?.cancel(id).catch(() => {});
    }
  }
}

async function authorizeCampusAi(ids) {
  if (!campusRelay.host) throw new NetworkError('校园中转未开启。', 'CAMPUS_AI_UNAVAILABLE');
  const scope = campusSession.state().scope;
  const cookieHeader = credentials?.load?.()?.cookieHeader || '';
  if (!scope || !cookieHeader) throw new SessionExpired();
  const now = Date.now();
  let courses;
  let usedCache = false;
  if (
    campusAuthVideosCache
    && campusAuthVideosCache.scope === scope
    && campusAuthVideosCache.cookieHeader === cookieHeader
    && now - campusAuthVideosCache.fetchedAt < 60000
  ) {
    courses = campusAuthVideosCache.courses;
    usedCache = true;
  } else {
    courses = await campusSession.withSession(async (client) => {
      await client.syncClock();
      return client.getMyVideos();
    });
    campusAuthVideosCache = {
      scope,
      cookieHeader: credentials?.load?.()?.cookieHeader || cookieHeader,
      fetchedAt: Date.now(),
      courses,
    };
  }
  let authorized = new Map(courses.map((course) => [String(course.NewID).toLowerCase(), course]));
  if (usedCache && ids.some((id) => !authorized.has(String(id).toLowerCase()))) {
    courses = await campusSession.withSession(async (client) => {
      await client.syncClock();
      return client.getMyVideos();
    });
    campusAuthVideosCache = {
      scope,
      cookieHeader: credentials?.load?.()?.cookieHeader || cookieHeader,
      fetchedAt: Date.now(),
      courses,
    };
    authorized = new Map(courses.map((course) => [String(course.NewID).toLowerCase(), course]));
  }
  if (ids.some((id) => !authorized.has(String(id).toLowerCase()))) {
    throw new NetworkError('校园主机无法访问这些录播。', 'CAMPUS_AI_INPUT');
  }
  for (const id of ids) {
    mediaLibrary.recordCourse(authorized.get(String(id).toLowerCase()));
  }
}

async function trustedEvidence(root, file) {
  if (!file || !/\.(?:png|jpeg|jpg|webp)$/i.test(file)) return null;
  const resolved = await fsp.realpath(file).catch(() => null);
  const base = resolved && await fsp.realpath(root).catch(() => null);
  return resolved && base && isInsideDirectory(base, resolved) ? resolved : null;
}

async function runCampusAi(input, signal, update) {
  await apiKeysHydration;
  signal.throwIfAborted();
  const files = new Map();
  if (input.kind === 'knowledge') {
    const outcome = await synthesizeKnowledge(input, { signal, update });
    const row = await contentRepository.getKnowledgeDoc(outcome.id);
    const vault = path.join(contentRepository.dataDir, 'vault');
    const attachments = {};
    let missingAttachments = 0;
    for (const evidence of row.doc.evidence || []) {
      if (!evidence.asset || !/^L\d+:[A-Z]\d+$/.test(evidence.id)) continue;
      const file = await trustedEvidence(vault, path.resolve(path.dirname(row.vaultPath), evidence.asset));
      if (!file) {
        missingAttachments += 1;
        continue;
      }
      const name = 'k-' + evidence.id.replace(':', '-') + path.extname(file).toLowerCase();
      files.set(name, file);
      attachments[evidence.id] = name;
    }
    return { files, payload: { kind: 'knowledge', doc: row.doc, attachments, missingAttachments } };
  }
  const items = [];
  for (const id of input.lectureIds) {
    signal.throwIfAborted();
    const generated = await pipelineService.runners[input.kind]({
      item: { lectureId: id }, options: { force: input.force, streamNoCache: input.streamNoCache, trackMode: input.trackMode }, signal,
      updateProgress: value => update((items.length + value) / input.lectureIds.length, input.kind),
    });
    if (input.kind === 'transcribe') {
      const entry = (await contentRepository.getAiState(`summary:${id}`))?.data;
      if (!generated.completed || !entry?.transcript?.complete) {
        throw new NetworkError('校园主机未生成完整转写。', 'CAMPUS_AI_TRANSCRIPT');
      }
      items.push({ id, transcript: entry.transcript, meta: entry.meta });
      continue;
    }
    const service = getSummaryService();
    const result = service.getCached(id);
    if (!result) throw new Error('Campus summary is missing');
    const attachments = {};
    let missingAttachments = 0;
    for (const evidence of result.evidence || []) {
      if (!/^[\w-]{1,64}$/.test(evidence.id)) continue;
      if (evidence.kind ? evidence.kind !== 'frame' : !/^F\d+/i.test(evidence.id)) continue;
      const file = await trustedEvidence(service.workRoot, service.getEvidencePath(id, evidence.id));
      if (!file) {
        missingAttachments += 1;
        continue;
      }
      const name = `s-${items.length}-${evidence.id}${path.extname(file).toLowerCase()}`;
      files.set(name, file);
      attachments[evidence.id] = name;
    }
    items.push({ id, result, attachments, missingAttachments });
  }
  const missingAttachments = items.reduce((sum, item) => sum + (Number(item.missingAttachments) || 0), 0);
  return { files, payload: { kind: input.kind, items, missingAttachments } };
}

async function importCampusAi(bundle, files, importId) {
  if (bundle.kind === 'knowledge') {
    const doc = bundle.doc;
    const evidence = new Map();
    for (const item of doc.evidence || []) {
      const file = files.get(bundle.attachments?.[item.id]);
      delete item.asset;
      if (file) evidence.set(item.id, { filePath: file, digest: fingerprint((await fsp.readFile(file)).toString('base64')) });
    }
    await new KnowledgeVault({
      repository: contentRepository, vaultRoot: path.join(contentRepository.dataDir, 'vault'),
    }).save(doc, evidence);
    send('knowledge:update', { job: importId, phase: 'saved', docId: doc.id, engine: doc.engine });
    return;
  }
  if (!['summarize', 'transcribe'].includes(bundle.kind) || !Array.isArray(bundle.items) || !bundle.items.length) {
    throw new Error('Invalid campus AI result');
  }
  for (const { id, result, transcript, attachments, meta } of bundle.items) {
    if (bundle.kind === 'transcribe') {
      if (!transcript?.complete) throw new Error('Incomplete campus transcript');
      const key = `summary:${id}`;
      const previous = await contentRepository.getAiState(key);
      const data = { ...previous?.data, transcript, meta: { ...previous?.data?.meta, ...meta } };
      await contentRepository.putAiState({
        key, subjectId: id, kind: previous?.kind || 'transcript', fingerprint: previous?.fingerprint, data,
      });
      continue;
    }
    const images = Object.fromEntries(Object.entries(attachments || {})
      .filter(([, file]) => files.has(file)).map(([id, file]) => [id, files.get(file)]));
    await getSummaryService().importCampusResult(id, result, images, importId);
  }
}

async function knowledgeList(query, options = {}) {
  const result = [];
  const limit = 100;
  for (;;) {
    const page = { ...options, offset: result.length, limit };
    const rows = query ? await contentRepository.searchKnowledgeDocs(query, page) : await contentRepository.listKnowledgeDocs(page);
    result.push(...rows.map(({ id, courseKey, courseName, scopeType, title, dateRange, engine, doc, updatedAt }) => ({
      id,
      courseKey,
      courseName,
      scopeType,
      title,
      dateRange,
      engine,
      fallbackReason: doc?.fallbackReason || '',
      fallbackDetail: doc?.fallbackDetail || '',
      updatedAt: updatedAt || null,
    })));
    if (rows.length < limit) return result;
  }
}

function registerIpc() {
  handle('semesters:list', listSemesters);
  handle('timetable:get', meetingCatalog);
  handle('search:global', searchGlobal);
  handle('knowledge:list', options => knowledgeList('', options));
  handle('knowledge:get', id => contentRepository.getKnowledgeDoc(id));
  handle('knowledge:search', knowledgeList);
  handle('knowledge:delete', id => contentRepository.deleteKnowledgeDoc(id));
  handle('knowledge:synthesize', async (options = {}) => {
    const { remote, fallbackReason } = await trySubmitCampusAi({ ...options, kind: 'knowledge' });
    if (remote) return { queued: true, id: remote.id, execution: 'campus' };
    const localResult = await synthesizeKnowledge(options);
    return { ...localResult, execution: 'local', fallbackReason };
  });
  handle('knowledge:cancel', async ({ job } = {}) => {
    if (job) {
      const entry = synthesisJobs.get(String(job));
      if (!entry) return false;
      entry.controller.abort();
      return true;
    }
    let cancelled = 0;
    for (const entry of synthesisJobs.values()) {
      entry.controller.abort();
      cancelled += 1;
    }
    return cancelled > 0;
  });
  handle('knowledge:openVault', async () => {
    const dir = path.join(contentRepository.dataDir, 'vault');
    await fsp.mkdir(dir, { recursive: true });
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
  });
  handle('mcp:config', () => {
    const dataDir = contentRepository.dataDir;
    const vaultDir = path.join(dataDir, 'vault');
    if (process.platform === 'darwin') {
      const macConfig = resolveMacMcpServerConfig(dataDir);
      return {
        cliCommand: macConfig.cliCommand,
        cliInstalled: macConfig.cliInstalled,
        dataDir,
        vaultDir,
        mcpJson: macConfig.mcpJson,
      };
    }
    const cliCommand = 'buct-sc';
    return {
      cliCommand, dataDir, vaultDir,
      mcpJson: { mcpServers: { 'buct-smartclass': {
        command: cliCommand, args: ['mcp'], env: { BUCT_APP_DATA_DIR: dataDir },
      } } },
    };
  });
  handle('app:bootstrap', async () => {
    // Never block first paint on the network or on FFmpeg process startup.
    // The cached identity lets the local library render immediately; session
    // validation and executable probing finish in parallel and report back.
    const secureStorageAvailable = await bootstrapSecureStorage();
    if (!sessionValidationScheduled) {
      sessionValidationScheduled = true;
      secureStorageHydration.then(() => {
        if (credentials.load()) setTimeout(() => { validateStoredSession().catch(() => {}); }, 150);
        else sessionValidationScheduled = false;
      }).catch(() => {});
    }
    return {
      appName: APP_NAME,
      version: APP_VERSION,
      user: currentUser(),
      sessionVerified: false,
      favorites: favoriteCourses,
      courses: mediaLibrary.getCatalog(),
      downloads: manager.list(),
      settings: {
        downloadDir: settingsStore.get().downloadDir,
        webvpnEnabled: webVpnEnabled(),
        progressivePlayback: Boolean(settingsStore.get().progressivePlayback),
        autoplayNext: settingsStore.get().autoplayNext !== false,
        mediaCacheDir: mediaLibrary ? mediaLibrary.cacheDir : '',
      },
      webvpn: webVpnInfo(),
      ffmpegAvailable: runtimeCapabilities ? runtimeCapabilities.ffmpegAvailable : null,
      secureStorageAvailable,
      platform: process.platform,
      startupError,
    };
  });

  handle('auth:whoami', async () => {
    if (sharedClientMode()) return currentUser();
    if (!credentials.load()) return null;
    const client = createClient();
    await client.syncClock();
    try {
      const user = await client.whoami();
      if (!user) {
        credentials.clear();
        return null;
      }
      await credentials.saveAsync(client.getCookieHeader(), user);
      return user;
    } catch (error) {
      if (error instanceof SessionExpired) credentials.clear();
      throw error;
    }
  });

  handle('auth:startQr', async () => {
    if (campusRelay.host || sharedClientMode()) {
      const challenge = campusRelay.host
        ? await campusSession.startQr()
        : await createClient().relay.call('qr-start');
      return renderQr(challenge.guid, challenge.ttl || Math.max(1, Math.ceil((challenge.expiresAt - Date.now()) / 1000)));
    }
    // 手机扫码页只识别 test1 直连地址；扫码登录与后续校园 API 的 WebVPN 通道分离。
    const relay = campusRelay.client;
    const client = new SmartClassClient({ cookieHeader: '', getRoute: () => ({ relay }) });
    const value = await client.createGuid();
    loginState = { client, guid: value.guid, createdAt: Date.now(), ttl: Number(value.ttlSeconds) || 90 };
    return renderQr(value.guid, loginState.ttl);
  });

  handle('auth:pollQr', async ({ guid }) => {
    if (campusRelay.host) return campusSession.pollQr(guid);
    if (sharedClientMode()) {
      const result = await createClient().relay.call('qr-poll', { guid });
      if (result.status === 'Success') setImmediate(() => syncCampusState().catch(() => {}));
      return result;
    }
    if (!loginState || !guid || loginState.guid !== guid) {
      return { status: 'Expired' };
    }
    const result = await loginState.client.pollLogin(guid);
    if (result.status === 'Success') {
      const client = createClient(loginState.client.getCookieHeader());
      let user = null;
      try {
        user = await client.whoami();
      } catch {
        // 如果资料接口偶发失败，仍可用扫码响应中的基础身份。
      }
      if (!client.hasAuthCookie()) throw new Error('登录响应缺少会话 Cookie，请刷新二维码重试。');
      if (!user) user = { Name: result.name || '智慧课堂用户', UserType: result.userType || 0 };
      await credentials.saveAsync(client.getCookieHeader(), user);
      loginState = null;
      pipelineService?.notifyAuthRestored();
      return { status: 'Success', user };
    }
    if (result.status === 'Expired') loginState = null;
    return { status: result.status };
  });

  handle('auth:importSession', async () => {
    if (sharedClientMode()) throw new NetworkError('请在校园端导入会话或使用共享扫码。');
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入 CLI 登录会话',
      filters: [{ name: '会话 JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    const imported = await importCliSession(picked.filePaths[0]);
    pipelineService?.notifyAuthRestored();
    return imported;
  });

  handle('auth:logout', async () => {
    if (sharedClientMode()) {
      await campusRelay.pause();
      return true;
    }
    credentials.clear();
    campusAuthVideosCache = null;
    campusSession?.reset();
    if (campusRelay.host) setImmediate(() => syncCampusState().catch(() => {}));
    loginState = null;
    return true;
  });

  handle('webvpn:status', async () => {
    await webvpnHydration;
    await webvpn.validateSaved();
    return webVpnInfo();
  });

  handle('webvpn:login', async ({ username, password } = {}) => {
    const result = await webvpn.login(username, password);
    if (!result.needsSms) {
      settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
      pipelineService?.notifyAuthRestored();
    }
    return { ...result, status: webVpnInfo() };
  });

  handle('webvpn:submitSms', async ({ code } = {}) => {
    const result = await webvpn.submitSms(code);
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
    pipelineService?.notifyAuthRestored();
    return { ...result, status: webVpnInfo() };
  });

  handle('webvpn:resendSms', async () => webvpn.resendSms());

  handle('webvpn:cancelSms', async () => {
    webvpn.cancelPendingSms();
    return true;
  });

  handle('webvpn:importTicket', async ({ cookieText } = {}) => {
    await webvpn.importTicket(cookieText);
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
    return webVpnInfo();
  });

  handle('webvpn:logout', async () => {
    await webvpn.clear();
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: false });
    return webVpnInfo();
  });

  handle('webvpn:setEnabled', async ({ enabled } = {}) => {
    const next = Boolean(enabled);
    if (next) {
      if (campusRelay.client) throw new Error('请先断开双机绑定，再启用 WebVPN。');
      await webvpnHydration;
      const check = await webvpn.validateSaved();
      if (check.state !== 'valid') throw new WebVpnAuthRequired(check.detail || 'WebVPN 尚未认证或凭据已失效。');
    }
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: next });
    return webVpnInfo();
  });

  handle('campusRelay:status', async () => {
    await pairingHydration;
    return { ...await campusRelay.describe(), user: currentUser(), pendingAccount: Boolean(campusSession?.pendingAccount) };
  });
  handle('campusRelay:start', async ({ peerIp } = {}) => {
    await Promise.all([credentialHydration, pairingHydration]);
    await campusSession.prepare();
    return campusRelay.start(peerIp);
  });
  handle('campusRelay:connect', async ({ code } = {}) => {
    await pairingHydration;
    const status = await campusRelay.connect(code);
    pipelineService?.notifyAuthRestored();
    return status;
  });
  handle('campusRelay:resume', async () => {
    await Promise.all([credentialHydration, pairingHydration]);
    await campusRelay.restore(true);
    return campusRelay.describe();
  });
  handle('campusRelay:forget', async () => {
    await pairingHydration;
    campusAuthVideosCache = null;
    campusSession?.reset();
    campusRelay.forget();
    return campusRelay.describe();
  });
  handle('campusRelay:accountDecision', async ({ allow } = {}) => {
    if (!campusRelay.host) throw new NetworkError('请在校园电脑确认。');
    const pending = campusSession.pendingAccount;
    const state = await campusSession.decideAccount(allow === true);
    campusAuthVideosCache = null;
    if (allow === true && pending && state.scope) {
      settingsStore.set({ ...settingsStore.get(), localAccountWorkspace: state.scope });
    }
    return state;
  });
  handle('campusRelay:probe', () => campusRelay.probe());
  handle('campusRelay:copyCode', () => {
    if (!campusRelay.host) throw new Error('请先启动校园中转。');
    clipboard.writeText(campusRelay.host.code);
  });
  handle('campusRelay:stop', async () => {
    campusAuthVideosCache = null;
    campusSession?.reset();
    await campusRelay.pause();
    return campusRelay.describe();
  });

  handle('courses:list', async ({ sort = 'StartTime', requireOnline = false } = {}) => {
    if (!hasSession()) {
      if (sharedClientMode() && !campusRelay.client) throw new NetworkError('校园中转正在重连。', 'CAMPUS_RELAY_DISCONNECTED');
      throw new SessionExpired();
    }
    const client = createClient();
    await client.syncClock();
    try {
      const items = await client.getMyVideos({ sort, order: 1 });
      if (!sharedClientMode()) await credentials.saveAsync(client.getCookieHeader(), currentUser());
      mediaLibrary.setCatalog(items);
      await mediaLibrary.flush();
      return items;
    } catch (error) {
      if (error instanceof SessionExpired && !sharedClientMode()) credentials.clear();
      const cached = mediaLibrary.getCatalog();
      if (!requireOnline && !(error instanceof SessionExpired) && cached.length) return cached;
      throw error;
    }
  });

  handle('course:inspect', async ({ newId }) => {
    if (!hasSession()) throw new SessionExpired();
    const client = createClient();
    await client.syncClock();
    try {
      const { info, segments, modes } = await inspectVideo(client, newId);
      return {
        info: publicInfo(info),
        modes,
        segmentCount: segments.length,
        segments: segments.map((segment) => ({
          index: segment.index,
          duration: segment.duration,
          resourceMode: segment.resourceMode,
          tracks: segment.tracks.map((track) => ({
            name: track.name,
            width: track.width,
            height: track.height,
            size: track.size,
          })),
        })),
      };
    } catch (error) {
      if (error instanceof SessionExpired && !sharedClientMode()) credentials.clear();
      throw error;
    }
  });

  handle('favorites:list', async () => favoriteCourses);

  handle('favorites:toggle', async (course) => {
    const id = String(course?.NewID || '');
    if (!id) throw new Error('课程缺少 NewID。');
    await contentRepository.upsertCourse(sanitizeCourse(course));
    const result = await contentRepository.toggleFavorite({ scopeType: 'course', scopeId: id });
    const favorites = await reloadFavoriteCourses();
    return { favorites, added: result.favorite };
  });

  const appSettings = () => ({
    downloadDir: settingsStore.get().downloadDir,
    progressivePlayback: Boolean(settingsStore.get().progressivePlayback),
    autoplayNext: settingsStore.get().autoplayNext !== false,
    releaseChunksAfterExport: Boolean(settingsStore.get().releaseChunksAfterExport),
    uiMode: settingsStore.get().uiMode === 'classic' ? 'classic' : 'course-library',
    uiTheme: ['dark', 'light'].includes(settingsStore.get().uiTheme) ? settingsStore.get().uiTheme : null,
    mediaCacheDir: path.join(workspaceRoot(), 'media-cache-v2'),
    backgroundEnabled: settingsStore.get().backgroundEnabled !== false,
    loginItem: loginItemState(),
    aiExecution: settingsStore.get().aiExecution === 'campus' ? 'campus' : 'local',
  });
  handle('settings:get', appSettings);

  handle('settings:update', async (patch = {}) => {
    const next = { ...settingsStore.get() };
    if (patch.progressivePlayback !== undefined) next.progressivePlayback = Boolean(patch.progressivePlayback);
    if (patch.autoplayNext !== undefined) next.autoplayNext = Boolean(patch.autoplayNext);
    if (patch.releaseChunksAfterExport !== undefined) next.releaseChunksAfterExport = Boolean(patch.releaseChunksAfterExport);
    if (typeof patch.backgroundEnabled === 'boolean') next.backgroundEnabled = patch.backgroundEnabled;
    if (['campus', 'local'].includes(patch.aiExecution)) next.aiExecution = patch.aiExecution;
    if (typeof patch.openAtLogin === 'boolean' && loginItemState().supported) {
      app.setLoginItemSettings({ ...loginItemOptions(), openAtLogin: patch.openAtLogin });
    }
    if (patch.uiTheme === 'dark' || patch.uiTheme === 'light') next.uiTheme = patch.uiTheme;
    else if (patch.uiTheme === 'system' || patch.uiTheme === null) delete next.uiTheme;
    if (patch.uiMode === 'course-library' || patch.uiMode === 'classic') next.uiMode = patch.uiMode;
    settingsStore.set(next);
    if (typeof patch.backgroundEnabled === 'boolean') updateBackgroundTray();
    applyWindowTheme(resolveUiEntry(), next.uiTheme);
    return appSettings();
  });

  handle('settings:chooseDownloadDir', async () => {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '选择录播保存目录',
      defaultPath: settingsStore.get().downloadDir,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    const dir = picked.filePaths[0];
    ensureDownloadDir(dir);
    const settings = { ...settingsStore.get(), downloadDir: dir };
    settingsStore.set(settings);
    return { downloadDir: dir };
  });

  handle('downloads:list', async () => manager.list());

  handle('downloads:enqueue', async ({ course, mode = 'auto' }) => {
    if (!hasSession()) throw new SessionExpired();
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    if (!['auto', 'VGA', 'all'].includes(mode)) throw new Error('无效的下载模式。');
    const snapshot = mediaLibrary.recordCourse(course);
    const id = manager.enqueue({
      newId: String(course.NewID),
      title: String(course.Title || '录播'),
      teacher: String(course.Teachers || ''),
      mode,
      outDir: ensureDownloadDir(),
      course: snapshot,
    });
    return { id };
  });

  handle('downloads:pause', async (id) => manager.pause(id));
  handle('downloads:resume', async (id) => manager.resume(id));
  handle('downloads:remove', async (id) => manager.remove(id));

  handle('downloads:playbackSource', async ({ id } = {}) => {
    const tasks = manager.list();
    const task = tasks.find((item) => item.id === String(id || ''));
    if (!task) throw new Error('找不到下载任务。');
    if (task.state === 'completed') {
      const source = mediaLibrary.getDownloadSource(task.id, tasks);
      if (!source) throw new Error('文件已被移动或删除，请点击「打开文件夹」检查，或重新下载这条录播。');
      await ensureLocalMediaServer();
      const playback = playbackForSource(source, task.newId);
      if (!playback) throw new Error('本地媒体服务尚未就绪，请重启应用后再试。');
      return { local: true, playback };
    }
    if (!task.assetKey) {
      throw new Error('这个下载任务还没有开始分块取流，请先开始或继续下载后再播放。');
    }
    await ensureMediaInfrastructure();
    if (!mediaEngine) throw new Error('本地媒体服务尚未就绪，请重启应用后再试。');
    const stream = await mediaEngine.openAsset(task.assetKey);
    return { local: false, stream, assetKey: task.assetKey };
  });

  handle('downloads:openFile', async (id) => {
    const task = [...manager.list(), ...cacheManager.list()].find((item) => item.id === id);
    if (!task) throw new Error('找不到下载任务。');
    const target = task.primary || (task.files && task.files[0]);
    if (!target || !fs.existsSync(target)) throw new Error('文件尚未生成或已被移动。');
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
    return true;
  });

  handle('downloads:showInFolder', async (id) => {
    const task = [...manager.list(), ...cacheManager.list()].find((item) => item.id === id);
    if (!task) throw new Error('找不到下载任务。');
    const target = task.primary || (task.files && task.files[0]);
    if (target && fs.existsSync(target)) {
      shell.showItemInFolder(target);
      return true;
    }
    const folder = task.workDir || task.outDir;
    if (folder && fs.existsSync(folder)) {
      const error = await shell.openPath(folder);
      if (error) throw new Error(error);
      return true;
    }
    throw new Error('文件夹尚未生成或已被移动。');
  });

  handle('settings:openDownloadDir', async () => {
    const dir = ensureDownloadDir();
    const error = await shell.openPath(dir);
    if (error) throw new Error(error);
    return true;
  });

  handle('media:list', async () => mediaListPayload());

  handle('media:playbackSource', async ({ newId } = {}) => {
    await ensureMediaInfrastructure();
    const playback = localPlaybackPayload(newId);
    if (playback) return playback;
    const assets = await contentRepository.listMediaAssets();
    const asset = assets
      .filter((item) => String(item.lectureId) === String(newId) && item.state !== 'removed')
      .sort((a, b) => {
        const aScore = (a.state === 'complete' ? 2 : 0) + (a.pinned ? 1 : 0);
        const bScore = (b.state === 'complete' ? 2 : 0) + (b.pinned ? 1 : 0);
        return bScore - aScore || String(b.updatedAt || '').localeCompare(String(a.updatedAt || ''));
      })[0];
    if (!asset) throw new Error('还没有可播放的本地文件，请先下载或缓存这条录播。');
    const manifest = await mediaEngine.openAsset(asset.assetKey);
    return {
      mode: 'stream',
      streamId: manifest.streamId,
      assetKey: manifest.assetKey,
      state: asset.state || 'ready',
      offlineReady: asset.state === 'complete' || Boolean(asset.exportedPath && fs.existsSync(asset.exportedPath)),
      duration: manifest.duration,
      parts: manifest.parts,
      caching: false,
      cacheTaskId: null,
    };
  });

  handle('media:playbackUpdate', async (patch = {}) => {
    const result = mediaLibrary.updatePlayback(patch);
    await mediaLibrary.flush();
    return result;
  });

  handle('media:tagAdd', async ({ newId, tag } = {}) => {
    const tags = mediaLibrary.addTag(newId, tag);
    await mediaLibrary.flush();
    scheduleMediaUpdate();
    return { newId: String(newId), tags, allTags: mediaLibrary.getAllTags() };
  });

  handle('media:tagRemove', async ({ newId, tag } = {}) => {
    const tags = mediaLibrary.removeTag(newId, tag);
    await mediaLibrary.flush();
    scheduleMediaUpdate();
    return { newId: String(newId), tags, allTags: mediaLibrary.getAllTags() };
  });

  handle('notes:list', async ({ newId } = {}) => contentRepository.listNotes(String(newId || '')));
  handle('notes:create', async ({ newId, assetKey = 'default', positionMs = 0, body = '', draft = true } = {}) => (
    contentRepository.createNote({ lectureId: String(newId || ''), assetKey, positionMs, body, draft })
  ));
  handle('notes:update', async ({ id, patch = {} } = {}) => contentRepository.updateNote(String(id || ''), patch));
  handle('notes:delete', async ({ id } = {}) => contentRepository.deleteNote(String(id || '')));

  handle('screenshots:list', async ({ newId } = {}) => {
    const rows = await contentRepository.listScreenshots(String(newId || ''));
    return rows.map((row) => screenshotPayload(row));
  });

  handle('screenshots:capture', async ({ newId, assetKey = null, positionMs = 0, noteId = null, trackId = null, viewSessionId = null, downloadTaskId = null } = {}) => {
    if (!screenshotService) throw new Error('截图服务尚未就绪。');
    const resolved = await resolveScreenshotInput({ newId, assetKey, positionMs, trackId, viewSessionId, downloadTaskId });
    const mapped = resolveMediaTimestamp(resolved.parts, resolved.positionMs);
    const captured = await screenshotService.capture({
      lectureId: resolved.lectureId,
      assetKey: resolved.assetKey,
      trackId: resolved.trackId,
      view: resolved.trackId,
      positionMs: mapped.partPositionMs,
      globalPositionMs: mapped.positionMs,
      partIndex: mapped.partIndex,
      partPositionMs: mapped.partPositionMs,
      input: mapped.part.url || mapped.part.filePath,
    });
    const row = await contentRepository.addScreenshot({
      lectureId: resolved.lectureId,
      assetKey: resolved.assetKey,
      positionMs: resolved.positionMs,
      filePath: captured.filePath,
      noteId,
    });
    return { ...screenshotPayload(row), trackId: resolved.trackId, partIndex: mapped.partIndex, partPositionMs: mapped.partPositionMs };
  });

  handle('media:preview', async ({ newId, assetKey = null, positionMs = 0, trackId = null, viewSessionId = null, downloadTaskId = null, background = false } = {}) => {
    if (!timelineFrameService) throw new Error('预览服务尚未就绪。');
    const resolved = await resolveScreenshotInput({ newId, assetKey, positionMs, trackId, viewSessionId, downloadTaskId });
    const frame = await timelineFrameService.getPreview({
      lectureId: resolved.lectureId,
      assetKey: resolved.assetKey,
      sourceKey: resolved.assetKey,
      trackId: resolved.trackId,
      view: resolved.trackId,
      parts: resolved.parts,
      positionMs: resolved.positionMs,
      background: Boolean(background),
    });
    if (frame.stale || !frame.dataUrl) return null;
    return frame.dataUrl.slice('data:image/jpeg;base64,'.length);
  });

  handle('screenshots:read', async ({ id } = {}) => {
    const row = await contentRepository.getScreenshot(String(id || ''));
    if (!row) throw new Error('找不到这张截图。');
    return screenshotDataUrl(row);
  });

  handle('screenshots:delete', async ({ id } = {}) => {
    const row = await contentRepository.getScreenshot(String(id || ''));
    if (!row) return false;
    await contentRepository.deleteScreenshot(row.id);
    if (row.filePath && isInsideDirectory(screenshotRoot(), row.filePath)) {
      await fsp.rm(row.filePath, { force: true }).catch(() => {});
    }
    return true;
  });

  handle('screenshots:reveal', async ({ id } = {}) => {
    const row = await contentRepository.getScreenshot(String(id || ''));
    if (row && fs.existsSync(row.filePath)) {
      shell.showItemInFolder(row.filePath);
      return true;
    }
    throw new Error('截图文件不存在。');
  });

  // React 课程页按课程和教师收藏整门课，原客户端的单讲收藏保持独立。
  handle('course-library:favorite', async (key) => {
    const groups = groupCourses(mediaLibrary.getCatalog());
    if (!groups.some((group) => group.key === key)) throw new Error('当前目录中没有这门课。');
    return contentRepository.toggleFavorite({ scopeType: 'group', scopeId: key });
  });

  handle('course-library:library', async () => {
    const catalog = mediaLibrary.getCatalog();
    const tasks = manager.list();
    const cacheTasks = [...engineFillTaskList(), ...cacheManager.list()];
    const [notes, favorites, assets, snapshot] = await Promise.all([
      contentRepository.listNotebook(),
      contentRepository.listFavorites('group'),
      contentRepository.listMediaAssets(),
      contentRepository.getLibrarySnapshot().catch(() => null),
    ]);
    const media = mergeEngineAssets(mediaLibrary.listMedia(tasks, cacheTasks), assets);
    const groups = groupCourses(catalog, {
      media,
      favorites: favoriteCourses,
      tags: mediaLibrary.getTagsMap(),
    });
    const summaryIds = new Set(snapshot?.summaryLectureIds || []);
    const transcriptIds = new Set(snapshot?.transcriptLectureIds || []);
    const cache = getSummaryService().cache || {};
    for (const [id, entry] of Object.entries(cache)) {
      const res = entry?.result;
      if (!res || typeof res !== 'object') continue;
      const hasSummary = (typeof res.overview === 'string' && res.overview.trim().length > 0)
        || (Array.isArray(res.sections) && res.sections.length > 0);
      const hasTranscript = (Array.isArray(res.transcript?.segments) && res.transcript.segments.length > 0)
        || Boolean(res.transcript?.complete)
        || (typeof res.transcript?.text === 'string' && res.transcript.text.trim().length > 0);
      if (hasSummary) summaryIds.add(String(id));
      if (hasTranscript) transcriptIds.add(String(id));
    }
    const engineSummary = mediaEngine ? await mediaEngine.getStorageSummary().catch(() => null) : null;
    return {
      groups,
      meetings: campusMeetings(catalog, { semesters }).map(({ lectures, ...meeting }) => meeting),
      notes,
      favorites: favorites.map((item) => item.scopeId),
      summaryLectureIds: [...summaryIds],
      transcriptLectureIds: [...transcriptIds],
      storage: { dir: engineSummary?.cacheDir || mediaLibrary.cacheDir, ...mediaLibrary.cacheStats(cacheTasks, { engineSummary }) },
    };
  });

  handle('courses:grouped', async () => {
    const tasks = manager.list();
    const cacheTasks = [...engineFillTaskList(), ...cacheManager.list()];
    const assets = await contentRepository.listMediaAssets();
    const media = mergeEngineAssets(mediaLibrary.listMedia(tasks, cacheTasks), assets);
    const groups = groupCourses(mediaLibrary.getCatalog(), {
      media,
      favorites: favoriteCourses,
      tags: mediaLibrary.getTagsMap(),
    });
    const engineSummary = mediaEngine ? await mediaEngine.getStorageSummary().catch(() => null) : null;
    return {
      groups,
      catalogCount: mediaLibrary.getCatalog().length,
      mediaCount: media.length,
      cache: { dir: engineSummary?.cacheDir || mediaLibrary.cacheDir, ...mediaLibrary.cacheStats(cacheTasks, { engineSummary }) },
    };
  });

  handle('app:switchUi', async ({ uiMode = 'classic', theme = null } = {}) => {
    const nextMode = uiMode === 'course-library' ? 'course-library' : 'classic';
    const patch = { ...settingsStore.get(), uiMode: nextMode };
    if (theme === 'dark' || theme === 'light') patch.uiTheme = theme;
    else if (theme === 'system') delete patch.uiTheme;
    settingsStore.set(patch);
    applyWindowTheme(resolveUiEntry(), settingsStore.get().uiTheme);
    if (mainWindow && !mainWindow.isDestroyed()) {
      const entry = nextMode === 'course-library' ? 'course-library/index.html' : 'index.html';
      await mainWindow.loadFile(path.join(__dirname, 'renderer', entry));
    }
    return { uiMode: nextMode };
  });

  handle('storage:summary', async () => {
    await ensureMediaInfrastructure().catch(() => null);
    const cacheTasks = [...engineFillTaskList(), ...cacheManager.list()];
    const engineSummary = mediaEngine ? await mediaEngine.getStorageSummary().catch(() => null) : null;
    return {
      downloadDir: settingsStore.get().downloadDir,
      releaseChunksAfterExport: Boolean(settingsStore.get().releaseChunksAfterExport),
      cache: mediaLibrary.cacheStats(cacheTasks, { engineSummary }),
      downloadsCount: manager.list().length,
    };
  });

  handle('storage:cleanup', async ({ maxBytes = 0 } = {}) => {
    await ensureMediaInfrastructure();
    if (!mediaEngine) throw new Error('媒体引擎尚未就绪。');
    const result = await mediaEngine.evict({ maxBytes: Number(maxBytes) || 0 });
    scheduleMediaUpdate();
    return result;
  });

  handle('session:timeline', async ({ lectureIds = [], mode = 'auto' } = {}) => {
    const ids = (Array.isArray(lectureIds) ? lectureIds : []).map((id) => String(id || '')).filter(Boolean);
    if (!ids.length) throw new Error('缺少课时列表。');
    await ensureMediaInfrastructure();
    const entries = [];
    for (const id of ids) {
      const course = mediaLibrary.getCourse(id) || {};
      const local = localPlaybackPayload(id);
      if (local && local.mode === 'file' && local.url) {
        entries.push({
          lectureId: id,
          title: course.Title || id,
          assetKey: local.assetKey || `local:${id}`,
          durationMs: Math.round((Number(local.duration || course.Duration) || 0) * 1000),
          parts: [{ index: 0, url: local.url, duration: Number(local.duration || course.Duration) || 0 }],
        });
        continue;
      }
      const stream = await mediaEngine.open({ lectureId: id, mode: ['auto', 'VGA', 'all'].includes(mode) ? mode : 'auto' });
      entries.push({
        lectureId: id,
        title: course.Title || stream.title || id,
        assetKey: stream.assetKey,
        durationMs: Math.round((Number(stream.duration || course.Duration) || 0) * 1000),
        parts: stream.parts,
      });
    }
    return buildSessionTimeline(entries);
  });

  handle('pipeline:list', async () => (pipelineService ? pipelineService.listJobs() : []));
  handle('pipeline:get', async (id) => (pipelineService ? pipelineService.getJob(String(id || '')) : null));
  handle('pipeline:enqueue', async ({ name, scope = 'lecture', scopeMeta = {}, lectures, steps = ['transcribe', 'summarize'], options = {} } = {}) => {
    if (!pipelineService) throw new Error('批量流水线尚未就绪。');
    let targets = Array.isArray(lectures) ? lectures : null;
    if (!targets || !targets.length) {
      const catalog = mediaLibrary.getCatalog();
      const groups = groupCourses(catalog, { tags: mediaLibrary.getTagsMap() });
      targets = selectLectures({ groups, scope, ...scopeMeta });
    }
    if (!targets.length) throw new Error('所选范围内没有可处理的课程录播。');
    if (steps.length && steps.every(step => ['transcribe', 'summarize'].includes(step))) {
      const kind = steps.includes('summarize') ? 'summarize' : 'transcribe';
      const lectureIds = targets.map(lecture => String(lecture.NewID || lecture.lectureId || lecture.id || ''));
      const remote = await submitCampusAi({ kind, lectureIds, force: options.force,
        trackMode: options.trackMode, streamNoCache: options.streamNoCache });
      if (remote) return { id: remote.id, queued: true };
    }
    return pipelineService.enqueueJob({
      name: name || `批量任务（${targets.length} 讲）`,
      scope,
      scopeMeta,
      lectures: targets,
      steps,
      options: { ...options, aiExecution: prefersCampusAi() ? 'campus' : 'local' },
    });
  });
  handle('pipeline:pause', async (id) => pipelineService?.pauseJob(String(id || '')));
  handle('pipeline:resume', async (id) => pipelineService?.resumeJob(String(id || '')));
  handle('pipeline:cancel', async (id) => pipelineService?.cancelJob(String(id || '')));
  handle('pipeline:retryFailed', async (id) => pipelineService?.retryFailed(String(id || '')));
  handle('pipeline:remove', async (id) => pipelineService?.removeJob(String(id || '')));
  handle('campusAi:list', async () => campusRelay.host
    ? campusAiHost?.list(campusSession.state().scope) || []
    : campusAiClient?.list() || []);
  handle('campusAi:cancel', async (id) => campusRelay.host
    ? campusAiHost?.cancel(campusSession.state().scope, String(id || ''))
    : campusAiClient?.cancel(String(id || '')));
  handle('campusAi:retryImport', async (id) => campusAiClient?.retryImport(String(id || '')));
  handle('campusAi:syncChanges', async () => {
    const relay = campusRelay.client;
    const scope = relay?.state?.scope || workspaceScope;
    if (!relay?.shared || relay.reconnecting || !scope || scope === 'pending') {
      throw new NetworkError('请先连接校园主机。', 'CAMPUS_RELAY_DISCONNECTED');
    }
    const cursorKey = `campus:sync-cursor:${scope}`;
    const cursorState = await contentRepository.getAiState(cursorKey);
    const since = cursorState?.data?.cursor || null;
    const changes = await relay.call('ai-changes', { since }, 60000);
    let importedSummaries = 0;
    let importedTranscripts = 0;
    let importedKnowledge = 0;
    let appliedDeletes = 0;

    for (const row of Array.isArray(changes?.aiStates) ? changes.aiStates : []) {
      if (!row?.key?.startsWith('summary:') || !row.data || typeof row.data !== 'object') continue;
      const id = String(row.subjectId || row.key.slice('summary:'.length).split(':')[0] || '');
      if (!id) continue;
      const hasSummary = (typeof row.data.overview === 'string' && row.data.overview.trim().length > 0)
        || (Array.isArray(row.data.sections) && row.data.sections.length > 0);
      if (hasSummary) {
        const normalizedData = {
          ...row.data,
          meta: {
            ...(row.data.meta || {}),
            ...(row.data.meta?.generatedAt ? {} : (row.updatedAt ? { generatedAt: row.updatedAt } : {})),
          },
        };
        const outcome = await getSummaryService().importCampusResult(
          id,
          normalizedData,
          {},
          `sync-${row.updatedAt || changes?.cursor || Date.now()}`,
          { ifNewerOnly: true },
        );
        if (outcome?.imported) {
          importedSummaries += 1;
          studyIndex.delete(id);
          send('summary:update', {
            newId: id,
            status: 'done',
            phase: 'complete',
            progress: 1,
            execution: 'campus',
            result: outcome.result || getSummaryService().getCached(id),
          });
        }
      } else if (row.data.transcript?.complete) {
        const key = `summary:${id}`;
        const previous = await contentRepository.getAiState(key);
        const prevUpdated = previous?.updatedAt || '';
        const incomingUpdated = row.updatedAt || '';
        if (!prevUpdated || !incomingUpdated || incomingUpdated > prevUpdated) {
          const mergedData = {
            ...(previous?.data || {}),
            transcript: row.data.transcript,
            meta: { ...(previous?.data?.meta || {}), ...(row.data.meta || {}) },
          };
          const saved = await contentRepository.putAiState({
            key,
            subjectId: id,
            kind: previous?.kind || row.kind || 'transcript',
            fingerprint: previous?.fingerprint || row.fingerprint || null,
            data: mergedData,
            updatedAt: incomingUpdated || undefined,
            ifNewerOnly: true,
          });
          if (!saved?.skipped) {
            importedTranscripts += 1;
            studyIndex.delete(id);
          }
        }
      }
    }

    for (const docRow of Array.isArray(changes?.knowledgeDocs) ? changes.knowledgeDocs : []) {
      if (!docRow?.id || !docRow?.doc) continue;
      const doc = structuredClone(docRow.doc);
      for (const item of doc.evidence || []) {
        delete item.asset;
      }
      const existingDoc = await contentRepository.getKnowledgeDoc(docRow.id);
      if (existingDoc?.updatedAt && docRow.updatedAt && existingDoc.updatedAt >= docRow.updatedAt) continue;
      const res = await contentRepository.putKnowledgeDoc({
        id: docRow.id,
        scopeType: docRow.scopeType || doc.scopeType || 'meeting',
        scopeKey: docRow.scopeKey || doc.scopeKey || docRow.id,
        courseKey: docRow.courseKey || doc.courseKey || '',
        courseName: docRow.courseName || doc.courseName || '',
        title: docRow.title || doc.title || '',
        dateRange: docRow.dateRange || doc.dateRange || null,
        lectureIds: Array.isArray(docRow.lectureIds) ? docRow.lectureIds : (Array.isArray(doc.lectureIds) ? doc.lectureIds : []),
        doc,
        markdown: docRow.markdown || '',
        vaultPath: existingDoc?.vaultPath || '',
        engine: docRow.engine || doc.engine || '',
        updatedAt: docRow.updatedAt || null,
        ifNewerOnly: true,
      });
      if (!res?.skipped) {
        importedKnowledge += 1;
        send('knowledge:update', { job: `sync:${docRow.id}`, phase: 'saved', docId: docRow.id, engine: docRow.engine || doc.engine || '' });
      }
    }

    for (const tomb of Array.isArray(changes?.tombstones) ? changes.tombstones : []) {
      if (!tomb?.key) continue;
      if (tomb.kind === 'knowledge' || tomb.key.startsWith('knowledge:')) {
        const docId = tomb.subjectId || tomb.key.slice('knowledge:'.length);
        if (!docId) continue;
        const existing = await contentRepository.getKnowledgeDoc(docId);
        if (existing && (!existing.updatedAt || !tomb.deletedAt || tomb.deletedAt >= existing.updatedAt)) {
          const deleted = await contentRepository.deleteKnowledgeDoc(docId);
          if (deleted) appliedDeletes += 1;
        }
      } else if (tomb.key.startsWith('summary:')) {
        const existing = await contentRepository.getAiState(tomb.key);
        const lectureId = tomb.subjectId || tomb.key.slice('summary:'.length).split(':')[0];
        const cachedLocal = lectureId ? getSummaryService().getCached(lectureId) : null;
        const localUpdatedAt = existing?.updatedAt || cachedLocal?.meta?.generatedAt || '';
        if ((existing || cachedLocal) && (!localUpdatedAt || !tomb.deletedAt || tomb.deletedAt >= localUpdatedAt)) {
          const deleted = await contentRepository.deleteAiState(tomb.key);
          if (cachedLocal && lectureId) getSummaryService().clearCache(lectureId);
          if (lectureId) studyIndex.delete(lectureId);
          if (deleted || cachedLocal) appliedDeletes += 1;
        }
      }
    }

    const cursor = changes?.cursor || new Date().toISOString();
    await contentRepository.putAiState({
      key: cursorKey,
      kind: 'campus-sync-cursor',
      subjectId: scope,
      data: { cursor, updatedAt: new Date().toISOString() },
    });
    return { importedSummaries, importedTranscripts, importedKnowledge, appliedDeletes, cursor };
  });
  handle('ai:runtimeStatus', async () => {
    const snap = hostLock.getSnapshot();
    const firstSummary = summaryJobs.entries().next().value || null;
    const summaryActiveId = firstSummary ? firstSummary[0] : null;
    const summaryActiveTitle = firstSummary
      ? (firstSummary[1]?.title || mediaLibrary?.getCourse?.(summaryActiveId)?.Title || '')
      : '';
    return {
      summaryActiveId,
      summaryActiveTitle,
      localMediaActive: snap.localMediaActive,
      localMediaPending: snap.localMediaPending,
      inFlightKeys: snap.inFlightKeys,
      synthesisJobs: [...synthesisJobs.keys()],
      pipelineConcurrency: { network: 1, local: 1, llm: 2 },
      pipelineMaxAttempts: 3,
      campusLectureLimit: 300,
    };
  });

  handle('media:cacheEnqueue', async ({ course, mode = 'auto' } = {}) => {
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    if (!['auto', 'VGA', 'all'].includes(mode)) throw new Error('无效的缓存轨道。');
    await ensureMediaInfrastructure();
    mediaLibrary.recordCourse(course);
    const existing = await mediaEngine.findExisting({ lectureId: String(course.NewID), mode });
    if (existing && existing.state === 'complete') {
      return { id: existing.assetKey, completed: true };
    }
    const manifest = await mediaEngine.open({ lectureId: String(course.NewID), mode });
    const asset = await contentRepository.getMediaAsset(manifest.assetKey);
    if (asset?.state === 'complete') return { id: manifest.assetKey, completed: true };
    startEngineFill(manifest.assetKey, {
      lectureId: String(course.NewID),
      title: course.Title,
      mode,
      totalBytes: asset?.totalBytes || manifest.parts.reduce((sum, part) => sum + (part.size || 0), 0),
    });
    scheduleMediaUpdate();
    return { id: manifest.assetKey, completed: false };
  });

  handle('media:cachePause', async (id) => {
    const engineJob = engineFillJobs.get(String(id || ''));
    if (engineJob) {
      if (engineJob.state !== 'downloading') return false;
      await ensureMediaInfrastructure();
      mediaEngine.pauseAsset(engineJob.assetKey);
      return true;
    }
    return cacheManager.pause(id);
  });
  handle('media:cacheResume', async (id) => {
    const engineJob = engineFillJobs.get(String(id || ''));
    if (engineJob) {
      startEngineFill(engineJob.assetKey, {
        lectureId: engineJob.lectureId,
        title: engineJob.title,
        mode: engineJob.mode,
        totalBytes: engineJob.totalBytes,
      });
      return true;
    }
    return cacheManager.resume(id);
  });

  handle('media:cacheRemove', async (id) => {
    const engineAsset = await contentRepository.getMediaAsset(String(id || ''));
    if (engineAsset) {
      await ensureMediaInfrastructure();
      if (engineFillJobs.has(engineAsset.assetKey) && engineFillJobs.get(engineAsset.assetKey).state === 'downloading') {
        throw new Error('分块缓存仍在进行，请先等待或暂停后再移除。');
      }
      const removed = await mediaEngine.removeAsset(engineAsset.assetKey);
      engineFillJobs.delete(engineAsset.assetKey);
      scheduleMediaUpdate();
      return removed;
    }
    const task = cacheManager.list().find((item) => item.id === id);
    if (!task) return false;
    if (['downloading', 'merging'].includes(task.state)) throw new Error('缓存任务仍在进行，请先暂停后再移除。');
    if (task.state === 'queued') cacheManager.pause(id);
    mediaLibrary.removeCacheTask(task);
    const removed = cacheManager.remove(id);
    scheduleMediaUpdate();
    return removed;
  });

  handle('media:progressiveStart', async ({ course, mode = 'auto' } = {}) => {
    await ensureMediaInfrastructure();
    if (!mediaEngine) throw new Error('本地流媒体服务尚未就绪，请重启应用后再试。');
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    const normalizedMode = ['auto', 'VGA', 'all'].includes(mode) ? mode : 'auto';
    const shouldCache = Boolean(settingsStore.get().progressivePlayback);
    mediaLibrary.recordCourse(course);
    const local = localPlaybackPayload(course.NewID);
    if (local && !hasSession()) return { local: true, playback: local };
    try {
      const stream = normalizedMode === 'all'
        ? await mediaEngine.open({ lectureId: String(course.NewID), mode: normalizedMode })
        : await mediaEngine.openViews({ lectureId: String(course.NewID) });
      const asset = await contentRepository.getMediaAsset(stream.assetKey);
      const alreadyComplete = asset?.state === 'complete';
      if (shouldCache && !alreadyComplete) {
        startEngineFill(stream.assetKey, {
          lectureId: String(course.NewID),
          title: course.Title,
          mode: stream.mode || normalizedMode,
          totalBytes: asset?.totalBytes || stream.parts.reduce((sum, part) => sum + (part.size || 0), 0),
        });
      }
      scheduleMediaUpdate();
      return {
        local: false,
        stream,
        assetKey: stream.assetKey,
        cacheTaskId: shouldCache && !alreadyComplete ? stream.assetKey : null,
        caching: shouldCache && !alreadyComplete,
        course: mediaLibrary.getCourse(course.NewID),
      };
    } catch (error) {
      if (local) return { local: true, playback: local, fallbackReason: error.message || String(error) };
      if (error instanceof SessionExpired && !sharedClientMode()) credentials.clear();
      throw error;
    }
  });

  handle('media:progressiveRefresh', async ({ streamId } = {}) => {
    await ensureMediaInfrastructure();
    try {
      return await mediaEngine.refreshViews(streamId);
    } catch (error) {
      if (!/双视角播放会话/.test(String(error?.message || ''))) throw error;
      return mediaEngine.refreshStream(streamId);
    }
  });

  for (const [engine, getManager] of [['sensevoice', getSenseVoiceModelManager], ['tinyasr', getTinyAsrModelManager]]) {
    handle(`models:${engine}Status`, async () => getManager().getStatus());
    handle(`models:${engine}Download`, async () => {
      const manager = getManager();
      if (manager.controller) return { started: false, status: manager.getStatus() };
      const job = manager.download();
      job.catch((error) => send(`models:${engine}Update`, { ...manager.getStatus(), error: error.message }));
      return { started: true, status: manager.getStatus() };
    });
    handle(`models:${engine}Cancel`, async () => getManager().cancel());
  }

  handle('summary:get', async ({ newId } = {}) => readStudy(newId));
  handle('summary:evidence', async ({ newId, evidenceId } = {}) => {
    const id = String(evidenceId || '');
    if (!/^F\d{3,}$/.test(id)) throw new Error('不支持该证据类型。');
    const filePath = getSummaryService().getEvidencePath(String(newId || ''), id);
    if (!filePath) throw new Error('找不到该摘要依据的画面，可能需要重新生成摘要。');
    const image = nativeImage.createFromPath(filePath);
    if (image.isEmpty()) throw new Error('摘要依据画面已损坏。');
    return image.toDataURL();
  });
  handle('summary:settings', async () => getSummaryService().getSettings());
  handle('summary:saveSettings', async (patch = {}) => summarySettingsQueue.run(async () => {
    const { apiKey, textApiKey, visionApiKey, asrApiKey, ...settings } = patch;
    const roleKeys = { text: textApiKey, vision: visionApiKey, asr: asrApiKey };
    const dataPath = path.join(app.getPath('userData'), 'data');
    for (const role of apiKeyRoles) {
      const value = apiKey !== undefined ? apiKey : roleKeys[role];
      if (value === undefined) continue;
      await apiKeysHydration;
      const key = String(value || '').trim();
      await writeEncryptedSettingAsync(path.join(dataPath, `summary-key-${role}.bin`), key);
      apiKeyCache.set(role, key);
    }
    return getSummaryService().saveSettings(settings);
  }));
  handle('summary:models', async ({ role = 'text' } = {}) => getSummaryService().listModels(role));
  handle('summary:testProvider', async ({ role = 'text' } = {}) => getSummaryService().testProvider(role));
  handle('summary:clear', async ({ newId } = {}) => {
    studyIndex.clear();
    return getSummaryService().clearCache(newId || null);
  });

  handle('study:export', async ({ newId, format = 'markdown' } = {}) => {
    const id = String(newId || '');
    const entry = getSummaryService().getExportEntry(id) || {};
    const document = await readStudy(id);
    if (!document) throw new Error('请先生成课程复习文档。');
    const meta = FORMATS[format];
    if (!meta || ['png', 'svg'].includes(format)) throw new Error('不支持的导出格式。');
    const course = mediaLibrary.getCourse(id) || {};
    const title = course.Title || document.title || '课程复习笔记';
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: `导出${meta.label}`,
      defaultPath: path.join(app.getPath('downloads'), `${safeName(title)}.${meta.extension}`),
      filters: [{ name: meta.label, extensions: [meta.extension] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const notes = await contentRepository.listNotes(id);
    const screenshots = await contentRepository.listScreenshots(id);
    const attachments = screenshots.filter((item) => item.filePath && isInsideDirectory(screenshotRoot(), item.filePath));
    return writeStudyExport({
      result: document,
      evidenceFiles: entry.evidenceFiles,
      notes,
      attachments,
      format,
      destination: picked.filePath,
      context: { title, courseName: course.CourseName || '', teacher: course.Teachers || '' },
    });
  });

  handle('study:exportImage', async ({ newId, format, dataUrl } = {}) => {
    const id = String(newId || '');
    if (!getSummaryService().getCached(id)) throw new Error('请先生成思维导图。');
    if (!['png', 'svg'].includes(format) || typeof dataUrl !== 'string' || dataUrl.length > 80000000) throw new Error('思维导图图片数据无效。');
    const prefix = format === 'png' ? 'data:image/png;base64,' : 'data:image/svg+xml;base64,';
    if (!dataUrl.startsWith(prefix)) throw new Error('思维导图图片格式不一致。');
    const course = mediaLibrary.getCourse(id) || {};
    const title = course.Title || '课程思维导图';
    const picked = await dialog.showSaveDialog(mainWindow, {
      title: `导出${FORMATS[format].label}`,
      defaultPath: path.join(app.getPath('downloads'), `${safeName(title)}.${format}`),
      filters: [{ name: FORMATS[format].label, extensions: [format] }],
    });
    if (picked.canceled || !picked.filePath) return null;
    const buffer = Buffer.from(dataUrl.slice(prefix.length), 'base64');
    if (!buffer.length) throw new Error('思维导图图片为空。');
    fs.writeFileSync(picked.filePath, buffer);
    return { path: picked.filePath, bytes: buffer.length };
  });

  handle('study:ask', async ({ newId, question } = {}) => getSummaryService().answerQuestion({ newId, question }));

  handle('review:get', async ({ newId, index } = {}) => {
    const key = `review:${String(newId || '')}:${Math.max(0, Math.round(Number(index) || 0))}`;
    return contentRepository.getAiState(key);
  });

  handle('review:set', async ({ newId, index, status } = {}) => {
    if (!['mastered', 'again'].includes(status)) throw new Error('无效的复习状态。');
    const id = String(newId || '');
    const key = `review:${id}:${Math.max(0, Math.round(Number(index) || 0))}`;
    return contentRepository.putAiState({ key, kind: 'review', subjectId: id, data: { status, updatedAt: new Date().toISOString() } });
  });

  handle('summary:generate', async ({ newId, force = false, assetKey = null, trackId = null, viewSessionId = null, streamNoCache = false } = {}) => {
    const id = String(newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    const { remote, fallbackReason } = await trySubmitCampusAi({ kind: 'summarize', lectureIds: [id], force, trackMode: trackId, streamNoCache });
    if (remote) return { newId: id, status: 'queued', remoteJob: remote.id, execution: 'campus' };
    if (summaryJobs.has(id)) throw new Error('这条录播正在生成摘要，请稍候。');
    if (summaryJobs.size >= 1) throw new Error('已有课程正在生成复习文档，为避免占用过多系统资源，请等待当前任务完成。');
    await ensureMediaInfrastructure();
    let source = null;
    let asset = null;
    if (viewSessionId) {
      try {
        asset = (await mediaEngine.getAnalysisTrack(viewSessionId, trackId || 'VGA')).asset;
      } catch (error) {
        if (!/双视角播放会话/.test(String(error?.message || ''))) throw error;
      }
    }
    const assets = await contentRepository.listMediaAssets();
    if (!asset && assetKey) {
      asset = assets.find((item) => item.assetKey === String(assetKey) && String(item.lectureId) === id && item.state !== 'removed') || null;
    }
    if (!asset && trackId && trackId !== 'local') {
      asset = assets.find((item) => String(item.lectureId) === id && item.mode === trackId && item.state !== 'removed') || null;
    }
    if (!asset && trackId !== 'local') {
      const analysis = await mediaEngine.openAnalysis({ lectureId: id, trackId: trackId || 'VGA' });
      asset = analysis.asset;
    }
    const pinnedTokens = [];
    const pinToken = (tok) => {
      if (tok) {
        mediaEngine.pinSession?.(tok);
        pinnedTokens.push(tok);
      }
    };
    const unpinAll = () => {
      for (const tok of pinnedTokens) {
        mediaEngine?.closeSession?.(tok) ?? mediaEngine?.unpinSession?.(tok);
      }
      pinnedTokens.length = 0;
    };
    let job;
    let jobController;
    const startedAt = Date.now();
    try {
      let audioFilePath = null;
      let audioInputFingerprint = '';
      let audioAssetForRefresh = null;
      const summaryMediaRoot = path.join(workspaceRoot(), 'data', 'summary-media');
      if (asset) {
        const manifest = await mediaEngine.openAsset(asset.assetKey);
        pinToken(manifest?.streamId);
        const course = mediaLibrary.getCourse(id) || {};
        const hasExportedFile = Boolean(asset.exportedPath && fs.existsSync(asset.exportedPath));
        const useDirect = Boolean(streamNoCache && !hasExportedFile);
        source = hasExportedFile
          ? {
            filePath: asset.exportedPath,
            title: course.Title || asset.title || '录播',
            courseName: course.CourseName || '',
            teacher: course.Teachers || '',
            duration: Number(asset.duration) || manifest.duration || 0,
            trackId: asset.mode || 'auto',
          }
          : createOnlineStudyInput({
            manifest,
            asset,
            course,
            workRoot: summaryMediaRoot,
            useDirectStream: useDirect,
          });
        if (!hasExportedFile) {
          const vgaHasStartOffset = asset.mode === 'VGA' && (asset.parts || []).some((part) => Number(part.startTime) > 0);
          if (vgaHasStartOffset) {
            const autoManifest = await mediaEngine.open({ lectureId: id, mode: 'auto' });
            const autoAsset = await contentRepository.getMediaAsset(autoManifest.assetKey);
            pinToken(autoManifest?.streamId);
            audioAssetForRefresh = autoAsset || { assetKey: autoManifest.assetKey, mode: 'auto' };
            const audioInput = createOnlineStudyInput({
              manifest: autoManifest,
              asset: audioAssetForRefresh,
              course,
              workRoot: summaryMediaRoot,
              useAudioStream: true,
              useDirectStream: true,
            });
            audioFilePath = audioInput.filePath;
            audioInputFingerprint = audioInput.inputFingerprint || '';
          } else {
            audioAssetForRefresh = asset;
            const audioInput = createOnlineStudyInput({
              manifest,
              asset,
              course,
              workRoot: summaryMediaRoot,
              useAudioStream: true,
              useDirectStream: useDirect,
            });
            audioFilePath = audioInput.filePath;
            audioInputFingerprint = audioInput.inputFingerprint || '';
          }
        }
      } else {
        source = mediaLibrary.getPlayableSource(id, manager.list(), cacheManager.list());
      }
      if (!source?.filePath) {
        throw new Error('无法建立这条录播的在线学习输入，请先打开课程播放。');
      }
      const onStreamExpired = (audioFilePath && audioAssetForRefresh) ? async () => {
        await mediaEngine.refresh(audioAssetForRefresh.assetKey);
        const refreshedManifest = await mediaEngine.openAsset(audioAssetForRefresh.assetKey);
        pinToken(refreshedManifest?.streamId);
        const course = mediaLibrary.getCourse(id) || {};
        const refreshedAudio = createOnlineStudyInput({
          manifest: refreshedManifest,
          asset: audioAssetForRefresh,
          course,
          workRoot: summaryMediaRoot,
          useAudioStream: true,
          useDirectStream: true,
        });
        return { inputPath: refreshedAudio.filePath };
      } : null;
      jobController = new AbortController();
      job = hostLock.runSingleFlight(
        'summarize:' + id,
        (sfSignal) => hostLock.withLocalMediaLock(
          () => getSummaryService().generate({
            newId: id,
            filePath: source.filePath,
            audioFilePath,
            audioInputFingerprint,
            title: source.title,
            courseName: source.courseName,
            teacher: source.teacher,
            duration: source.duration,
            inputFingerprint: source.inputFingerprint || '',
            durationReliable: Boolean(source.durationReliable),
            trackId: source.trackId || trackId || 'default',
            force: Boolean(force),
            signal: sfSignal,
            onProgress: (event) => send('summary:update', { ...event, execution: 'local', startedAt }),
            onStreamExpired,
            cacheFree: Boolean(streamNoCache),
          }),
          { signal: sfSignal, label: 'summarize:' + id },
        ),
        { force: Boolean(force), signal: jobController.signal },
      );
      summaryJobs.set(id, { promise: job, controller: jobController, title: source.title || '', startedAt });
    } catch (err) {
      unpinAll();
      throw err;
    }
    Promise.resolve(job)
      .then((result) => {
        send('summary:update', { newId: id, status: 'done', phase: 'complete', progress: 1, message: '摘要生成完成。', result, execution: 'local', startedAt });
      })
      .catch((error) => {
        const cancelled = error?.code === 'AI_CANCELLED' || /取消/.test(String(error.message || ''));
        send('summary:update', {
          newId: id,
          status: cancelled ? 'cancelled' : 'error',
          phase: 'error',
          error: error.message || String(error),
          message: error.message || String(error),
          execution: 'local',
          startedAt,
        });
      })
      .finally(() => {
        unpinAll();
        if (summaryJobs.get(id)?.controller === jobController) summaryJobs.delete(id);
      });
    return { started: true, execution: 'local', fallbackReason };
  });

  handle('summary:cancel', async ({ newId } = {}) => {
    const id = String(newId || '');
    const jobs = await campusAiClient?.list() || [];
    const remote = jobs.find(job => job.kind === 'summarize' && job.lectureIds.length === 1 && job.lectureIds[0] === id
      && ['queued', 'running'].includes(job.state));
    if (remote) return campusAiClient.cancel(remote.id);
    const active = summaryJobs.get(id);
    if (active?.controller) active.controller.abort();
    const serviceCancelled = getSummaryService().cancel(id);
    return Boolean(active || serviceCancelled);
  });

  handle('app:openExternal', async (url) => {
    if (!/^https?:\/\//i.test(String(url || ''))) throw new Error('不支持的链接。');
    await shell.openExternal(url);
    return true;
  });
}

async function setup() {
  const dataPath = path.join(app.getPath('userData'), 'data');
  fs.mkdirSync(dataPath, { recursive: true });
  credentials = new CredentialStore(dataPath, safeStorage);
  settingsStore = new JsonStore(path.join(dataPath, 'settings.json'), () => ({
    downloadDir: path.join(app.getPath('downloads'), 'BUCT智慧课堂录播'),
    webvpnEnabled: false,
    progressivePlayback: false,
    autoplayNext: true,
  }));
  const initialSettings = { ...settingsStore.get() };
  let settingsChanged = false;
  if (!initialSettings.downloadDir) {
    initialSettings.downloadDir = path.join(app.getPath('downloads'), 'BUCT智慧课堂录播');
    settingsChanged = true;
  }
  if (typeof initialSettings.webvpnEnabled !== 'boolean') {
    initialSettings.webvpnEnabled = false;
    settingsChanged = true;
  }
  if (typeof initialSettings.progressivePlayback !== 'boolean') {
    initialSettings.progressivePlayback = false;
    settingsChanged = true;
  }
  if (typeof initialSettings.autoplayNext !== 'boolean') {
    initialSettings.autoplayNext = true;
    settingsChanged = true;
  }
  if (settingsChanged) settingsStore.set(initialSettings);
  webvpn = new WebVpnManager({
    store: new SecureJsonStore(path.join(dataPath, 'webvpn.bin'), safeStorage),
    timeout: 30000,
    deferLoad: true,
  });
  campusSession = new CampusSession({
    credentials,
    getBindingKey: () => campusRelay.host ? campusRelay.saved?.key : null,
    onChange: () => {
      campusAuthVideosCache = null;
      if (setupComplete) setImmediate(() => syncCampusState().catch(() => {}));
    },
  });
  const pairingStore = new SecureJsonStore(path.join(dataPath, 'campus-pairing.bin'), safeStorage);
  const keyPaths = [...apiKeyRoles, 'legacy'].map((role) => [
    role, path.join(dataPath, role === 'legacy' ? 'summary-key.bin' : `summary-key-${role}.bin`),
  ]);
  encryptedStoragePaths = [credentials.filePath, webvpn.store.filePath, pairingStore.filePath, ...keyPaths.map(([, filePath]) => filePath)];
  // Keychain prompts may outlive first paint. Keep the account workspace isolated
  // until the saved pairing is available to the background restore.
  const localScope = settingsStore.get().localAccountWorkspace;
  if (readEncryptedFile(pairingStore.filePath)) workspaceScope = 'pending';
  else if (/^[a-f0-9]{32}$/.test(localScope || '')) workspaceScope = localScope;
  pairingHydration = pairingStore.hydrate().then(() => campusRelay.useStore(pairingStore));
  credentialHydration = credentials.hydrate();
  webvpnHydration = webvpn.hydrate();
  apiKeysHydration = Promise.all(keyPaths.map(async ([role, filePath]) => {
    apiKeyCache.set(role, await readEncryptedSettingAsync(filePath));
  }));
  secureStorageHydration = Promise.all([credentialHydration, pairingHydration, webvpnHydration, apiKeysHydration]);
  await setupWorkspace();
  await importStartupSession(dataPath);
}

async function setupWorkspace() {
  const dataPath = path.join(workspaceRoot(), 'data');
  fs.mkdirSync(dataPath, { recursive: true });
  contentRepository = await createContentRepository({ dataDir: dataPath });
  semesters = [];
  semesterStamp = 0;
  try {
    semesters = normalizeSemesters(JSON.parse(await fsp.readFile(path.join(dataPath, 'semesters.json'), 'utf8')));
  } catch { /* The first online sync will populate semester dates. */ }
  favoritesStore = new JsonStore(path.join(dataPath, 'favorites.json'), () => []);
  mediaLibrary = new MediaLibrary({
    dataDir: dataPath,
    cacheDir: path.join(workspaceRoot(), 'media-cache'),
    getFavorites: () => favoriteCourses,
    repository: contentRepository,
  });
  await mediaLibrary.hydrate();
  await reloadFavoriteCourses();
  frameQueue = new SerialQueue();
  screenshotService = new ScreenshotService({
    dataDir: dataPath,
    ffmpegPath: resolveBinary('ffmpeg'),
    queue: frameQueue,
  });
  await screenshotService.init();
  timelineFrameService = new TimelineFrameService({
    dataDir: dataPath,
    ffmpegPath: resolveBinary('ffmpeg'),
    queue: frameQueue,
  });
  await timelineFrameService.init();
  manager = new DownloadManager({
    storePath: path.join(dataPath, 'downloads.json'),
    getCookieHeader: storedCookie,
    getRoute: campusRoute,
    createClient: () => createClient(),
    getEngine: async () => {
      await ensureMediaInfrastructure();
      return mediaEngine;
    },
  });
  cacheManager = new DownloadManager({
    storePath: path.join(dataPath, 'cache-tasks.json'),
    getCookieHeader: storedCookie,
    getRoute: campusRoute,
    createClient: () => createClient(),
  });
  manager.on('update', (tasks) => {
    for (const task of tasks || []) {
      if (task?.state === 'completed' && task.assetKey && task.primary && mediaEngine?.markExported) {
        mediaEngine.markExported(task.assetKey, task.primary, {
          releaseChunks: Boolean(settingsStore.get().releaseChunksAfterExport),
        }).catch(() => {});
      }
    }
    send('downloads:update', tasks);
    scheduleMediaUpdate();
  });
  manager.on('auth-required', (message) => send('auth:required', message));
  manager.on('webvpn-required', (message) => send('webvpn:required', message));
  cacheManager.on('update', (tasks) => {
    send('media:cacheUpdate', [...engineFillTaskList(), ...(tasks || [])]);
    scheduleMediaUpdate();
  });
  cacheManager.on('auth-required', (message) => send('auth:required', message));
  cacheManager.on('webvpn-required', (message) => send('webvpn:required', message));

  await contentRepository.recoverStaleAiJobs?.().catch(() => {});
  pipelineService = new PipelineService({
    contentRepository,
    concurrency: { network: 1, local: 1, llm: 2 },
    onKeepAlive: async () => {
      if (sharedClientMode()) {
        if (!hasSession()) throw new SessionExpired();
        return;
      }
      if (campusRelay.host) return campusSession.keepAlive();
      const stored = credentials?.load?.();
      if (!stored || !stored.cookieHeader) return;
      const client = createClient(stored.cookieHeader);
      try {
        await client.syncClock();
        const user = await client.whoami();
        if (!user) {
          throw new SessionExpired('登录会话已过期，请重新扫码登录。');
        }
        const nextCookie = client.getCookieHeader();
        if (nextCookie) await credentials.saveAsync(nextCookie, user || stored.user || null);
      } catch (error) {
        if (error instanceof SessionExpired) {
          send('auth:required', error.message || '登录会话已过期，请重新扫码登录。');
        } else if (error instanceof WebVpnAuthRequired) {
          send('webvpn:required', error.message || 'WebVPN 认证已过期，请重新认证。');
        }
        throw error;
      }
    },
    onActiveChanged: (active) => {
      try {
        if (active && powerSaveBlockerId === null) {
          powerSaveBlockerId = powerSaveBlocker.start('prevent-app-suspension');
        } else if (!active && powerSaveBlockerId !== null) {
          powerSaveBlocker.stop(powerSaveBlockerId);
          powerSaveBlockerId = null;
        }
      } catch { /* ignore powerSaveBlocker errors in headless environments */ }
    },
    runners: {
      cache: async ({ item, options, signal }) => {
        await ensureMediaInfrastructure();
        const requestedTrack = options?.trackMode || options?.mode || options?.trackId || null;
        const mode = ['auto', 'VGA', 'all'].includes(requestedTrack) ? requestedTrack : 'auto';
        const manifest = await mediaEngine.open({ lectureId: item.lectureId, mode });
        if (manifest?.streamId) mediaEngine.pinSession?.(manifest.streamId);
        try {
          await mediaEngine.setRetention?.(manifest.assetKey, 'pinned');
          const res = await mediaEngine.fill(manifest.assetKey, { priority: 2, signal });
          return { assetKey: manifest.assetKey, totalBytes: res?.totalBytes || 0 };
        } finally {
          if (manifest?.streamId) {
            mediaEngine.closeSession?.(manifest.streamId) ?? mediaEngine.unpinSession?.(manifest.streamId);
          }
        }
      },
      download: async ({ item, options, signal }) => {
        if (signal?.aborted) {
          const err = new Error('下载已取消');
          err.code = 'AI_CANCELLED';
          throw err;
        }
        const requestedTrack = options?.trackMode || options?.mode || options?.trackId || null;
        const mode = ['auto', 'VGA', 'all'].includes(requestedTrack) ? requestedTrack : 'auto';
        const course = mediaLibrary.getCourse(item.lectureId) || { NewID: item.lectureId, Title: item.title };
        const outDir = ensureDownloadDir(options?.outDir || settingsStore.get().downloadDir);
        const id = manager.enqueue({
          newId: String(item.lectureId),
          title: String(course.Title || item.title || '录播'),
          teacher: String(course.Teachers || ''),
          mode,
          outDir,
          course,
        });
        if (signal?.aborted) {
          try { manager.pause(id); } catch { /* ignore */ }
          const err = new Error('下载已取消');
          err.code = 'AI_CANCELLED';
          throw err;
        }
        await new Promise((resolve, reject) => {
          let settled = false;
          const finish = (fn, value) => {
            if (settled) return;
            settled = true;
            cleanup();
            fn(value);
          };
          const onAbort = () => {
            try { manager.pause(id); } catch { /* ignore */ }
            const err = new Error('下载已取消');
            err.code = 'AI_CANCELLED';
            finish(reject, err);
          };
          const check = () => {
            if (settled) return;
            if (signal?.aborted) {
              onAbort();
              return;
            }
            const task = manager.list().find((t) => t.id === id);
            if (!task) { finish(resolve); return; }
            if (task.state === 'completed') {
              finish(resolve, task);
            } else if (task.state === 'failed') {
              const err = new Error(task.error || '下载失败');
              if (/登录|会话/.test(err.message)) err.code = 'AUTH_REQUIRED';
              else if (/WebVPN/i.test(err.message)) err.code = 'WEBVPN_AUTH_REQUIRED';
              finish(reject, err);
            } else if (task.state === 'paused') {
              const err = new Error('下载已暂停');
              err.code = 'TASK_CANCELLED';
              finish(reject, err);
            }
          };
          const timer = setInterval(check, 1000);
          const cleanup = () => {
            clearInterval(timer);
            manager.off('update', check);
            signal?.removeEventListener('abort', onAbort);
          };
          signal?.addEventListener('abort', onAbort, { once: true });
          manager.on('update', check);
          check();
        });
        return { downloadId: id };
      },
      transcribe: async (context) => {
        const remote = await runPipelineCampusAi('transcribe', context);
        if (remote) return remote;
        const { item, options, signal, updateProgress } = context;
        await ensureMediaInfrastructure();
        const streamNoCache = options?.streamNoCache !== false;
        const workRoot = path.join(workspaceRoot(), 'data', 'summary-media');
        const course = mediaLibrary.getCourse(item.lectureId) || {};
        const pinnedTokens = [];
        const pin = (tok) => {
          if (tok) {
            mediaEngine.pinSession?.(tok);
            pinnedTokens.push(tok);
          }
        };
        try {
          const manifest = await mediaEngine.open({ lectureId: item.lectureId, mode: 'auto' });
          const asset = await contentRepository.getMediaAsset(manifest.assetKey);
          pin(manifest?.streamId);
          const hasExported = Boolean(asset?.exportedPath && fs.existsSync(asset.exportedPath));
          const source = hasExported
            ? {
              filePath: asset.exportedPath,
              title: course.Title || item.title,
              courseName: course.CourseName || '',
              teacher: course.Teachers || '',
              duration: Number(asset.duration) || manifest.duration || 0,
              trackId: asset.mode || 'auto',
            }
            : createOnlineStudyInput({
              manifest,
              asset: asset || { assetKey: manifest.assetKey, mode: 'auto' },
              course,
              workRoot,
              useAudioStream: streamNoCache,
              useDirectStream: streamNoCache,
            });
          const onProgress = (event) => {
            if (typeof updateProgress === 'function' && Number.isFinite(Number(event?.progress))) {
              const normalized = Math.min(1, Math.max(0, Number(event.progress) / 0.4));
              Promise.resolve(updateProgress(normalized)).catch(() => {});
            }
          };
          const onStreamExpired = source.online ? async () => {
            await mediaEngine.refresh(manifest.assetKey);
            const refreshedManifest = await mediaEngine.openAsset(manifest.assetKey);
            pin(refreshedManifest?.streamId);
            const refreshedSource = createOnlineStudyInput({
              manifest: refreshedManifest,
              asset: asset || { assetKey: manifest.assetKey, mode: 'auto' },
              course,
              workRoot,
              useAudioStream: streamNoCache,
              useDirectStream: streamNoCache,
            });
            return { inputPath: refreshedSource.filePath };
          } : null;
          const res = await hostLock.runSingleFlight(
            'transcribe:' + item.lectureId,
            (sfSignal) => hostLock.withLocalMediaLock(
              () => getSummaryService().transcribeOnly({
                newId: item.lectureId,
                filePath: source.filePath,
                title: source.title,
                courseName: source.courseName,
                teacher: source.teacher,
                duration: source.duration,
                inputFingerprint: source.inputFingerprint || '',
                force: Boolean(options?.force),
                signal: sfSignal,
                onProgress,
                onStreamExpired,
                cacheFree: streamNoCache,
              }),
              { signal: sfSignal, label: 'transcribe:' + item.lectureId },
            ),
            { force: Boolean(options?.force), signal },
          );
          return {
            completed: Boolean(res?.complete),
            segments: res?.segments?.length || 0,
            inputFingerprint: source.inputFingerprint || '',
          };
        } finally {
          for (const tok of pinnedTokens) {
            mediaEngine.closeSession?.(tok) ?? mediaEngine.unpinSession?.(tok);
          }
        }
      },
      summarize: async (context) => {
        const remote = await runPipelineCampusAi('summarize', context);
        if (remote) return remote;
        const { item, options, signal, updateProgress } = context;
        await ensureMediaInfrastructure();
        const summarySvc = getSummaryService();
        const existing = summarySvc.getCached(item.lectureId);
        if (existing && !options?.force) return { cached: true };
        const streamNoCache = options?.streamNoCache !== false;
        const requestedTrack = options?.trackMode || options?.mode || options?.trackId || null;
        const visualTrack = requestedTrack === 'auto' ? 'auto' : (requestedTrack || 'VGA');
        const workRoot = path.join(workspaceRoot(), 'data', 'summary-media');
        const course = mediaLibrary.getCourse(item.lectureId) || {};
        const pinnedTokens = [];
        const pin = (tok) => {
          if (tok) {
            mediaEngine.pinSession?.(tok);
            pinnedTokens.push(tok);
          }
        };
        try {
          const analysis = await mediaEngine.openAnalysis({
            lectureId: item.lectureId,
            trackId: visualTrack,
          });
          const manifest = await mediaEngine.openAsset(analysis.asset.assetKey);
          pin(manifest?.streamId);
          const hasExported = Boolean(analysis.asset.exportedPath && fs.existsSync(analysis.asset.exportedPath));
          const source = hasExported
            ? {
              filePath: analysis.asset.exportedPath,
              title: course.Title || item.title,
              courseName: course.CourseName || '',
              teacher: course.Teachers || '',
              duration: Number(analysis.asset.duration) || manifest.duration || 0,
              trackId: analysis.asset.mode || 'auto',
            }
            : createOnlineStudyInput({
              manifest,
              asset: analysis.asset,
              course,
              workRoot,
              useDirectStream: streamNoCache,
            });
          let audioFilePath = null;
          let audioInputFingerprint = '';
          let audioAsset = null;
          if (streamNoCache && !hasExported) {
            const audioManifest = await mediaEngine.open({ lectureId: item.lectureId, mode: 'auto' });
            audioAsset = await contentRepository.getMediaAsset(audioManifest.assetKey);
            pin(audioManifest?.streamId);
            if (audioAsset?.exportedPath && fs.existsSync(audioAsset.exportedPath)) {
              audioFilePath = audioAsset.exportedPath;
            } else {
              const audioSource = createOnlineStudyInput({
                manifest: audioManifest,
                asset: audioAsset || { assetKey: audioManifest.assetKey, mode: 'auto' },
                course,
                workRoot,
                useAudioStream: true,
                useDirectStream: true,
              });
              audioFilePath = audioSource.filePath;
              audioInputFingerprint = audioSource.inputFingerprint || '';
            }
          }
          const onProgress = (event) => {
            if (typeof updateProgress === 'function' && Number.isFinite(Number(event?.progress))) {
              Promise.resolve(updateProgress(Number(event.progress))).catch(() => {});
            }
          };
          const onStreamExpired = (audioFilePath && audioAsset) ? async () => {
            await mediaEngine.refresh(audioAsset.assetKey);
            const refreshedManifest = await mediaEngine.openAsset(audioAsset.assetKey);
            pin(refreshedManifest?.streamId);
            const refreshedAudio = createOnlineStudyInput({
              manifest: refreshedManifest,
              asset: audioAsset,
              course,
              workRoot,
              useAudioStream: true,
              useDirectStream: true,
            });
            return { inputPath: refreshedAudio.filePath };
          } : null;
          const res = await hostLock.runSingleFlight(
            'summarize:' + item.lectureId,
            (sfSignal) => hostLock.withLocalMediaLock(
              () => summarySvc.generate({
                newId: item.lectureId,
                filePath: source.filePath,
                audioFilePath,
                audioInputFingerprint,
                title: source.title,
                courseName: source.courseName,
                teacher: source.teacher,
                duration: source.duration,
                inputFingerprint: source.inputFingerprint || '',
                durationReliable: Boolean(source.durationReliable),
                trackId: source.trackId,
                force: Boolean(options?.force),
                signal: sfSignal,
                onProgress,
                onStreamExpired,
                cacheFree: streamNoCache,
              }),
              { signal: sfSignal, label: 'summarize:' + item.lectureId },
            ),
            { force: Boolean(options?.force), signal },
          );
          return { sections: res?.sections?.length || 0 };
        } finally {
          for (const tok of pinnedTokens) {
            mediaEngine.closeSession?.(tok) ?? mediaEngine.unpinSession?.(tok);
          }
        }
      },
      export: async ({ item, options }) => {
        const entry = getSummaryService().getExportEntry(item.lectureId) || {};
        const document = await readStudy(item.lectureId);
        if (!document) throw new Error('尚未生成可导出的复习文档。');
        const course = mediaLibrary.getCourse(item.lectureId) || {};
        const notes = await contentRepository.listNotes(item.lectureId);
        const screenshots = await contentRepository.listScreenshots(item.lectureId);
        const attachments = screenshots.filter((s) => s.filePath && isInsideDirectory(screenshotRoot(), s.filePath));
        const outDir = options?.exportDir || path.join(ensureDownloadDir(), 'study-exports');
        return exportStudyToDirectory({
          document,
          format: options?.exportFormat || 'markdown',
          outDir,
          courseName: course.CourseName || item.courseKey || '',
          date: item.date || course.StartTime || '',
          title: course.Title || item.title || item.lectureId,
          evidenceFiles: entry.evidenceFiles,
          notes,
          attachments,
          context: {
            title: course.Title || item.title || item.lectureId,
            courseName: course.CourseName || '',
            teacher: course.Teachers || '',
          },
        });
      },
    },
  });
  pipelineService.on('update', (payload) => send('pipeline:update', payload));
  await pipelineService.start().catch(() => {});
  campusAiHost = new CampusAiHost({
    repository: contentRepository, root: dataPath, authorize: authorizeCampusAi, execute: runCampusAi,
    onUpdate: row => send('campusAi:update', { id: row.id }),
  });
  campusAiClient = new CampusAiClient({
    repository: contentRepository, root: dataPath, importResult: importCampusAi,
    getRelay: () => (campusRelay.client?.state?.scope === workspaceScope && !campusRelay.client?.reconnecting) ? campusRelay.client : null,
    onUpdate(row) {
      send('campusAi:update', { id: row.id });
      if (row.payload.kind === 'transcribe') {
        if (['complete', 'failed', 'cancelled'].includes(row.state)) {
          const status = row.state === 'complete' ? 'done' : row.state === 'cancelled' ? 'cancelled' : 'error';
          for (const id of row.payload.lectureIds) {
            send('summary:update', {
              newId: id,
              status,
              phase: status === 'done' ? 'complete' : 'error',
              kind: 'transcribe',
              execution: 'campus',
              ...(status === 'done'
                ? { progress: 1, message: '校园主机转写已保存到本机。' }
                : {
                  error: row.error || (status === 'cancelled' ? '已取消转写任务。' : '校园主机转写失败。'),
                  message: row.error || (status === 'cancelled' ? '已取消转写任务。' : '校园主机转写失败。'),
                }),
            });
          }
        }
      } else if (row.payload.kind === 'summarize') {
        for (const id of row.payload.lectureIds) {
          const status = ['queued', 'running'].includes(row.state) ? 'running' : row.state === 'complete' ? 'done'
            : row.state === 'cancelled' ? 'cancelled' : 'error';
          send('summary:update', {
            newId: id, status, progress: row.progress, phase: row.stage || 'queued',
            execution: 'campus',
            message: row.error || (status === 'done' ? '校园主机成果已保存到本机。' : '校园主机任务'),
            ...(status === 'error' || status === 'cancelled'
              ? { error: row.error || (status === 'cancelled' ? '已取消任务。' : '校园主机任务失败。') }
              : {}),
            ...(status === 'done' ? { result: getSummaryService().getCached(id) } : {}),
          });
        }
      }
    },
  });
}

async function changeWorkspace(scope) {
  campusAuthVideosCache = null;
  for (const queue of [manager, cacheManager]) {
    const task = queue?.activeTask();
    if (task) queue.pause(task.id);
  }
  const pendingSummaries = [...summaryJobs.entries()].map(([id, entry]) => {
    entry?.controller?.abort?.();
    summaryService?.cancel(id);
    return entry?.promise ?? entry;
  }).filter(Boolean);
  const pendingSynthesis = [...synthesisJobs.values()].map((entry) => {
    entry?.controller?.abort?.();
    return entry?.promise;
  }).filter(Boolean);
  await pipelineService?.stop();
  await campusAiHost?.stop();
  await campusAiClient?.syncing?.catch(() => {});
  await Promise.allSettled([...workspaceCalls, ...pendingSummaries, ...pendingSynthesis]);
  await Promise.allSettled([mediaEngine?.dispose(), timelineFrameService?.dispose(), mediaLibrary?.flush()]);
  await mediaServer?.stop();
  await contentRepository?.close();
  if (mediaUpdateTimer) clearTimeout(mediaUpdateTimer);
  if (engineFillUpdateTimer) clearTimeout(engineFillUpdateTimer);
  mediaUpdateTimer = null;
  engineFillUpdateTimer = null;
  engineFillJobs.clear();
  studyIndex.clear();
  mediaServer = null;
  mediaEngine = null;
  mediaServerPromise = null;
  summaryService = null;
  loginState = null;
  sessionValidationScheduled = false;
  workspaceScope = scope;
  await setupWorkspace();
}

async function importStartupSession(dataPath) {
  const importFile = argValue('--import-session') || process.env.BUCT_IMPORT_SESSION;
  if (importFile && fs.existsSync(importFile)) {
    try {
      await importCliSession(importFile);
      startupError = null;
      fs.rmSync(path.join(dataPath, 'startup-error.log'), { force: true });
      console.log(`[BUCT] 已导入本地会话：${importFile}`);
    } catch (error) {
      startupError = `导入本地会话失败：${error.message}`;
      try {
        fs.writeFileSync(path.join(dataPath, 'startup-error.log'), `${new Date().toISOString()}\n${importFile}\n${error.stack || error.message}\n`, 'utf8');
      } catch {
        // 诊断日志写入失败不影响主流程
      }
      console.error(`[BUCT] 导入会话失败：${error.message}`);
    }
  } else if (importFile) {
    startupError = `找不到要导入的会话文件：${importFile}`;
    try {
      fs.writeFileSync(path.join(dataPath, 'startup-error.log'), `${new Date().toISOString()}\n${startupError}\n`, 'utf8');
    } catch {
      // ignore
    }
  }
}

// 仅在锁文件不存在时重试临时创建失败。SingletonLock 由 Chromium 管理，
// 应用不根据 PID 判断归属或清理它。
function acquireSingleInstanceLock() {
  const userDataDir = app.getPath('userData');
  try {
    // app.setPath('userData', ...) 不会主动创建目录；Chromium 的单实例锁又早于 setup()。
    // 首次启动必须先创建并验证该目录，否则只会在 Chromium 日志里留下 lockfile 错误。
    fs.mkdirSync(userDataDir, { recursive: true });
    fs.accessSync(userDataDir, fs.constants.W_OK);
  } catch (error) {
    const hint = process.platform === 'darwin'
      ? '请检查数据目录的写入权限；若应用在受限制位置运行，请将其移至「应用程序」目录后重试。'
      : '请检查数据目录的写入权限；绿色版请完整解压到当前用户可写的目录，不要直接在 ZIP 内运行。';
    try {
      dialog.showErrorBox(
        'BUCT SmartClass 启动失败',
        `无法创建或写入数据目录：\n${userDataDir}\n\n${error.message}\n\n${hint}`
      );
    } catch { /* ignore */ }
    return null;
  }

  const windows = process.platform === 'win32';
  const lockPath = path.join(userDataDir, windows ? 'lockfile' : 'SingletonLock');
  const retryDelay = new Int32Array(new SharedArrayBuffer(4));
  for (let attempt = 0; attempt < 6; attempt += 1) {
    if (app.requestSingleInstanceLock()) return true;
    try {
      if (fs.lstatSync(lockPath, { throwIfNoEntry: false })) {
        if (windows) return false;
        break;
      }
    } catch {
      break;
    }
    if (attempt < 5) Atomics.wait(retryDelay, 0, 0, 500);
  }
  const lockHint = process.platform === 'darwin'
    ? '请在「活动监视器」中检查 BUCT SmartClass 是否仍在运行。若已运行，请切换到现有窗口。确认没有相关进程且重试仍失败后，可检查并清理该目录下的残留锁文件 SingletonLock。'
    : '可能是安全软件正在扫描该目录，或上次退出后仍有进程占用它。请稍后重试；若反复出现，请检查安全软件拦截记录，不要关闭系统安全防护。';
  try {
    dialog.showErrorBox(
      'BUCT SmartClass 启动失败',
      `无法锁定数据目录：\n${userDataDir}\n\n${lockHint}`
    );
  } catch { /* ignore */ }
  return null;
}

const gotLock = acquireSingleInstanceLock();
if (gotLock === null) {
  // 未获得数据目录的锁，退出前已显示诊断提示。
  app.exit(1);
} else if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!app.isReady()) return;
    revealMainWindow();
  });

  app.on('before-quit', (event) => {
    if (quitFinalizing) return;
    quitFinalizing = true;
    event.preventDefault();
    clearInterval(backgroundTimer);
    tray?.destroy();
    campusRelay.close();
    const active = manager && manager.activeTask();
    if (active) manager.pause(active.id);
    const activeCache = cacheManager && cacheManager.activeTask();
    if (activeCache) cacheManager.pause(activeCache.id);
    if (powerSaveBlockerId !== null) {
      try { powerSaveBlocker.stop(powerSaveBlockerId); } catch { /* ignore */ }
      powerSaveBlockerId = null;
    }
    const pendingSummaries = [...summaryJobs.entries()].map(([id, entry]) => {
      entry?.controller?.abort?.();
      summaryService?.cancel(id);
      return entry?.promise ?? entry;
    }).filter(Boolean);
    const pendingSynthesis = [...synthesisJobs.values()].map((entry) => {
      entry?.controller?.abort?.();
      return entry?.promise;
    }).filter(Boolean);
    senseVoiceModelManager?.cancel();
    tinyAsrModelManager?.cancel();
    const cleanup = Promise.resolve()
      .then(() => pipelineService?.stop())
      .then(() => campusAiHost?.stop())
      .then(() => campusAiClient?.syncing)
      .catch(() => {})
      .then(() => Promise.allSettled([...pendingSummaries, ...pendingSynthesis]))
      .then(() => Promise.resolve(mediaEngine?.dispose()))
      .then(() => Promise.resolve(timelineFrameService?.dispose()))
      .then(() => mediaLibrary?.flush())
      .catch(() => {})
      .then(() => contentRepository?.close())
      .catch(() => {})
      .then(() => Promise.race([
        mediaServer ? mediaServer.stop() : Promise.resolve(),
        new Promise((resolve) => setTimeout(resolve, 1000)),
      ]))
      .catch(() => {});
    let quitTimer;
    Promise.race([
      cleanup,
      new Promise((resolve) => {
        quitTimer = setTimeout(resolve, 4500);
        if (typeof quitTimer.unref === 'function') quitTimer.unref();
      }),
    ]).finally(() => {
      clearTimeout(quitTimer);
      app.quit();
    });
  });
  watchLauncher(process.env.BUCT_LAUNCHER_PID);

  app.on('certificate-error', (event, _webContents, url, _error, _certificate, callback) => {
    try {
      const host = new URL(url).hostname;
      if (host === 'smartclass.cn' || host.endsWith('.smartclass.cn')) {
        event.preventDefault();
        callback(true);
        return;
      }
    } catch {
      // ignore malformed URL
    }
    callback(false);
  });

  app.whenReady().then(async () => {
    try {
      configureApplicationMenu();
      if (process.platform === 'darwin') {
        app.setAboutPanelOptions({
          applicationName: APP_NAME,
          applicationVersion: APP_VERSION,
          copyright: 'Copyright © 2026',
        });
        if (!app.isPackaged) {
          app.dock.setIcon(path.join(__dirname, 'assets', 'icon.png'));
        }
      }
      await setup();
      registerIpc();
      setupComplete = true;
      updateBackgroundTray();
      const startHidden = tray && (cliArgs.includes('--start-in-tray') || (process.platform === 'darwin' && app.getLoginItemSettings().wasOpenedAtLogin));
      if (revealRequested || !startHidden) revealMainWindow();
      backgroundTimer = setInterval(() => tickBackground().catch(() => {}), 5000);
      backgroundTimer.unref();
      tickBackground().catch(() => {});
      powerMonitor.on('resume', () => tickBackground(true).catch(() => {}));
      app.on('activate', revealMainWindow);
    } catch (error) {
      console.error('[BUCT] 启动初始化失败：', error);
      try {
        dialog.showErrorBox('BUCT SmartClass 启动失败', `本地数据存储或运行环境初始化失败：\n${error.message}\n\n请确认系统已更新并重试；若问题持续，请保留此信息反馈。`);
      } catch { /* ignore */ }
      app.exit(1);
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !tray) app.quit();
  });
}
