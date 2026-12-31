'use strict';

const api = window.smartclass;
const PlayerView = window.PlayerViewModel;
const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => [...root.querySelectorAll(selector)];

const ICONS = {
  star: '<svg viewBox="0 0 24 24" fill="none"><path d="m12 4.8 2.2 4.45 4.9.72-3.55 3.46.84 4.88L12 16l-4.39 2.31.84-4.88L4.9 9.97l4.9-.72L12 4.8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  play: '<svg viewBox="0 0 24 24" fill="none"><path d="M8 6.8v10.4l9-5.2-9-5.2Z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" fill="none"><path d="M8.5 7v10M15.5 7v10" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"/></svg>',
  download: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4v10m0 0 4-4m-4 4-4-4M5 19h14" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  check: '<svg viewBox="0 0 24 24" fill="none"><path d="m5.5 12.5 4.2 4.2L18.8 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  clock: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="7.5" stroke="currentColor" stroke-width="1.8"/><path d="M12 8v4.4l3 1.8" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  alert: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 4 21 19H3L12 4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="M12 9.5v4.2M12 16.6v.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  layers: '<svg viewBox="0 0 24 24" fill="none"><path d="m12 4 8 4.2-8 4.2-8-4.2L12 4Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/><path d="m5 11.6 7 3.7 7-3.7M5 15.1l7 3.7 7-3.7" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  folder: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 8a2 2 0 0 1 2-2h4l2 2h6a2 2 0 0 1 2 2v6a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8Z" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>',
  trash: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 7.5h14M9 7.5V5.8h6v1.7M7.5 7.5l.8 10.2h7.4l.8-10.2M10.2 10.5v4.5M13.8 10.5v4.5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  refresh: '<svg viewBox="0 0 24 24" fill="none"><path d="M19 8a8 8 0 1 0 1 6M19 8V4m0 4h-4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  close: '<svg viewBox="0 0 24 24" fill="none"><path d="m7 7 10 10M17 7 7 17" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  image: '<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="14" rx="3" stroke="currentColor" stroke-width="1.7"/><circle cx="9" cy="10" r="1.4" fill="currentColor"/><path d="m6.5 17 4.1-4 3 2.7 1.8-1.8 2.8 3.1" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  pin: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 20s5.8-5.4 5.8-10.2A5.8 5.8 0 0 0 6.2 9.8C6.2 14.6 12 20 12 20Z" stroke="currentColor" stroke-width="1.7"/><circle cx="12" cy="9.8" r="1.8" stroke="currentColor" stroke-width="1.7"/></svg>',
  camera: '<svg viewBox="0 0 24 24" fill="none"><rect x="3.8" y="6.6" width="11.2" height="10.8" rx="2.5" stroke="currentColor" stroke-width="1.7"/><path d="m15 10.2 4.2-2.1v7.8L15 13.8" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/></svg>',
  monitor: '<svg viewBox="0 0 24 24" fill="none"><rect x="4" y="5" width="16" height="11" rx="2.3" stroke="currentColor" stroke-width="1.7"/><path d="M9 19h6M12 16v3" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  shield: '<svg viewBox="0 0 24 24" fill="none"><path d="M12 3.8 18.5 6v5.5c0 4.1-2.5 7-6.5 8.7-4-1.7-6.5-4.6-6.5-8.7V6L12 3.8Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m9 12 2.1 2.1L15.2 10" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  info: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.8"/><path d="M12 10.5v5M12 8v.1" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  search: '<svg viewBox="0 0 24 24" fill="none"><circle cx="11" cy="11" r="6.2" stroke="currentColor" stroke-width="1.8"/><path d="m16 16 4 4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>',
  merge: '<svg viewBox="0 0 24 24" fill="none"><path d="M7 5v4.5c0 2 1.6 3.5 3.6 3.5H17M7 19v-4.5C7 12.5 8.6 11 10.6 11M14 10l3 3-3 3" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  queue: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 7h14M5 12h9M5 17h6" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"/></svg>',
  volume: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 10v4h3l4 3V7l-4 3H5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="M15 9.5a4 4 0 0 1 0 5M17.5 7a7.5 7.5 0 0 1 0 10" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  muted: '<svg viewBox="0 0 24 24" fill="none"><path d="M5 10v4h3l4 3V7l-4 3H5Z" stroke="currentColor" stroke-width="1.7" stroke-linejoin="round"/><path d="m16 10 5 5m0-5-5 5" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/></svg>',
  fullscreen: '<svg viewBox="0 0 24 24" fill="none"><path d="M8.5 4H4v4.5M15.5 4H20v4.5M20 15.5V20h-4.5M8.5 20H4v-4.5" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
  exitFullscreen: '<svg viewBox="0 0 24 24" fill="none"><path d="M4 8.5h4.5V4M20 8.5h-4.5V4M15.5 20v-4.5H20M8.5 20v-4.5H4" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/></svg>',
};

const MODE_META = {
  auto: { title: '主画面', hint: '推荐', desc: '前向摄像机，看到老师与完整课堂', icon: 'camera' },
  VGA: { title: '课件录屏优先', hint: '', desc: '看 PPT / 文档选这个；缺少录屏的分段自动回退主画面', icon: 'monitor' },
  all: { title: '全部机位', hint: '', desc: '保留所有机位与录屏原始文件，体积最大', icon: 'layers' },
};

const PAGE_CHROME = {
  courses: {
    eyebrow: 'LIBRARY',
    title: '课程录播',
    heroKicker: 'YOUR CLASSROOM ARCHIVE',
    heroTitle: '把每一节课，留在自己的电脑里。',
    heroSubtitle: '搜索你的课程录播，选择画面与清晰度来源，一键加入下载队列。',
    placeholder: '搜索课程名、教师或教室，例如：概率论',
    listTitle: '全部课程',
  },
  favorites: {
    eyebrow: 'FAVORITES',
    title: '我的收藏',
    heroKicker: 'YOUR FAVORITES',
    heroTitle: '想复习的内容，随时都在手边。',
    heroSubtitle: '收藏值得反复观看的录播，需要时一键下载成原始画质文件。',
    placeholder: '搜索收藏的课程…',
    listTitle: '收藏的课程',
  },
  aggregation: {
    eyebrow: 'COLLECTIONS',
    title: '课程聚合',
    heroKicker: 'COURSE COLLECTIONS',
    heroTitle: '按课程聚合，一眼看清整个学期。',
    heroSubtitle: '自动按课程名与教师归并录播，集中展示学习进度、本地缓存、收藏与标签。',
    placeholder: '搜索课程、教师或标签…',
    listTitle: '课程聚合',
  },
  player: {
    eyebrow: 'PLAYER & REVIEW',
    title: '学习中心',
    heroKicker: 'PLAYER & REVIEW',
    heroTitle: '播放、转写、笔记与复习，都在一个学习中心里。',
    heroSubtitle: '直接播放、续播、AB 循环、可搜索逐字稿、证据化总结、自测和思维导图。',
    placeholder: '搜索在线课程、本地视频或标签…',
    listTitle: '课程与媒体',
  },
};

const APP_PAGES = ['courses', 'favorites', 'downloads', 'aggregation', 'player'];

const state = {
  user: null,
  bootstrapped: false,
  pendingSessionExpired: false,
  runtimeWarningShown: false,
  favorites: [],
  tasks: [],
  settings: { downloadDir: '' },
  ffmpegAvailable: true,
  courses: [],
  coursesLoaded: false,
  coursesLoading: false,
  coursesError: null,
  sort: 'StartTime',
  page: 'player',
  search: '',
  visibleCount: 24,
  selectedCourseId: null,
  detail: { open: false, course: null, info: null, modes: {}, segmentCount: 0, loading: false, error: null, mode: 'auto' },
  detailToken: 0,
  login: { token: 0, status: 'idle', dataUrl: null, guid: null, ttl: 90, expiresAt: 0, error: null, reason: '' },
  webvpn: { enabled: false, hasTicket: false, ssoSaved: false, state: 'missing', detail: '', lastValidatedAt: null, checking: false },
  webvpnModal: { open: false, tab: 'login', showForm: true, busy: false, error: '', needsSms: false, maskedPhone: '', smsMessage: '', afterAuth: null },
  downloadsSignature: '',
  downloadDirLabel: '',
  media: {
    items: [],
    cacheTasks: [],
    tags: {},
    allTags: [],
    cache: { dir: '', bytes: 0, files: 0 },
    loaded: false,
    loading: false,
    error: null,
  },
  aggregation: {
    groups: [],
    catalogCount: 0,
    mediaCount: 0,
    loaded: false,
    loading: false,
    error: null,
    detailKey: null,
    query: '',
    sort: 'recent',
    visibleCount: 12,
    modes: {},
  },
  player: {
    activeId: null,
    item: null,
    source: null,
    tracks: [],
    primaryTrackId: 'VGA',
    secondaryTrackId: 'auto',
    viewMode: 'focus',
    viewSessionId: null,
    parts: [],
    partIndex: 0,
    secondaryParts: [],
    secondaryPartIndex: 0,
    secondaryPendingSeek: null,
    secondaryShouldAutoplay: false,
    totalDuration: 0,
    streamId: null,
    cacheTaskId: null,
    caching: false,
    local: true,
    stream: false,
    assetKey: null,
    notes: [],
    screenshots: [],
    notesLoading: false,
    notesFor: null,
    playlist: [],
    showLibrary: true,
    loading: false,
    error: null,
    pendingSeek: null,
    shouldAutoplay: false,
    scope: 'all',
    query: '',
    tag: null,
    refreshAttempts: 0,
    lastSavedAt: 0,
    studyTab: 'notes',
    abStart: null,
    abEnd: null,
    transcriptQuery: '',
    transcriptFollow: true,
    reviewStatus: {},
    qa: { loading: false, answer: null, error: '' },
    summary: { newId: null, loading: false, progress: 0, status: '', message: '', error: '', result: null },
  },
  summarySettings: { open: false, saving: false, models: [] },
};

