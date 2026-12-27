'use strict';

// Never send the address, page text, or provider parameters to the launcher UI.
const tips = {
  browser: [
    '登录服务拒绝了内置浏览器。请用系统浏览器打开 DMM，确认绑定邮箱并设置或重置 DMM 密码，再回到启动器用邮箱登录。',
    '内蔵ブラウザでのログインが拒否されました。通常のブラウザで DMM の登録メールとパスワードを確認し、ランチャーではメールでログインしてください。',
    'The provider rejected this embedded browser. Check your registered email and set or reset your DMM password in a regular browser. Then sign in here with your DMM email.'
  ],
  proxy: ['无法连接代理或建立隧道。请检查代理是否运行，或切换节点后重新登录。','プロキシ接続に失敗しました。接続状態を確認し、ノードを変更してください。','Proxy connection failed. Check the proxy or try another node.'],
  dns: ['无法解析登录网站域名。请检查网络和 DNS，或更换代理节点。','名前解決に失敗しました。ネットワークと DNS を確認してください。','Login host not found. Check your connection and DNS settings.'],
  network: ['登录连接超时或中断。请检查网络，使用智能代理时可暂时关闭进游戏自动断开。','接続がタイムアウトまたは中断されました。ネットワークとプロキシを確認してください。','The login connection timed out or was interrupted. Check the network and proxy.'],
  certificate: ['登录网站证书校验失败。请检查系统时间和网络，解决前不要输入密码。','証明書の検証に失敗しました。時刻と接続を確認するまでパスワードを入力しないでください。','Certificate check failed. Verify the system clock and network before entering a password.'],
  denied: ['登录请求被拒绝。请核对页面提示和账号验证状态，从 DMM 登录页重新开始。','ログインが拒否されました。認証状態を確認し、DMM からやり直してください。','Sign-in was refused. Check the provider’s verification instructions and restart from DMM.'],
  limit: ['请求过于频繁。请稍后再试，避免连续提交。','リクエストが多すぎます。しばらくお待ちください。','Too many requests. Wait before trying again.'],
  server: ['登录服务暂时出错。请稍后从 DMM 登录页重试。','一時的なサーバーエラーです。後でもう一度お試しください。','Login server error. Please retry from DMM later.']
};

function provider(url) {
  try {
    const { hostname, pathname, protocol } = new URL(url);
    if (protocol !== 'https:') return '';
    if (hostname === 'accounts.google.com') return 'Google';
    if (/(^|\.)(x|twitter)\.com$/.test(hostname)) return 'X';
    if (/^accounts\.dmm\.(co\.jp|com)$/.test(hostname) ||
        (/(^|\.)dmm\.(co\.jp|com)$/.test(hostname) && /login|oauth|authorize/i.test(pathname))) return 'DMM';
  } catch {}
  return '';
}

function classify(code) {
  if ([-130, -111, -115, -127].includes(code)) return 'proxy';
  if ([-105, -137].includes(code)) return 'dns';
  if ([-7, -100, -101, -102, -106, -118].includes(code)) return 'network';
  if (code <= -200 && code > -300) return 'certificate';
  if (code === 429) return 'limit';
  if (code === 401 || code === 403) return 'denied';
  if (code >= 500 && code < 600) return 'server';
  return '';
}

// Return just a boolean. Do not read form values, cookies or OAuth query strings.
function unsupportedBrowser() {
  if (location.hostname !== 'accounts.google.com') return false;
  return /(?:browser or app|app or browser) may not be secure|disallowed_useragent|(?:浏览器|应用|应用程序).{0,18}可能不安全|(?:瀏覽器|應用程式).{0,18}可能不安全|ブラウザまたはアプリは安全でない/i.test(document.body?.innerText || '');
}

function attachLoginHelp(wc, language) {
  const { dialog, BrowserWindow } = require('electron');
  let last = '', time = 0, generation = 0;
  const show = (site, reason, code) => {
    if (!site || !reason || wc.isDestroyed()) return;
    const key = site + reason;
    if (last === key && Date.now() - time < 30000) return;
    last = key;
    time = Date.now();
    const i = { orig: 1, en: 2 }[language()] || 0;
    const owner = wc.getOwnerBrowserWindow() || BrowserWindow.getFocusedWindow();
    const opts = { type:'warning', title:site, message:site + [' 登录提示',' ログイン',' sign-in'][i] + (code ? ' (' + code + ')' : ''), detail:tips[reason][i] };
    (owner ? dialog.showMessageBox(owner, opts) : dialog.showMessageBox(opts)).catch(() => {});
  };
  wc.on('did-create-window', win => attachLoginHelp(win.webContents, language));
  wc.on('did-fail-load', (_, code, desc, url, main) => {
    if (main) show(provider(url), classify(code), code);
  });
  wc.on('did-navigate', (_, url, status) => {
    generation++;
    show(provider(url), classify(status), status);
  });
  function inspect() {
    const stamp = ++generation;
    if (provider(wc.getURL()) !== 'Google') return;
    for (const ms of [400, 2000]) setTimeout(async () => {
      if (wc.isDestroyed() || generation !== stamp) return;
      try {
        const blocked = await wc.executeJavaScript('(' + unsupportedBrowser.toString() + ')()');
        if (blocked && stamp === generation) show('Google', 'browser');
      } catch {}
    }, ms).unref();
  }
  wc.on('did-finish-load', inspect);
  wc.on('did-navigate-in-page', (_, url, main) => { if (main) inspect(); });
}

module.exports = { attachLoginHelp, classify, provider, unsupportedBrowser };
