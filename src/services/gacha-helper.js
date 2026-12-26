'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Gacha Banner Info, Mathematical Expectation Analyzer & Pull Simulator.
 * - Auto-parses official `Gacha` banner table, `Gacha` sub-cost table, `GachaNotes_Desc_*`,
 *   `Event_*_Name`, and character names/jobs directly from the local `table` bundle.
 * - Tracks player free/paid gems in real time from lossless Protobuf packets (MsgId 101 / 3035 / 3055).
 * - Renders a centered Analysis & Pull Simulator modal inside `gameView`.
 */

const JOB_ID_TO_LANG = {
  '1': { zh: '骑士', ja: 'ナイト', en: 'Knight' },
  '2': { zh: '浪人', ja: 'ローニン', en: 'Ronin' },
  '3': { zh: '创造', ja: 'クリエイター', en: 'Creator' },
  '4': { zh: '佣兵', ja: 'マーセナリー', en: 'Mercenary' },
  '5': { zh: '猎人', ja: 'ハンター', en: 'Hunter' },
  '6': { zh: '魔导士', ja: 'メイジ', en: 'Mage' },
  '7': { zh: '武者', ja: 'モンク', en: 'Monk' },
  '8': { zh: '诡计', ja: 'トリックスター', en: 'Trickster' },
  '9': { zh: '术法', ja: 'ソーサラー', en: 'Sorcerer' }
};

function readVarint(buf, offset) {
  let result = 0, shift = 0, i = offset;
  while (i < buf.length) {
    const b = buf[i++];
    if (shift < 28) result |= (b & 0x7f) << shift;
    else result += (b & 0x7f) * Math.pow(2, shift);
    if (!(b & 0x80)) return [result, i];
    shift += 7;
    if (shift > 56) break;
  }
  return [result, i];
}

function decodeProtoFields(buf, start = 0, end = buf.length) {
  const fields = [];
  let i = start;
  while (i < end) {
    const [tag, ni] = readVarint(buf, i);
    if (ni <= i || ni > end) break;
    i = ni;
    const fn = Math.floor(tag / 8);
    const wt = tag & 7;
    if (wt === 0) {
      const [val, ni2] = readVarint(buf, i);
      if (ni2 > end) break;
      i = ni2;
      fields.push({ fn, wt, val });
    } else if (wt === 2) {
      const [len, ni2] = readVarint(buf, i);
      if (len < 0 || ni2 + len > end) break;
      const sub = buf.subarray(ni2, ni2 + len);
      i = ni2 + len;
      fields.push({ fn, wt, buf: sub });
    } else if (wt === 5) {
      i += 4;
    } else if (wt === 1) {
      i += 8;
    } else break;
  }
  return fields;
}

function readU16Str(buf, pos) {
  if (pos + 2 > buf.length) return ['', buf.length];
  const len = buf.readUInt16BE(pos);
  pos += 2;
  if (pos + len > buf.length) return ['', buf.length];
  return [buf.subarray(pos, pos + len).toString('utf8'), pos + len];
}

function lookupLangEntry(buf, key) {
  if (!key) return { zh: '', ja: '', en: '' };
  const keyBuf = Buffer.from(key, 'utf8');
  if (keyBuf.length > 250) return { zh: '', ja: '', en: '' };
  const needle = Buffer.concat([Buffer.from([(keyBuf.length >> 8) & 0xff, keyBuf.length & 0xff]), keyBuf]);
  let p = 0;
  while ((p = buf.indexOf(needle, p)) !== -1) {
    const [s1, p2] = readU16Str(buf, p + needle.length);
    const [zh, p3] = readU16Str(buf, p2);
    const [ja, p4] = readU16Str(buf, p3);
    const [en] = readU16Str(buf, p4);
    if (s1 === '' && zh && zh.length >= 1) {
      return { zh: zh.trim(), ja: (ja || zh).trim(), en: (en || ja || zh).trim() };
    }
    p += 2;
  }
  return { zh: '', ja: '', en: '' };
}

function parseGameDate(str) {
  if (!str) return null;
  const parts = String(str).trim().split(/[\/\-:\s]+/).map((x) => parseInt(x, 10));
  if (parts.length < 3 || parts.some((n) => Number.isNaN(n))) return null;
  const [y, mo, d, h = 0, mi = 0, s = 0] = parts;
  // Game server times are JST (UTC+9)
  return Date.UTC(y, mo - 1, d, h - 9, mi, s);
}

function formatDateLocal(ts) {
  if (!ts) return '';
  const dt = new Date(ts);
  const pad = (n) => String(n).padStart(2, '0');
  return `${dt.getFullYear()}-${pad(dt.getMonth() + 1)}-${pad(dt.getDate())} ${pad(dt.getHours())}:${pad(dt.getMinutes())}`;
}