function escapeHtml(value) {
  return String(value ?? '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function cleanError(error) {
  let text = error && error.message ? error.message : String(error || '操作失败');
  text = text.replace(/^Error invoking remote method '[^']+':\s*/i, '');
  text = text.replace(/^(?:Error:\s*)?[A-Z_]+::\s*/i, '');
  return text || '操作失败';
}

function isAuthError(error) {
  const raw = String(error && error.message ? error.message : error || '');
  const code = error && error.code ? String(error.code) : '';
  if (code.startsWith('WEBVPN_') || raw.includes('WEBVPN_')) return false;
  return raw.includes('AUTH_REQUIRED::') || /登录.*(失效|过期)|会话已失效/.test(raw);
}

function isWebVpnAuthError(error) {
  const raw = String(error && error.message ? error.message : error || '');
  return Boolean(error && error.code === 'WEBVPN_AUTH_REQUIRED')
    || raw.includes('WEBVPN_AUTH_REQUIRED::')
    || raw.includes('WEBVPN_AUTH_REQUIRED:');
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function humanSize(bytes) {
  const n = Number(bytes);
  if (!Number.isFinite(n) || n < 0) return '—';
  if (n < 1024) return `${Math.round(n)} B`;
  const units = ['KB', 'MB', 'GB', 'TB'];
  let value = n;
  let unit = 'B';
  for (const candidate of units) {
    if (value < 1024) break;
    value /= 1024;
    unit = candidate;
  }
  return `${value.toFixed(value >= 100 ? 1 : 2)} ${unit}`;
}

function humanDuration(seconds) {
  const n = Number(seconds);
  if (!Number.isFinite(n) || n < 0) return '0:00';
  const total = Math.round(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}` : `${m}:${String(s).padStart(2, '0')}`;
}

function shortTitle(title) {
  const original = String(title || '未命名录播');
  return original.replace(/\s+\d{4}-\d{2}-\d{2}\s+\d{2}:\d{2}:\d{2}-\d{2}:\d{2}:\d{2}\s*$/, '').trim() || original;
}

function parseDateParts(value) {
  const match = /^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})/.exec(String(value || ''));
  if (!match) return null;
  return { year: Number(match[1]), month: Number(match[2]), day: Number(match[3]), hour: Number(match[4]), minute: Number(match[5]) };
}

function formatDateTime(value) {
  const parts = parseDateParts(value);
  if (!parts) return String(value || '时间待定');
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(parts.hour)}:${pad(parts.minute)}`;
  if (now.getFullYear() === parts.year && now.getMonth() + 1 === parts.month && now.getDate() === parts.day) return `今天 ${time}`;
  if (now.getFullYear() === parts.year) return `${parts.month}月${parts.day}日 ${time}`;
  return `${parts.year}年${parts.month}月${parts.day}日 ${time}`;
}

function formatDateShort(value) {
  const parts = parseDateParts(value);
  if (!parts) return '时间待定';
  return `${parts.month}月${parts.day}日 ${String(parts.hour).padStart(2, '0')}:${String(parts.minute).padStart(2, '0')}`;
}

function formatLocalDateTime(value) {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return formatDateTime(value);
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (now.getFullYear() === date.getFullYear() && now.getMonth() === date.getMonth() && now.getDate() === date.getDate()) return `今天 ${time}`;
  if (now.getFullYear() === date.getFullYear()) return `${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日 ${time}`;
}

function teacherText(course) {
  return String(course.Teachers || (course.TeacherList || []).map((item) => item.Name).join('、') || course.CourseName || '教师暂缺');
}

function roomText(course) {
  const text = [course.TeachingBuildingName, course.ClassRoomName].filter(Boolean).join(' ');
  return text || '教室未记录';
}

function userName(user) {
  return user ? (user.Name || user.name || '智慧课堂用户') : '';
}

function roleText(user) {
  const type = Number(user.UserType ?? user.userType);
  if (type === 2) return '学生账号';
  if (type === 1) return '教师账号';
  return '已登录';
}

function showToast(message, type = 'info') {
  const box = $('#toasts');
  const iconName = type === 'error' ? 'alert' : type === 'success' ? 'check' : type === 'warn' ? 'alert' : 'info';
  const node = document.createElement('div');
  node.className = `toast ${type}`;
  node.innerHTML = `${ICONS[iconName]}<span>${escapeHtml(message)}</span>`;
  box.appendChild(node);
  setTimeout(() => {
    node.classList.add('leaving');
    setTimeout(() => node.remove(), 230);
  }, type === 'error' ? 5000 : 3400);
}

function isFavorite(id) {
  return state.favorites.some((item) => String(item.NewID) === String(id));
}

function findCourse(id) {
  return state.courses.find((item) => String(item.NewID) === String(id))
    || state.favorites.find((item) => String(item.NewID) === String(id))
    || null;
}

function downloadDir() {
  return state.settings.downloadDir || state.downloadDirLabel || '';
}

function updateDownloadDirLabels() {
  state.downloadDirLabel = downloadDir();
  const label = $('#downloadDirLabel');
  if (label) {
    label.textContent = state.downloadDirLabel;
    label.title = state.downloadDirLabel;
  }
}

// ------------------------------------------------------------------ account / navigation
function updateAccount() {
  const user = state.user;
  const avatar = $('#accountAvatar');
  const nameEl = $('#accountName');
  const roleEl = $('#accountRole');
  const dot = $('#sidebarDot');
  const status = $('#sidebarStatus');
  const action = $('#accountAction');
  if (user) {
    const displayName = userName(user);
    avatar.textContent = displayName.slice(0, 1) || '我';
    avatar.classList.remove('offline');
    nameEl.textContent = displayName;
    roleEl.textContent = `${roleText(user)} · 已登录`;
    dot.classList.add('online');
    status.textContent = '会话有效 · 本地加密存储';
    action.title = '切换账号 / 重新扫码';
  } else {
    avatar.textContent = '未';
    avatar.classList.add('offline');
    nameEl.textContent = '未登录';
    roleEl.textContent = '请扫码登录';
    dot.classList.remove('online');
    status.textContent = '等待登录…';
    action.title = '扫码登录';
  }
}

function updateBadges() {
  const active = state.tasks.filter((task) => ['queued', 'downloading', 'merging'].includes(task.state)).length;
  const done = state.tasks.filter((task) => task.state === 'completed').length;
  const navCourse = $('#navCourseCount');
  navCourse.textContent = state.coursesLoaded ? String(state.courses.length) : (state.user ? '…' : '—');
  $('#navFavCount').textContent = String(state.favorites.length);
  const navDownloads = $('#navDlCount');
  navDownloads.textContent = String(active > 0 ? active : state.tasks.length);
  navDownloads.classList.toggle('working', active > 0);
  navDownloads.classList.toggle('accent', active === 0);
  const heroCount = $('#heroCount');
  if (heroCount) heroCount.textContent = state.coursesLoaded ? String(state.courses.length) : '—';
  const heroFav = $('#heroFavCount');
  if (heroFav) heroFav.textContent = String(state.favorites.length);
  const heroDone = $('#heroDoneCount');
  if (heroDone) heroDone.textContent = String(done);
  const navGroup = $('#navGroupCount');
  if (navGroup) navGroup.textContent = state.aggregation.loaded ? String(state.aggregation.groups.length) : (state.coursesLoaded ? '…' : '—');
  const navMedia = $('#navMediaCount');
  if (navMedia) navMedia.textContent = state.media.loaded || state.coursesLoaded ? String(playerLibraryItems().length) : '0';
}

function updateNav() {
  $$('.nav-item').forEach((button) => button.classList.toggle('active', button.dataset.nav === state.page));
}

function updatePageChrome() {
  const chrome = PAGE_CHROME[state.page] || PAGE_CHROME.courses;
  $('#pageEyebrow').textContent = chrome.eyebrow;
  $('#pageTitle').textContent = chrome.title;
  $('#heroKicker').textContent = chrome.heroKicker;
  $('#heroTitle').textContent = chrome.heroTitle;
  $('#heroSubtitle').textContent = chrome.heroSubtitle;
  $('#searchInput').placeholder = chrome.placeholder;
  $('#listTitle').textContent = chrome.listTitle;
}

function syncPageVisibility() {
  $('#coursesView').classList.toggle('hidden', !['courses', 'favorites'].includes(state.page));
  $('#downloadsView').classList.toggle('hidden', state.page !== 'downloads');
  $('#aggregationView').classList.toggle('hidden', state.page !== 'aggregation');
  $('#playerView').classList.toggle('hidden', state.page !== 'player');
}

function ensurePlayerCourses() {
  if (state.user && !state.coursesLoaded && !state.coursesLoading) loadCourses();
}

function switchPage(page) {
  if (!APP_PAGES.includes(page)) return;
  if (!state.user && !['courses', 'aggregation', 'player'].includes(page)) {
    showToast('请先扫码登录后再使用该功能。', 'info');
    return;
  }
  if (state.page === 'player' && page !== 'player') {
    pauseVideoForNavigation();
  }
  state.page = page;
  state.visibleCount = 24;
  updateNav();
  updatePageChrome();
  syncPageVisibility();
  if (page === 'downloads') {
    renderDownloads();
  } else if (page === 'aggregation') {
    ensureAggregation();
  } else if (page === 'player') {
    ensureMediaLoaded();
    ensurePlayerCourses();
    renderPlayerPage();
  } else {
    if (page === 'favorites' && !state.coursesLoaded && !state.coursesLoading) loadCourses();
    renderCurrentList();
  }
}

function enterApp() {
  $('#loginView').classList.add('hidden');
  $('#mainView').classList.remove('hidden');
  $('#refreshBtn').classList.remove('hidden');
  updateAccount();
  updateBadges();
  updateDownloadDirLabels();
  state.page = APP_PAGES.includes(state.page) ? state.page : 'player';
  updateNav();
  updatePageChrome();
  syncPageVisibility();
  if (state.page === 'downloads') {
    renderDownloads();
  } else if (state.page === 'aggregation') {
    ensureAggregation();
  } else if (state.page === 'player') {
    ensureMediaLoaded();
    ensurePlayerCourses();
    renderPlayerPage();
  } else {
    renderCurrentList();
    if (!state.coursesLoaded && !state.coursesLoading) loadCourses();
  }
}

function handleAuthExpired(message) {
  state.user = null;
  state.detail.open = false;
  state.detailToken += 1;
  $('#drawerBackdrop').classList.add('hidden');
  updateAccount();
  updateBadges();
  showLogin(message || '登录状态已失效，请重新扫码登录。');
}

// ------------------------------------------------------------------ login flow
function showLogin(reason = '') {
  state.login.reason = reason || '';
  $('#mainView').classList.add('hidden');
  $('#loginView').classList.remove('hidden');
  $('#refreshBtn').classList.add('hidden');
  const offlineBtn = $('#loginOfflinePlayerBtn');
  if (offlineBtn) offlineBtn.classList.toggle('hidden', !(state.media.items || []).length);
  $('#pageEyebrow').textContent = 'SIGN IN';
  $('#pageTitle').textContent = '扫码登录';
  updateAccount();
  startLoginFlow();
}

function loginStatusContent() {
  const login = state.login;
  if (login.status === 'connecting') return { title: '正在生成二维码…', detail: '请稍候，马上就好', orb: '', countdown: '' };
  if (login.status === 'waiting') return { title: '等待扫码', detail: '打开手机端智慧课堂扫描二维码', orb: '', countdown: '有效期内自动刷新' };
  if (login.status === 'confirm') return { title: '已扫码，请在手机上确认', detail: '确认后会自动进入课程库', orb: 'confirm', countdown: '等待确认' };
  if (login.status === 'expired') return { title: '二维码已过期，正在刷新…', detail: '无需操作，马上展示新的二维码', orb: 'warn', countdown: '' };
  if (login.status === 'error') return { title: '连接失败', detail: login.error || '请检查网络后重试', orb: 'warn', countdown: '' };
  return { title: '准备登录', detail: '', orb: '', countdown: '' };
}

function renderLogin() {
  const login = state.login;
  $('#loginBackBtn').classList.toggle('hidden', !state.user);
  $('#loginReason').textContent = login.reason || '使用手机端智慧课堂扫描二维码并确认登录。';
  const shell = $('#qrShell');
  if (login.status === 'waiting' || login.status === 'confirm' || login.status === 'expired') {
    if (login.dataUrl) {
      shell.innerHTML = `<img id="qrImage" alt="智慧课堂登录二维码" src="${login.dataUrl}">`;
    }
  } else if (login.status === 'error') {
    shell.innerHTML = `<div class="qr-loader">${ICONS.alert}<small>${escapeHtml(login.error || '二维码生成失败')}</small></div>`;
  } else {
    shell.innerHTML = '<div class="qr-loader"><span class="spinner"></span><small>正在生成二维码…</small></div>';
  }
  const status = loginStatusContent();
  $('#loginStatusTitle').textContent = status.title;
  $('#loginStatusDetail').textContent = status.detail;
  $('#loginStatusOrb').className = `status-orb ${status.orb}`.trim();
  $('#loginCountdown').textContent = status.countdown;
  $('#loginRefreshBtn').disabled = login.status === 'connecting';
  $('#loginRefreshBtn').textContent = login.status === 'connecting' ? '生成中…' : '刷新二维码';
}

function updateLoginStatusOnly() {
  const status = loginStatusContent();
  $('#loginStatusTitle').textContent = status.title;
  $('#loginStatusDetail').textContent = status.detail;
  $('#loginStatusOrb').className = `status-orb ${status.orb}`.trim();
}

function updateLoginCountdown() {
  const login = state.login;
  const el = $('#loginCountdown');
  if (!el) return;
  if (['waiting', 'confirm'].includes(login.status) && login.expiresAt) {
    const remaining = Math.max(0, Math.ceil((login.expiresAt - Date.now()) / 1000));
    el.textContent = login.status === 'confirm' ? `等待确认 · ${remaining}s` : `${remaining}s 后自动刷新`;
  }
}

async function startLoginFlow() {
  const token = ++state.login.token;
  state.login = { ...state.login, token, status: 'connecting', dataUrl: null, guid: null, expiresAt: 0, error: null };
  renderLogin();
  try {
    const result = await api.startQr();
    if (token !== state.login.token) return;
    state.login.guid = result.guid;
    state.login.dataUrl = result.dataUrl;
    state.login.ttl = result.ttl || 90;
    state.login.expiresAt = Date.now() + state.login.ttl * 1000;
    state.login.status = 'waiting';
    renderLogin();
    pollLogin(token, result.guid, state.login.ttl);
  } catch (error) {
    if (token !== state.login.token) return;
    state.login.status = 'error';
    state.login.error = cleanError(error);
    renderLogin();
    if (isWebVpnAuthError(error)) {
      openWebVpnModal({ afterAuth: 'login', error: state.login.error, check: false });
    }
  }
}

async function pollLogin(token, guid, ttl) {
  const deadline = Date.now() + ttl * 1000 + 1600;
  while (token === state.login.token && Date.now() < deadline) {
    await sleep(1200);
    if (token !== state.login.token) return;
    let result;
    try {
      result = await api.pollQr(guid);
    } catch (error) {
      if (token !== state.login.token) return;
      state.login.error = cleanError(error);
      continue;
    }
    if (token !== state.login.token) return;
    if (result.status === 'Success') {
      state.user = result.user;
      state.login.token += 1;
      state.login.reason = '';
      state.page = APP_PAGES.includes(state.page) ? state.page : 'player';
      updateAccount();
      updateBadges();
      enterApp();
      showToast(`欢迎回来，${userName(result.user)}`, 'success');
      return;
    }
    if (result.status === 'WaitingConfirm' && state.login.status !== 'confirm') {
      state.login.status = 'confirm';
      updateLoginStatusOnly();
    } else if (result.status === 'WaitingScan' && state.login.status === 'connecting') {
      state.login.status = 'waiting';
      updateLoginStatusOnly();
    } else if (result.status === 'Expired') {
      break;
    }
  }
  if (token !== state.login.token) return;
  state.login.status = 'expired';
  updateLoginStatusOnly();
  await sleep(650);
  if (token === state.login.token) startLoginFlow();
}

async function importSessionFromCli() {
  try {
    const user = await api.importSession();
    if (!user) return;
    state.user = user;
    state.login.token += 1;
    state.login.reason = '';
    updateAccount();
    updateBadges();
    enterApp();
    showToast(`会话导入成功，欢迎 ${userName(user)}`, 'success');
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

// ------------------------------------------------------------------ webvpn
function webVpnStatusMeta(vpn) {
  if (vpn.checking) {
    return { cls: '', title: '正在检查 WebVPN 状态…', detail: '正在验证 ticket 与门户连通性，请稍候。' };
  }
  if (!vpn.hasTicket) {
    return {
      cls: '',
      title: '尚未配置 WebVPN',
      detail: '在校外或 Clash 环境下，完成一次学校统一身份认证即可透传智慧课堂与视频点播。',
    };
  }
  if (vpn.state === 'expired') {
    return { cls: 'warning', title: 'WebVPN 凭据已失效', detail: vpn.detail || '请重新完成统一身份认证或导入新的 ticket。' };
  }
  if (vpn.state === 'offline') {
    return { cls: 'warning', title: '暂时无法验证 WebVPN', detail: vpn.detail || '请检查网络；已保存的凭据不会被删除。' };
  }
  if (vpn.enabled) {
    return { cls: 'enabled', title: 'WebVPN 透传已启用', detail: vpn.detail || '课程、登录与视频下载将经 w.buct.edu.cn 透传。' };
  }
  if (vpn.state === 'unchecked') {
    return { cls: '', title: '已保存 WebVPN 凭据', detail: '尚未验证；启用时会自动检查 ticket 是否有效。' };
  }
  return { cls: '', title: 'WebVPN 凭据已就绪', detail: vpn.detail || '开启透传后，课程与下载将经校外通道访问。' };
}

function updateWebVpnTrigger() {
  const button = $('#webvpnBtn');
  const label = $('#webvpnBtnLabel');
  if (!button || !label) return;
  const vpn = state.webvpn;
  let text = 'WebVPN';
  let cls = '';
  if (vpn.checking) {
    text = 'WebVPN 检查中';
  } else if (vpn.enabled) {
    if (!vpn.hasTicket || ['expired', 'offline'].includes(vpn.state)) {
      text = 'WebVPN 需更新';
      cls = 'warn';
    } else {
      text = 'WebVPN 已启用';
      cls = 'on';
    }
  } else if (vpn.hasTicket && ['expired', 'offline'].includes(vpn.state)) {
    text = 'WebVPN 需更新';
    cls = 'warn';
  } else if (vpn.hasTicket) {
    text = 'WebVPN 已配置';
  }
  label.textContent = text;
  button.classList.toggle('on', cls === 'on');
  button.classList.toggle('warn', cls === 'warn');
  button.title = vpn.enabled ? 'WebVPN 透传已启用，点击管理' : '配置校外访问 WebVPN';
}

function applyWebVpnStatus(status) {
  if (!status || typeof status !== 'object') return;
  state.webvpn = { ...state.webvpn, ...status };
  if (status.enabled !== undefined) state.settings.webvpnEnabled = Boolean(status.enabled);
  updateWebVpnTrigger();
  if (state.webvpnModal.open) renderWebVpnModal();
}

async function refreshWebVpnStatus() {
  if (state.webvpn.checking) return;
  state.webvpn.checking = true;
  updateWebVpnTrigger();
  if (state.webvpnModal.open) renderWebVpnModal();
  try {
    const info = await api.webvpnStatus();
    applyWebVpnStatus(info);
  } catch (error) {
    if (state.webvpnModal.open) state.webvpnModal.error = cleanError(error);
  } finally {
    state.webvpn.checking = false;
    updateWebVpnTrigger();
    if (state.webvpnModal.open) renderWebVpnModal();
  }
}

function openWebVpnModal({ afterAuth = null, error = '', check = true, showForm = null } = {}) {
  const modal = state.webvpnModal;
  modal.open = true;
  modal.error = error || '';
  modal.busy = false;
  modal.afterAuth = afterAuth || (state.user ? (state.page === 'downloads' ? 'downloads' : 'courses') : 'login');
  if (showForm !== null) modal.showForm = Boolean(showForm);
  else if (!state.webvpn.hasTicket) modal.showForm = true;
  else if (!error) modal.showForm = false;
  if (!state.webvpn.hasTicket) modal.tab = 'login';
  const backdrop = $('#webvpnBackdrop');
  backdrop.classList.remove('hidden');
  backdrop.setAttribute('aria-hidden', 'false');
  renderWebVpnModal();
  if (check && state.webvpn.hasTicket) refreshWebVpnStatus();
}

function closeWebVpnModal({ force = false } = {}) {
  const modal = state.webvpnModal;
  if (!modal.open) return;
  if (modal.busy && !force) return;
  if (modal.needsSms) {
    modal.needsSms = false;
    modal.maskedPhone = '';
    modal.smsMessage = '';
    api.webvpnCancelSms().catch(() => {});
  }
  modal.open = false;
  modal.busy = false;
  modal.error = '';
  modal.afterAuth = null;
  const backdrop = $('#webvpnBackdrop');
  backdrop.classList.add('hidden');
  backdrop.setAttribute('aria-hidden', 'true');
}

function renderWebVpnModal() {
  const modal = state.webvpnModal;
  if (!modal.open) return;
  const vpn = state.webvpn;
  const meta = webVpnStatusMeta(vpn);
  const disabled = modal.busy ? 'disabled' : '';
  const showForms = !vpn.hasTicket || modal.showForm;
  let html = `<button class="vpn-close" data-vpn-action="close" type="button" title="关闭" aria-label="关闭 WebVPN 设置">×</button>
    <div class="vpn-head">
      <div class="vpn-icon">${ICONS.shield}</div>
      <div>
        <span class="vpn-eyebrow">OFF-CAMPUS ACCESS</span>
        <h3 id="webvpnDialogTitle">校外访问 · WebVPN</h3>
        <p>一次统一身份认证，把扫码登录、课程列表、解析与 MP4 下载统一经校园 WebVPN 透传。</p>
      </div>
    </div>
    <div class="vpn-body">
      <div class="vpn-status-card ${meta.cls}">
        <span class="vpn-status-dot"></span>
        <div class="vpn-status-copy">
          <strong>${escapeHtml(meta.title)}</strong>
          <span>${escapeHtml(meta.detail)}</span>
        </div>
      </div>`;
  if (modal.error) html += `<div class="vpn-error">${escapeHtml(modal.error)}</div>`;
  if (vpn.hasTicket && !showForms) {
    html += `<div class="vpn-switch-row">
        <div class="vpn-switch-copy">
          <strong>启用 WebVPN 透传</strong>
          <span>${vpn.ssoSaved ? '已留存 SSO 会话，可在 ticket 过期时尝试静默续签。' : '当前为 ticket 模式；过期后请重新认证或导入。'} 正在下载的任务继续使用启动时的通道。</span>
        </div>
        <label class="vpn-switch" title="启用或关闭 WebVPN 透传">
          <input id="vpnEnableToggle" type="checkbox" ${vpn.enabled ? 'checked' : ''} ${disabled} aria-label="启用 WebVPN 透传">
          <span class="vpn-switch-track"></span>
        </label>
      </div>
      <div class="vpn-row">
        <button class="ghost-btn" data-vpn-action="status" type="button" ${disabled}>${vpn.checking ? '检查中…' : '检查 ticket 状态'}</button>
        <button class="ghost-btn" data-vpn-action="show-form" type="button" ${disabled}>更新凭据</button>
        <button class="ghost-btn danger-link" data-vpn-action="logout" type="button" ${disabled}>退出 WebVPN</button>
      </div>
      <div class="vpn-checks">
        <span class="vpn-check">${ICONS.check}学号密码不保存</span>
        <span class="vpn-check">${ICONS.check}系统安全存储加密</span>
        <span class="vpn-check">${ICONS.check}全链路 API / MP4 透传</span>
      </div>`;
    if (vpn.lastValidatedAt) {
      html += `<p class="vpn-note">上次验证：${escapeHtml(formatLocalDateTime(vpn.lastValidatedAt))}。关闭弹窗后可在顶部 WebVPN 入口随时切换直连。</p>`;
    } else {
      html += '<p class="vpn-note">关闭弹窗后可在顶部 WebVPN 入口随时切换直连。</p>';
    }
  }
  if (showForms) {
    if (vpn.hasTicket && modal.showForm) {
      html += `<div class="vpn-row"><button class="ghost-btn" data-vpn-action="cancel-form" type="button" ${disabled}>← 返回 WebVPN 状态</button></div>`;
    }
    if (!modal.needsSms) {
      html += `<div class="vpn-tabs" role="tablist" aria-label="WebVPN 认证方式">
          <button class="vpn-tab ${modal.tab === 'login' ? 'active' : ''}" data-vpn-tab="login" type="button" ${disabled}>统一身份认证</button>
          <button class="vpn-tab ${modal.tab === 'cookie' ? 'active' : ''}" data-vpn-tab="cookie" type="button" ${disabled}>导入浏览器 Ticket</button>
        </div>`;
    }
    if (modal.needsSms) {
      html += `<div class="vpn-message">${escapeHtml(modal.smsMessage || `短信验证码已发送到 ${modal.maskedPhone || '绑定手机'}，请查看手机短信。`)}</div>
        <form class="vpn-form" data-vpn-form="sms">
          <div class="vpn-field">
            <label for="vpnSmsCode">短信验证码${modal.maskedPhone ? ` · ${escapeHtml(modal.maskedPhone)}` : ''}</label>
            <input class="vpn-input vpn-code-input" id="vpnSmsCode" name="code" type="text" inputmode="numeric" maxlength="8" autocomplete="one-time-code" placeholder="请输入验证码" required ${disabled}>
          </div>
          <button class="primary-btn vpn-wide" type="submit" ${disabled}>${modal.busy ? '正在验证…' : '验证并启用 WebVPN'}</button>
          <div class="vpn-inline-actions">
            <button class="vpn-text-btn" data-vpn-action="resend-sms" type="button" ${disabled}>重新发送验证码</button>
            <button class="vpn-text-btn" data-vpn-action="restart-login" type="button" ${disabled}>返回重新登录</button>
          </div>
        </form>`;
    } else if (modal.tab === 'cookie') {
      html += `<form class="vpn-form" data-vpn-form="cookie">
          <div class="vpn-field">
            <label for="vpnCookieText">浏览器 Cookie 中的 wengine_vpn_ticket* 条目</label>
            <textarea class="vpn-input" id="vpnCookieText" name="cookieText" spellcheck="false" autocomplete="off" placeholder="wengine_vpn_ticketw_buct_edu_cn=..." required ${disabled}></textarea>
          </div>
          <button class="primary-btn vpn-wide" type="submit" ${disabled}>${modal.busy ? '正在验证 ticket…' : '验证并导入 WebVPN'}</button>
          <p class="vpn-note">在浏览器完成学校 WebVPN 登录后，从开发者工具复制 Cookie 里的 wengine_vpn_ticket* 一项即可；无需填写学号密码。该 ticket 等同登录态，请勿发送给他人。</p>
        </form>`;
    } else {
      html += `<form class="vpn-form" data-vpn-form="login">
          <div class="vpn-field">
            <label for="vpnUsername">学号 / 统一身份认证账号</label>
            <input class="vpn-input" id="vpnUsername" name="username" type="text" autocomplete="off" placeholder="请输入学号" required ${disabled}>
          </div>
          <div class="vpn-field">
            <label for="vpnPassword">统一身份认证密码</label>
            <input class="vpn-input" id="vpnPassword" name="password" type="password" autocomplete="off" placeholder="密码只用于本次加密认证" required ${disabled}>
          </div>
          <button class="primary-btn vpn-wide" type="submit" ${disabled}>${modal.busy ? '正在登录统一身份认证…' : '登录并启用 WebVPN'}</button>
          <div class="vpn-checks">
            <span class="vpn-check">${ICONS.check}密码仅用于本次认证，不落盘</span>
            <span class="vpn-check">${ICONS.check}支持短信二次认证</span>
            <span class="vpn-check">${ICONS.check}成功后自动启用透传</span>
          </div>
        </form>`;
    }
  }
  html += `<p class="vpn-note">WebVPN 仅用于访问学校允许的智慧课堂资源。凭据与可选的 SSO 会话保存在本机由系统安全存储加密的独立文件中，不写入日志，也不会上传到第三方。</p></div>`;
  $('#webvpnModalBody').innerHTML = html;
}

async function finishWebVpnAuth(status) {
  const modal = state.webvpnModal;
  const after = modal.afterAuth;
  modal.busy = false;
  modal.needsSms = false;
  modal.maskedPhone = '';
  modal.smsMessage = '';
  modal.showForm = false;
  modal.error = '';
  modal.afterAuth = null;
  applyWebVpnStatus(status);
  closeWebVpnModal({ force: true });
  showToast('WebVPN 认证成功，已启用透传', 'success');
  if (!state.user) {
    state.login.token += 1;
    if (after === 'login' || ($('#loginView') && !$('#loginView').classList.contains('hidden'))) startLoginFlow();
    return;
  }
  if (after === 'downloads') {
    const failed = (state.tasks || []).filter((task) => task.state === 'failed' && task.errorCode === 'WEBVPN_AUTH_REQUIRED');
    let resumed = 0;
    for (const task of failed) {
      try {
        if (await api.resumeDownload(task.id)) resumed += 1;
      } catch {
        // 单个任务恢复失败不阻断其余任务。
      }
    }
    if (resumed) showToast(`WebVPN 通道已恢复，正在继续 ${resumed} 个下载任务`, 'success');
    await loadCourses();
    return;
  }
  await loadCourses();
}

async function handleWebVpnPasswordLogin(username, password) {
  const modal = state.webvpnModal;
  if (!username.trim() || !password) {
    modal.error = '请输入学号和统一身份认证密码。';
    renderWebVpnModal();
    return;
  }
  modal.busy = true;
  modal.error = '';
  modal.tab = 'login';
  renderWebVpnModal();
  try {
    const result = await api.webvpnLogin(username.trim(), password);
    if (result.needsSms) {
      modal.busy = false;
      modal.needsSms = true;
      modal.maskedPhone = result.maskedPhone || '';
      modal.smsMessage = result.message || '短信验证码已发送，请查看手机短信。';
      applyWebVpnStatus(result.status);
      renderWebVpnModal();
      return;
    }
    await finishWebVpnAuth(result.status);
  } catch (error) {
    modal.busy = false;
    modal.error = cleanError(error);
    renderWebVpnModal();
  }
}

async function handleWebVpnSmsSubmit(code) {
  const modal = state.webvpnModal;
  if (!String(code || '').trim()) {
    modal.error = '请输入短信验证码。';
    renderWebVpnModal();
    return;
  }
  modal.busy = true;
  modal.error = '';
  renderWebVpnModal();
  try {
    const result = await api.webvpnSubmitSms(String(code).trim());
    await finishWebVpnAuth(result.status);
  } catch (error) {
    modal.busy = false;
    modal.error = cleanError(error);
    renderWebVpnModal();
  }
}

async function handleWebVpnResendSms() {
  const modal = state.webvpnModal;
  try {
    const result = await api.webvpnResendSms();
    modal.smsMessage = result.message || '短信验证码已重新发送。';
    modal.error = '';
    renderWebVpnModal();
    showToast('验证码已重新发送，请查看手机短信', 'success');
  } catch (error) {
    modal.error = cleanError(error);
    renderWebVpnModal();
  }
}

async function handleWebVpnRestartLogin() {
  const modal = state.webvpnModal;
  if (modal.needsSms) {
    try {
      await api.webvpnCancelSms();
    } catch {
      // 主进程暂无待处理的短信会话也允许返回登录表单。
    }
  }
  modal.needsSms = false;
  modal.maskedPhone = '';
  modal.smsMessage = '';
  modal.error = '';
  modal.tab = 'login';
  renderWebVpnModal();
}

async function handleWebVpnImport(cookieText) {
  const modal = state.webvpnModal;
  if (!cookieText.trim()) {
    modal.error = '请粘贴包含 wengine_vpn_ticket* 的 Cookie 条目。';
    renderWebVpnModal();
    return;
  }
  modal.busy = true;
  modal.error = '';
  renderWebVpnModal();
  try {
    const status = await api.webvpnImportTicket(cookieText.trim());
    await finishWebVpnAuth(status);
  } catch (error) {
    modal.busy = false;
    modal.error = cleanError(error);
    renderWebVpnModal();
  }
}

async function handleWebVpnToggle(enabled) {
  const modal = state.webvpnModal;
  modal.busy = true;
  modal.error = '';
  renderWebVpnModal();
  try {
    const status = await api.setWebVpnEnabled(enabled);
    modal.busy = false;
    applyWebVpnStatus(status);
    showToast(enabled ? 'WebVPN 透传已启用，课程与下载将走校外通道' : '已切回直连模式', enabled ? 'success' : 'info');
    if (state.webvpnModal.open) renderWebVpnModal();
    if (state.user) await loadCourses();
  } catch (error) {
    modal.busy = false;
    modal.error = cleanError(error);
    if (isWebVpnAuthError(error)) modal.showForm = true;
    renderWebVpnModal();
  }
}

async function handleWebVpnLogout() {
  const modal = state.webvpnModal;
  modal.busy = true;
  modal.error = '';
  renderWebVpnModal();
  try {
    const status = await api.webvpnLogout();
    modal.busy = false;
    modal.needsSms = false;
    modal.showForm = true;
    modal.tab = 'login';
    applyWebVpnStatus(status);
    renderWebVpnModal();
    showToast('已退出 WebVPN 并切回直连；智慧课堂登录会话仍保留', 'info');
  } catch (error) {
    modal.busy = false;
    modal.error = cleanError(error);
    renderWebVpnModal();
  }
}

// ------------------------------------------------------------------ courses
function courseSort(list) {
  const copy = [...list];
  if (state.page === 'favorites' && state.sort === 'StartTime') {
    copy.sort((a, b) => String(b.FavoritedAt || b.StartTime || '').localeCompare(String(a.FavoritedAt || a.StartTime || '')));
  } else if (state.sort === 'VideoViewTimes') {
    copy.sort((a, b) => (Number(b.VideoViewTimes) || 0) - (Number(a.VideoViewTimes) || 0));
  } else {
    copy.sort((a, b) => String(b.StartTime || '').localeCompare(String(a.StartTime || '')));
  }
  return copy;
}

function visibleCourses() {
  let list = state.page === 'favorites' ? [...state.favorites] : [...state.courses];
  const keyword = state.search.trim().toLowerCase();
  if (keyword) {
    list = list.filter((course) => [course.Title, course.Teachers, course.CourseName, course.TeachingBuildingName, course.ClassRoomName, course.Tags]
      .some((value) => String(value || '').toLowerCase().includes(keyword)));
  }
  return courseSort(list);
}

function coverMarkup(course) {
  const cover = course.Cover && /^https?:\/\//i.test(course.Cover)
    ? `<img class="js-cover-img" alt="" loading="lazy" src="${escapeHtml(course.Cover)}">`
    : '';
  return `<div class="course-cover"><div class="cover-fallback">${ICONS.image}</div>${cover}<span class="duration-chip">${escapeHtml(humanDuration(course.Duration))}</span><button class="fav-btn ${isFavorite(course.NewID) ? 'active' : ''}" data-action="favorite" data-id="${escapeHtml(course.NewID)}" type="button" title="${isFavorite(course.NewID) ? '取消收藏' : '收藏课程'}" aria-label="${isFavorite(course.NewID) ? '取消收藏' : '收藏课程'}">${ICONS.star}</button></div>`;
}

function courseCardMarkup(course) {
  const id = escapeHtml(course.NewID);
  const title = shortTitle(course.Title);
  const teacher = teacherText(course);
  const room = roomText(course);
  return `<article class="course-card ${state.selectedCourseId === course.NewID ? 'selected' : ''}" data-action="open" data-id="${id}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(title)} 详情">
    ${coverMarkup(course)}
    <div class="course-body">
      <div class="course-meta"><span class="teacher">${escapeHtml(teacher)}</span><span class="dot"></span><span>${escapeHtml(formatDateTime(course.StartTime))}</span></div>
      <h3 class="course-title">${escapeHtml(title)}</h3>
      <div class="course-footer">
        <span class="course-room">${ICONS.pin}${escapeHtml(room)}</span>
        <span class="course-views">${ICONS.play}${Number(course.VideoViewTimes) || 0} 次播放</span>
      </div>
    </div>
  </article>`;
}

function emptyStateMarkup(kind, title, text, actionLabel, action) {
  const iconSvg = kind === 'error' ? ICONS.alert : kind === 'search' ? ICONS.search : kind === 'favorite' ? ICONS.star : ICONS.download;
  return `<div class="empty-state">
    <div class="empty-art ${kind === 'error' ? 'error' : ''}">${iconSvg}</div>
    <h3>${escapeHtml(title)}</h3>
    <p>${escapeHtml(text)}</p>
    ${actionLabel ? `<button class="primary-btn" data-action="${action}" type="button">${escapeHtml(actionLabel)}</button>` : ''}
  </div>`;
}

function renderSkeleton() {
  $('#courseGrid').innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton-card"></div>').join('');
  $('#loadMoreWrap').innerHTML = '';
  $('#resultCount').textContent = '正在加载课程录播…';
  $('#listHint').textContent = '';
}

function renderCurrentList() {
  if (!['courses', 'favorites'].includes(state.page)) return;
  updatePageChrome();
  updateNav();
  $('#pageEyebrow').textContent = PAGE_CHROME[state.page].eyebrow;
  $('#pageTitle').textContent = PAGE_CHROME[state.page].title;
  const grid = $('#courseGrid');
  const moreWrap = $('#loadMoreWrap');
  const clearBtn = $('#clearSearchBtn');
  clearBtn.classList.toggle('hidden', !state.search);
  $('#clearSearchBtn').setAttribute('aria-label', '清空搜索');

  if (state.page === 'courses' && state.coursesLoading && !state.coursesLoaded) {
    renderSkeleton();
    return;
  }
  if (state.page === 'courses' && state.coursesError) {
    grid.innerHTML = emptyStateMarkup('error', '课程加载失败', state.coursesError, '重新加载', 'retry-courses');
    moreWrap.innerHTML = '';
    $('#resultCount').textContent = '加载失败';
    $('#listHint').textContent = '';
    return;
  }
  if (state.page === 'favorites' && state.favorites.length === 0) {
    grid.innerHTML = emptyStateMarkup('favorite', '还没有收藏的课程', '在课程库点击卡片右上角的星标，就能把常看的录播收进这里。', '去课程库逛逛', 'goto-courses');
    moreWrap.innerHTML = '';
    $('#resultCount').textContent = '0 个收藏';
    $('#listHint').textContent = '';
    return;
  }
  const list = visibleCourses();
  if (!list.length) {
    if (state.search.trim()) {
      grid.innerHTML = emptyStateMarkup('search', '没有找到匹配的课程', `没有与“${state.search.trim()}”匹配的录播，换一个更短的关键词试试。`, '清空搜索', 'clear-search');
    } else {
      grid.innerHTML = emptyStateMarkup('download', '还没有可下载的录播', '当前账号的课程录播列表是空的，稍后刷新再看看。', '刷新课程', 'retry-courses');
    }
    moreWrap.innerHTML = '';
  } else {
    const shown = list.slice(0, state.visibleCount);
    grid.innerHTML = shown.map(courseCardMarkup).join('');
    const remaining = list.length - shown.length;
    moreWrap.innerHTML = remaining > 0
      ? `<button class="load-more-btn" data-action="load-more" type="button">加载更多 · 还有 ${remaining} 条</button>`
      : '';
    $('#listHint').textContent = remaining > 0 ? `已显示 ${shown.length} / ${list.length}` : `共 ${list.length} 条`;
  }
  $$('.js-cover-img', grid).forEach((img) => {
    img.addEventListener('error', () => img.remove(), { once: true });
  });
  const total = state.page === 'favorites' ? state.favorites.length : state.courses.length;
  $('#resultCount').textContent = state.search.trim()
    ? `找到 ${list.length} 条${state.page === 'courses' ? ` · 共 ${total} 条` : ' 收藏'}`
    : state.page === 'favorites' ? `${total} 个收藏` : `共 ${total} 条录播`;
  updateBadges();
}

async function loadCourses() {
  if (state.coursesLoading) return;
  const hadCached = state.coursesLoaded && state.courses.length > 0;
  state.coursesLoading = true;
  state.coursesError = null;
  if (!hadCached) {
    state.coursesLoaded = false;
    state.visibleCount = 24;
    if (state.page === 'courses') renderSkeleton();
    else updateBadges();
  }
  try {
    const items = await api.listCourses({ sort: state.sort });
    state.courses = Array.isArray(items) ? items : [];
    state.coursesLoaded = true;
    state.coursesLoading = false;
    if (state.page === 'courses') renderCurrentList();
    else {
      renderCurrentList();
    }
  } catch (error) {
    state.coursesLoading = false;
    if (hadCached) {
      if (isAuthError(error)) {
        handleAuthExpired(cleanError(error));
        return;
      }
      showToast(`课程网络刷新失败，正在显示本地缓存：${cleanError(error)}`, 'warn');
      updateBadges();
      return;
    }
    state.coursesError = cleanError(error);
    if (isAuthError(error)) {
      handleAuthExpired(state.coursesError);
      return;
    }
    if (isWebVpnAuthError(error)) {
      if (state.page === 'courses') renderCurrentList();
      else renderCurrentList();
      updateBadges();
      openWebVpnModal({ afterAuth: state.user ? 'courses' : 'login', error: state.coursesError, check: false });
      return;
    }
    if (state.page === 'courses') renderCurrentList();
    else renderCurrentList();
  }
  if (state.page === 'player' && state.player.showLibrary) renderPlayerLibrary();
  updateBadges();
}

async function toggleFavorite(course) {
  if (!course) return;
  try {
    const result = await api.toggleFavorite(course);
    state.favorites = Array.isArray(result.favorites) ? result.favorites : [];
    updateBadges();
    renderCurrentList();
    updateDrawerFavorite();
    refreshFavoriteDependents();
    showToast(result.added ? '已加入我的收藏' : '已取消收藏', result.added ? 'success' : 'info');
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

// ------------------------------------------------------------------ drawer
function currentModeMeta() {
  const mode = state.detail.mode || 'auto';
  const data = state.detail.modes ? state.detail.modes[mode] : null;
  if (!data) return '';
  const sizeText = data.bytes ? ` · 约 ${humanSize(data.bytes)}` : '';
  if (mode === 'all') return `${data.files} 个原始文件${sizeText}`;
  return `${data.files} 个文件 · ${(data.labels || []).join(' → ')}${sizeText}`;
}

function drawerTopActions(course) {
  const fav = isFavorite(course.NewID);
  return `<div class="drawer-top-actions">
    <button class="round-btn fav ${fav ? 'active' : ''}" data-action="toggle-favorite" type="button" title="${fav ? '取消收藏' : '收藏课程'}" aria-label="${fav ? '取消收藏' : '收藏课程'}">${ICONS.star}</button>
    <button class="round-btn" data-action="close-drawer" type="button" title="关闭" aria-label="关闭详情">${ICONS.close}</button>
  </div>`;
}

function drawerSkeleton(course) {
  const fav = isFavorite(course.NewID);
  return `<div class="drawer-cover">
      <div class="drawer-cover-fallback">${ICONS.image}</div>
      ${course.Cover && /^https?:\/\//i.test(course.Cover) ? `<img class="js-cover-img" alt="" src="${escapeHtml(course.Cover)}">` : ''}
      ${drawerTopActions(course)}
      <span class="drawer-cover-duration">${escapeHtml(humanDuration(course.Duration))}</span>
    </div>
    <div class="drawer-title-area">
      <span class="soft-badge">课程录播</span>
      <h2>${escapeHtml(shortTitle(course.Title))}</h2>
      <p>${escapeHtml(teacherText(course))}${course.CourseName ? ` · ${escapeHtml(course.CourseName)}` : ''}</p>
    </div>
    <div class="drawer-scroll">
      <div class="drawer-skeleton">
        <div class="sk-line medium"></div>
        <div class="sk-line short"></div>
        <div class="sk-line block"></div>
        <div class="sk-line block"></div>
        <div class="sk-line block"></div>
      </div>
      <div class="drawer-loading-note">正在读取录播分段与各机位体积，马上就好…</div>
    </div>
    <div class="drawer-footer"><button class="primary-btn" type="button" disabled>正在解析可用轨道…</button></div>`;
}

function drawerError(course, message) {
  return `<div class="drawer-cover">
      <div class="drawer-cover-fallback">${ICONS.image}</div>
      ${course.Cover && /^https?:\/\//i.test(course.Cover) ? `<img class="js-cover-img" alt="" src="${escapeHtml(course.Cover)}">` : ''}
      ${drawerTopActions(course)}
      <span class="drawer-cover-duration">${escapeHtml(humanDuration(course.Duration))}</span>
    </div>
    <div class="drawer-title-area">
      <span class="soft-badge">课程录播</span>
      <h2>${escapeHtml(shortTitle(course.Title))}</h2>
      <p>${escapeHtml(teacherText(course))}</p>
    </div>
    <div class="drawer-scroll">
      ${emptyStateMarkup('error', '暂时无法解析这条录播', message, '重新解析', 'retry-detail')}
    </div>`;
}

function drawerLoaded(course) {
  const info = state.detail.info || {};
  const mode = state.detail.mode || 'auto';
  const teachers = Array.isArray(info.Teachers) && info.Teachers.length ? info.Teachers.join('、') : teacherText(course);
  const title = shortTitle(info.Title || course.Title);
  const subtitleBits = [teachers, course.CourseName || info.CourseName].filter(Boolean);
  const start = info.StartTime || course.StartTime;
  const room = [info.TeachingBuildingName || course.TeachingBuildingName, info.ClassRoomName || course.ClassRoomName].filter(Boolean).join(' ') || '教室未记录';
  const fav = isFavorite(course.NewID);
  const modeMarkup = Object.keys(MODE_META).map((key) => {
    const meta = MODE_META[key];
    const data = state.detail.modes ? state.detail.modes[key] : null;
    const selected = mode === key;
    if (!data) return '';
    let summary;
    if (key === 'all') summary = `${data.files} 个原始文件${data.bytes ? ` · 约 ${humanSize(data.bytes)}` : ''}`;
    else summary = `${data.files} 个文件 · ${(data.labels || []).join(' → ')}${data.bytes ? ` · 约 ${humanSize(data.bytes)}` : ''}`;
    return `<button class="mode-card ${selected ? 'selected' : ''}" data-action="select-mode" data-mode="${key}" type="button">
      <span class="mode-radio"></span>
      <span class="mode-icon">${ICONS[meta.icon]}</span>
      <span class="mode-copy">
        <span class="mode-head"><strong>${meta.title}</strong>${meta.hint ? `<em>${meta.hint}</em>` : ''}</span>
        <p>${meta.desc}</p>
        <span class="mode-meta">${escapeHtml(summary)}</span>
      </span>
    </button>`;
  }).join('');
  return `<div class="drawer-cover">
      <div class="drawer-cover-fallback">${ICONS.image}</div>
      ${course.Cover && /^https?:\/\//i.test(course.Cover) ? `<img class="js-cover-img" alt="" src="${escapeHtml(course.Cover)}">` : ''}
      ${drawerTopActions(course)}
      <span class="drawer-cover-duration">${escapeHtml(humanDuration(info.Duration || course.Duration))}</span>
    </div>
    <div class="drawer-title-area">
      <span class="soft-badge">课程录播</span>
      <h2>${escapeHtml(title)}</h2>
      <p>${escapeHtml(subtitleBits.join(' · ') || '课程信息暂缺')}</p>
    </div>
    <div class="drawer-scroll">
      <div class="detail-meta-grid">
        <div class="meta-tile"><small>${ICONS.clock}开始时间</small><strong title="${escapeHtml(start)}">${escapeHtml(formatDateTime(start))}</strong></div>
        <div class="meta-tile"><small>${ICONS.pin}上课地点</small><strong title="${escapeHtml(room)}">${escapeHtml(room)}</strong></div>
        <div class="meta-tile"><small>${ICONS.layers}视频分段</small><strong>${state.detail.segmentCount} 段 · 本地 MP4</strong></div>
      </div>
      <section class="drawer-section">
        <h4>选择下载内容</h4>
        <p class="section-hint">不同机位的画面用途不同，可按复习需要选择；文件大小由真实远端文件探测得到。</p>
        <div class="mode-list">${modeMarkup}</div>
      </section>
      <div class="drawer-save">
        <div><small>保存到</small><strong title="${escapeHtml(downloadDir())}">${escapeHtml(downloadDir())}</strong></div>
        <button class="tiny-btn" data-action="change-dir" type="button">更改</button>
      </div>
      <div class="resume-note">${ICONS.shield}<span>下载加入队列后可在「下载管理」暂停与续传。合并完成后会自动校验时长并清理分段缓存。</span></div>
    </div>
    <div class="drawer-footer">
      <button class="primary-btn" data-action="play-now" type="button">${ICONS.play}直接播放 · ${escapeHtml(MODE_META[mode].title)}</button>
      <button class="ghost-btn drawer-download-btn" data-action="enqueue" type="button">${ICONS.download}加入下载队列 · ${escapeHtml(MODE_META[mode].title)}</button>
      <button class="drawer-fav-secondary" data-action="toggle-favorite" type="button">${fav ? '★ 已收藏，点击取消' : '☆ 收藏这节课'}</button>
    </div>`;
}

function renderDrawer() {
  const drawer = $('#detailDrawer');
  if (!state.detail.open || !state.detail.course) return;
  if (state.detail.loading) drawer.innerHTML = drawerSkeleton(state.detail.course);
  else if (state.detail.error) drawer.innerHTML = drawerError(state.detail.course, state.detail.error);
  else drawer.innerHTML = drawerLoaded(state.detail.course);
  $$('.js-cover-img', drawer).forEach((img) => {
    img.addEventListener('error', () => img.remove(), { once: true });
  });
}

function updateDrawerFavorite() {
  if (!state.detail.open || !state.detail.course) return;
  const fav = isFavorite(state.detail.course.NewID);
  const top = $('.round-btn.fav', $('#detailDrawer'));
  if (top) {
    top.classList.toggle('active', fav);
    top.title = fav ? '取消收藏' : '收藏课程';
    top.setAttribute('aria-label', top.title);
  }
  const secondary = $('.drawer-fav-secondary', $('#detailDrawer'));
  if (secondary) secondary.textContent = fav ? '★ 已收藏，点击取消' : '☆ 收藏这节课';
  const cardButton = $(`.fav-btn[data-id="${CSS.escape(String(state.detail.course.NewID))}"]`);
  if (cardButton) {
    cardButton.classList.toggle('active', fav);
    cardButton.title = fav ? '取消收藏' : '收藏课程';
  }
  const drawer = $('#detailDrawer');
  $$('.js-cover-img', drawer).forEach((img) => {
    img.addEventListener('error', () => img.remove(), { once: true });
  });
}

function closeDrawer() {
  if (!state.detail.open) return;
  state.detail.open = false;
  state.detailToken += 1;
  state.selectedCourseId = null;
  $('#drawerBackdrop').classList.add('hidden');
  $('#drawerBackdrop').setAttribute('aria-hidden', 'true');
  if (state.page !== 'downloads') renderCurrentList();
}

async function loadDetail(course) {
  const token = ++state.detailToken;
  state.detail.loading = true;
  state.detail.error = null;
  state.detail.info = null;
  state.detail.modes = {};
  renderDrawer();
  try {
    const result = await api.inspectCourse(course.NewID);
    if (token !== state.detailToken || !state.detail.open) return;
    state.detail.info = result.info;
    state.detail.modes = result.modes || {};
    state.detail.segmentCount = result.segmentCount || 0;
    state.detail.loading = false;
    renderDrawer();
  } catch (error) {
    if (token !== state.detailToken) return;
    state.detail.loading = false;
    state.detail.error = cleanError(error);
    if (isAuthError(error)) {
      closeDrawer();
      handleAuthExpired(state.detail.error);
      return;
    }
    if (isWebVpnAuthError(error)) {
      closeDrawer();
      openWebVpnModal({ afterAuth: 'courses', error: state.detail.error, check: false });
      return;
    }
    renderDrawer();
  }
}

function openDrawer(course) {
  state.selectedCourseId = course.NewID;
  state.detail = { open: true, course, info: null, modes: {}, segmentCount: 0, loading: true, error: null, mode: 'auto' };
  const backdrop = $('#drawerBackdrop');
  backdrop.classList.remove('hidden');
  backdrop.setAttribute('aria-hidden', 'false');
  if (state.page !== 'downloads') renderCurrentList();
  loadDetail(course);
}

function selectMode(mode) {
  if (!state.detail.modes || !state.detail.modes[mode]) return;
  state.detail.mode = mode;
  $$('.mode-card', $('#detailDrawer')).forEach((card) => card.classList.toggle('selected', card.dataset.mode === mode));
  const playButton = $('[data-action="play-now"]', $('#detailDrawer'));
  if (playButton) playButton.innerHTML = `${ICONS.play}直接播放 · ${MODE_META[mode].title}`;
  const enqueueButton = $('[data-action="enqueue"]', $('#detailDrawer'));
  if (enqueueButton) enqueueButton.innerHTML = `${ICONS.download}加入下载队列 · ${MODE_META[mode].title}`;
}

async function playCurrentFromDrawer() {
  const detail = state.detail;
  if (!detail.open || !detail.course || !detail.info || detail.loading) return;
  const info = detail.info;
  const course = {
    ...detail.course,
    Title: info.Title || detail.course.Title,
    Teachers: (info.Teachers || []).join('、') || detail.course.Teachers,
    CourseName: detail.course.CourseName || info.CourseName || '',
    StartTime: detail.course.StartTime || info.StartTime || '',
    Duration: detail.course.Duration || info.Duration || 0,
    Cover: detail.course.Cover || info.Cover || '',
  };
  const mode = detail.mode || 'auto';
  closeDrawer();
  await playProgressive(course, mode);
}

async function enqueueCurrent() {
  const detail = state.detail;
  if (!detail.open || !detail.course || !detail.info || detail.loading) return;
  const button = $('[data-action="enqueue"]', $('#detailDrawer'));
  if (button) button.disabled = true;
  try {
    const info = detail.info;
    const course = {
      ...detail.course,
      Title: info.Title || detail.course.Title,
      Teachers: (info.Teachers || []).join('、') || detail.course.Teachers,
    };
    await api.enqueueDownload(course, detail.mode || 'auto');
    closeDrawer();
    switchPage('downloads');
    showToast('已加入下载队列，可在下载管理中暂停或续传', 'success');
  } catch (error) {
    if (button) button.disabled = false;
    if (isAuthError(error)) {
      closeDrawer();
      handleAuthExpired(cleanError(error));
      return;
    }
    if (isWebVpnAuthError(error)) {
      closeDrawer();
      openWebVpnModal({ afterAuth: 'courses', error: cleanError(error), check: false });
      return;
    }
    showToast(cleanError(error), 'error');
  }
}

// ------------------------------------------------------------------ downloads
const STATE_LABELS = {
  queued: '排队中',
  downloading: '下载中',
  merging: '合并中',
  paused: '已暂停',
  completed: '已完成',
  failed: '下载失败',
};

function stateIcon(task) {
  if (task.state === 'completed') return ICONS.check;
  if (task.state === 'downloading') return ICONS.download;
  if (task.state === 'merging') return ICONS.merge;
  if (task.state === 'failed') return ICONS.alert;
  if (task.state === 'queued') return ICONS.queue;
  return ICONS.pause;
}

function progressPercent(task) {
  if (task.state === 'completed' || task.state === 'merging') return 100;
  return Math.max(0, Math.min(100, Math.round((task.progress?.overall || 0) * 100)));
}

function downloadInfoText(task) {
  const p = task.progress || {};
  if (task.state === 'downloading') {
    const filePart = p.totalFiles ? `第 ${p.currentFile || 1}/${p.totalFiles} 个文件` : '准备下载';
    const speed = p.speed > 0 ? `${humanSize(p.speed)}/s` : '正在获取速度…';
    const eta = p.eta != null ? `约剩 ${humanDuration(p.eta)}` : '计算剩余时间…';
    return `${filePart} · ${humanSize(p.downloaded || 0)} / ${humanSize(p.total || 0)} · ${speed} · ${eta}`;
  }
  if (task.state === 'queued') return '已加入队列，当前任务完成后会自动开始。';
  if (task.state === 'merging') return '分段下载完成，正在无损合并并校验成片…';
  if (task.state === 'paused') {
    if (task.error) return task.error;
    return `${humanSize(p.downloaded || 0)} / ${humanSize(p.total || 0)} 已保存，点击“继续”从断点恢复。`;
  }
  if (task.state === 'failed') return task.error || '下载失败，请重试。';
  if (task.state === 'completed') {
    const sizeText = humanSize(task.size || 0);
    const durationText = task.duration ? ` · 时长 ${humanDuration(task.duration)}` : '';
    const fileText = (task.files || []).length > 1 ? ` · ${task.files.length} 个文件` : '';
    return `${sizeText}${durationText}${fileText} · 完成于 ${formatLocalDateTime(task.completedAt)}`;
  }
  return task.error || '';
}

function downloadActions(task) {
  const id = escapeHtml(task.id);
  const livePlay = task.assetKey && ['downloading', 'merging', 'paused', 'failed'].includes(task.state)
    ? `<button class="action-btn soft" data-action="play-download" data-id="${id}" type="button">${ICONS.play}边下边播</button>`
    : '';
  if (task.state === 'downloading' || task.state === 'merging') {
    return `${livePlay}<button class="action-btn muted" data-action="pause" data-id="${id}" type="button">${ICONS.pause}暂停</button>`;
  }
  if (task.state === 'queued') {
    return `<button class="action-btn muted" data-action="pause" data-id="${id}" type="button">${ICONS.pause}暂停</button>`;
  }
  if (task.state === 'paused' || task.state === 'failed') {
    const auth = task.errorCode === 'AUTH_REQUIRED'
      ? `<button class="action-btn soft" data-action="login" type="button">重新登录</button>` : '';
    const vpnAuth = task.errorCode === 'WEBVPN_AUTH_REQUIRED'
      ? `<button class="action-btn soft" data-action="webvpn" type="button">重新认证 WebVPN</button>` : '';
    return `${auth}${vpnAuth}${livePlay}<button class="action-btn primary" data-action="resume" data-id="${id}" type="button">${ICONS.play}继续</button><button class="action-btn danger" data-action="remove" data-id="${id}" type="button" title="移除记录，文件会保留">${ICONS.trash}移除</button>`;
  }
  return `<button class="action-btn primary" data-action="play-download" title="使用内置播放器播放" data-id="${id}" type="button">${ICONS.play}播放</button>
    <button class="action-btn soft" data-action="showfolder" data-id="${id}" type="button">${ICONS.folder}打开文件夹</button>
    <button class="action-btn muted" data-action="remove" data-id="${id}" type="button" title="仅移除记录，不删除文件">${ICONS.trash}移除记录</button>`;
}

function downloadCardMarkup(task) {
  const percent = progressPercent(task);
  const info = downloadInfoText(task);
  const errorClass = task.state === 'failed' ? 'error' : task.state === 'completed' && task.warning ? 'warning' : '';
  const when = task.state === 'completed' ? task.completedAt : task.createdAt;
  const subtitleBits = [task.trackLabel || task.mode, formatLocalDateTime(when)];
  if (task.state === 'completed' && (task.files || []).length > 1) subtitleBits.push(`${task.files.length} 个文件`);
  const infoText = task.warning && task.state === 'completed' ? `${info} · ${task.warning}` : info;
  return `<article class="dl-card" data-task-id="${escapeHtml(task.id)}" data-state="${escapeHtml(task.state)}">
    <div class="dl-main-row">
      <div class="dl-state-icon ${escapeHtml(task.state)}">${stateIcon(task)}</div>
      <div class="dl-info-col">
        <div class="dl-title-row"><h3 title="${escapeHtml(task.title)}">${escapeHtml(shortTitle(task.title))}</h3><span class="state-pill ${escapeHtml(task.state)}">${escapeHtml(STATE_LABELS[task.state] || task.state)}</span></div>
        <div class="dl-sub">${escapeHtml(subtitleBits.join(' · '))}</div>
      </div>
      <div class="dl-actions">${downloadActions(task)}</div>
    </div>
    <div class="dl-progress-row">
      <div class="dl-bar"><div class="dl-bar-fill" data-role="bar" style="width:${percent}%"></div></div>
      <span class="dl-percent" data-role="percent">${percent}%</span>
    </div>
    <div class="dl-status-line ${errorClass}" data-role="info">${task.state === 'failed' ? ICONS.alert : task.state === 'completed' ? ICONS.check : ICONS.info}<span>${escapeHtml(infoText)}</span></div>
  </article>`;
}

function updateDownloadStats() {
  const tasks = state.tasks || [];
  const active = tasks.filter((task) => ['queued', 'downloading', 'merging'].includes(task.state)).length;
  const done = tasks.filter((task) => task.state === 'completed').length;
  const totalSize = tasks.filter((task) => task.state === 'completed').reduce((sum, task) => sum + (Number(task.size) || 0), 0);
  if ($('#statActive')) $('#statActive').textContent = String(active);
  if ($('#statDone')) $('#statDone').textContent = String(done);
  if ($('#statSize')) $('#statSize').textContent = humanSize(totalSize);
  if ($('#downloadSummary')) {
    $('#downloadSummary').textContent = tasks.length ? `共 ${tasks.length} 个任务 · ${active} 个进行中` : '还没有任务';
  }
  updateBadges();
}

function downloadSignature(tasks) {
  return tasks.map((task) => [task.id, task.state, (task.files || []).length, task.errorCode || '', task.error || '', task.warning || '', task.title].join('~')).join('|');
}

function renderDownloads() {
  updateDownloadStats();
  updateDownloadDirLabels();
  state.downloadsSignature = downloadSignature(state.tasks || []);
  const grid = $('#downloadsGrid');
  const tasks = state.tasks || [];
  if (!tasks.length) {
    grid.innerHTML = emptyStateMarkup('download', '还没有下载任务', '去课程库挑一节录播，选择想要的画面后点击“加入下载队列”，任务就会出现在这里。', '去挑选课程', 'goto-courses');
    return;
  }
  grid.innerHTML = tasks.map(downloadCardMarkup).join('');
}

function patchDownloads() {
  updateDownloadStats();
  for (const task of state.tasks || []) {
    const card = $(`.dl-card[data-task-id="${CSS.escape(String(task.id))}"]`);
    if (!card) continue;
    const percent = progressPercent(task);
    const fill = $('[data-role="bar"]', card);
    if (fill) fill.style.width = `${percent}%`;
    const percentEl = $('[data-role="percent"]', card);
    if (percentEl) percentEl.textContent = `${percent}%`;
    const infoEl = $('[data-role="info"] span', card);
    if (infoEl) infoEl.textContent = downloadInfoText(task);
  }
}

function handleDownloadsUpdate(tasks) {
  state.tasks = Array.isArray(tasks) ? tasks : [];
  updateDownloadStats();
  if (state.page === 'downloads') {
    const signature = downloadSignature(state.tasks);
    if (signature !== state.downloadsSignature) renderDownloads();
    else patchDownloads();
  }
  scheduleMediaReload();
}

// ------------------------------------------------------------------ directory / settings
async function chooseDownloadDir() {
  try {
    const result = await api.chooseDownloadDir();
    if (!result) return;
    state.settings = { ...state.settings, downloadDir: result.downloadDir };
    updateDownloadDirLabels();
    if (state.page === 'downloads') renderDownloads();
    if (state.detail.open) renderDrawer();
    showToast('下载保存位置已更新', 'success');
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

async function openDownloadDir() {
  try {
    await api.openDownloadDir();
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

// ------------------------------------------------------------------ media library helpers
function currentMediaItem(id) {
  return state.media.items.find((item) => String(item.newId) === String(id)) || null;
}

function mediaProgressPercent(item) {
  if (!item) return 0;
  if (item.completed) return 100;
  const duration = Number(item.duration) || 0;
  if (duration <= 0) return 0;
  return Math.max(0, Math.min(100, Math.round(((Number(item.position) || 0) / duration) * 100)));
}

function tagChipsHtml(tags, { removable = false, filterable = false, activeTag = null } = {}) {
  return (Array.isArray(tags) ? tags : []).filter(Boolean).map((tag) => {
    const safe = escapeHtml(tag);
    if (removable) {
      return `<span class="tag-chip removable">${safe}<button class="tag-remove" data-action="remove-tag" data-tag="${safe}" type="button" aria-label="移除标签 ${safe}">×</button></span>`;
    }
    if (filterable) {
      return `<button class="tag-chip ${state.player.tag === tag ? 'active' : ''}" data-action="filter-tag" data-tag="${safe}" type="button">#${safe}</button>`;
    }
    return `<span class="tag-chip">#${safe}</span>`;
  }).join('');
}

function mediaSourceBadges(item) {
  const badges = [];
  if (item.online) badges.push('<span class="source-badge online">在线</span>');
  if (item.local) badges.push('<span class="source-badge local">已下载</span>');
  if (item.cached) badges.push('<span class="source-badge cache">已缓存</span>');
  if (item.favorite) badges.push('<span class="source-badge fav">已收藏</span>');
  return badges.join('');
}

function mediaCardMarkup(item) {
  const id = escapeHtml(item.newId);
  const pct = mediaProgressPercent(item);
  const playAction = item.online ? 'play-online' : 'play-media';
  const cover = item.cover && /^https?:\/\//i.test(item.cover)
    ? `<img alt="" loading="lazy" src="${escapeHtml(item.cover)}">` : '';
  const tags = tagChipsHtml(item.tags || []);
  const course = [item.courseName, item.teacher].filter(Boolean).join(' · ');
  const progressText = item.completed ? '已看完' : pct > 0 ? `已看 ${pct}%` : item.online && !item.local && !item.cached ? '在线可播' : humanSize(item.size || item.cacheSize);
  const cacheAction = item.online && !item.local && !item.cached
    ? `<button class="media-cache-btn" data-action="cache-online" data-id="${id}" type="button" title="仅缓存，不开始播放">${ICONS.download}缓存</button>` : '';
  return `<article class="media-card" data-action="${playAction}" data-id="${id}" tabindex="0" role="button" aria-label="播放 ${escapeHtml(shortTitle(item.title))}">
    <div class="media-thumb">
      ${cover}
      <div class="media-source-badges">${mediaSourceBadges(item)}</div>
      <span class="media-play-mark">${ICONS.play}</span>
      <span class="media-duration">${escapeHtml(humanDuration(item.duration))}</span>
    </div>
    <div class="media-body">
      <h3 class="media-title">${escapeHtml(shortTitle(item.title))}</h3>
      <div class="media-meta"><span>${escapeHtml(course || '课程信息暂缺')}</span><span>${escapeHtml(formatDateTime(item.startTime))}</span></div>
      <div class="media-progress">
        <div class="mini-progress"><span style="width:${pct}%"></span></div>
        <small>${progressText}</small>
      </div>
      ${tags ? `<div class="media-tags">${tags}</div>` : ''}
      <div class="media-card-actions">
        <button class="media-play-btn" data-action="${playAction}" data-id="${id}" type="button">${ICONS.play}${pct > 0 && !item.completed ? '继续播放' : '立即播放'}</button>
        ${cacheAction}
      </div>
    </div>
  </article>`;
}

function recentCourseMarkup(item) {
  const playAction = item.online ? 'play-online' : 'play-media';
  const id = escapeHtml(item.newId);
  const pct = mediaProgressPercent(item);
  const cover = item.cover && /^https?:\/\//i.test(item.cover)
    ? `<img alt="" src="${escapeHtml(item.cover)}">` : ICONS.play;
  return `<button class="recent-course" data-action="${playAction}" data-id="${id}" type="button">
    <span class="recent-course-cover">${cover}</span>
    <span class="recent-course-copy"><strong>${escapeHtml(shortTitle(item.title))}</strong><small>${escapeHtml(item.courseName || item.teacher || '智慧课堂录播')}</small><span class="mini-progress"><span style="width:${pct}%"></span></span></span>
    <span class="recent-course-action">${pct > 0 && !item.completed ? `续播 ${pct}%` : '播放'}</span>
  </button>`;
}

function cacheTaskPercent(task) {
  if (!task) return 0;
  return Math.max(0, Math.min(100, Math.round((Number(task.progress?.overall) || 0) * 100)));
}

const CACHE_STATE_LABELS = {
  queued: '排队中',
  downloading: '缓存中',
  merging: '合并中',
  paused: '已暂停',
  failed: '缓存失败',
  completed: '已缓存',
};

function cacheTaskMarkup(task) {
  const percent = cacheTaskPercent(task);
  const id = escapeHtml(task.id);
  let actions = '';
  if (['queued', 'downloading', 'merging'].includes(task.state)) {
    actions = `<button data-cache-action="pause" data-id="${id}" type="button">暂停</button>`;
  } else if (['paused', 'failed'].includes(task.state)) {
    actions = `<button data-cache-action="resume" data-id="${id}" type="button">继续</button><button data-cache-action="remove" data-id="${id}" type="button">移除</button>`;
  } else if (task.state === 'completed') {
    actions = `<button data-cache-action="remove" data-id="${id}" type="button">移除缓存</button>`;
  }
  const info = task.error || task.progress?.currentName
    ? `${task.error || `正在处理 ${task.progress.currentName}`}`
    : `${CACHE_STATE_LABELS[task.state] || task.state} · ${percent}%`;
  return `<div class="cache-task" data-cache-id="${id}">
    <div class="cache-task-main">
      <span class="cache-task-title">${escapeHtml(shortTitle(task.title))}</span>
      <span class="cache-task-meta">${escapeHtml(info)}${task.state === 'downloading' ? ` · ${humanSize(task.progress?.downloaded || 0)} / ${humanSize(task.progress?.total || 0)}` : ''}</span>
      <div class="mini-progress" style="margin-top:6px"><span style="width:${percent}%"></span></div>
    </div>
    <div class="cache-task-actions">${actions}</div>
  </div>`;
}

function renderCacheQueue() {
  const host = $('#cacheQueueSection');
  if (!host) return;
  const tasks = (state.media.cacheTasks || []).filter((task) => task.state !== 'completed');
  if (!tasks.length) {
    host.innerHTML = '';
    return;
  }
  host.innerHTML = `<div class="cache-queue-section"><h3>播放缓存队列</h3><p>缓存完成后会自动出现在本地媒体库中；暂停后可继续。</p>${tasks.map(cacheTaskMarkup).join('')}</div>`;
}

function playerLibraryItems() {
  const merged = new Map();
  for (const course of state.user ? (state.courses || []) : []) {
    const id = String(course.NewID);
    const item = playerItemForCourse(course);
    merged.set(id, { ...item, newId: id, online: true, course, favorite: isFavorite(id) });
  }
  for (const media of state.media.items || []) {
    const id = String(media.newId);
    const online = merged.get(id);
    merged.set(id, {
      ...(online || {}),
      ...media,
      newId: id,
      online: Boolean(state.user && online),
      course: media.course || online?.course || findCourse(id),
      favorite: isFavorite(id) || Boolean(media.favorite),
    });
  }
  return [...merged.values()];
}

function filteredMediaItems() {
  const keyword = state.player.query.trim().toLowerCase();
  return playerLibraryItems().filter((item) => {
    if (state.player.scope === 'online' && !item.online) return false;
    if (state.player.scope === 'local' && !item.local) return false;
    if (state.player.scope === 'cache' && !item.cached) return false;
    if (state.player.scope === 'favorites' && !isFavorite(item.newId)) return false;
    if (state.player.tag && !(item.tags || []).includes(state.player.tag)) return false;
    if (!keyword) return true;
    const haystack = [item.title, item.courseName, item.teacher, ...(item.tags || [])].join(' ').toLowerCase();
    return haystack.includes(keyword);
  }).sort((a, b) => {
    const aTime = a.lastPlayedAt || a.startTime || '';
    const bTime = b.lastPlayedAt || b.startTime || '';
    return String(bTime).localeCompare(String(aTime));
  });
}

function renderPlayerLibrary() {
  if (state.page !== 'player' || !state.player.showLibrary) return;
  const items = playerLibraryItems();
  const localCount = items.filter((item) => item.local).length;
  const onlineCount = items.filter((item) => item.online).length;
  const cacheCount = items.filter((item) => item.cached).length;
  const favoriteCount = items.filter((item) => isFavorite(item.newId)).length;
  $('#playerCount').textContent = String(items.length);
  $('#playerCachedCount').textContent = String(cacheCount);
  $('#playerFavCount').textContent = String(favoriteCount);
  $('#playerCacheSize').textContent = humanSize(state.media.cache?.bytes || 0);
  const progressive = $('#progressiveToggle');
  const autoplay = $('#autoplayNextToggle');
  if (progressive) progressive.checked = Boolean(state.settings.progressivePlayback);
  if (autoplay) autoplay.checked = state.settings.autoplayNext !== false;
  $$('#playerScopeChips .filter-chip').forEach((chip) => chip.classList.toggle('active', chip.dataset.scope === state.player.scope));
  $('#playerTagFilters').innerHTML = (state.media.allTags || []).map((tag) => (
    `<button class="tag-chip ${state.player.tag === tag ? 'active' : ''}" data-action="filter-tag" data-tag="${escapeHtml(tag)}" type="button">#${escapeHtml(tag)}</button>`
  )).join('');
  const list = filteredMediaItems();
  const grid = $('#playerLibraryGrid');
  const recentHost = $('#playerRecentSection');
  const showRecent = state.player.scope === 'all' && !state.player.query.trim() && !state.player.tag && list.length > 0;
  recentHost.innerHTML = showRecent ? `<section class="player-recent"><div class="player-recent-head"><div><span class="eyebrow">CONTINUE WATCHING</span><h3>继续观看与最近课程</h3></div><span>${Math.min(4, list.length)} 节快捷入口</span></div><div class="recent-course-grid">${list.slice(0, 4).map(recentCourseMarkup).join('')}</div></section>` : '';
  if (state.media.error && !items.length) {
    grid.innerHTML = emptyStateMarkup('error', '媒体库读取失败', state.media.error, '重试', 'reload-media');
    $('#playerListMeta').textContent = '读取失败';
  } else if (state.coursesError && !items.length) {
    grid.innerHTML = emptyStateMarkup('error', '在线课程加载失败', state.coursesError, '重新加载', 'retry-player-courses');
    $('#playerListMeta').textContent = '在线课程不可用';
  } else if (!items.length && state.coursesLoading) {
    grid.innerHTML = Array.from({ length: 4 }, () => '<div class="skeleton-card"></div>').join('');
    $('#playerListMeta').textContent = '正在加载在线课程与本地媒体…';
  } else if (!items.length) {
    grid.innerHTML = emptyStateMarkup('favorite', '还没有可播放的课程', '登录后在线课程会出现在这里；本地缓存与下载也会在同一个入口显示。', '刷新课程与媒体', 'reload-media');
    $('#playerListMeta').textContent = '0 节可播放';
  } else if (!list.length) {
    grid.innerHTML = emptyStateMarkup('search', '没有匹配的课程', '尝试更换筛选条件，或清空搜索关键词与标签。', '清空筛选', 'reset-player-filter');
    $('#playerListMeta').textContent = `筛选后 0 / ${items.length} 条`;
  } else {
    grid.innerHTML = list.map(mediaCardMarkup).join('');
    $('#playerListMeta').textContent = `${list.length} 条可播放${list.length !== items.length ? ` · 共 ${items.length} 条` : ''} · 在线 ${onlineCount}${localCount ? ` · 本地下载 ${localCount}` : ''}`;
  }
  $('#playerListTitle').textContent = state.player.scope === 'all' ? '最近课程 · 在线与本地' : '筛选结果';
  $('#playerListHint').textContent = state.coursesLoading ? '正在更新在线课程…' : state.coursesError ? '在线刷新失败，显示已缓存课程' : '';
  renderCacheQueue();
}

function scheduleMediaReload() {
  clearTimeout(scheduleMediaReload.timer);
  scheduleMediaReload.timer = setTimeout(() => {
    if (state.media.loaded) loadMedia({ silent: true });
  }, 450);
}

async function loadMedia({ silent = false } = {}) {
  if (state.media.loading) return;
  state.media.loading = true;
  if (!silent) state.media.error = null;
  try {
    const payload = await api.listMedia();
    state.media = {
      ...state.media,
      ...payload,
      cache: payload.cache || state.media.cache,
      tags: payload.tags || {},
      allTags: payload.allTags || [],
      items: Array.isArray(payload.items) ? payload.items : [],
      cacheTasks: Array.isArray(payload.cacheTasks) ? payload.cacheTasks : [],
      loaded: true,
      loading: false,
      error: null,
    };
    if (state.player.activeId) {
      const updated = currentMediaItem(state.player.activeId);
      if (updated) state.player.item = updated;
      if (state.player.showLibrary === false) {
        renderTheaterMeta();
        renderSummary();
      }
    }
  } catch (error) {
    state.media.loading = false;
    state.media.error = cleanError(error);
  }
  updateBadges();
  const offlineBtn = $('#loginOfflinePlayerBtn');
  if (offlineBtn) offlineBtn.classList.toggle('hidden', !(state.media.items || []).length);
  if (state.page === 'player') {
    if (state.player.showLibrary) renderPlayerLibrary();
  }
  if (state.aggregation.loaded) refreshAggregationData();
}

function ensureMediaLoaded(force = false) {
  if (!state.media.loaded || force) loadMedia();
}

// ------------------------------------------------------------------ course aggregation
function visibleAggregationGroups() {
  const keyword = state.aggregation.query.trim().toLowerCase();
  let groups = [...(state.aggregation.groups || [])];
  if (keyword) {
    groups = groups.filter((group) => {
      const haystack = [
        group.name,
        group.teacher,
        ...(group.teachers || []),
        ...(group.tags || []),
        ...(group.lectures || []).map((lecture) => `${lecture.Title} ${lecture.Teachers}`),
      ].join(' ').toLowerCase();
      return haystack.includes(keyword);
    });
  }
  const sort = state.aggregation.sort;
  groups.sort((a, b) => {
    if (sort === 'name') return a.name.localeCompare(b.name, 'zh-CN');
    if (sort === 'progress') return (b.progress || 0) - (a.progress || 0) || String(b.latestStartTime || '').localeCompare(String(a.latestStartTime || ''));
    if (sort === 'count') return b.lectureCount - a.lectureCount || String(b.latestStartTime || '').localeCompare(String(a.latestStartTime || ''));
    return String(b.latestStartTime || '').localeCompare(String(a.latestStartTime || ''));
  });
  return groups;
}

function aggCardMarkup(group) {
  const key = escapeHtml(group.key);
  const cover = group.cover && /^https?:\/\//i.test(group.cover) ? `<img alt="" loading="lazy" src="${escapeHtml(group.cover)}">` : '';
  const progress = Math.round((Number(group.progress) || 0) * 100);
  return `<article class="agg-card" data-agg-action="open" data-key="${key}" tabindex="0" role="button" aria-label="查看 ${escapeHtml(group.name)} 聚合详情">
    <div class="agg-cover">
      ${cover}
      <span class="agg-cover-mark">${escapeHtml(group.name.slice(0, 6))}</span>
      <span class="agg-cover-pill">${group.lectureCount} 节录播</span>
    </div>
    <div class="agg-body">
      <div class="agg-title-row">
        <h3 class="agg-name">${escapeHtml(group.name)}</h3>
        <span class="agg-teacher">${escapeHtml(group.teacher)}</span>
      </div>
      <div class="agg-meta-row">
        <span class="agg-meta-chip">${ICONS.clock}${escapeHtml(humanDuration(group.totalDuration))}</span>
        <span class="agg-meta-chip good">已本地化 ${group.mediaCount}</span>
        ${group.cacheCount ? `<span class="agg-meta-chip">已缓存 ${group.cacheCount}</span>` : ''}
        ${group.favoriteCount ? `<span class="agg-meta-chip fav">★ ${group.favoriteCount}</span>` : ''}
        ${group.watchedCount ? `<span class="agg-meta-chip warm">已看完 ${group.watchedCount}</span>` : ''}
      </div>
      <div class="agg-progress-line">
        <div class="mini-progress"><span style="width:${progress}%"></span></div>
        <span class="agg-progress-text">${progress ? `学习进度 ${progress}%` : '尚未开始学习'}</span>
      </div>
      ${group.tags.length ? `<div class="agg-card-tags">${tagChipsHtml(group.tags.slice(0, 4))}${group.tags.length > 4 ? `<span class="agg-progress-text">+${group.tags.length - 4}</span>` : ''}</div>` : ''}
    </div>
  </article>`;
}

function modeForLecture(newId) {
  return state.aggregation.modes[String(newId)] || 'auto';
}

function lectureRowMarkup(lecture) {
  const id = escapeHtml(lecture.NewID);
  const media = lecture.media;
  const playable = Boolean(media && (media.local || media.cached));
  const mode = modeForLecture(lecture.NewID);
  const tags = tagChipsHtml(lecture.tags || []);
  const status = [];
  if (media?.local) status.push('<span class="soft-badge">已下载</span>');
  if (media?.cached) status.push('<span class="soft-badge">已缓存</span>');
  if (playable) status.push(`<span class="soft-badge">可播放</span>`);
  if (lecture.favorite) status.push('<span class="soft-badge">★ 已收藏</span>');
  const primary = `<button class="action-btn primary" data-agg-action="play" data-id="${id}" type="button">${ICONS.play}${playable ? '播放' : '直接播放'}</button>`;
  const cacheButton = !playable
    ? `<button class="action-btn soft" data-agg-action="cache" data-id="${id}" type="button">${ICONS.download}仅缓存</button>` : '';
  return `<article class="agg-lecture-row">
    <div class="agg-lecture-main">
      <div class="agg-lecture-title-row">
        <h4 class="agg-lecture-title">${escapeHtml(shortTitle(lecture.Title))}</h4>
        ${status.join('')}
      </div>
      <div class="agg-lecture-meta">
        <span>${escapeHtml(formatDateTime(lecture.StartTime))}</span>
        <span>${escapeHtml(humanDuration(lecture.Duration))}</span>
        ${media && media.position > 0 ? `<span>已看 ${mediaProgressPercent(media)}%</span>` : ''}
        ${lecture.Teachers ? `<span>${escapeHtml(lecture.Teachers)}</span>` : ''}
      </div>
      ${tags ? `<div class="agg-lecture-tags">${tags}</div>` : ''}
    </div>
    <div class="agg-lecture-actions">
      <select data-agg-mode data-id="${id}" title="直接播放 / 缓存使用的轨道" aria-label="选择轨道">
        <option value="auto" ${mode === 'auto' ? 'selected' : ''}>主画面</option>
        <option value="VGA" ${mode === 'VGA' ? 'selected' : ''}>课件录屏</option>
      </select>
      ${primary}
      ${cacheButton}
      <button class="action-btn muted" data-agg-action="favorite" data-id="${id}" type="button">${lecture.favorite ? '★ 已收藏' : '☆ 收藏'}</button>
      <button class="action-btn muted" data-agg-action="detail" data-id="${id}" type="button">下载选项</button>
    </div>
  </article>`;
}

function renderAggregationDetail(group) {
  const detail = $('#aggDetail');
  if (!group) {
    detail.classList.add('hidden');
    detail.innerHTML = '';
    return;
  }
  const topics = group.lectures.filter((lecture) => lecture.media && (lecture.media.local || lecture.media.cached)).length;
  detail.classList.remove('hidden');
  detail.innerHTML = `<div class="agg-detail-head">
      <button class="ghost-btn" data-agg-action="back" type="button">← 返回课程聚合</button>
      <span class="eyebrow" style="margin-top:16px">COURSE GROUP</span>
      <h2>${escapeHtml(group.name)}</h2>
      <p>${escapeHtml(group.teacher)} · ${group.lectureCount} 节录播 · 最近更新 ${escapeHtml(group.latestStartTime ? formatDateTime(group.latestStartTime) : '—')}</p>
      <div class="agg-detail-stats">
        <div class="agg-detail-stat"><strong>${group.lectureCount}</strong><small>课程录播</small></div>
        <div class="agg-detail-stat"><strong>${topics}</strong><small>可直接播放</small></div>
        <div class="agg-detail-stat"><strong>${group.cacheCount}</strong><small>已缓存</small></div>
        <div class="agg-detail-stat"><strong>${group.favoriteCount}</strong><small>已收藏</small></div>
        <div class="agg-detail-stat"><strong>${escapeHtml(humanDuration(group.totalDuration))}</strong><small>总时长</small></div>
      </div>
      ${group.tags.length ? `<div class="agg-detail-actions">${tagChipsHtml(group.tags)}</div>` : ''}
    </div>
    <div class="agg-lecture-toolbar">
      <h3>课程录播</h3>
      <span>${topics} / ${group.lectureCount} 节已有本地副本；未缓存课程可直接在线播放，也可选择轨道后仅缓存；开启“边播边存”时播放会同时缓存</span>
    </div>
    <div class="agg-lecture-list">${group.lectures.map(lectureRowMarkup).join('')}</div>`;
}

function renderAggregation() {
  if (state.page !== 'aggregation') return;
  const groups = state.aggregation.groups || [];
  const lectureCount = groups.reduce((sum, group) => sum + (Number(group.lectureCount) || 0), 0);
  $('#aggCourseCount').textContent = state.aggregation.loaded ? String(groups.length) : '—';
  $('#aggLectureCount').textContent = state.aggregation.loaded ? String(lectureCount) : '—';
  $('#aggMediaCount').textContent = String((state.media.items || []).length);
  $('#aggCacheSize').textContent = humanSize(state.media.cache?.bytes || 0);
  const browser = $('#aggBrowser');
  const detailHost = $('#aggDetail');
  if (state.aggregation.detailKey) {
    const group = groups.find((item) => item.key === state.aggregation.detailKey);
    if (group) {
      browser.classList.add('hidden');
      renderAggregationDetail(group);
      return;
    }
    state.aggregation.detailKey = null;
  }
  browser.classList.remove('hidden');
  detailHost.classList.add('hidden');
  detailHost.innerHTML = '';
  const grid = $('#aggGrid');
  if (state.aggregation.error) {
    grid.innerHTML = emptyStateMarkup('error', '课程聚合读取失败', state.aggregation.error, '重试', 'retry-aggregation');
    $('#aggListMeta').textContent = '读取失败';
    $('#aggListHint').textContent = '';
    return;
  }
  if (state.aggregation.loading && !state.aggregation.loaded) {
    grid.innerHTML = Array.from({ length: 6 }, () => '<div class="skeleton-card"></div>').join('');
    $('#aggListMeta').textContent = '正在聚合课程与本地媒体…';
    $('#aggListHint').textContent = '';
    return;
  }
  if (!groups.length) {
    grid.innerHTML = emptyStateMarkup('download', '还没有可聚合的课程', '先刷新课程库，或确认当前账号的录播列表不为空。', '刷新课程库', 'retry-aggregation');
    $('#aggListMeta').textContent = '0 门课程';
    $('#aggListHint').textContent = '';
    return;
  }
  const list = visibleAggregationGroups();
  const shown = list.slice(0, state.aggregation.visibleCount);
  const remaining = list.length - shown.length;
  grid.innerHTML = `${shown.map(aggCardMarkup).join('')}${remaining > 0
    ? `<div class="agg-more-wrap"><button class="load-more-btn" data-agg-action="load-more" type="button">加载更多 · 还有 ${remaining} 门课程</button></div>`
    : ''}`;
  $('#aggListMeta').textContent = state.aggregation.query.trim()
    ? `找到 ${list.length} 门课程 · 共 ${groups.length} 门`
    : `共 ${groups.length} 门课程 · ${lectureCount} 节录播`;
  $('#aggListHint').textContent = `${state.aggregation.mediaCount || (state.media.items || []).length} 节可本地播放`;
}

async function refreshAggregationData() {
  if (!state.aggregation.loaded) return;
  try {
    const result = await api.getGroupedCourses();
    state.aggregation.groups = Array.isArray(result.groups) ? result.groups : [];
    state.aggregation.visibleCount = Math.max(12, state.aggregation.visibleCount || 0);
    state.aggregation.catalogCount = result.catalogCount || 0;
    state.aggregation.mediaCount = result.mediaCount || 0;
    state.aggregation.error = null;
  } catch {
    // 保留旧分组，等下一次刷新重试
  }
  updateBadges();
  if (state.page === 'aggregation') renderAggregation();
}

async function loadAggregation(force = false) {
  if (state.aggregation.loading) return;
  state.aggregation.loading = true;
  state.aggregation.error = null;
  if (force) state.aggregation.visibleCount = 12;
  if (state.page === 'aggregation') renderAggregation();
  try {
    if (state.user && (force || !state.coursesLoaded)) await loadCourses();
    const result = await api.getGroupedCourses();
    state.aggregation.groups = Array.isArray(result.groups) ? result.groups : [];
    state.aggregation.catalogCount = result.catalogCount || 0;
    state.aggregation.mediaCount = result.mediaCount || 0;
    state.aggregation.loaded = true;
  } catch (error) {
    state.aggregation.error = cleanError(error);
    if (isAuthError(error)) handleAuthExpired(state.aggregation.error);
  } finally {
    state.aggregation.loading = false;
  }
  updateBadges();
  if (state.page === 'aggregation') renderAggregation();
}

function ensureAggregation() {
  if (!state.aggregation.loaded && !state.aggregation.loading) loadAggregation();
  else renderAggregation();
}

function openAggregationDetail(key) {
  state.aggregation.detailKey = key;
  renderAggregation();
}

function closeAggregationDetail() {
  state.aggregation.detailKey = null;
  renderAggregation();
}

async function cacheLecture(course, mode = 'auto') {
  try {
    const result = await api.enqueueCache(course, mode);
    showToast(result.completed ? '这条录播已在播放缓存中' : '已加入播放缓存队列', 'success');
    scheduleMediaReload();
  } catch (error) {
    if (isAuthError(error)) handleAuthExpired(cleanError(error));
    else if (isWebVpnAuthError(error)) openWebVpnModal({ afterAuth: 'aggregation', error: cleanError(error), check: false });
    else showToast(cleanError(error), 'error');
  }
}

async function playLecture(course, mode = 'auto') {
  if (state.user && findCourse(course.NewID)) {
    await playProgressive(course, mode === 'auto' ? 'VGA' : mode);
    return;
  }
  if (currentMediaItem(course.NewID)) {
    await playMedia(course.NewID);
    return;
  }
  await playProgressive(course, mode);
}

// ------------------------------------------------------------------ player & theater
function currentPrimaryTrack() {
  return (state.player.tracks || []).find((track) => track.id === state.player.primaryTrackId) || null;
}

function currentSecondaryTrack() {
  if (!['compare', 'focus'].includes(state.player.viewMode)) return null;
  return (state.player.tracks || []).find((track) => track.id === state.player.secondaryTrackId && track.id !== state.player.primaryTrackId) || null;
}

function playerTotalDuration() {
  return Math.max(Number(state.player.totalDuration) || 0, PlayerView.partsDuration(state.player.parts));
}

function partOffset(index, parts = state.player.parts) {
  return PlayerView.partOffset(parts, index);
}

function playerOverallPosition() {
  const video = $('#videoPlayer');
  return PlayerView.overallPosition(state.player.parts, state.player.partIndex, video?.currentTime);
}

function mapOverallToPart(seconds, parts = state.player.parts, duration = playerTotalDuration()) {
  return PlayerView.mapOverallToParts(seconds, parts, duration);
}

let renderedTrackSignature = '';
function renderTrackControls() {
  const shell = $('#videoShell');
  if (!shell) return;
  const tracks = state.player.tracks || [];
  const primary = currentPrimaryTrack();
  const secondary = currentSecondaryTrack();
  const signature = [state.player.activeId, state.player.viewMode, state.player.primaryTrackId, state.player.secondaryTrackId, ...tracks.map((track) => track.id)].join('|');
  if (signature !== renderedTrackSignature) {
    renderedTrackSignature = signature;
    $('#trackSwitch').innerHTML = tracks.map((track) => `<button class="track-switch-btn ${track.id === state.player.primaryTrackId ? 'active' : ''}" data-track-id="${escapeHtml(track.id)}" type="button" aria-pressed="${track.id === state.player.primaryTrackId}">${track.kind === 'slides' ? ICONS.monitor : ICONS.camera}${escapeHtml(track.label)}</button>`).join('');
  }
  shell.dataset.viewMode = state.player.viewMode;
  shell.dataset.primaryTrack = primary?.id || '';
  shell.dataset.secondaryTrack = secondary?.id || '';
  shell.dataset.viewSessionId = state.player.viewSessionId || '';
  $('#videoStage').dataset.viewMode = state.player.viewMode;
  $('#videoPlayer').dataset.trackId = primary?.id || '';
  $('#primaryVideoPane').dataset.trackId = primary?.id || '';
  $('#secondaryVideoPane').dataset.trackId = secondary?.id || '';
  $('#videoPlayer').setAttribute('aria-label', `主画面：${primary?.label || '单视角'}`);
  $('#secondaryVideoPlayer').setAttribute('aria-label', `次画面：${secondary?.label || '第二视角'}，静音`);
  $('#primaryTrackLabel').textContent = primary?.label || '单视角';
  $('#secondaryTrackLabel').textContent = secondary?.label || '第二视角';
  $('#secondaryVideoPane').hidden = !secondary;
  $('#singleViewBtn').classList.toggle('active', state.player.viewMode === 'single');
  $('#singleViewBtn').setAttribute('aria-pressed', String(state.player.viewMode === 'single'));
  $('#compareViewBtn').classList.toggle('active', state.player.viewMode === 'compare');
  $('#compareViewBtn').setAttribute('aria-pressed', String(state.player.viewMode === 'compare'));
  for (const mode of ['focus', 'compare']) {
    const button = $(`#${mode}ViewBtn`);
    button.classList.toggle('active', state.player.viewMode === mode);
    button.setAttribute('aria-pressed', String(state.player.viewMode === mode));
    button.disabled = tracks.length < 2;
  }
  $('#swapTracksBtn').disabled = !secondary;
  $('#viewStatus').textContent = secondary ? `${primary?.label || '主画面'} + ${secondary.label} · 同步` : `${primary?.label || '单视角'}${tracks.length < 2 ? ' · 仅此视角' : ''}`;
  $$('#trackSwitch [data-track-id]').forEach((button) => {
    const active = button.dataset.trackId === state.player.primaryTrackId;
    button.classList.toggle('active', active);
    button.setAttribute('aria-pressed', String(active));
  });
}

function stopSecondaryVideo() {
  const secondary = $('#secondaryVideoPlayer');
  state.player.secondaryShouldAutoplay = false;
  state.player.secondaryPendingSeek = null;
  state.player.secondaryParts = [];
  if (secondary) {
    try { secondary.pause(); } catch { /* ignore */ }
    secondary.removeAttribute('src');
    secondary.load();
    secondary.dataset.trackId = '';
    secondary.dataset.partKey = '';
  }
}

function playbackRequestForActive(positionMs, track = currentPrimaryTrack()) {
  const request = PlayerView.playbackRequest(state.player.source || {}, track, state.player.activeId, positionMs);
  // Local previews resolve the selected download through request.downloadTaskId.
  if (state.player.local) request.assetKey = null;
  return request;
}

function playerItemForCourse(course) {
  const existing = currentMediaItem(course.NewID);
  if (existing) return existing;
  return {
    newId: String(course.NewID),
    title: course.Title || '未命名录播',
    courseName: course.CourseName || (window.LibraryAggregation ? window.LibraryAggregation.deriveCourseName(course) : ''),
    teacher: course.Teachers || '',
    startTime: course.StartTime || '',
    duration: Number(course.Duration) || 0,
    cover: course.Cover || '',
    course,
    tags: state.media.tags[String(course.NewID)] || [],
    favorite: isFavorite(course.NewID),
    position: 0,
    completed: false,
    local: false,
    cached: false,
    size: 0,
  };
}

function buildMediaPlaylist(targetItem) {
  if (!targetItem) return [];
  const all = playerLibraryItems();
  if (!all.some((item) => item.newId === targetItem.newId)) all.push(targetItem);
  const key = window.LibraryAggregation
    ? window.LibraryAggregation.courseKey(targetItem.course || targetItem)
    : `${targetItem.courseName}::${targetItem.teacher}`;
  return all
    .filter((item) => {
      const itemKey = window.LibraryAggregation
        ? window.LibraryAggregation.courseKey(item.course || item)
        : `${item.courseName}::${item.teacher}`;
      return itemKey === key;
    })
    .sort((a, b) => String(a.startTime || '').localeCompare(String(b.startTime || '')));
}

function enterPlayerTheater() {
  state.page = 'player';
  state.player.showLibrary = false;
  updateNav();
  updatePageChrome();
  syncPageVisibility();
  $('#playerLibraryView').classList.add('hidden');
  $('#theaterView').classList.remove('hidden');
}

function setVideoLoading(loading, text = '正在缓冲…') {
  const overlay = $('#videoLoading');
  if (!overlay) return;
  overlay.classList.toggle('hidden', !loading);
  const label = $('#videoLoadingText');
  if (label) label.textContent = text;
}

function updatePlayerControls() {
  const video = $('#videoPlayer');
  const playBtn = $('#playPauseBtn');
  const center = $('#videoCenterPlay');
  const shell = $('#videoShell');
  if (!video || !playBtn || !center || !shell) return;
  const playing = !video.paused && !video.ended;
  playBtn.innerHTML = playing ? ICONS.pause : ICONS.play;
  playBtn.setAttribute('aria-label', playing ? '暂停' : '播放');
  center.classList.toggle('hidden', playing || state.player.loading);
  shell.classList.toggle('is-playing', playing);
  shell.dataset.playbackState = playing ? 'playing' : 'paused';
  shell.dataset.playbackRate = String(video.playbackRate || 1);
  const muteBtn = $('#muteBtn');
  if (muteBtn) {
    const muted = video.muted || video.volume === 0;
    muteBtn.innerHTML = muted ? ICONS.muted : ICONS.volume;
    muteBtn.title = muted ? '取消静音' : '静音';
    muteBtn.setAttribute('aria-label', muteBtn.title);
  }
  renderTrackControls();
  const setDisabled = (selector, disabled) => {
    const node = $(selector);
    if (node) node.disabled = disabled;
  };
  const index = state.player.playlist.findIndex((item) => item.newId === state.player.activeId);
  setDisabled('#prevMediaBtn', index <= 0);
  setDisabled('#nextMediaBtn', index < 0 || index >= state.player.playlist.length - 1);
}

function updateVideoTimeUI() {
  const video = $('#videoPlayer');
  if (!video) return;
  const total = playerTotalDuration();
  const overall = Math.min(total || Infinity, playerOverallPosition());
  const playedRatio = total > 0 ? Math.max(0, Math.min(1, overall / total)) : 0;
  const played = $('#seekPlayed');
  const buffered = $('#seekBuffered');
  const input = $('#seekInput');
  if (played) played.style.width = `${playedRatio * 100}%`;
  const offset = partOffset(state.player.partIndex);
  let bufferEnd = offset + (Number(video.duration) || 0);
  try {
    if (video.buffered && video.buffered.length) bufferEnd = offset + video.buffered.end(video.buffered.length - 1);
  } catch {
    // ignore
  }
  if (buffered) buffered.style.width = `${total > 0 ? Math.max(playedRatio * 100, Math.min(100, (bufferEnd / total) * 100)) : 0}%`;
  if (input && document.activeElement !== input) input.value = String(Math.round(playedRatio * 1000));
  const timeLabel = $('#timeLabel');
  if (timeLabel) timeLabel.textContent = `${humanDuration(overall)} / ${humanDuration(total)}`;
  const composerTime = $('#noteComposerTime');
  if (composerTime) composerTime.textContent = humanDuration(overall);
  const primary = currentPrimaryTrack();
  const secondary = currentSecondaryTrack();
  $('#primaryTrackLabel').textContent = PlayerView.partLabel(primary, state.player.partIndex);
  $('#secondaryTrackLabel').textContent = PlayerView.partLabel(secondary, state.player.secondaryPartIndex);
  const partLabel = $('#partLabel');
  if (partLabel) {
    partLabel.classList.toggle('hidden', state.player.parts.length <= 1);
    partLabel.textContent = state.player.parts.length > 1 ? `分段 ${state.player.partIndex + 1}/${state.player.parts.length} · ${PlayerView.partLabel(primary, state.player.partIndex)}` : '';
  }
  updatePlayerControls();
  enforceAbLoop();
  updateTranscriptFollow();
}

function resetPlayerForNewItem() {
  stopSecondaryVideo();
  state.player.error = null;
  state.player.refreshAttempts = 0;
  state.player.pendingSeek = null;
  state.player.abStart = null;
  state.player.abEnd = null;
  state.player.transcriptQuery = '';
  hideSeekPreview();
  updateAbButton();
  $('#videoError').classList.add('hidden');
  $('#videoShell').classList.remove('is-playing');
}

function syncSecondaryToOverall(overall, autoplay = null, force = false) {
  const secondary = $('#secondaryVideoPlayer');
  const track = currentSecondaryTrack();
  if (!secondary || !track) return;
  const primary = $('#videoPlayer');
  const shouldPlay = autoplay === null ? Boolean(primary && !primary.paused) : Boolean(autoplay);
  const mapped = mapOverallToPart(overall, track.parts, track.duration || playerTotalDuration());
  const part = track.parts[mapped.partIndex];
  if (!part) return;
  const partKey = `${track.id}:${mapped.partIndex}:${part.url}`;
  state.player.secondaryParts = track.parts;
  state.player.secondaryPartIndex = mapped.partIndex;
  state.player.secondaryPendingSeek = mapped.time;
  state.player.secondaryShouldAutoplay = shouldPlay;
  secondary.muted = true;
  secondary.playbackRate = Number(primary?.playbackRate) || 1;
  secondary.dataset.trackId = track.id;
  if (force || secondary.dataset.partKey !== partKey) {
    try { secondary.pause(); } catch { /* ignore */ }
    secondary.dataset.partKey = partKey;
    secondary.src = part.url;
    secondary.load();
  } else if (Number.isFinite(mapped.time) && Math.abs((Number(secondary.currentTime) || 0) - mapped.time) > 0.12) {
    try { secondary.currentTime = mapped.time; } catch { /* ignore */ }
  }
  if (!shouldPlay) {
    try { secondary.pause(); } catch { /* ignore */ }
  } else if (secondary.readyState >= 3) {
    secondary.play().catch(() => {});
  }
}

function syncSecondaryDrift() {
  const primary = $('#videoPlayer');
  const secondary = $('#secondaryVideoPlayer');
  if (!primary || !secondary || !['compare', 'focus'].includes(state.player.viewMode) || primary.paused || secondary.paused || secondary.seeking) return;
  const secondaryOverall = PlayerView.overallPosition(state.player.secondaryParts, state.player.secondaryPartIndex, secondary.currentTime);
  if (Math.abs(secondaryOverall - playerOverallPosition()) > 0.5) syncSecondaryToOverall(playerOverallPosition(), true);
}

async function loadVideoPart(index, seekTime = 0, autoplay = true) {
  const part = state.player.parts[index];
  if (!part) return;
  const video = $('#videoPlayer');
  const overall = partOffset(index) + Math.max(0, Number(seekTime) || 0);
  state.player.partIndex = index;
  state.player.pendingSeek = seekTime > 0.05 ? seekTime : null;
  state.player.shouldAutoplay = autoplay;
  state.player.loading = true;
  $('#videoError').classList.add('hidden');
  setVideoLoading(true, seekTime > 0.15 ? '正在定位到上次观看位置…' : '正在缓冲课堂视频…');
  video.src = part.url;
  video.load();
  syncSecondaryToOverall(overall, autoplay);
  updateVideoTimeUI();
}

async function selectPrimaryTrack(trackId) {
  const track = (state.player.tracks || []).find((item) => item.id === String(trackId));
  if (!track || track.id === state.player.primaryTrackId) return;
  savePlayerProgress(true);
  const video = $('#videoPlayer');
  const overall = playerOverallPosition();
  const shouldPlay = Boolean(video && !video.paused);
  const layout = PlayerView.trackLayout(state.player.tracks, track.id, state.player.secondaryTrackId, state.player.viewMode);
  state.player.primaryTrackId = layout.primaryTrackId;
  state.player.secondaryTrackId = layout.secondaryTrackId;
  state.player.parts = layout.primary.parts;
  state.player.totalDuration = Math.max(Number(state.player.source?.duration) || 0, Number(state.player.totalDuration) || 0, layout.primary.duration || 0);
  state.player.assetKey = layout.primary.assetKey || state.player.source?.assetKey || null;
  hideSeekPreview();
  const mapped = mapOverallToPart(overall);
  renderTrackControls();
  await loadVideoPart(mapped.partIndex, mapped.time, shouldPlay);
}

async function swapPlayerTracks() {
  if (!['compare', 'focus'].includes(state.player.viewMode) || !currentSecondaryTrack()) return;
  await selectPrimaryTrack(state.player.secondaryTrackId);
}

function setPlayerViewMode(mode) {
  const normalized = ['compare', 'focus'].includes(mode) ? mode : 'single';
  if (normalized === state.player.viewMode) return;
  if (['compare', 'focus'].includes(normalized) && (state.player.tracks || []).length < 2) {
    showToast('当前课程只有一个可用视角。', 'info');
    return;
  }
  const video = $('#videoPlayer');
  const overall = playerOverallPosition();
  const shouldPlay = Boolean(video && !video.paused);
  const layout = PlayerView.trackLayout(state.player.tracks, state.player.primaryTrackId, state.player.secondaryTrackId, normalized);
  state.player.viewMode = layout.viewMode;
  state.player.primaryTrackId = layout.primaryTrackId;
  state.player.secondaryTrackId = layout.secondaryTrackId;
  if (layout.viewMode === 'single') stopSecondaryVideo();
  renderTrackControls();
  if (layout.secondary) syncSecondaryToOverall(overall, shouldPlay, true);
  hideSeekPreview();
}

const noteSaveTimers = new Map();
let activeScreenshotId = null;

function noteTimeLabel(positionMs) {
  return humanDuration(Math.max(0, Number(positionMs) || 0) / 1000);
}

function renderNotesForActive() {
  const notesHost = $('#notesList');
  const shotsHost = $('#screenshotStrip');
  if (!notesHost || !shotsHost) return;
  const shots = state.player.screenshots || [];
  shotsHost.innerHTML = shots.length
    ? shots.map((shot) => `<button class="screenshot-thumb" type="button" data-shot-open="${escapeHtml(shot.id)}" title="查看截图">
        ${shot.thumbnail ? `<img src="${escapeHtml(shot.thumbnail)}" alt="课堂截图">` : '<span class="screenshot-missing">图片不可用</span>'}
        <span class="note-time">${escapeHtml(noteTimeLabel(shot.positionMs))}</span>
      </button>`).join('')
    : '<span class="notes-empty-inline">还没有截图；暂停在重点画面后点“截取当前画面”。</span>';
  const notes = state.player.notes || [];
  notesHost.innerHTML = notes.length
    ? notes.map((note) => `<article class="note-item ${note.draft ? 'is-draft' : ''}" data-note-item="${escapeHtml(note.id)}">
        <div class="note-meta">
          <button class="note-seek-btn" type="button" data-note-seek="${Number(note.positionMs) || 0}">${escapeHtml(noteTimeLabel(note.positionMs))}</button>
          <span class="note-badge">${note.draft ? '临时草稿 · 自动保存' : '已保存'}</span>
        </div>
        <textarea class="note-edit" data-note-edit="${escapeHtml(note.id)}" rows="2" maxlength="10000" aria-label="笔记内容">${escapeHtml(note.body || '')}</textarea>
        <div class="note-actions">
          ${note.draft ? `<button class="ghost-btn small" type="button" data-note-save="${escapeHtml(note.id)}">转为正式笔记</button>` : ''}
          <button class="ghost-btn small danger" type="button" data-note-delete="${escapeHtml(note.id)}">删除</button>
        </div>
      </article>`).join('')
    : '<div class="notes-empty">这条录播还没有笔记。播放到重点位置时，在上方写一条即可。</div>';
}

async function loadNotesForActive() {
  const id = state.player.activeId;
  if (!id) return;
  if (state.player.notesFor !== id) {
    state.player.notesFor = id;
    state.player.notes = [];
    state.player.screenshots = [];
    const draft = $('#noteDraft');
    if (draft) draft.value = '';
    renderNotesForActive();
  }
  state.player.notesLoading = true;
  try {
    const [notes, screenshots] = await Promise.all([
      api.listNotes(id),
      api.listScreenshots(id),
    ]);
    if (state.player.activeId !== id) return;
    state.player.notes = Array.isArray(notes) ? notes : [];
    state.player.screenshots = Array.isArray(screenshots) ? screenshots : [];
    renderNotesForActive();
  } catch (error) {
    if (state.player.activeId === id) showToast(`读取笔记失败：${cleanError(error)}`, 'error');
  } finally {
    state.player.notesLoading = false;
  }
}

async function flushNoteEdit(id, body) {
  if (!id) return;
  noteSaveTimers.delete(id);
  const note = (state.player.notes || []).find((item) => item.id === id);
  if (!note) return;
  note.body = body;
  try {
    const updated = await api.updateNote(id, { body });
    if (updated) Object.assign(note, updated);
  } catch (error) {
    showToast(`笔记保存失败：${cleanError(error)}`, 'error');
  }
}

async function addTemporaryNote() {
  const input = $('#noteDraft');
  const body = String(input?.value || '').trim();
  const id = state.player.activeId;
  if (!body) {
    showToast('先写一点内容再记录。', 'info');
    return;
  }
  if (!id) return;
  try {
    const note = await api.createNote({
      newId: id,
      assetKey: state.player.assetKey || 'default',
      positionMs: Math.round(playerOverallPosition() * 1000),
      body,
      draft: true,
    });
    if (!note) return;
    state.player.notes = [...(state.player.notes || []), note]
      .sort((a, b) => (a.positionMs - b.positionMs) || String(a.createdAt).localeCompare(String(b.createdAt)));
    if (input) input.value = '';
    renderNotesForActive();
  } catch (error) {
    showToast(`创建笔记失败：${cleanError(error)}`, 'error');
  }
}

async function captureCurrentFrame() {
  const button = $('#captureShotBtn');
  if (!state.player.activeId || button?.disabled) return;
  if (button) button.disabled = true;
  try {
    const shot = await api.captureScreenshot(playbackRequestForActive(Math.round(playerOverallPosition() * 1000)));
    if (shot) {
      state.player.screenshots = [...(state.player.screenshots || []), shot]
        .sort((a, b) => (a.positionMs - b.positionMs) || String(a.createdAt).localeCompare(String(b.createdAt)));
      renderNotesForActive();
      showToast('已保存当前画面。', 'success');
    }
  } catch (error) {
    showToast(`截图失败：${cleanError(error)}`, 'error');
  } finally {
    if (button) button.disabled = false;
  }
}

async function openScreenshot(id) {
  const shot = (state.player.screenshots || []).find((item) => item.id === id);
  if (!shot) return;
  activeScreenshotId = id;
  try {
    const image = await api.readScreenshot(id);
    $('#screenshotFull').src = image;
    $('#screenshotModalCaption').textContent = `${state.player.item?.title || ''} · ${noteTimeLabel(shot.positionMs)}`.trim();
    $('#deleteScreenshotBtn').classList.remove('hidden');
    $('#revealScreenshotBtn').classList.remove('hidden');
    $('#screenshotBackdrop').classList.remove('hidden');
    $('#screenshotBackdrop').setAttribute('aria-hidden', 'false');
  } catch (error) {
    showToast(`无法打开截图：${cleanError(error)}`, 'error');
  }
}

function closeScreenshot() {
  activeScreenshotId = null;
  $('#screenshotBackdrop')?.classList.add('hidden');
  $('#screenshotBackdrop')?.setAttribute('aria-hidden', 'true');
  const image = $('#screenshotFull');
  if (image) image.removeAttribute('src');
}

async function startPlayback(item, source, { autoplay = true } = {}) {
  const video = $('#videoPlayer');
  const normalized = PlayerView.normalizeSource(source);
  if (!video || !normalized.tracks.length) {
    throw new Error('这条录播没有可播放的视频分段。');
  }
  const previousMode = state.player.viewMode;
  const previousPrimary = state.player.primaryTrackId;
  try { video.pause(); } catch { /* ignore */ }
  resetPlayerForNewItem();
  const layout = PlayerView.trackLayout(normalized.tracks, previousPrimary, state.player.secondaryTrackId, previousMode);
  state.player.activeId = String(item.newId);
  state.player.item = item;
  state.player.source = source;
  state.player.tracks = normalized.tracks;
  state.player.primaryTrackId = layout.primaryTrackId;
  state.player.secondaryTrackId = layout.secondaryTrackId;
  state.player.viewMode = layout.viewMode;
  state.player.viewSessionId = normalized.viewSessionId;
  state.player.parts = layout.primary.parts;
  state.player.partIndex = 0;
  state.player.totalDuration = normalized.duration || layout.primary.duration || PlayerView.partsDuration(layout.primary.parts);
  state.player.streamId = source.streamId || layout.primary.streamId || null;
  state.player.assetKey = source.mode === 'local' ? null : (layout.primary.assetKey || source.assetKey || item.assetKey || null);
  state.player.cacheTaskId = source.cacheTaskId || null;
  state.player.caching = Boolean(source.caching);
  state.player.local = source.mode === 'local';
  state.player.stream = source.mode === 'stream';
  state.player.playlist = buildMediaPlaylist(item);
  state.player.loading = true;
  enterPlayerTheater();
  $('#theaterView').classList.remove('hidden');
  $('#playerLibraryView').classList.add('hidden');
  const saved = Number(item.position) || 0;
  let targetPart = 0;
  let seekTime = 0;
  if (saved > 0 && saved < state.player.totalDuration - 3) {
    const mapped = mapOverallToPart(saved);
    targetPart = mapped.partIndex;
    seekTime = mapped.time;
  }
  const rate = Math.max(0.25, Math.min(4, Number(item.playbackRate) || 1));
  const rateSelect = $('#playbackRateSelect');
  if (rateSelect) rateSelect.value = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3].includes(rate) ? String(rate) : '1';
  video.preservesPitch = true;
  video.playbackRate = rate;
  renderTheaterMeta();
  renderTrackControls();
  loadSummaryForActive();
  loadNotesForActive();
  await loadVideoPart(targetPart, seekTime, autoplay);
}

async function playMedia(newId, { autoplay = true } = {}) {
  const item = currentMediaItem(newId);
  if (!item) {
    showToast('这条录播还没有本地文件，可返回课程库或课程聚合详情点击“直接播放”。', 'info');
    return;
  }
  try {
    const source = await api.getPlaybackSource(item.newId);
    await startPlayback(item, source, { autoplay });
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

async function playProgressive(course, mode = 'auto') {
  if (!course) {
    showToast('课程信息尚未加载，请刷新后重试。', 'info');
    return;
  }
  const item = playerItemForCourse(course);
  try {
    setVideoLoading(true, '正在建立直接播放会话…');
    const result = await api.startProgressive(course, mode);
    if (result.local && result.playback) {
      await startPlayback(currentMediaItem(course.NewID) || item, result.playback, { autoplay: true });
      return;
    }
    if (!result.stream) throw new Error('直接播放服务没有返回可播放分段。');
    const source = {
      mode: 'stream',
      streamId: result.stream.streamId,
      assetKey: result.assetKey || result.stream.assetKey || null,
      cacheTaskId: result.cacheTaskId || null,
      caching: Boolean(result.caching),
      duration: result.stream.duration || item.duration || 0,
      parts: result.stream.parts,
      tracks: result.stream.tracks,
      viewSessionId: result.stream.viewSessionId || result.viewSessionId || result.stream.streamId,
    };
    item.duration = item.duration || source.duration;
    await startPlayback(item, source, { autoplay: true });
    showToast(result.caching ? '直接播放已开始，后台同时缓存整节录播' : '直接播放已开始（可在 AI 设置旁开启“边播边存”）', 'success');
    if (result.caching) scheduleMediaReload();
  } catch (error) {
    setVideoLoading(false);
    if (isAuthError(error)) handleAuthExpired(cleanError(error));
    else if (isWebVpnAuthError(error)) openWebVpnModal({ afterAuth: 'player', error: cleanError(error), check: false });
    else showToast(cleanError(error), 'error');
  }
}

async function playDownloadTask(id) {
  const task = (state.tasks || []).find((item) => item.id === String(id));
  if (!task) return;
  const course = {
    ...(task.course || {}),
    NewID: task.newId,
    Title: task.title || task.course?.Title || '录播',
    Duration: Number(task.duration) || Number(task.course?.Duration) || 0,
  };
  const fallbackItem = playerItemForCourse(course);
  try {
    setVideoLoading(true, task.state === 'completed' ? '正在打开内置播放器…' : '正在从分块缓存建立播放…');
    const result = await api.getDownloadPlayback(id);
    if (result.local && result.playback) {
      await startPlayback(result.playback.media || currentMediaItem(task.newId) || fallbackItem, result.playback, { autoplay: true });
      return;
    }
    if (!result.stream) throw new Error('这个下载任务没有可播放的分块数据。');
    const source = {
      mode: 'stream',
      streamId: result.stream.streamId,
      assetKey: result.assetKey || result.stream.assetKey || task.assetKey || null,
      cacheTaskId: null,
      caching: false,
      duration: result.stream.duration || fallbackItem.duration || 0,
      parts: result.stream.parts,
      tracks: result.stream.tracks,
      viewSessionId: result.stream.viewSessionId || result.viewSessionId || result.stream.streamId,
    };
    fallbackItem.duration = fallbackItem.duration || source.duration;
    await startPlayback(fallbackItem, source, { autoplay: true });
    showToast('正在边下边播：已缓存的分块立即播放，其余分块按需补齐。', 'success');
  } catch (error) {
    setVideoLoading(false);
    if (isAuthError(error)) handleAuthExpired(cleanError(error));
    else if (isWebVpnAuthError(error)) openWebVpnModal({ afterAuth: 'player', error: cleanError(error), check: false });
    else showToast(cleanError(error), 'error');
  }
}

function pauseVideoForNavigation() {
  const video = $('#videoPlayer');
  if (video && !video.paused) {
    try { video.pause(); } catch { /* ignore */ }
  }
  try { $('#secondaryVideoPlayer')?.pause(); } catch { /* ignore */ }
  state.player.secondaryShouldAutoplay = false;
  savePlayerProgress(true);
}

async function showPlayerLibrary() {
  pauseVideoForNavigation();
  state.player.showLibrary = true;
  renderPlayerPage();
  loadMedia({ silent: true });
}

function renderPlayerPage() {
  if (state.page !== 'player') return;
  const inTheater = !state.player.showLibrary && Boolean(state.player.activeId);
  $('#playerLibraryView').classList.toggle('hidden', inTheater);
  $('#theaterView').classList.toggle('hidden', !inTheater);
  if (!inTheater) {
    renderPlayerLibrary();
    return;
  }
  renderTheaterMeta();
  renderSummary();
  updateVideoTimeUI();
}

function renderTheaterMeta() {
  const item = state.player.item || currentMediaItem(state.player.activeId);
  if (!item) return;
  state.player.item = item;
  const id = state.player.activeId;
  $('#theaterTitle').textContent = shortTitle(item.title);
  $('#theaterMeta').textContent = [item.courseName, item.teacher, item.startTime ? formatDateTime(item.startTime) : ''].filter(Boolean).join(' · ') || '本地媒体';
  $('#theaterHeaderTitle').textContent = shortTitle(item.title);
  $('#theaterCourseLabel').textContent = item.courseName || 'NOW PLAYING';
  const favBtn = $('#theaterFavBtn');
  const fav = isFavorite(id);
  favBtn.classList.toggle('active', fav);
  favBtn.textContent = fav ? '★' : '☆';
  favBtn.title = fav ? '取消收藏' : '收藏';
  const modeBadge = $('#playerModeBadge');
  modeBadge.textContent = state.player.stream
    ? (state.player.caching ? '边下边播' : '在线播放')
    : (item.cached && !item.local ? '播放缓存' : '本地播放');
  const resumeInfo = $('#playerResumeInfo');
  if (item.completed) {
    resumeInfo.innerHTML = `已看完 · 可重新播放<button data-player-action="restart" type="button">从头播放</button>`;
  } else if (Number(item.position) > 0) {
    resumeInfo.innerHTML = `上次看到 ${humanDuration(item.position)}<button data-player-action="restart" type="button">从头播放</button>`;
  } else {
    resumeInfo.innerHTML = '';
  }
  const tags = state.media.tags[id] || item.tags || [];
  $('#playerTagCount').textContent = String(tags.length);
  $('#playerTagsMenu').setAttribute('aria-label', `管理本课标签，已有 ${tags.length} 个`);
  $$('#playerTagsMenu [data-tag-suggestion]').forEach((button) => { button.disabled = tags.includes(button.dataset.tagSuggestion); });
  $('#theaterTags').innerHTML = tags.length ? tagChipsHtml(tags, { removable: true }) : '<span class="agg-progress-text">还没有标签，添加一个方便以后检索。</span>';
  const cacheParts = [];
  const media = currentMediaItem(id) || item;
  if (media.local) cacheParts.push(`<span class="cache-pill good">已下载 · ${humanSize(media.localSize || media.size || 0)}</span>`);
  if (media.cached) cacheParts.push(`<span class="cache-pill blue">播放缓存 · ${humanSize(media.cacheSize || 0)}</span>`);
  const cacheTask = (state.media.cacheTasks || []).find((task) => task.id === state.player.cacheTaskId)
    || (state.media.cacheTasks || []).find((task) => String(task.newId) === String(id));
  if (cacheTask && cacheTask.state !== 'completed') {
    cacheParts.push(`<span class="cache-pill">${escapeHtml(CACHE_STATE_LABELS[cacheTask.state] || cacheTask.state)} · ${cacheTaskPercent(cacheTask)}%</span>`);
  }
  if (state.player.stream && state.player.caching && !cacheTask) {
    cacheParts.push('<span class="cache-pill blue">后台缓存准备中…</span>');
  }
  if (!media.cached && !media.local && !cacheTask && !state.player.caching) {
    cacheParts.push('<button class="tiny-btn" data-player-action="cache" type="button">缓存本节</button>');
  } else if (!media.cached && media.local) {
    cacheParts.push('<span class="cache-pill">已从本地下载文件播放</span>');
  } else if (media.cached && !media.local) {
    cacheParts.push('<span class="cache-pill">可离线播放</span>');
  }
  if (media.cached && media.cacheTaskId) {
    cacheParts.push('<button class="tiny-btn" data-player-action="remove-cache" type="button">移除缓存</button>');
  }
  $('#playerCacheRow').innerHTML = cacheParts.join('');
  $('#playlistMeta').textContent = state.player.playlist.length
    ? `${shortTitle(item.courseName || item.title)} · ${state.player.playlist.length} 节可播放`
    : '同课程没有其他可播放视频';
  $('#playlistItems').innerHTML = state.player.playlist.map((entry, index) => {
    const active = entry.newId === id;
    const pct = mediaProgressPercent(entry);
    return `<button class="playlist-item ${active ? 'active' : ''}" data-action="playlist-play" data-id="${escapeHtml(entry.newId)}" type="button">
      <span class="playlist-index">${active ? '▶' : index + 1}</span>
      <span class="playlist-copy"><strong>${escapeHtml(shortTitle(entry.title))}</strong><small>${escapeHtml(formatDateTime(entry.startTime))} · ${pct ? `已看 ${pct}%` : humanDuration(entry.duration)}</small></span>
      <small>${escapeHtml(humanDuration(entry.duration))}</small>
    </button>`;
  }).join('');
  updatePlayerControls();
}

function savePlayerProgress(force = false) {
  if (!state.player.activeId || !state.player.parts.length) return;
  const now = Date.now();
  if (!force && now - state.player.lastSavedAt < 4000) return;
  state.player.lastSavedAt = now;
  const video = $('#videoPlayer');
  const duration = playerTotalDuration();
  const position = playerOverallPosition();
  if (!Number.isFinite(position) || duration <= 0) return;
  const completed = Boolean(video && video.ended && state.player.partIndex === state.player.parts.length - 1)
    || position >= duration * 0.985;
  const newId = state.player.activeId;
  api.updatePlayback({
    newId,
    position,
    duration,
    playbackRate: Number(video?.playbackRate) || 1,
    completed,
  }).then((playback) => {
    const item = currentMediaItem(newId);
    if (item) Object.assign(item, playback);
    if (state.player.item && state.player.activeId === newId) Object.assign(state.player.item, playback);
  }).catch(() => {});
}

async function seekToOverall(seconds, autoplay = null) {
  const video = $('#videoPlayer');
  if (!video || !state.player.parts.length) return;
  const total = playerTotalDuration();
  const target = Math.max(0, Math.min(Math.max(0, total - 0.15), Number(seconds) || 0));
  const mapped = mapOverallToPart(target);
  const shouldPlay = autoplay === null ? !video.paused : Boolean(autoplay);
  if (mapped.partIndex !== state.player.partIndex) {
    await loadVideoPart(mapped.partIndex, mapped.time, shouldPlay);
  } else {
    try { video.currentTime = mapped.time; } catch { /* ignore */ }
    syncSecondaryToOverall(target, shouldPlay);
    if (shouldPlay && video.paused) video.play().catch(() => {});
    updateVideoTimeUI();
  }
}

function togglePlayback() {
  const video = $('#videoPlayer');
  if (!video || !video.src) return;
  if (video.paused || video.ended) {
    state.player.secondaryShouldAutoplay = true;
    video.play().catch(() => {});
  } else {
    video.pause();
    try { $('#secondaryVideoPlayer')?.pause(); } catch { /* ignore */ }
  }
}

function adjustPlaybackRate(direction) {
  const video = $('#videoPlayer');
  const rates = [0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3];
  const current = rates.reduce((best, value, index) => Math.abs(value - video.playbackRate) < Math.abs(rates[best] - video.playbackRate) ? index : best, 0);
  const next = Math.max(0, Math.min(rates.length - 1, current + direction));
  video.playbackRate = rates[next];
  savePlayerProgress(true);
}

async function retryPlayerVideo() {
  const video = $('#videoPlayer');
  if (!state.player.parts.length) return;
  const overall = playerOverallPosition();
  const localTime = Number(video?.currentTime) || 0;
  if (state.player.stream && (state.player.viewSessionId || state.player.streamId) && state.player.refreshAttempts < 1) {
    state.player.refreshAttempts += 1;
    try {
      const manifest = await api.refreshProgressive(state.player.viewSessionId || state.player.streamId);
      const source = { ...state.player.source, ...manifest, mode: 'stream' };
      const normalized = PlayerView.normalizeSource(source);
      if (!normalized.tracks.length) throw new Error('刷新后的播放会话没有可用分段。');
      const layout = PlayerView.trackLayout(normalized.tracks, state.player.primaryTrackId, state.player.secondaryTrackId, state.player.viewMode);
      state.player.source = source;
      state.player.tracks = normalized.tracks;
      state.player.primaryTrackId = layout.primaryTrackId;
      state.player.secondaryTrackId = layout.secondaryTrackId;
      state.player.viewMode = layout.viewMode;
      state.player.viewSessionId = normalized.viewSessionId;
      state.player.parts = layout.primary.parts;
      state.player.totalDuration = normalized.duration || state.player.totalDuration;
      state.player.assetKey = layout.primary.assetKey || source.assetKey || state.player.assetKey;
      const mapped = mapOverallToPart(overall);
      setVideoLoading(true, '正在刷新播放链接…');
      renderTrackControls();
      await loadVideoPart(mapped.partIndex, mapped.time, true);
      return;
    } catch {
      // 落到统一错误提示
    }
  }
  $('#videoError').classList.add('hidden');
  await loadVideoPart(state.player.partIndex, localTime, true);
}

// ------------------------------------------------------------------ AI summary
function parseSummaryTimestamp(value) {
  const parts = String(value || '').split(':').map((part) => Number(part));
  if (!parts.length || parts.some((part) => !Number.isFinite(part))) return null;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return null;
}

function resetActiveSummary(newId = null) {
  state.player.summary = { newId, loading: false, progress: 0, status: '', message: '', error: '', result: null };
  state.player.reviewStatus = {};
  state.player.qa = { loading: false, answer: null, error: '' };
  mindmapSource = null;
  lastTranscriptActive = null;
}

async function loadSummaryForActive() {
  const newId = state.player.activeId;
  resetActiveSummary(newId);
  renderSummary();
  if (!newId) return;
  try {
    const cached = await api.getSummary(newId);
    if (!cached || state.player.activeId !== newId) return;
    state.player.summary = { newId, loading: false, progress: 1, status: 'done', message: '', error: '', result: cached };
    loadReviewStatuses();
  } catch {
    // 摘要缓存读取失败不阻断播放
  }
  renderSummary();
}

async function startSummaryGeneration(force = false) {
  const newId = state.player.activeId;
  if (!newId) return;
  if (!currentMediaItem(newId)) {
    showToast('请等待本地缓存完成后再生成 AI 摘要。', 'info');
    return;
  }
  try {
    const summary = state.player.summary;
    state.player.summary = { newId, loading: true, progress: summary.progress || 0, status: 'running', message: '正在启动摘要任务…', error: '', result: force ? null : summary.result };
    renderSummary();
    await api.generateSummary(newId, force, state.player.assetKey || null, {
      trackId: state.player.primaryTrackId || null,
      viewSessionId: state.player.viewSessionId || null,
    });
  } catch (error) {
    state.player.summary = { ...state.player.summary, loading: false, status: 'error', error: cleanError(error), message: cleanError(error) };
    renderSummary();
    showToast(cleanError(error), 'error');
  }
}

function handleSummaryUpdate(payload) {
  if (!payload || String(payload.newId) !== String(state.player.activeId)) return;
  const previous = state.player.summary;
  if (payload.status === 'done') {
    state.player.summary = {
      newId: String(payload.newId),
      loading: false,
      progress: 1,
      status: 'done',
      message: '',
      error: '',
      result: payload.result || previous.result,
    };
    loadReviewStatuses();
  } else if (payload.status === 'error') {
    state.player.summary = {
      ...previous,
      loading: false,
      status: 'error',
      error: payload.error || payload.message || '摘要生成失败',
      message: payload.error || payload.message || '摘要生成失败',
    };
  } else if (payload.status === 'cancelled') {
    state.player.summary = { ...previous, loading: false, status: 'cancelled', message: '已取消生成摘要。' };
  } else {
    state.player.summary = {
      ...previous,
      loading: true,
      status: 'running',
      progress: Number(payload.progress) || 0,
      message: payload.message || '正在生成摘要…',
      error: '',
    };
  }
  renderSummary();
}

function summaryResultMarkup(result) {
  if (!result) return '';
  const meta = result.meta || {};
  const metaChips = [
    meta.model ? `模型 ${meta.model}` : '',
    meta.frameCount ? `${meta.frameCount} 张关键帧` : '',
    meta.transcriptUsed ? '包含语音转写' : (meta.transcriptNote ? '仅画面分析' : ''),
    meta.createdAt ? formatLocalDateTime(meta.createdAt) : '',
  ].filter(Boolean);
  const keyPoints = (result.keyPoints || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
  const sections = (result.sections || []).map((section) => {
    const seconds = parseSummaryTimestamp(section.start);
    const range = [section.start, section.end].filter(Boolean).join('–');
    const evidence = (section.evidence || []).map((id) => `<button class="summary-evidence-btn" data-evidence-id="${escapeHtml(id)}" type="button">依据 ${escapeHtml(id)}</button>`).join('');
    return `<div class="summary-section-item">
      <div><strong>${escapeHtml(section.title)}</strong>${seconds != null ? `<button class="summary-seek-btn" data-player-action="seek" data-seconds="${seconds}" type="button">${escapeHtml(range || section.start)} ▶</button>` : (range ? `<small>${escapeHtml(range)}</small>` : '')}</div>
      <p>${escapeHtml(section.summary)}</p>
      ${evidence ? `<div class="summary-evidence-row">${evidence}</div>` : ''}
    </div>`;
  }).join('');
  const terms = (result.terms || []).map((item) => `<div class="summary-term"><strong>${escapeHtml(item.term)}</strong>：${escapeHtml(item.explanation)}</div>`).join('');
  const questions = (result.questions || []).map((item) => `<li>${escapeHtml(item)}</li>`).join('');
  return `<div class="summary-result">
    <p class="summary-overview">${escapeHtml(result.overview || '')}</p>
    ${metaChips.length ? `<div class="summary-meta-line">${metaChips.map((chip) => `<span class="cache-pill">${escapeHtml(chip)}</span>`).join('')}</div>` : ''}
    ${meta.transcriptNote ? `<div class="summary-limitation">语音转写：${escapeHtml(meta.transcriptNote)}</div>` : ''}
    <div class="summary-grid">
      ${keyPoints ? `<section class="summary-block"><h4>关键知识点</h4><ul>${keyPoints}</ul></section>` : ''}
      ${questions ? `<section class="summary-block"><h4>自测问题</h4><ol>${questions}</ol></section>` : ''}
    </div>
    ${sections ? `<section class="summary-block" style="margin-top:11px"><h4>课堂时间线</h4><div class="summary-section-list">${sections}</div></section>` : ''}
    ${terms ? `<section class="summary-block" style="margin-top:11px"><h4>术语与解释</h4><div class="summary-terms">${terms}</div></section>` : ''}
    ${result.limitations ? `<div class="summary-limitation">说明：${escapeHtml(result.limitations)}</div>` : ''}
    <div class="summary-limitation">AI 生成内容仅供复习参考，请核对关键公式、数字与课堂原文。</div>
  </div>`;
}

function renderSummary() {
  if (state.page !== 'player' || state.player.showLibrary) return;
  const summary = state.player.summary;
  const status = $('#summaryStatus');
  const resultHost = $('#summaryResult');
  const button = $('#generateSummaryBtn');
  if (!status || !resultHost || !button) return;
  const canStudy = Boolean(state.player.activeId && state.player.parts.length) || Boolean(currentMediaItem(state.player.activeId));
  button.disabled = Boolean(summary.loading) || !canStudy;
  button.textContent = summary.loading ? '生成中…' : summary.result ? '重新生成' : '生成摘要';
  if (!canStudy) {
    status.classList.remove('hidden', 'error');
    status.innerHTML = '打开在线课程或本地视频后，即可生成当前视角的 AI 复习文档。';
    resultHost.innerHTML = '';
    return;
  }
  if (summary.loading) {
    status.classList.remove('hidden', 'error');
    status.innerHTML = `${escapeHtml(summary.message || '正在生成摘要…')} <button class="tiny-btn" data-player-action="cancel-summary" type="button">取消</button><div class="summary-progress"><span style="width:${Math.round((summary.progress || 0) * 100)}%"></span></div>`;
  } else if (summary.status === 'error') {
    status.classList.remove('hidden');
    status.classList.add('error');
    status.textContent = summary.error || '摘要生成失败，请稍后重试。';
  } else if (summary.status === 'cancelled') {
    status.classList.remove('hidden', 'error');
    status.textContent = summary.message || '已取消生成摘要。';
  } else {
    status.classList.add('hidden');
    status.innerHTML = '';
  }
  resultHost.innerHTML = summary.result ? summaryResultMarkup(summary.result) : '';
  renderChapterMarkers();
  renderTranscript();
  renderMindmap();
  renderSelfTest();
}

function setStudyTab(tab) {
  if (!['notes', 'transcript', 'mindmap', 'review'].includes(tab)) return;
  state.player.studyTab = tab;
  $$('#studyTabs [data-study-tab]').forEach((button) => button.classList.toggle('active', button.dataset.studyTab === tab));
  $$('[data-study-panel]').forEach((panel) => panel.classList.toggle('hidden', panel.dataset.studyPanel !== tab));
  if (tab === 'transcript') renderTranscript();
  else if (tab === 'mindmap') requestAnimationFrame(renderMindmap);
  else if (tab === 'review') renderSelfTest();
}

function renderChapterMarkers() {
  const host = $('#chapterMarkers');
  if (!host) return;
  const total = playerTotalDuration();
  const sections = state.player.summary.result?.sections || [];
  host.innerHTML = total > 0 ? sections.map((section, index) => {
    const startMs = Number(section.startMs ?? (parseSummaryTimestamp(section.start) || 0) * 1000);
    const seconds = startMs / 1000;
    const left = Math.max(0, Math.min(100, seconds / total * 100));
    return `<button class="chapter-marker" type="button" style="left:${left}%" data-chapter-seek="${seconds}" title="${escapeHtml(section.title || `章节 ${index + 1}`)} · ${escapeHtml(section.start || humanDuration(seconds))}" aria-label="跳到 ${escapeHtml(section.title || '章节')}"></button>`;
  }).join('') : '';
}

function renderTranscript() {
  const result = state.player.summary.result;
  const segments = result?.transcript?.segments || [];
  const host = $('#transcriptList');
  if (!host) return;
  const query = state.player.transcriptQuery.trim().toLowerCase();
  const filtered = query ? segments.filter((item) => item.text.toLowerCase().includes(query)) : segments;
  const limited = filtered.slice(0, 500);
  $('#transcriptStatus').textContent = !segments.length
    ? '生成包含转写的复习文档后，这里会显示可搜索原文。'
    : `${filtered.length} / ${segments.length} 句 · ${result.transcript.timePrecision === 'chunk' ? '块级时间（定位到分块起点）' : '句级时间'}${filtered.length > limited.length ? ' · 仅显示前 500 条，请缩小搜索范围' : ''}`;
  host.innerHTML = limited.length ? limited.map((item) => `<article class="transcript-item" data-transcript-id="${escapeHtml(item.id)}">
    <button class="transcript-time" type="button" data-transcript-seek="${Number(item.startMs) / 1000}">${escapeHtml(item.start || humanDuration((Number(item.startMs) || 0) / 1000))}</button>
    <button class="transcript-text" type="button" data-transcript-seek="${Number(item.startMs) / 1000}">${escapeHtml(item.text)}</button>
    <span class="transcript-evidence">${escapeHtml(item.id)}</span>
  </article>`).join('') : '<div class="notes-empty">没有匹配的原句，换个关键词试试。</div>';
}

let lastTranscriptActive = null;
function updateTranscriptFollow() {
  if (state.player.studyTab !== 'transcript') return;
  const segments = state.player.summary.result?.transcript?.segments || [];
  if (!segments.length) return;
  const position = playerOverallPosition() * 1000;
  let active = segments[0];
  for (const segment of segments) {
    if (segment.startMs <= position) active = segment;
    else break;
  }
  if (!active || active.id === lastTranscriptActive) return;
  lastTranscriptActive = active.id;
  $$('#transcriptList [data-transcript-id]').forEach((node) => node.classList.toggle('active', node.dataset.transcriptId === active.id));
  if (state.player.transcriptFollow) {
    const node = $(`#transcriptList [data-transcript-id="${CSS.escape(active.id)}"]`);
    node?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
}

function openTranscriptEvidence(id) {
  const evidence = state.player.summary.result?.evidence?.find((item) => item.id === id);
  const segment = state.player.summary.result?.transcript?.segments?.find((item) => item.id === id);
  if (!segment && !evidence) return;
  const segments = state.player.summary.result?.transcript?.segments || [];
  const targetIndex = segments.findIndex((item) => item.id === id);
  state.player.transcriptQuery = targetIndex >= 500 ? (segment?.text || '') : '';
  $('#transcriptSearch').value = state.player.transcriptQuery;
  setStudyTab('transcript');
  const seconds = Number(segment?.startMs ?? evidence?.startMs ?? (evidence?.time || 0) * 1000) / 1000;
  seekToOverall(seconds, true);
  lastTranscriptActive = id;
  renderTranscript();
  requestAnimationFrame(() => {
    const node = $(`#transcriptList [data-transcript-id="${CSS.escape(id)}"]`);
    node?.classList.add('active');
    node?.scrollIntoView({ block: 'center', behavior: 'smooth' });
  });
}

let abSeeking = false;
function updateAbButton() {
  const button = $('#abLoopBtn');
  if (!button) return;
  const { abStart, abEnd } = state.player;
  button.classList.toggle('active', abStart != null);
  button.textContent = abStart == null ? 'AB 循环' : abEnd == null ? `A ${humanDuration(abStart)}` : `${humanDuration(abStart)}–${humanDuration(abEnd)}`;
  button.title = abStart == null ? '设置 A 点' : abEnd == null ? '设置 B 点，再次点击取消' : '取消 AB 循环';
}

function toggleAbLoop() {
  const position = playerOverallPosition();
  if (state.player.abStart == null) {
    state.player.abStart = position;
    state.player.abEnd = null;
    showToast(`已设置 A 点 ${humanDuration(position)}，再次点击设置 B 点。`, 'info');
  } else if (state.player.abEnd == null) {
    if (position <= state.player.abStart + 0.25) {
      showToast('B 点需要晚于 A 点。', 'info');
      return;
    }
    state.player.abEnd = position;
    showToast(`开始循环 ${humanDuration(state.player.abStart)}–${humanDuration(position)}。`, 'success');
  } else {
    state.player.abStart = null;
    state.player.abEnd = null;
    showToast('已取消 AB 循环。', 'info');
  }
  updateAbButton();
}

function enforceAbLoop() {
  const { abStart, abEnd } = state.player;
  if (abSeeking || abStart == null || abEnd == null) return;
  const position = playerOverallPosition();
  if (position >= abEnd - 0.04 || position < abStart - 0.5) {
    abSeeking = true;
    seekToOverall(abStart, true).finally(() => setTimeout(() => { abSeeking = false; }, 180));
  }
}

const previewCache = new Map();
let previewTimer = null;
let previewSequence = 0;
let previewPrefetchTimer = null;
let previewPrefetchIdle = false;
let previewPrefetchSequence = 0;

function rememberPreview(cacheKey, source) {
  previewCache.delete(cacheKey);
  previewCache.set(cacheKey, source);
  while (previewCache.size > 64) previewCache.delete(previewCache.keys().next().value);
}

function cancelPreviewPrefetch() {
  if (previewPrefetchTimer !== null && previewPrefetchIdle && window.cancelIdleCallback) {
    window.cancelIdleCallback(previewPrefetchTimer);
  } else if (previewPrefetchTimer !== null) {
    clearTimeout(previewPrefetchTimer);
  }
  previewPrefetchTimer = null;
  previewPrefetchSequence += 1;
}

function prefetchAdjacentPreviews(bucket) {
  cancelPreviewPrefetch();
  const total = playerTotalDuration();
  const positions = [bucket - 5, bucket + 5].filter((seconds) => seconds >= 0 && seconds < total);
  const sequence = previewPrefetchSequence;
  const run = async () => {
    for (const seconds of positions) {
      if (sequence !== previewPrefetchSequence) return;
      const request = { ...playbackRequestForActive(seconds * 1000), background: true };
      const cacheKey = PlayerView.previewCacheKey(request);
      if (previewCache.has(cacheKey)) continue;
      try {
        const base64 = await api.getPlaybackPreview(request);
        if (base64) rememberPreview(cacheKey, `data:image/jpeg;base64,${base64}`);
      } catch {
        // Idle prefetch is best-effort; hover requests retain priority.
      }
    }
  };
  if (window.requestIdleCallback) {
    previewPrefetchIdle = true;
    previewPrefetchTimer = window.requestIdleCallback(run, { timeout: 700 });
  } else {
    previewPrefetchIdle = false;
    previewPrefetchTimer = setTimeout(run, 180);
  }
}

function handleSeekPreview(event) {
  const wrap = $('#seekWrap');
  const total = playerTotalDuration();
  if (!wrap || !total || !state.player.activeId) return;
  const rect = wrap.getBoundingClientRect();
  if (!rect.width) return;
  const ratio = Math.max(0, Math.min(1, (event.clientX - rect.left) / rect.width));
  const seconds = ratio * total;
  const bucket = Math.min(Math.max(0, total - 0.15), Math.floor(seconds / 5) * 5);
  const request = playbackRequestForActive(bucket * 1000);
  const cacheKey = PlayerView.previewCacheKey(request);
  const sequence = ++previewSequence;
  const preview = $('#seekPreview');
  preview.classList.remove('hidden');
  preview.style.left = `${Math.max(88, Math.min(rect.width - 88, event.clientX - rect.left))}px`;
  preview.dataset.trackId = request.trackId || '';
  preview.dataset.positionMs = String(request.positionMs);
  const previewTrack = currentPrimaryTrack();
  const previewPart = mapOverallToPart(seconds, previewTrack?.parts || state.player.parts).partIndex;
  $('#seekPreviewTime').textContent = `${humanDuration(seconds)} · ${PlayerView.partLabel(previewTrack, previewPart)}`;
  clearTimeout(previewTimer);
  previewTimer = setTimeout(async () => {
    const image = $('#seekPreviewImage');
    if (sequence !== previewSequence) return;
    if (previewCache.has(cacheKey)) {
      image.src = previewCache.get(cacheKey);
      preview.classList.remove('is-loading');
      preview.setAttribute('aria-busy', 'false');
      prefetchAdjacentPreviews(bucket);
      return;
    }
    preview.classList.add('is-loading');
    preview.setAttribute('aria-busy', 'true');
    image.removeAttribute('src');
    try {
      const base64 = await api.getPlaybackPreview(request);
      preview.classList.remove('is-loading');
      preview.setAttribute('aria-busy', 'false');
      if (!base64) {
        if (sequence === previewSequence) image.removeAttribute('src');
        return;
      }
      const source = `data:image/jpeg;base64,${base64}`;
      rememberPreview(cacheKey, source);
      if (sequence === previewSequence) {
        image.src = source;
        prefetchAdjacentPreviews(bucket);
      }
    } catch {
      preview.classList.remove('is-loading');
      preview.setAttribute('aria-busy', 'false');
      if (sequence === previewSequence) image.removeAttribute('src');
    }
  }, 220);
}

function hideSeekPreview() {
  clearTimeout(previewTimer);
  previewSequence += 1;
  cancelPreviewPrefetch();
  const preview = $('#seekPreview');
  preview?.classList.add('hidden');
  preview?.classList.remove('is-loading');
  preview?.setAttribute('aria-busy', 'false');
}

let mindmapInstance = null;
let mindmapSource = null;

function mindmapNodeData(node) {
  const fullText = String(node.title || '');
  const label = fullText.length > 48 ? `${fullText.slice(0, 48)}…` : fullText;
  return {
    content: escapeHtml(label),
    payload: { startMs: node.startMs, evidence: node.evidence || [], fullText },
    children: (node.children || []).map(mindmapNodeData),
  };
}

function renderMindmap() {
  const status = $('#mindmapStatus');
  const source = state.player.summary.result?.mindmap;
  const svg = $('#mindmapCanvas');
  if (!source || !window.markmap?.Markmap) {
    if (status) status.textContent = '生成包含章节的复习文档后显示思维导图。';
    return;
  }
  if (svg.getBoundingClientRect().width <= 0) return;
  status.textContent = '点击章节节点可回跳视频；点击圆点折叠或展开。';
  if (mindmapSource === source && mindmapInstance) {
    Promise.resolve(mindmapInstance.fit()).catch(() => { status.textContent = '思维导图适配失败，可重新打开面板。'; });
    return;
  }
  mindmapSource = source;
  if (!document.querySelector('style[data-markmap-style]')) {
    const style = document.createElement('style');
    style.dataset.markmapStyle = '1';
    style.textContent = window.markmap.globalCSS || '';
    document.head.appendChild(style);
  }
  if (!mindmapInstance) mindmapInstance = window.markmap.Markmap.create(svg, { fitRatio: 0.94 });
  const root = { content: escapeHtml(source.title || '课程复习'), payload: {}, children: (source.children || []).map(mindmapNodeData) };
  Promise.resolve(mindmapInstance.setData(root)).then(() => {
    if (mindmapSource !== source || svg.getBoundingClientRect().width <= 0) return;
    return mindmapInstance.fit();
  }).then(() => {
    if (mindmapSource !== source) return;
    $$('.markmap-node', svg).forEach((node) => {
      node.addEventListener('click', (event) => {
        const data = node.__data__;
        const fullText = data?.payload?.fullText;
        if (fullText) {
          node.setAttribute('aria-label', fullText);
          const tooltip = document.createElementNS('http://www.w3.org/2000/svg', 'title');
          tooltip.textContent = fullText;
          node.appendChild(tooltip);
        }
        if (event.target.tagName.toLowerCase() === 'circle') return;
        const startMs = data?.payload?.startMs;
        if (startMs != null) seekToOverall(Number(startMs) / 1000, true);
      });
    });
  }).catch(() => { status.textContent = '思维导图渲染失败，可导出 Markmap Markdown 查看。'; });
}

function blobDataUrl(blob) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result);
    reader.onerror = () => reject(reader.error || new Error('图片编码失败。'));
    reader.readAsDataURL(blob);
  });
}

function serializedMindmap() {
  const original = $('#mindmapCanvas');
  const clone = original.cloneNode(true);
  clone.querySelector(':scope > g')?.removeAttribute('transform');
  const bounds = original.getBBox();
  const padding = 40;
  const x = Math.floor(bounds.x - padding);
  const y = Math.floor(bounds.y - padding);
  const width = Math.max(320, Math.ceil(bounds.width + padding * 2));
  const height = Math.max(240, Math.ceil(bounds.height + padding * 2));
  clone.setAttribute('xmlns', 'http://www.w3.org/2000/svg');
  clone.setAttribute('width', String(width));
  clone.setAttribute('height', String(height));
  clone.setAttribute('viewBox', `${x} ${y} ${width} ${height}`);
  const style = document.createElementNS('http://www.w3.org/2000/svg', 'style');
  style.textContent = `${window.markmap.globalCSS || ''} svg{background:#fff}`;
  clone.insertBefore(style, clone.firstChild);
  return { source: new XMLSerializer().serializeToString(clone), width, height };
}

async function exportMindmapImage(format) {
  const { source, width, height } = serializedMindmap();
  if (format === 'svg') return blobDataUrl(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  const url = URL.createObjectURL(new Blob([source], { type: 'image/svg+xml;charset=utf-8' }));
  try {
    const image = new Image();
    image.src = url;
    await image.decode();
    const scale = Math.max(1, Math.min(3, 4096 / Math.max(width, height)));
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(width * scale);
    canvas.height = Math.ceil(height * scale);
    const context = canvas.getContext('2d');
    context.fillStyle = '#fff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(image, 0, 0, canvas.width, canvas.height);
    return canvas.toDataURL('image/png');
  } finally {
    URL.revokeObjectURL(url);
  }
}

async function exportStudy(format) {
  const newId = state.player.activeId;
  if (!newId || !state.player.summary.result) {
    showToast('请先生成复习文档。', 'info');
    return;
  }
  try {
    let result;
    if (format === 'png' || format === 'svg') {
      setStudyTab('mindmap');
      await new Promise((resolve) => setTimeout(resolve, 120));
      const dataUrl = await exportMindmapImage(format);
      result = await api.exportStudyImage(newId, format, dataUrl);
    } else {
      result = await api.exportStudy(newId, format);
    }
    if (result?.path) showToast(`已导出：${result.path}`, 'success');
  } catch (error) {
    showToast(`导出失败：${cleanError(error)}`, 'error');
  }
}

function renderSelfTest() {
  const result = state.player.summary.result;
  const host = $('#selfTestList');
  if (!host) return;
  const questions = result?.questionItems?.length
    ? result.questionItems
    : (result?.questions || []).map((question) => ({ question, answer: '', evidence: [] }));
  host.innerHTML = questions.length ? questions.map((item, index) => {
    const status = state.player.reviewStatus[index] || '';
    return `<article class="self-test-item ${status}">
      <div class="self-test-head"><span>问题 ${index + 1}</span>${status ? `<span class="cache-pill ${status === 'mastered' ? 'good' : ''}">${status === 'mastered' ? '已掌握' : '再复习'}</span>` : ''}</div>
      <h4>${escapeHtml(item.question)}</h4>
      <div class="self-test-answer hidden" id="selfTestAnswer${index}">${escapeHtml(item.answer || '请回到依据片段作答。')}</div>
      <div class="self-test-actions">
        <button class="tiny-btn" data-question-toggle="${index}" type="button">查看答案</button>
        ${item.evidence?.length ? `<button class="tiny-btn" data-question-evidence="${escapeHtml(item.evidence[0])}" type="button">查看依据 ${escapeHtml(item.evidence[0])}</button>` : ''}
        <button class="tiny-btn" data-review-index="${index}" data-review-status="mastered" type="button">已掌握</button>
        <button class="tiny-btn" data-review-index="${index}" data-review-status="again" type="button">再复习</button>
      </div>
    </article>`;
  }).join('') : '<div class="notes-empty">生成复习文档后，这里会显示带答案和依据的自测题。</div>';
}

async function loadReviewStatuses() {
  const newId = state.player.activeId;
  const count = state.player.summary.result?.questionItems?.length || 0;
  if (!newId || !count) return;
  const rows = await Promise.all(Array.from({ length: count }, (_, index) => api.getReviewStatus(newId, index).catch(() => null)));
  if (state.player.activeId !== newId) return;
  state.player.reviewStatus = Object.fromEntries(rows.map((row, index) => [index, row?.data?.status]).filter(([, status]) => status));
  renderSelfTest();
}

async function setReviewStatus(index, status) {
  const newId = state.player.activeId;
  if (!newId) return;
  try {
    await api.setReviewStatus(newId, index, status);
    state.player.reviewStatus[index] = status;
    renderSelfTest();
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

async function askCourseQuestion() {
  const newId = state.player.activeId;
  const question = $('#courseQuestion').value.trim();
  if (!question) {
    showToast('先输入想追问的问题。', 'info');
    return;
  }
  state.player.qa = { loading: true, answer: null, error: '' };
  $('#courseAnswer').innerHTML = '<div class="summary-status">正在检索原句并生成有依据的回答…</div>';
  try {
    const result = await api.askStudyQuestion(newId, question);
    state.player.qa = { loading: false, answer: result, error: '' };
    $('#courseAnswer').innerHTML = `<p>${escapeHtml(result.answer)}</p><div class="summary-evidence-row">${result.evidence.map((id) => `<button class="summary-evidence-btn" data-question-evidence="${escapeHtml(id)}" type="button">依据 ${escapeHtml(id)}</button>`).join('')}</div>`;
  } catch (error) {
    state.player.qa = { loading: false, answer: null, error: cleanError(error) };
    $('#courseAnswer').innerHTML = `<div class="summary-limitation">${escapeHtml(cleanError(error))}</div>`;
  }
}

function renderSenseVoiceModelStatus(status) {
  const node = $('#sensevoiceModelStatus');
  const button = $('#sensevoiceDownloadBtn');
  if (!node || !button || !status) return;
  const tiny = status.engine === 'tinyasr';
  const percent = Math.round(Math.max(0, Math.min(1, Number(status.progress) || 0)) * 100);
  node.textContent = status.ready
    ? `${tiny ? 'TinyASR' : 'SenseVoice'} 本地模型已就绪（${humanSize(status.bytes || 0)}），可完全离线转写。`
    : status.status === 'downloading'
      ? `${status.message || '正在下载模型'} ${percent}%${status.total ? ` · ${humanSize(status.downloaded || 0)} / ${humanSize(status.total)}` : ''}`
      : status.error || status.message || (status.partial ? '检测到未完成下载，可从断点继续。' : tiny ? 'TinyASR 中文模型尚未下载（约 35.5 MiB + VAD）。' : 'SenseVoice 本地模型尚未下载（约 158 MiB + VAD）。');
  button.disabled = false;
  button.textContent = status.status === 'downloading' ? '取消下载' : status.ready ? '重新检查' : status.partial ? '继续下载' : '下载本地模型';
}

async function refreshSenseVoiceModelStatus() {
  const provider = $('#summaryAsrProvider')?.value || 'sensevoice';
  const tiny = ['tinyasr', 'tinyasr-aligned'].includes(provider);
  if (!['tinyasr', 'sensevoice', 'tinyasr-aligned', 'deepseek-aligned'].includes(provider)) {
    $('#sensevoiceModelStatus').textContent = '当前引擎使用云端或外部工具，无需下载本地模型。';
    $('#sensevoiceDownloadBtn').disabled = true;
    return;
  }
  try {
    const status = await (tiny ? api.getTinyAsrModelStatus() : api.getSenseVoiceModelStatus());
    renderSenseVoiceModelStatus({ ...status, engine: tiny ? 'tinyasr' : 'sensevoice' });
  } catch (error) {
    const node = $('#sensevoiceModelStatus');
    if (node) node.textContent = cleanError(error);
  }
}

async function toggleSenseVoiceModelDownload() {
  const tiny = ['tinyasr', 'tinyasr-aligned'].includes($('#summaryAsrProvider').value);
  try {
    const status = await (tiny ? api.getTinyAsrModelStatus() : api.getSenseVoiceModelStatus());
    if (status.status === 'downloading') await (tiny ? api.cancelTinyAsrModelDownload() : api.cancelSenseVoiceModelDownload());
    else if (status.ready) await refreshSenseVoiceModelStatus();
    else await (tiny ? api.downloadTinyAsrModel() : api.downloadSenseVoiceModel());
    await refreshSenseVoiceModelStatus();
  } catch (error) {
    setSummarySettingsStatus(cleanError(error), 'error');
  }
}

function openSummarySettings() {
  state.summarySettings.open = true;
  $('#summaryBackdrop').classList.remove('hidden');
  $('#summaryBackdrop').setAttribute('aria-hidden', 'false');
  setSummarySettingsStatus('正在读取设置…');
  api.getSummarySettings().then((settings) => {
    if (!state.summarySettings.open) return;
    for (const role of ['Text', 'Vision']) {
      $(`#summary${role}Provider`).value = settings[`${role.toLowerCase()}Provider`] || 'magpie';
      $(`#summary${role}BaseUrl`).value = settings[`${role.toLowerCase()}BaseUrl`] || '';
      $(`#summary${role}Model`).value = settings[`${role.toLowerCase()}Model`] || '';
      $(`#summary${role}ApiKey`).value = '';
    }
    $('#summaryVisionEnabled').checked = settings.visionEnabled !== false;
    $('#summarySceneDetect').checked = settings.sceneDetect !== false;
    $('#summaryAsrProvider').value = settings.asrProvider || 'sensevoice';
    $('#summaryAsrBaseUrl').value = settings.asrBaseUrl || '';
    $('#summaryAsrModel').value = settings.asrModel || '';
    $('#summaryAsrApiKey').value = '';
    $('#summaryMaxFrames').value = String(settings.maxFrames || 36);
    $('#summaryFrameInterval').value = String(settings.frameIntervalSec || 0);
    $('#summaryClearApiKey').checked = false;
    updateAsrFormState();
    refreshSenseVoiceModelStatus();
    const savedKeys = [settings.hasTextApiKey && '文本', settings.hasVisionApiKey && '视觉', settings.hasAsrApiKey && 'ASR'].filter(Boolean);
    setSummarySettingsStatus(savedKeys.length ? `已加密保存：${savedKeys.join('、')} Key（留空则不修改）。` : '本机 Magpie 通常无需 Key；DeepSeek 等云端服务需要单独配置。');
  }).catch((error) => setSummarySettingsStatus(cleanError(error), 'error'));
}

function closeSummarySettings() {
  state.summarySettings.open = false;
  $('#summaryBackdrop').classList.add('hidden');
  $('#summaryBackdrop').setAttribute('aria-hidden', 'true');
}

function setSummarySettingsStatus(text, type = '') {
  const node = $('#summarySettingsStatus');
  if (!node) return;
  node.textContent = text || '';
  node.className = `summary-settings-status ${type}`.trim();
}

function updateAsrFormState() {
  const provider = $('#summaryAsrProvider').value;
  const remote = ['deepseek', 'deepseek-aligned', 'tinyasr-aligned', 'magpie', 'openai-compatible'].includes(provider);
  $('#summaryAsrBaseUrl').disabled = !remote;
  $('#summaryAsrBaseUrl').required = remote;
  $('#summaryAsrModel').disabled = !remote || ['deepseek-aligned', 'tinyasr-aligned'].includes(provider);
  $('#summaryAsrModel').required = remote && !['deepseek', 'deepseek-aligned', 'tinyasr-aligned'].includes(provider);
  $('#summaryAsrApiKey').disabled = !remote;
}

function applyProviderDefault(role) {
  const select = $(`#summary${role}Provider`);
  const input = $(`#summary${role}BaseUrl`);
  const defaults = {
    magpie: 'http://127.0.0.1:3425/v1',
    deepseek: 'https://api.deepseek.com',
    'openai-compatible': role === 'Vision' || role === 'Text' ? 'http://127.0.0.1:11434/v1' : '',
  };
  const known = [...Object.values(defaults), 'http://127.0.0.1:11434/v1'];
  if (!input.value.trim() || known.includes(input.value.trim())) input.value = defaults[select.value] || '';
}

function collectSummarySettingsPatch() {
  const clear = $('#summaryClearApiKey').checked;
  const patch = {
    visionEnabled: $('#summaryVisionEnabled').checked,
    sceneDetect: $('#summarySceneDetect').checked,
    asrProvider: $('#summaryAsrProvider').value,
    asrBaseUrl: $('#summaryAsrBaseUrl').value.trim(),
    asrModel: $('#summaryAsrModel').value.trim(),
    maxFrames: Number($('#summaryMaxFrames').value),
    frameIntervalSec: Number($('#summaryFrameInterval').value),
  };
  for (const role of ['Text', 'Vision']) {
    const key = role.toLowerCase();
    patch[`${key}Provider`] = $(`#summary${role}Provider`).value;
    patch[`${key}BaseUrl`] = $(`#summary${role}BaseUrl`).value.trim();
    patch[`${key}Model`] = $(`#summary${role}Model`).value.trim();
    const secret = $(`#summary${role}ApiKey`).value.trim();
    if (clear) patch[`${key}ApiKey`] = '';
    else if (secret) patch[`${key}ApiKey`] = secret;
  }
  const asrSecret = $('#summaryAsrApiKey').value.trim();
  if (clear) patch.asrApiKey = '';
  else if (asrSecret) patch.asrApiKey = asrSecret;
  return patch;
}

async function persistSummarySettingsDraft() {
  const saved = await api.saveSummarySettings(collectSummarySettingsPatch());
  for (const id of ['#summaryTextApiKey', '#summaryVisionApiKey', '#summaryAsrApiKey']) $(id).value = '';
  $('#summaryClearApiKey').checked = false;
  return saved;
}

async function loadSummaryModels(role) {
  const button = $(`[data-load-models="${role}"]`);
  button.disabled = true;
  setSummarySettingsStatus(`正在保存配置并读取${role === 'vision' ? '视觉' : '文本'}模型…`);
  try {
    await persistSummarySettingsDraft();
    const models = await api.listSummaryModels(role);
    state.summarySettings.models = models;
    const list = role === 'vision' ? $('#summaryVisionModelList') : $('#summaryTextModelList');
    list.innerHTML = models.map((model) => `<option value="${escapeHtml(model.id)}">${escapeHtml(model.displayName || model.id)}${model.input?.length ? ` · ${model.input.join('/')}` : ''}</option>`).join('');
    const visionModels = models.filter((model) => !model.input?.length || model.input.includes('image'));
    setSummarySettingsStatus(models.length
      ? `已加载 ${models.length} 个模型。${role === 'vision' ? `其中 ${visionModels.length} 个声明支持图片输入。` : '可自由选择或手动填写。'}`
      : '服务连接成功，但没有返回模型。', 'success');
  } catch (error) {
    setSummarySettingsStatus(cleanError(error), 'error');
  } finally {
    button.disabled = false;
  }
}

async function testSummaryProvider(role) {
  const button = $(`[data-test-provider="${role}"]`);
  button.disabled = true;
  setSummarySettingsStatus('正在保存配置并测试连接…');
  try {
    await persistSummarySettingsDraft();
    const result = await api.testSummaryProvider(role);
    setSummarySettingsStatus(result.message || '连接成功。', 'success');
  } catch (error) {
    setSummarySettingsStatus(cleanError(error), 'error');
  } finally {
    button.disabled = false;
  }
}

async function saveSummarySettingsFromForm(event) {
  event.preventDefault();
  if (state.summarySettings.saving) return;
  state.summarySettings.saving = true;
  setSummarySettingsStatus('正在保存设置…');
  try {
    const saved = await persistSummarySettingsDraft();
    setSummarySettingsStatus(saved.hasApiKey ? '设置已保存，API Key 已在系统安全存储中加密保存。' : '设置已保存。', 'success');
    showToast('AI 复习设置已保存', 'success');
    closeSummarySettings();
  } catch (error) {
    setSummarySettingsStatus(cleanError(error), 'error');
  } finally {
    state.summarySettings.saving = false;
  }
}

// ------------------------------------------------------------------ favorite sync helper
function refreshFavoriteDependents() {
  const favoriteSet = new Set((state.favorites || []).map((item) => String(item.NewID)));
  for (const item of state.media.items || []) item.favorite = favoriteSet.has(String(item.newId));
  if (state.media.loaded) loadMedia({ silent: true });
  if (state.aggregation.loaded) refreshAggregationData();
  if (state.page === 'aggregation') renderAggregation();
  if (state.page === 'player') {
    if (state.player.showLibrary) renderPlayerLibrary();
    else renderTheaterMeta();
  }
}

function findAggregationLecture(id) {
  for (const group of state.aggregation.groups || []) {
    const lecture = (group.lectures || []).find((item) => String(item.NewID) === String(id));
    if (lecture) return lecture;
  }
  return null;
}

function handleVideoLoadedMetadata() {
  const video = $('#videoPlayer');
  if (!video) return;
  if (state.player.pendingSeek != null) {
    const target = Math.max(0, Math.min(state.player.pendingSeek, Math.max(0, (Number(video.duration) || 0) - 0.2)));
    try { video.currentTime = target; } catch { /* ignore */ }
    state.player.pendingSeek = null;
  }
  if (state.player.shouldAutoplay) {
    state.player.shouldAutoplay = false;
    video.play().catch(() => {
      state.player.loading = false;
      setVideoLoading(false);
      updatePlayerControls();
    });
  }
  updateVideoTimeUI();
}

function handleSecondaryLoadedMetadata() {
  const secondary = $('#secondaryVideoPlayer');
  if (!secondary || !currentSecondaryTrack()) return;
  secondary.muted = true;
  secondary.playbackRate = Number($('#videoPlayer')?.playbackRate) || 1;
  if (state.player.secondaryPendingSeek != null) {
    const target = Math.max(0, Math.min(state.player.secondaryPendingSeek, Math.max(0, (Number(secondary.duration) || 0) - 0.1)));
    try { secondary.currentTime = target; } catch { /* ignore */ }
    state.player.secondaryPendingSeek = null;
  }
  if (state.player.secondaryShouldAutoplay) secondary.play().catch(() => {});
}

let lastSecondaryDriftSync = 0;
function handleSecondaryTimeUpdate() {
  const now = Date.now();
  if (now - lastSecondaryDriftSync < 400) return;
  lastSecondaryDriftSync = now;
  syncSecondaryDrift();
}

function handleSecondaryError() {
  const secondary = $('#secondaryVideoPlayer');
  if (!secondary?.src || !['compare', 'focus'].includes(state.player.viewMode)) return;
  setPlayerViewMode('single');
  showToast('第二视角暂时不可用，已继续单视角播放。', 'warn');
}

function playAdjacentMedia(direction) {
  const index = state.player.playlist.findIndex((item) => String(item.newId) === String(state.player.activeId));
  const target = state.player.playlist[index + direction];
  if (!target) return;
  if (target.online) playProgressive(target.course || findCourse(target.newId), state.player.primaryTrackId);
  else playMedia(target.newId);
  $('#playerMore')?.removeAttribute('open');
}

function handleVideoEnded() {
  savePlayerProgress(true);
  if (state.player.partIndex < state.player.parts.length - 1) {
    loadVideoPart(state.player.partIndex + 1, 0, true);
    return;
  }
  state.player.loading = false;
  updatePlayerControls();
  if (state.settings.autoplayNext === false) return;
  const index = state.player.playlist.findIndex((item) => String(item.newId) === String(state.player.activeId));
  if (index >= 0 && index < state.player.playlist.length - 1) {
    setTimeout(() => {
      const next = state.player.playlist[index + 1];
      if (next && state.page === 'player') {
        if (next.online) playProgressive(next.course || findCourse(next.newId), state.player.primaryTrackId);
        else playMedia(next.newId);
      }
    }, 350);
  }
}

function showVideoError(message) {
  state.player.loading = false;
  setVideoLoading(false);
  $('#videoErrorTitle').textContent = state.player.stream ? '在线播放暂时中断' : '播放遇到问题';
  $('#videoErrorText').textContent = message || '请检查本地文件、网络连接或重新尝试。';
  $('#videoError').classList.remove('hidden');
  updatePlayerControls();
}

function handleVideoError() {
  const video = $('#videoPlayer');
  if (!state.player.activeId) return;
  if (state.player.stream && state.player.streamId && state.player.refreshAttempts < 1) {
    retryPlayerVideo();
    return;
  }
  const detail = video && video.error ? `媒体错误代码 ${video.error.code}` : '';
  showVideoError(`无法解码或连接这个视频${detail ? `（${detail}）` : ''}。可以点击重试，或返回媒体库选择其他录播。`);
}

// ------------------------------------------------------------------ event wiring
let searchTimer = null;
$('#searchInput').addEventListener('input', (event) => {
  state.search = event.target.value;
  clearTimeout(searchTimer);
  searchTimer = setTimeout(() => {
    state.visibleCount = 24;
    renderCurrentList();
  }, 120);
});

$('#clearSearchBtn').addEventListener('click', () => {
  state.search = '';
  $('#searchInput').value = '';
  state.visibleCount = 24;
  renderCurrentList();
  $('#searchInput').focus();
});

$('#sortSelect').addEventListener('change', (event) => {
  state.sort = event.target.value;
  state.visibleCount = 24;
  if (state.page === 'courses') loadCourses();
  else renderCurrentList();
});

$('#courseGrid').addEventListener('click', (event) => {
  const actionNode = event.target.closest('[data-action]');
  if (!actionNode) return;
  const action = actionNode.dataset.action;
  if (action === 'favorite') {
    event.stopPropagation();
    const course = findCourse(actionNode.dataset.id) || state.favorites.find((item) => String(item.NewID) === actionNode.dataset.id);
    toggleFavorite(course);
  } else if (action === 'open') {
    const course = findCourse(actionNode.dataset.id);
    if (course) openDrawer(course);
  } else if (action === 'retry-courses') {
    loadCourses();
  } else if (action === 'goto-courses') {
    switchPage('courses');
  } else if (action === 'clear-search') {
    state.search = '';
    $('#searchInput').value = '';
    renderCurrentList();
  }
});

$('#courseGrid').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('.course-card');
  if (!card) return;
  event.preventDefault();
  const course = findCourse(card.dataset.id);
  if (course) openDrawer(course);
});

$('#loadMoreWrap').addEventListener('click', (event) => {
  const button = event.target.closest('[data-action="load-more"]');
  if (!button) return;
  state.visibleCount += 24;
  renderCurrentList();
});

$('#detailDrawer').addEventListener('click', async (event) => {
  const actionNode = event.target.closest('[data-action]');
  if (actionNode) {
    const action = actionNode.dataset.action;
    if (action === 'close-drawer') closeDrawer();
    else if (action === 'toggle-favorite') toggleFavorite(state.detail.course);
    else if (action === 'select-mode') selectMode(actionNode.dataset.mode);
    else if (action === 'retry-detail') loadDetail(state.detail.course);
    else if (action === 'play-now') playCurrentFromDrawer();
    else if (action === 'enqueue') enqueueCurrent();
    else if (action === 'change-dir') chooseDownloadDir();
    return;
  }
  if (event.target.closest('.mode-card')) return;
});

$('#drawerBackdrop').addEventListener('click', (event) => {
  if (event.target === $('#drawerBackdrop')) closeDrawer();
});

document.addEventListener('keydown', (event) => {
  if (event.key === 'Escape' && $('#playerTagsMenu')?.open) {
    $('#playerTagsMenu').removeAttribute('open');
    return;
  }
  if (event.key === 'Escape' && !$('#shortcutBackdrop').classList.contains('hidden')) {
    $('#shortcutBackdrop').classList.add('hidden');
    $('#shortcutBackdrop').setAttribute('aria-hidden', 'true');
    return;
  }
  if (event.key === 'Escape' && state.summarySettings.open) {
    closeSummarySettings();
    return;
  }
  if (event.key === 'Escape' && state.webvpnModal.open) {
    closeWebVpnModal();
    return;
  }
  if (event.key === 'Escape' && !$('#screenshotBackdrop').classList.contains('hidden')) {
    closeScreenshot();
    return;
  }
  if (event.key === 'Escape' && state.detail.open) closeDrawer();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !$('#mainView').classList.contains('hidden')) {
    event.preventDefault();
    const targetSelector = state.page === 'aggregation'
      ? '#aggSearchInput'
      : (state.page === 'player' && state.player.showLibrary ? '#playerSearchInput' : '#searchInput');
    const target = $(targetSelector) || $('#searchInput');
    target.focus();
    target.select();
    return;
  }
  if (state.page === 'player' && !state.player.showLibrary && state.player.activeId) {
    const editable = event.target.closest('input, textarea, select, button, [contenteditable="true"]');
    if (editable || event.ctrlKey || event.metaKey || event.altKey) return;
    const video = $('#videoPlayer');
    const key = event.key.toLowerCase();
    if (key === ' ' || key === 'k') {
      event.preventDefault();
      togglePlayback();
    } else if (key === 'arrowleft') {
      event.preventDefault();
      seekToOverall(playerOverallPosition() - 5, !video.paused);
    } else if (key === 'arrowright') {
      event.preventDefault();
      seekToOverall(playerOverallPosition() + 5, !video.paused);
    } else if (key === 'j') {
      event.preventDefault();
      seekToOverall(playerOverallPosition() - 10, !video.paused);
    } else if (key === 'l') {
      event.preventDefault();
      seekToOverall(playerOverallPosition() + 10, !video.paused);
    } else if (key === 'arrowup') {
      event.preventDefault();
      video.volume = Math.min(1, video.volume + 0.05);
    } else if (key === 'arrowdown') {
      event.preventDefault();
      video.volume = Math.max(0, video.volume - 0.05);
    } else if (key === 'm') {
      event.preventDefault();
      video.muted = !video.muted;
    } else if (key === 'f') {
      event.preventDefault();
      toggleFullscreen();
    } else if (key === 'a') {
      event.preventDefault();
      toggleAbLoop();
    } else if (key === 'n') {
      event.preventDefault();
      setStudyTab('notes');
      $('#noteDraft').focus();
    } else if (key === 'c') {
      event.preventDefault();
      captureCurrentFrame();
    } else if (key === '[' || key === ']') {
      event.preventDefault();
      adjustPlaybackRate(key === '[' ? -1 : 1);
    } else if (/^[0-9]$/.test(key)) {
      event.preventDefault();
      seekToOverall(playerTotalDuration() * Number(key) / 10, !video.paused);
    } else if (key === ',' || key === '.') {
      event.preventDefault();
      if (video.paused) seekToOverall(playerOverallPosition() + (key === ',' ? -1 / 30 : 1 / 30), false);
      else showToast('请先暂停再逐帧查看。', 'info');
    } else if (key === '?') {
      event.preventDefault();
      $('#shortcutBackdrop').classList.remove('hidden');
      $('#shortcutBackdrop').setAttribute('aria-hidden', 'false');
    }
  }
});

$('#downloadsGrid').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;
  const action = button.dataset.action;
  const id = button.dataset.id;
  try {
    if (action === 'goto-courses') switchPage('courses');
    else if (action === 'pause') {
      button.disabled = true;
      await api.pauseDownload(id);
    } else if (action === 'resume') {
      button.disabled = true;
      const resumed = await api.resumeDownload(id);
      if (resumed) showToast('已继续下载，将自动从断点恢复', 'success');
    } else if (action === 'remove') {
      button.disabled = true;
      const result = await api.removeDownload(id);
      if (result) showToast('已移除记录，本地文件仍保留', 'info');
    } else if (action === 'play-download') await playDownloadTask(id);
    else if (action === 'showfolder') await api.showDownloadInFolder(id);
    else if (action === 'login') showLogin('下载任务需要重新登录，扫码后请回到下载管理点击“继续”。');
    else if (action === 'webvpn') {
      openWebVpnModal({ afterAuth: 'downloads', error: '下载任务需要重新认证 WebVPN；认证完成后会自动继续失败的任务。', check: false });
    }
  } catch (error) {
    if (isAuthError(error)) handleAuthExpired(cleanError(error));
    else if (isWebVpnAuthError(error)) openWebVpnModal({ afterAuth: 'downloads', error: cleanError(error), check: false });
    else showToast(cleanError(error), 'error');
  }
});

// ------------------------------------------------------------------ new feature event wiring
$('#aggSearchInput').addEventListener('input', (event) => {
  state.aggregation.query = event.target.value || '';
  state.aggregation.visibleCount = 12;
  renderAggregation();
});

$('#aggSortSelect').addEventListener('change', (event) => {
  state.aggregation.sort = event.target.value || 'recent';
  state.aggregation.visibleCount = 12;
  renderAggregation();
});

$('#aggregationView').addEventListener('click', async (event) => {
  const actionNode = event.target.closest('[data-agg-action]');
  if (!actionNode) return;
  const action = actionNode.dataset.aggAction;
  if (action === 'load-more') {
    state.aggregation.visibleCount = (state.aggregation.visibleCount || 12) + 12;
    renderAggregation();
    return;
  }
  if (action === 'back') {
    closeAggregationDetail();
    return;
  }
  if (action === 'open') {
    openAggregationDetail(actionNode.dataset.key);
    return;
  }
  if (action === 'retry-aggregation') {
    await loadAggregation(true);
    return;
  }
  const id = actionNode.dataset.id;
  const lecture = findAggregationLecture(id);
  if (!lecture) return;
  if (action === 'detail') openDrawer(lecture);
  else if (action === 'favorite') toggleFavorite(lecture);
  else if (action === 'cache') cacheLecture(lecture, modeForLecture(id));
  else if (action === 'play') playLecture(lecture, modeForLecture(id));
});

$('#aggregationView').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  const card = event.target.closest('.agg-card');
  if (!card) return;
  event.preventDefault();
  openAggregationDetail(card.dataset.key);
});

$('#aggregationView').addEventListener('change', (event) => {
  const select = event.target.closest('[data-agg-mode]');
  if (!select) return;
  state.aggregation.modes[select.dataset.id] = select.value === 'VGA' ? 'VGA' : 'auto';
});

$('#playerScopeChips').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-scope]');
  if (!chip) return;
  state.player.scope = chip.dataset.scope;
  renderPlayerLibrary();
});

let playerSearchTimer = null;
$('#playerSearchInput').addEventListener('input', (event) => {
  state.player.query = event.target.value || '';
  clearTimeout(playerSearchTimer);
  playerSearchTimer = setTimeout(() => {
    if (state.page === 'player' && state.player.showLibrary) renderPlayerLibrary();
  }, 100);
});

$('#playerTagFilters').addEventListener('click', (event) => {
  const chip = event.target.closest('[data-action="filter-tag"]');
  if (!chip) return;
  const tag = chip.dataset.tag;
  state.player.tag = state.player.tag === tag ? null : tag;
  renderPlayerLibrary();
});

function handlePlayerLibraryAction(node) {
  if (!node) return;
  const action = node.dataset.action;
  const id = node.dataset.id;
  if (action === 'play-media') playMedia(id);
  else if (action === 'play-online') {
    const course = findCourse(id) || playerLibraryItems().find((item) => String(item.newId) === String(id))?.course;
    if (course) playProgressive(course, 'VGA');
    else showToast('在线课程信息尚未加载，请刷新后重试。', 'info');
  } else if (action === 'cache-online') {
    const course = findCourse(id);
    if (course) cacheLecture(course, 'VGA');
  } else if (action === 'goto-aggregation') switchPage('aggregation');
  else if (action === 'goto-courses') switchPage('courses');
  else if (action === 'reload-media') {
    ensureMediaLoaded(true);
    ensurePlayerCourses();
  } else if (action === 'retry-player-courses') {
    state.coursesError = null;
    loadCourses();
  } else if (action === 'reset-player-filter') {
    state.player.scope = 'all';
    state.player.query = '';
    state.player.tag = null;
    $('#playerSearchInput').value = '';
    renderPlayerLibrary();
  }
}

$('#playerLibraryGrid').addEventListener('click', (event) => {
  handlePlayerLibraryAction(event.target.closest('[data-action]'));
});

$('#playerRecentSection').addEventListener('click', (event) => {
  handlePlayerLibraryAction(event.target.closest('[data-action]'));
});

$('#playerLibraryGrid').addEventListener('keydown', (event) => {
  if (event.key !== 'Enter' && event.key !== ' ') return;
  if (event.target.closest('button')) return;
  const card = event.target.closest('.media-card');
  if (!card) return;
  event.preventDefault();
  handlePlayerLibraryAction(card);
});

$('#cacheQueueSection').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-cache-action]');
  if (!button) return;
  button.disabled = true;
  try {
    const action = button.dataset.cacheAction;
    const id = button.dataset.id;
    if (action === 'pause') await api.pauseCache(id);
    else if (action === 'resume') await api.resumeCache(id);
    else if (action === 'remove') await api.removeCache(id);
    scheduleMediaReload();
  } catch (error) {
    if (isAuthError(error)) handleAuthExpired(cleanError(error));
    else if (isWebVpnAuthError(error)) openWebVpnModal({ afterAuth: 'player', error: cleanError(error), check: false });
    else showToast(cleanError(error), 'error');
  }
});

