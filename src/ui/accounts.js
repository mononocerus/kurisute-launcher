'use strict';

function accountPanel(api) {
  const root = document.getElementById('accounts');
  let state, lang, busy = false, editing = false;
  api.onStateEvent('status:accounts', next => {
    if (!next?.accounts || !lang) return;
    state = next;
    if (!busy && !editing) draw();
  });
  const t = (zh, ja, en) => lang === 'en' ? en : lang === 'ja' ? ja : zh;
  function el(parent, tag, cls, label) {
    const item = document.createElement(tag);
    item.className = cls;
    if (label) item.textContent = label;
    parent.append(item);
    return item;
  }
  function button(row, text, click, cls = 'secondary-btn') {
    const b = el(row, 'button', cls, text);
    b.onclick = click;
    return b;
  }
  async function load(language) {
    lang = language;
    if (!api.getAccounts) return;
    try {
      state = await api.getAccounts();
      draw();
    } catch {
      root.textContent = t('账号列表加载失败','読み込み失敗','Unable to load profiles');
    }
  }
  function draw() {
    editing = false;
    root.classList.remove('hidden');
    root.replaceChildren();
    const header = el(root, 'div', 'row-between');
    el(header, 'strong', '', t('账号管理','アカウント','Accounts'));
    button(header, t('＋ 添加','＋ 追加','+ Add'), () => edit('create'));
    el(root, 'p', 'hint', t('每个账号独立运行，打开其他账号不会中断当前战斗。','別のアカウントを開いても現在の戦闘は続きます。','Each account runs in its own window. Your current battle continues.'));
    const list = el(root, 'div', 'profile-list');
    const ordered = [...state.accounts].sort((a,b) => Number(b.id === state.activeId) - Number(a.id === state.activeId));
    for (const a of ordered) {
      const row = el(list, 'div', 'profile-row');
      const text = el(row, 'span', 'profile-alias', a.name);
      text.title = a.name;
      if (state.activeId === a.id) el(row, 'span', 'training-ok', t('本窗口','この画面','Here'));
      else button(row, a.running ? t('前往','表示','Focus') : t('新开','開く','Open'), async () => {
        if (busy) return;
        busy = true;
        root.inert = true;
        try {
          const result = await api.switchAccount(a.id);
          if (!result.ok) throw Error(result.error);
          await load(lang);
        } catch (e) {
          editor.replaceChildren();
          el(editor, 'div', 'error-text', e.message || t('打开失败','開けません','Could not open'));
        } finally {
          busy = false;
          root.inert = false;
        }
      });
      button(row, t('备注','編集','Edit'), () => edit('rename', a));
      if (state.activeId !== a.id && !a.running) button(row, t('移除','削除','Remove'), () => edit('remove', a));
    }
    const editor = el(root, 'div', 'profile-editor');
    function edit(type, a) {
      if (busy) return;
      editing = true;
      editor.replaceChildren();
      const removing = type === 'remove';
      const naming = ['rename','create'].includes(type);
      let input;
      if (naming) {
        input = el(editor, 'input', 'mt8');
        input.type = 'text';
        input.maxLength = 32;
        input.value = a?.name || '';
        input.placeholder = t('账号备注，请勿填写密码','表示名（パスワード不要）','Label only, no password');
        input.focus();
      } else el(editor, 'strong', 'profile-target', a.name);
      if (removing) el(editor, 'p', 'hint', t(
        '清除此账号的本地登录、网页数据、缓存和成长记录。游戏角色和待练清单保留。此操作不可撤销。',
        'ログイン、サイトデータ、キャッシュ、成長履歴を削除します。ゲームと育成予定は残ります。元に戻せません。',
        'Permanently clear local login, site data, cache and growth history. Game characters and training plans remain.'));
      else if (type !== 'rename') el(editor, 'p', 'hint', t(
        '新账号将在独立窗口打开，首次使用需要登录。',
        '新しいウィンドウでログインしてください。',
        'Sign in to the new account in its own window.'));
      const bar = el(editor, 'div', 'profile-row');
      const err = el(editor, 'div', 'error-text');
      button(bar,t('取消','キャンセル','Cancel'),draw);
      const label = removing ? t('确认移除','削除する','Remove') : naming && a ? t('保存','保存','Save') : t('添加并打开','追加して開く','Add & open');
      button(bar,label,async () => {
        if (busy) return;
        const name = input?.value.trim();
        if (naming && !name) { input.focus(); return; }
        busy = true;
        root.inert = true;
        try {
          const result = await ({
            create: () => api.createAccount(name),
            rename: () => api.renameAccount(a.id, name),
            remove: () => api.removeAccount(a.id)
          })[type]();
          if (!result.ok) err.textContent = result.error;
          else await load(lang);
        } catch {
          err.textContent = t('操作失败，请重试','操作に失敗しました','Action failed. Try again.');
        }
        busy = false;
        root.inert = false;
      }, removing ? 'danger-btn' : 'primary-btn');
      editor.scrollIntoView({block:'nearest'});
    }
    const help = el(root, 'details','profile-help');
    el(help, 'summary','', t('登录遇到问题？','ログインできない場合','Sign-in help'));
    el(help, 'p','hint', t(
      'Google 拒绝内置浏览器时，请使用 DMM 注册邮箱和密码。忘记密码可在 DMM 重置。X 确认账号时请填写用户名，或选择「使用密码」。长时间无响应时请检查代理节点。',
      'Google が内蔵ブラウザを拒否した場合は DMM のメールとパスワードをご利用ください。X ではユーザー名を確認し、応答がない場合は接続を確認してください。',
      'If Google rejects this browser, use your DMM email and password or reset it on DMM. For X verification enter your username or choose Use password. If stuck, check the proxy.'));
  }
  return load;
}
