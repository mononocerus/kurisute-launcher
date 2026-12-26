'use strict';

const fs = require('fs');
const path = require('path');

/**
 * Live Quest Progress Overlay Helper.
 * - Parses the official `Quest` master table, `Item` master table, and CN Language strings directly
 *   from the local game `table` bundle (auto-updates when the game updates).
 * - Uses exact `Quest.Type`: 1=每日, 2=每周, 3=活动 (excludes 4=成就 and 5=等级里程碑).
 * - Displays exact reward item names & quantities from `AwardItemId` / `AwardNumber`.
 * - Parses lossless MsgId=1024 (login snapshot) & 1025/1026/1068 updates.
 * - Tabs: 每日 | 每周 | 活动 | 未完成 (excluding achievements).
 */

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

function isQuestIdBuf(buf) {
  if (!buf || buf.length !== 8) return false;
  for (let i = 0; i < 8; i++) if (buf[i] < 48 || buf[i] > 57) return false;
  return true;
}

function extractQuestsFromProto(buf, depth = 0, out = new Map()) {
  if (!buf || buf.length < 10 || depth > 5) return out;
  const fields = decodeProtoFields(buf);
  let id = null;
  let cur = 0;
  let target = 0;
  let state = 0; // 0 = in progress, 1 = claimable, 2 = claimed

  for (const f of fields) {
    if (f.fn === 1 && f.wt === 2 && isQuestIdBuf(f.buf)) {
      id = f.buf.toString('ascii');
    } else if (f.fn === 3 && f.wt === 0) {
      cur = f.val;
    } else if (f.fn === 4 && f.wt === 0) {
      target = f.val;
    } else if (f.fn === 5 && f.wt === 0) {
      state = f.val;
    }
  }

  if (id && target > 0) {
    out.set(id, { id, cur, target, state });
    return out;
  }

  for (const f of fields) {
    if (f.wt === 2 && f.buf && f.buf.length >= 10) {
      extractQuestsFromProto(f.buf, depth + 1, out);
    }
  }
  return out;
}

function readTableCell(buf, pos) {
  let len = 0, shift = 0;
  while (pos < buf.length) {
    const x = buf[pos++];
    len |= (x & 0x7f) << shift;
    if (!(x & 0x80)) break;
    shift += 7;
  }
  const s = buf.subarray(pos, pos + len).toString('utf8');
  pos += len;
  if (buf[pos] === 0) pos++;
  return [s, pos];
}