async function updatePlaybackPreferences(patch) {
  try {
    const settings = await api.updateSettings(patch);
    state.settings = { ...state.settings, ...settings };
    if (patch.progressivePlayback !== undefined) {
      showToast(patch.progressivePlayback ? '已开启边播边存：直接播放时会在后台缓存整节录播' : '已关闭边播边存：仍可直接在线播放，只有点击“仅缓存”才保存到本地', 'success');
    } else if (patch.autoplayNext !== undefined) {
      showToast(patch.autoplayNext ? '已开启同课程自动连播' : '已关闭自动连播', 'info');
    }
    if (state.aggregation.loaded) refreshAggregationData();
  } catch (error) {
    showToast(cleanError(error), 'error');
    renderPlayerLibrary();
  }
}

$('#progressiveToggle').addEventListener('change', (event) => updatePlaybackPreferences({ progressivePlayback: event.target.checked }));
$('#autoplayNextToggle').addEventListener('change', (event) => updatePlaybackPreferences({ autoplayNext: event.target.checked }));

$('#summarySettingsBtn').addEventListener('click', openSummarySettings);
$('#summarySettingsInline').addEventListener('click', openSummarySettings);
$('#summaryModalClose').addEventListener('click', closeSummarySettings);
$('#summarySettingsCancel').addEventListener('click', closeSummarySettings);
$('#summaryBackdrop').addEventListener('click', (event) => {
  if (event.target === $('#summaryBackdrop')) closeSummarySettings();
});
$$('[data-load-models]').forEach((button) => button.addEventListener('click', () => loadSummaryModels(button.dataset.loadModels)));
$$('[data-test-provider]').forEach((button) => button.addEventListener('click', () => testSummaryProvider(button.dataset.testProvider)));
$$('[data-provider-role]').forEach((select) => select.addEventListener('change', () => applyProviderDefault(select.dataset.providerRole === 'text' ? 'Text' : 'Vision')));
$('#summaryAsrProvider').addEventListener('change', () => {
  const provider = $('#summaryAsrProvider').value;
  const current = $('#summaryAsrBaseUrl').value.trim();
  if (['deepseek', 'deepseek-aligned', 'tinyasr-aligned'].includes(provider) && (!current || current.includes('127.0.0.1') || current.includes('localhost'))) $('#summaryAsrBaseUrl').value = 'https://api.deepseek.com';
  if (provider === 'sensevoice') $('#summaryAsrModel').value = 'sensevoice-small-int8';
  if (['tinyasr', 'tinyasr-aligned'].includes(provider)) $('#summaryAsrModel').value = 'tinyasr-zh';
  if (provider === 'deepseek-aligned') $('#summaryAsrModel').value = 'sensevoice-small-int8';
  updateAsrFormState();
  refreshSenseVoiceModelStatus();
});
$('#sensevoiceDownloadBtn').addEventListener('click', toggleSenseVoiceModelDownload);
$('#summarySettingsForm').addEventListener('submit', saveSummarySettingsFromForm);

