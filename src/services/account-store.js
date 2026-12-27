'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

const validId = id => typeof id === 'string' && /^(?:game|game-[a-f0-9]{32})$/.test(id);

function cleanName(name) {
  const value = typeof name === 'string' ? name.trim() : '';
  if (!value || value.length > 32 || /[\x00-\x1f\x7f]/.test(value)) throw new Error('请输入 1 至 32 个字符的账号备注');
  return value;
}

// The registry contains labels and local partition identifiers only. Chromium owns credentials.
class AccountStore {
  constructor(root) {
    this.root = root;
    this.file = path.join(root, 'accounts.json');
    this.data = { activeId: 'game', accounts: [{ id: 'game', name: '默认账号' }] };
    if (fs.existsSync(this.file)) {
      const data = JSON.parse(fs.readFileSync(this.file, 'utf8'));
      const ids = new Set();
      for (const {id, name} of data.accounts) {
        if (!validId(id) || ids.has(id) || cleanName(name) !== name) throw new Error('账号列表损坏');
        ids.add(id);
      }
      if (!ids.has(data.activeId)) throw new Error('账号列表中缺少当前账号');
      this.data = data;
    }
  }

  save(data) {
    const tmp = this.file + '.tmp-' + process.pid;
    fs.writeFileSync(tmp, JSON.stringify(data), { mode: 0o600 });
    fs.renameSync(tmp, this.file);
    this.data = data;
  }

  checkId(id) {
    if (!this.data.accounts.some(a => a.id === id)) throw new Error('未找到该账号');
  }

  profileDir(id = this.data.activeId) {
    this.checkId(id);
    return id === 'game' ? this.root : path.join(this.root, 'profiles', id);
  }

  partition(id = this.data.activeId) {
    this.checkId(id);
    return 'persist:' + id;
  }

  uniqueName(name, except) {
    const label = cleanName(name);
    if (this.data.accounts.some(a => a.id !== except && a.name === label)) throw new Error('账号备注已存在');
    return label;
  }

  create(name) {
    const account = { id: 'game-' + randomUUID().replace(/-/g, ''), name: this.uniqueName(name) };
    this.save({ activeId: account.id, accounts: [...this.data.accounts, account] });
  }

  activate(id) {
    this.checkId(id);
    this.save({ ...this.data, activeId: id });
  }

  rename(id, name) {
    this.checkId(id);
    const label = this.uniqueName(name, id);
    this.save({ ...this.data, accounts: this.data.accounts.map(a => a.id === id ? {id, name: label} : a) });
  }

  async remove(id, clearSession) {
    this.checkId(id);
    if (id === this.data.activeId) throw new Error('不能删除正在使用的账号');
    const dir = this.profileDir(id);
    await clearSession(this.partition(id));
    fs.rmSync(path.join(dir, 'growth-stats.json'), {force: true});
    if (id !== 'game') fs.rmSync(path.join(dir, 'launcher-config.json'), {force: true});
    this.save({ ...this.data, accounts: this.data.accounts.filter(a => a.id !== id) });
  }
}

module.exports = { AccountStore };
