'use strict';

// All amounts are for the remaining awakening steps. A shared stack is counted only once.
function trainingTotals(characters, data) {
  const totals = new Map();
  let complete = !!(data.tableReady && data.inventoryReady && characters.length);
  for (const c of characters) {
    if (!c.awakeningKnown || (!c.awakened && !c.materials?.length)) {
      complete = false;
      continue;
    }
    for (const m of c.materials) totals.set(m.id, (totals.get(m.id) || 0) + m.need);
  }
  const items = Array.from(totals, ([id, need]) => {
    const stock = data.inventory?.[id];
    const have = data.inventoryReady ? (stock === undefined ? 0 : stock) : null;
    if (!Number.isFinite(have)) complete = false;
    return { id, need, have, missing: Number.isFinite(have) ? Math.max(0, need - have) : null };
  }).sort((a, b) => Number(b.missing > 0) - Number(a.missing > 0) || b.id.localeCompare(a.id));
  return { items, complete, ready: complete && items.length > 0 && items.every(i => i.missing === 0) };
}

function createTrainingPanel(notify) {
  const $ = id => document.getElementById('training-' + id);
  const list = $('list'), search = $('search');
  let mode = 'auto', data = {}, lang = 'zh', profile = null, selected = new Set();
  let previousReady = new Set(), allReady = false;
  const tr = (zh, ja, en) => lang === 'zh' ? zh : lang === 'ja' ? ja : en;
  const title = t => t?.[lang] || t?.zh || '';
  const name = c => (lang !== 'zh' && c.ja) || c.name || c.id;
  const fmt = x => Number.isFinite(x) ? x.toLocaleString() : '—';
  const count = () => (data.characters || []).filter(c => selected.has(c.id));
  const readyText = () => tr('觉醒材料已齐', '覚醒素材が揃いました', 'Awakening materials ready');
  function add(parent, tag, cls, text) {
    const el = document.createElement(tag);
    el.className = cls;
    if (text !== undefined) el.textContent = text;
    parent.appendChild(el);
    return el;
  }

  function updateLabels() {
    $('auto').textContent = tr('战斗辅助', '戦闘補助', 'Battle');
    $('roster').textContent = tr('我的角色', '所持キャラ', 'Roster') + ' ' + (data.characters?.length || 0);
    $('plan').textContent = tr('待练', '育成予定', 'Plan') + ' ' + count().length;
    search.placeholder = tr('搜索角色名或称号', 'キャラ名・称号を検索', 'Search by name or title');
  }

  function checkReady() {
    const team = count(), total = trainingTotals(team, data);
    const ready = team.filter(c => trainingTotals([c], data).ready);
    const fresh = ready.filter(c => !previousReady.has(c.id));
    if (total.ready && !allReady) notify(tr('待练清单', '育成予定', 'Training plan') + ' · ' + readyText(), 4500);
    else if (!total.ready && fresh.length) notify(fresh.map(name).join('、') + ' · ' + readyText(), 4500);
    allReady = total.ready;
    previousReady = new Set(ready.map(c => c.id));
    $('plan').classList.toggle('satisfied', total.ready);
    updateLabels();
  }

  function toggle(c) {
    if (selected.has(c.id)) selected.delete(c.id);
    else selected.add(c.id);
    if (profile) {
      try { localStorage.setItem('training.v1.' + profile, JSON.stringify([...selected])); }
      catch (_) { notify(tr('清单仅本次有效', '今回のみ有効', 'Plan saved for this session only')); }
    }
    checkReady();
    draw();
  }

  function card(c) {
    const el = add(list, 'div', 'training-char');
    const left = add(el, 'div', 'training-info');
    add(left, 'strong', '', name(c));
    const sub = add(left, 'div', 'training-meta');
    add(sub, 'span', 'training-stars', c.stars ? '★'.repeat(Math.min(6, c.stars)) : '☆');
    if (c.level) add(sub, 'span', '', 'Lv.' + c.level);
    if (c.awakened) add(sub, 'span', 'training-ok', tr('已满觉', '覚醒済み', 'Maxed'));
    else if (!c.awakeningKnown) add(sub, 'span', '', tr('觉醒数据不全', '覚醒データ不足', 'Incomplete'));
    else {
      const levels = (c.skills || []).map(s => s.level + '/' + s.max).join(' · ');
      add(sub, 'span', '', tr('觉醒 ', '覚醒 ', 'Awakening ') + levels);
      if (previousReady.has(c.id)) add(sub, 'span', 'training-ok', readyText());
    }
    const picked = selected.has(c.id);
    const btn = add(el, 'button', 'seg-btn' + (picked ? ' picked' : ''),
      picked ? tr('移除', '外す', 'Remove') : tr('＋ 待练', '＋ 追加', '+ Plan'));
    btn.disabled = !picked && !!c.awakened;
    btn.onclick = () => toggle(c);
  }

  function sourceText(row) {
    const s = row.stage;
    const tier = ['', 'Easy', 'Normal', 'Hard'][s.tier] || '';
    const event = title(row.eventName);
    let stage = event;
    if (row.type === 'shop') {
      return tr('兑换', '交換', 'Exchange') + ' · ' + event + ' · ' + title(row.token) + ' × ' + fmt(row.price) + ' → ' + row.qty;
    }
    if (s.main) stage = tr('主线', 'メイン', 'Main') + ' ' + tier + ' ' + s.main;
    else if (s.tower) stage = tr('爬塔', 'タワー', 'Tower') + ' ' + s.tower + 'F';
    else if (s.resource) stage = tr('金币关卡', 'ゴールド', 'Gold') + ' ' + s.num;
    else if (s.story) stage += ' · Easy 1-' + s.num + tr(' 后剧情', ' 後の物語', ' story');
    else stage += ' · ' + tier + ' ' + s.tier + '-' + s.num;
    if (row.type === 'first') return stage + tr(' · 首通仅限 1 次，获得 ', ' · 初回のみ、獲得数 ', ' · First clear only, grants ') + row.qty + tr(' 个', '個', ' items');
    return stage + ' · ' + s.cost + tr(' 体力', ' スタミナ', ' stamina');
  }

  function material(i) {
    const info = data.sources?.[i.id];
    const details = add(list, 'details', 'training-material');
    details.dataset.item = i.id;
    const summary = add(details, 'summary', '');
    const grade = i.id.startsWith('208') ? ['','Ⅰ','Ⅱ','Ⅲ'][Number(i.id[3])] : '';
    add(summary, 'strong', '', (title(info?.name) || i.id) + grade);
    const missing = i.missing === null ? '—' : i.missing ? tr('缺 ', '不足 ', 'Need ') + fmt(i.missing) : tr('已齐', '充足', 'Ready');
    add(summary, 'b', i.missing === 0 ? 'training-ok' : 'training-short', missing);
    add(summary, 'small', '', fmt(i.have) + ' / ' + fmt(i.need));
    const rows = info?.rows || [];
    if (!rows.length) add(details, 'p', '', tr('当前表中未找到可用来源', '入手先未確認', 'No active sources found'));
    for (const row of rows) add(details, 'p', 'training-' + row.type, sourceText(row));
    if (i.missing && rows.length) add(summary, 'span', 'training-best', sourceText(rows[0]));
  }

  function draw() {
    const opened = new Set([...list.querySelectorAll('details[open]')].map(el => el.dataset.item));
    list.replaceChildren();
    if (mode === 'auto') return;
    const hint = text => add(list, 'p', 'hint', text);
    if (data.error) return hint(tr('解析失败，请刷新游戏', '再読み込みしてください', 'Unable to read data. Reload the game.'));
    if (!data.ready) return hint(tr('等待登录同步角色与背包…', 'ログイン情報を待っています…', 'Waiting for login data…'));
    if (!data.tableReady) hint(tr('等待游戏加载材料表', '素材情報を待っています', 'Waiting for game tables'));
    if (mode === 'roster') {
      const q = search.value.trim().toLowerCase();
      const chars = data.characters.filter(c => [c.name, c.ja, c.id].some(s => s?.toLowerCase().includes(q)));
      chars.sort((a,b) => b.stars - a.stars || b.level - a.level || a.id.localeCompare(b.id));
      chars.forEach(card);
      if (!chars.length) hint(tr('没有匹配角色', '該当なし', 'No matches'));
      return;
    }
    const team = count();
    if (!team.length) return hint(tr('在「我的角色」中点 ＋ 待练，查看觉醒材料缺口。', '所持キャラから追加してください。', 'Add characters from Roster to see missing materials.'));
    const total = trainingTotals(team, data);
    const header = add(list, 'div', 'training-summary');
    add(header, 'strong', '', total.ready ? readyText() : tr('技能觉醒', 'スキル覚醒', 'Skill awakening'));
    add(header, 'span', '', total.items.filter(i => !i.missing && i.missing !== null).length + ' / ' + total.items.length + tr(' 种已齐', ' 種充足', ' ready'));
    hint(tr('合计全部剩余阶段，含未解锁技能。库存 / 需求，点材料展开来源。', '未解放を含む全残り段階。所持 / 必要。タップで入手先を表示。', 'All remaining steps including locked skills. Owned / required. Expand to see sources.'));
    if (!total.complete) hint(tr('同步不完整，仅统计已确认的需求。', '確認済みの必要数のみ表示。', 'Incomplete data. Only confirmed requirements are shown.'));
    team.forEach(card);
    if (total.items.length) {
      hint(tr('按每点体力预期掉落排序。登录同步首通进度，兑换请核对限购。', 'スタミナ効率順。初回報酬と交換上限はゲーム内で確認。', 'Ranked by yield per stamina. Check first clears and shop limits in game.'));
      total.items.forEach(material);
      for (const el of list.querySelectorAll('details')) el.open = opened.has(el.dataset.item);
    }
  }

  for (const tab of ['auto', 'roster', 'plan']) {
    $(tab).onclick = () => {
      mode = tab;
      document.getElementById('panel-auto').classList.toggle('training-open', mode !== 'auto');
      for (const id of ['auto','roster','plan']) $(id).classList.toggle('active', mode === id);
      $('content').classList.toggle('hidden', mode === 'auto');
      search.classList.toggle('hidden', mode !== 'roster');
      document.getElementById('drawer').scrollTop = 0;
      draw();
    };
  }
  search.oninput = draw;
  return {
    update(next, language) {
      data = next || {};
      lang = language;
      if (profile !== data.profileKey) {
        profile = data.profileKey;
        selected = new Set();
        previousReady.clear();
        allReady = false;
        if (profile) {
          try { selected = new Set(JSON.parse(localStorage.getItem('training.v1.' + profile) || '[]')); }
          catch (_) { /* malformed local preference */ }
        }
      }
      checkReady();
      draw();
    }
  };
}