$('#addNoteBtn').addEventListener('click', addTemporaryNote);
$('#noteDraft').addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    addTemporaryNote();
  }
});
$('#captureShotBtn').addEventListener('click', captureCurrentFrame);
$('#notesCard').addEventListener('click', async (event) => {
  const seek = event.target.closest('[data-note-seek]');
  if (seek) {
    await seekToOverall((Number(seek.dataset.noteSeek) || 0) / 1000);
    return;
  }
  const save = event.target.closest('[data-note-save]');
  if (save) {
    const id = save.dataset.noteSave;
    const note = (state.player.notes || []).find((item) => item.id === id);
    if (!note) return;
    if (noteSaveTimers.has(id)) {
      clearTimeout(noteSaveTimers.get(id));
      noteSaveTimers.delete(id);
    }
    const textarea = $(`[data-note-edit="${CSS.escape(id)}"]`, $('#notesList'));
    try {
      const updated = await api.updateNote(id, { body: textarea?.value ?? note.body, draft: false });
      if (updated) Object.assign(note, updated);
      renderNotesForActive();
    } catch (error) {
      showToast(`保存失败：${cleanError(error)}`, 'error');
    }
    return;
  }
  const remove = event.target.closest('[data-note-delete]');
  if (remove) {
    const id = remove.dataset.noteDelete;
    if (noteSaveTimers.has(id)) {
      clearTimeout(noteSaveTimers.get(id));
      noteSaveTimers.delete(id);
    }
    try {
      await api.deleteNote(id);
      state.player.notes = (state.player.notes || []).filter((item) => item.id !== id);
      renderNotesForActive();
    } catch (error) {
      showToast(`删除失败：${cleanError(error)}`, 'error');
    }
    return;
  }
  const shot = event.target.closest('[data-shot-open]');
  if (shot) await openScreenshot(shot.dataset.shotOpen);
});
$('#notesList').addEventListener('input', (event) => {
  const textarea = event.target.closest('[data-note-edit]');
  if (!textarea) return;
  const id = textarea.dataset.noteEdit;
  const note = (state.player.notes || []).find((item) => item.id === id);
  if (note) note.body = textarea.value;
  if (noteSaveTimers.has(id)) clearTimeout(noteSaveTimers.get(id));
  noteSaveTimers.set(id, setTimeout(() => flushNoteEdit(id, textarea.value), 600));
});
$('#notesList').addEventListener('focusout', (event) => {
  const textarea = event.target.closest('[data-note-edit]');
  if (!textarea) return;
  const id = textarea.dataset.noteEdit;
  if (!noteSaveTimers.has(id)) return;
  clearTimeout(noteSaveTimers.get(id));
  flushNoteEdit(id, textarea.value);
});
$('#closeScreenshotBtn').addEventListener('click', closeScreenshot);
$('#screenshotBackdrop').addEventListener('click', (event) => {
  if (event.target === $('#screenshotBackdrop')) closeScreenshot();
});
$('#revealScreenshotBtn').addEventListener('click', async () => {
  if (!activeScreenshotId) return;
  try {
    await api.revealScreenshot(activeScreenshotId);
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
});
$('#deleteScreenshotBtn').addEventListener('click', async () => {
  if (!activeScreenshotId) return;
  const id = activeScreenshotId;
  try {
    await api.deleteScreenshot(id);
    state.player.screenshots = (state.player.screenshots || []).filter((shot) => shot.id !== id);
    closeScreenshot();
    renderNotesForActive();
  } catch (error) {
    showToast(`删除截图失败：${cleanError(error)}`, 'error');
  }
});
async function openEvidenceById(id) {
  if (!id || !state.player.activeId) return;
  if (String(id).startsWith('T')) {
    openTranscriptEvidence(id);
    return;
  }
  try {
    const image = await api.readEvidenceImage(state.player.activeId, id);
    const evidence = (state.player.summary.result?.evidence || []).find((item) => item.id === id);
    activeScreenshotId = null;
    $('#screenshotFull').src = image;
    $('#screenshotModalCaption').textContent = `摘要依据 ${id}${evidence ? ` · ${noteTimeLabel((evidence.time || 0) * 1000)}` : ''}`;
    $('#deleteScreenshotBtn').classList.add('hidden');
    $('#revealScreenshotBtn').classList.add('hidden');
    $('#screenshotBackdrop').classList.remove('hidden');
    $('#screenshotBackdrop').setAttribute('aria-hidden', 'false');
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
}

$('#summaryResult').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-evidence-id]');
  if (button) await openEvidenceById(button.dataset.evidenceId);
});

