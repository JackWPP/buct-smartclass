'use strict';

const { createHmac, randomBytes } = require('node:crypto');
const {
  DEFAULT_BASE_URL, SessionExpired, NetworkError, SmartClassClient, inspectVideo, publicInfo, rawRequest,
} = require('./core');
const { MEDIA_ORIGIN, validateTarget, openCampusOrigin } = require('./campus-relay');

const SCAN_TTL = 90;
const MEDIA_TTL = 60 * 60 * 1000;
const IDLE_INTERVAL = 15 * 60 * 1000;

function identity(user) {
  const id = user?.UserID ?? user?.ID ?? user?.id ?? user?.UserName;
  return id != null && String(id).trim() ? String(id) : '';
}

function displayUser(user) {
  return user ? { Name: user.Name || user.RealName || user.name || '智慧课堂用户' } : null;
}

function readOnlyInfo(info) {
  return { ...publicInfo(info), Title: String(info.Title || ''), Duration: Number(info.Duration) || 0 };
}

class CampusSession {
  constructor({ credentials, getBindingKey, onChange = () => {}, createDirectClient = cookieHeader => new SmartClassClient({ cookieHeader }) }) {
    this.credentials = credentials;
    this.getBindingKey = getBindingKey;
    this.onChange = onChange;
    this.createDirectClient = createDirectClient;
    this.challenge = null;
    this.pendingAccount = null;
    this.mediaRefs = new Map();
    this.lastActivity = 0;
    this.checking = null;
    this.lastExpiredEpoch = null;
    this.lastExpiredIdentity = '';
  }

  state() {
    const stored = this.credentials.load();
    const key = this.getBindingKey();
    const owner = stored && (identity(stored.user) || stored.accountEpoch);
    return {
      version: 2,
      user: displayUser(stored?.user),
      scope: key && owner ? createHmac('sha256', key).update(String(owner)).digest('hex').slice(0, 32) : null,
      pendingAccount: Boolean(this.pendingAccount),
    };
  }

  async prepare() {
    const stored = this.credentials.load();
    if (stored && !identity(stored.user) && !stored.accountEpoch) {
      await this.credentials.saveAsync(stored.cookieHeader, stored.user, randomBytes(16).toString('hex'));
    }
  }

  startQr() {
    const active = this.challenge;
    if (active?.done && active.doneUntil > Date.now()) this.challenge = null;
    if (this.challenge && this.challenge.expiresAt > Date.now()) return this.challenge.value;
    const client = this.createDirectClient('');
    const challenge = { client, expiresAt: Date.now() + SCAN_TTL * 1000 };
    this.challenge = challenge;
    challenge.value = client.createGuid().then(value => {
      const ttl = Number(value.ttlSeconds) || SCAN_TTL;
      challenge.expiresAt = Date.now() + ttl * 1000;
      return { guid: value.guid, expiresAt: challenge.expiresAt };
    }).catch(error => {
      if (this.challenge === challenge) this.challenge = null;
      throw error;
    });
    return challenge.value;
  }

  async pollQr(guid) {
    const current = this.challenge;
    if (!current || current.expiresAt <= Date.now() || (await current.value).guid !== guid) return { status: 'Expired' };
    if (current.done) return current.done;
    if (!current.polling) {
      current.polling = this.finishScan(current, guid).finally(() => { current.polling = null; });
    }
    return current.polling;
  }

  async finishScan(current, guid) {
    const result = await current.client.pollLogin(guid);
    if (this.challenge !== current) return { status: 'Expired' };
    if (result.status !== 'Success') return { status: result.status };
    const user = await current.client.whoami();
    if (!user || !current.client.hasAuthCookie()) throw new SessionExpired('二维码确认后未取得有效会话。');
    if (this.challenge !== current) return { status: 'Expired' };
    const previous = this.credentials.load();
    const candidate = { user, cookie: current.client.getCookieHeader(), challenge: current };
    if (previous && (!identity(user) || identity(user) !== identity(previous.user))) {
      this.pendingAccount = candidate;
      current.done = { status: 'WaitingHostApproval' };
      this.onChange();
      return current.done;
    }
    return this.accept(candidate);
  }

  async accept(candidate, options = {}) {
    await this.save(candidate.cookie, candidate.user, options);
    this.pendingAccount = null;
    candidate.challenge.done = { status: 'Success', user: displayUser(candidate.user) };
    candidate.challenge.doneUntil = Date.now() + 8000;
    this.onChange();
    return candidate.challenge.done;
  }

  async decideAccount(allow) {
    const candidate = this.pendingAccount;
    if (!candidate) return this.state();
    if (allow) {
      candidate.saving ||= this.accept(candidate, { forceRotateEpoch: true }).finally(() => { candidate.saving = null; });
      await candidate.saving;
    }
    else {
      if (candidate.saving) return this.state();
      this.pendingAccount = null;
      candidate.challenge.done = { status: 'Expired' };
      this.onChange();
    }
    return this.state();
  }

  async save(cookie, user, { forceRotateEpoch = false } = {}) {
    const previous = this.credentials.load();
    const previousId = identity(previous?.user);
    const nextId = identity(user);
    const sameActiveAccount = Boolean(!forceRotateEpoch && previous && previousId && previousId === nextId);
    const sameExpiredAnonymous = Boolean(
      !forceRotateEpoch && !previous && !nextId && this.lastExpiredEpoch && !this.lastExpiredIdentity,
    );
    const preserveScope = sameActiveAccount || sameExpiredAnonymous;
    const epoch = sameActiveAccount
      ? previous.accountEpoch
      : sameExpiredAnonymous
        ? this.lastExpiredEpoch
        : randomBytes(16).toString('hex');
    await this.credentials.saveAsync(cookie, user, epoch);
    this.lastExpiredEpoch = null;
    this.lastExpiredIdentity = '';
    if (!preserveScope) this.mediaRefs.clear();
    this.lastActivity = Date.now();
  }

