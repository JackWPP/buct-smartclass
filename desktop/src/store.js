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

class SecureJsonStore {
  constructor(filePath, safeStorage) {
    this.filePath = filePath;
    this.safeStorage = safeStorage;
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
  }

  save(data) {
    const payload = JSON.stringify(data);
    let filePayload;
    if (this.safeStorage.isEncryptionAvailable()) {
      filePayload = `enc:${this.safeStorage.encryptString(payload).toString('base64')}`;
    } else {
      filePayload = `plain:${Buffer.from(payload, 'utf8').toString('base64')}`;
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, filePayload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  load() {
    if (!fs.existsSync(this.filePath)) return null;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      let json;
      if (raw.startsWith('enc:')) {
        if (!this.safeStorage.isEncryptionAvailable()) return null;
        json = this.safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
      } else if (raw.startsWith('plain:')) {
        json = Buffer.from(raw.slice(6), 'base64').toString('utf8');
      } else {
        json = raw;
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
    const payload = JSON.stringify({ cookieHeader, user, savedAt: new Date().toISOString() });
    let filePayload;
    if (this.safeStorage.isEncryptionAvailable()) {
      const encrypted = this.safeStorage.encryptString(payload);
      filePayload = `enc:${encrypted.toString('base64')}`;
    } else {
      filePayload = `plain:${Buffer.from(payload, 'utf8').toString('base64')}`;
    }
    const tmp = `${this.filePath}.tmp`;
    fs.writeFileSync(tmp, filePayload, { encoding: 'utf8', mode: 0o600 });
    fs.renameSync(tmp, this.filePath);
  }

  load() {
    if (!fs.existsSync(this.filePath)) return null;
    try {
      const raw = fs.readFileSync(this.filePath, 'utf8');
      let json;
      if (raw.startsWith('enc:')) {
        if (!this.safeStorage.isEncryptionAvailable()) return null;
        const decrypted = this.safeStorage.decryptString(Buffer.from(raw.slice(4), 'base64'));
        json = decrypted;
      } else if (raw.startsWith('plain:')) {
        json = Buffer.from(raw.slice(6), 'base64').toString('utf8');
      } else {
        json = raw;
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