const video = $('#videoPlayer');
const secondaryVideo = $('#secondaryVideoPlayer');
const volumeInput = $('#volumeInput');
const savedVolumeRaw = localStorage.getItem('buct.player.volume');
const savedVolume = savedVolumeRaw === null ? 1 : Number(savedVolumeRaw);
video.volume = Number.isFinite(savedVolume) ? Math.max(0, Math.min(1, savedVolume)) : 1;
video.muted = localStorage.getItem('buct.player.muted') === '1';
secondaryVideo.muted = true;
volumeInput.value = String(video.volume);

video.addEventListener('loadedmetadata', handleVideoLoadedMetadata);
video.addEventListener('canplay', () => {
  state.player.loading = false;
  setVideoLoading(false);
  updateVideoTimeUI();
});
video.addEventListener('playing', () => {
  state.player.loading = false;
  setVideoLoading(false);
  $('#videoError').classList.add('hidden');
  if (currentSecondaryTrack() && secondaryVideo.readyState >= 3) secondaryVideo.play().catch(() => {});
  updatePlayerControls();
});
video.addEventListener('waiting', () => {
  if (currentSecondaryTrack()) {
    state.player.secondaryShouldAutoplay = true;
    try { secondaryVideo.pause(); } catch { /* ignore */ }
  }
  if (state.player.stream) setVideoLoading(true, '网络缓冲中…');
});
video.addEventListener('play', () => {
  state.player.loading = false;
  state.player.secondaryShouldAutoplay = Boolean(currentSecondaryTrack());
  if (currentSecondaryTrack() && secondaryVideo.readyState >= 3) secondaryVideo.play().catch(() => {});
  setVideoLoading(false);
  updatePlayerControls();
});
video.addEventListener('pause', () => {
  state.player.secondaryShouldAutoplay = false;
  try { secondaryVideo.pause(); } catch { /* ignore */ }
  updatePlayerControls();
  savePlayerProgress(true);
});
video.addEventListener('timeupdate', () => {
  updateVideoTimeUI();
  syncSecondaryDrift();
  savePlayerProgress(false);
});
video.addEventListener('progress', updateVideoTimeUI);
video.addEventListener('ended', handleVideoEnded);
video.addEventListener('error', handleVideoError);
video.addEventListener('volumechange', () => {
  if (volumeInput) volumeInput.value = String(video.muted ? 0 : video.volume);
  localStorage.setItem('buct.player.volume', String(video.volume));
  localStorage.setItem('buct.player.muted', video.muted ? '1' : '0');
  updatePlayerControls();
});
video.addEventListener('ratechange', () => {
  const select = $('#playbackRateSelect');
  if (select) select.value = String(video.playbackRate);
  secondaryVideo.playbackRate = Number(video.playbackRate) || 1;
  updatePlayerControls();
});

