// ==UserScript==
// @name         クリステの遺宝X helper
// @namespace    local.crystal-cn
// @version      0.6.1
// @description  Automatic guarded CN detection and read-only Debug outside the game. No manual controls or layout changes.
// @match        https://games.mofushippo.com/CryWebAws/*
// @match        https://play.games.dmm.co.jp/game/charsapple_x_879635*
// @run-at       document-end
// @grant        none
// @sandbox      raw
// @license      MIT
// ==/UserScript==

/* Layout reference: focus-creative-games/il2cpp_plus, 2022-main,
 * libil2cpp/il2cpp-class-internals.h. This is a CANDIDATE wasm32 profile,
 * not a claim that the online game's HybridCLR version is already verified.
 * Require image name, self pointer, fields, type attributes and GM -> config
 * reference to agree. Writes are limited to two verified 32-bit language fields.
 */
(function (root) {
  'use strict';
  const VERSION = '0.6.1';
  const CLASS_NAMES = ['GameConfig', 'GameManager'];
  const REQUIRED = {
    GameConfig: ['serverType', 'resouceType', 'channelType', 'languageType', 'dmmPaymentType', 'dmmGameVariant', 'SSL'],
    GameManager: ['gameConfig', 'language', 'Player', 'gameUser'],
  };
  const PROFILE = { name: 8, parent: 44, self: 60, fields: 64, staticFields: 92, fieldStride: 20 };
  const pause = () => new Promise(resolve => setTimeout(resolve, 0));
  const now = () => typeof performance === 'object' ? performance.now() : Date.now();
  const isHeap = heap => ArrayBuffer.isView(heap) &&
    Object.prototype.toString.call(heap) === '[object Uint8Array]' && heap.byteOffset === 0;

  function readSingleton(getHeap, gm) {
    const heap=getHeap();
    if(!isHeap(heap))return null;
    const d=new DataView(heap.buffer);
    const valid=(p,n=4)=>Number.isInteger(p)&&p>=4&&p%4===0&&p+n<=heap.length;
    const u=p=>valid(p)?d.getUint32(p,true):0;
    const str=p=>{
      if(!p||p>=heap.length)return null;
      let s='';for(let i=0;i<160&&p+i<heap.length;i++){
        const b=heap[p+i];if(!b)return s;if(b<32||b>126)return null;s+=String.fromCharCode(b);
      }return null;
    };
    const parent=u(gm+PROFILE.parent);
    if(!valid(parent,96)||u(parent+PROFILE.self)!==parent ||
       str(u(parent+PROFILE.name))!=='SingletonMonoBase`1' || u(parent)!==u(gm) ||
       !/^HotUpdate(?:\.dll)?$/.test(str(u(u(parent)))||''))return null;
    const fields=u(parent+PROFILE.fields),base=u(parent+PROFILE.staticFields);
    if(!valid(fields,20)||!valid(base))return null;
    for(let i=0;i<128;i++){
      const at=fields+i*20;if(!valid(at,20)||u(at+8)!==parent)break;
      if(str(u(at))!=='instance')continue;
      const type=u(at+4),bits=u(type+4),offset=d.getInt32(at+12,true);
      if(!valid(type,8)||(u(at+16)>>>24)!==4||!(bits&16)||(bits&64)||
         ![18,19,21].includes((bits>>>16)&255)||offset<0||offset>4096||!valid(base+offset))return null;
      return {parent,staticFields:base,instanceAddress:base+offset,instance:u(base+offset)};
    }
    return null;
  }

  async function scanHeap(getHeap, options = {}) {
    const heap = getHeap();
    if (!isHeap(heap) || heap.length < 4096)
      throw Error('Expected an accessible, zero-offset WASM HEAPU8; no memory was changed.');
    if (heap.length > 2147483648) throw Error('Memory exceeds this probe\'s 2 GiB scan limit.');
    const buffer = heap.buffer, view = new DataView(buffer), length = heap.length;
    const words = new Uint32Array(buffer, 0, Math.floor(length/4));
    const valid = (p, n = 4) => Number.isInteger(p) && p >= 0 && n >= 0 && p + n <= length;
    const u32 = p => valid(p) ? view.getUint32(p, true) : 0;
    const i32 = p => valid(p) ? view.getInt32(p, true) : -1;
    const aligned = p => p > 0 && p % 4 === 0 && valid(p);
    const cstr = p => {
      if (!valid(p, 1) || !p) return null;
      let s = '';
      for (let i = 0; i < 160 && valid(p + i, 1); ++i) {
        const c = heap[p + i];
        if (!c) return s;
        if (c < 32 || c > 126) return null;
        s += String.fromCharCode(c);
      }
      return null;
    };
    const started = now(), chunkBytes = 8 * 1024 * 1024;
    let lastYieldTime = started, phase = 'runtime-classes';
    async function checkpoint(p) {
      options.onProgress?.({phase,percent:Math.min(100,Math.floor(100*p/length))});
      if (options.yield !== false && now() - lastYieldTime >= 12) {
        await pause(); lastYieldTime = now();
      }
      const live = getHeap();
      if (buffer.byteLength !== length || !isHeap(live) || live.buffer !== buffer || live.length !== length)
        throw Error('WASM memory grew during scan. Retry once the loading screen has finished.');
    }
    const classes = [], seen = new Set();
    function parseClass(klass) {
      if(!aligned(klass)||!valid(klass,96)||u32(klass+PROFILE.self)!==klass)return null;
      const name=cstr(u32(klass+PROFILE.name)),imageName=cstr(u32(u32(klass)));
      if(!CLASS_NAMES.includes(name)||!/^HotUpdate(?:\.dll)?$/.test(imageName||''))return null;
      const start=u32(klass+PROFILE.fields),fields={};
      if(aligned(start))for(let i=0;i<128;i++){
        const at=start+i*20;
        if(!valid(at,20)||u32(at+8)!==klass)break;
        const fieldName=cstr(u32(at)),type=u32(at+4),token=u32(at+16);
        if(!fieldName||!aligned(type)||!valid(type,8)||(token>>>24)!==4)break;
        const bits=u32(type+4);
        fields[fieldName]={offset:i32(at+12),static:!!(bits&16),literal:!!(bits&64),typeCode:(bits>>>16)&255};
      }
      return REQUIRED[name].every(f=>Object.hasOwn(fields,f))?
        {name,klass,image:imageName,fields,staticFields:u32(klass+PROFILE.staticFields)}:null;
    }
    function candidateAt(p,gm,cfgClass) {
      const ref=gm.fields.gameConfig;
      if(!aligned(p)||u32(p)!==gm.klass||ref.static||ref.offset<8||ref.offset>4096||!valid(p+ref.offset))return null;
      const cfg=u32(p+ref.offset);
      if(!aligned(cfg)||!cfgClass||cfgClass.name!=='GameConfig'||u32(cfg)!==cfgClass.klass)return null;
      const values={};
      for(const f of REQUIRED.GameConfig){
        const meta=cfgClass.fields[f];
        if(meta.static||meta.literal||meta.offset<8||meta.offset>4096||!valid(cfg+meta.offset,4))return null;
        values[f]=f==='SSL'?heap[cfg+meta.offset]:i32(cfg+meta.offset);
      }
      const lang=gm.fields.language,staticAt=gm.staticFields+lang.offset;
      if(![0,1,2,3].includes(values.languageType)||values.channelType!==10001||
         values.serverType<0||values.serverType>16||values.resouceType<0||values.resouceType>16||
         !aligned(gm.staticFields)||!lang.static||lang.literal||lang.offset<0||lang.offset>=4096||!valid(staticAt))return null;
      const current=i32(staticAt);
      return [0,1,2].includes(current)?{gameManager:p,gameConfig:cfg,
        languageTypeAddress:cfg+cfgClass.fields.languageType.offset,
        globalLanguageAddress:staticAt,configValues:values,globalLanguage:current}:null;
    }
    const reportFor=(entries,candidates,extra)=>({probeVersion:VERSION,mode:'READ_ONLY',
      profile:'candidate HybridCLR Unity2022 wasm32',elapsedMs:Math.round((now()-started)*10)/10,
      heapBytes:length,classes:entries,candidates,...extra,
      status:candidates.length===1?'ONE_VALIDATED_CANDIDATE_NOT_YET_LIVE_PROVEN':
        candidates.length?'AMBIGUOUS_DO_NOT_WRITE':'NO_MATCH_DO_NOT_WRITE'});
    const maxSelfWord = Math.floor((length - PROFILE.staticFields - 4 + PROFILE.self)/4);
    for (let chunk = 16; chunk <= maxSelfWord; chunk += chunkBytes/4) {
      const end = Math.min(maxSelfWord + 1, chunk + chunkBytes/4);
      for (let i=chunk; i<end; ++i) {
        const klass = i*4-PROFILE.self;
        if (words[i] !== klass) continue;
        const entry=parseClass(klass);
        if(!entry||seen.has(klass))continue;
        seen.add(klass);classes.push(entry);
        if(entry.name!=='GameManager'||options.fullScan)continue;
        const singleton=readSingleton(getHeap,klass);
        if(!singleton||!aligned(singleton.instance)||u32(singleton.instance)!==klass)continue;
        const cfg=parseClass(u32(u32(singleton.instance+entry.fields.gameConfig.offset)));
        const candidate=candidateAt(singleton.instance,entry,cfg);
        if(!candidate)continue;
        await checkpoint((i+1)*4);
        const report=reportFor([entry,cfg],[candidate],{singleton,scanStrategy:'singleton-early-exit',
          classScanBytes:(i-15)*4,objectScanBytes:0});
        try{validateTarget(getHeap,report);return report;}catch{/* Full scan fallback. */}
      }
      await checkpoint(end*4);
    }
    const configClasses = classes.filter(c => c.name === 'GameConfig' && !c.fields.languageType.static);
    const gmClasses = classes.filter(c => c.name === 'GameManager' && c.fields.language.static && !c.fields.gameConfig.static);
    const gmByClass = new Map(gmClasses.map(c => [c.klass, c]));
    const configByClass = new Map(configClasses.map(c => [c.klass, c]));
    const candidates = [];
    phase = 'object-references';
    for (let chunk=1; gmClasses.length && chunk < words.length-2; chunk += chunkBytes/4) {
      const end = Math.min(words.length-2,chunk+chunkBytes/4);
      const part = words.subarray(chunk,end);
      for (const gm of gmClasses) for(let hit=part.indexOf(gm.klass);hit!==-1;hit=part.indexOf(gm.klass,hit+1)) {
        const p=(chunk+hit)*4;
        const cfgClass=configByClass.get(u32(u32(p+gm.fields.gameConfig.offset)));
        const candidate=candidateAt(p,gm,cfgClass);
        if(candidate)candidates.push(candidate);
      }
      await checkpoint(end*4);
    }
    const stable = candidates.filter(c => {
      const gm = gmByClass.get(u32(c.gameManager));
      return gm && u32(c.gameManager + gm.fields.gameConfig.offset) === c.gameConfig &&
        configByClass.has(u32(c.gameConfig)) && i32(c.languageTypeAddress) === c.configValues.languageType &&
        i32(c.globalLanguageAddress) === c.globalLanguage;
    });
    await checkpoint(length);
    return reportFor(classes,stable,{scanStrategy:'full-scan',classScanBytes:length,
      objectScanBytes:gmClasses.length?length:0});
  }

  function validateTarget(getHeap, report) {
    if (!report || report.candidates?.length !== 1) throw Error('没有唯一候选，拒绝写入。');
    const c=report.candidates[0], heap=getHeap();
    if (!isHeap(heap)) throw Error('内存入口失效。');
    const d=new DataView(heap.buffer);
    const valid=(p,n=4)=>Number.isInteger(p)&&p>=4&&p+n<=heap.length;
    const u=p=>{if(!valid(p))throw Error('地址越界，拒绝写入。');return d.getUint32(p,true);};
    const str=p=>{let s='';if(!valid(p,1))return null;for(let i=0;i<160&&valid(p+i,1);i++){
      const b=heap[p+i];if(!b)return s;if(b<32||b>126)return null;s+=String.fromCharCode(b);
    }return null;};
    const clazz=name=>{
      const entries=report.classes.filter(x=>x.name===name);
      if(entries.length!==1)throw Error('类元数据不唯一。');
      const k=entries[0].klass;
      if(u(k+PROFILE.self)!==k || str(u(k+PROFILE.name))!==name || !/^HotUpdate(?:\.dll)?$/.test(str(u(u(k)))||''))
        throw Error('类或程序集已变化，请重新诊断。');
      return k;
    };
    const field=(k,name,isStatic)=>{
      const begin=u(k+PROFILE.fields);
      for(let i=0;i<128;i++){
        const p=begin+i*20;if(!valid(p,20)||u(p+8)!==k)break;
        if(str(u(p))!==name)continue;
        const bits=u(u(p+4)+4),off=d.getInt32(p+12,true),code=(bits>>>16)&255;
        if((u(p+16)>>>24)!==4 || !!(bits&16)!==isStatic || (bits&64) || off<0 || off>4096)
          throw Error('字段属性不符，拒绝写入。');
        return {offset:off,typeCode:code};
      }
      throw Error('未找到运行时字段：'+name);
    };
    const gm=clazz('GameManager'),cfg=clazz('GameConfig');
    const reference=field(gm,'gameConfig',false),local=field(cfg,'languageType',false),global=field(gm,'language',true);
    if(reference.typeCode!==18 || ![8,17].includes(local.typeCode) || ![8,17].includes(global.typeCode))
      throw Error('字段类型不符，拒绝写入。');
    if(u(c.gameManager)!==gm || u(c.gameConfig)!==cfg || u(c.gameManager+reference.offset)!==c.gameConfig)
      throw Error('对象引用已变化，请重新诊断。');
    const singleton=readSingleton(getHeap,gm),saved=report.singleton;
    if(saved&&(!singleton||['parent','staticFields','instanceAddress','instance'].some(k=>singleton[k]!==saved[k])))
      throw Error('当前单例引用已变化，请重新定位。');
    if(singleton&&singleton.instance!==c.gameManager)
      throw Error('候选不是当前单例，拒绝写入。');
    const localAt=c.gameConfig+local.offset,globalAt=u(gm+PROFILE.staticFields)+global.offset;
    if(localAt!==c.languageTypeAddress || globalAt!==c.globalLanguageAddress || localAt===globalAt || localAt%4 || globalAt%4)
      throw Error('字段地址与诊断不一致，拒绝写入。');
    const a=u(localAt),b=u(globalAt);
    if(![0,1,2,3].includes(a)||![0,1,2].includes(b))throw Error('当前值不是已知语言编号。');
    return {d,localAt,globalAt,before:[a,b]};
  }

  function setChinese(getHeap,report) {
    const t=validateTarget(getHeap,report),before=t.before;
    t.d.setInt32(t.localAt,0,true);t.d.setInt32(t.globalAt,0,true);
    if(t.d.getInt32(t.localAt,true)!==0 || t.d.getInt32(t.globalAt,true)!==0) {
      t.d.setInt32(t.localAt,before[0],true);t.d.setInt32(t.globalAt,before[1],true);
      throw Error('写后核验失败，已尝试恢复原值。');
    }
    return {before,after:[0,0]};
  }

  const GAME_ORIGIN='https://games.mofushippo.com';
  const DMM_ORIGIN='https://play.games.dmm.co.jp';
  const HELPER_NAME='クリステの遺宝X helper';
  const BRIDGE='crystal-language-debug/2';

  function createAutoChinese(getHeap,isReady,options={}) {
    const later=options.setTimer||setTimeout,cancel=options.clearTimer||clearTimeout;
    const time=options.now||Date.now,pollMs=options.pollMs??1000;
    const maxAttempts=options.maxAttempts??8,maxWaitMs=options.maxWaitMs??180000;
    let timer=null,running=false,disposed=false,readyTicks=0,attempts=0,started=time(),lastProgress=0;
    const state={version:VERSION,phase:'waiting',busy:false,values:null,heapBytes:0,scanCount:0,
      writes:0,scanStrategy:null,scanElapsedMs:null,progress:null,finishedAt:null,lastError:null};
    const emit=()=>{if(!disposed)options.onState?.({...state});};
    const schedule=ms=>{if(!disposed)timer=later(()=>{timer=null;void tick();},ms);};;
    const stopWithError=message=>{state.phase='error';state.lastError=message;};
    function retry(message){
      state.lastError=message;
      if(attempts>=maxAttempts||time()-started>=maxWaitMs){stopWithError('定位重试已停止：'+message);return;}
      state.phase='retrying';schedule(Math.min(16000,pollMs*2**attempts));
    }
    async function tick(){
      if(disposed)return;
      state.busy=true;
      try{
        if(time()-started>=maxWaitMs){stopWithError('等待游戏超时，请刷新页面后重试。');return;}
        const heap=getHeap();state.heapBytes=isHeap(heap)?heap.length:0;
        if(!isHeap(heap)||!isReady()){
          readyTicks=0;state.phase='waiting';schedule(pollMs);return;
        }
        if(++readyTicks<3){schedule(pollMs);return;}
        state.phase='scanning';state.lastError=null;state.scanCount++;attempts++;emit();
        const report=await scanHeap(getHeap,{...options.scanOptions,onProgress:p=>{
          state.progress=p;if(time()-lastProgress>=200){lastProgress=time();emit();}
        }});
        if(disposed)return;
        state.scanStrategy=report.scanStrategy;state.scanElapsedMs=report.elapsedMs;
        if(report.candidates.length===0){retry('配置尚未加载');return;}
        if(report.candidates.length!==1){stopWithError('候选不唯一，未写入。');return;}
        const target=validateTarget(getHeap,report);
        if(target.before[0]!==0||target.before[1]!==0){setChinese(getHeap,report);state.writes++;}
        state.values=[0,0];state.phase='done';state.lastError=null;state.finishedAt=time();
      }catch(e){
        if(disposed)return;
        const message=String(e.message||e);
        if(/memory grew/.test(message))retry('扫描时内存发生变化');
        else stopWithError(message);
      }finally{state.busy=false;state.progress=null;emit();}
    }
    return Object.freeze({
      start(){if(running||disposed)return;running=true;started=time();emit();schedule(pollMs);},
      status:()=>({...state}),
      dispose(){disposed=true;if(timer!==null)cancel(timer);timer=null;state.busy=false;state.phase='stopped';}
    });
  }

  function descendantWindows(win,depth=0) {
    if(depth>8)return [];
    const found=[];
    try{for(let i=0;i<win.frames.length;i++){
      const child=win.frames[i];found.push(child,...descendantWindows(child,depth+1));
    }}catch{/* A frame may disappear during navigation. */}
    return found;
  }

  function installPage(page,doc) {
    if(page.CrystalCN?.version===VERSION)return page.CrystalCN;
    if(page.CrystalCN?.status?.().busy)throw Error('旧版正在扫描，请稍后再更新。');
    page.CrystalCN?.dispose?.();
    for(const id of ['crystal-cn-toolbar','crystal-cn-layout','crystal-cn-language-switch','crystal-cn-readonly-probe'])
      doc.getElementById(id)?.remove();
    const getHeap = () => {
      const direct = page.unityInstance?.Module?.HEAPU8
        || page.gameInstance?.Module?.HEAPU8
        || page.myGameInstance?.Module?.HEAPU8
        || page.Module?.HEAPU8
        || page.__crystalCapturedUnityInstance?.Module?.HEAPU8;
      if (isHeap(direct)) return direct;
      if (page.__crystalCapturedWasmMemory && page.__crystalCapturedWasmMemory.buffer) {
        const buf = page.__crystalCapturedWasmMemory.buffer;
        if (!page.__crystalWasmHeapView || page.__crystalWasmHeapView.buffer !== buf) {
          page.__crystalWasmHeapView = new Uint8Array(buf);
        }
        if (page.__crystalWasmHeapView.length >= 16 * 1024 * 1024) {
          return page.__crystalWasmHeapView;
        }
      }
      for (const k of Object.keys(page)) {
        try {
          const v = page[k];
          if (v && typeof v === 'object') {
            if (isHeap(v.HEAPU8) && v.HEAPU8.length >= 16 * 1024 * 1024) return v.HEAPU8;
            if (v.Module && isHeap(v.Module.HEAPU8) && v.Module.HEAPU8.length >= 16 * 1024 * 1024) return v.Module.HEAPU8;
          }
        } catch (_) {}
      }
      return null;
    };
    let disposed=false;
    const send=()=>{if(!disposed&&page.top!==page)
      try{page.top.postMessage({bridge:BRIDGE,kind:'state',status:worker.status()},DMM_ORIGIN);}catch(_){}};
    const worker=createAutoChinese(getHeap,()=>!!getHeap()&&(!!doc.getElementById('unity-canvas')||!!doc.querySelector('canvas')),{onState:send});
    const receive=event=>{
      if(event.source===page.top&&event.origin===DMM_ORIGIN&&event.data?.bridge===BRIDGE&&event.data.kind==='hello')send();
    };
    const api=Object.freeze({
      version:VERSION,name:HELPER_NAME,status:worker.status,
      dispose(){disposed=true;worker.dispose();page.removeEventListener('message',receive);
        if(page.CrystalCN===api)delete page.CrystalCN;}
    });
    page.addEventListener('message',receive);page.CrystalCN=api;worker.start();
    page.console.info('['+HELPER_NAME+'] 自动中文已启动；只读 Debug：CrystalCN.status()');
    return api;
  }

  function installOuterPage(page,doc) {
    if(page.CrystalHelper?.version===VERSION)return page.CrystalHelper;
    page.CrystalHelper?.dispose?.();
    const host=doc.createElement('div');host.id='crystal-helper-outside';
    host.style.cssText='all:initial;display:block;position:relative;width:max-content;max-width:calc(100vw - 16px);margin:8px 0;z-index:2147483000;color-scheme:light;';
    const shadow=host.attachShadow({mode:'open'});
    shadow.innerHTML='<style>'+
      ':host{font:12px/1.5 system-ui,"Microsoft YaHei",sans-serif;color:#334155}*{box-sizing:border-box}[hidden]{display:none!important}'+
      'button{display:block;margin-left:auto;font:inherit;cursor:pointer;padding:4px 9px;color:#285847;background:#fff;border:1px solid #c8d8d1;border-radius:14px}'+
      'button:hover{background:#eef7f2}section{width:min(350px,calc(100vw - 16px));margin-top:6px;padding:12px;background:#fff;border:1px solid #d6dee5;border-radius:9px;box-shadow:0 3px 14px #0001}'+
      '#state{display:block;color:#64748b;overflow-wrap:anywhere}pre{font:11px/1.5 monospace;white-space:pre-wrap;overflow-wrap:anywhere;max-height:260px;overflow:auto;margin-bottom:0}'+
      '</style><button id="toggle" type="button" aria-expanded="false" aria-controls="panel">'+HELPER_NAME+'</button>'+
      '<section id="panel" aria-label="'+HELPER_NAME+' Debug" hidden><strong>Debug · 自动中文</strong>'+
      '<span id="state" role="status">等待游戏脚本连接…</span><pre id="diagnostic"></pre></section>';
    doc.body.append(host);
    const el=id=>shadow.getElementById(id);
    let engine=null,last=null,anchor=null,disposed=false,open=false,timer=null,tries=0,placementFrame=0;
    function findAnchor(){
      const frames=[...doc.querySelectorAll('iframe')];
      if(engine){
        const match=frames.find(frame=>frame.contentWindow===engine||descendantWindows(frame.contentWindow).includes(engine));
        if(match)return match;
      }
      return doc.getElementById('game_frame')||
        frames.find(frame=>{try{return new URL(frame.getAttribute('src'),doc.baseURI).origin===GAME_ORIGIN;}catch{return false;}})||null;
    }
    function place(){
      placementFrame=0;if(disposed)return;
      const next=findAnchor();if(!next)return;
      if(anchor!==next){if(anchor)resize.unobserve(anchor);anchor=next;resize.observe(anchor);}
      const game=anchor.getBoundingClientRect();
      if(host.style.position!=='absolute'){
        host.style.position='absolute';host.style.margin='0';host.style.left='0px';host.style.top='0px';
      }
      const box=host.getBoundingClientRect();
      const left=Math.max(8,Math.min(game.right-box.width,page.innerWidth-box.width-8));
      host.style.left=(parseFloat(host.style.left)||0)+left-box.left+'px';
      host.style.top=(parseFloat(host.style.top)||0)+game.bottom+8-box.top+'px';
    }
    function schedulePlace(){if(!disposed&&!placementFrame)placementFrame=page.requestAnimationFrame(place);}
    const resize=new page.ResizeObserver(schedulePlace);resize.observe(host);
    const tree=new page.MutationObserver(records=>{
      if(records.some(r=>[...r.addedNodes,...r.removedNodes].some(n=>n.nodeType===1&&(n.tagName==='IFRAME'||n.querySelector?.('iframe')))))schedulePlace();
    });
    tree.observe(doc.body,{childList:true,subtree:true});
    page.addEventListener('resize',schedulePlace);page.addEventListener('scroll',schedulePlace,true);
    function render(){
      const labels={waiting:'等待游戏配置…',scanning:'正在定位语言字段…',retrying:'配置未就绪，自动重试…',
        done:'中文字段已设置，自动检测已结束。以下为完成时的记录。',error:'自动处理已停止',stopped:'已停止'};
      el('state').textContent=last?(last.lastError||labels[last.phase]||last.phase):
        tries>=180?'未连接：请检查游戏 iframe 中的脚本是否运行。':'等待游戏脚本连接…';
      if(open)el('diagnostic').textContent=JSON.stringify(last||{connected:false,version:VERSION},null,2);
    }
    function hello(){
      for(const win of descendantWindows(page))win.postMessage({bridge:BRIDGE,kind:'hello'},GAME_ORIGIN);
    }
    function probe(){
      if(disposed||engine)return;
      hello();if(++tries<180)timer=page.setTimeout(probe,1000);render();
    }
    function receive(event){
      const data=event.data;
      if(disposed||event.origin!==GAME_ORIGIN||data?.bridge!==BRIDGE||data.kind!=='state'||
        data.status?.version!==VERSION||!descendantWindows(page).includes(event.source))return;
      engine=event.source;last=data.status;
      if(timer!==null){page.clearTimeout(timer);timer=null;}
      render();schedulePlace();
    }
    function panel(show){
      open=!!show;el('panel').hidden=!open;el('toggle').setAttribute('aria-expanded',String(open));
      if(open)hello();render();schedulePlace();
    }
    const outside=event=>{if(open&&!event.composedPath().includes(host))panel(false);};
    const escape=event=>{if(event.key==='Escape'&&open)panel(false);};
    el('toggle').addEventListener('click',()=>panel(!open));
    doc.addEventListener('pointerdown',outside,true);doc.addEventListener('keydown',escape);
    page.addEventListener('message',receive);
    const api=Object.freeze({
      version:VERSION,name:HELPER_NAME,status:()=>({connected:!!engine,game:last,panelOpen:open}),
      dispose(){disposed=true;if(timer!==null)page.clearTimeout(timer);if(placementFrame)page.cancelAnimationFrame(placementFrame);
        resize.disconnect();tree.disconnect();page.removeEventListener('message',receive);
        page.removeEventListener('resize',schedulePlace);page.removeEventListener('scroll',schedulePlace,true);
        doc.removeEventListener('pointerdown',outside,true);doc.removeEventListener('keydown',escape);
        host.remove();if(page.CrystalHelper===api)delete page.CrystalHelper;}
    });
    page.CrystalHelper=api;render();place();probe();
    return api;
  }

  if(typeof document==='undefined'&&typeof module==='object'&&module?.exports){
    module.exports={scanHeap,validateTarget,setChinese,createAutoChinese,installPage,installOuterPage};return;
  }
  if(typeof document==='undefined')return;
  const isLegacyGame=location.origin===GAME_ORIGIN&&location.pathname.startsWith('/CryWebAws/');
  const isCloudFrontGame=location.hostname.endsWith('.cloudfront.net')&&location.pathname.includes('/webgl/');
  const hasUnityCanvas=()=>!!document.getElementById('unity-canvas')||typeof root.createUnityInstance==='function';
  const game=isLegacyGame||isCloudFrontGame||(location.hostname!=='play.games.dmm.co.jp'&&location.hostname!=='osapi.games.dmm.com'&&hasUnityCanvas());
  if(!game)return;
  const boot=()=>installPage(root,document);
  if(document.body)boot();else document.addEventListener('DOMContentLoaded',boot,{once:true});
})(globalThis);