function loadCharCatalogFromBundle(buf, raw) {
  const baseNamesZh = new Map(); // 4-digit prefix -> base CN name
  const baseNamesJa = new Map(); // 4-digit prefix -> base JA name
  const titlesZh = new Map();    // 6-digit charId -> CN title
  const titlesJa = new Map();    // 6-digit charId -> JA title
  const meta = new Map();        // 6-digit charId -> { rarity, jobCode }

  // 1. Base names (JA cell is right before ZH cell: [jaName][zhName][6xxxxx][6xxx])
  let m;
  const baseRePair = /([^\x00]{1,24})\x00[^\x00]([^\x00]{1,24})\x00\x06(6\d{5})\x00\x04(6\d{3})\x00/g;
  while ((m = baseRePair.exec(raw)) !== null) {
    const jaNm = m[1].replace(/^[\x00-\x1f]+/, '').trim();
    let zhNm = m[2].replace(/^[\x00-\x1f]+/, '').trim();
    if (zhNm === '锻之助之助') zhNm = '锻之助';
    if (zhNm && !/^[0-9.,\-\s]+$/.test(zhNm) && !baseNamesZh.has(m[4])) baseNamesZh.set(m[4], zhNm);
    if (jaNm && !/^[0-9.,\-\s]+$/.test(jaNm) && !/_1$/.test(jaNm) && !baseNamesJa.has(m[4])) baseNamesJa.set(m[4], jaNm);
  }
  const baseRe1 = /([^\x00]{1,24})\x00\x06(6\d{5})\x00\x04(6\d{3})\x00/g;
  while ((m = baseRe1.exec(raw)) !== null) {
    let nm = m[1].replace(/^[\x00-\x1f]+/, '').trim();
    if (nm === '锻之助之助') nm = '锻之助';
    if (nm && !/^[0-9.,\-\s]+$/.test(nm) && !baseNamesZh.has(m[3])) baseNamesZh.set(m[3], nm);
  }
  const baseRe2 = /,(60\d{2})\d{2}\x00\x010\x00\x011\x00+\S+\x00[^\x00]+\x00([^\x00]{1,30})\x00/g;
  while ((m = baseRe2.exec(raw)) !== null) {
    let nm = m[2].replace(/^[\x00-\x1f]+/, '').trim();
    if (nm === '锻之助之助') nm = '锻之助';
    if (nm && /^[\u4e00-\u9fffA-Za-z·・]{1,12}$/.test(nm) && !baseNamesZh.has(m[1])) baseNamesZh.set(m[1], nm);
  }
  const baseRe3 = /\x00\x04(60\d{2})\x00([^\x00]{1,24})\x00/g;
  while ((m = baseRe3.exec(raw)) !== null) {
    const nm = m[2].replace(/^[\x00-\x1f]+/, '').trim();
    if (nm && /^[\u4e00-\u9fff]{1,8}$/.test(nm) && !baseNamesZh.has(m[1])) baseNamesZh.set(m[1], nm);
  }

  // 2. Card titles (both ZH and JA from Language table)
  const titleRe = /CTitleName(6\d{5})\x00{3}[^\x00]([^\x00]{1,80})\x00[^\x00]([^\x00]{0,120})\x00/g;
  while ((m = titleRe.exec(raw)) !== null) {
    if (!titlesZh.has(m[1])) titlesZh.set(m[1], m[2].trim());
    if (m[3] && m[3].trim() && !titlesJa.has(m[1])) titlesJa.set(m[1], m[3].trim());
  }

  // 3. Exact Character master table: Rarity & Job (WeaponID 1..9)
  const roleRe = /CTitleName(6\d{5})\x00\x04(6\d{3})\x00\x01([1-5])\x00\x01\d\x00\x02\d{2}\x00\x01([1-9])\x00/g;
  while ((m = roleRe.exec(raw)) !== null) {
    meta.set(m[1], {
      rarity: parseInt(m[3], 10) || parseInt(m[1][4], 10) || 1,
      jobCode: m[4]
    });
  }

  function resolveChar(cid) {
    const id = String(cid || '').trim();
    const prefix = id.slice(0, 4);
    const info = meta.get(id);
    const rarity = (info && info.rarity) || parseInt(id[4], 10) || 1;
    const jobObj = (info && JOB_ID_TO_LANG[info.jobCode]) || { zh: '', ja: '', en: '' };
    const bZh = baseNamesZh.get(prefix) || '';
    const bJa = baseNamesJa.get(prefix) || bZh;
    const tZh = titlesZh.get(id) || '';
    const tJa = titlesJa.get(id) || tZh;
    const nameZh = (bZh && tZh) ? `${bZh} · ${tZh}` : (bZh || tZh || `角色#${id}`);
    const nameJa = (bJa && tJa) ? `${bJa}・${tJa}` : (bJa || tJa || nameZh);
    return {
      id,
      name: nameZh,
      nameZh,
      nameJa,
      shortName: bZh || tZh || `#${id}`,
      shortNameZh: bZh || tZh || `#${id}`,
      shortNameJa: bJa || tJa || bZh || `#${id}`,
      rarity,
      jobName: jobObj.zh,
      jobZh: jobObj.zh,
      jobJa: jobObj.ja,
      jobEn: jobObj.en
    };
  }

  return { resolveChar };
}

