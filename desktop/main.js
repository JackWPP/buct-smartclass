'use strict';

const path = require('node:path');
const fs = require('node:fs');
const { spawnSync } = require('node:child_process');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  nativeTheme,
  screen,
} = require('electron');
const QRCode = require('qrcode');
const {
  SmartClassClient,
  SessionExpired,
  QR_PAYLOAD_TEMPLATE,
  inspectVideo,
  publicInfo,
  sanitizeCourse,
  WebVpnAuthRequired,
} = require('./src/core');
const { JsonStore, SecureJsonStore, CredentialStore } = require('./src/store');
const { DownloadManager, resolveBinary } = require('./src/download-manager');
const { WebVpnManager } = require('./src/webvpn');
const { MediaLibrary, sanitizeCourseSnapshot } = require('./src/media-library');
const { groupCourses } = require('./src/aggregation');
const { LocalMediaServer } = require('./src/media-server');
const { ProgressivePlaybackService } = require('./src/progressive-stream');
const { SummaryService } = require('./src/summarize');
const { version: APP_VERSION } = require('./package.json');

const APP_NAME = 'BUCT 智慧课堂录播下载器';

const cliArgs = process.argv.slice(app.isPackaged ? 1 : 2);
function argValue(name) {
  const idx = cliArgs.indexOf(name);
  return idx >= 0 && idx + 1 < cliArgs.length ? cliArgs[idx + 1] : null;
}

const dataDirOverride = argValue('--data-dir') || process.env.BUCT_APP_DATA_DIR;
if (dataDirOverride) app.setPath('userData', path.resolve(dataDirOverride));

let mainWindow = null;
let credentials = null;
let favoritesStore = null;
let settingsStore = null;
let webvpn = null;
let manager = null;
let cacheManager = null;
let mediaLibrary = null;
let mediaServer = null;
let progressive = null;
let summaryService = null;
let loginState = null;
let startupError = null;
const summaryJobs = new Set();
let mediaUpdateTimer = null;

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
}

function scheduleMediaUpdate() {
  if (mediaUpdateTimer) return;
  mediaUpdateTimer = setTimeout(() => {
    mediaUpdateTimer = null;
    send('media:updated');
  }, 250);
}

function readEncryptedSetting(filePath) {
  try {
    if (!fs.existsSync(filePath) || !safeStorage.isEncryptionAvailable()) return '';
    const raw = fs.readFileSync(filePath, 'utf8');
    if (!raw.startsWith('enc:')) return '';
    return safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
  } catch {
    return '';
  }
}

function writeEncryptedSetting(filePath, value) {
  const key = String(value || '').trim();
  if (!key) {
    fs.rmSync(filePath, { force: true });
    return;
  }
  if (!safeStorage.isEncryptionAvailable()) {
    throw new Error('系统安全存储不可用，无法安全保存 LLM API Key。');
  }
  const encrypted = safeStorage.encryptString(key).toString('base64');
  const tmp = `${filePath}.tmp`;
  fs.writeFileSync(tmp, `enc:${encrypted}`, { encoding: 'utf8', mode: 0o600 });
  fs.renameSync(tmp, filePath);
}

function serializeError(error) {
  let code = error && error.code ? String(error.code) : 'APP_ERROR';
  if (error instanceof SessionExpired) code = 'AUTH_REQUIRED';
  return { code, message: error && error.message ? String(error.message) : String(error) };
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (_event, ...args) => {
    try {
      return { ok: true, data: await fn(...args) };
    } catch (error) {
      return { ok: false, error: serializeError(error) };
    }
  });
}

function storedCookie() {
  return credentials.load()?.cookieHeader || '';
}

function webVpnEnabled() {
  return Boolean(settingsStore && settingsStore.get().webvpnEnabled);
}

function createClient(cookieHeader = storedCookie()) {
  return new SmartClassClient({
    cookieHeader,
    webvpn: webVpnEnabled() ? webvpn : null,
  });
}

function webVpnInfo() {
  return { ...webvpn.describe(), enabled: webVpnEnabled() };
}

function ensureDownloadDir(dir = settingsStore.get().downloadDir) {
  try {
    fs.mkdirSync(dir, { recursive: true });
  } catch (error) {
    throw new Error(`无法创建或访问下载目录“${dir}”：${error.message}。请在下载管理中更改保存位置。`);
  }
  return dir;
}

