'use strict';

const fs = require('fs');
const path = require('path');

function newestTable(dir) {
  const root = path.join(dir, 'patched-bundles');
  if (!fs.existsSync(root)) return null;
  return fs.readdirSync(root).filter(f => /-table-(sc|tw)-.*\.bundle$/i.test(f))
    .map(f => path.join(root, f)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs)[0];
}

// Language, stage, drop and store tables use length-prefixed UTF-8 cells.
function read(buf, pos, count) {
  const cells = [];
  for (let i = 0; i < count; i++) {
    if (pos + 2 > buf.length) return [];
    const size = buf.readUInt16BE(pos);
    pos += 2;
    if (size > 2048 || pos + size > buf.length) return [];
    cells.push(buf.toString('utf8', pos, pos + size));
    pos += size;
  }
  return cells;
}

function jst(value) {
  const [y, m, d, h, min, sec] = value.split('/').map(Number);
  return Date.UTC(y, m - 1, d, h - 9, min, sec);
}

function parseSources(buf) {
  const raw = buf.toString('latin1');
  const titles = {}, events = {}, stages = {}, sources = {};
  const wanted = /^(?:208[123]000[1-9]|2091000[123]|28110001)$/;
  for (const m of raw.matchAll(/\x00.(Item_\d{8}_Name|Event_\d+_Name)\x00\x00/g)) {
    const [key, , zh, ja, en] = read(buf, m.index, 5);
    if (key === m[1] && zh) titles[key] = { zh, ja: ja || zh, en: en || ja || zh };
  }
  for (const m of raw.matchAll(/\x00\x04E\d{3}\x00\x01\d\x00.[^\x00]{1,99}\x00.Event_\d+_Name/g)) {
    const a = read(buf, m.index, 15);
    if (!a.length || !titles[a[3]]) continue;
    events[a[0]] = { title: titles[a[3]], start: jst(a[7]), end: jst(a[9]), tokens: [a[11], a[13]] };
  }
  const add = (id, row) => {
    if (wanted.test(id)) (sources[id] ||= []).push(row);
  };
  for (const m of raw.matchAll(/\x00\x07(5[123]|96|8[12378])\d{5}\x00/g)) {
    const kind = m[1];
    const event = kind[0] === '5' || kind === '96';
    const tower = kind === '88', resource = kind === '87';
    const a = read(buf, m.index, event ? 23 : tower ? 12 : resource ? 16 : 24);
    if (!a.length) continue;
    const id = a[0];
    let stage, reward;
    if (event) {
      if (!events[a[1]] || (kind === '96' ? a[6] !== id : !/^\d{7}$/.test(a[14]))) continue;
      const story = kind === '96';
      stage = { prerequisite: a[3], event: a[1], story, tier: +a[7], num: story ? Number(a[3].slice(-2)) + 1 : +a[8], cost: +a[5] };
      reward = 21;
    } else if (tower) {
      if (a[9] !== id) continue;
      stage = { tower: +a[3] };
      reward = 10;
    } else if (resource) {
      if (a[13] !== id) continue;
      stage = { resource: +a[6], num: +a[7], cost: +a[4] };
      reward = 14;
    } else {
      if (a[15] !== id || !/^\d+-\d+$/.test(a[9])) continue;
      stage = { prerequisite: a[1], main: a[9], tier: +a[6], cost: +a[3] };
      reward = 22;
    }
    if (stages[id]) continue;
    stages[id] = stage;
    const qty = a[reward + 1].split(',');
    a[reward].split(',').forEach((item, i) => {
      if (+qty[i] > 0) add(item, { type: 'first', id, stage, qty: +qty[i] });
    });
    if (stage.cost > 0) stage.dropId = event ? a[14] : id;
  }
  // Some Hard stages point to a separate 54xxxxx drop group.
  const byDrop = new Map(Object.values(stages).filter(s => s.dropId).map(s => [s.dropId, s]));
  for (const m of raw.matchAll(/\x00\x07\d{7}\x00.\d{8}(?:,\d{8})*\x00/g)) {
    const [id, items, amounts, rates] = read(buf, m.index, 4);
    const stage = byDrop.get(id);
    if (!stage || !/^[\d,;.]+$/.test(rates)) continue;
    const groups = amounts.split(';'), odds = rates.split(';');
    items.split(',').forEach((item, i) => {
      if (!wanted.test(item) || !groups[i] || !odds[i]) return;
      const q = groups[i].split(',').map(Number), r = odds[i].split(',').map(Number);
      const mean = q.reduce((sum, amount, k) => sum + amount * r[k], 0);
      if (mean > 0 && q.length === r.length) add(item, { type: 'drop', stage, mean });
    });
  }
  for (const m of raw.matchAll(/\x00.Store_\d+_Name\x00\x04\d{4}/g)) {
    const a = read(buf, m.index, 17);
    if (!a.length || !wanted.test(a[4]) || !(+a[9] > 0)) continue;
    const event = Object.keys(events).find(k => events[k].tokens.includes(a[8]));
    if (event) add(a[4], { type: 'shop', stage: { event }, qty: +a[5], price: +a[9],
      token: titles['Item_' + a[8] + '_Name'], start: jst(a[14]), end: jst(a[16]) });
  }

  const materials = {};
  for (const [key, name] of Object.entries(titles)) {
    const id = key.split('_')[1];
    if (wanted.test(id)) materials[id] = { name, rows: sources[id] || [] };
  }
  return { events, stages, materials };
}

function availableSources(catalog, now = Date.now(), unclaimed = new Set()) {
  const out = {};
  for (const [id, item] of Object.entries(catalog.materials)) {
    const rows = item.rows.filter(r => {
      if (r.type === 'first' && !unclaimed.has(r.id)) return false;
      if (!r.stage.event) return true;
      const period = r.type === 'shop' ? r : catalog.events[r.stage.event];
      return period.start <= now && now < period.end;
    });
    const drops = rows.filter(r => r.type === 'drop').sort((a, b) => b.mean / b.stage.cost - a.mean / a.stage.cost);
    const best = drops.slice(0, 3);
    const permanent = drops.find(r => !r.stage.event);
    if (permanent && !best.includes(permanent)) best.push(permanent);
    const choices = id === '28110001' ? best : best.concat(rows.filter(r => r.type !== 'drop'));
    out[id] = { name: item.name, rows: choices.map(r => ({ ...r,
      eventName: catalog.events[r.stage.event]?.title })) };
  }
  return out;
}

module.exports = { newestTable, parseSources, availableSources };