  invalidate(stored) {
    if (this.credentials.load()?.cookieHeader !== stored.cookieHeader) return;
    this.lastExpiredEpoch = stored.accountEpoch || null;
    this.lastExpiredIdentity = identity(stored.user);
    this.credentials.clear();
    this.mediaRefs.clear();
    this.onChange();
  }

  async withSession(operation) {
    const stored = this.credentials.load();
    if (!stored?.cookieHeader) throw new SessionExpired();
    const client = this.createDirectClient(stored.cookieHeader);
    try {
      const value = await operation(client);
      const next = this.credentials.load();
      const subject = identity(stored.user) || stored.accountEpoch;
      if (!next || (subject && subject !== (identity(next.user) || next.accountEpoch))) {
        throw new SessionExpired('校园端会话已切换。');
      }
      const updated = client.getCookieHeader();
      if (updated !== stored.cookieHeader && next.cookieHeader === stored.cookieHeader) {
        await this.credentials.saveAsync(updated, stored.user, stored.accountEpoch);
      }
      this.lastActivity = Date.now();
      return value;
    } catch (error) {
      if (error instanceof SessionExpired) this.invalidate(stored);
      throw error;
    }
  }

  async keepAlive(force = false) {
    if (this.checking) return this.checking;
    if (!this.credentials.load()?.cookieHeader || (!force && Date.now() - this.lastActivity < IDLE_INTERVAL)) return;
    this.lastActivity = Date.now();
    this.checking = this.withSession(async client => {
      const user = await client.whoami();
      if (!user) throw new SessionExpired();
      return user;
    }).finally(() => { this.checking = null; });
    return this.checking;
  }

  async video(id) {
    if (typeof id !== 'string' || !/^[\da-f-]{32,36}$/i.test(id)) throw new NetworkError('课程录播编号无效。');
    const key = this.getBindingKey();
    const { info, segments } = await this.withSession(client => inspectVideo(client, id));
    const scope = this.state().scope;
    if (!scope || !key || key !== this.getBindingKey()) throw new SessionExpired();
    const expiry = Date.now() + MEDIA_TTL;
    for (const [token, value] of this.mediaRefs) {
      if (value.expiry <= Date.now() || this.mediaRefs.size > 4096) this.mediaRefs.delete(token);
    }
    const tracksFor = segment => segment.tracks.map(({ url, ...track }) => {
      const target = validateTarget(url);
      const token = createHmac('sha256', key)
        .update(JSON.stringify(['media', scope, id, segment.index, track.name, target.origin, target.pathname]))
        .digest('hex').slice(0, 32);
      this.mediaRefs.delete(token);
      this.mediaRefs.set(token, { url, expiry, scope });
      return { ...track, url: `${MEDIA_ORIGIN}/${token}` };
    });
    return {
      ...readOnlyInfo(info),
      segments: segments.map(({ indexUrl, ...segment }) => ({ ...segment, tracks: tracksFor(segment) })),
    };
  }

  async media(token, options) {
    const entry = this.mediaRefs.get(token);
    if (!entry || entry.expiry <= Date.now()) throw new NetworkError('录播引用已过期。', 'MEDIA_SIGNED_URL_EXPIRED');
    if (this.state().scope !== entry.scope) throw new SessionExpired();
    let target = validateTarget(entry.url);
    for (let i = 0; i <= 4; i += 1) {
      const opened = await openCampusOrigin(target, {
        ...options, headers: { Referer: DEFAULT_BASE_URL + '/', ...options.headers, 'Accept-Encoding': 'identity' },
      });
      const next = opened.response.headers.location;
      if (!next || ![301, 302, 303, 307, 308].includes(opened.response.statusCode)) return opened;
      opened.response.resume();
      target = validateTarget(new URL(next, target));
    }
    throw new NetworkError('录播重定向次数过多。');
  }

  reset() {
    this.challenge = null;
    this.pendingAccount = null;
    this.mediaRefs.clear();
    this.lastExpiredEpoch = null;
    this.lastExpiredIdentity = '';
  }
}

class SharedCampusClient {
  constructor(relay) {
    this.relay = relay;
    this.baseUrl = DEFAULT_BASE_URL;
    this.timeout = 30000;
    this.getRoute = () => ({ relay, webvpn: null });
  }

  async syncClock() {}

  getMyVideos({ sort = 'StartTime' } = {}) {
    return this.relay.call('courses', { sort });
  }

  getSchoolYears() { return this.relay.call('semesters'); }

  async whoami() { return (await this.relay.call('state')).user; }

  getVideoInfo(id) { return this.relay.call('video', { id }, 60000); }

  async discoverSegments(info) { return info.segments; }

  async probeTrack(track) {
    if (track.size) return track;
    try {
      const result = await rawRequest(track.url, { relay: this.relay, method: 'HEAD', maxBytes: 1024 });
      const size = Number(result.headers['content-length']);
      if (result.statusCode === 200 && Number.isFinite(size) && size > 0) track.size = size;
    } catch { /* Playback can resolve the size on demand. */ }
    return track;
  }
}

module.exports = { CampusSession, SharedCampusClient, IDLE_INTERVAL };
