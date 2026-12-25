'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFile } = require('child_process');
const { app } = require('electron');
const { getNameGlossary } = require('./localization-patcher');

const HAS_JP_OR_CJK_RE = /[\u3040-\u30FF\u4E00-\u9FFF]/;
const HAS_KANA_RE = /[\u3040-\u309F\u30A1-\u30FA\u30FC-\u30FF]/;
const BROWSER_UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36';

function normalizeCompare(s) {
  return String(s || '')
    .replace(/[\s\u3000・･\-—_.,!！?？:：;；/／()（）【】「」『』\[\]]+/g, '')
    .toLowerCase();
}

function needsRescue(text, targetLang) {
  const t = String(text || '').trim();
  if (!t) return true;
  if (targetLang === 'en') {
    return HAS_JP_OR_CJK_RE.test(t);
  }
  return HAS_KANA_RE.test(t);
}

// Merge wrapped OCR lines that belong to the same paragraph/dialogue box
// while keeping side-by-side buttons or separate sections apart.
function mergeOcrLinesToParagraphs(lines) {
  if (!Array.isArray(lines) || lines.length === 0) return [];
  const sorted = lines
    .map(l => ({
      text: String(l.text || '').trim(),
      x: Number(l.x) || 0,
      y: Number(l.y) || 0,
      w: Number(l.w) || 0,
      h: Number(l.h) || 0
    }))
    .filter(l => l.text)
    .sort((a, b) => (Math.abs(a.y - b.y) > 0.008 ? a.y - b.y : a.x - b.x));

  const blocks = [];
  for (const line of sorted) {
    const lRight = line.x + line.w;
    const lCenterX = line.x + line.w / 2;

    let bestBlock = null;
    let bestGap = Infinity;

    for (let i = blocks.length - 1; i >= 0; i--) {
      const b = blocks[i];
      const gap = line.y - b.lastLineBottom;
      const minH = Math.min(b.lastLineH, line.h);
      const maxH = Math.max(b.lastLineH, line.h);

      // Side-by-side lines on the same row or vertically too far apart cannot merge
      if (gap < -minH * 0.25 || gap > maxH * 1.15) continue;

      const hRatio = b.avgH / Math.max(0.001, line.h);
      if (hRatio < 0.55 || hRatio > 1.8) continue;

      const bRight = b.x + b.w;
      const bCenterX = b.x + b.w / 2;
      const leftDiff = Math.abs(line.x - b.x);
      const centerDiff = Math.abs(lCenterX - bCenterX);
      const overlapW = Math.max(0, Math.min(bRight, lRight) - Math.max(b.x, line.x));
      const minW = Math.max(0.001, Math.min(b.w, line.w));

      const aligned = leftDiff <= 0.08 || centerDiff <= 0.08 || overlapW >= 0.45 * minW;
      if (!aligned) continue;

      if (Math.abs(gap) < bestGap) {
        bestGap = Math.abs(gap);
        bestBlock = b;
      }
    }

    if (bestBlock) {
      bestBlock.text += line.text;
      const newX = Math.min(bestBlock.x, line.x);
      const newY = Math.min(bestBlock.y, line.y);
      const newR = Math.max(bestBlock.x + bestBlock.w, lRight);
      const newB = Math.max(bestBlock.y + bestBlock.h, line.y + line.h);
      bestBlock.x = newX;
      bestBlock.y = newY;
      bestBlock.w = newR - newX;
      bestBlock.h = newB - newY;
      bestBlock.lastLineBottom = line.y + line.h;
      bestBlock.lastLineH = line.h;
      bestBlock.avgH = (bestBlock.avgH * bestBlock.lineCount + line.h) / (bestBlock.lineCount + 1);
      bestBlock.lineCount += 1;
    } else {
      blocks.push({
        text: line.text,
        x: line.x,
        y: line.y,
        w: line.w,
        h: line.h,
        lastLineBottom: line.y + line.h,
        lastLineH: line.h,
        avgH: line.h,
        lineCount: 1
      });
    }
  }

  return blocks.map(({ text, x, y, w, h, lineCount }) => ({ text, x, y, w, h, lineCount }));
}

