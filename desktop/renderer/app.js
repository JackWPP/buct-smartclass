'use strict';

const api = window.smartclass;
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
};

const state = {
  user: null,
  favorites: [],
  tasks: [],
  settings: { downloadDir: '' },
  ffmpegAvailable: true,
  courses: [],
  coursesLoaded: false,
  coursesLoading: false,
  coursesError: null,
  sort: 'StartTime',
  page: 'courses',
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

function switchPage(page) {
  if (!['courses', 'favorites', 'downloads'].includes(page)) return;
  if (!state.user && page !== 'courses') {
    showToast('请先扫码登录后再使用该功能。', 'info');
    return;
  }
  state.page = page;
  state.visibleCount = 24;
  updateNav();
  $('#coursesView').classList.toggle('hidden', page === 'downloads');
  $('#downloadsView').classList.toggle('hidden', page !== 'downloads');
  if (page === 'downloads') {
    renderDownloads();
  } else {
    updatePageChrome();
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
  state.page = ['courses', 'favorites', 'downloads'].includes(state.page) ? state.page : 'courses';
  updateNav();
  $('#coursesView').classList.toggle('hidden', state.page === 'downloads');
  $('#downloadsView').classList.toggle('hidden', state.page !== 'downloads');
  if (state.page === 'downloads') {
    renderDownloads();
  } else {
    updatePageChrome();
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
      state.page = ['courses', 'favorites', 'downloads'].includes(state.page) ? state.page : 'courses';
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
  if (state.page === 'downloads') return;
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
  state.coursesLoading = true;
  state.coursesError = null;
  state.coursesLoaded = false;
  state.visibleCount = 24;
  if (state.page === 'courses') renderSkeleton();
  else updateBadges();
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
      <button class="primary-btn" data-action="enqueue" type="button">${ICONS.download}加入下载队列 · ${escapeHtml(MODE_META[mode].title)}</button>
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
  const button = $('[data-action="enqueue"]', $('#detailDrawer'));
  if (button) button.innerHTML = `${ICONS.download}加入下载队列 · ${MODE_META[mode].title}`;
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
    state.page = 'downloads';
    updateNav();
    $('#coursesView').classList.add('hidden');
    $('#downloadsView').classList.remove('hidden');
    $('#pageEyebrow').textContent = 'DOWNLOAD CENTER';
    $('#pageTitle').textContent = '下载管理';
    renderDownloads();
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
  if (task.state === 'downloading' || task.state === 'merging') {
    return `<button class="action-btn muted" data-action="pause" data-id="${id}" type="button">${ICONS.pause}暂停</button>`;
  }
  if (task.state === 'queued') {
    return `<button class="action-btn muted" data-action="pause" data-id="${id}" type="button">${ICONS.pause}暂停</button>`;
  }
  if (task.state === 'paused' || task.state === 'failed') {
    const auth = task.errorCode === 'AUTH_REQUIRED'
      ? `<button class="action-btn soft" data-action="login" type="button">重新登录</button>` : '';
    const vpnAuth = task.errorCode === 'WEBVPN_AUTH_REQUIRED'
      ? `<button class="action-btn soft" data-action="webvpn" type="button">重新认证 WebVPN</button>` : '';
    return `${auth}${vpnAuth}<button class="action-btn primary" data-action="resume" data-id="${id}" type="button">${ICONS.play}继续</button><button class="action-btn danger" data-action="remove" data-id="${id}" type="button" title="移除记录，文件会保留">${ICONS.trash}移除</button>`;
  }
  return `<button class="action-btn primary" data-action="openfile" data-id="${id}" type="button">${ICONS.play}播放</button>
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
  if (event.key === 'Escape' && state.webvpnModal.open) {
    closeWebVpnModal();
    return;
  }
  if (event.key === 'Escape' && state.detail.open) closeDrawer();
  if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 'f' && !$('#mainView').classList.contains('hidden')) {
    event.preventDefault();
    $('#searchInput').focus();
    $('#searchInput').select();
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
    } else if (action === 'openfile') await api.openDownloadFile(id);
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
    state.favorites = Array.isArray(info.favorites) ? info.favorites : [];
    state.tasks = Array.isArray(info.downloads) ? info.downloads : [];
    state.settings = info.settings || { downloadDir: '' };
    state.ffmpegAvailable = Boolean(info.ffmpegAvailable);
    $('#appVersion').textContent = `v${info.version}`;
    if (!info.secureStorageAvailable) {
      showToast('系统安全存储不可用：登录和 WebVPN 凭据将不会被保存。', 'error');
    }
    if (!info.ffmpegAvailable) {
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
    if (state.user) enterApp();
    else showLogin(info.startupError || '');
    if (state.webvpn.hasTicket) refreshWebVpnStatus();
  } catch (error) {
    showLogin('无法读取本地状态，请重新扫码登录。');
    showToast(cleanError(error), 'error');
  }
})();
