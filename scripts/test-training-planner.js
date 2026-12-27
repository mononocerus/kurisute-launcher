'use strict';

const assert = require('node:assert/strict');
const { test } = require('node:test');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { TrainingPlanner } = require('../src/services/training-planner');

function uint(n) {
  const out = [];
  while (n >= 128) { out.push(128 | (n & 127)); n >>>= 7; }
  return Buffer.from([...out, n]);
}
function field(n, v) {
  if (typeof v === 'number') return Buffer.concat([uint(n * 8), uint(v)]);
  const body = Array.isArray(v) ? Buffer.concat(v) : Buffer.from(v);
  return Buffer.concat([uint(n * 8 + 2), uint(body.length), body]);
}
function packet(n, account, payload) {
  return Buffer.concat([field(1, n), field(7, account), field(n, payload)]);
}
function card(id, levels, settlement = false) {
  return [field(settlement ? 2 : 1, id), field(10, [field(1, 12)]), ...levels.map((level, i) =>
    field(13, [field(1, '1' + id.slice(1) + '1' + (i + 1)), field(2, level), field(3, 1)])),
  field(16, Buffer.alloc(12))];
}
function cells(...list) {
  return Buffer.concat(list.map(text => {
    const size = Buffer.alloc(2);
    size.writeUInt16BE(Buffer.byteLength(text));
    return Buffer.concat([size, Buffer.from(text)]);
  }));
}
function table(omit = false) {
  const rows = [cells('1010101', '20910001,28110001', '2,100')];
  if (!omit) rows.push(cells('1020201', '20910002,28110001', '3,50'));
  for (const [id, stars] of [['699911', '1'], ['699931', '3']]) {
    rows.push(cells('CTitleName' + id, '6999', stars));
    for (const slot of ['11', '12', '13']) {
      const skill = 'Skill_1' + id.slice(1) + slot;
      rows.push(cells(skill + '_Name', skill + '_Desc', 'icon', id, slot, 'x'.repeat(300),
        ...Array(9).fill(''), '2', '1010101,1020201'));
    }
  }
  return Buffer.concat(rows);
}
function fixture(t) {
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'training-fixture-'));
  const dir = path.join(dataDir, 'patched-bundles');
  fs.mkdirSync(dir);
  const file = path.join(dir, 'synthetic-table-sc-v1.bundle');
  t.after(() => {
    if (fs.existsSync(file)) fs.unlinkSync(file);
    fs.rmdirSync(dir);
    fs.rmdirSync(dataDir);
  });
  return { planner: new TrainingPlanner({ dataDir }), file };
}
const item = (id, n) => field(3, [field(1, id), field(2, n)]);
const data = [item('20910001', 4), item('20910002', 3), field(4, 250), field(8, 3), field(11, 40)];
const login = packet(101, [...data, field(13, 'a'.repeat(24))],
  [field(50, card('699911', [2, 2, 2])), field(50, card('699931', [1, 0, 2]))]);

test('sort by stars, include only remaining skill stages, sum shared costs and gold', t => {
  const { planner, file } = fixture(t);
  assert.equal(planner.onPacket(101, login.toString('base64')), true);
  assert.equal(planner.snapshot().tableReady, false);
  fs.writeFileSync(file, table());
  const s = planner.snapshot();
  assert.equal(s.ready && s.inventoryReady && s.tableReady, true);
  assert.equal(s.inventory['28110001'], 250);
  assert.match(s.profileKey, /^[0-9a-f]{16}$/);
  assert.equal(JSON.stringify(s).includes('a'.repeat(24)), false);
  assert.deepEqual(s.characters.map(c => c.stars), [3, 1]);
  assert.deepEqual(s.characters.map(c => c.awakened), [false, true]);
  assert.deepEqual(s.characters[0].skills.map(x => x.stages.length), [1, 2, 0]);
  assert.deepEqual(Object.fromEntries(s.characters[0].materials.map(x => [x.id, x.need])),
    { '20910001': 2, '20910002': 6, '28110001': 200 });
});

test('partial update merges; settlement replaces complete inventory; relogin clears account state', t => {
  const { planner, file } = fixture(t);
  fs.writeFileSync(file, table());
  planner.onPacket(101, login);
  assert.equal(planner.onPacket(1020, packet(1020, [item('20910002', 8)], [])), true);
  assert.equal(planner.snapshot().inventory['20910001'], 4);
  assert.equal(planner.onPacket(3035, packet(3035, [...data, field(13, 'b'.repeat(24))], [])), false);
  assert.equal(planner.snapshot().inventory['20910002'], 8);
  const battle = packet(3035, data.slice(1), [field(50, [field(5, card('699931', [2, 2, 2], true))])]);
  assert.equal(planner.onPacket(3035, battle), true);
  assert.equal(planner.onPacket(3035, battle), false);
  assert.equal(planner.snapshot().characters.every(c => c.awakened), true);
  assert.equal(planner.snapshot().inventory['20910001'], undefined);
  assert.equal(planner.onPacket(101, login.subarray(0, -2)), false);
  assert.equal(planner.snapshot().characters[0].awakened, true);
  planner.onPacket(101, packet(101, [], []));
  assert.equal(planner.snapshot().ready, false);
  assert.equal(planner.snapshot().profileKey, '');
  assert.deepEqual(planner.snapshot().inventory, {});
});

test('unrecognized costs never produce a false completion', t => {
  const { planner, file } = fixture(t);
  fs.writeFileSync(file, table(true));
  planner.onPacket(101, login);
  const c = planner.snapshot().characters[0];
  assert.equal(c.awakeningKnown, false);
  assert.equal(c.awakened, null);
  assert.deepEqual(c.materials, []);
});
