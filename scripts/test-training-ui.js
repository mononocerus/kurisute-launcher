'use strict';

const { app, BrowserWindow } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { DEFAULT_CONFIG } = require('../src/services/config-store');

async function test() {
  const check = (value, desc) => { if (!value) throw Error(desc); };
  const panel = document.getElementById('accounts');
  check(panel.querySelectorAll('.profile-list .profile-row').length === 2, 'account rendering');
  panel.querySelector('button').click();
  check(panel.querySelector('input').maxLength === 32, 'new profile name');
  panel.querySelector('.profile-editor button').click();
  const open = panel.querySelector('.profile-list .profile-row:last-child button');
  check(open.textContent === '新开', 'open new window');
  open.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  check(window.opened === 'second', 'open secondary profile');
  check(panel.querySelector('.profile-list .profile-row:last-child button').textContent === '前往', 'focus running profile');
  check(panel.querySelectorAll('.profile-list .profile-row:last-child button').length === 2, 'cannot delete running profile');
  const button = id => document.getElementById('training-' + id);
  const list = button('list');
  const c = { id: '600001', name: 'Test', level: 2, stars: 2, awakeningKnown: true, materials: [{id:'20810001', need: 4}] };
  const state = { ready: true, profileKey:'example', tableReady:true, inventoryReady:true,
    characters:[c,{...c,id:'600002',stars:3,name:'First'}], inventory:{'20810001':5},
    sources:{'20810001':{name:{zh:'材料'},rows:[{type:'drop',stage:{main:'1-12',cost:11,tier:2}}]}} };
  const update = () => renderGrowthDashboard({ training:state });
  update();
  button('roster').click();
  check(list.querySelector('strong').textContent === 'First', 'star sort');
  list.querySelector('button').click();
  update();
  check(window.notices.length === 1, 'deduplicate alerts');
  list.querySelectorAll('button')[1].click();
  button('plan').click();
  check(list.textContent.includes('缺 3') && list.textContent.includes('Normal 1-12'), 'shared inventory or source');
  list.querySelector('summary').click();
  state.inventory['20810001'] = 8;
  update();
  check(list.querySelector('details').open && button('plan').classList.contains('satisfied'), 'ready state');
  state.profileKey = 'second';
  update();
  check(!list.querySelector('details'), 'account isolation');
  state.profileKey = 'example';
  update();
  check(list.querySelector('details'), 'saved plan');
  check(document.getElementById('drawer').scrollWidth <= 380, 'drawer overflow');
  button('auto').click();
  check(!document.getElementById('panel-auto').classList.contains('training-open'), 'return to battle');
  if (window.failures.length) throw Error(window.failures.join(', '));
}

app.whenReady().then(async () => {
  const w = new BrowserWindow({show:false, webPreferences:{partition:'training-test'}});
  const dir = path.join(__dirname, '../src/ui');
  w.webContents.session.protocol.handle('https', request => {
    const file = path.basename(new URL(request.url).pathname);
    if (!['index.html','styles.css','renderer.js','accounts.js','training.js','i18n.js'].includes(file)) return new Response('', {status:404});
    let text = fs.readFileSync(path.join(dir, file), 'utf8');
    if (file === 'index.html') {
      const mock = { config: DEFAULT_CONFIG, ui:{appLanguage:'zh',drawerTab:'auto'}, perf:{}, cache:{}, proxy:{} };
      text = text.replace('<head>', '<head><script>window.notices=[];window.failures=[];window.onunhandledrejection=e=>failures.push(String(e.reason));window.onerror=e=>failures.push(e);window.launcherAPI={getInitialState:async()=>('+JSON.stringify(mock)+'),onStateEvent(){},getAccounts:async()=>({activeId:"game",accounts:[{id:"game",name:"Default"},{id:"second",name:"Test",running:!!window.opened}]}),switchAccount:async id=>{window.opened=id;return {ok:true}},showGameToast:async msg=>notices.push(msg)}</script>');
    }
    return new Response(text,{headers:{'Content-Type':(file.endsWith('js')?'application/javascript':file.endsWith('css')?'text/css':'text/html')+';charset=utf-8'}});
  });
  await w.loadURL('https://offline.invalid/index.html');
  await w.webContents.executeJavaScript('(' + test.toString() + ')()');
  console.log('Training panel passed');
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