function binaryAvailable(kind) {
  try {
    const binary = resolveBinary(kind);
    if (path.isAbsolute(binary)) fs.accessSync(binary, fs.constants.X_OK);
    const result = spawnSync(binary, ['-version'], {
      stdio: 'ignore',
      windowsHide: true,
      timeout: 10000,
    });
    return !result.error && result.status === 0;
  } catch {
    return false;
  }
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
  credentials.save(client.getCookieHeader(), user);
  return user;
}

function configureApplicationMenu() {
  if (process.platform !== 'darwin') {
    Menu.setApplicationMenu(null);
    return;
  }
  Menu.setApplicationMenu(Menu.buildFromTemplate([
    { role: 'appMenu' },
    { role: 'editMenu' },
    { role: 'windowMenu' },
  ]));
}

function createWindow() {
  nativeTheme.themeSource = 'light';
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
    backgroundColor: '#F5F7FB',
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
  mainWindow.once('ready-to-show', () => mainWindow.show());
  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!url.startsWith('file:')) event.preventDefault();
  });
  mainWindow.loadFile(path.join(__dirname, 'renderer', 'index.html'));
  if (process.env.BUCT_DEVTOOLS === '1' || cliArgs.includes('--devtools')) {
    mainWindow.webContents.openDevTools({ mode: 'detach' });
  }
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