class TranslatorService {
  constructor({ dataDir, configStore, localizationPatcher = null }) {
    this.configStore = configStore;
    this.localizationPatcher = localizationPatcher;
    this.memoryFile = dataDir ? path.join(dataDir, 'translation-memory.json') : null;
    this.customGlossaryFile = dataDir ? path.join(dataDir, 'custom-glossary.json') : null;
    this.bingSession = null;
    this.memory = { zh: {}, en: {} };
    this.lastShown = null; // { targetLang, originals: string[] }
    this.busy = false;
    this.nameGlossary = this._buildMergedGlossary();
    this._loadMemory();
  }

  _buildMergedGlossary() {
    const base = getNameGlossary();
    const exactEn = new Map(); // exact JP / CN / alias -> English name
    const hintTerms = [];      // { jp, cn, en }

    for (const entry of base.byTerm) {
      if (!entry.en || entry.en === '???') continue;
      if (entry.jp) exactEn.set(entry.jp, entry.en);
      if (entry.cn) exactEn.set(entry.cn, entry.en);
      hintTerms.push({ jp: entry.jp, cn: entry.cn, en: entry.en });
    }
    for (const [alias, en] of Object.entries(base.aliases || {})) {
      if (alias && en) {
        exactEn.set(alias, en);
        hintTerms.push({ jp: alias, cn: '', en });
      }
    }

    // Optional user-editable custom-glossary.json: { "日文或中文名": "English Name" }
    if (this.customGlossaryFile && fs.existsSync(this.customGlossaryFile)) {
      try {
        const custom = JSON.parse(fs.readFileSync(this.customGlossaryFile, 'utf8'));
        if (custom && typeof custom === 'object') {
          for (const [term, en] of Object.entries(custom)) {
            if (typeof term === 'string' && term.trim() && typeof en === 'string' && en.trim()) {
              exactEn.set(term.trim(), en.trim());
              hintTerms.push({ jp: term.trim(), cn: '', en: en.trim() });
            }
          }
        }
      } catch (e) {
        console.warn('[Translator] Failed to load custom-glossary.json:', e.message);
      }
    }
    return { exactEn, hintTerms };
  }

  lookupExactGlossaryName(text, targetLang) {
    if (targetLang !== 'en') return null;
    const key = String(text || '').trim();
    if (!key) return null;
    return this.nameGlossary.exactEn.get(key) || null;
  }

  findGlossaryHintsForTexts(texts) {
    if (!Array.isArray(texts) || texts.length === 0) return [];
    const combined = texts.join('\n');
    const seenEn = new Set();
    const hints = [];
    for (const item of this.nameGlossary.hintTerms) {
      if (hints.length >= 25) break;
      const jp = item.jp || '';
      const cn = item.cn || '';
      const jpMatch = jp && (jp.length >= 2 ? combined.includes(jp) : (combined.includes(jp) && /^[\u4E00-\u9FFF]$/.test(jp)));
      const cnMatch = cn && (cn.length >= 2 ? combined.includes(cn) : (combined.includes(cn) && /^[\u4E00-\u9FFF]$/.test(cn)));
      if (!jpMatch && !cnMatch) continue;
      const dedupeKey = `${jp}|${cn}|${item.en}`;
      if (seenEn.has(dedupeKey)) continue;
      seenEn.add(dedupeKey);
      const label = [jp, cn && cn !== jp ? cn : ''].filter(Boolean).join(' / ');
      hints.push(`- ${label} => ${item.en}`);
    }
    return hints;
  }

  _loadMemory() {
    if (!this.memoryFile) return;
    try {
      if (fs.existsSync(this.memoryFile)) {
        const raw = JSON.parse(fs.readFileSync(this.memoryFile, 'utf8'));
        if (raw && typeof raw === 'object') {
          this.memory.zh = (raw.zh && typeof raw.zh === 'object') ? raw.zh : {};
          this.memory.en = (raw.en && typeof raw.en === 'object') ? raw.en : {};
        }
      }
    } catch (e) {
      console.warn('[Translator] Failed to load translation-memory.json:', e.message);
    }
  }

