'use strict';

const fs = require('fs');
const path = require('path');
const { createHash } = require('crypto');

const GOLD = '28110001';
const CARD = /^6\d{5}$/;
const SKILL = /^1\d{5}1[123]$/;
const ITEM = /^2\d{7}$/;

// Table cells have a big-endian byte count. Scan a Latin-1 view for offsets,
// then decode only the requested cells (descriptions can exceed 255 bytes).
function cells(buf, pos, count) {
  const out = [];
  while (out.length < count && pos + 2 <= buf.length) {
    const len = buf.readUInt16BE(pos);
    pos += 2;
    if (pos + len > buf.length) break;
    out.push(buf.toString('utf8', pos, pos + len));
    pos += len;
  }
  return out;
}

function parseTable(buf) {
  const text = buf.toString('latin1');
  const stars = new Map(), skills = new Map(), recipes = new Map(), names = new Map();
  for (const m of text.matchAll(/\x00\x10CTitleName(6\d{5})\x00\x046\d{3}\x00\x01([1-5])\x00/g)) {
    stars.set(m[1], Number(m[2]));
  }
  // SkillLvUp rows: ID / MaterialsID / MaterialsNumber. Do not guess a
  // missing tier from another skill, even for a skill of the same color.
  for (const m of text.matchAll(/\x00\x07(10\d{5})\x00[\s\S]2\d{7},/g)) {
    const [id, items, counts] = cells(buf, m.index, 3);
    if (!items || !counts) continue;
    const ids = items.split(','), qty = counts.split(',').map(Number);
    if (ids.length === qty.length && ids.every(x => ITEM.test(x)) &&
        qty.every(n => n > 0 && Number.isSafeInteger(n))) {
      recipes.set(id, ids.map((item, i) => ({ id: item, need: qty[i] })));
    }
  }
  for (const m of text.matchAll(/\x00\x13Skill_(1\d{5}1[123])_Name\x00/g)) {
    const id = m[1];
    const row = cells(buf, m.index, 17);
    if (row[1] !== 'Skill_' + id + '_Desc') {
      if (row[2] || row[3]) names.set(id, { zh: row[2] || row[1], ja: row[3], en: row[4] });
      continue;
    }
    // From Skill_Name: Character +3, Use_Type +4, Max_Upgrade +15, UpgradeMaterials +16.
    const max = Number(row[15]);
    if (!CARD.test(row[3]) || row[4] !== id.slice(-2) || !Number.isInteger(max) || max < 1 || max > 99) continue;
    skills.set(id, { card: row[3], max, groups: (row[16] || '').split(',') });
  }
  return { stars, skills, recipes, names, ready: !!(stars.size && skills.size && recipes.size) };
}

// Skip unsupported/malformed messages as a unit. In particular, truncation
// must not turn a partial response into a new authoritative bag.
function fields(buf) {
  if (!buf) return [];
  const out = [];
  let p = 0;
  function uint() {
    let n = 0;
    for (let shift = 0; shift < 70 && p < buf.length; shift += 7) {
      const byte = buf[p++];
      n += (byte & 127) * 2 ** shift;
      if (byte < 128) return n;
    }
    return NaN;
  }
  while (p < buf.length) {
    const tag = uint(), number = Math.floor(tag / 8);
    if (!Number.isInteger(number) || number < 1 || number > 0x1fffffff) return [];
    switch (tag % 8) {
      case 0: {
        const value = uint();
        if (!Number.isFinite(value)) return [];
        out.push({ number, value });
        break;
      }
      case 1: p += 8; break;
      case 2: {
        const size = uint();
        if (!Number.isSafeInteger(size) || p + size > buf.length) return [];
        out.push({ number, bytes: buf.subarray(p, p + size) });
        p += size;
        break;
      }
      case 5: p += 4; break;
      default: return [];
    }
    if (p > buf.length) return [];
  }
  return out;
}

const bytes = (row, n) => row.find(f => f.number === n && f.bytes)?.bytes;
const value = (row, n) => row.find(f => f.number === n && Number.isSafeInteger(f.value))?.value;
const key = (row, n) => bytes(row, n)?.toString('latin1') || '';
const children = (row, n) => row.filter(f => f.number === n && f.bytes).map(f => fields(f.bytes));

function bag(rows) {
  const inventory = {};
  for (const row of rows) {
    const id = key(row, 1);
    if (ITEM.test(id)) inventory[id] = value(row, 2) ?? 0;
  }
  return inventory;
}

function readCard(row) {
  const id = [key(row, 1), key(row, 2)].find(s => CARD.test(s));
  if (!id) return null;
  const level = value(fields(bytes(row, 10)), 1);
  if (!level || !bytes(row, 16)) return null;
  const skills = children(row, 13).map(s => ({
    id: key(s, 1), level: value(s, 2) ?? 0, unlocked: value(s, 3) === 1
  })).filter(s => SKILL.test(s.id)).sort((a, b) => a.id.localeCompare(b.id));
  return { id, level, skills };
}

