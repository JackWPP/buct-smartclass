'use strict';

const path = require('node:path');
const fs = require('node:fs');
const {
  app,
  BrowserWindow,
  Menu,
  dialog,
  ipcMain,
  safeStorage,
  shell,
  nativeTheme,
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
let loginState = null;
let startupError = null;

function send(channel, payload) {
  if (mainWindow && !mainWindow.isDestroyed()) mainWindow.webContents.send(channel, payload);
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

function ensureDownloadDir() {
  const dir = settingsStore.get().downloadDir;
  fs.mkdirSync(dir, { recursive: true });
  return dir;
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

function createWindow() {
  nativeTheme.themeSource = 'light';
  mainWindow = new BrowserWindow({
    width: 1440,
    height: 920,
    minWidth: 1120,
    minHeight: 720,
    show: false,
    backgroundColor: '#F5F7FB',
    title: APP_NAME,
    icon: path.join(__dirname, 'assets', 'icon.ico'),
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
  if (process.env.BUCT_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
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
    const ffmpegBin = resolveBinary('ffmpeg');
    const ffmpegAvailable = path.isAbsolute(ffmpegBin) ? fs.existsSync(ffmpegBin) : true;
    return {
      appName: APP_NAME,
      version: APP_VERSION,
      user,
      favorites: favoritesStore.get(),
      downloads: manager.list(),
      settings: { downloadDir: ensureDownloadDir(), webvpnEnabled: webVpnEnabled() },
      webvpn: webVpnInfo(),
      ffmpegAvailable,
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
    const client = createClient();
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
      let user = null;
      try {
        user = await loginState.client.whoami();
      } catch {
        // 如果资料接口偶发失败，仍可用扫码响应中的基础身份。
      }
      if (!loginState.client.hasAuthCookie()) throw new Error('登录响应缺少会话 Cookie，请刷新二维码重试。');
      if (!user) user = { Name: result.name || '智慧课堂用户', UserType: result.userType || 0 };
      credentials.save(loginState.client.getCookieHeader(), user);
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

  handle('settings:get', async () => ({ downloadDir: ensureDownloadDir() }));

  handle('settings:chooseDownloadDir', async () => {
    const picked = await dialog.showOpenDialog(mainWindow, {
      title: '选择录播保存目录',
      defaultPath: ensureDownloadDir(),
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths.length) return null;
    const dir = picked.filePaths[0];
    fs.mkdirSync(dir, { recursive: true });
    const settings = { ...settingsStore.get(), downloadDir: dir };
    settingsStore.set(settings);
    return { downloadDir: dir };
  });

  handle('downloads:list', async () => manager.list());

  handle('downloads:enqueue', async ({ course, mode = 'auto' }) => {
    if (!credentials.load()) throw new SessionExpired();
    if (!course || !course.NewID) throw new Error('缺少课程信息。');
    if (!['auto', 'VGA', 'all'].includes(mode)) throw new Error('无效的下载模式。');
    const id = manager.enqueue({
      newId: String(course.NewID),
      title: String(course.Title || '录播'),
      teacher: String(course.Teachers || ''),
      mode,
      outDir: ensureDownloadDir(),
    });
    return { id };
  });

  handle('downloads:pause', async (id) => manager.pause(id));
  handle('downloads:resume', async (id) => manager.resume(id));
  handle('downloads:remove', async (id) => manager.remove(id));

  handle('downloads:openFile', async (id) => {
    const task = manager.list().find((item) => item.id === id);
    if (!task) throw new Error('找不到下载任务。');
    const target = task.primary || (task.files && task.files[0]);
    if (!target || !fs.existsSync(target)) throw new Error('文件尚未生成或已被移动。');
    const error = await shell.openPath(target);
    if (error) throw new Error(error);
    return true;
  });

  handle('downloads:showInFolder', async (id) => {
    const task = manager.list().find((item) => item.id === id);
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
  }));
  if (!settingsStore.get().downloadDir) {
    settingsStore.set({
      ...settingsStore.get(),
      downloadDir: path.join(app.getPath('downloads'), 'BUCT智慧课堂录播'),
      webvpnEnabled: Boolean(settingsStore.get().webvpnEnabled),
    });
  } else if (typeof settingsStore.get().webvpnEnabled !== 'boolean') {
    settingsStore.set({ ...settingsStore.get(), webvpnEnabled: false });
  }
  fs.mkdirSync(settingsStore.get().downloadDir, { recursive: true });
  webvpn = new WebVpnManager({
    store: new SecureJsonStore(path.join(dataPath, 'webvpn.bin'), safeStorage),
    timeout: 30000,
  });
  manager = new DownloadManager({
    storePath: path.join(dataPath, 'downloads.json'),
    getCookieHeader: storedCookie,
    getWebVpn: () => (webVpnEnabled() ? webvpn : null),
  });
  manager.on('update', (tasks) => send('downloads:update', tasks));
  manager.on('auth-required', (message) => send('auth:required', message));
  manager.on('webvpn-required', (message) => send('webvpn:required', message));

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
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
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
    Menu.setApplicationMenu(null);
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