function loadQuestMetadataFromTable(dataDir) {
  const questsMeta = new Map(); // questId -> { type, pre, desc, rewards: [{ name, count }] }
  const itemNames = new Map();  // itemId -> CN name
  try {
    const dir = path.join(dataDir, 'patched-bundles');
    if (!fs.existsSync(dir)) return { questsMeta, itemNames };
    const files = fs.readdirSync(dir).filter((f) => /-table-(sc|tw)-.*\.bundle$/i.test(f));
    if (!files.length) return { questsMeta, itemNames };
    const buf = fs.readFileSync(path.join(dir, files[0]));
    const raw = buf.toString('utf8');

    // 1. Load official CN & JA quest descriptions from Language table
    const langDescsZh = new Map();
    const langDescsJa = new Map();
    const qDescRe = /Quest_(\d{8})_Desc\x00{3}[^\x00]([^\x00]{2,140})\x00[^\x00]([^\x00]{0,180})\x00/g;
    let m;
    while ((m = qDescRe.exec(raw)) !== null) {
      if (!langDescsZh.has(m[1])) langDescsZh.set(m[1], m[2].trim());
      if (m[3] && m[3].trim() && !langDescsJa.has(m[1])) langDescsJa.set(m[1], m[3].trim());
    }

    // 2. Load official CN & JA item names from Language table (Item_XXXXXXXX_Name -> CN & JA)
    const itemNameByKeyZh = new Map();
    const itemNameByKeyJa = new Map();
    const iNameRe = /(Item_\d{8}_Name)\x00{3}[^\x00]([^\x00]{1,80})\x00[^\x00]([^\x00]{0,100})\x00/g;
    while ((m = iNameRe.exec(raw)) !== null) {
      if (!itemNameByKeyZh.has(m[1])) {
        const clean = m[2].trim().replace(/[（(][A-Za-z0-9\s\-_]+[）)]/g, '').trim();
        itemNameByKeyZh.set(m[1], clean || m[2].trim());
      }
      if (m[3] && m[3].trim() && !itemNameByKeyJa.has(m[1])) {
        itemNameByKeyJa.set(m[1], m[3].trim());
      }
    }

    // 3. Map Item ID -> Item_XXXXXXXX_Name via Item master table
    const itemNamesJa = new Map();
    const itemAliasRe = /\x08(\d{8})\x00(?:\x08\d{8}\x00|\x00\x00)\x12(Item_\d{8}_Name)\x00/g;
    while ((m = itemAliasRe.exec(raw)) !== null) {
      const nameZh = itemNameByKeyZh.get(m[2]);
      const nameJa = itemNameByKeyJa.get(m[2]) || nameZh;
      if (nameZh && !itemNames.has(m[1])) itemNames.set(m[1], nameZh);
      if (nameJa && !itemNamesJa.has(m[1])) itemNamesJa.set(m[1], nameJa);
    }
    for (const [k, nameZh] of itemNameByKeyZh.entries()) {
      const idMatch = k.match(/^Item_(\d{8})_Name$/);
      if (idMatch) {
        if (!itemNames.has(idMatch[1])) itemNames.set(idMatch[1], nameZh);
        if (!itemNamesJa.has(idMatch[1])) itemNamesJa.set(idMatch[1], itemNameByKeyJa.get(k) || nameZh);
      }
    }

    // 4. Parse Quest master table (15 cells per row)
    const marker = Buffer.from('\x02ID\x00\x08PreQuest\x00\x0bDescription\x00', 'utf8');
    const startIdx = buf.indexOf(marker);
    if (startIdx !== -1) {
      let o = buf.indexOf(Buffer.from('\x0810001001\x00', 'utf8'), startIdx);
      let guard = 0;
      while (o > 0 && o < buf.length && guard < 2000) {
        const cols = [];
        let cur = o;
        for (let c = 0; c < 15; c++) {
          const [val, next] = readTableCell(buf, cur);
          cols.push(val);
          cur = next;
        }
        if (!/^\d{8}$/.test(cols[0])) break;
        const id = cols[0];
        const pre = cols[1] || '';
        const noteCn = (cols[4] || '').trim();
        const noteJp = (cols[5] || '').trim();
        const type = cols[7] || '';
        const awardIds = (cols[12] || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
        const awardNums = (cols[13] || '').split(/[;,]/).map((s) => s.trim()).filter(Boolean);
        const rewards = awardIds.map((aid, idx) => ({
          id: aid,
          name: itemNames.get(aid) || `道具#${aid}`,
          nameJa: itemNamesJa.get(aid) || itemNames.get(aid) || `アイテム#${aid}`,
          count: awardNums[idx] || '1'
        }));
        questsMeta.set(id, {
          id,
          pre,
          type,
          desc: langDescsZh.get(id) || noteCn || `任务 #${id}`,
          descJa: langDescsJa.get(id) || noteJp || langDescsZh.get(id) || noteCn || `ミッション #${id}`,
          rewards
        });
        o = cur;
        guard++;
      }
    }
  } catch (_) {}
  return { questsMeta, itemNames };
}

function mapQuestTypeToCat(type, lang = 'zh') {
  if (type === '1') return { cat: 'daily', label: lang === 'ja' ? 'デイリー' : (lang === 'en' ? 'Daily' : '每日') };
  if (type === '2') return { cat: 'weekly', label: lang === 'ja' ? 'ウィークリー' : (lang === 'en' ? 'Weekly' : '每周') };
  if (type === '3') return { cat: 'event', label: lang === 'ja' ? 'イベント' : (lang === 'en' ? 'Event' : '活动') };
  return null; // Type 4 (成就) & Type 5 (等级里程碑) excluded
}

class QuestHelper {
  constructor({ dataDir }) {
    this.dataDir = dataDir;
    const loaded = loadQuestMetadataFromTable(dataDir);
    this.questsMeta = loaded.questsMeta;
    this.quests = new Map(); // questId -> { id, cur, target, state }
  }

  onProtoPacket(msgId, base64Body) {
    if ((msgId !== 1024 && msgId !== 1025 && msgId !== 1026 && msgId !== 1068) || !base64Body) return;
    try {
      const buf = Buffer.from(base64Body, 'base64');
      const parsed = extractQuestsFromProto(buf);
      if (msgId === 1024 && parsed.size) this.quests.clear();
      for (const [id, q] of parsed.entries()) {
        this.quests.set(id, q);
      }
    } catch (_) {}
  }

  getOverlayPayload(lang = 'zh') {
    if (this.questsMeta.size === 0) {
      const loaded = loadQuestMetadataFromTable(this.dataDir);
      this.questsMeta = loaded.questsMeta;
    }
    const items = [];
    for (const q of this.quests.values()) {
      if (q.state === 2) continue; // Hide already claimed quests
      const meta = this.questsMeta.get(q.id);
      if (!meta) continue;
      const mapped = mapQuestTypeToCat(meta.type, lang);
      if (!mapped) continue; // Exclude achievements (type 4) & level milestones (type 5)

      // If this quest is chained after a PreQuest that is not yet claimed, hide it until unlocked
      if (meta.pre && this.quests.has(meta.pre)) {
        const preState = this.quests.get(meta.pre);
        if (preState && preState.state !== 2) continue;
      }

      const claimable = q.state === 1 || q.cur >= q.target;
      items.push({
        id: q.id,
        cat: mapped.cat,
        catLabel: mapped.label,
        desc: lang === 'ja' ? (meta.descJa || meta.desc) : meta.desc,
        rewards: (meta.rewards || []).map((r) => ({
          id: r.id,
          name: lang === 'ja' ? (r.nameJa || r.name) : r.name,
          count: r.count
        })),
        cur: q.cur,
        target: q.target,
        claimable
      });
    }
    // Claimable first, then daily -> weekly -> event, then by ID
    const catOrder = { daily: 0, weekly: 1, event: 2 };
    items.sort((a, b) => {
      if (a.claimable !== b.claimable) return a.claimable ? -1 : 1;
      const co = (catOrder[a.cat] ?? 9) - (catOrder[b.cat] ?? 9);
      return co !== 0 ? co : a.id.localeCompare(b.id);
    });
    return {
      lang,
      totalKnown: this.quests.size,
      items
    };
  }
}

function buildQuestOverlayScript(payload, lang = 'zh') {
  const txt = lang === 'ja' ? {
    title: '📋 ミッション一覧',
    daily: 'デイリー',
    weekly: 'ウィークリー',
    event: 'イベント',
    unfinished: '未達成',
    claimable: '受取可',
    allDone: 'この分類はすべて達成済みです',
    loadHint: 'ゲームにログインするとミッションを読み込みます'
  } : (lang === 'en' ? {
    title: '📋 Quest List',
    daily: 'Daily',
    weekly: 'Weekly',
    event: 'Event',
    unfinished: 'Active',
    claimable: 'Claim',
    allDone: 'All quests completed in this tab',
    loadHint: 'Log in to the game first to load quests'
  } : {
    title: '📋 任务清单',
    daily: '每日',
    weekly: '每周',
    event: '活动',
    unfinished: '未完成',
    claimable: '可领取',
    allDone: '该分类下已全部完成',
    loadHint: '请先进入游戏加载任务数据'
  });
  const dataJson = JSON.stringify({ ...(payload || { totalKnown: 0, items: [] }), txt });
  return `
(function () {
  try {
    var existing = document.getElementById('__crystal-quest-helper');
    if (existing) { existing.remove(); return; }
    var data = ${dataJson};
    var txt = data.txt || {};
    var root = document.createElement('div');
    root.id = '__crystal-quest-helper';
    root.style.cssText =
      'position:fixed;left:12px;top:12px;z-index:2147483647;width:360px;max-height:80vh;' +
      'display:flex;flex-direction:column;background:rgba(13,17,26,0.95);color:#f1f5f9;' +
      'border:1px solid rgba(96,165,250,0.55);border-radius:10px;box-shadow:0 8px 28px rgba(0,0,0,0.65);' +
      'font-family:"Microsoft YaHei",system-ui,sans-serif;font-size:12px;overflow:hidden;';

    var head = document.createElement('div');
    head.style.cssText =
      'display:flex;align-items:center;justify-content:space-between;padding:8px 10px;' +
      'background:rgba(30,41,59,0.88);border-bottom:1px solid rgba(51,65,85,0.8);cursor:move;';
    head.innerHTML = '<strong style="font-size:13px;color:#93c5fd;">' + txt.title + ' (' + data.items.length + ')</strong>' +
      '<button id="__cqh-close" style="background:none;border:none;color:#94a3b8;font-size:15px;cursor:pointer;padding:0 4px;">✕</button>';
    root.appendChild(head);

    var tabs = document.createElement('div');
    tabs.style.cssText = 'display:flex;gap:4px;padding:6px 10px;border-bottom:1px solid rgba(30,41,59,0.9);';
    var cats = [
      { key: 'daily', label: txt.daily },
      { key: 'weekly', label: txt.weekly },
      { key: 'event', label: txt.event },
      { key: 'unfinished', label: txt.unfinished }
    ];
    function getListForCat(catKey) {
      if (catKey === 'unfinished') return data.items.filter(function (x) { return !x.claimable; });
      return data.items.filter(function (x) { return x.cat === catKey; });
    }
    var activeCat = 'daily';
    if (getListForCat('daily').length === 0) {
      for (var i = 0; i < cats.length; i++) {
        if (getListForCat(cats[i].key).length > 0) { activeCat = cats[i].key; break; }
      }
    }
    var tabBtns = [];
    cats.forEach(function (c) {
      var cnt = getListForCat(c.key).length;
      var b = document.createElement('button');
      b.textContent = c.label + ' (' + cnt + ')';
      b.style.cssText = 'flex:1;padding:4px 0;border-radius:5px;border:1px solid #334155;background:#0f172a;color:#94a3b8;font-size:11px;cursor:pointer;white-space:nowrap;';
      b.addEventListener('click', function () {
        activeCat = c.key;
        renderList();
      });
      tabs.appendChild(b);
      tabBtns.push({ key: c.key, el: b });
    });
    root.appendChild(tabs);

    var body = document.createElement('div');
    body.style.cssText = 'padding:8px 10px;overflow-y:auto;flex:1;display:flex;flex-direction:column;gap:6px;';
    root.appendChild(body);

    function renderList() {
      tabBtns.forEach(function (tb) {
        var on = tb.key === activeCat;
        tb.el.style.background = on ? '#2563eb' : '#0f172a';
        tb.el.style.color = on ? '#ffffff' : '#94a3b8';
        tb.el.style.borderColor = on ? '#3b82f6' : '#334155';
      });
      var list = getListForCat(activeCat);
      if (!list.length) {
        body.innerHTML = '<div style="color:#94a3b8;font-size:11px;padding:10px 0;text-align:center;">' +
          (data.totalKnown ? txt.allDone : txt.loadHint) + '</div>';
        return;
      }
      var html = '';
      list.forEach(function (q) {
        var pct = Math.min(100, Math.round((q.cur / Math.max(1, q.target)) * 100));
        var badge = q.claimable
          ? '<span style="font-size:10px;padding:1px 5px;border-radius:4px;background:rgba(34,197,94,0.22);border:1px solid rgba(34,197,94,0.65);color:#86efac;white-space:nowrap;">' + txt.claimable + '</span>'
          : '<span style="font-size:10px;color:#cbd5e1;white-space:nowrap;">' + q.cur + ' / ' + q.target + '</span>';
        var barColor = q.claimable ? '#22c55e' : '#3b82f6';
        var catPrefix = activeCat === 'unfinished'
          ? '<span style="color:#60a5fa;margin-right:4px;">[' + q.catLabel + ']</span>'
          : '';
        var rewardHtml = '';
        if (q.rewards && q.rewards.length) {
          var parts = q.rewards.map(function (r) {
            return '<span style="color:#fcd34d;">' + r.name + ' ×' + r.count + '</span>';
          });
          rewardHtml = '<div style="font-size:10.5px;color:#94a3b8;margin-top:4px;">🎁 ' + parts.join('、') + '</div>';
        }
        html += '<div style="padding:7px 9px;border-radius:6px;background:rgba(30,41,59,0.78);border:1px solid rgba(51,65,85,0.68);">' +
          '<div style="display:flex;justify-content:space-between;align-items:flex-start;gap:6px;">' +
            '<span style="color:#f8fafc;font-size:11.5px;line-height:1.35;flex:1;">' + catPrefix + q.desc + '</span>' +
            badge +
          '</div>' +
          rewardHtml +
          '<div style="height:4px;background:#0f172a;border-radius:2px;margin-top:5px;overflow:hidden;">' +
            '<div style="height:100%;width:' + pct + '%;background:' + barColor + ';"></div>' +
          '</div>' +
        '</div>';
      });
      body.innerHTML = html;
    }
    renderList();

    var dragging = false, sx = 0, sy = 0, ox = 12, oy = 12;
    head.addEventListener('mousedown', function (e) {
      if (e.target && e.target.id === '__cqh-close') return;
      dragging = true; sx = e.clientX; sy = e.clientY;
      var r = root.getBoundingClientRect(); ox = r.left; oy = r.top;
    });
    window.addEventListener('mousemove', function (e) {
      if (!dragging) return;
      root.style.left = Math.max(4, ox + (e.clientX - sx)) + 'px';
      root.style.top = Math.max(4, oy + (e.clientY - sy)) + 'px';
    });
    window.addEventListener('mouseup', function () { dragging = false; });

    (document.body || document.documentElement).appendChild(root);
    document.getElementById('__cqh-close').addEventListener('click', function () { root.remove(); });
  } catch (e) {}
})();
`;
}

module.exports = { QuestHelper, buildQuestOverlayScript };
