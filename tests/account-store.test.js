'use strict';

const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { AccountStore } = require('../src/services/account-store');
const { ConfigStore } = require('../src/services/config-store');
const { GrowthTracker } = require('../src/services/growth-tracker');

function fixture(t) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'kurisute-accounts-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

test('legacy partition survives switching, profile settings and growth records are separate', t => {
  const root = fixture(t);
  const accounts = new AccountStore(root);
  assert.equal(accounts.partition(), 'persist:game');
  assert.equal(accounts.profileDir(), root);
  new ConfigStore(root).update({ auto: { repeat: { maxWins: 37 } } });
  fs.writeFileSync(path.join(root, 'growth-stats.json'), '[{"battles":1}]');
  accounts.create('Secondary');
  const next = new AccountStore(root);
  assert.notEqual(next.partition(), 'persist:game');
  assert.equal(next.partition(), accounts.partition());
  const profileDir = next.profileDir();
  const cfg = new ConfigStore(profileDir);
  assert.notEqual(cfg.get().auto.repeat.maxWins, 37);
  cfg.update({ auto: { repeat: { maxWins: 3 } } });
  const second = new GrowthTracker({ dataDir: root, profileDir });
  assert.equal(second.records.length, 0);
  next.rename(next.data.activeId, 'Small');
  assert.equal(next.partition(), accounts.partition());
  next.activate('game');
  assert.equal(new ConfigStore(next.profileDir()).get().auto.repeat.maxWins, 37);
  assert.equal(new GrowthTracker({ dataDir: root }).records.length, 1);
});

test('invalid account actions and failed cleanup never drop the active profile', async t => {
  const root = fixture(t);
  const store = new AccountStore(root);
  store.create('A');
  const id = store.data.activeId;
  assert.throws(() => store.create(' A '));
  assert.throws(() => store.rename(id, ' '));
  assert.throws(() => store.activate('../invalid'));
  await assert.rejects(store.remove(id, assert.fail));
  store.activate('game');
  await assert.rejects(store.remove(id, async () => { throw new Error('busy'); }));
  assert.equal(new AccountStore(root).data.accounts.length, 2);
  await store.remove(id, async partition => assert.equal(partition, 'persist:' + id));
  assert.equal(new AccountStore(root).data.accounts.length, 1);
  assert.equal(store.partition(), 'persist:game');
});
