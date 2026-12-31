'use strict';

const fs = require('node:fs');
const path = require('node:path');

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

class SecureJsonStore {
  constructor(filePath, safeStorage) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  save(data) {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(safeStorageUnavailableMessage());
    }
    const payload = JSON.stringify(data);
    const filePayload = `enc:${this.safeStorage.encryptString(payload).toString('base64')}`;
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, filePayload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  load() {
    if (!fs.existsSync(this.filePath)) return null;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.startsWith('enc:') || !this.safeStorage.isEncryptionAvailable()) return null;
      let json;
      try {
        json = this.safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
      } catch {
        console.warn(`[BUCT] 无法解密安全存储文件 ${path.basename(this.filePath)}（钥匙串可能未解锁或授权已变更）`);
        return null;
      }
      const parsed = JSON.parse(json);
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }

  clear() {
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // 忽略清理失败
    }
  }
}

class CredentialStore {
  constructor(directory, safeStorage) {
    this.filePath = path.join(directory, 'session.bin');
    this.safeStorage = safeStorage;
    fs.mkdirSync(directory, { recursive: true });
  }

  save(cookieHeader, user) {
    if (!this.safeStorage.isEncryptionAvailable()) {
      throw new Error(safeStorageUnavailableMessage());
    }
    const payload = JSON.stringify({ cookieHeader, user, savedAt: new Date().toISOString() });
    const encrypted = this.safeStorage.encryptString(payload);
    const filePayload = `enc:${encrypted.toString('base64')}`;
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, filePayload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  load() {
    if (!fs.existsSync(this.filePath)) return null;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      if (!raw.startsWith('enc:') || !this.safeStorage.isEncryptionAvailable()) return null;
      let json;
      try {
        json = this.safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
      } catch {
        console.warn(`[BUCT] 无法解密安全存储文件 ${path.basename(this.filePath)}（钥匙串可能未解锁或授权已变更）`);
        return null;
      }
      const parsed = JSON.parse(json);
      if (!parsed || typeof parsed.cookieHeader !== 'string') return null;
      return parsed;
    } catch {
      return null;
    }
  }

  clear() {
    try {
      fs.rmSync(this.filePath, { force: true });
    } catch {
      // 忽略清理失败
    }
  }
}

module.exports = { JsonStore, SecureJsonStore, CredentialStore };