function loadGachaCatalogFromTable(dataDir) {
  const banners = [];
  try {
    const dir = path.join(dataDir, 'patched-bundles');
    if (!fs.existsSync(dir)) return banners;
    const files = fs.readdirSync(dir).filter((f) => /-table-(sc|tw)-.*\.bundle$/i.test(f));
    if (!files.length) return banners;
    const buf = fs.readFileSync(path.join(dir, files[0]));
    const raw = buf.toString('utf8');
    const { resolveChar } = loadCharCatalogFromBundle(buf, raw);

    // 1. Parse Gacha sub-table (15 cols) to map BannerID -> pull costs & paid/free/ticket mode
    const subsByBanner = new Map();
    let so = buf.indexOf(Buffer.from('\x00\x0510001\x00\x0520001', 'utf8'));
    let sGuard = 0;
    while (so > 0 && so < buf.length && sGuard < 200) {
      const cols = [];
      let cur = so;
      for (let c = 0; c < 15; c++) {
        const [v, n] = readU16Str(buf, cur);
        cols.push(v);
        cur = n;
      }
      if (!/^\d{5}$/.test(cols[0])) break;
      const bId = cols[1];
      if (!subsByBanner.has(bId)) subsByBanner.set(bId, []);
      subsByBanner.get(bId).push({
        subId: cols[0],
        note: cols[2] || '',
        costItem: cols[4] || '',
        cost: parseInt(cols[5], 10) || 0,
        limit: parseInt(cols[6], 10),
        times: parseInt(cols[12], 10) || 1,
        guaranteeTimes: parseInt(cols[13], 10) || 10
      });
      so = cur;
      sGuard++;
    }

    // 2. Parse Gacha banner table (19 cols)
    const gpIdx = buf.indexOf(Buffer.from('GachaProb', 'utf8'));
    let bo = gpIdx !== -1 ? buf.indexOf(Buffer.from('\x00\x0520001', 'utf8'), gpIdx) : -1;
    let bGuard = 0;
    while (bo > 0 && bo < buf.length && bGuard < 100) {
      const cols = [];
      let cur = bo;
      for (let c = 0; c < 19; c++) {
        const [v, n] = readU16Str(buf, cur);
        cols.push(v);
        cur = n;
      }
      if (!/^\d{5}$/.test(cols[0])) break;

      const id = cols[0];
      const titleKey = cols[2] || '';
      const probParts = (cols[8] || '4;17;79').split(/[;,]/).map((x) => parseFloat(x) || 0);
      const p3 = (probParts[0] || 4) / 100;
      const p2 = (probParts[1] || 17) / 100;
      const p1 = (probParts[2] || 79) / 100;
      const notesKey = cols[9] || '';
      const startStr = cols[11] || '';
      const endStr = cols[13] || '';
      const startTs = parseGameDate(startStr);
      const endTs = parseGameDate(endStr);
      const charIds = (cols[17] || '').split(',').map((s) => s.trim()).filter(Boolean);
      const weights = (cols[18] || '').split(',').map((s) => parseFloat(s) || 0);

      const subs = subsByBanner.get(id) || [];
      const primarySub = subs[0] || {};
      const sub1 = subs.find((s) => s.times === 1) || primarySub;
      const sub10 = subs.find((s) => s.times === 10) || null;
      const isPaid = subs.some((s) => s.costItem === '28130001');
      const isTicket = subs.some((s) => s.costItem.startsWith('2821'));
      const cost1 = sub1 ? sub1.cost : (isPaid ? 100 : 300);
      const cost10 = sub10 ? sub10.cost : (isPaid ? 1500 : 3000);
      const effectiveCostPerPull = isTicket ? 1 : (isPaid ? Math.round(cost10 / 10) : cost1);

      // Resolve banner name cleanly (ZH & JA)
      const langTitle = lookupLangEntry(buf, titleKey);
      let nameZh = langTitle.zh || primarySub.note || `卡池 #${id}`;
      let nameJa = langTitle.ja || nameZh;
      if (!startTs && !endTs) {
        if (isTicket) { nameZh = '常驻招募（招募券池）'; nameJa = '恒常ガチャ（チケット）'; }
        else if (isPaid) { nameZh = '常驻招募（有偿半价池）'; nameJa = '恒常ガチャ（有償限定）'; }
        else { nameZh = '常驻招募'; nameJa = '恒常ガチャ'; }
      } else if (isPaid) {
        nameZh = `${nameZh}（有偿限次池）`;
        nameJa = `${nameJa}（有償限定）`;
      }

      // Resolve GachaNotes_Desc_* to check 90-day permanent vs limited
      const noteEntry = lookupLangEntry(buf, notesKey);
      const noteText = `${noteEntry.zh}\n${noteEntry.ja}`;
      let poolTag = 'limited';
      let poolTagLabel = '限定';
      if (!startTs && !endTs) {
        poolTag = 'permanent';
        poolTagLabel = '常驻池';
      } else if (/90\s*(天|日)[\s\S]{0,20}(常驻|永久|常設)/.test(noteText)) {
        poolTag = 'to_perm';
        poolTagLabel = '90天后进常驻';
      } else {
        poolTag = 'limited';
        poolTagLabel = '限定';
      }

      // Build character pool & calculate exact pull rates + UP characters
      const poolByRarity = { 3: [], 2: [], 1: [] };
      const sumWeight = { 3: 0, 2: 0, 1: 0 };
      for (let i = 0; i < charIds.length; i++) {
        const ch = resolveChar(charIds[i]);
        const w = weights[i] || 0;
        const r = ch.rarity === 3 ? 3 : (ch.rarity === 2 ? 2 : 1);
        poolByRarity[r].push({ ...ch, weight: w });
        sumWeight[r] += w;
      }

      const ups = [];
      for (const r of [3, 2]) {
        const arr = poolByRarity[r];
        if (!arr.length || sumWeight[r] <= 0) continue;
        const minW = Math.min(...arr.map((x) => x.weight));
        const maxW = Math.max(...arr.map((x) => x.weight));
        const rProb = r === 3 ? p3 : p2;
        for (const ch of arr) {
          ch.rate = rProb * (ch.weight / sumWeight[r]);
          // Strictly higher weight than base pool members -> UP character!
          if (maxW > minW && ch.weight > minW * 1.15) {
            ch.isUp = true;
            ups.push({
              id: ch.id,
              name: ch.nameZh,
              nameZh: ch.nameZh,
              nameJa: ch.nameJa,
              shortName: ch.shortNameZh,
              shortNameZh: ch.shortNameZh,
              shortNameJa: ch.shortNameJa,
              rarity: ch.rarity,
              jobName: ch.jobZh,
              jobZh: ch.jobZh,
              jobJa: ch.jobJa,
              jobEn: ch.jobEn,
              rate: ch.rate
            });
          }
        }
      }
      // Also set rates for 1★
      if (sumWeight[1] > 0) {
        for (const ch of poolByRarity[1]) ch.rate = p1 * (ch.weight / sumWeight[1]);
      }

      banners.push({
        id,
        name: nameZh,
        nameZh,
        nameJa,
        poolTag,
        poolTagLabel,
        isPaid,
        isTicket,
        cost1,
        cost10,
        effectiveCostPerPull,
        pity: 150,
        probs: { p3, p2, p1 },
        startTs,
        endTs,
        startText: startTs ? formatDateLocal(startTs) : '常驻开放',
        endText: endTs ? formatDateLocal(endTs) : '长期开放',
        ups,
        poolCounts: { r3: poolByRarity[3].length, r2: poolByRarity[2].length, r1: poolByRarity[1].length }
      });

      bo = cur;
      bGuard++;
    }
  } catch (_) {}
  return banners;
}