secondaryVideo.addEventListener('loadedmetadata', handleSecondaryLoadedMetadata);
secondaryVideo.addEventListener('canplay', () => {
  if (state.player.secondaryShouldAutoplay && currentSecondaryTrack()) secondaryVideo.play().catch(() => {});
});
secondaryVideo.addEventListener('timeupdate', handleSecondaryTimeUpdate);
secondaryVideo.addEventListener('error', handleSecondaryError);
secondaryVideo.addEventListener('ratechange', () => {
  if (Math.abs(secondaryVideo.playbackRate - video.playbackRate) > 0.001) secondaryVideo.playbackRate = video.playbackRate;
});

$('#playPauseBtn').addEventListener('click', togglePlayback);
$('#videoCenterPlay').addEventListener('click', togglePlayback);
video.addEventListener('click', togglePlayback);
video.addEventListener('dblclick', toggleFullscreen);
secondaryVideo.addEventListener('dblclick', toggleFullscreen);
$('#skipBackBtn').addEventListener('click', () => seekToOverall(playerOverallPosition() - 10, !video.paused));
$('#skipForwardBtn').addEventListener('click', () => seekToOverall(playerOverallPosition() + 10, !video.paused));
$('#seekInput').addEventListener('input', (event) => {
  const total = playerTotalDuration();
  const ratio = Math.max(0, Math.min(1, Number(event.target.value) / 1000));
  const played = $('#seekPlayed');
  if (played) played.style.width = `${ratio * 100}%`;
  const label = $('#timeLabel');
  if (label) label.textContent = `${humanDuration(ratio * total)} / ${humanDuration(total)}`;
});
$('#seekInput').addEventListener('change', (event) => {
  const total = playerTotalDuration();
  const ratio = Math.max(0, Math.min(1, Number(event.target.value) / 1000));
  seekToOverall(ratio * total, !video.paused);
});
$('#muteBtn').addEventListener('click', () => { video.muted = !video.muted; });
volumeInput.addEventListener('input', (event) => {
  video.volume = Math.max(0, Math.min(1, Number(event.target.value)));
  if (video.volume > 0) video.muted = false;
});
$('#playbackRateSelect').addEventListener('change', (event) => {
  video.playbackRate = Number(event.target.value) || 1;
  savePlayerProgress(true);
});
$('#pipBtn').addEventListener('click', async () => {
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await video.requestPictureInPicture();
  } catch {
    showToast('当前环境不支持画中画。', 'info');
  }
});
async function toggleFullscreen() {
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await $('#videoShell').requestFullscreen();
  } catch {
    showToast('当前环境无法进入全屏。', 'info');
  }
}

