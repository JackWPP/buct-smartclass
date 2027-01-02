'use strict';

const { contextBridge, ipcRenderer } = require('electron');

let lastSecureStorageUpdate = null;
ipcRenderer.on('runtime:secureStorage', (_event, payload) => { lastSecureStorageUpdate = payload; });

async function call(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response || response.ok !== true) {
    const info = response && response.error ? response.error : { code: 'APP_ERROR', message: '操作失败' };
    const error = new Error(`${info.code}::${info.message}`);
    error.code = info.code;
    if (info.transportCode) error.transportCode = info.transportCode;
    throw error;
  }
  return response.data;
}

contextBridge.exposeInMainWorld('smartclass', {
  platform: process.platform,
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
  campusRelayStatus: () => call('campusRelay:status'),
  startCampusRelay: (peerIp) => call('campusRelay:start', { peerIp }),
  connectCampusRelay: (code) => call('campusRelay:connect', { code }),
  probeCampusRelay: () => call('campusRelay:probe'),
  copyCampusRelayCode: () => call('campusRelay:copyCode'),
  stopCampusRelay: () => call('campusRelay:stop'),
  resumeCampusRelay: () => call('campusRelay:resume'),
  forgetCampusRelay: () => call('campusRelay:forget'),
  listCampusAiJobs: () => call('campusAi:list'),
  cancelCampusAiJob: (id) => call('campusAi:cancel', id),
  retryCampusAiImport: (id) => call('campusAi:retryImport', id),
  syncCampusAiChanges: () => call('campusAi:syncChanges'),
  getAiRuntimeStatus: () => call('ai:runtimeStatus'),
  onCampusAiUpdate: (callback) => {
    const listener = (_event, update) => callback(update || {});
    ipcRenderer.on('campusAi:update', listener);
    return () => ipcRenderer.removeListener('campusAi:update', listener);
  },
  decideCampusAccount: (allow) => call('campusRelay:accountDecision', { allow }),
  onCampusRelayState: (callback) => {
    const listener = (_event, state) => callback(state || {});
    ipcRenderer.on('campusRelay:state', listener);
    return () => ipcRenderer.removeListener('campusRelay:state', listener);
  },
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
  openDownloadFile: (id) => call('downloads:openFile', id),
  getDownloadPlayback: (id) => call('downloads:playbackSource', { id }),
  showDownloadInFolder: (id) => call('downloads:showInFolder', id),
  listMedia: () => call('media:list'),
  getPlaybackSource: (newId) => call('media:playbackSource', { newId }),
  updatePlayback: (patch) => call('media:playbackUpdate', patch),
  addTag: (newId, tag) => call('media:tagAdd', { newId, tag }),
  removeTag: (newId, tag) => call('media:tagRemove', { newId, tag }),
  listNotes: (newId) => call('notes:list', { newId }),
  createNote: (payload) => call('notes:create', payload),
  updateNote: (id, patch) => call('notes:update', { id, patch }),
  deleteNote: (id) => call('notes:delete', { id }),
  listScreenshots: (newId) => call('screenshots:list', { newId }),
  getPlaybackPreview: (payload) => call('media:preview', payload),
  captureScreenshot: (payload) => call('screenshots:capture', payload),
  readScreenshot: (id) => call('screenshots:read', { id }),
  deleteScreenshot: (id) => call('screenshots:delete', { id }),
  revealScreenshot: (id) => call('screenshots:reveal', { id }),
  listSemesters: () => call('semesters:list'),
  getTimetable: (options) => call('timetable:get', options),
  listKnowledge: (options) => call('knowledge:list', options),
  getKnowledge: (id) => call('knowledge:get', id),
  searchKnowledge: (query, options) => call('knowledge:search', query, options),
  deleteKnowledge: (id) => call('knowledge:delete', id),
  openVault: () => call('knowledge:openVault'),
  synthesizeKnowledge: (options) => call('knowledge:synthesize', options),
  cancelKnowledgeSynthesis: (job) => call('knowledge:cancel', { job }),
  onKnowledgeUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('knowledge:update', listener);
    return () => ipcRenderer.removeListener('knowledge:update', listener);
  },
  searchGlobal: (query) => call('search:global', query),
  getMcpConfig: () => call('mcp:config'),
  getCourseLibrary: () => call('course-library:library'),
  toggleGroupFavorite: (key) => call('course-library:favorite', key),
  getGroupedCourses: () => call('courses:grouped'),
  switchUi: (uiMode, theme = null) => call('app:switchUi', { uiMode, theme }),
  getStorageSummary: () => call('storage:summary'),
  cleanupStorage: (maxBytes = 0) => call('storage:cleanup', { maxBytes }),
  getSessionTimeline: (lectureIds, mode = 'auto') => call('session:timeline', { lectureIds, mode }),
  listPipelineJobs: () => call('pipeline:list'),
  getPipelineJob: (id) => call('pipeline:get', id),
  enqueuePipelineJob: (payload) => call('pipeline:enqueue', payload),
  pausePipelineJob: (id) => call('pipeline:pause', id),
  resumePipelineJob: (id) => call('pipeline:resume', id),
  cancelPipelineJob: (id) => call('pipeline:cancel', id),
  retryPipelineJob: (id) => call('pipeline:retryFailed', id),
  removePipelineJob: (id) => call('pipeline:remove', id),
  enqueueCache: (course, mode) => call('media:cacheEnqueue', { course, mode }),
  pauseCache: (id) => call('media:cachePause', id),
  resumeCache: (id) => call('media:cacheResume', id),
  removeCache: (id) => call('media:cacheRemove', id),
  startProgressive: (course, mode) => call('media:progressiveStart', { course, mode }),
  refreshProgressive: (streamId) => call('media:progressiveRefresh', { streamId }),
  getSenseVoiceModelStatus: () => call('models:sensevoiceStatus'),
  downloadSenseVoiceModel: () => call('models:sensevoiceDownload'),
  cancelSenseVoiceModelDownload: () => call('models:sensevoiceCancel'),
  getTinyAsrModelStatus: () => call('models:tinyasrStatus'),
  downloadTinyAsrModel: () => call('models:tinyasrDownload'),
  cancelTinyAsrModelDownload: () => call('models:tinyasrCancel'),
  getSummary: (newId) => call('summary:get', { newId }),
  readEvidenceImage: (newId, evidenceId) => call('summary:evidence', { newId, evidenceId }),
  getSummarySettings: () => call('summary:settings'),
  saveSummarySettings: (patch) => call('summary:saveSettings', patch),
  listSummaryModels: (role = 'text') => call('summary:models', { role }),
  testSummaryProvider: (role = 'text') => call('summary:testProvider', { role }),
  exportStudy: (newId, format) => call('study:export', { newId, format }),
  exportStudyImage: (newId, format, dataUrl) => call('study:exportImage', { newId, format, dataUrl }),
  askStudyQuestion: (newId, question) => call('study:ask', { newId, question }),
  getReviewStatus: (newId, index) => call('review:get', { newId, index }),
  setReviewStatus: (newId, index, status) => call('review:set', { newId, index, status }),
  generateSummary: (newId, force = false, assetKey = null, options = {}) => call('summary:generate', {
    newId,
    force,
    assetKey,
    trackId: options.trackId || null,
    viewSessionId: options.viewSessionId || null,
    streamNoCache: Boolean(options.streamNoCache),
  }),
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
  onSenseVoiceModelUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('models:sensevoiceUpdate', listener);
    return () => ipcRenderer.removeListener('models:sensevoiceUpdate', listener);
  },
  onTinyAsrModelUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('models:tinyasrUpdate', listener);
    return () => ipcRenderer.removeListener('models:tinyasrUpdate', listener);
  },
  onSessionValidated: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('session:validated', listener);
    return () => ipcRenderer.removeListener('session:validated', listener);
  },
  onRuntimeCapabilities: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('runtime:capabilities', listener);
    return () => ipcRenderer.removeListener('runtime:capabilities', listener);
  },
  onSecureStorageUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload);
    ipcRenderer.on('runtime:secureStorage', listener);
    if (lastSecureStorageUpdate) callback(lastSecureStorageUpdate);
    return () => ipcRenderer.removeListener('runtime:secureStorage', listener);
  },
  onRouteChanged: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('route:changed', listener);
    return () => ipcRenderer.removeListener('route:changed', listener);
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
  onPipelineUpdate: (callback) => {
    const listener = (_event, payload) => callback(payload || {});
    ipcRenderer.on('pipeline:update', listener);
    return () => ipcRenderer.removeListener('pipeline:update', listener);
  },
  onOpenSettings: (callback) => {
    const listener = () => callback();
    ipcRenderer.on('app:openSettings', listener);
    return () => ipcRenderer.removeListener('app:openSettings', listener);
  },
});