class GachaHelper {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    this.banners = loadGachaCatalogFromTable(dataDir);
    this.activeBannerIds = new Set();
    this.gems = {
      known: false,
      total: 0,
      free: 0,
      paid: 0
    };
  }

  onProtoPacket(msgId, base64Body) {
    if (!base64Body) return false;
    try {
      const buf = Buffer.from(base64Body, 'base64');
      if (msgId === 101) {
        return this._parseGemsFrom101(buf);
      }
      if (msgId === 3035 || msgId === 3055) {
        return this._parseGemsFromBattle(buf);
      }
      if (msgId === 1046) {
        return this._parseActiveBanners(buf);
      }
    } catch (_) {}
    return false;
  }

  _parseGemsFrom101(buf) {
    const top = decodeProtoFields(buf);
    let total = null;
    let free = null;
    let paid = null;
    for (const f of top) {
      if (f.fn === 7 && f.wt === 2 && f.buf) {
        const sub = decodeProtoFields(f.buf);
        for (const sf of sub) {
          if (sf.fn === 6 && sf.wt === 0) total = sf.val;
        }
      } else if (f.fn === 101 && f.wt === 2 && f.buf) {
        const sub = decodeProtoFields(f.buf);
        for (const sf of sub) {
          if (sf.fn === 1 && sf.wt === 0) free = sf.val;
        }
      }
    }
    if (total !== null || free !== null) {
      const t = total !== null ? total : (free || 0);
      const fr = free !== null ? Math.min(free, t) : t;
      const pd = Math.max(0, t - fr);
      this.gems = { known: true, total: t, free: fr, paid: pd };
      return true;
    }
    return false;
  }

  _parseGemsFromBattle(buf) {
    const top = decodeProtoFields(buf);
    for (const f of top) {
      if (f.fn === 7 && f.wt === 2 && f.buf) {
        const sub = decodeProtoFields(f.buf);
        for (const sf of sub) {
          if (sf.fn === 6 && sf.wt === 0) {
            const diff = sf.val - this.gems.total;
            this.gems.total = sf.val;
            if (this.gems.known) {
              this.gems.free = Math.max(0, this.gems.free + diff);
            } else {
              this.gems.known = true;
              this.gems.free = sf.val;
              this.gems.paid = 0;
            }
            return true;
          }
        }
      }
    }
    return false;
  }

  _parseActiveBanners(buf) {
    const ascii = buf.toString('latin1');
    const re = /\x05(20\d{3})/g;
    const found = new Set();
    let m;
    while ((m = re.exec(ascii)) !== null) found.add(m[1]);
    if (found.size > 0) {
      this.activeBannerIds = found;
      return true;
    }
    return false;
  }

  getState() {
    if (this.banners.length === 0) {
      this.banners = loadGachaCatalogFromTable(this.dataDir);
    }
    const now = Date.now();
    // Filter to currently active banners (by live packet OR time window, plus permanent banners)
    const active = this.banners.filter((b) => {
      if (this.activeBannerIds.size > 0 && this.activeBannerIds.has(b.id)) return true;
      if (!b.startTs && !b.endTs) return true; // Permanent banners
      if (b.startTs && b.endTs) return now >= b.startTs && now <= b.endTs;
      return false;
    });

    // Sort: Event banners first (newest ID first), then Permanent banners (free -> paid -> ticket)
    active.sort((a, b) => {
      const aPerm = !a.startTs && !a.endTs;
      const bPerm = !b.startTs && !b.endTs;
      if (aPerm !== bPerm) return aPerm ? 1 : -1;
      if (!aPerm) return Number(b.id) - Number(a.id);
      return Number(a.id) - Number(b.id);
    });

    return {
      gems: { ...this.gems },
      now,
      banners: active
    };
  }

  getBannerById(bannerId) {
    if (this.banners.length === 0) {
      this.banners = loadGachaCatalogFromTable(this.dataDir);
    }
    return this.banners.find((b) => b.id === String(bannerId)) || null;
  }
}