function updateFullscreenControl() {
  const active = document.fullscreenElement === $('#videoShell');
  const button = $('#fullscreenBtn');
  button.innerHTML = active ? ICONS.exitFullscreen : ICONS.fullscreen;
  button.title = active ? '退出全屏' : '全屏';
  button.setAttribute('aria-label', button.title);
  button.setAttribute('aria-pressed', String(active));
  $('#videoShell').classList.toggle('is-fullscreen', active);
  renderTrackControls();
}

$('#fullscreenBtn').addEventListener('click', toggleFullscreen);
document.addEventListener('fullscreenchange', updateFullscreenControl);
$('#singleViewBtn').addEventListener('click', () => setPlayerViewMode('single'));
$('#focusViewBtn').addEventListener('click', () => setPlayerViewMode('focus'));
$('#compareViewBtn').addEventListener('click', () => setPlayerViewMode('compare'));
$('#swapTracksBtn').addEventListener('click', swapPlayerTracks);
$('#trackSwitch').addEventListener('click', (event) => {
  const button = event.target.closest('[data-track-id]');
  if (button) selectPrimaryTrack(button.dataset.trackId);
});
$('#prevMediaBtn').addEventListener('click', () => playAdjacentMedia(-1));
$('#nextMediaBtn').addEventListener('click', () => playAdjacentMedia(1));
$('#videoRetryBtn').addEventListener('click', retryPlayerVideo);
$('#theaterBackBtn').addEventListener('click', showPlayerLibrary);
$('#theaterFavBtn').addEventListener('click', () => {
  const item = state.player.item || currentMediaItem(state.player.activeId);
  if (item) toggleFavorite(item.course || item);
});
$('#playerCacheRow').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-player-action]');
  if (!button) return;
  if (button.dataset.playerAction === 'remove-cache') {
    const media = currentMediaItem(state.player.activeId);
    const taskId = media?.cacheTaskId || state.player.cacheTaskId;
    if (!taskId) return;
    try {
      if (!media?.local) {
        pauseVideoForNavigation();
        state.player.viewMode = 'single';
        stopSecondaryVideo();
        video.removeAttribute('src');
        video.load();
      }
      await api.removeCache(taskId);
      showToast('已移除播放缓存，本地下载文件不受影响', 'info');
      if (!media?.local) {
        state.player.showLibrary = true;
        renderPlayerPage();
      }
      await loadMedia({ silent: true });
    } catch (error) {
      showToast(cleanError(error), 'error');
    }
    return;
  }
  if (button.dataset.playerAction !== 'cache') return;
  const item = state.player.item || currentMediaItem(state.player.activeId);
  if (!item) return;
  const course = item.course || {
    NewID: item.newId,
    Title: item.title,
    Teachers: item.teacher,
    CourseName: item.courseName,
    StartTime: item.startTime,
    Duration: item.duration,
    Cover: item.cover,
  };
  try {
    const result = await api.enqueueCache(course, state.player.primaryTrackId === 'VGA' ? 'VGA' : 'auto');
    state.player.cacheTaskId = result.id;
    showToast('已加入播放缓存队列', 'success');
    scheduleMediaReload();
    renderTheaterMeta();
    renderSummary();
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
});
$('#playerResumeInfo').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-player-action="restart"]');
  if (!button) return;
  const newId = state.player.activeId;
  const item = state.player.item || currentMediaItem(newId);
  if (!newId) return;
  try {
    if (item) { item.position = 0; item.completed = false; }
    await api.updatePlayback({ newId, position: 0, duration: playerTotalDuration(), playbackRate: video.playbackRate || 1, completed: false });
    renderTheaterMeta();
    await seekToOverall(0, true);
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
});
$('#playlistItems').addEventListener('click', (event) => {
  const button = event.target.closest('[data-action="playlist-play"]');
  if (!button) return;
  const target = state.player.playlist.find((item) => String(item.newId) === String(button.dataset.id));
  if (target?.online) playProgressive(target.course || findCourse(target.newId), state.player.primaryTrackId);
  else playMedia(button.dataset.id);
});
$('#theaterTags').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-action="remove-tag"]');
  if (!button) return;
  const newId = state.player.activeId;
  try {
    const result = await api.removeTag(newId, button.dataset.tag);
    state.media.tags[newId] = result.tags;
    state.media.allTags = result.allTags || [];
    state.media.items.forEach((item) => { if (String(item.newId) === String(newId)) item.tags = result.tags; });
    if (state.player.item) state.player.item.tags = result.tags;
    renderTheaterMeta();
    if (state.aggregation.loaded) refreshAggregationData();
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
});
async function addPlayerTag(tag) {
  const value = String(tag || '').trim();
  const newId = state.player.activeId;
  if (!value || !newId) return false;
  try {
    const result = await api.addTag(newId, value);
    state.media.tags[newId] = result.tags;
    state.media.allTags = result.allTags || [];
    state.media.items.forEach((item) => { if (String(item.newId) === String(newId)) item.tags = result.tags; });
    if (state.player.item) state.player.item.tags = result.tags;
    renderTheaterMeta();
    if (state.aggregation.loaded) refreshAggregationData();
    showToast('标签已添加', 'success');
    return true;
  } catch (error) {
    showToast(cleanError(error), 'error');
    return false;
  }
}