function mediaListPayload() {
  const tasks = manager.list();
  const cacheTasks = cacheManager.list();
  return {
    items: mediaLibrary.listMedia(tasks, cacheTasks),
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
  if (!mediaServer) return null;
  const source = mediaLibrary.getPlayableSource(String(newId), manager.list(), cacheManager.list());
  if (!source) return null;
  const local = mediaServer.registerLocal(source.newId);
  const duration = Number(source.duration) || Number(local.duration) || 0;
  return {
    mode: 'local',
    newId: source.newId,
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

function ensureCacheTask(course, mode) {
  const newId = String(course.NewID);
  const tasks = cacheManager.list().filter((task) => String(task.newId) === newId && task.mode === mode);
  const completed = tasks.find((task) => task.state === 'completed' && task.primary && fs.existsSync(task.primary));
  if (completed) return { task: completed, completed: true, created: false };
  let task = tasks.find((item) => ['queued', 'downloading', 'merging'].includes(item.state))
    || tasks.find((item) => ['paused', 'failed'].includes(item.state));
  if (task) {
    if (['paused', 'failed'].includes(task.state)) cacheManager.resume(task.id);
    return { task, completed: false, created: false };
  }
  const snapshot = mediaLibrary.recordCourse(course);
  const id = cacheManager.enqueue({
    newId,
    title: String(course.Title || '录播'),
    teacher: String(course.Teachers || ''),
    mode,
    outDir: mediaLibrary.cacheDir,
    course: snapshot,
  });
  task = cacheManager.list().find((item) => item.id === id) || null;
  return { task, completed: false, created: true };
}

function registerIpc() {
  handle('app:bootstrap', async () => {
    let user = null;
    if (credentials.load()) {
      try {
        const client = createClient();
        await client.syncClock();
        user = await client.whoami();
        if (!user) {
          credentials.clear();
          client.cookies.clear();
        } else {
          credentials.save(client.getCookieHeader(), user);
        }
      } catch (error) {
        if (error instanceof SessionExpired) credentials.clear();
        user = null;
      }
    }
    const ffmpegAvailable = binaryAvailable('ffmpeg') && binaryAvailable('ffprobe');
    return {
      appName: APP_NAME,
      version: APP_VERSION,
      user,
      favorites: favoritesStore.get(),
      downloads: manager.list(),
      settings: {
        downloadDir: settingsStore.get().downloadDir,
        webvpnEnabled: webVpnEnabled(),
        progressivePlayback: Boolean(settingsStore.get().progressivePlayback),
        autoplayNext: settingsStore.get().autoplayNext !== false,
        mediaCacheDir: mediaLibrary ? mediaLibrary.cacheDir : '',
      },
      webvpn: webVpnInfo(),
      ffmpegAvailable,
      secureStorageAvailable: safeStorage.isEncryptionAvailable(),
      platform: process.platform,
      startupError,
    };
  });

  handle('auth:whoami', async () => {
    if (!credentials.load()) return null;
    const client = createClient();
    await client.syncClock();
    try {
      const user = await client.whoami();
      if (!user) {
        credentials.clear();
        return null;
      }
      credentials.save(client.getCookieHeader(), user);
      return user;
    } catch (error) {
      if (error instanceof SessionExpired) credentials.clear();
      throw error;
    }
  });

  handle('auth:startQr', async () => {
    // 手机扫码页只识别 test1 直连地址；扫码登录与后续校园 API 的 WebVPN 通道分离。
    const client = new SmartClassClient({ cookieHeader: '', webvpn: null });
    const value = await client.createGuid();
    loginState = { client, guid: value.guid, createdAt: Date.now(), ttl: Number(value.ttlSeconds) || 90 };
    const payload = QR_PAYLOAD_TEMPLATE.replace('{guid}', value.guid);
    const dataUrl = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 2,
      width: 300,
      color: { dark: '#0B1220', light: '#FFFFFF' },
    });
    return { guid: value.guid, ttl: loginState.ttl, dataUrl };
  });

  handle('auth:pollQr', async ({ guid }) => {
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
      credentials.save(client.getCookieHeader(), user);
      loginState = null;
      return { status: 'Success', user };
    }
    if (result.status === 'Expired') loginState = null;
    return { status: result.status };
  });

  handle('auth:importSession', async () => {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '导入 CLI 登录会话',
      filters: [{ name: '会话 JSON', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    return importCliSession(picked.filePaths[0]);
  });

  handle('auth:logout', async () => {
    credentials.clear();
    loginState = null;
    return true;
  });

  handle('webvpn:status', async () => {
    await webvpn.validateSaved();
    return webVpnInfo();
  });

  handle('webvpn:login', async ({ username, password } = {}) => {
    const result = await webvpn.login(username, password);
    if (!result.needsSms) {
      settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
    }
    return { ...result, status: webVpnInfo() };
  });

  handle('webvpn:submitSms', async ({ code } = {}) => {
    const result = await webvpn.submitSms(code);
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: true });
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
    webvpn.clear();
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: false });
    return webVpnInfo();
  });

  handle('webvpn:setEnabled', async ({ enabled } = {}) => {
    const next = Boolean(enabled);
    if (next) {
      const check = await webvpn.validateSaved();
      if (check.state !== 'valid') throw new WebVpnAuthRequired(check.detail || 'WebVPN 尚未认证或凭据已失效。');
    }
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: next });
    return webVpnInfo();
  });

  handle('courses:list', async ({ sort = 'StartTime' } = {}) => {
    if (!credentials.load()) throw new SessionExpired();
    const client = createClient();
    await client.syncClock();
    try {
      const items = await client.getMyVideos({ sort, order: 1 });
      credentials.save(client.getCookieHeader(), credentials.load()?.user || null);
      mediaLibrary.setCatalog(items);
      return items;
    } catch (error) {
      if (error instanceof SessionExpired) credentials.clear();
      throw error;
    }
  });

  handle('course:inspect', async ({ newId }) => {
    if (!credentials.load()) throw new SessionExpired();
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
      if (error instanceof SessionExpired) credentials.clear();
      throw error;
    }
  });

  handle('favorites:list', async () => favoritesStore.get());

  handle('favorites:toggle', async (course) => {
    const list = favoritesStore.get();
    const id = String(course.NewID || '');
    if (!id) throw new Error('课程缺少 NewID。');
    const index = list.findIndex((item) => String(item.NewID) === id);
    let added;
    if (index >= 0) {
      list.splice(index, 1);
      added = false;
    } else {
      list.unshift({ ...sanitizeCourse(course), FavoritedAt: new Date().toISOString() });
      added = true;
    }
    favoritesStore.set(list);
    return { favorites: list, added };
  });

  handle('settings:get', async () => ({
    downloadDir: settingsStore.get().downloadDir,
    progressivePlayback: Boolean(settingsStore.get().progressivePlayback),
    autoplayNext: settingsStore.get().autoplayNext !== false,
    mediaCacheDir: mediaLibrary ? mediaLibrary.cacheDir : '',
  }));

  handle('settings:update', async (patch = {}) => {
    const next = { ...settingsStore.get() };
    if (patch.progressivePlayback !== undefined) next.progressivePlayback = Boolean(patch.progressivePlayback);
    if (patch.autoplayNext !== undefined) next.autoplayNext = Boolean(patch.autoplayNext);
    settingsStore.set(next);
    return {
      downloadDir: next.downloadDir,
      progressivePlayback: Boolean(next.progressivePlayback),
      autoplayNext: next.autoplayNext !== false,
      mediaCacheDir: mediaLibrary ? mediaLibrary.cacheDir : '',
    };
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
    if (!credentials.load()) throw new SessionExpired();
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
    const playback = localPlaybackPayload(newId);
    if (!playback) throw new Error('还没有可播放的本地文件，请先下载或缓存这条录播。');
    return playback;
  });

  handle('media:playbackUpdate', async (patch = {}) => mediaLibrary.updatePlayback(patch));

  handle('media:tagAdd', async ({ newId, tag } = {}) => {
    const tags = mediaLibrary.addTag(newId, tag);
    scheduleMediaUpdate();
    return { newId: String(newId), tags, allTags: mediaLibrary.getAllTags() };
  });

  handle('media:tagRemove', async ({ newId, tag } = {}) => {
    const tags = mediaLibrary.removeTag(newId, tag);
    scheduleMediaUpdate();
    return { newId: String(newId), tags, allTags: mediaLibrary.getAllTags() };
  });

  handle('courses:grouped', async () => {
    const tasks = manager.list();
    const cacheTasks = cacheManager.list();
    const media = mediaLibrary.listMedia(tasks, cacheTasks);
    const groups = groupCourses(mediaLibrary.getCatalog(), {
      media,
      favorites: favoritesStore.get(),
      tags: mediaLibrary.getTagsMap(),
    });
    return {
      groups,
      catalogCount: mediaLibrary.getCatalog().length,
      mediaCount: media.length,
      cache: { dir: mediaLibrary.cacheDir, ...mediaLibrary.cacheStats(cacheTasks) },
    };
  });

  handle('media:cacheEnqueue', async ({ course, mode = 'auto' } = {}) => {
    if (!credentials.load()) throw new SessionExpired();
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    if (!['auto', 'VGA', 'all'].includes(mode)) throw new Error('无效的缓存轨道。');
    const ensured = ensureCacheTask(course, mode);
    scheduleMediaUpdate();
    return { id: ensured.task ? ensured.task.id : null, completed: ensured.completed };
  });

  handle('media:cachePause', async (id) => cacheManager.pause(id));
  handle('media:cacheResume', async (id) => cacheManager.resume(id));

  handle('media:cacheRemove', async (id) => {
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
    if (!progressive) throw new Error('本地流媒体服务尚未就绪，请重启应用后再试。');
    if (!credentials.load()) throw new SessionExpired();
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    const normalizedMode = ['auto', 'VGA', 'all'].includes(mode) ? mode : 'auto';
    const shouldCache = Boolean(settingsStore.get().progressivePlayback);
    mediaLibrary.recordCourse(course);
    const local = localPlaybackPayload(course.NewID);
    if (local) return { local: true, playback: local };
    let ensured = null;
    if (shouldCache) {
      ensured = ensureCacheTask(course, normalizedMode);
      if (ensured.completed) {
        const cachedLocal = localPlaybackPayload(course.NewID);
        if (cachedLocal) return { local: true, playback: cachedLocal };
      }
    }
    try {
      const stream = await progressive.start({ newId: String(course.NewID), mode: normalizedMode });
      scheduleMediaUpdate();
      return {
        local: false,
        stream,
        cacheTaskId: ensured && ensured.task ? ensured.task.id : null,
        caching: shouldCache,
        course: mediaLibrary.getCourse(course.NewID),
      };
    } catch (error) {
      if (error instanceof SessionExpired) credentials.clear();
      throw error;
    }
  });

  handle('media:progressiveRefresh', async ({ streamId } = {}) => progressive.refresh(streamId));

  handle('summary:get', async ({ newId } = {}) => summaryService.getCached(newId));
  handle('summary:settings', async () => summaryService.getSettings());
  handle('summary:saveSettings', async (patch = {}) => summaryService.saveSettings(patch));
  handle('summary:models', async () => summaryService.listModels());
  handle('summary:clear', async ({ newId } = {}) => summaryService.clearCache(newId || null));

  handle('summary:generate', async ({ newId, force = false } = {}) => {
    const id = String(newId || '');
    if (!id) throw new Error('缺少录播 NewID。');
    if (summaryJobs.has(id)) throw new Error('这条录播正在生成摘要，请稍候。');
    const source = mediaLibrary.getPlayableSource(id, manager.list(), cacheManager.list());
    if (!source) throw new Error('请先下载或缓存这条录播，再生成 AI 摘要。');
    if (summaryJobs.size >= 2) throw new Error('同时最多生成两条摘要，请等待当前任务完成。');
    summaryJobs.add(id);
    const job = summaryService.generate({
      newId: id,
      filePath: source.filePath,
      title: source.title,
      courseName: source.courseName,
      teacher: source.teacher,
      duration: source.duration,
      force: Boolean(force),
      onProgress: (event) => send('summary:update', event),
    });
    Promise.resolve(job)
      .then((result) => {
        send('summary:update', { newId: id, status: 'done', phase: 'complete', progress: 1, message: '摘要生成完成。', result });
      })
      .catch((error) => {
        const cancelled = /取消/.test(String(error.message || ''));
        send('summary:update', {
          newId: id,
          status: cancelled ? 'cancelled' : 'error',
          phase: 'error',
          error: error.message || String(error),
          message: error.message || String(error),
        });
      })
      .finally(() => summaryJobs.delete(id));
    return { started: true };
  });

  handle('summary:cancel', async ({ newId } = {}) => summaryService.cancel(newId));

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
  favoritesStore = new JsonStore(path.join(dataPath, 'favorites.json'), () => []);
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
  });
  mediaLibrary = new MediaLibrary({
    dataDir: dataPath,
    cacheDir: path.join(app.getPath('userData'), 'media-cache'),
    getFavorites: () => favoritesStore.get(),
  });
  manager = new DownloadManager({
    storePath: path.join(dataPath, 'downloads.json'),
    getCookieHeader: storedCookie,
    getWebVpn: () => (webVpnEnabled() ? webvpn : null),
  });
  cacheManager = new DownloadManager({
    storePath: path.join(dataPath, 'cache-tasks.json'),
    getCookieHeader: storedCookie,
    getWebVpn: () => (webVpnEnabled() ? webvpn : null),
  });
  manager.on('update', (tasks) => {
    send('downloads:update', tasks);
    scheduleMediaUpdate();
  });
  manager.on('auth-required', (message) => send('auth:required', message));
  manager.on('webvpn-required', (message) => send('webvpn:required', message));
  cacheManager.on('update', (tasks) => {
    send('media:cacheUpdate', tasks);
    scheduleMediaUpdate();
  });
  cacheManager.on('auth-required', (message) => send('auth:required', message));
  cacheManager.on('webvpn-required', (message) => send('webvpn:required', message));

  try {
    mediaServer = new LocalMediaServer({
      getSource: (newId) => mediaLibrary.getPlayableSource(newId, manager.list(), cacheManager.list()),
    });
    await mediaServer.start();
    progressive = new ProgressivePlaybackService({
      server: mediaServer,
      createClient: () => createClient(),
    });
  } catch (error) {
    mediaServer = null;
    progressive = null;
    startupError = `本地媒体服务启动失败：${error.message}`;
    console.error(`[BUCT] ${startupError}`);
  }
  summaryService = new SummaryService({
    dataDir: dataPath,
    ffmpegPath: resolveBinary('ffmpeg'),
    ffprobePath: resolveBinary('ffprobe'),
    getApiKey: () => readEncryptedSetting(path.join(dataPath, 'summary-key.bin')),
    setApiKey: (value) => writeEncryptedSetting(path.join(dataPath, 'summary-key.bin'), value),
  });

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

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (!app.isReady()) return;
    if (!mainWindow || mainWindow.isDestroyed()) {
      createWindow();
      return;
    }
    if (mainWindow.isMinimized()) mainWindow.restore();
    mainWindow.focus();
  });

  app.on('before-quit', () => {
    const active = manager && manager.activeTask();
    if (active) manager.pause(active.id);
    const activeCache = cacheManager && cacheManager.activeTask();
    if (activeCache) cacheManager.pause(activeCache.id);
    if (progressive) progressive.stop();
    if (mediaServer) mediaServer.stop().catch(() => {});
  });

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
    configureApplicationMenu();
    if (process.platform === 'darwin' && !app.isPackaged) {
      app.dock.setIcon(path.join(__dirname, 'assets', 'icon.png'));
    }
    await setup();
    registerIpc();
    createWindow();
    app.on('activate', () => {
      if (BrowserWindow.getAllWindows().length === 0) createWindow();
    });
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit();
  });
}