function buildGachaAnalysisModalScript(banner, gems, lang = 'zh') {
  const isJa = lang === 'ja';
  const payloadJson = JSON.stringify({ banner, gems: gems || { known: false, total: 0, free: 0, paid: 0 }, lang });
  return `
(function () {
  try {
    var existing = document.getElementById('__crystal-gacha-modal');
    if (existing) existing.remove();

    var payload = ${payloadJson};
    var b = payload.banner;
    var g = payload.gems;
    var isJa = payload.lang === 'ja';
    var isEn = payload.lang === 'en';
    if (!b) return;
    var bTitle = isJa ? (b.nameJa || b.name) : (b.nameZh || b.name);
    var bTagLbl = b.poolTag === 'limited'
      ? (isEn ? 'Limited' : '限定')
      : (b.poolTag === 'to_perm' ? (isJa ? '90日後恒常追加' : (isEn ? 'Permanent in 90d' : '90天后进常驻')) : (isJa ? '恒常' : (isEn ? 'Standard' : '常驻池')));
    var upLabel = function (u) { return isJa ? (u.shortNameJa || u.shortName) : (u.shortNameZh || u.shortName); };
    var M = isJa ? {
      expTitle: '📊 期待値分析',
      any3: '任意 ★3 期待値',
      singleUp: '単体 UP 期待値',
      bothUp: '2体 UP コンプ期待値',
      pulls: '連',
      approxGems: '約 ',
      gemUnit: ' 石',
      noUp: 'UPなし',
      stdNoUp: '恒常・単体UPなし',
      notDual: '2体UPなし',
      sparkPure: '150天井込 / 純抽 ',
      simTitle: '🎲 ガチャシミュレーター（現在の所持石を使用）',
      addGems: '+45000 シミュ石',
      pull1: '1回',
      pull10: '10連',
      pull150: '150連(1天井)',
      reset: 'リセット',
      curTitle: function (n) { return '現在の ' + n + ' 連（天井なし）'; },
      pityTitle: '150連（天井交換1体込み）',
      rateSingle: '指定 UP 1体排出率：',
      rateAny: 'UP 1体以上排出率：',
      rateBoth: 'UP 2体コンプ率：',
      natural: '自力排出 ',
      naturalBoth: '自力コンプ ',
      remGems: '残り石：',
      spentGems: '消費：',
      totalPulls: '累計：',
      pityProg: '天井 ',
      sparksDone: '達成天井 ',
      got3: '排出：★3 計 ',
      off3: 'すり抜け ',
      shortErr: '石が不足しています（右上の「+45000 シミュ石」で補充できます）。'
    } : (isEn ? {
      expTitle: '📊 Expectation Analysis',
      any3: 'Any ★3 Expected',
      singleUp: 'Single UP Expected',
      bothUp: 'Both UPs Expected',
      pulls: ' pulls',
      approxGems: '~',
      gemUnit: ' gems',
      noUp: 'No UP',
      stdNoUp: 'Standard pool',
      notDual: 'Not dual-UP',
      sparkPure: 'w/ 150 spark / raw ',
      simTitle: '🎲 Pull Simulator (Uses Real Gem Balance)',
      addGems: '+45,000 Sim Gems',
      pull1: '1x Pull',
      pull10: '10x Pull',
      pull150: '150x (1 Spark)',
      reset: 'Reset',
      curTitle: function (n) { return 'Current ' + n + ' pulls (no spark)'; },
      pityTitle: 'Full 150 pulls (w/ 150-pull spark)',
      rateSingle: 'Specific UP rate: ',
      rateAny: 'At least 1 UP: ',
      rateBoth: 'Both UPs rate: ',
      natural: 'natural ',
      naturalBoth: 'natural both ',
      remGems: 'Gems Left: ',
      spentGems: 'Spent: ',
      totalPulls: 'Pulls: ',
      pityProg: 'Spark ',
      sparksDone: 'Sparks ',
      got3: 'Pulled: ★3 ×',
      off3: 'Off-banner ',
      shortErr: 'Not enough gems. Click "+45,000 Sim Gems" above to keep testing.'
    } : {
      expTitle: '📊 期望抽数分析',
      any3: '任意 ★3 期望',
      singleUp: '单个 UP 期望',
      bothUp: '双 UP 都出期望',
      pulls: ' 抽',
      approxGems: '约 ',
      gemUnit: ' 钻',
      noUp: '无UP',
      stdNoUp: '常驻无单UP',
      notDual: '非双UP池',
      sparkPure: '含150井 / 纯抽 ',
      simTitle: '🎲 模拟抽卡（默认使用当前真实钻量）',
      addGems: '+45000 模拟钻',
      pull1: '单抽',
      pull10: '十连',
      pull150: '一键150抽',
      reset: '重置',
      curTitle: function (n) { return '按当前 ' + n + ' 抽（无150井）'; },
      pityTitle: '抽满 150 抽（含150副产物换1）',
      rateSingle: '指定单个 UP 出货率：',
      rateAny: '至少出 1 个 UP：',
      rateBoth: '两个 UP 都出：',
      natural: '自然抽中 ',
      naturalBoth: '自然双出 ',
      remGems: '剩余模拟钻：',
      spentGems: '已消耗：',
      totalPulls: '累计：',
      pityProg: '保底 ',
      sparksDone: '已满 ',
      got3: '出货：★3 共 ',
      off3: '歪 ',
      shortErr: '钻石不足，可点右上角「+45000 模拟钻」继续体验。'
    });

    var p3 = (b.probs && b.probs.p3) || 0.04;
    var p2 = (b.probs && b.probs.p2) || 0.17;
    var p1 = Math.max(0, 1 - p3 - p2);
    var ups = b.ups || [];
    var ups3 = ups.filter(function (u) { return u.rarity === 3; });
    var primaryUps = ups3.length ? ups3 : ups;
    var pity = b.pity || 150;

    // --- Mathematical expectations ---
    var expAny3 = p3 > 0 ? (1 / p3) : 0;
    var pUp1 = primaryUps[0] ? primaryUps[0].rate : 0;
    var pUp2 = primaryUps[1] ? primaryUps[1].rate : 0;

    // Single UP expected pulls (pure geometric & with 150-pull spark)
    var expSinglePure = pUp1 > 0 ? (1 / pUp1) : 0;
    var expSingleSpark = pUp1 > 0 ? ((1 - Math.pow(1 - pUp1, pity)) / pUp1) : 0;

    // Both UPs expected pulls (pure geometric & exact DP with 150-pull spark)
    var expBothPure = 0;
    var expBothSpark = 0;
    if (pUp1 > 0 && pUp2 > 0) {
      expBothPure = (1 / pUp1) + (1 / pUp2) - (1 / (pUp1 + pUp2));
      // Exact probability of NOT having both UPs after k pulls (for k=0..299):
      // - For k < 150: need natural pull of both -> P(not both) = (1-p1)^k + (1-p2)^k - (1-p1-p2)^k
      // - For 150 <= k < 300: 150 spark covers 1 missing UP! So you only fail to have both if you pulled NEITHER -> P(neither) = (1-p1-p2)^k
      // - At k = 300: 2 sparks guarantee both!
      var sum = 0;
      for (var k = 0; k < pity; k++) {
        sum += Math.pow(1 - pUp1, k) + Math.pow(1 - pUp2, k) - Math.pow(1 - pUp1 - pUp2, k);
      }
      for (var k2 = pity; k2 < pity * 2; k2++) {
        sum += Math.pow(1 - pUp1 - pUp2, k2);
      }
      expBothSpark = sum;
    }

    // Player gem budget for this banner
    var usableGems = b.isTicket ? 0 : (b.isPaid ? (g.paid || 0) : (g.total || 0));
    var costPerPull = b.effectiveCostPerPull || (b.isPaid ? 150 : 300);
    var affordablePulls = b.isTicket ? 0 : Math.floor(usableGems / Math.max(1, costPerPull));
    var gemsFor150 = b.isTicket ? 150 : (pity * costPerPull);
    var isShortOf150 = !b.isTicket && affordablePulls < pity;

    function pct(v) { return (Math.max(0, Math.min(1, v)) * 100).toFixed(2) + '%'; }
    function probSingleN(p, n) { return p > 0 && n > 0 ? (1 - Math.pow(1 - p, n)) : 0; }
    function probBothNaturalN(pa, pb, n) {
      if (pa <= 0 || pb <= 0 || n <= 0) return 0;
      return 1 - Math.pow(1 - pa, n) - Math.pow(1 - pb, n) + Math.pow(1 - pa - pb, n);
    }
    function probAtLeastOneN(pa, pb, n) {
      if (pa <= 0 || pb <= 0 || n <= 0) return 0;
      return 1 - Math.pow(1 - pa - pb, n);
    }

    // --- Modal DOM ---
    var backdrop = document.createElement('div');
    backdrop.id = '__crystal-gacha-modal';
    backdrop.style.cssText =
      'position:fixed;inset:0;z-index:2147483647;background:rgba(6,10,18,0.72);' +
      'display:flex;align-items:center;justify-content:center;padding:16px;' +
      'font-family:"Microsoft YaHei",system-ui,sans-serif;color:#f1f5f9;';

    var card = document.createElement('div');
    card.style.cssText =
      'width:560px;max-width:95vw;max-height:88vh;display:flex;flex-direction:column;' +
      'background:rgba(15,23,42,0.98);border:1px solid rgba(96,165,250,0.55);border-radius:12px;' +
      'box-shadow:0 16px 48px rgba(0,0,0,0.78);overflow:hidden;font-size:12px;';
    backdrop.appendChild(card);

    var tagBg = b.poolTag === 'limited' ? 'rgba(239,68,68,0.2)' : 'rgba(34,197,94,0.2)';
    var tagBd = b.poolTag === 'limited' ? 'rgba(239,68,68,0.65)' : 'rgba(34,197,94,0.65)';
    var tagColor = b.poolTag === 'limited' ? '#f87171' : '#4ade80';
    var costBadge = b.isTicket
      ? '<span style="padding:2px 6px;border-radius:4px;background:rgba(148,163,184,0.2);color:#cbd5e1;font-size:11px;">' + (isJa ? 'チケットガチャ' : '招募券池') + '</span>'
      : (b.isPaid
        ? '<span style="padding:2px 6px;border-radius:4px;background:rgba(245,158,11,0.2);border:1px solid rgba(245,158,11,0.55);color:#fcd34d;font-size:11px;">' + (isJa ? ('有償限定 · 1回' + b.cost1 + '/10連' + b.cost10 + ' 有償石') : ('付费池 · 单抽' + b.cost1 + '/十连' + b.cost10 + ' 付费钻')) + '</span>'
        : '<span style="padding:2px 6px;border-radius:4px;background:rgba(59,130,246,0.2);border:1px solid rgba(59,130,246,0.55);color:#93c5fd;font-size:11px;">' + (isJa ? ('通常ガチャ · 1回' + b.cost1 + '/10連' + b.cost10 + ' 石') : ('免费池 · 单抽' + b.cost1 + '/十连' + b.cost10 + ' 钻')) + '</span>');

    var head = document.createElement('div');
    head.style.cssText = 'display:flex;align-items:center;justify-content:space-between;gap:8px;padding:12px 14px;background:rgba(30,41,59,0.9);border-bottom:1px solid #334155;';
    head.innerHTML =
      '<div style="display:flex;flex-direction:column;gap:4px;">' +
        '<div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap;">' +
          '<strong style="font-size:14px;color:#f8fafc;">' + bTitle + '</strong>' +
          '<span style="padding:2px 6px;border-radius:4px;background:' + tagBg + ';border:1px solid ' + tagBd + ';color:' + tagColor + ';font-size:11px;font-weight:600;">' + bTagLbl + '</span>' +
          costBadge +
        '</div>' +
        '<div style="font-size:11px;color:#94a3b8;">★3: ' + (p3 * 100).toFixed(1) + '% · ★2: ' + (p2 * 100).toFixed(1) + '% · ★1: ' + (p1 * 100).toFixed(1) + '% · ' + (isJa ? ('150連天井交換（必要 ' + gemsFor150.toLocaleString() + (b.isPaid ? ' 有償石' : (b.isTicket ? ' 枚' : ' 石')) + '）') : ('150抽保底换1（需 ' + gemsFor150.toLocaleString() + (b.isPaid ? ' 付费钻' : (b.isTicket ? ' 张券' : ' 钻')) + '）')) + '</div>' +
      '</div>' +
      '<button id="__cgm-close" style="background:none;border:none;color:#94a3b8;font-size:18px;cursor:pointer;padding:0 6px;">✕</button>';
    card.appendChild(head);

    var body = document.createElement('div');
    body.style.cssText = 'padding:12px 14px;overflow-y:auto;display:flex;flex-direction:column;gap:12px;flex:1;';
    card.appendChild(body);

    // Section 1: Expectation analysis
    var expHtml = '<div style="background:rgba(30,41,59,0.65);border:1px solid #334155;border-radius:8px;padding:10px 12px;">' +
      '<div style="font-size:12px;font-weight:700;color:#93c5fd;margin-bottom:8px;">' + M.expTitle + '</div>' +
      '<div style="display:grid;grid-template-columns:repeat(3,1fr);gap:8px;">' +
        '<div style="background:#0f172a;border:1px solid #1e293b;border-radius:6px;padding:8px;">' +
          '<div style="color:#94a3b8;font-size:11px;">' + M.any3 + '</div>' +
          '<div style="color:#fde047;font-size:16px;font-weight:700;margin-top:2px;">' + expAny3.toFixed(1) + M.pulls + '</div>' +
          '<div style="color:#64748b;font-size:10px;margin-top:2px;">' + M.approxGems + Math.round(expAny3 * costPerPull).toLocaleString() + M.gemUnit + '</div>' +
        '</div>' +
        '<div style="background:#0f172a;border:1px solid #1e293b;border-radius:6px;padding:8px;">' +
          '<div style="color:#94a3b8;font-size:11px;">' + M.singleUp + '</div>' +
          '<div style="color:#38bdf8;font-size:16px;font-weight:700;margin-top:2px;">' + (pUp1 > 0 ? expSingleSpark.toFixed(1) + M.pulls : M.noUp) + '</div>' +
          '<div style="color:#64748b;font-size:10px;margin-top:2px;">' + (pUp1 > 0 ? (M.sparkPure + expSinglePure.toFixed(0) + M.pulls) : M.stdNoUp) + '</div>' +
        '</div>' +
        '<div style="background:#0f172a;border:1px solid #1e293b;border-radius:6px;padding:8px;">' +
          '<div style="color:#94a3b8;font-size:11px;">' + M.bothUp + '</div>' +
          '<div style="color:#c084fc;font-size:16px;font-weight:700;margin-top:2px;">' + (pUp2 > 0 ? expBothSpark.toFixed(1) + M.pulls : '-') + '</div>' +
          '<div style="color:#64748b;font-size:10px;margin-top:2px;">' + (pUp2 > 0 ? (M.sparkPure + expBothPure.toFixed(0) + M.pulls) : M.notDual) + '</div>' +
        '</div>' +
      '</div>';

    // Section 2: Current Gems & 150-pull probability analysis
    if (!b.isTicket) {
      var statusColor = isShortOf150 ? '#fbbf24' : '#4ade80';
      var statusText = g.known
        ? (isJa
          ? ('所持' + (b.isPaid ? '有償石' : '利用可能石') + ' <strong style="color:#fff;">' + usableGems.toLocaleString() + '</strong>（<strong style="color:' + statusColor + ';">' + affordablePulls + ' 連</strong>可能' + (isShortOf150 ? ('・150天井まであと ' + (gemsFor150 - usableGems).toLocaleString() + ' 石）') : '・150天井達成可能）'))
          : (isEn
            ? ('Usable ' + (b.isPaid ? 'Paid Gems' : 'Gems') + ': <strong style="color:#fff;">' + usableGems.toLocaleString() + '</strong> (<strong style="color:' + statusColor + ';">' + affordablePulls + ' pulls</strong>' + (isShortOf150 ? (', ' + (gemsFor150 - usableGems).toLocaleString() + ' short of 150 spark)') : ', 150 spark ready)'))
            : ('当前' + (b.isPaid ? '付费钻' : '可用钻') + ' <strong style="color:#fff;">' + usableGems.toLocaleString() + '</strong>，可抽 <strong style="color:' + statusColor + ';">' + affordablePulls + ' 抽</strong>' + (isShortOf150 ? '（不足 150 抽保底，还差 ' + (gemsFor150 - usableGems).toLocaleString() + ' 钻）' : '（已满足 150 抽保底）'))))
        : (isJa ? '石データが未同期です（ログイン後に自動同期）' : (isEn ? 'Gem balance not synced yet (log in first)' : '尚未读取到账号钻石（登录游戏后自动同步）'));
      expHtml += '<div style="margin-top:10px;padding-top:8px;border-top:1px dashed #334155;font-size:11.5px;color:#cbd5e1;">' + statusText + '</div>';

      if (pUp1 > 0) {
        expHtml += '<div style="display:grid;grid-template-columns:' + (isShortOf150 ? '1fr 1fr' : '1fr') + ';gap:8px;margin-top:8px;">';
        if (isShortOf150) {
          expHtml += '<div style="background:#0f172a;border:1px solid rgba(251,191,36,0.35);border-radius:6px;padding:8px;">' +
            '<div style="color:#fbbf24;font-size:11px;font-weight:600;margin-bottom:4px;">' + M.curTitle(affordablePulls) + '</div>' +
            '<div style="color:#e2e8f0;font-size:11px;line-height:1.6;">' +
              '• ' + M.rateSingle + '<strong>' + pct(probSingleN(pUp1, affordablePulls)) + '</strong><br/>' +
              (pUp2 > 0 ? ('• ' + M.rateAny + '<strong>' + pct(probAtLeastOneN(pUp1, pUp2, affordablePulls)) + '</strong><br/>• ' + M.rateBoth + '<strong>' + pct(probBothNaturalN(pUp1, pUp2, affordablePulls)) + '</strong>') : '') +
            '</div>' +
          '</div>';
        }
        expHtml += '<div style="background:#0f172a;border:1px solid rgba(74,222,128,0.35);border-radius:6px;padding:8px;">' +
          '<div style="color:#4ade80;font-size:11px;font-weight:600;margin-bottom:4px;">' + M.pityTitle + '</div>' +
          '<div style="color:#e2e8f0;font-size:11px;line-height:1.6;">' +
            '• ' + M.rateSingle + '<strong style="color:#4ade80;">100.00%</strong> <span style="color:#94a3b8;">(' + M.natural + pct(probSingleN(pUp1, pity)) + ')</span><br/>' +
            (pUp2 > 0 ? ('• ' + M.rateBoth + '<strong style="color:#c084fc;">' + pct(probAtLeastOneN(pUp1, pUp2, pity)) + '</strong> <span style="color:#94a3b8;">(' + M.naturalBoth + pct(probBothNaturalN(pUp1, pUp2, pity)) + ')</span>') : '') +
          '</div>' +
        '</div>';
        expHtml += '</div>';
      }
    }
    expHtml += '</div>';
    body.innerHTML = expHtml;

    // Section 3: Interactive Gacha Simulator
    var simWrap = document.createElement('div');
    simWrap.style.cssText = 'background:rgba(30,41,59,0.65);border:1px solid #334155;border-radius:8px;padding:10px 12px;display:flex;flex-direction:column;gap:8px;';
    simWrap.innerHTML =
      '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;">' +
        '<span style="font-size:12px;font-weight:700;color:#fcd34d;">' + M.simTitle + '</span>' +
        '<button id="__cgm-add-gems" style="padding:3px 8px;border-radius:5px;border:1px solid #475569;background:#1e293b;color:#cbd5e1;font-size:10.5px;cursor:pointer;">' + M.addGems + '</button>' +
      '</div>' +
      '<div id="__cgm-sim-stats" style="font-size:11px;color:#cbd5e1;background:#0f172a;padding:7px 9px;border-radius:6px;border:1px solid #1e293b;line-height:1.55;"></div>' +
      '<div style="display:flex;gap:6px;flex-wrap:wrap;">' +
        '<button id="__cgm-pull-1" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #3b82f6;background:#1d4ed8;color:#fff;font-size:11.5px;font-weight:600;cursor:pointer;">' + M.pull1 + ' (' + b.cost1 + ')</button>' +
        '<button id="__cgm-pull-10" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #8b5cf6;background:#6d28d9;color:#fff;font-size:11.5px;font-weight:600;cursor:pointer;">' + M.pull10 + ' (' + b.cost10 + ')</button>' +
        '<button id="__cgm-pull-150" style="flex:1;padding:6px 8px;border-radius:6px;border:1px solid #eab308;background:#a16207;color:#fff;font-size:11.5px;font-weight:600;cursor:pointer;">' + M.pull150 + '</button>' +
        '<button id="__cgm-reset" style="padding:6px 10px;border-radius:6px;border:1px solid #475569;background:#0f172a;color:#cbd5e1;font-size:11.5px;cursor:pointer;">' + M.reset + '</button>' +
      '</div>' +
      '<div id="__cgm-results" style="display:flex;flex-wrap:wrap;gap:5px;max-height:190px;overflow-y:auto;padding:4px 0;"></div>';
    body.appendChild(simWrap);

    var simGems = usableGems;
    var simSpent = 0;
    var simPulls = 0;
    var simGuarantee = 0; // 10-pull >=2* guarantee counter
    var simCounts = { r3: 0, off3: 0, ups: {} };
    primaryUps.forEach(function (u) { simCounts.ups[u.id] = 0; });

    function rollOne() {
      simPulls++;
      simGuarantee++;
      var isGuar = simGuarantee >= 10;
      if (isGuar) simGuarantee = 0;

      var r = Math.random();
      if (r < p3) {
        simCounts.r3++;
        // Check if UP 3*
        var acc = 0;
        for (var i = 0; i < primaryUps.length; i++) {
          if (primaryUps[i].rarity !== 3) continue;
          acc += primaryUps[i].rate;
          if (r < acc) {
            simCounts.ups[primaryUps[i].id] = (simCounts.ups[primaryUps[i].id] || 0) + 1;
            return { kind: 'up', label: upLabel(primaryUps[i]) };
          }
        }
        simCounts.off3++;
        return { kind: 'r3', label: '★3' };
      }
      if (r < p3 + p2 || isGuar) {
        return { kind: 'r2', label: '★2' };
      }
      return { kind: 'r1', label: '★1' };
    }

    var statsEl = simWrap.querySelector('#__cgm-sim-stats');
    var resEl = simWrap.querySelector('#__cgm-results');

    function renderSimStats() {
      var upSummary = primaryUps.map(function (u) {
        return '<span style="color:#f472b6;">' + upLabel(u) + ' ×' + (simCounts.ups[u.id] || 0) + '</span>';
      }).join(' · ');
      statsEl.innerHTML =
        M.remGems + '<strong style="color:#38bdf8;">' + simGems.toLocaleString() + '</strong> · ' + M.spentGems + '<strong>' + simSpent.toLocaleString() + '</strong> · ' + M.totalPulls + '<strong>' + simPulls + M.pulls + '</strong>（' + M.pityProg + (simPulls % pity) + '/' + pity + ' · ' + M.sparksDone + Math.floor(simPulls / pity) + '）<br/>' +
        M.got3 + '<strong style="color:#fde047;">' + simCounts.r3 + '</strong>（' + M.off3 + simCounts.off3 + '）' + (upSummary ? (' · ' + upSummary) : '');
    }

    function doPulls(count) {
      var cost = count === 10 ? b.cost10 : (count === 1 ? b.cost1 : Math.round((count / 10) * b.cost10));
      if (!b.isTicket && simGems < cost) {
        resEl.innerHTML = '<div style="color:#f87171;font-size:11.5px;width:100%;">' + M.shortErr + '</div>';
        return;
      }
      if (!b.isTicket) {
        simGems -= cost;
        simSpent += cost;
      }
      var batch = [];
      for (var i = 0; i < count; i++) batch.push(rollOne());
      renderSimStats();

      var html = '';
      // For 150 pulls, show summary chips + all ★3/UP highlights clearly, or all 150 compact chips
      batch.forEach(function (item) {
        var st = 'padding:3px 7px;border-radius:5px;font-size:11px;font-weight:600;';
        if (item.kind === 'up') {
          st += 'background:linear-gradient(135deg,#ec4899,#f59e0b);color:#fff;border:1px solid #fde047;box-shadow:0 0 8px rgba(245,158,11,0.55);';
        } else if (item.kind === 'r3') {
          st += 'background:rgba(234,179,8,0.22);color:#fde047;border:1px solid rgba(234,179,8,0.7);';
        } else if (item.kind === 'r2') {
          st += 'background:rgba(59,130,246,0.18);color:#93c5fd;border:1px solid rgba(59,130,246,0.45);';
        } else {
          st += 'background:rgba(30,41,59,0.9);color:#94a3b8;border:1px solid #334155;font-weight:400;';
        }
        html += '<span style="' + st + '">' + item.label + '</span>';
      });
      resEl.innerHTML = html;
    }

    renderSimStats();
    simWrap.querySelector('#__cgm-pull-1').addEventListener('click', function () { doPulls(1); });
    simWrap.querySelector('#__cgm-pull-10').addEventListener('click', function () { doPulls(10); });
    simWrap.querySelector('#__cgm-pull-150').addEventListener('click', function () { doPulls(150); });
    simWrap.querySelector('#__cgm-add-gems').addEventListener('click', function () {
      simGems += 45000;
      renderSimStats();
    });
    simWrap.querySelector('#__cgm-reset').addEventListener('click', function () {
      simGems = usableGems;
      simSpent = 0;
      simPulls = 0;
      simGuarantee = 0;
      simCounts = { r3: 0, off3: 0, ups: {} };
      primaryUps.forEach(function (u) { simCounts.ups[u.id] = 0; });
      resEl.innerHTML = '';
      renderSimStats();
    });

    backdrop.addEventListener('click', function (e) {
      if (e.target === backdrop) backdrop.remove();
    });
    head.querySelector('#__cgm-close').addEventListener('click', function () { backdrop.remove(); });
    (document.body || document.documentElement).appendChild(backdrop);
  } catch (e) {}
})();
`;
}

module.exports = { GachaHelper, buildGachaAnalysisModalScript };