$('#addTagForm').addEventListener('submit', async (event) => {
  event.preventDefault();
  const input = $('#addTagInput');
  if (await addPlayerTag(input.value)) input.value = '';
});
$('#playerTagsMenu').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-tag-suggestion]');
  if (button) await addPlayerTag(button.dataset.tagSuggestion);
});
document.addEventListener('click', (event) => {
  if (!event.target.closest('#playerTagsMenu')) $('#playerTagsMenu')?.removeAttribute('open');
});
$('#generateSummaryBtn').addEventListener('click', () => {
  startSummaryGeneration(Boolean(state.player.summary?.result));
});
$('#summaryStatus').addEventListener('click', async (event) => {
  const button = event.target.closest('[data-player-action="cancel-summary"]');
  if (!button || !state.player.activeId) return;
  try {
    await api.cancelSummary(state.player.activeId);
  } catch (error) {
    showToast(cleanError(error), 'error');
  }
});
$('#summaryResult').addEventListener('click', (event) => {
  const button = event.target.closest('[data-player-action="seek"]');
  if (!button) return;
  seekToOverall(Number(button.dataset.seconds) || 0, true);
});

$('#studyTabs').addEventListener('click', (event) => {
  const button = event.target.closest('[data-study-tab]');
  if (button) setStudyTab(button.dataset.studyTab);
});
$('#abLoopBtn').addEventListener('click', toggleAbLoop);
$('#shortcutHelpBtn').addEventListener('click', () => {
  $('#shortcutBackdrop').classList.remove('hidden');
  $('#shortcutBackdrop').setAttribute('aria-hidden', 'false');
});
function closeShortcutHelp() {
  $('#shortcutBackdrop').classList.add('hidden');
  $('#shortcutBackdrop').setAttribute('aria-hidden', 'true');
}
$('#shortcutCloseBtn').addEventListener('click', closeShortcutHelp);
$('#shortcutBackdrop').addEventListener('click', (event) => { if (event.target === $('#shortcutBackdrop')) closeShortcutHelp(); });
$('#seekWrap').addEventListener('mousemove', handleSeekPreview);
$('#seekWrap').addEventListener('mouseleave', hideSeekPreview);
$('#chapterMarkers').addEventListener('click', (event) => {
  const button = event.target.closest('[data-chapter-seek]');
  if (button) seekToOverall(Number(button.dataset.chapterSeek) || 0, true);
});
$('#transcriptSearch').addEventListener('input', (event) => {
  state.player.transcriptQuery = event.target.value || '';
  lastTranscriptActive = null;
  renderTranscript();
});
$('#transcriptFollow').addEventListener('change', (event) => { state.player.transcriptFollow = event.target.checked; });
$('#transcriptList').addEventListener('click', (event) => {
  const button = event.target.closest('[data-transcript-seek]');
  if (button) seekToOverall(Number(button.dataset.transcriptSeek) || 0, true);
});
$$('[data-export]').forEach((button) => button.addEventListener('click', () => exportStudy(button.dataset.export)));
$('#selfTestList').addEventListener('click', (event) => {
  const toggle = event.target.closest('[data-question-toggle]');
  if (toggle) {
    const answer = $(`#selfTestAnswer${toggle.dataset.questionToggle}`);
    answer?.classList.toggle('hidden');
    toggle.textContent = answer?.classList.contains('hidden') ? '查看答案' : '收起答案';
    return;
  }
  const review = event.target.closest('[data-review-index]');
  if (review) {
    setReviewStatus(Number(review.dataset.reviewIndex), review.dataset.reviewStatus);
    return;
  }
  const evidence = event.target.closest('[data-question-evidence]');
  if (evidence) openEvidenceById(evidence.dataset.questionEvidence);
});
$('#reviewCard').addEventListener('click', (event) => {
  const evidence = event.target.closest('[data-question-evidence]');
  if (evidence && !event.target.closest('#selfTestList')) openEvidenceById(evidence.dataset.questionEvidence);
});
$('#askCourseBtn').addEventListener('click', askCourseQuestion);
$('#courseQuestion').addEventListener('keydown', (event) => {
  if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
    event.preventDefault();
    askCourseQuestion();
  }
});

$$('.nav-item').forEach((button) => button.addEventListener('click', () => switchPage(button.dataset.nav)));

$('#refreshBtn').addEventListener('click', async () => {
  if (state.page === 'downloads') {
    try {
      state.tasks = await api.listDownloads();
      renderDownloads();
      showToast('下载列表已刷新', 'info');
    } catch (error) {
      showToast(cleanError(error), 'error');
    }
  } else if (state.page === 'aggregation') {
    await loadAggregation(true);
    showToast('课程聚合已刷新', 'success');
  } else if (state.page === 'player') {
    await loadMedia();
    if (state.user) await loadCourses();
    if (state.player.showLibrary) renderPlayerLibrary();
    else renderTheaterMeta();
    showToast('课程与媒体库已刷新', 'info');
  } else if (state.user) {
    await loadCourses();
    showToast('课程列表已刷新', 'success');
  }
});

$('#openFolderBtn').addEventListener('click', openDownloadDir);
$('#changeDirBtn').addEventListener('click', chooseDownloadDir);
$('#importBtn').addEventListener('click', importSessionFromCli);
$('#loginImportBtn').addEventListener('click', importSessionFromCli);
$('#loginRefreshBtn').addEventListener('click', startLoginFlow);
$('#loginOfflinePlayerBtn').addEventListener('click', () => {
  state.page = 'player';
  state.player.showLibrary = true;
  enterApp();
});
$('#webvpnBtn').addEventListener('click', () => openWebVpnModal());
$('#loginWebVpnBtn').addEventListener('click', () => openWebVpnModal({ afterAuth: 'login' }));
$('#webvpnBackdrop').addEventListener('click', (event) => {
  if (event.target === $('#webvpnBackdrop')) closeWebVpnModal();
});
$('#webvpnModalBody').addEventListener('click', (event) => {
  const tab = event.target.closest('[data-vpn-tab]');
  if (tab) {
    if (state.webvpnModal.busy) return;
    state.webvpnModal.tab = tab.dataset.vpnTab;
    state.webvpnModal.error = '';
    renderWebVpnModal();
    return;
  }
  const button = event.target.closest('[data-vpn-action]');
  if (!button) return;
  const action = button.dataset.vpnAction;
  if (action === 'close') closeWebVpnModal();
  else if (action === 'status') refreshWebVpnStatus();
  else if (action === 'show-form') {
    state.webvpnModal.showForm = true;
    state.webvpnModal.error = '';
    state.webvpnModal.tab = 'login';
    renderWebVpnModal();
  } else if (action === 'cancel-form') {
    state.webvpnModal.showForm = false;
    state.webvpnModal.error = '';
    renderWebVpnModal();
  } else if (action === 'logout') handleWebVpnLogout();
  else if (action === 'resend-sms') handleWebVpnResendSms();
  else if (action === 'restart-login') handleWebVpnRestartLogin();
});
$('#webvpnModalBody').addEventListener('change', (event) => {
  if (event.target && event.target.id === 'vpnEnableToggle') handleWebVpnToggle(event.target.checked);
});
$('#webvpnModalBody').addEventListener('submit', (event) => {
  const form = event.target.closest('form[data-vpn-form]');
  if (!form) return;
  event.preventDefault();
  if (state.webvpnModal.busy) return;
  const data = new FormData(form);
  const kind = form.dataset.vpnForm;
  if (kind === 'login') handleWebVpnPasswordLogin(String(data.get('username') || ''), String(data.get('password') || ''));
  else if (kind === 'sms') handleWebVpnSmsSubmit(String(data.get('code') || ''));
  else if (kind === 'cookie') handleWebVpnImport(String(data.get('cookieText') || ''));
});
$('#loginBackBtn').addEventListener('click', () => {
  state.login.token += 1;
  state.login.reason = '';
  enterApp();
});
$('#accountAction').addEventListener('click', () => {
  if (state.user) showLogin('切换到其他账号：扫码并确认后，新会话会替换当前登录状态。');
  else startLoginFlow();
});

setInterval(updateLoginCountdown, 250);

window.smartclass.onDownloadsUpdate(handleDownloadsUpdate);
window.smartclass.onCacheUpdate((tasks) => {
  state.media.cacheTasks = Array.isArray(tasks) ? tasks : [];
  if (state.page === 'player' && !state.player.showLibrary) renderTheaterMeta();
  scheduleMediaReload();
});
window.smartclass.onMediaUpdate(() => {
  if (state.media.loaded) scheduleMediaReload();
});
window.smartclass.onSummaryUpdate(handleSummaryUpdate);
window.smartclass.onSenseVoiceModelUpdate((status) => renderSenseVoiceModelStatus({ ...status, engine: 'sensevoice' }));
window.smartclass.onTinyAsrModelUpdate((status) => renderSenseVoiceModelStatus({ ...status, engine: 'tinyasr' }));
window.smartclass.onSessionValidated((payload) => {
  if (payload.user) {
    const recovering = !state.user;
    state.user = payload.user;
    updateAccount();
    if (recovering && state.bootstrapped && !$('#loginView').classList.contains('hidden')) {
      state.login.token += 1;
      enterApp();
    }
    return;
  }
  if (payload.expired) {
    state.user = null;
    updateAccount();
    if (state.bootstrapped) handleAuthExpired('登录状态已失效，请重新扫码。');
    else state.pendingSessionExpired = true;
  }
});
window.smartclass.onRuntimeCapabilities((capabilities) => {
  state.ffmpegAvailable = Boolean(capabilities.ffmpegAvailable);
  if (capabilities.ffmpegAvailable === false && !state.runtimeWarningShown) {
    state.runtimeWarningShown = true;
    showToast('内置 FFmpeg/FFprobe 不可用：多段合并、截图与时长校验将不可用。', 'error');
  }
});
window.smartclass.onRouteChanged((payload) => {
  if (payload.route) state.settings.webvpnEnabled = payload.route === 'webvpn';
  if (payload.webVpn) {
    state.webvpn = { ...state.webvpn, ...payload.webVpn };
  }
  updateWebVpnTrigger();
  if (payload.message) showToast(payload.message, 'info');
});
window.smartclass.onAuthRequired((message) => {
  if (state.user) handleAuthExpired('登录状态已失效，请重新扫码后在下载管理中点击“继续”。');
  else showToast(message || '请重新登录后继续下载。', 'warn');
});
window.smartclass.onWebVpnRequired((message) => {
  openWebVpnModal({
    afterAuth: 'downloads',
    error: message || '下载任务需要重新认证 WebVPN；认证完成后会自动继续失败的任务。',
    check: false,
  });
});

(async function boot() {
  try {
    const info = await api.bootstrap();
    state.user = info.user || null;
    if (state.pendingSessionExpired) state.user = null;
    state.favorites = Array.isArray(info.favorites) ? info.favorites : [];
    state.courses = Array.isArray(info.courses) ? info.courses : [];
    state.coursesLoaded = state.courses.length > 0;
    state.tasks = Array.isArray(info.downloads) ? info.downloads : [];
    state.settings = {
      downloadDir: '',
      progressivePlayback: false,
      autoplayNext: true,
      mediaCacheDir: '',
      ...(info.settings || {}),
    };
    state.ffmpegAvailable = info.ffmpegAvailable !== false;
    $('#appVersion').textContent = `v${info.version}`;
    if (info.secureStorageAvailable === false) {
      showToast('系统安全存储不可用：登录和 WebVPN 凭据将不会被保存。', 'error');
    }
    if (info.ffmpegAvailable === false) {
      state.runtimeWarningShown = true;
      showToast('内置 FFmpeg/FFprobe 不可用：多段合并与时长校验不可用。', 'error');
    }
    state.webvpn = {
      ...state.webvpn,
      enabled: Boolean(state.settings.webvpnEnabled),
      ...(info.webvpn || {}),
    };
    if (info.webvpn && info.webvpn.enabled !== undefined) state.settings.webvpnEnabled = Boolean(info.webvpn.enabled);
    updateAccount();
    updateBadges();
    updateDownloadDirLabels();
    updateWebVpnTrigger();
    if (state.user) {
      // Local library content can load while the first page is already usable.
      state.bootstrapped = true;
      enterApp();
      loadMedia({ silent: true }).catch(() => {});
      if (state.coursesLoaded) loadCourses().catch(() => {});
    } else {
      await loadMedia({ silent: true });
      state.bootstrapped = true;
      showLogin(info.startupError || '');
    }
    if (state.webvpn.hasTicket) refreshWebVpnStatus();
  } catch (error) {
    state.bootstrapped = true;
    showLogin('无法读取本地状态，请重新扫码登录。');
    showToast(cleanError(error), 'error');
  }
})();

const switchCourseLibraryBtn = document.getElementById('switchCourseLibraryBtn');
if (switchCourseLibraryBtn && api?.switchUi) {
  switchCourseLibraryBtn.addEventListener('click', () => {
    api.switchUi('course-library').catch((error) => showToast(cleanError(error), 'error'));
  });
}