  _saveMemory() {
    if (!this.memoryFile) return;
    try {
      fs.mkdirSync(path.dirname(this.memoryFile), { recursive: true });
      const tmp = this.memoryFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(this.memory, null, 2), 'utf8');
      fs.renameSync(tmp, this.memoryFile);
    } catch (e) {
      console.warn('[Translator] Failed to save translation-memory.json:', e.message);
    }
  }

  getMemoryStats() {
    const zhCount = Object.keys(this.memory.zh).length;
    const enCount = Object.keys(this.memory.en).length;
    return {
      zhCount,
      enCount,
      totalCount: zhCount + enCount,
      filePath: this.memoryFile || ''
    };
  }

  clearMemory() {
    this.memory = { zh: {}, en: {} };
    this.lastShown = null;
    this._saveMemory();
    return this.getMemoryStats();
  }

  rejectLastTranslation() {
    if (!this.lastShown || !Array.isArray(this.lastShown.originals) || this.lastShown.originals.length === 0) {
      return { removed: 0, stats: this.getMemoryStats() };
    }
    const lang = this.lastShown.targetLang === 'en' ? 'en' : 'zh';
    const bucket = this.memory[lang] || {};
    let removed = 0;
    for (const orig of this.lastShown.originals) {
      if (Object.prototype.hasOwnProperty.call(bucket, orig)) {
        delete bucket[orig];
        removed++;
      }
    }
    this.lastShown = null;
    this._saveMemory();
    console.log(`[Translator] Rejected & removed ${removed} entries (${lang})`);
    return { removed, stats: this.getMemoryStats() };
  }

  getOcrScriptPath() {
    if (app.isPackaged) {
      return path.join(process.resourcesPath, 'assets', 'ocr-lines.ps1');
    }
    return path.join(__dirname, '..', 'assets', 'ocr-lines.ps1');
  }

  async runOcrOnPngBuffer(pngBuffer) {
    const tmpPath = path.join(os.tmpdir(), 'kurisute-screen-ocr.png');
    fs.writeFileSync(tmpPath, pngBuffer);

    const scriptPath = this.getOcrScriptPath();
    const stdout = await new Promise((resolve, reject) => {
      execFile(
        'powershell.exe',
        ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', scriptPath, tmpPath, 'ja'],
        { timeout: 18000, maxBuffer: 4 * 1024 * 1024 },
        (err, out) => {
          if (out && out.trim()) resolve(out.trim());
          else reject(err || new Error('OCR returned empty output'));
        }
      );
    });

    const parsed = JSON.parse(stdout);
    if (parsed.error === 'NO_JA_OCR_PACK') {
      throw new Error('NO_JA_OCR_PACK');
    }
    if (parsed.error) {
      throw new Error(parsed.error);
    }

    const rawLines = Array.isArray(parsed.lines)
      ? parsed.lines
      : (parsed.lines ? [parsed.lines] : []);

    const filtered = rawLines.filter(item => {
      const t = String(item.text || '').trim();
      if (!t || !HAS_JP_OR_CJK_RE.test(t)) return false;
      const cjkChars = t.match(/[\u3040-\u30FF\u4E00-\u9FFF]/g) || [];
      if (cjkChars.length >= 2) return true;
      return cjkChars.length === 1 && t.length <= 3 && item.h >= 0.022;
    });

    return {
      width: parsed.width,
      height: parsed.height,
      lines: filtered
    };
  }

  async _getBingSession(forceRefresh = false) {
    const now = Date.now();
    if (!forceRefresh && this.bingSession && now < this.bingSession.exp) {
      return this.bingSession;
    }

    let lastErr = null;
    for (const entryUrl of ['https://www.bing.com/translator', 'https://cn.bing.com/translator']) {
      try {
        const resp = await fetch(entryUrl, {
          headers: {
            'User-Agent': BROWSER_UA,
            'Accept-Language': 'zh-CN,zh;q=0.9,en;q=0.8'
          },
          signal: AbortSignal.timeout(7000)
        });
        if (!resp.ok) throw new Error(`Bing page HTTP ${resp.status}`);
        const html = await resp.text();
        const host = new URL(resp.url).origin;
        const igMatch = html.match(/IG:"([^"]+)"/);
        const paramsMatch = html.match(/params_AbusePreventionHelper\s*=\s*\[(\d+),"([^"]+)"/);
        if (!igMatch || !paramsMatch) {
          throw new Error(`Bing token missing on ${host}`);
        }
        const cookies = (typeof resp.headers.getSetCookie === 'function' ? resp.headers.getSetCookie() : [])
          .map(c => c.split(';')[0])
          .filter(Boolean)
          .join('; ');
        this.bingSession = {
          host,
          ig: igMatch[1],
          key: paramsMatch[1],
          token: paramsMatch[2],
          cookies,
          exp: now + 8 * 60 * 1000
        };
        return this.bingSession;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Failed to initialize Bing Translator');
  }

  async _bingSingleRequest(text, targetLang, sess, srcLang = 'ja') {
    const fromLang = srcLang === 'zh' ? 'zh-Hans' : 'ja';
    const to = targetLang === 'en' ? 'en' : 'zh-Hans';
    const url = `${sess.host}/ttranslatev3?isVertical=1&&IG=${encodeURIComponent(sess.ig)}&IID=translator.5028.1`;
    const body = new URLSearchParams({
      fromLang,
      to,
      text,
      token: sess.token,
      key: sess.key,
      tryFetchingGenderDebiasedTranslations: 'true'
    });
    const resp = await fetch(url, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': BROWSER_UA,
        'Referer': `${sess.host}/translator`,
        'Origin': sess.host,
        ...(sess.cookies ? { Cookie: sess.cookies } : {})
      },
      body: body.toString(),
      signal: AbortSignal.timeout(8000)
    });
    const raw = await resp.text();
    if (!resp.ok || !raw) throw new Error(`Bing HTTP ${resp.status || 'empty'}`);
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed) || !parsed[0]?.translations?.[0]?.text) {
      throw new Error(`Bing error: ${raw.slice(0, 120)}`);
    }
    return String(parsed[0].translations[0].text);
  }

  async _translateChunkViaBing(chunkTexts, targetLang, isRetry = false, srcLang = 'ja') {
    const sess = await this._getBingSession(isRetry);
    try {
      const translatedBlock = await this._bingSingleRequest(chunkTexts.join('\n'), targetLang, sess, srcLang);
      const split = translatedBlock.split('\n');
      if (split.length === chunkTexts.length) {
        return split;
      }
    } catch (e) {
      if (!isRetry) return this._translateChunkViaBing(chunkTexts, targetLang, true, srcLang);
      throw e;
    }

    return Promise.all(chunkTexts.map(async (line) => {
      try {
        return (await this._bingSingleRequest(line, targetLang, sess, srcLang)).trim();
      } catch (_) {
        return line;
      }
    }));
  }

  async _translateViaBing(texts, targetLang, srcLang = 'ja') {
    const chunks = [];
    let cur = [];
    let curLen = 0;
    for (const t of texts) {
      if (cur.length > 0 && (curLen + t.length + 1 > 700 || cur.length >= 16)) {
        chunks.push(cur);
        cur = [];
        curLen = 0;
      }
      cur.push(t);
      curLen += t.length + 1;
    }
    if (cur.length > 0) chunks.push(cur);

    const out = [];
    for (const ch of chunks) {
      const part = await this._translateChunkViaBing(ch, targetLang, false, srcLang);
      out.push(...part);
    }
    return out;
  }

  async _googleSingleRequest(text, targetLang, srcLang = 'ja') {
    const sl = srcLang === 'zh' ? 'zh-CN' : 'ja';
    const tl = targetLang === 'en' ? 'en' : 'zh-CN';
    const endpoints = [
      `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${encodeURIComponent(text)}`,
      `https://translate.googleapis.com/translate_a/t?client=dict-chrome-ex&sl=${sl}&tl=${tl}&q=${encodeURIComponent(text)}`
    ];
    let lastErr = null;
    for (const url of endpoints) {
      try {
        const resp = await fetch(url, {
          headers: { 'User-Agent': BROWSER_UA },
          signal: AbortSignal.timeout(7000)
        });
        if (!resp.ok) throw new Error(`Google HTTP ${resp.status}`);
        const data = JSON.parse(await resp.text());
        let full = '';
        if (Array.isArray(data)) {
          if (typeof data[0] === 'string') full = data[0];
          else if (Array.isArray(data[0]) && typeof data[0][0] === 'string') full = data[0][0];
        }
        if (full) return full;
      } catch (e) {
        lastErr = e;
      }
    }
    throw lastErr || new Error('Google Translate failed');
  }

  async _translateViaGoogleDict(texts, targetLang, srcLang = 'ja') {
    const full = await this._googleSingleRequest(texts.join('\n'), targetLang, srcLang);
    const split = full.split('\n');
    if (split.length === texts.length) return split;
    return Promise.all(texts.map(async (line) => {
      try {
        return (await this._googleSingleRequest(line, targetLang, srcLang)).trim();
      } catch (_) {
        return line;
      }
    }));
  }

  async _translateViaOpenAI(texts, targetLang, aiCfg, srcLang = 'ja') {
    const baseUrl = String(aiCfg.apiUrl || '').trim().replace(/\/+$/, '');
    const endpoint = baseUrl.endsWith('/chat/completions') ? baseUrl : `${baseUrl}/chat/completions`;
    const srcLabel = srcLang === 'zh' ? 'Simplified Chinese' : 'Japanese';
    const langLabel = targetLang === 'en' ? 'natural concise English' : '自然简洁的简体中文';
    let glossarySection = '';
    if (targetLang === 'en') {
      const hints = this.findGlossaryHintsForTexts(texts);
      if (hints.length > 0) {
        glossarySection = `\nCharacter Name Glossary (use these exact English names when they appear):\n${hints.join('\n')}\n`;
      }
    }
    const prompt = `Translate each ${srcLabel} RPG game UI/banner/dialogue string in the JSON array into ${langLabel}. Fix minor OCR typos using game context if obvious.${glossarySection}Return ONLY a JSON array of translated strings of the exact same length, preserving order.\n${JSON.stringify(texts)}`;

    const headers = { 'Content-Type': 'application/json' };
    if (aiCfg.apiKey && aiCfg.apiKey.trim()) {
      headers['Authorization'] = `Bearer ${aiCfg.apiKey.trim()}`;
    }

    const resp = await fetch(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify({
        model: aiCfg.model || 'deepseek-chat',
        temperature: 0.2,
        messages: [
          { role: 'system', content: `You are a professional ${srcLabel} game localization translator. Output valid JSON array only.` },
          { role: 'user', content: prompt }
        ]
      }),
      signal: AbortSignal.timeout(25000)
    });
    if (!resp.ok) {
      throw new Error(`AI API HTTP ${resp.status}`);
    }
    const parsed = JSON.parse(await resp.text());
    const content = String(parsed?.choices?.[0]?.message?.content || '').trim();
    const jsonMatch = content.match(/\[[\s\S]*\]/);
    if (!jsonMatch) throw new Error('AI API did not return a JSON array');
    const arr = JSON.parse(jsonMatch[0]);
    if (!Array.isArray(arr) || arr.length !== texts.length) {
      throw new Error('AI API returned mismatched array length');
    }
    return arr.map(x => String(x || ''));
  }

  async translateBatch(rawItems, targetLang) {
    const lang = targetLang === 'en' ? 'en' : 'zh';
    const bucket = this.memory[lang];
    const items = rawItems.map(it => typeof it === 'string'
      ? { key: it, text: it, srcLang: 'ja' }
      : { key: it.key || it.text, text: it.text, srcLang: it.srcLang === 'zh' ? 'zh' : 'ja' }
    );
    const out = new Array(items.length);
    const groups = { ja: [], zh: [] };
    let cachedCount = 0;

    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      if (Object.prototype.hasOwnProperty.call(bucket, it.key)) {
        out[i] = bucket[it.key];
        cachedCount++;
      } else {
        const glossaryHit = this.lookupExactGlossaryName(it.text, lang) || this.lookupExactGlossaryName(it.key, lang);
        if (glossaryHit) {
          out[i] = glossaryHit;
          cachedCount++;
        } else {
          groups[it.srcLang].push({ idx: i, key: it.key, text: it.text, srcLang: it.srcLang });
        }
      }
    }

    const tCfg = (this.configStore.get().translator) || {};
    let newCount = 0;

    for (const srcLang of ['ja', 'zh']) {
      const group = groups[srcLang];
      if (group.length === 0) continue;
      newCount += group.length;
      const missingTexts = group.map(g => g.text);
      let translated = null;
      let usedEngine = 'bing';

      if (tCfg.engine === 'openai' && tCfg.apiUrl) {
        usedEngine = 'openai';
        translated = await this._translateViaOpenAI(missingTexts, lang, tCfg, srcLang);
      } else {
        try {
          translated = await this._translateViaBing(missingTexts, lang, srcLang);
          console.log(`[Translator] Bing OK (${missingTexts.length} new [${srcLang}->${lang}], ${cachedCount} cached)`);
        } catch (bingErr) {
          usedEngine = 'google';
          console.warn('[Translator] Bing failed, falling back to Google:', bingErr.message);
          translated = await this._translateViaGoogleDict(missingTexts, lang, srcLang);
          console.log(`[Translator] Google fallback OK (${missingTexts.length} new [${srcLang}->${lang}], ${cachedCount} cached)`);
        }
      }

      if (usedEngine !== 'openai') {
        const stragglers = [];
        for (let j = 0; j < missingTexts.length; j++) {
          if (needsRescue(translated[j], lang)) stragglers.push(j);
        }
        if (stragglers.length > 0) {
          await Promise.all(stragglers.map(async (j) => {
            try {
              const rescued = usedEngine === 'bing'
                ? await this._googleSingleRequest(missingTexts[j], lang, srcLang)
                : await this._bingSingleRequest(missingTexts[j], lang, await this._getBingSession(false), srcLang);
              if (rescued && rescued.trim() && !needsRescue(rescued, lang)) {
                translated[j] = rescued.trim();
              }
            } catch (_) {}
          }));
        }
      }

      for (let j = 0; j < group.length; j++) {
        const g = group[j];
        const res = String(translated[j] || g.text).trim();
        out[g.idx] = res;
        bucket[g.key] = res;
      }
    }

    if (newCount > 0) {
      this._saveMemory();
    } else {
      console.log(`[Translator] 100% cache hit (${cachedCount} blocks -> ${lang})`);
    }

    return { results: out, cachedCount, newCount };
  }

  async translateGameScreen(gameView, targetLang, { imageOnly = false } = {}) {
    if (this.busy) throw new Error('BUSY');
    if (!gameView) throw new Error('Game view not ready');
    this.busy = true;
    try {
      const t0 = Date.now();
      const img = await gameView.webContents.capturePage();
      if (img.isEmpty()) throw new Error('Empty screenshot');
      const ocr = await this.runOcrOnPngBuffer(img.toPNG());
      if (ocr.lines.length === 0) {
        this.lastShown = null;
        return { items: [], count: 0, cachedCount: 0, newCount: 0 };
      }

      const blocks = mergeOcrLinesToParagraphs(ocr.lines);
      if (this.localizationPatcher) {
        await this.localizationPatcher.ensureLiveLanguageIndex().catch(() => {});
      }

      let matchedCount = 0;
      const batchInput = blocks.map(b => {
        const match = this.localizationPatcher ? this.localizationPatcher.matchOfficialText(b.text) : { matched: false };
        if (match.matched) {
          matchedCount++;
          const useNativeCn = targetLang === 'en' && match.cn && !HAS_KANA_RE.test(match.cn);
          return {
            key: match.jp,
            text: useNativeCn ? match.cn : match.jp,
            srcLang: useNativeCn ? 'zh' : 'ja',
            officialMatched: true
          };
        }
        return {
          key: b.text,
          text: b.text,
          srcLang: 'ja',
          officialMatched: false
        };
      });

      console.log(`[Translator] OCR ${ocr.lines.length} lines -> ${blocks.length} blocks (${matchedCount} official matches) in ${Date.now() - t0}ms (imageOnly=${imageOnly})`);

      const { results: translatedTexts, cachedCount, newCount } = await this.translateBatch(batchInput, targetLang);

      const items = [];
      const shownOriginals = [];
      for (let i = 0; i < blocks.length; i++) {
        const b = blocks[i];
        const meta = batchInput[i];
        const tr = translatedTexts[i] || meta.text;
        if (imageOnly && targetLang === 'zh') {
          const hasKana = HAS_KANA_RE.test(b.text);
          if (!hasKana && !meta.officialMatched && normalizeCompare(tr) === normalizeCompare(b.text)) {
            continue;
          }
        }
        items.push({
          translated: tr,
          x: b.x,
          y: b.y,
          w: b.w,
          h: b.h,
          lineCount: b.lineCount
        });
        shownOriginals.push(meta.key);
      }

      this.lastShown = items.length > 0
        ? { targetLang: targetLang === 'en' ? 'en' : 'zh', originals: shownOriginals }
        : null;

      return {
        items,
        count: items.length,
        cachedCount,
        newCount,
        matchedCount,
        memoryStats: this.getMemoryStats()
      };
    } finally {
      this.busy = false;
    }
  }
}

module.exports = { TranslatorService, mergeOcrLinesToParagraphs };
