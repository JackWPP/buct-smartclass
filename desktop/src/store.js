'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

class JsonStore {
  constructor(filePath, fallbackFactory) {
    this.filePath = filePath;
    this.fallbackFactory = fallbackFactory;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    this.data = this._read();
  }

  _read() {
    try {
      if (fs.existsSync(this.filePath)) return JSON.parse(fs.readFileSync(this.filePath, 'utf8'));
    } catch {
      // 损坏的数据文件不应阻断启动；回退到空状态。
    }
    return this.fallbackFactory();
  }

  get() {
    return this.data;
  }

  set(data) {
    this.data = data;
    this.save();
  }

  save() {
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(this.data, null, 2), 'utf8');
    fs.renameSync(tmp, this.filePath);
  }
}

function safeStorageUnavailableMessage(subject = '登录凭据') {
  const guidance = process.platform === 'darwin'
    ? '请在「钥匙串访问」中解锁登录钥匙串并允许 BUCT SmartClass 访问后重试。'
    : '请解锁系统安全存储后重试。';
  return `系统安全存储不可用，无法安全保存${subject}。${guidance}`;
}

async function isSafeStorageAvailableAsync(ss) {
  if (typeof ss?.isAsyncEncryptionAvailable === 'function') {
    return Boolean(await ss.isAsyncEncryptionAvailable());
  }
  return Boolean(ss?.isEncryptionAvailable?.());
}

async function encryptStringSafeAsync(ss, text) {
  if (typeof ss?.encryptStringAsync === 'function') return await ss.encryptStringAsync(text);
  return ss.encryptString(text);
}

async function decryptStringSafeAsync(ss, buffer) {
  if (typeof ss?.decryptStringAsync === 'function') {
    const value = await ss.decryptStringAsync(buffer);
    if (typeof value === 'string') return { result: value, shouldReEncrypt: false };
    return { result: value.result, shouldReEncrypt: Boolean(value.shouldReEncrypt) };
  }
  return { result: ss.decryptString(buffer), shouldReEncrypt: false };
}

function writeEncryptedFile(filePath, encrypted) {
  const tmp = `${filePath}.${randomUUID()}.tmp`;
  fs.writeFileSync(tmp, `enc:${encrypted.toString('base64')}`, { encoding: 'utf8', mode: 0o600, flag: 'wx' });
  try {
    fs.renameSync(tmp, filePath);
  } finally {
    fs.rmSync(tmp, { force: true });
  }
}

function readEncryptedFile(filePath) {
  try {
    if (fs.existsSync(filePath)) {
      const raw = fs.readFileSync(filePath, 'utf8');
      if (raw.startsWith('enc:')) return raw;
    }
  } catch {
    // Unreadable or missing credentials are treated as absent.
  }
  return null;
}

class SecureJsonStore {
  constructor(filePath, safeStorage) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    this._cache = null;
    this._hydrated = false;
    this._saveQueue = Promise.resolve();
    this._generation = 0;
    this._revision = 0;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  _parse(json) {
    const parsed = JSON.parse(json);
    return parsed && typeof parsed === 'object' ? parsed : null;
  }

  _warnDecrypt() {
    console.warn(`[BUCT] 无法解密安全存储文件 ${path.basename(this.filePath)}（钥匙串可能未解锁或授权已变更）`);
  }

  _remember(data) {
    this._cache = data;
    this._hydrated = true;
    return data;
  }

  async isAvailable() {
    return isSafeStorageAvailableAsync(this.safeStorage);
  }

  save(data) {
    if (!this.safeStorage?.isEncryptionAvailable?.()) throw new Error(safeStorageUnavailableMessage());
    const payload = JSON.stringify(data);
    writeEncryptedFile(this.filePath, this.safeStorage.encryptString(payload));
    this._generation += 1;
    this._revision += 1;
    this._remember(this._parse(payload));
  }

  async saveAsync(data) {
    const payload = JSON.stringify(data);
    const generation = this._generation;
    const save = async () => {
      if (generation !== this._generation) throw new Error('安全存储写入已取消，请重试。');
      if (!await this.isAvailable().catch(() => false)) throw new Error(safeStorageUnavailableMessage());
      const encrypted = await encryptStringSafeAsync(this.safeStorage, payload);
      if (generation !== this._generation) throw new Error('安全存储写入已取消，请重试。');
      writeEncryptedFile(this.filePath, encrypted);
      this._revision += 1;
      this._remember(this._parse(payload));
    };
    const pending = this._saveQueue.then(save, save);
    this._saveQueue = pending;
    await pending;
  }

  load() {
    if (this._hydrated) return this._cache;
    const raw = readEncryptedFile(this.filePath);
    if (!raw) return null;
    try {
      if (!this.safeStorage?.isEncryptionAvailable?.()) return null;
      return this._parse(this.safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64')));
    } catch {
      this._warnDecrypt();
      return null;
    }
  }

  async loadAsync() {
    // During hydration, synchronous consumers can only see the in-memory value.
    this._hydrated = true;
    const raw = readEncryptedFile(this.filePath);
    if (!raw) return this._remember(null);
    const revision = this._revision;
    let data = null;
    try {
      if (await this.isAvailable()) {
        const { result, shouldReEncrypt } = await decryptStringSafeAsync(this.safeStorage, Buffer.from(raw.slice(4), 'base64'));
        data = this._parse(result);
        if (data && shouldReEncrypt && revision === this._revision) {
          try {
            const encrypted = await encryptStringSafeAsync(this.safeStorage, result);
            if (revision === this._revision && readEncryptedFile(this.filePath) === raw) {
              writeEncryptedFile(this.filePath, encrypted);
            }
          } catch {
            // The decrypted value remains usable if key rotation cannot be saved.
          }
        }
      }
    } catch {
      this._warnDecrypt();
    }
    return revision === this._revision ? this._remember(data) : this._cache;
  }

  async hydrate() {
    return this._hydrated ? this._cache : this.loadAsync();
  }

  clear() {
    this._generation += 1;
    this._revision += 1;
    this._remember(null);
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // 忽略清理失败
    }
  }
}

class CredentialStore extends SecureJsonStore {
  constructor(directory, safeStorage) {
    super(path.join(directory, 'session.bin'), safeStorage);
  }

  _parse(json) {
    const data = super._parse(json);
    return typeof data?.cookieHeader === 'string' ? data : null;
  }

  _session(cookieHeader, user, accountEpoch) {
    const epoch = accountEpoch === undefined ? this.load()?.accountEpoch : accountEpoch;
    return { cookieHeader, user, accountEpoch: epoch || randomUUID(), savedAt: new Date().toISOString() };
  }

  save(cookieHeader, user, accountEpoch) {
    super.save(this._session(cookieHeader, user, accountEpoch));
  }

  async saveAsync(cookieHeader, user, accountEpoch) {
    await super.saveAsync(this._session(cookieHeader, user, accountEpoch));
  }
}

module.exports = {
  JsonStore,
  SecureJsonStore,
  CredentialStore,
  safeStorageUnavailableMessage,
  isSafeStorageAvailableAsync,
  encryptStringSafeAsync,
  decryptStringSafeAsync,
  readEncryptedFile,
  writeEncryptedFile,
};
