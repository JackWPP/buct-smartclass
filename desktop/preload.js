'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response || response.ok !== true) {
    const info = response && response.error ? response.error : { code: 'APP_ERROR', message: '操作失败' };
    const error = new Error(`${info.code}::${info.message}`);
    error.code = info.code;
    throw error;
  }
  return response.data;
}

contextBridge.exposeInMainWorld('smartclass', {
  bootstrap: () => call('app:bootstrap'),
  whoami: () => call('auth:whoami'),
  startQr: () => call('auth:startQr'),
  pollQr: (guid) => call('auth:pollQr', { guid }),
  importSession: () => call('auth:importSession'),
  logout: () => call('auth:logout'),
  webvpnStatus: () => call('webvpn:status'),
  webvpnLogin: (username, password) => call('webvpn:login', { username, password }),
  webvpnSubmitSms: (code) => call('webvpn:submitSms', { code }),
  webvpnResendSms: () => call('webvpn:resendSms'),
  webvpnCancelSms: () => call('webvpn:cancelSms'),
  webvpnImportTicket: (cookieText) => call('webvpn:importTicket', { cookieText }),
  webvpnLogout: () => call('webvpn:logout'),
  setWebVpnEnabled: (enabled) => call('webvpn:setEnabled', { enabled }),
  listCourses: (options) => call('courses:list', options),
  inspectCourse: (newId) => call('course:inspect', { newId }),
  listFavorites: () => call('favorites:list'),
  toggleFavorite: (course) => call('favorites:toggle', course),
  getSettings: () => call('settings:get'),
  updateSettings: (patch) => call('settings:update', patch),
  chooseDownloadDir: () => call('settings:chooseDownloadDir'),
  openDownloadDir: () => call('settings:openDownloadDir'),
  listDownloads: () => call('downloads:list'),
  enqueueDownload: (course, mode) => call('downloads:enqueue', { course, mode }),
  pauseDownload: (id) => call('downloads:pause', id),
  resumeDownload: (id) => call('downloads:resume', id),
  removeDownload: (id) => call('downloads:remove', id),
  getDownloadPlaybackSource: (id) => call('downloads:playbackSource', id),
  showDownloadInFolder: (id) => call('downloads:showInFolder', id),
  listMedia: () => call('media:list'),
  getPlaybackSource: (newId) => call('media:playbackSource', { newId }),
  updatePlayback: (patch) => call('media:playbackUpdate', patch),
  addTag: (newId, tag) => call('media:tagAdd', { newId, tag }),
  removeTag: (newId, tag) => call('media:tagRemove', { newId, tag }),
  getGroupedCourses: () => call('courses:grouped'),
  enqueueCache: (course, mode) => call('media:cacheEnqueue', { course, mode }),
  pauseCache: (id) => call('media:cachePause', id),
  resumeCache: (id) => call('media:cacheResume', id),
  removeCache: (id) => call('media:cacheRemove', id),
  startProgressive: (course, mode) => call('media:progressiveStart', { course, mode }),
  refreshProgressive: (streamId) => call('media:progressiveRefresh', { streamId }),
  getSummary: (newId) => call('summary:get', { newId }),
  getSummarySettings: () => call('summary:settings'),
  saveSummarySettings: (patch) => call('summary:saveSettings', patch),
  listSummaryModels: () => call('summary:models'),
  generateSummary: (newId, force = false) => call('summary:generate', { newId, force }),
  cancelSummary: (newId) => call('summary:cancel', { newId }),
  clearSummary: (newId = null) => call('summary:clear', { newId }),
  onDownloadsUpdate: (callback) => {
    const listener = (_event, tasks) => callback(tasks);
    ipcRenderer.on('downloads:update', listener);
    return () => ipcRenderer.removeListener('downloads:update', listener);
  },
  onCacheUpdate: (callback) => {
    const listener = (_event, tasks) => callback(tasks);
    ipcRenderer.on('media:cacheUpdate', listener);
    return () => ipcRenderer.removeListener('media:cacheUpdate', listener);
  },
  onMediaUpdate: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('media:updated', listener);
    return () => ipcRenderer.removeListener('media:updated', listener);
  },
  onSummaryUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('summary:update', listener);
    return () => ipcRenderer.removeListener('summary:update', listener);
  },
  onAuthRequired: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('auth:required', listener);
    return () => ipcRenderer.removeListener('auth:required', listener);
  },
  onWebVpnRequired: (callback) => {
    const listener = (_event, message) => callback(message);
    ipcRenderer.on('webvpn:required', listener);
    return () => ipcRenderer.removeListener('webvpn:required', listener);
  },
});