function collectCards(row, out, depth = 0) {
  const card = readCard(row);
  if (card) { out.set(card.id, card); return; }
  if (depth >= 5) return;
  for (const f of row) {
    if (f.bytes?.length >= 20 && /6\d{5}/.test(f.bytes.toString('latin1'))) {
      collectCards(fields(f.bytes), out, depth + 1);
    }
  }
}

function describe(card, table) {
  const totals = new Map();
  let known = new Set(card.skills.map(s => s.id)).size === 3 && card.skills.length === 3;
  const skills = card.skills.map(skill => {
    const meta = table.skills.get(skill.id);
    const result = { ...skill, names: table.names.get(skill.id), max: meta?.max ?? null, stages: [] };
    if (!meta || meta.card !== card.id || skill.level > meta.max) {
      known = false;
      return result;
    }
    for (let i = skill.level; i < meta.max; i++) {
      const materials = table.recipes.get(meta.groups[i]);
      if (!materials) { known = false; continue; }
      result.stages.push({ level: i + 1, materials });
      for (const { id, need } of materials) totals.set(id, (totals.get(id) || 0) + need);
    }
    return result;
  });
  return {
    id: card.id, level: card.level, stars: table.stars.get(card.id) ?? 0, skills,
    awakeningKnown: known, awakened: known ? !totals.size : null,
    materials: known ? Array.from(totals, ([id, need]) => ({ id, need })) : []
  };
}

class TrainingPlanner {
  constructor({ dataDir }) {
    this.dir = path.join(dataDir, 'patched-bundles');
    this.table = parseTable(Buffer.alloc(0));
    this.reset();
  }

  reset() {
    this.cards = new Map();
    this.inventory = {};
    this.inventoryReady = false;
    this.profileKey = '';
  }

  reloadTable() {
    try {
      const files = fs.readdirSync(this.dir).filter(file => /-table-(sc|tw)-.*\.bundle$/i.test(file))
        .map(file => path.join(this.dir, file)).map(file => ({ file, stat: fs.statSync(file) }))
        .sort((a, b) => b.stat.mtimeMs - a.stat.mtimeMs);
      for (const { file, stat } of files) {
        const stamp = [file, stat.size, stat.mtimeMs].join('|');
        if (stamp === this.stamp) return;
        const table = parseTable(fs.readFileSync(file));
        if (!table.ready) continue;
        this.stamp = stamp;
        this.table = table;
        return;
      }
    } catch (_) { /* Bundle may still be downloading. Retry on next snapshot. */ }
  }

  onPacket(msgId, body) {
    const id = Number(msgId);
    if (!body || !Number.isSafeInteger(id)) return false;
    const top = fields(Buffer.isBuffer(body) ? body : Buffer.from(body, 'base64'));
    if (!top.length || (value(top, 1) != null && value(top, 1) !== id)) return false;
    const payload = fields(bytes(top, id));
    const account = fields(bytes(top, 7));
    const profile = key(account, 13);
    const fingerprint = /^[a-f0-9]{24}$/i.test(profile)
      ? createHash('sha256').update('training:' + profile).digest('hex').slice(0, 16) : '';
    const login = id === 101;
    if (login) {
      this.reset();
      this.profileKey = fingerprint;
    } else if (!this.cards.size || (fingerprint && this.profileKey && fingerprint !== this.profileKey)) {
      return false;
    }
    const updates = new Map();
    collectCards(payload, updates);
    let changed = login;
    for (const [cardId, card] of updates) {
      const prev = this.cards.get(cardId);
      if (prev && !card.skills.length) card.skills = prev.skills;
      if (JSON.stringify(prev) !== JSON.stringify(card)) {
        this.cards.set(cardId, card);
        changed = true;
      }
    }
    const items = bag(children(account, 3));
    if (login && !Object.keys(items).length) Object.assign(items, bag(children(payload, 54)));
    const full = login || (value(account, 8) > 0 && value(account, 11) > 0);
    const hasBag = Object.keys(items).length > 0;
    const gold = value(account, 4) ?? (login ? value(payload, 5) : undefined);
    if (gold != null || full && hasBag) items[GOLD] = gold ?? 0;
    if (full && hasBag) {
      if (!this.inventoryReady || Object.keys(this.inventory).some(k => !(k in items))) changed = true;
      this.inventoryReady = true;
    }
    if (Object.keys(items).some(k => this.inventory[k] !== items[k])) changed = true;
    this.inventory = full && hasBag ? items : { ...this.inventory, ...items };
    return changed;
  }

  snapshot() {
    this.reloadTable();
    const characters = [...this.cards.values()].map(card => describe(card, this.table))
      .sort((a, b) => b.stars - a.stars || b.level - a.level || a.id.localeCompare(b.id));
    return {
      ready: !!characters.length, tableReady: this.table.ready, inventoryReady: this.inventoryReady,
      profileKey: this.profileKey, characters, inventory: { ...this.inventory }
    };
  }
}

module.exports = { TrainingPlanner };
