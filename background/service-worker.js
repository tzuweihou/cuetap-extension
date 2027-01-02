import { DEFAULT_SETTINGS, LEGACY_STORAGE_KEYS, STORAGE_KEYS, isSiteDisabled, normalizeSiteDomain } from '../shared/constants.js';
import { createCard, getCardMastery, reviewCard, sanitizeThumbnail, sanitizeVideoUrl } from '../shared/srs.js';
import {
  alignByTranscriptMatch,
  alignByVadCorrelation,
  buildSpeechEnvelopeFromSegments,
  refineOffsetWithAcousticOnset,
  resolveCaptureStartVideoTime
} from '../shared/sync-engine.js';

const CACHE_KEY = 'cuetap_trans_cache_v1';
const FURIGANA_CACHE_KEY = 'cuetap_furigana_cache_v1';
const MAX_CACHE_ENTRIES = 600;
const MAX_SUBTITLE_FETCH_BYTES = 4 * 1024 * 1024;
const SECRET_SETTING_KEYS = new Set(['geminiApiKey', 'groqApiKey', 'openaiApiKey']);
const CONTENT_ALLOWED_SETTING_KEYS = new Set(['watchMode', 'subtitleDisplayMode', 'showTranslation']);
const ALLOWED_AI_PROVIDERS = new Set(['free', 'gemini', 'groq', 'openai', 'chrome-ai']);
const ALLOWED_THEMES = new Set(['classic', 'cinema', 'amber', 'custom', 'comic', 'high-contrast']);
const ALLOWED_WATCH_MODES = new Set(['normal', 'auto-pause', 'repeat']);
const ALLOWED_DISPLAY_MODES = new Set(['bilingual', 'blur-trans', 'orig-only', 'trans-only', 'hidden']);
const LEGACY_BLUR_WATCH_MODES = new Set(['blur-trans', 'blur-orig', 'listening']);
const OFFSCREEN_URL = 'offscreen/audio-sync.html';

const activeVideoFrameByTab = new Map();
const activeCueByTab = new Map();
const inFlightAutoSyncTabs = new Set();

function isExtensionUiSender(sender) {
  if (!sender || sender.id !== chrome.runtime.id) return false;
  const url = String(sender.url || '');
  return url.startsWith(chrome.runtime.getURL(''));
}

function sanitizeSettingsForContent(settings) {
  const safe = {};
  for (const [k, v] of Object.entries(settings || {})) {
    if (!SECRET_SETTING_KEYS.has(k)) {
      safe[k] = v;
    }
  }
  safe.hasAiConfigured = hasAiConfigured(settings || {});
  return safe;
}

function isPrivateOrLocalHost(rawHost) {
  const host = String(rawHost || '').trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return true;
  if (
    host === 'localhost' ||
    host === '0.0.0.0' ||
    host === '::1' ||
    host === '::' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal')
  ) {
    return true;
  }
  // IPv4 literal checks (127.0.0.0/8, 10.0.0.0/8, 172.16.0.0/12, 192.168.0.0/16, 169.254.0.0/16, 0.0.0.0/8, 100.64.0.0/10)
  const ipv4 = host.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4) {
    const a = Number(ipv4[1]);
    const b = Number(ipv4[2]);
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    return false;
  }
  // IPv6 private/link-local/mapped-v4 prefixes
  if (host.includes(':')) {
    if (/^(fe[89ab]|fc|fd|::ffff:127\.|::ffff:10\.|::ffff:192\.168\.|::ffff:169\.254\.)/i.test(host)) {
      return true;
    }
  }
  return false;
}

function validateOpenAiBaseUrl(rawUrl) {
  const s = String(rawUrl || 'https://api.openai.com/v1').trim();
  let u;
  try {
    u = new URL(s);
  } catch {
    throw new Error('無效的 API Base URL 格式');
  }
  if (u.username || u.password) {
    throw new Error('API Base URL 不允許包含帳號或密碼');
  }
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  if (u.protocol !== 'https:' && !(u.protocol === 'http:' && isLocal)) {
    throw new Error('API Base URL 必須使用 HTTPS（僅本機 localhost 允許 HTTP）');
  }
  return u.toString().replace(/\/+$/, '');
}

function looksLikeSubtitleContent(rawText) {
  const cleaned = String(rawText || '')
    .replace(/^\uFEFF/, '')
    .replace(/^\)\]\}'\s*/, '')
    .trimStart();
  if (cleaned.length < 12) return false;
  const head = cleaned.slice(0, 2500);
  if (head.startsWith('WEBVTT')) return true;
  if (/\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}/.test(head)) {
    return true;
  }
  if (head.includes('[Script Info]') && cleaned.includes('Dialogue:')) return true;
  if (
    head.startsWith('<') &&
    (head.includes('<transcript') || head.includes('<timedtext') || head.includes('<tt') || head.includes('<text '))
  ) {
    return true;
  }
  if (
    head.startsWith('{') &&
    (head.includes('"wireMagic"') || (cleaned.includes('"events"') && cleaned.includes('"tStartMs"')))
  ) {
    return true;
  }
  return false;
}

function isValidHexColor(val) {
  return typeof val === 'string' && /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/.test(val.trim());
}

function sanitizeSettingPatch(rawPatch, { allowSecrets = true, allowedKeys = null } = {}) {
  const clean = {};
  if (!rawPatch || typeof rawPatch !== 'object' || Array.isArray(rawPatch)) return clean;

  for (const [k, v] of Object.entries(rawPatch)) {
    if (!Object.prototype.hasOwnProperty.call(DEFAULT_SETTINGS, k)) continue;
    if (!allowSecrets && SECRET_SETTING_KEYS.has(k)) continue;
    if (allowedKeys && !allowedKeys.has(k)) continue;

    const defVal = DEFAULT_SETTINGS[k];
    if (k === 'disabledSites') {
      if (Array.isArray(v)) {
        clean[k] = [...new Set(v.slice(0, 300).map((d) => normalizeSiteDomain(d)).filter(Boolean))];
      }
      continue;
    }
    if (k === 'openaiBaseUrl') {
      if (typeof v === 'string' && v.trim()) {
        clean[k] = validateOpenAiBaseUrl(v);
      } else {
        clean[k] = DEFAULT_SETTINGS.openaiBaseUrl;
      }
      continue;
    }
    if (k === 'aiProvider') {
      if (typeof v === 'string' && ALLOWED_AI_PROVIDERS.has(v)) clean[k] = v;
      continue;
    }
    if (k === 'theme') {
      if (typeof v === 'string' && ALLOWED_THEMES.has(v)) clean[k] = v;
      continue;
    }
    if (k === 'watchMode') {
      if (typeof v === 'string' && ALLOWED_WATCH_MODES.has(v)) clean[k] = v;
      continue;
    }
    if (k === 'subtitleDisplayMode') {
      if (typeof v === 'string' && ALLOWED_DISPLAY_MODES.has(v)) clean[k] = v;
      continue;
    }
    if (k === 'customOrigColor' || k === 'customTransColor' || k === 'customBgColor') {
      if (isValidHexColor(v)) clean[k] = v.trim();
      continue;
    }
    if (typeof defVal === 'boolean') {
      if (typeof v === 'boolean') clean[k] = v;
      continue;
    }
    if (typeof defVal === 'number') {
      const n = Number(v);
      if (!Number.isFinite(n)) continue;
      if (k === 'fontSize') clean[k] = Math.max(12, Math.min(48, Math.round(n)));
      else if (k === 'translationScale') clean[k] = Math.max(0.5, Math.min(1.5, n));
      else if (k === 'subtitleLineGap') clean[k] = Math.max(0, Math.min(24, Math.round(n)));
      else if (k === 'customBgOpacity') clean[k] = Math.max(0, Math.min(95, Math.round(n)));
      else if (k === 'customBlur') clean[k] = Math.max(0, Math.min(40, Math.round(n)));
      else if (k === 'slowPlaybackRate') clean[k] = Math.max(0.25, Math.min(1.5, n));
      else clean[k] = n;
      continue;
    }
    if (typeof defVal === 'string') {
      if (typeof v === 'string') {
        clean[k] = v.trim().slice(0, SECRET_SETTING_KEYS.has(k) ? 512 : 128);
      }
    }
  }
  return clean;
}

function buildWordLevels(vocab) {
  const map = {};
  for (const c of vocab || []) {
    if (c && c.normalizedWord) {
      map[c.normalizedWord] = getCardMastery(c);
    }
  }
  return map;
}

function normalizeLoadedSettings(raw) {
  const merged = { ...DEFAULT_SETTINGS, ...(raw || {}) };
  if (LEGACY_BLUR_WATCH_MODES.has(merged.watchMode)) {
    if (!merged.subtitleDisplayMode || merged.subtitleDisplayMode === 'bilingual') {
      merged.subtitleDisplayMode = 'blur-trans';
      merged.showTranslation = true;
    }
    merged.watchMode = 'normal';
  } else if (!ALLOWED_WATCH_MODES.has(merged.watchMode)) {
    merged.watchMode = 'normal';
  }
  return merged;
}

async function getSettings() {
  const res = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, LEGACY_STORAGE_KEYS.SETTINGS]);
  if (res[STORAGE_KEYS.SETTINGS]) {
    return normalizeLoadedSettings(res[STORAGE_KEYS.SETTINGS]);
  }
  if (res[LEGACY_STORAGE_KEYS.SETTINGS]) {
    const migrated = normalizeLoadedSettings(res[LEGACY_STORAGE_KEYS.SETTINGS]);
    await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: migrated });
    return migrated;
  }
  return { ...DEFAULT_SETTINGS };
}

async function getVocab() {
  const res = await chrome.storage.local.get([STORAGE_KEYS.VOCAB, LEGACY_STORAGE_KEYS.VOCAB]);
  if (Array.isArray(res[STORAGE_KEYS.VOCAB])) {
    return res[STORAGE_KEYS.VOCAB];
  }
  if (Array.isArray(res[LEGACY_STORAGE_KEYS.VOCAB])) {
    await chrome.storage.local.set({ [STORAGE_KEYS.VOCAB]: res[LEGACY_STORAGE_KEYS.VOCAB] });
    return res[LEGACY_STORAGE_KEYS.VOCAB];
  }
  return [];
}

async function setVocab(list) {
  await chrome.storage.local.set({ [STORAGE_KEYS.VOCAB]: list });
}

let memTransCache = null;
let cachePersistTimer = null;

async function getTranslationCache() {
  if (memTransCache) return memTransCache;
  try {
    const res = await chrome.storage.session.get(CACHE_KEY);
    memTransCache = res[CACHE_KEY] || {};
    return memTransCache;
  } catch {
    memTransCache = {};
    return memTransCache;
  }
}

function flushTranslationCacheToStorage() {
  cachePersistTimer = null;
  if (!memTransCache) return;
  try {
    const keys = Object.keys(memTransCache);
    if (keys.length > MAX_CACHE_ENTRIES) {
      const trimmed = {};
      const keep = keys.slice(keys.length - Math.floor(MAX_CACHE_ENTRIES * 0.8));
      for (const k of keep) trimmed[k] = memTransCache[k];
      memTransCache = trimmed;
    }
    chrome.storage.session.set({ [CACHE_KEY]: memTransCache }).catch(() => {});
  } catch {
    // Ignore storage.session quota errors gracefully
  }
}

async function saveTranslationCache(cache) {
  memTransCache = cache;
  if (cachePersistTimer) return;
  cachePersistTimer = setTimeout(flushTranslationCacheToStorage, 600);
}

function inferExplicitSourceLang(text) {
  const s = String(text || '');
  if (/[\u3040-\u30FF]/.test(s)) return 'ja';
  if (/[\uAC00-\uD7AF]/.test(s)) return 'ko';
  if (/[\u0400-\u04FF]/.test(s)) return 'ru';
  if (/[\u0E00-\u0E7F]/.test(s)) return 'th';
  if (/[\u4E00-\u9FFF]/.test(s) && !/[a-zA-Z]{3,}/.test(s)) return 'zh-CN';
  if (/[a-zA-Z]{2,}/.test(s)) return 'en';
  return 'auto';
}

function resolveEffectiveSourceLang(text, sourceLang = 'auto', targetLang = 'zh-TW') {
  const sl = String(sourceLang || 'auto').trim();
  if (!sl || sl === 'auto') return 'auto';
  const slBase = sl.toLowerCase().split(/[-_]/)[0];
  const tlBase = String(targetLang || 'zh-TW').toLowerCase().split(/[-_]/)[0];
  if (slBase === tlBase) return 'auto';

  const s = String(text || '');
  const hasLatin = /[a-zA-Z]{2,}/.test(s);
  const hasKana = /[\u3040-\u30FF]/.test(s);
  const hasHangul = /[\uAC00-\uD7AF]/.test(s);
  const hasCjk = /[\u4E00-\u9FFF]/.test(s);
  const hasCyrillic = /[\u0400-\u04FF]/.test(s);
  const hasThai = /[\u0E00-\u0E7F]/.test(s);

  // Guard against stale manual sourceLang (e.g. left on 'ja' from anime while watching an English movie)
  if (slBase === 'ja' && !hasKana && !hasCjk && hasLatin) return 'auto';
  if (slBase === 'ko' && !hasHangul && hasLatin) return 'auto';
  if (slBase === 'zh' && !hasCjk && hasLatin) return 'auto';
  if (slBase === 'ru' && !hasCyrillic && hasLatin) return 'auto';
  if (slBase === 'th' && !hasThai && hasLatin) return 'auto';
  if ((slBase === 'en' || slBase === 'es' || slBase === 'fr' || slBase === 'de') && !hasLatin && (hasKana || hasHangul || hasCjk)) {
    return 'auto';
  }
  return sl;
}

function isUntranslatedEcho(orig, translated, targetLang = 'zh-TW') {
  if (!String(translated || '').trim()) return true;
  if (!/\p{L}/u.test(String(orig || ''))) return false;
  const norm = (str) => String(str || '').toLowerCase().replace(/[\s\p{P}\p{S}]+/gu, '');
  const nOrig = norm(orig);
  const nTrans = norm(translated);
  if (!nOrig) return false;
  if (!nTrans) return true;
  if (nOrig.length < 4) return false;
  if (nOrig !== nTrans) return false;

  const s = String(orig || '');
  const tlBase = String(targetLang || 'zh-TW').toLowerCase().split(/[-_]/)[0];
  if (tlBase === 'zh') {
    if (/[\u4E00-\u9FFF]/.test(s) && !/[a-zA-Z]{3,}/.test(s)) return false;
    return /[a-zA-Z\u3040-\u30FF\uAC00-\uD7AF\u0400-\u04FF\u0E00-\u0E7F]/.test(s);
  }
  if (tlBase === 'ja') {
    if (/[\u3040-\u30FF\u4E00-\u9FFF]/.test(s) && !/[a-zA-Z]{3,}/.test(s)) return false;
    return /[a-zA-Z\uAC00-\uD7AF\u0400-\u04FF]/.test(s);
  }
  if (tlBase === 'ko') {
    if (/[\uAC00-\uD7AF]/.test(s) && !/[a-zA-Z]{3,}/.test(s)) return false;
    return /[a-zA-Z\u3040-\u30FF\u4E00-\u9FFF\u0400-\u04FF]/.test(s);
  }
  if (tlBase === 'en') {
    return /[\u3040-\u30FF\u4E00-\u9FFF\uAC00-\uD7AF\u0400-\u04FF\u0E00-\u0E7F]/.test(s);
  }
  const words = s.trim().split(/\s+/).filter(Boolean);
  return words.length >= 3 && s.trim().length >= 14;
}

let gtxRateLimitedUntil = 0;

async function googleTranslateSingle(text, targetLang = 'zh-TW', sourceLang = 'auto', includeDict = true) {
  const sl = resolveEffectiveSourceLang(text, sourceLang, targetLang);
  const dtParams = includeDict ? 'dt=t&dt=bd' : 'dt=t';
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(targetLang)}&${dtParams}&q=${encodeURIComponent(text)}`;
  const resp = await fetchWithTimeout(url, {}, 7000);
  if (resp.status === 429) {
    gtxRateLimitedUntil = Date.now() + 5 * 60 * 1000;
    throw new Error('Translate HTTP 429');
  }
  if (!resp.ok) throw new Error(`Translate HTTP ${resp.status}`);
  const data = await resp.json();
  const translated = Array.isArray(data?.[0])
    ? data[0].map((part) => (Array.isArray(part) ? part[0] : '')).join('')
    : '';
  const detectedLang = typeof data?.[2] === 'string' ? data[2] : sl;
  const dict = Array.isArray(data?.[1])
    ? data[1].map((entry) => ({
        pos: entry[0] || '',
        terms: Array.isArray(entry[1]) ? entry[1].slice(0, 4) : []
      }))
    : [];
  return { translated: translated.trim(), detectedLang, dict };
}

async function googleTranslateAltEndpoint(text, targetLang = 'zh-TW', sourceLang = 'auto') {
  const sl = resolveEffectiveSourceLang(text, sourceLang, targetLang);
  const url = `https://clients5.google.com/translate_a/t?client=dict-chrome-ex&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(targetLang)}&q=${encodeURIComponent(text)}`;
  const resp = await fetchWithTimeout(url, {}, 7000);
  if (!resp.ok) throw new Error(`Alt Translate HTTP ${resp.status}`);
  const data = await resp.json();
  let translated = '';
  if (Array.isArray(data)) {
    if (typeof data[0] === 'string') {
      translated = data[0];
    } else if (Array.isArray(data[0]) && typeof data[0][0] === 'string') {
      translated = data[0][0];
    }
  } else if (Array.isArray(data?.sentences)) {
    translated = data.sentences.map((s) => s?.trans || '').join('');
  }
  return String(translated || '').trim();
}

async function googleTranslateAltBatch(lines, targetLang = 'zh-TW', sourceLang = 'auto') {
  const results = {};
  if (!lines.length) return results;
  const sl = resolveEffectiveSourceLang(lines.join(' '), sourceLang, targetLang);
  const params = new URLSearchParams();
  params.set('client', 'dict-chrome-ex');
  params.set('sl', sl);
  params.set('tl', targetLang);
  for (const line of lines) {
    params.append('q', line);
  }
  const url = `https://clients5.google.com/translate_a/t?${params.toString()}`;
  const resp = await fetchWithTimeout(url, {}, 8000);
  if (!resp.ok) throw new Error(`Alt Batch HTTP ${resp.status}`);
  const data = await resp.json();
  if (!Array.isArray(data) || data.length !== lines.length) {
    throw new Error('Alt Batch shape mismatch');
  }
  for (let i = 0; i < lines.length; i++) {
    const item = data[i];
    const trans =
      typeof item === 'string'
        ? item
        : Array.isArray(item) && typeof item[0] === 'string'
        ? item[0]
        : '';
    results[lines[i]] = String(trans || '').trim();
  }
  return results;
}

async function translateSingleResilient(orig, targetLang = 'zh-TW', sourceLang = 'auto') {
  if (!/\p{L}/u.test(String(orig || ''))) return '';
  const effSl = resolveEffectiveSourceLang(orig, sourceLang, targetLang);
  const explicitSl = inferExplicitSourceLang(orig);
  const gtxCool = Date.now() < gtxRateLimitedUntil;

  if (!gtxCool) {
    try {
      const res1 = await googleTranslateSingle(orig, targetLang, effSl, false);
      if (res1.translated && !isUntranslatedEcho(orig, res1.translated, targetLang)) {
        return res1.translated;
      }
    } catch {
      // Fall through to retry strategies
    }
  }

  try {
    const alt = await googleTranslateAltEndpoint(orig, targetLang, effSl);
    if (alt && !isUntranslatedEcho(orig, alt, targetLang)) {
      return alt;
    }
  } catch {
    // Fall through to explicit sourceLang retry
  }

  if (explicitSl !== effSl && explicitSl !== 'auto') {
    try {
      const alt2 = await googleTranslateAltEndpoint(orig, targetLang, explicitSl);
      if (alt2 && !isUntranslatedEcho(orig, alt2, targetLang)) {
        return alt2;
      }
    } catch {
      // Fall through
    }
    if (Date.now() >= gtxRateLimitedUntil) {
      try {
        const res2 = await googleTranslateSingle(orig, targetLang, explicitSl, false);
        if (res2.translated && !isUntranslatedEcho(orig, res2.translated, targetLang)) {
          return res2.translated;
        }
      } catch {
        // Ignore
      }
    }
  }

  return '';
}

async function googleTranslateBatch(texts, targetLang = 'zh-TW', sourceLang = 'auto') {
  const results = {};
  const translatable = texts.map((t) => String(t || '').trim()).filter((t) => t && /\p{L}/u.test(t));
  if (!translatable.length) return results;

  // Keep chunks compact (~6 lines / 700 chars) with a pure-symbol separator (no English words like 'SEP')
  const SEP = '\n‖‖‖\n';
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const clean of translatable) {
    if (current.length >= 6 || currentLen + clean.length > 700) {
      if (current.length) chunks.push(current);
      current = [clean];
      currentLen = clean.length;
    } else {
      current.push(clean);
      currentLen += clean.length + SEP.length;
    }
  }
  if (current.length) chunks.push(current);

  for (const chunk of chunks) {
    if (chunk.length === 1) {
      results[chunk[0]] = await translateSingleResilient(chunk[0], targetLang, sourceLang);
      continue;
    }

    let batchParsed = false;

    // Native multi-q batch via clients5 (zero delimiter corruption, immune to gtx 429)
    try {
      const altMap = await googleTranslateAltBatch(chunk, targetLang, sourceLang);
      batchParsed = true;
      const toRepair = [];
      for (const orig of chunk) {
        const cand = altMap[orig] || '';
        if (cand && !isUntranslatedEcho(orig, cand, targetLang)) {
          results[orig] = cand;
        } else {
          toRepair.push(orig);
        }
      }
      if (toRepair.length) {
        await Promise.all(
          toRepair.map(async (orig) => {
            results[orig] = await translateSingleResilient(orig, targetLang, sourceLang);
          })
        );
      }
    } catch {
      // Fall back to gtx batch with pure-symbol delimiter
    }

    if (!batchParsed && Date.now() >= gtxRateLimitedUntil) {
      const joined = chunk.join(SEP);
      try {
        const res = await googleTranslateSingle(joined, targetLang, sourceLang, false);
        const parts = res.translated.split(/\s*‖{2,}\s*/);
        if (parts.length === chunk.length) {
          batchParsed = true;
          const toRepair = [];
          for (let i = 0; i < chunk.length; i++) {
            const orig = chunk[i];
            const cand = parts[i].trim();
            if (cand && !isUntranslatedEcho(orig, cand, targetLang)) {
              results[orig] = cand;
            } else {
              toRepair.push(orig);
            }
          }
          if (toRepair.length) {
            await Promise.all(
              toRepair.map(async (orig) => {
                results[orig] = await translateSingleResilient(orig, targetLang, sourceLang);
              })
            );
          }
        }
      } catch {
        // Fall through to bounded-parallel per-line fallback
      }
    }

    if (!batchParsed) {
      for (let i = 0; i < chunk.length; i += 3) {
        const slice = chunk.slice(i, i + 3);
        await Promise.all(
          slice.map(async (orig) => {
            results[orig] = await translateSingleResilient(orig, targetLang, sourceLang);
          })
        );
      }
    }
  }

  return results;
}

function findBalancedJsonSlice(str) {
  const objIdx = str.indexOf('{');
  const arrIdx = str.indexOf('[');
  let start = -1;
  if (objIdx >= 0 && arrIdx >= 0) start = Math.min(objIdx, arrIdx);
  else start = Math.max(objIdx, arrIdx);
  if (start < 0) return '';

  const openCh = str[start];
  const closeCh = openCh === '{' ? '}' : ']';
  let depth = 0;
  let inString = false;
  let escaped = false;

  for (let i = start; i < str.length; i++) {
    const ch = str[i];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (ch === '\\') {
        escaped = true;
      } else if (ch === '"') {
        inString = false;
      }
      continue;
    }
    if (ch === '"') {
      inString = true;
    } else if (ch === openCh) {
      depth++;
    } else if (ch === closeCh) {
      depth--;
      if (depth === 0) {
        return str.slice(start, i + 1);
      }
    }
  }
  const lastClose = str.lastIndexOf(closeCh);
  return lastClose > start ? str.slice(start, lastClose + 1) : '';
}

function repairLooseJson(jsonStr) {
  // Escape raw newlines/tabs inside string literals and remove trailing commas before } or ]
  let out = '';
  let inString = false;
  let escaped = false;
  for (let i = 0; i < jsonStr.length; i++) {
    const ch = jsonStr[i];
    if (inString) {
      if (escaped) {
        out += ch;
        escaped = false;
      } else if (ch === '\\') {
        out += ch;
        escaped = true;
      } else if (ch === '"') {
        out += ch;
        inString = false;
      } else if (ch === '\n') {
        out += '\\n';
      } else if (ch === '\r') {
        // drop CR inside strings
      } else if (ch === '\t') {
        out += '\\t';
      } else {
        out += ch;
      }
    } else {
      if (ch === '"') inString = true;
      out += ch;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function extractJsonObject(rawText) {
  const str = String(rawText || '').trim();
  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : str;

  // 1. Direct parse
  try {
    return JSON.parse(candidate);
  } catch {
    // Fall through to balanced slice & repair
  }

  // 2. Balanced first top-level {...} or [...] slice (avoids crashing on concatenated JSON or trailing notes)
  const balanced = findBalancedJsonSlice(candidate);
  if (!balanced) {
    throw new Error('AI response did not contain valid JSON');
  }
  try {
    return JSON.parse(balanced);
  } catch {
    // 3. Safe repair (trailing commas & raw newlines in strings)
    return JSON.parse(repairLooseJson(balanced));
  }
}

function hasAiConfigured(settings) {
  return (
    (settings.aiProvider === 'gemini' && Boolean(settings.geminiApiKey)) ||
    (settings.aiProvider === 'groq' && Boolean(settings.groqApiKey)) ||
    (settings.aiProvider === 'openai' && Boolean(settings.openaiApiKey)) ||
    settings.aiProvider === 'chrome-ai'
  );
}

function extractRetryAfterSeconds(rawErrText, retryAfterHeader = '') {
  const hdr = Number(retryAfterHeader);
  if (Number.isFinite(hdr) && hdr > 0) return hdr;
  const s = String(rawErrText || '');
  const minSec = s.match(/try again in\s*(\d+)m([\d.]+)s/i);
  if (minSec) return Number(minSec[1]) * 60 + Number(minSec[2]);
  const secOnly = s.match(/try again in\s*([\d.]+)\s*s/i);
  if (secOnly) return Number(secOnly[1]);
  const msOnly = s.match(/try again in\s*([\d.]+)\s*ms/i);
  if (msOnly) return Number(msOnly[1]) / 1000;
  return 0;
}

function formatFriendlyApiError(providerLabel, status, rawErrText, retryAfterHeader = '') {
  if (status === 429) {
    const waitSec = extractRetryAfterSeconds(rawErrText, retryAfterHeader);
    const waitText = waitSec > 0 ? `請約 ${Math.max(1, Math.ceil(waitSec))} 秒後再點重試` : '請稍等數秒後再點重試';
    return `${providerLabel} 免費額度暫達每分鐘上限（429），${waitText}。若常出現此訊息，建議確認側欄已勾選「字幕翻譯使用免費引擎」以節省額度。`;
  }
  if (status === 401 || status === 403) {
    return `${providerLabel} API 金鑰無效或權限不足（${status}），請至側欄「AI 設定」檢查金鑰。`;
  }
  let cleanMsg = '';
  try {
    const parsed = JSON.parse(String(rawErrText || ''));
    cleanMsg = String(parsed?.error?.message || parsed?.message || '').trim();
  } catch {
    cleanMsg = String(rawErrText || '').trim();
  }
  return `${providerLabel} API ${status}${cleanMsg ? `：${cleanMsg.slice(0, 140)}` : ''}`;
}

async function callOpenAICompatibleJson({
  baseUrl,
  apiKey,
  model,
  prompt,
  providerLabel = 'OpenAI',
  jsonSchema = null,
  maxTokens = 900
}) {
  const base = validateOpenAiBaseUrl(baseUrl || 'https://api.openai.com/v1');
  const isGroqGptOss = providerLabel === 'Groq' && /gpt-oss/i.test(String(model || ''));

  const send = async (mode) => {
    const body = {
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are a concise, accurate bilingual language tutor. Always respond with valid JSON only.' },
        { role: 'user', content: prompt }
      ]
    };
    if (mode !== 'plain') {
      body.max_completion_tokens = maxTokens;
    }
    if (mode === 'schema' && jsonSchema) {
      body.response_format = {
        type: 'json_schema',
        json_schema: {
          name: 'cuetap_response',
          strict: true,
          schema: jsonSchema
        }
      };
      if (isGroqGptOss) body.reasoning_effort = 'low';
    } else if (mode === 'json') {
      body.response_format = { type: 'json_object' };
      if (isGroqGptOss) body.reasoning_effort = 'low';
    } else if (mode === 'json_basic') {
      body.response_format = { type: 'json_object' };
    }
    return fetchWithTimeout(
      `${base}/chat/completions`,
      {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey.trim()}`
        },
        body: JSON.stringify(body)
      },
      25000
    );
  };

  const modes = jsonSchema ? ['schema', 'json', 'json_basic', 'plain'] : ['json', 'json_basic', 'plain'];
  let resp = null;
  for (const mode of modes) {
    resp = await send(mode);
    if (resp.status !== 400) break;
  }
  if (!resp.ok) {
    const errText = await resp.text();
    const retryAfterHdr = resp.headers?.get?.('retry-after') || '';
    const err = new Error(formatFriendlyApiError(providerLabel, resp.status, errText, retryAfterHdr));
    err.status = resp.status;
    err.retryAfterSec = extractRetryAfterSeconds(errText, retryAfterHdr);
    throw err;
  }
  const json = await resp.json();
  const text = json?.choices?.[0]?.message?.content || '';
  return extractJsonObject(text);
}

async function callGeminiJson(prompt, settings, { geminiSchema = null, maxTokens = 950 } = {}) {
  const model = settings.geminiModel || 'gemini-3.5-flash-lite';
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;
  const sendGemini = async (withSchema) => {
    const generationConfig = {
      responseMimeType: 'application/json',
      temperature: 0.2,
      maxOutputTokens: Math.max(Number(maxTokens) || 950, 2048)
    };
    if (withSchema && geminiSchema) {
      generationConfig.responseSchema = geminiSchema;
    }
    return fetchWithTimeout(
      endpoint,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: prompt }] }],
          generationConfig
        })
      },
      25000
    );
  };
  let resp = await sendGemini(Boolean(geminiSchema));
  if (resp.status === 400 && geminiSchema) {
    resp = await sendGemini(false);
  }
  if (!resp.ok) {
    const errText = await resp.text();
    const retryAfterHdr = resp.headers?.get?.('retry-after') || '';
    const err = new Error(formatFriendlyApiError('Gemini', resp.status, errText, retryAfterHdr));
    err.status = resp.status;
    err.retryAfterSec = extractRetryAfterSeconds(errText, retryAfterHdr);
    throw err;
  }
  const json = await resp.json();
  const parts = json?.candidates?.[0]?.content?.parts || [];
  const nonThoughtText = parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
  const text = nonThoughtText || parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n');
  return extractJsonObject(text);
}

const GROQ_FAILOVER_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];

async function callAIJson(prompt, settings, options = {}) {
  const { jsonSchema = null, geminiSchema = null, maxTokens = 950 } = options || {};

  if (settings.aiProvider === 'gemini' && settings.geminiApiKey) {
    try {
      return await callGeminiJson(prompt, settings, { geminiSchema, maxTokens });
    } catch (err) {
      // Automatic failover to Groq if user also configured a Groq key and Gemini hit 429
      if (err?.status === 429 && settings.groqApiKey) {
        return callOpenAICompatibleJson({
          baseUrl: 'https://api.groq.com/openai/v1',
          apiKey: settings.groqApiKey,
          model: settings.groqModel || 'openai/gpt-oss-20b',
          prompt,
          providerLabel: 'Groq',
          jsonSchema,
          maxTokens
        });
      }
      throw err;
    }
  }

  if (settings.aiProvider === 'groq' && settings.groqApiKey) {
    const primaryModel = settings.groqModel || 'openai/gpt-oss-20b';
    try {
      return await callOpenAICompatibleJson({
        baseUrl: 'https://api.groq.com/openai/v1',
        apiKey: settings.groqApiKey,
        model: primaryModel,
        prompt,
        providerLabel: 'Groq',
        jsonSchema,
        maxTokens
      });
    } catch (err) {
      if (err?.status === 429) {
        // 1. Try alternate Groq production model (each model has its own independent TPM quota bucket!)
        const altModel = GROQ_FAILOVER_MODELS.find((m) => m !== primaryModel);
        if (altModel) {
          try {
            return await callOpenAICompatibleJson({
              baseUrl: 'https://api.groq.com/openai/v1',
              apiKey: settings.groqApiKey,
              model: altModel,
              prompt,
              providerLabel: 'Groq',
              jsonSchema,
              maxTokens
            });
          } catch {
            // Fall through to secondary provider or short wait retry
          }
        }
        // 2. If user also saved a Gemini API key, seamlessly fail over to Gemini
        if (settings.geminiApiKey) {
          try {
            return await callGeminiJson(prompt, settings, { geminiSchema, maxTokens });
          } catch {
            // Fall through
          }
        }
        // 3. If Groq asked to wait <= 3.5 seconds, wait briefly and retry primary model once
        if (err.retryAfterSec > 0 && err.retryAfterSec <= 3.5) {
          await new Promise((r) => setTimeout(r, Math.ceil(err.retryAfterSec * 1000) + 250));
          return callOpenAICompatibleJson({
            baseUrl: 'https://api.groq.com/openai/v1',
            apiKey: settings.groqApiKey,
            model: primaryModel,
            prompt,
            providerLabel: 'Groq',
            jsonSchema,
            maxTokens
          });
        }
      }
      throw err;
    }
  }

  if (settings.aiProvider === 'openai' && settings.openaiApiKey) {
    return callOpenAICompatibleJson({
      baseUrl: settings.openaiBaseUrl || 'https://api.openai.com/v1',
      apiKey: settings.openaiApiKey,
      model: settings.openaiModel || 'gpt-4o-mini',
      prompt,
      providerLabel: 'OpenAI',
      jsonSchema,
      maxTokens
    });
  }

  if (settings.aiProvider === 'chrome-ai') {
    if (typeof globalThis.LanguageModel === 'undefined') {
      throw new Error(
        '目前瀏覽器未啟用 Chrome 內建 AI（Edge 不支援；Chrome 需開啟 Prompt API 實驗旗標並下載本機模型），建議改用免費的 Groq 或 Gemini API'
      );
    }
    const availability = await globalThis.LanguageModel.availability();
    if (availability === 'unavailable') {
      throw new Error('此裝置不支援 Chrome 內建 AI（需求約 4GB 顯存與 22GB 可用硬碟空間），建議改用免費的 Groq 或 Gemini API');
    }
    const session = await globalThis.LanguageModel.create({
      systemPrompt: 'You are a concise language tutor. Respond with valid JSON only.'
    });
    try {
      const text = await session.prompt(prompt);
      return extractJsonObject(text);
    } finally {
      if (typeof session.destroy === 'function') session.destroy();
    }
  }

  return null;
}

async function translateBatchWithSettings(texts, settings) {
  const unique = [...new Set(texts.map((t) => String(t || '').trim()).filter(Boolean))];
  if (!unique.length) return {};

  const cache = await getTranslationCache();
  const targetLang = settings.targetLang || 'zh-TW';
  const sourceLang = settings.sourceLang || 'auto';
  const useAiForSubs = hasAiConfigured(settings) && !settings.subtitleUseFreeEngine;
  const modeTag = useAiForSubs ? settings.aiProvider : 'free';

  const output = {};
  const missing = [];
  let cacheChanged = false;

  for (const text of unique) {
    const key = `${modeTag}|${sourceLang}|${targetLang}|${text}`;
    const cachedVal = cache[key];
    if (cachedVal && !isUntranslatedEcho(text, cachedVal, targetLang)) {
      output[text] = cachedVal;
    } else {
      if (cachedVal) {
        delete cache[key];
        cacheChanged = true;
      }
      missing.push(text);
    }
  }

  if (!missing.length) {
    if (cacheChanged) await saveTranslationCache(cache);
    return output;
  }

  let fetched = null;

  // Use AI scene-aware subtitle translation only when hybrid quota-saving mode is off
  if (useAiForSubs) {
    try {
      const numbered = missing.map((line, i) => `${i}: ${line}`).join('\n');
      const prompt = `Translate these video subtitle lines naturally into ${targetLang} (preserving tone and spoken nuance). Return JSON with shape {"translations": ["line0", "line1", ...]} matching exact length ${missing.length}.\n\nLines:\n${numbered}`;
      const aiRes = await callAIJson(prompt, settings);
      if (aiRes && Array.isArray(aiRes.translations) && aiRes.translations.length === missing.length) {
        fetched = {};
        const echoedLines = [];
        missing.forEach((orig, i) => {
          const cand = String(aiRes.translations[i] || '').trim();
          if (cand && !isUntranslatedEcho(orig, cand, targetLang)) {
            fetched[orig] = cand;
          } else {
            echoedLines.push(orig);
          }
        });
        // Repair any lines that AI left untranslated using resilient free translation
        if (echoedLines.length) {
          const repaired = await googleTranslateBatch(echoedLines, targetLang, sourceLang);
          for (const orig of echoedLines) {
            fetched[orig] = repaired[orig] || '';
          }
        }
      }
    } catch {
      // Gracefully fall back to free translator
    }
  }

  if (!fetched) {
    fetched = await googleTranslateBatch(missing, targetLang, sourceLang);
  }

  for (const orig of missing) {
    const val = fetched[orig] || '';
    if (val && !isUntranslatedEcho(orig, val, targetLang)) {
      output[orig] = val;
      cache[`${modeTag}|${sourceLang}|${targetLang}|${orig}`] = val;
      cacheChanged = true;
    } else {
      output[orig] = '';
    }
  }

  if (cacheChanged) {
    await saveTranslationCache(cache);
  }
  return output;
}

async function lookupEnglishDictionary(word) {
  if (!/^[a-zA-Z][a-zA-Z'-]{0,30}$/.test(word)) return null;
  try {
    const resp = await fetchWithTimeout(
      `https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`,
      {},
      6000
    );
    if (!resp.ok) return null;
    const data = await resp.json();
    const first = Array.isArray(data) ? data[0] : null;
    if (!first) return null;

    const phonetic =
      first.phonetic ||
      (Array.isArray(first.phonetics) ? first.phonetics.find((p) => p.text)?.text : '') ||
      '';
    const audioUrl =
      (Array.isArray(first.phonetics) ? first.phonetics.find((p) => p.audio)?.audio : '') || '';

    const definitions = [];
    for (const m of (first.meanings || []).slice(0, 3)) {
      const def = m.definitions?.[0]?.definition || '';
      if (def) {
        definitions.push({
          pos: m.partOfSpeech || '',
          definition: def
        });
      }
    }
    return { phonetic, audioUrl, definitions };
  } catch {
    return null;
  }
}

async function handleLookupWord(payload) {
  const settings = await getSettings();
  const word = String(payload.word || '').trim().slice(0, 120);
  const sentence = String(payload.sentence || '').trim().slice(0, 600);
  const targetLang = settings.targetLang || 'zh-TW';
  const sourceLang = payload.sourceLang || settings.sourceLang || 'auto';

  if (!word) return { error: 'Empty word' };

  const [wordTrans, dictInfo] = await Promise.all([
    googleTranslateSingle(word, targetLang, sourceLang).catch(() => ({
      translated: '',
      detectedLang: 'en',
      dict: []
    })),
    lookupEnglishDictionary(word)
  ]);

  const result = {
    word,
    lemma: word,
    phonetic: dictInfo?.phonetic || '',
    audioUrl: dictInfo?.audioUrl || '',
    detectedLang: wordTrans.detectedLang || 'en',
    level: '',
    pos: dictInfo?.definitions?.[0]?.pos || wordTrans.dict?.[0]?.pos || '',
    contextMeaning: wordTrans.translated || word,
    note: '',
    dictionary: wordTrans.dict?.length
      ? wordTrans.dict.map((d) => ({ pos: d.pos, meaning: d.terms.join('、') }))
      : (dictInfo?.definitions || []).map((d) => ({ pos: d.pos, meaning: d.definition })),
    aiPowered: false
  };

  // Enrich with true context-aware AI lookup if configured
  if (hasAiConfigured(settings)) {
    try {
      const prompt = `Explain the word/phrase "${word}" specifically in the context of this subtitle sentence: "${sentence}".
Target explanation language: ${targetLang}.
Return strict JSON:
{
  "lemma": "dictionary/base form of the word",
  "phonetic": "IPA, furigana, pinyin, or romanization if helpful",
  "pos": "part of speech in ${targetLang}",
  "level": "CEFR (A1-C2), JLPT (N5-N1), HSK, or TOPIK level if applicable, else empty string",
  "contextMeaning": "concise meaning in THIS exact scene in ${targetLang}",
  "note": "one brief sentence explaining nuance or usage in this scene in ${targetLang}",
  "dictionary": [{"pos": "part of speech", "meaning": "common sense in ${targetLang}"}]
}`;
      const ai = await callAIJson(prompt, settings);
      if (ai && ai.contextMeaning) {
        result.lemma = ai.lemma || result.lemma;
        result.phonetic = ai.phonetic || result.phonetic;
        result.pos = ai.pos || result.pos;
        result.level = ai.level || '';
        result.contextMeaning = ai.contextMeaning;
        result.note = ai.note || '';
        if (Array.isArray(ai.dictionary) && ai.dictionary.length) {
          result.dictionary = ai.dictionary.slice(0, 4);
        }
        result.aiPowered = true;
      }
    } catch (err) {
      result.aiError = err.message;
    }
  }

  return result;
}

function isJapaneseSentence(sentence, sourceLang = '') {
  const s = String(sentence || '');
  if (/[\u3040-\u309F\u30A0-\u30FF]/.test(s)) return true;
  if (/^ja(?:-|$)/i.test(String(sourceLang || '').trim()) && /[\u4E00-\u9FFF]/.test(s)) return true;
  return false;
}

function buildGrammarJsonSchemas(isJapanese) {
  const spanProps = {
    text: { type: 'string' },
    type: { type: 'string', enum: ['core', 'expr', 'mod'] },
    label: { type: 'string' },
    phrase: { type: 'string' },
    meaning: { type: 'string' },
    detail: { type: 'string' }
  };
  const baseProps = {
    translation: { type: 'string' },
    tone: { type: 'string' },
    level: { type: 'string' },
    coreSummary: { type: 'string' },
    coachTip: { type: 'string' },
    spans: {
      type: 'array',
      items: {
        type: 'object',
        properties: spanProps,
        required: ['text', 'type', 'label', 'phrase', 'meaning', 'detail'],
        additionalProperties: false
      }
    },
    paraphrases: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          tag: { type: 'string' },
          text: { type: 'string' }
        },
        required: ['tag', 'text'],
        additionalProperties: false
      }
    },
    speakAlong: {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          orig: { type: 'string' },
          trans: { type: 'string' }
        },
        required: ['orig', 'trans'],
        additionalProperties: false
      }
    }
  };
  const baseRequired = [
    'translation',
    'tone',
    'level',
    'coreSummary',
    'coachTip',
    'spans',
    'paraphrases',
    'speakAlong'
  ];

  if (isJapanese) {
    baseProps.wordByWord = {
      type: 'array',
      items: {
        type: 'object',
        properties: {
          word: { type: 'string' },
          reading: { type: 'string' },
          pos: { type: 'string' },
          meaning: { type: 'string' }
        },
        required: ['word', 'reading', 'pos', 'meaning'],
        additionalProperties: false
      }
    };
    baseRequired.push('wordByWord');
  }

  const jsonSchema = {
    type: 'object',
    properties: baseProps,
    required: baseRequired,
    additionalProperties: false
  };

  // Gemini responseSchema uses uppercase types and disallows additionalProperties
  const toGemini = (node) => {
    if (!node || typeof node !== 'object') return node;
    const out = {};
    if (node.type) out.type = String(node.type).toUpperCase();
    if (Array.isArray(node.enum)) out.enum = node.enum;
    if (Array.isArray(node.required)) out.required = node.required;
    if (node.items) out.items = toGemini(node.items);
    if (node.properties) {
      out.properties = {};
      for (const [k, v] of Object.entries(node.properties)) {
        out.properties[k] = toGemini(v);
      }
    }
    return out;
  };

  return { jsonSchema, geminiSchema: toGemini(jsonSchema) };
}

function normalizeGrammarPayload(rawAi, sentence, isJapanese) {
  if (!rawAi || typeof rawAi !== 'object') return null;

  // Unwrap nested wrapper objects some models emit (e.g. { analysis: {...} } or { result: {...} })
  let ai = rawAi;
  const wrapperKeys = ['analysis', 'result', 'data', 'grammar', 'response', 'sentence_analysis'];
  for (const wk of wrapperKeys) {
    if (ai[wk] && typeof ai[wk] === 'object' && !Array.isArray(ai[wk])) {
      ai = { ...ai, ...ai[wk] };
      break;
    }
  }
  const topKeys = Object.keys(ai);
  if (topKeys.length === 1 && ai[topKeys[0]] && typeof ai[topKeys[0]] === 'object' && !Array.isArray(ai[topKeys[0]])) {
    ai = ai[topKeys[0]];
  }

  const pickStr = (...vals) => {
    for (const v of vals) {
      if (typeof v === 'string' && v.trim()) return v.trim();
    }
    return '';
  };

  const validTypes = new Set(['core', 'expr', 'mod']);
  const rawSpans = Array.isArray(ai.spans)
    ? ai.spans
    : Array.isArray(ai.chunks)
      ? ai.chunks
      : Array.isArray(ai.segments)
        ? ai.segments
        : Array.isArray(ai.parts)
          ? ai.parts
          : [];

  const spans = rawSpans
    .filter((s) => s && pickStr(s.text, s.segment, s.chunk, s.part))
    .slice(0, 5)
    .map((s) => {
      const rawType = pickStr(s.type, s.role, s.category).toLowerCase();
      const type = validTypes.has(rawType)
        ? rawType
        : /expr|phrase|idiom/.test(rawType)
          ? 'expr'
          : /mod|clause|time|adj|adv/.test(rawType)
            ? 'mod'
            : 'core';
      const text = pickStr(s.text, s.segment, s.chunk, s.part);
      return {
        text,
        type,
        label:
          pickStr(s.label, s.roleLabel, s.role_label).slice(0, 12) ||
          (type === 'core' ? '核心主幹' : type === 'expr' ? '道地片語' : '語境補充'),
        phrase: pickStr(s.phrase, s.expression, s.keyword, text).slice(0, 60),
        meaning: pickStr(s.meaning, s.gloss, s.translation).slice(0, 60),
        detail: pickStr(s.detail, s.note, s.explanation, s.usage).slice(0, 160)
      };
    });

  const rawParas = Array.isArray(ai.paraphrases)
    ? ai.paraphrases
    : Array.isArray(ai.alternatives)
      ? ai.alternatives
      : Array.isArray(ai.rephrases)
        ? ai.rephrases
        : [];
  const paraphrases = rawParas
    .filter((p) => p && (typeof p === 'string' ? p.trim() : pickStr(p.text, p.sentence, p.phrase, p.orig)))
    .slice(0, 2)
    .map((p) =>
      typeof p === 'string'
        ? { tag: '換句說', text: p.trim().slice(0, 160) }
        : {
            tag: pickStr(p.tag, p.style, p.label, p.tone, '換句說').slice(0, 10),
            text: pickStr(p.text, p.sentence, p.phrase, p.orig).slice(0, 160)
          }
    );

  const rawSpeak = Array.isArray(ai.speakAlong)
    ? ai.speakAlong
    : Array.isArray(ai.speak_along)
      ? ai.speak_along
      : Array.isArray(ai.examples)
        ? ai.examples
        : Array.isArray(ai.practice)
          ? ai.practice
          : [];
  const speakAlong = rawSpeak
    .filter((ex) => ex && pickStr(ex.orig, ex.text, ex.sentence, ex.en, ex.example))
    .slice(0, 2)
    .map((ex) => ({
      orig: pickStr(ex.orig, ex.text, ex.sentence, ex.en, ex.example).slice(0, 160),
      trans: pickStr(ex.trans, ex.translation, ex.zh, ex.meaning).slice(0, 160)
    }));

  const rawWbw = Array.isArray(ai.wordByWord)
    ? ai.wordByWord
    : Array.isArray(ai.word_by_word)
      ? ai.word_by_word
      : Array.isArray(ai.tokens)
        ? ai.tokens
        : [];
  const wordByWord = isJapanese
    ? rawWbw
        .filter((w) => w && pickStr(w.word, w.surface, w.token))
        .slice(0, 24)
        .map((w) => {
          const word = pickStr(w.word, w.surface, w.token);
          const reading = pickStr(w.reading, w.furigana, w.kana).slice(0, 24);
          return {
            word,
            reading: reading && reading !== word ? reading : '',
            pos: pickStr(w.pos, w.partOfSpeech, w.part_of_speech).slice(0, 10),
            meaning: pickStr(w.meaning, w.gloss).slice(0, 32)
          };
        })
    : [];

  const translation = pickStr(ai.translation, ai.translated, ai.zh);
  const tone = pickStr(ai.tone, ai.register, ai.style).slice(0, 24);
  const level = pickStr(ai.level, ai.cefr, ai.jlpt).slice(0, 12);
  const coreSummary = pickStr(ai.coreSummary, ai.core_summary, ai.skeleton, ai.core).slice(0, 140);
  const coachTip = pickStr(ai.coachTip, ai.coach_tip, ai.nuance, ai.tip, ai.summary).slice(0, 280);

  if (!translation && !spans.length && !coachTip && !paraphrases.length && !speakAlong.length && !wordByWord.length) {
    return null;
  }

  return {
    schemaVersion: 2,
    aiPowered: true,
    isJapanese,
    translation,
    tone,
    level,
    coreSummary,
    coachTip,
    spans,
    paraphrases,
    speakAlong,
    wordByWord
  };
}

async function handleAnalyzeGrammar(payload) {
  const settings = await getSettings();
  const sentence = String(payload.sentence || '').trim().slice(0, 600);
  const targetLang = settings.targetLang || 'zh-TW';
  const effectiveSourceLang =
    payload.sourceLang && payload.sourceLang !== 'auto' ? payload.sourceLang : settings.sourceLang || 'auto';
  if (!sentence) return { error: 'Empty sentence' };

  const isJapanese = isJapaneseSentence(sentence, effectiveSourceLang);
  const hasAI = hasAiConfigured(settings);

  if (hasAI) {
    try {
      const jpRule = isJapanese
        ? `\n- wordByWord: ordered Japanese tokens (skip punctuation): word, reading (hiragana if kanji else ""), pos (1–2 chars in ${targetLang}: 名/動/助/副/形/接), meaning (brief in ${targetLang}).`
        : '';
      const prompt = `Warm native video language coach. Analyze this subtitle in ${targetLang} (NO dry "S+V+O" formulas; use 「」 instead of ASCII double quotes inside ${targetLang} text).
Sentence: "${sentence}"
Fill ALL JSON fields concisely:
- translation: natural translation in ${targetLang}
- tone: 4–10 char vibe tag in ${targetLang} (e.g. 美式口語 · 坦白歉意)
- level: CEFR/JLPT/TOPIK/HSK (e.g. B1 or N3)
- spans: 2–3 exact contiguous substrings covering Sentence (1–2 if short), at least 1 type "core" (backbone), plus "expr" (idiom/phrase) or "mod" (modifier); each has text, type, label (2–4 chars), phrase (saveable), meaning, detail (1 short friendly sentence in ${targetLang})
- coreSummary: bare core → plain meaning in ${targetLang}
- coachTip: 1–2 friendly sentences on native nuance & spoken reductions (gonna/better/〜てた) in ${targetLang}
- paraphrases: 2 natural rewrites in original language ({tag: "更隨性"/"較禮貌", text})
- speakAlong: 2 daily-life examples reusing the key phrase ({orig, trans})${jpRule}`;

      const { jsonSchema, geminiSchema } = buildGrammarJsonSchemas(isJapanese);
      const tokenCap = isJapanese ? 1150 : 900;
      let ai = null;
      try {
        ai = await callAIJson(prompt, settings, { jsonSchema, geminiSchema, maxTokens: tokenCap });
      } catch (firstErr) {
        const isJsonErr =
          firstErr instanceof SyntaxError ||
          /JSON|Unexpected|Expected/i.test(String(firstErr?.message || ''));
        if (!isJsonErr) throw firstErr;
        ai = await callAIJson(
          `${prompt}\nCRITICAL: Output strictly valid JSON. Escape all quotes inside strings and avoid ASCII double quotes inside explanations.`,
          settings,
          { jsonSchema, geminiSchema, maxTokens: Math.max(tokenCap, 1200) }
        );
      }
      let normalized = normalizeGrammarPayload(ai, sentence, isJapanese);

      const isHollow = (res) =>
        !res || (!res.spans.length && !res.coachTip && !res.paraphrases.length && !res.speakAlong.length);

      if (isHollow(normalized)) {
        // Automatic 1-shot retry without constrained schema in case the provider ignored or stripped fields
        const retryAi = await callAIJson(
          `${prompt}\nReturn strict JSON with keys: translation, tone, level, coreSummary, coachTip, spans, paraphrases, speakAlong${isJapanese ? ', wordByWord' : ''}. Every array must be non-empty.`,
          settings,
          { maxTokens: tokenCap }
        ).catch(() => null);
        const retryNorm = normalizeGrammarPayload(retryAi, sentence, isJapanese);
        if (retryNorm && !isHollow(retryNorm)) {
          normalized = retryNorm;
        }
      }

      if (normalized) {
        return normalized;
      }
    } catch (err) {
      return {
        schemaVersion: 2,
        aiPowered: false,
        error: `AI 句子解析失敗：${err.message}`
      };
    }
  }

  // Fallback without AI key: provide natural translation + helpful prompt
  const trans = await googleTranslateSingle(sentence, targetLang, effectiveSourceLang).catch(() => ({
    translated: ''
  }));
  return {
    schemaVersion: 2,
    aiPowered: false,
    isJapanese,
    translation: trans.translated || '',
    tone: '',
    level: '',
    coreSummary: '',
    coachTip: '',
    spans: [],
    paraphrases: [],
    speakAlong: [],
    wordByWord: [],
    freeHint: '目前為免費翻譯模式。於側欄「AI 設定」填入免費 Groq 或 Gemini API Key，即可解鎖互動彩色底線拆解、主幹透視、母語語感點撥與直接套用仿說。'
  };
}

let memFuriganaCache = null;

function romajiToHiragana(raw) {
  let s = String(raw || '')
    .toLowerCase()
    .replace(/ā/g, 'aa')
    .replace(/ī/g, 'ii')
    .replace(/ū/g, 'uu')
    .replace(/ē/g, 'ee')
    .replace(/ō/g, 'ou')
    .replace(/[^a-z'\-\s]/g, '');

  const table = [
    ['kya', 'きゃ'], ['kyu', 'きゅ'], ['kyo', 'きょ'],
    ['gya', 'ぎゃ'], ['gyu', 'ぎゅ'], ['gyo', 'ぎょ'],
    ['sha', 'しゃ'], ['shu', 'しゅ'], ['sho', 'しょ'], ['shi', 'し'],
    ['sya', 'しゃ'], ['syu', 'しゅ'], ['syo', 'しょ'],
    ['cha', 'ちゃ'], ['chu', 'ちゅ'], ['cho', 'ちょ'], ['chi', 'ち'],
    ['tya', 'ちゃ'], ['tyu', 'ちゅ'], ['tyo', 'ちょ'], ['tsu', 'つ'],
    ['nya', 'にゃ'], ['nyu', 'にゅ'], ['nyo', 'にょ'],
    ['hya', 'ひゃ'], ['hyu', 'ひゅ'], ['hyo', 'ひょ'],
    ['bya', 'びゃ'], ['byu', 'びゅ'], ['byo', 'びょ'],
    ['pya', 'ぴゃ'], ['pyu', 'ぴゅ'], ['pyo', 'ぴょ'],
    ['mya', 'みゃ'], ['myu', 'みゅ'], ['myo', 'みょ'],
    ['rya', 'りゃ'], ['ryu', 'りゅ'], ['ryo', 'りょ'],
    ['ja', 'じゃ'], ['ju', 'じゅ'], ['jo', 'じょ'], ['ji', 'じ'],
    ['ka', 'か'], ['ki', 'き'], ['ku', 'く'], ['ke', 'け'], ['ko', 'こ'],
    ['ga', 'が'], ['gi', 'ぎ'], ['gu', 'ぐ'], ['ge', 'げ'], ['go', 'ご'],
    ['sa', 'さ'], ['si', 'し'], ['su', 'す'], ['se', 'せ'], ['so', 'そ'],
    ['za', 'ざ'], ['zi', 'じ'], ['zu', 'ず'], ['ze', 'ぜ'], ['zo', 'ぞ'],
    ['ta', 'た'], ['ti', 'ち'], ['tu', 'つ'], ['te', 'て'], ['to', 'と'],
    ['da', 'だ'], ['di', 'ぢ'], ['du', 'づ'], ['de', 'で'], ['do', 'ど'],
    ['na', 'な'], ['ni', 'に'], ['nu', 'ぬ'], ['ne', 'ね'], ['no', 'の'],
    ['ha', 'は'], ['hi', 'ひ'], ['fu', 'ふ'], ['hu', 'ふ'], ['he', 'へ'], ['ho', 'ほ'],
    ['ba', 'ば'], ['bi', 'び'], ['bu', 'ぶ'], ['be', 'べ'], ['bo', 'ぼ'],
    ['pa', 'ぱ'], ['pi', 'ぴ'], ['pu', 'ぷ'], ['pe', 'ぺ'], ['po', 'ぽ'],
    ['ma', 'ま'], ['mi', 'み'], ['mu', 'む'], ['me', 'め'], ['mo', 'も'],
    ['ya', 'や'], ['yu', 'ゆ'], ['yo', 'よ'],
    ['ra', 'ら'], ['ri', 'り'], ['ru', 'る'], ['re', 'れ'], ['ro', 'ろ'],
    ['wa', 'わ'], ['wo', 'を'],
    ['a', 'あ'], ['i', 'い'], ['u', 'う'], ['e', 'え'], ['o', 'お']
  ];

  let out = '';
  let i = 0;
  while (i < s.length) {
    const ch = s[i];
    if (ch === "'" || ch === '-' || ch === ' ') {
      i += 1;
      continue;
    }
    // Geminate consonant (sokuon っ)
    if (i + 1 < s.length && ch === s[i + 1] && /[bcdfghjklmpqrstvwxyz]/.test(ch) && ch !== 'n') {
      out += 'っ';
      i += 1;
      continue;
    }
    if (ch === 't' && s.slice(i, i + 3) === 'tch') {
      out += 'っ';
      i += 1;
      continue;
    }
    let matched = false;
    for (const [rom, kana] of table) {
      if (s.startsWith(rom, i)) {
        out += kana;
        i += rom.length;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    if (ch === 'n') {
      out += 'ん';
      i += 1;
      continue;
    }
    i += 1;
  }
  return out;
}

async function handleQuickGloss(payload) {
  const settings = await getSettings();
  const word = String(payload?.word || '').trim().slice(0, 120);
  if (!word) return { gloss: '' };
  const targetLang = settings.targetLang || 'zh-TW';
  const sourceLang = payload?.sourceLang || settings.sourceLang || 'auto';
  const cache = await getTranslationCache();
  const cacheKey = `gloss|${targetLang}|${word.toLowerCase()}`;
  if (cache[cacheKey]) {
    return { gloss: cache[cacheKey] };
  }
  try {
    const res = await googleTranslateSingle(word, targetLang, sourceLang);
    const gloss = String(res.translated || '').trim();
    if (gloss) {
      cache[cacheKey] = gloss;
      await saveTranslationCache(cache);
    }
    return { gloss, detectedLang: res.detectedLang || '' };
  } catch {
    return { gloss: '' };
  }
}

async function fetchJapaneseTokenReading(kanjiWord) {
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=ja&tl=ja&dt=rm&q=${encodeURIComponent(kanjiWord)}`;
  const resp = await fetchWithTimeout(url, {}, 6000);
  if (!resp.ok) return '';
  const data = await resp.json();
  const romaji = data?.[0]?.[0]?.[3] || data?.[0]?.[1]?.[3] || '';
  if (!romaji) return '';
  return romajiToHiragana(romaji);
}

async function handleGetFurigana(payload) {
  const sentence = String(payload?.sentence || '').trim().slice(0, 400);
  if (!sentence || !/[\u4E00-\u9FFF]/.test(sentence)) return { map: {} };

  if (!memFuriganaCache) {
    try {
      const res = await chrome.storage.session.get(FURIGANA_CACHE_KEY);
      memFuriganaCache = res[FURIGANA_CACHE_KEY] || {};
    } catch {
      memFuriganaCache = {};
    }
  }
  if (memFuriganaCache[sentence]) {
    return { map: memFuriganaCache[sentence] };
  }

  const kanjiRuns = [...new Set(sentence.match(/[\u4E00-\u9FFF々ヶ]+/g) || [])].slice(0, 12);
  if (!kanjiRuns.length) return { map: {} };

  const settings = await getSettings();
  let readingsMap = {};

  if (hasAiConfigured(settings) && !settings.subtitleUseFreeEngine) {
    try {
      const prompt = `Provide hiragana furigana readings for each Japanese kanji segment in this sentence: "${sentence}".
Segments: ${JSON.stringify(kanjiRuns)}
Return strict JSON: {"readings": {"漢字": "かんじ"}}`;
      const ai = await callAIJson(prompt, settings);
      if (ai && ai.readings && typeof ai.readings === 'object') {
        for (const k of kanjiRuns) {
          const r = String(ai.readings[k] || '').trim();
          if (r && r !== k) readingsMap[k] = r;
        }
      }
    } catch {
      // Fallback to free romaji reading below
    }
  }

  if (!Object.keys(readingsMap).length) {
    const entries = await Promise.all(
      kanjiRuns.map(async (k) => {
        try {
          const reading = await fetchJapaneseTokenReading(k);
          return [k, reading];
        } catch {
          return [k, ''];
        }
      })
    );
    for (const [k, r] of entries) {
      if (r && r !== k) readingsMap[k] = r;
    }
  }

  if (Object.keys(readingsMap).length) {
    memFuriganaCache[sentence] = readingsMap;
    const keys = Object.keys(memFuriganaCache);
    if (keys.length > 300) {
      const next = {};
      for (const k of keys.slice(keys.length - 220)) next[k] = memFuriganaCache[k];
      memFuriganaCache = next;
    }
    chrome.storage.session.set({ [FURIGANA_CACHE_KEY]: memFuriganaCache }).catch(() => {});
  }

  return { map: readingsMap };
}

// --- Automatic Audio-to-Subtitle Sync (MV3 Offscreen + Groq Whisper / Gemini Audio / Local VAD) ---

const MAX_SAVED_VIDEO_SYNCS = 200;

function fetchWithTimeout(url, options = {}, timeoutMs = 22000) {
  if (typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function') {
    return fetch(url, { ...options, signal: AbortSignal.timeout(timeoutMs) });
  }
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  return fetch(url, { ...options, signal: controller.signal }).finally(() => clearTimeout(timer));
}

function getCanonicalVideoKey(rawUrl) {
  try {
    const u = new URL(String(rawUrl || ''));
    if (!/^https?:$/i.test(u.protocol)) return '';
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();
    if (host === 'youtube.com' || host === 'm.youtube.com') {
      const v = u.searchParams.get('v');
      if (v) return `yt:${v}`;
      if (u.pathname.startsWith('/shorts/')) return `yt:${u.pathname.split('/')[2] || ''}`;
    }
    if (host === 'youtu.be') {
      const v = u.pathname.replace(/^\/+/, '').split('/')[0];
      if (v) return `yt:${v}`;
    }
    const keptParams = [];
    for (const k of ['id', 'v', 'ep', 'episode', 'season', 's', 'e']) {
      const val = u.searchParams.get(k);
      if (val) keptParams.push(`${k}=${val}`);
    }
    const q = keptParams.length ? `?${keptParams.join('&')}` : '';
    return `url:${host}${u.pathname}${q}`;
  } catch {
    return '';
  }
}

async function getSavedVideoSync(rawUrl) {
  const key = getCanonicalVideoKey(rawUrl);
  if (!key) return null;
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.VIDEO_SYNCS);
    const map = res[STORAGE_KEYS.VIDEO_SYNCS];
    if (map && map[key]) return map[key];
  } catch {
    // Ignore
  }
  return null;
}

async function persistVideoSync(rawUrl, state) {
  const key = getCanonicalVideoKey(rawUrl);
  if (!key) return;
  try {
    const res = await chrome.storage.local.get(STORAGE_KEYS.VIDEO_SYNCS);
    const map = (res[STORAGE_KEYS.VIDEO_SYNCS] && typeof res[STORAGE_KEYS.VIDEO_SYNCS] === 'object')
      ? { ...res[STORAGE_KEYS.VIDEO_SYNCS] }
      : {};

    const offsetSec = Number(state?.offsetSec) || 0;
    const syncRate = Number(state?.syncRate) || 1;
    const isDefault = Math.abs(offsetSec) < 0.05 && Math.abs(syncRate - 1) < 0.0015;

    if (isDefault) {
      delete map[key];
    } else {
      const anchors = Array.isArray(state?.anchors)
        ? state.anchors
            .slice(-2)
            .filter((a) => a && Number.isFinite(a.videoTime) && Number.isFinite(a.cueTime))
            .map((a) => ({ videoTime: Number(a.videoTime), cueTime: Number(a.cueTime) }))
        : [];
      map[key] = {
        offsetSec: Math.round(offsetSec * 100) / 100,
        syncRate: Math.round(syncRate * 10000) / 10000,
        anchors,
        updatedAt: Date.now()
      };
      const entries = Object.entries(map);
      if (entries.length > MAX_SAVED_VIDEO_SYNCS) {
        entries.sort((a, b) => (b[1]?.updatedAt || 0) - (a[1]?.updatedAt || 0));
        const trimmed = {};
        for (const [k, v] of entries.slice(0, MAX_SAVED_VIDEO_SYNCS)) trimmed[k] = v;
        await chrome.storage.local.set({ [STORAGE_KEYS.VIDEO_SYNCS]: trimmed });
        return;
      }
    }
    await chrome.storage.local.set({ [STORAGE_KEYS.VIDEO_SYNCS]: map });
  } catch {
    // Ignore storage quota errors
  }
}

function base64ToUint8Array(b64) {
  const binary = atob(b64);
  const len = binary.length;
  const out = new Uint8Array(len);
  for (let i = 0; i < len; i++) out[i] = binary.charCodeAt(i);
  return out;
}

async function ensureOffscreenDocument() {
  if (!chrome.offscreen) {
    throw new Error('目前瀏覽器不支援 Offscreen 音訊收音');
  }
  const offscreenUrl = chrome.runtime.getURL(OFFSCREEN_URL);
  if (typeof chrome.runtime.getContexts === 'function') {
    const existing = await chrome.runtime.getContexts({
      contextTypes: ['OFFSCREEN_DOCUMENT'],
      documentUrls: [offscreenUrl]
    });
    if (existing.length > 0) return;
  }
  try {
    await chrome.offscreen.createDocument({
      url: OFFSCREEN_URL,
      reasons: ['USER_MEDIA'],
      justification: 'Capture a short 9–12s tab audio sample on user click to automatically synchronize subtitles.'
    });
  } catch (err) {
    if (!/single offscreen document/i.test(err?.message || '')) throw err;
  }
}

async function closeOffscreenDocument() {
  try {
    if (chrome.offscreen && typeof chrome.offscreen.closeDocument === 'function') {
      await chrome.offscreen.closeDocument();
    }
  } catch {
    // Ignore if already closed
  }
}

const VIDEO_FRAME_PREFIX = 'cuetap_video_frame_';

async function saveVideoFrameForTab(tabId, frameId) {
  if (tabId == null || typeof frameId !== 'number') return;
  activeVideoFrameByTab.set(tabId, frameId);
  try {
    await chrome.storage.session.set({ [`${VIDEO_FRAME_PREFIX}${tabId}`]: frameId });
  } catch {
    // Ignore
  }
}

async function getVideoFrameIdForTab(tabId) {
  if (activeVideoFrameByTab.has(tabId)) {
    return activeVideoFrameByTab.get(tabId);
  }
  try {
    const fKey = `${VIDEO_FRAME_PREFIX}${tabId}`;
    const tKey = `${STORAGE_KEYS.TRANSCRIPT_SESSION}_${tabId}`;
    const res = await chrome.storage.session.get([fKey, tKey]);
    if (typeof res[fKey] === 'number') {
      activeVideoFrameByTab.set(tabId, res[fKey]);
      return res[fKey];
    }
    if (res[tKey] && typeof res[tKey].frameId === 'number') {
      activeVideoFrameByTab.set(tabId, res[tKey].frameId);
      return res[tKey].frameId;
    }
  } catch {
    // Ignore
  }
  return null;
}

async function discoverVideoFrameForTab(tabId) {
  // Broadcast a ping to ALL frames; every frame with a <video> phones home with REGISTER_VIDEO_FRAME
  activeVideoFrameByTab.delete(tabId);
  chrome.tabs.sendMessage(tabId, { type: 'PING_VIDEO_FRAME' }).catch(() => {});
  for (let i = 0; i < 6; i++) {
    await new Promise((r) => setTimeout(r, 45));
    if (activeVideoFrameByTab.has(tabId)) {
      return activeVideoFrameByTab.get(tabId);
    }
  }
  return null;
}

async function sendToVideoFrame(tabId, message) {
  let frameId = await getVideoFrameIdForTab(tabId);
  if (frameId != null) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, message, { frameId });
      if (resp) return resp;
    } catch {
      // Frame may have navigated or reloaded; re-discover below
    }
  }

  // Actively discover cross-origin video iframe (prevents top frame 0 from swallowing message)
  frameId = await discoverVideoFrameForTab(tabId);
  if (frameId != null) {
    try {
      const resp = await chrome.tabs.sendMessage(tabId, message, { frameId });
      if (resp) return resp;
    } catch {
      // Fall through
    }
  }

  try {
    return await chrome.tabs.sendMessage(tabId, message);
  } catch {
    return null;
  }
}

function resolveSttProviderChain(settings) {
  // Always prefer dedicated word-timestamp Whisper models over LLM audio when keys are available
  const chain = [];
  if (settings.groqApiKey) chain.push('groq');
  if (settings.openaiApiKey) chain.push('openai');
  if (settings.geminiApiKey) chain.push('gemini');
  return chain;
}

function resolveSttProvider(settings) {
  const chain = resolveSttProviderChain(settings);
  return chain[0] || 'vad';
}

function normalizeIsoLang(langHint) {
  const code = String(langHint || '').trim().toLowerCase().split(/[-_]/)[0];
  const valid = new Set(['en', 'ja', 'ko', 'zh', 'es', 'fr', 'de', 'it', 'pt', 'ru', 'th', 'vi']);
  return valid.has(code) ? code : '';
}

function parseWhisperVerboseResponse(data) {
  const segments =
    Array.isArray(data?.segments) && data.segments.length
      ? data.segments.map((s) => ({
          start: Number(s.start) || 0,
          end: Number(s.end) || 0,
          text: String(s.text || '').trim()
        }))
      : data?.text
      ? [{ start: 0, end: 8, text: String(data.text).trim() }]
      : [];

  const rawWords =
    Array.isArray(data?.words) && data.words.length
      ? data.words
      : Array.isArray(data?.segments)
      ? data.segments.flatMap((s) => (Array.isArray(s?.words) ? s.words : []))
      : [];

  const words = rawWords
    .map((w) => ({
      word: String(w.word || w.text || '').trim(),
      start: Number(w.start) || 0,
      end: Number(w.end) || 0
    }))
    .filter((w) => w.word);

  return { segments, words, language: String(data?.language || '') };
}

async function postWhisperTranscription(endpoint, apiKey, model, audioBase64, mimeType, langHint, withWordGranularity = true, timeoutMs = 22000) {
  const cleanMime = (mimeType || 'audio/wav').split(';')[0];
  const ext = cleanMime.includes('wav') ? 'wav' : cleanMime.includes('ogg') ? 'ogg' : 'webm';
  const bytes = base64ToUint8Array(audioBase64);
  const form = new FormData();
  form.append('file', new Blob([bytes], { type: cleanMime }), `clip.${ext}`);
  form.append('model', model);
  form.append('response_format', 'verbose_json');
  if (withWordGranularity) {
    form.append('timestamp_granularities[]', 'segment');
    form.append('timestamp_granularities[]', 'word');
  }
  form.append('temperature', '0');
  const iso = normalizeIsoLang(langHint);
  if (iso) form.append('language', iso);

  const resp = await fetchWithTimeout(
    endpoint,
    {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}` },
      body: form
    },
    timeoutMs
  );
  if (resp.status === 400 && withWordGranularity) {
    return postWhisperTranscription(endpoint, apiKey, model, audioBase64, mimeType, langHint, false, timeoutMs);
  }
  if (!resp.ok) {
    let detail = '';
    try {
      const errJson = await resp.json();
      detail = errJson?.error?.message ? ` (${String(errJson.error.message).slice(0, 100)})` : '';
    } catch {
      // Ignore parse error
    }
    throw new Error(`Whisper HTTP ${resp.status}${detail}`);
  }
  return parseWhisperVerboseResponse(await resp.json());
}

async function transcribeWithGroqWhisper(audioBase64, mimeType, settings, langHint) {
  return postWhisperTranscription(
    'https://api.groq.com/openai/v1/audio/transcriptions',
    settings.groqApiKey,
    'whisper-large-v3-turbo',
    audioBase64,
    mimeType,
    langHint,
    true,
    22000
  );
}

async function transcribeWithOpenAiWhisper(audioBase64, mimeType, settings, langHint) {
  const base = validateOpenAiBaseUrl(settings.openaiBaseUrl || 'https://api.openai.com/v1');
  return postWhisperTranscription(
    `${base}/audio/transcriptions`,
    settings.openaiApiKey,
    'whisper-1',
    audioBase64,
    mimeType,
    langHint,
    true,
    25000
  );
}

async function transcribeWithGeminiAudio(audioBase64, mimeType, settings, langHint) {
  const model = settings.geminiModel || 'gemini-3.5-flash-lite';
  const cleanMime = (mimeType || 'audio/webm').split(';')[0];
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;
  const langNote = langHint && langHint !== 'auto' ? `Expected spoken language: ${langHint}.` : '';
  const prompt = `Transcribe every spoken utterance in this short audio clip with precise timestamps in seconds (to 0.1s) relative to clip start (0.0). IMPORTANT: exclude any leading silence before the first spoken word—start each segment at the exact moment speech begins. ${langNote}
Return ONE single JSON object only:
{"segments": [{"start": 1.4, "end": 3.8, "text": "spoken line"}]}
Keep the original spoken language. Exclude sound effects or music.`;

  const audioSchema = {
    type: 'OBJECT',
    properties: {
      segments: {
        type: 'ARRAY',
        items: {
          type: 'OBJECT',
          properties: {
            start: { type: 'NUMBER' },
            end: { type: 'NUMBER' },
            text: { type: 'STRING' }
          },
          required: ['start', 'end', 'text']
        }
      }
    },
    required: ['segments']
  };

  const sendReq = async (withSchema) => {
    const generationConfig = {
      temperature: 0.1,
      responseMimeType: 'application/json',
      maxOutputTokens: 1400
    };
    if (withSchema) generationConfig.responseSchema = audioSchema;
    return fetchWithTimeout(
      url,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [
            {
              role: 'user',
              parts: [
                { inline_data: { mime_type: cleanMime, data: audioBase64 } },
                { text: prompt }
              ]
            }
          ],
          generationConfig
        })
      },
      25000
    );
  };

  let resp = await sendReq(true);
  if (resp.status === 400) {
    resp = await sendReq(false);
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(formatFriendlyApiError('Gemini Audio', resp.status, errText, resp.headers?.get?.('retry-after') || ''));
  }
  const data = await resp.json();
  const parts = data?.candidates?.[0]?.content?.parts || [];
  const nonThoughtText = parts
    .filter((p) => p && !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('\n');
  const text = nonThoughtText || parts.map((p) => (p && typeof p.text === 'string' ? p.text : '')).join('\n');
  const parsed = extractJsonObject(text);
  const rawSegments = Array.isArray(parsed)
    ? parsed
    : Array.isArray(parsed?.segments)
      ? parsed.segments
      : parsed?.text
        ? [parsed]
        : [];
  const segments = rawSegments
    .map((s) => ({
      start: Number(s?.start) || 0,
      end: Number(s?.end) || 0,
      text: String(s?.text || '').trim()
    }))
    .filter((s) => s.text);
  return { segments, words: [], language: '' };
}

function broadcastAutoSyncStatus(tabId, statusObj) {
  chrome.runtime
    .sendMessage({ type: 'AUTO_SYNC_STATUS', tabId, ...statusObj })
    .catch(() => {});
  chrome.tabs
    .sendMessage(tabId, { type: 'AUTO_SYNC_STATUS', ...statusObj })
    .catch(() => {});
}

async function handleRunAutoSync(message, sender) {
  let tabId = message?.tabId ?? sender?.tab?.id ?? null;
  if (tabId == null) {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    tabId = activeTab?.id ?? null;
  }
  if (tabId == null) {
    return { ok: false, error: '找不到作用中的影片分頁' };
  }
  if (inFlightAutoSyncTabs.size > 0) {
    return {
      ok: false,
      error: inFlightAutoSyncTabs.has(tabId)
        ? '正在進行自動對軸中，請稍候幾秒…'
        : '另一個分頁正在執行自動對軸，請待完成後再試…'
    };
  }

  inFlightAutoSyncTabs.add(tabId);
  let usedOffscreen = false;

  try {
    const settings = await getSettings();
    const tabMeta = await chrome.tabs.get(tabId).catch(() => null);
    const tabUrl = tabMeta?.url || sender?.tab?.url || '';
    if (tabUrl && !/^https?:\/\//i.test(tabUrl)) {
      return { ok: false, error: '無法在瀏覽器系統頁面執行自動對軸，請切換至影片分頁後再試' };
    }
    const tabHost = normalizeSiteDomain(tabUrl);
    if (tabHost && isSiteDisabled(tabHost, settings.disabledSites)) {
      return { ok: false, error: `${tabHost} 目前在過濾名單中，請先於 CueTap 彈窗點「在此網站啟用」` };
    }
    const beforeCtx = await sendToVideoFrame(tabId, { type: 'GET_SYNC_CONTEXT' });
    if (!beforeCtx?.hasVideo) {
      return {
        ok: false,
        error: '目前分頁尚未偵測到影片播放器（若剛更新或重新載入 CueTap，請先按 F5 重新整理此影片分頁）'
      };
    }
    if (beforeCtx.paused) {
      return { ok: false, error: '請先播放影片（不要暫停），再按自動對軸' };
    }
    if (beforeCtx.muted || beforeCtx.volume === 0) {
      return { ok: false, error: '影片目前為靜音狀態，請先開啟音量再按自動對軸' };
    }
    if (!Array.isArray(beforeCtx.cues) || beforeCtx.cues.length < 2) {
      return { ok: false, error: '目前沒有可用的字幕時間軸可校正（請先載入或開啟字幕）' };
    }

    const sttChain = resolveSttProviderChain(settings);
    let sttProvider = sttChain[0] || 'vad';
    const useAiStt = sttChain.length > 0;
    const durationMs = useAiStt ? 12000 : 14000;

    broadcastAutoSyncStatus(tabId, {
      state: 'capturing',
      provider: sttProvider,
      durationSec: Math.round(durationMs / 1000)
    });

    // Capture audio via tabCapture + Offscreen (bypasses cross-origin video CORS)
    let capture = null;
    let tabCaptureNeedsInvoke = false;

    if (chrome.tabCapture && typeof chrome.tabCapture.getMediaStreamId === 'function') {
      try {
        const streamId = await chrome.tabCapture.getMediaStreamId({ targetTabId: tabId });
        await ensureOffscreenDocument();
        usedOffscreen = true;
        capture = await chrome.runtime.sendMessage({
          target: 'offscreen',
          type: 'OFFSCREEN_CAPTURE_AUDIO',
          payload: {
            streamId,
            durationMs,
            frameMs: 100,
            recordAudio: useAiStt
          }
        });
      } catch (err) {
        const msg = err?.message || String(err);
        if (/not been invoked|activeTab|permission/i.test(msg)) {
          tabCaptureNeedsInvoke = true;
        }
      }
    }

    if (capture?.silentAudio) {
      return {
        ok: false,
        error: capture.error || '未偵測到影片人聲或音訊輸出，請於角色說話時重試'
      };
    }

    // Graceful fallback: direct same-origin video.captureStream() inside the player frame
    if (!capture?.ok) {
      const fallbackCap = await sendToVideoFrame(tabId, {
        type: 'CAPTURE_VIDEO_AUDIO_FALLBACK',
        durationMs,
        frameMs: 100,
        recordAudio: useAiStt
      });
      if (fallbackCap?.ok) {
        capture = fallbackCap;
      } else if (tabCaptureNeedsInvoke) {
        return {
          ok: false,
          needsActionClick: true,
          error: '請點擊瀏覽器右上角 CueTap 圖示（或學習側欄）中的「自動對軸」來授權分頁收音'
        };
      } else if (!chrome.tabCapture || typeof chrome.tabCapture.getMediaStreamId !== 'function') {
        return {
          ok: false,
          error:
            fallbackCap?.error ||
            '無法擷取此網站音訊（Firefox 不支援跨網域分頁收音，請改用側欄「對齊此句」或手動 ±0.5s 微調）'
        };
      } else {
        return {
          ok: false,
          error: capture?.error || fallbackCap?.error || '無法擷取影片音訊（此網站可能受 DRM 保護，請改用側欄「對齊此句」手動快校）'
        };
      }
    }

    const playbackRate = Number(beforeCtx.playbackRate) || 1;

    // Verify playback wasn't paused, buffered heavily, or seeked mid-capture
    const afterCtx = await sendToVideoFrame(tabId, { type: 'GET_SYNC_CONTEXT' });
    if (afterCtx?.hasVideo) {
      const actualVideoDelta = afterCtx.currentTime - beforeCtx.currentTime;
      const wallSpanSec =
        beforeCtx.wallNow && afterCtx.wallNow && afterCtx.wallNow > beforeCtx.wallNow
          ? (afterCtx.wallNow - beforeCtx.wallNow) / 1000
          : (capture.actualDurationMs || durationMs) / 1000;
      const expectedVideoDelta = wallSpanSec * playbackRate;
      const minAudioVideoDelta =
        capture.exactAudioDurationSec > 4 ? capture.exactAudioDurationSec * playbackRate - 2.0 : 1.5;
      if (
        actualVideoDelta < Math.max(1.5, minAudioVideoDelta) ||
        Math.abs(actualVideoDelta - expectedVideoDelta) > Math.max(2.6, expectedVideoDelta * 0.32)
      ) {
        return { ok: false, error: '收音期間偵測到跳轉、暫停或網路卡頓緩衝，請保持流暢播放後重試' };
      }
    }

    // Dual-clock bracketing: anchors PCM sample #0 using exactAudioDurationSec + afterCtx back-projection
    const clockSync = resolveCaptureStartVideoTime(beforeCtx, afterCtx, capture, playbackRate);
    const exactCaptureStartVideoTime = clockSync.videoTime;
    const effectiveFrameMs =
      Array.isArray(capture.vadEnvelope) && capture.vadEnvelope.length > 1 && capture.actualDurationMs
        ? capture.actualDurationMs / capture.vadEnvelope.length
        : capture.frameMs || 100;

    broadcastAutoSyncStatus(tabId, { state: 'analyzing', provider: sttProvider });

    let result = null;
    let sttError = '';
    let sttOut = null;
    // Only pass explicit language hint if user manually picked sourceLang; let Whisper auto-detect otherwise
    // (prevents hallucinations when watching English audio with Chinese subtitles!)
    const langHint = settings.sourceLang && settings.sourceLang !== 'auto' ? settings.sourceLang : 'auto';

    if (useAiStt && capture.audioBase64) {
      for (const candidateProvider of sttChain) {
        try {
          sttProvider = candidateProvider;
          let candidateOut = null;
          if (candidateProvider === 'groq') {
            candidateOut = await transcribeWithGroqWhisper(capture.audioBase64, capture.mimeType, settings, langHint);
          } else if (candidateProvider === 'gemini') {
            candidateOut = await transcribeWithGeminiAudio(capture.audioBase64, capture.mimeType, settings, langHint);
          } else if (candidateProvider === 'openai') {
            candidateOut = await transcribeWithOpenAiWhisper(capture.audioBase64, capture.mimeType, settings, langHint);
          }
          if (candidateOut && (candidateOut.segments.length || candidateOut.words.length)) {
            sttOut = candidateOut;
            sttError = '';
            result = alignByTranscriptMatch(sttOut.segments, beforeCtx.cues, exactCaptureStartVideoTime, {
              maxSearchSec: 240,
              currentOffsetSec: beforeCtx.offsetSec,
              currentSyncRate: beforeCtx.syncRate,
              playbackRate,
              words: sttOut.words
            });

            // Fine 20ms acoustic onset refinement for coarse LLM timestamps (e.g. Gemini Audio without word timestamps)
            if (
              result?.ok &&
              result.method === 'ai-stt' &&
              !result.wordAnchored &&
              Array.isArray(capture.fineVadEnvelope) &&
              capture.fineVadEnvelope.length >= 60
            ) {
              const refined = refineOffsetWithAcousticOnset(
                result.offsetSec,
                capture.fineVadEnvelope,
                capture.fineFrameMs || 20,
                beforeCtx.cues,
                exactCaptureStartVideoTime,
                {
                  maxRefineSec: 1.8,
                  currentSyncRate: beforeCtx.syncRate,
                  playbackRate
                }
              );
              if (refined.applied) {
                result.offsetSec = refined.offsetSec;
                result.acousticRefined = true;
                result.alreadySynced = Math.abs(result.offsetSec - (Number(beforeCtx.offsetSec) || 0)) <= 0.18;
              }
            }

            // Cross-language fallback: if text didn't match (e.g. English audio + Chinese subtitles),
            // use Whisper's music-free speech timestamps as a clean AI-VAD rhythm mask!
            if (!result?.ok) {
              const clipDurSec =
                capture.exactAudioDurationSec > 0
                  ? capture.exactAudioDurationSec
                  : (capture.actualDurationMs || durationMs) / 1000;
              const aiVadEnv = buildSpeechEnvelopeFromSegments(sttOut.segments, sttOut.words, clipDurSec, 100);
              if (aiVadEnv.length >= 30) {
                const aiVadRes = alignByVadCorrelation(aiVadEnv, 100, beforeCtx.cues, exactCaptureStartVideoTime, {
                  maxShiftSec: 60,
                  currentOffsetSec: beforeCtx.offsetSec,
                  currentSyncRate: beforeCtx.syncRate,
                  playbackRate,
                  minScore: 0.30,
                  minZScore: 2.3,
                  minPeakMargin: 0.05,
                  methodTag: 'ai-vad'
                });
                if (aiVadRes.ok) {
                  result = aiVadRes;
                }
              }
            }
            if (result?.ok) break;
          }
        } catch (err) {
          sttError = err?.message || String(err);
        }
      }
    }

    // If user configured an AI STT provider and every AI STT call failed, report the exact API error
    // instead of silently letting noisy local VAD jump to a bogus offset!
    if (useAiStt && sttError && !result?.ok) {
      return {
        ok: false,
        error: `AI 自動對軸失敗（${sttProvider.toUpperCase()}：${sttError}）。為避免誤調已保留原時間軸，請至側欄「AI 設定」檢查金鑰或點「測試連線」`
      };
    }

    // Offline local FFT VAD correlation (only when no AI STT key is configured)
    if (!useAiStt && !result?.ok && Array.isArray(capture.vadEnvelope) && capture.vadEnvelope.length >= 25) {
      const vadRes = alignByVadCorrelation(
        capture.vadEnvelope,
        effectiveFrameMs,
        beforeCtx.cues,
        exactCaptureStartVideoTime,
        {
          maxShiftSec: 30,
          currentOffsetSec: beforeCtx.offsetSec,
          currentSyncRate: beforeCtx.syncRate,
          playbackRate,
          minScore: 0.38,
          minZScore: 2.8,
          minPeakMargin: 0.09
        }
      );
      result = vadRes;
    }

    if (!result?.ok) {
      const heardPreview = sttOut?.segments?.[0]?.text
        ? `（聽到：「${sttOut.segments[0].text.slice(0, 28)}」）`
        : '';
      const baseReason = result?.reason || '無法在目前片段找到足夠語音特徵，請於角色說話時再試一次';
      return { ok: false, error: `${baseReason}${heardPreview}` };
    }

    // Apply corrected offset to the video overlay immediately
    const anchorCueTime = exactCaptureStartVideoTime * result.syncRate + result.offsetSec;
    const anchor = { videoTime: exactCaptureStartVideoTime, cueTime: anchorCueTime };
    const frameRes = await sendToVideoFrame(tabId, {
      type: 'VIDEO_COMMAND',
      command: 'SET_SYNC_STATE',
      value: {
        offsetSec: result.offsetSec,
        syncRate: result.syncRate,
        method: result.method,
        wordAnchored: Boolean(result.wordAnchored),
        acousticRefined: Boolean(result.acousticRefined),
        lockedCueCount: Number(result.lockedCueCount) || 0,
        provider: result.method === 'ai-stt' || result.method === 'ai-vad' ? sttProvider : 'vad',
        confidence: result.confidence,
        matchedText: result.matchedText || '',
        anchor
      }
    });

    const finalOffset =
      typeof frameRes?.offsetSec === 'number' && Number.isFinite(frameRes.offsetSec)
        ? frameRes.offsetSec
        : result.offsetSec;
    const finalRate =
      typeof frameRes?.syncRate === 'number' && Number.isFinite(frameRes.syncRate)
        ? frameRes.syncRate
        : result.syncRate;
    const finalAnchors = Array.isArray(frameRes?.anchors) ? frameRes.anchors : [anchor];

    const tabInfo = await chrome.tabs.get(tabId).catch(() => null);
    await persistVideoSync(tabInfo?.url || sender?.tab?.url || '', {
      offsetSec: finalOffset,
      syncRate: finalRate,
      anchors: finalAnchors
    });

    const payload = {
      ok: true,
      offsetSec: finalOffset,
      syncRate: finalRate,
      alreadySynced: Boolean(result.alreadySynced),
      anchorCount: finalAnchors.length,
      method: result.method,
      wordAnchored: Boolean(result.wordAnchored),
      acousticRefined: Boolean(result.acousticRefined),
      lockedCueCount: Number(result.lockedCueCount) || 0,
      captureMode: capture.captureMode || 'media-recorder',
      clockSource: clockSync.source,
      provider: result.method === 'ai-stt' || result.method === 'ai-vad' ? sttProvider : 'vad',
      confidence: result.confidence,
      matchedText: result.matchedText || ''
    };
    chrome.runtime.sendMessage({ type: 'SYNC_STATE_UPDATED', tabId, ...payload }).catch(() => {});
    return payload;
  } finally {
    inFlightAutoSyncTabs.delete(tabId);
    broadcastAutoSyncStatus(tabId, { state: 'idle' });
    if (usedOffscreen) {
      await closeOffscreenDocument();
    }
  }
}

async function broadcastToAllTabs(message) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id != null && (!tab.url || /^https?:\/\//i.test(tab.url))) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      }
    }
  } catch {
    // Ignore
  }
}

// --- Top-level synchronous listener registration ---

chrome.tabs.onRemoved.addListener((tabId) => {
  activeVideoFrameByTab.delete(tabId);
  activeCueByTab.delete(tabId);
  inFlightAutoSyncTabs.delete(tabId);
  chrome.storage.session
    .remove([`${STORAGE_KEYS.TRANSCRIPT_SESSION}_${tabId}`, `${VIDEO_FRAME_PREFIX}${tabId}`])
    .catch(() => {});
});

chrome.runtime.onInstalled.addListener(async (details) => {
  if (details.reason === 'install') {
    const existing = await chrome.storage.local.get(STORAGE_KEYS.SETTINGS);
    if (!existing[STORAGE_KEYS.SETTINGS]) {
      await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: DEFAULT_SETTINGS });
    }
  }

  try {
    await chrome.contextMenus.removeAll();
    chrome.contextMenus.create({
      id: 'cuetap-translate-selection',
      title: '用 CueTap 翻譯選取文字：「%s」',
      contexts: ['selection']
    });
    chrome.contextMenus.create({
      id: 'cuetap-open-sidepanel',
      title: '開啟 CueTap 學習中心側欄',
      contexts: ['page', 'video', 'selection']
    });
  } catch {
    // Ignore duplicate context menu errors
  }
});

chrome.contextMenus.onClicked.addListener(async (info, tab) => {
  if (info.menuItemId === 'cuetap-open-sidepanel' && tab?.windowId != null) {
    try {
      const fxSidebar = globalThis.browser?.sidebarAction;
      if (chrome.sidePanel && typeof chrome.sidePanel.open === 'function') {
        await chrome.sidePanel.open({ windowId: tab.windowId });
      } else if (fxSidebar && typeof fxSidebar.open === 'function') {
        await fxSidebar.open();
      }
    } catch {
      // Ignore if sidePanel/sidebarAction cannot open
    }
    return;
  }

  if (info.menuItemId === 'cuetap-translate-selection' && info.selectionText && tab?.id != null) {
    const word = info.selectionText.trim();
    const lookup = await handleLookupWord({ word, sentence: word });
    try {
      await chrome.tabs.sendMessage(tab.id, {
        type: 'SHOW_SELECTION_TOAST',
        payload: { word, lookup }
      });
    } catch {
      // Fallback badge flash confirmation (auto-cleared after 3s)
      await chrome.action.setBadgeText({ text: 'OK', tabId: tab.id }).catch(() => {});
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981', tabId: tab.id }).catch(() => {});
      setTimeout(() => {
        chrome.action.setBadgeText({ text: '', tabId: tab.id }).catch(() => {});
      }, 3000);
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  if (sender?.id && sender.id !== chrome.runtime.id) {
    return;
  }
  const fromUi = isExtensionUiSender(sender);

  (async () => {
    try {
      switch (message?.type) {
        case 'GET_SETTINGS': {
          const settings = await getSettings();
          const topHost = normalizeSiteDomain(sender?.tab?.url || '');
          sendResponse({
            ok: true,
            settings: fromUi ? settings : sanitizeSettingsForContent(settings),
            topHost
          });
          return;
        }
        case 'UPDATE_SETTINGS': {
          const current = await getSettings();
          const cleanPatch = fromUi
            ? sanitizeSettingPatch(message.payload, { allowSecrets: true })
            : sanitizeSettingPatch(message.payload, {
                allowSecrets: false,
                allowedKeys: CONTENT_ALLOWED_SETTING_KEYS
              });
          const next = { ...current, ...cleanPatch };
          await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
          const safeNext = sanitizeSettingsForContent(next);
          await broadcastToAllTabs({ type: 'SETTINGS_CHANGED', settings: safeNext });
          chrome.runtime.sendMessage({ type: 'SETTINGS_CHANGED', settings: safeNext }).catch(() => {});
          sendResponse({ ok: true, settings: fromUi ? next : safeNext });
          return;
        }
        case 'TRANSLATE_BATCH': {
          const settings = await getSettings();
          const texts = Array.isArray(message.texts)
            ? message.texts.slice(0, 30).map((t) => String(t || '').slice(0, 500))
            : [];
          const translations = await translateBatchWithSettings(texts, settings);
          sendResponse({ ok: true, translations });
          return;
        }
        case 'LOOKUP_WORD': {
          const result = await handleLookupWord(message.payload || {});
          sendResponse({ ok: true, result });
          return;
        }
        case 'QUICK_GLOSS': {
          const result = await handleQuickGloss(message.payload || {});
          sendResponse({ ok: true, ...result });
          return;
        }
        case 'GET_FURIGANA': {
          const result = await handleGetFurigana(message.payload || {});
          sendResponse({ ok: true, ...result });
          return;
        }
        case 'ANALYZE_GRAMMAR': {
          const result = await handleAnalyzeGrammar(message.payload || {});
          sendResponse({ ok: true, result });
          return;
        }
        case 'FETCH_SUBTITLE_URL': {
          const rawUrl = String(message.url || '').trim();
          let parsedUrl;
          try {
            parsedUrl = new URL(rawUrl);
          } catch {
            sendResponse({ ok: false, error: 'Invalid URL' });
            return;
          }
          if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
            sendResponse({ ok: false, error: 'Unsupported URL scheme' });
            return;
          }
          if (parsedUrl.username || parsedUrl.password || isPrivateOrLocalHost(parsedUrl.hostname)) {
            sendResponse({ ok: false, error: 'Blocked private or credentialed URL' });
            return;
          }

          // Only attach same-origin credentials when the target shares origin with the requesting frame/tab
          let sameOrigin = false;
          try {
            const senderOrigin = new URL(sender?.url || sender?.tab?.url || '').origin;
            sameOrigin = Boolean(senderOrigin && senderOrigin === parsedUrl.origin);
          } catch {
            sameOrigin = false;
          }

          const resp = await fetchWithTimeout(
            parsedUrl.toString(),
            { credentials: sameOrigin ? 'same-origin' : 'omit' },
            15000
          );
          if (!resp.ok) {
            sendResponse({ ok: false, error: `HTTP ${resp.status}` });
            return;
          }
          const ct = (resp.headers.get('content-type') || '').toLowerCase();
          if (
            ct.includes('text/html') ||
            ct.includes('javascript') ||
            ct.startsWith('image/') ||
            ct.startsWith('video/') ||
            ct.startsWith('audio/')
          ) {
            sendResponse({ ok: false, error: 'Unsupported subtitle content-type' });
            return;
          }
          const cl = Number(resp.headers.get('content-length') || 0);
          if (cl > MAX_SUBTITLE_FETCH_BYTES) {
            sendResponse({ ok: false, error: 'Subtitle payload too large' });
            return;
          }
          const text = await resp.text();
          if (text.length > MAX_SUBTITLE_FETCH_BYTES) {
            sendResponse({ ok: false, error: 'Subtitle payload too large' });
            return;
          }
          if (!looksLikeSubtitleContent(text)) {
            sendResponse({ ok: false, error: 'Response is not a recognized subtitle format' });
            return;
          }
          sendResponse({ ok: true, text, contentType: resp.headers.get('content-type') || '' });
          return;
        }
        case 'GET_VOCAB': {
          const vocab = await getVocab();
          const wordLevels = buildWordLevels(vocab);
          if (!fromUi) {
            sendResponse({
              ok: true,
              words: vocab.map((c) => c.normalizedWord),
              wordLevels
            });
            return;
          }
          sendResponse({ ok: true, vocab, wordLevels });
          return;
        }
        case 'SAVE_VOCAB': {
          const vocab = await getVocab();
          const p = message.payload || {};
          const norm = String(p.word || '').trim().toLowerCase();
          if (!norm) {
            sendResponse({ ok: false, error: 'Missing word' });
            return;
          }
          const cleanThumb = sanitizeThumbnail(p.thumbnail);
          const cleanVideoUrl = sanitizeVideoUrl(p.videoUrl || sender?.tab?.url || '');
          const existingIdx = vocab.findIndex((c) => c.normalizedWord === norm);
          let savedCard;
          if (existingIdx >= 0) {
            savedCard = {
              ...vocab[existingIdx],
              meaning: p.meaning || vocab[existingIdx].meaning,
              contextMeaning: p.contextMeaning || vocab[existingIdx].contextMeaning,
              phonetic: p.phonetic || vocab[existingIdx].phonetic,
              pos: p.pos || vocab[existingIdx].pos,
              sentence: p.sentence || vocab[existingIdx].sentence,
              sentenceTranslation: p.sentenceTranslation || vocab[existingIdx].sentenceTranslation,
              videoTitle: p.videoTitle || vocab[existingIdx].videoTitle,
              videoUrl: cleanVideoUrl || sanitizeVideoUrl(vocab[existingIdx].videoUrl),
              timestamp: p.timestamp ?? vocab[existingIdx].timestamp,
              thumbnail: cleanThumb || vocab[existingIdx].thumbnail || ''
            };
            vocab[existingIdx] = savedCard;
          } else {
            savedCard = createCard({
              ...p,
              thumbnail: cleanThumb,
              videoUrl: cleanVideoUrl,
              videoTitle: p.videoTitle || sender?.tab?.title || ''
            });
            vocab.unshift(savedCard);
          }
          await setVocab(vocab);
          await broadcastToAllTabs({
            type: 'VOCAB_UPDATED',
            words: vocab.map((c) => c.normalizedWord),
            wordLevels: buildWordLevels(vocab)
          });
          sendResponse({ ok: true, card: savedCard, count: vocab.length });
          return;
        }
        case 'DELETE_VOCAB': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const vocab = await getVocab();
          const filtered = vocab.filter((c) => c.id !== message.id);
          await setVocab(filtered);
          await broadcastToAllTabs({
            type: 'VOCAB_UPDATED',
            words: filtered.map((c) => c.normalizedWord),
            wordLevels: buildWordLevels(filtered)
          });
          sendResponse({ ok: true, vocab: filtered });
          return;
        }
        case 'REVIEW_VOCAB': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const vocab = await getVocab();
          const idx = vocab.findIndex((c) => c.id === message.id);
          if (idx === -1) {
            sendResponse({ ok: false, error: 'Card not found' });
            return;
          }
          vocab[idx] = reviewCard(vocab[idx], message.rating);
          await setVocab(vocab);
          await broadcastToAllTabs({
            type: 'VOCAB_UPDATED',
            words: vocab.map((c) => c.normalizedWord),
            wordLevels: buildWordLevels(vocab)
          });
          sendResponse({ ok: true, card: vocab[idx], vocab });
          return;
        }
        case 'EXPORT_BACKUP': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const [settings, vocab] = await Promise.all([getSettings(), getVocab()]);
          const safeSettings = {};
          for (const [k, v] of Object.entries(settings)) {
            if (!SECRET_SETTING_KEYS.has(k)) safeSettings[k] = v;
          }
          sendResponse({
            ok: true,
            backup: {
              app: 'CueTap',
              schemaVersion: 1,
              exportedAt: new Date().toISOString(),
              settings: safeSettings,
              vocab
            }
          });
          return;
        }
        case 'IMPORT_BACKUP': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const raw = message.payload;
          if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
            sendResponse({ ok: false, error: '無效的備份檔格式' });
            return;
          }
          const currentSettings = await getSettings();
          let nextSettings = { ...currentSettings };
          if (raw.settings && typeof raw.settings === 'object' && !Array.isArray(raw.settings)) {
            const safePatch = sanitizeSettingPatch(raw.settings, { allowSecrets: false });
            // Never let an untrusted backup JSON redirect the user's existing OpenAI API key to a different host
            if (safePatch.openaiBaseUrl && safePatch.openaiBaseUrl !== currentSettings.openaiBaseUrl && currentSettings.openaiApiKey) {
              delete safePatch.openaiBaseUrl;
            }
            nextSettings = { ...currentSettings, ...safePatch };
            await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: nextSettings });
            const safeNext = sanitizeSettingsForContent(nextSettings);
            await broadcastToAllTabs({ type: 'SETTINGS_CHANGED', settings: safeNext });
            chrome.runtime.sendMessage({ type: 'SETTINGS_CHANGED', settings: safeNext }).catch(() => {});
          }

          let importedCount = 0;
          const currentVocab = await getVocab();
          const byWord = new Map(currentVocab.map((c) => [c.normalizedWord, c]));
          if (Array.isArray(raw.vocab)) {
            for (const item of raw.vocab.slice(0, 5000)) {
              if (!item || !item.word) continue;
              const norm = String(item.normalizedWord || item.word).trim().toLowerCase();
              if (!norm) continue;
              if (!byWord.has(norm)) {
                const card = createCard({
                  word: item.word,
                  normalizedWord: norm,
                  meaning: item.meaning || '',
                  contextMeaning: item.contextMeaning || '',
                  phonetic: item.phonetic || '',
                  pos: item.pos || '',
                  sentence: item.sentence || '',
                  sentenceTranslation: item.sentenceTranslation || '',
                  sourceLang: item.sourceLang || 'en',
                  videoTitle: item.videoTitle || '',
                  videoUrl: sanitizeVideoUrl(item.videoUrl || ''),
                  timestamp: item.timestamp || 0,
                  thumbnail: item.thumbnail || ''
                });
                card.reps = Math.max(0, Math.min(1000, Number(item.reps) || 0));
                card.intervalDays = Math.max(0, Math.min(36500, Number(item.intervalDays) || 0));
                card.ease = Math.max(1.3, Math.min(3.5, Number(item.ease) || 2.5));
                card.lapses = Math.max(0, Math.min(1000, Number(item.lapses) || 0));
                card.dueAt = Number.isFinite(Number(item.dueAt)) ? Number(item.dueAt) : Date.now();
                if (Number.isFinite(Number(item.createdAt)) && Number(item.createdAt) > 0) {
                  card.createdAt = Number(item.createdAt);
                }
                byWord.set(norm, card);
                importedCount++;
              }
            }
          }
          const mergedVocab = Array.from(byWord.values()).sort(
            (a, b) => (b.createdAt || 0) - (a.createdAt || 0)
          );
          await setVocab(mergedVocab);
          await broadcastToAllTabs({
            type: 'VOCAB_UPDATED',
            words: mergedVocab.map((c) => c.normalizedWord),
            wordLevels: buildWordLevels(mergedVocab)
          });
          sendResponse({
            ok: true,
            importedCount,
            totalVocab: mergedVocab.length,
            settings: nextSettings,
            vocab: mergedVocab
          });
          return;
        }
        case 'UPDATE_TRANSCRIPT': {
          const tabId = sender?.tab?.id;
          if (tabId != null) {
            activeVideoFrameByTab.set(tabId, sender.frameId ?? 0);
            const payload = {
              tabId,
              frameId: sender.frameId ?? 0,
              videoTitle: message.payload?.videoTitle || sender.tab.title || '',
              videoUrl: sender.tab.url || message.payload?.videoUrl || '',
              source: message.payload?.source || '',
              trackLabel: message.payload?.trackLabel || '',
              cues: (message.payload?.cues || []).slice(0, 2500),
              activeIndex: message.payload?.activeIndex ?? -1,
              offsetSec: Number(message.payload?.offsetSec) || 0,
              syncRate: Number(message.payload?.syncRate) || 1,
              updatedAt: Date.now()
            };
            await chrome.storage.session.set({
              [`${STORAGE_KEYS.TRANSCRIPT_SESSION}_${tabId}`]: payload,
              [STORAGE_KEYS.TRANSCRIPT_SESSION]: payload
            });
            chrome.runtime.sendMessage({ type: 'TRANSCRIPT_PUSH', payload }).catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'REGISTER_VIDEO_FRAME': {
          const tabId = sender?.tab?.id;
          if (tabId != null && typeof sender.frameId === 'number') {
            await saveVideoFrameForTab(tabId, sender.frameId);
          }
          sendResponse({ ok: true });
          return;
        }
        case 'GET_ACTIVE_FRAME_STATUS': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          let tabId = message.tabId ?? sender?.tab?.id ?? null;
          let tabUrl = sender?.tab?.url || '';
          if (tabId == null) {
            const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
            tabId = activeTab?.id ?? null;
            tabUrl = activeTab?.url || '';
          } else if (!tabUrl) {
            const tabInfo = await chrome.tabs.get(tabId).catch(() => null);
            tabUrl = tabInfo?.url || '';
          }
          const settings = await getSettings();
          const siteHost = normalizeSiteDomain(tabUrl);
          const siteDisabled = isSiteDisabled(siteHost, settings.disabledSites);
          if (tabId == null || siteDisabled) {
            sendResponse({ ok: true, hasVideo: false, siteHost, siteDisabled });
            return;
          }
          const frameResp = await sendToVideoFrame(tabId, { type: 'GET_FRAME_STATUS' });
          sendResponse({
            ok: true,
            siteHost,
            siteDisabled: false,
            ...(frameResp && typeof frameResp === 'object' ? frameResp : { hasVideo: false })
          });
          return;
        }
        case 'UPDATE_ACTIVE_CUE': {
          const tabId = sender?.tab?.id;
          if (tabId != null) {
            if (sender.frameId != null) await saveVideoFrameForTab(tabId, sender.frameId);
            const activeIndex = typeof message.activeIndex === 'number' ? message.activeIndex : -1;
            const displayIndex = typeof message.displayIndex === 'number' ? message.displayIndex : activeIndex;
            activeCueByTab.set(tabId, { activeIndex, displayIndex, updatedAt: Date.now() });
            chrome.runtime
              .sendMessage({
                type: 'ACTIVE_CUE_PUSH',
                tabId,
                activeIndex,
                displayIndex,
                isSeek: Boolean(message.isSeek),
                currentTime: message.currentTime
              })
              .catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'SYNC_STATE_REPORT': {
          const tabId = sender?.tab?.id;
          const nextOffset = Number(message.offsetSec) || 0;
          const nextRate = Number(message.syncRate) || 1;
          if (!message.skipPersist && sender?.tab?.url) {
            await persistVideoSync(sender.tab.url, {
              offsetSec: nextOffset,
              syncRate: nextRate,
              anchors: Array.isArray(message.anchors) ? message.anchors : []
            });
          }
          if (tabId != null) {
            chrome.runtime
              .sendMessage({
                type: 'SYNC_STATE_UPDATED',
                tabId,
                offsetSec: nextOffset,
                syncRate: nextRate,
                anchorCount: Number(message.anchorCount) || 0,
                method: message.method || ''
              })
              .catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'GET_VIDEO_SYNC': {
          let sync = null;
          if (message.videoId) {
            sync = await getSavedVideoSync(`https://www.youtube.com/watch?v=${encodeURIComponent(String(message.videoId))}`);
          }
          if (!sync && sender?.tab?.url) {
            sync = await getSavedVideoSync(sender.tab.url);
          }
          sendResponse({ ok: true, sync });
          return;
        }
        case 'RUN_AUTO_SYNC': {
          const result = await handleRunAutoSync(message, sender);
          sendResponse(result);
          return;
        }
        case 'GET_ACTIVE_TRANSCRIPT': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          let transcript = null;
          if (activeTab?.id != null) {
            const key = `${STORAGE_KEYS.TRANSCRIPT_SESSION}_${activeTab.id}`;
            const res = await chrome.storage.session.get([key, STORAGE_KEYS.TRANSCRIPT_SESSION]);
            transcript = res[key] || res[STORAGE_KEYS.TRANSCRIPT_SESSION] || null;
          } else {
            const res = await chrome.storage.session.get(STORAGE_KEYS.TRANSCRIPT_SESSION);
            transcript = res[STORAGE_KEYS.TRANSCRIPT_SESSION] || null;
          }
          if (transcript && transcript.tabId != null) {
            const live = activeCueByTab.get(transcript.tabId);
            if (live && live.updatedAt >= (transcript.updatedAt || 0)) {
              transcript = {
                ...transcript,
                activeIndex: live.activeIndex >= 0 ? live.activeIndex : live.displayIndex
              };
            }
          }
          sendResponse({ ok: true, transcript });
          return;
        }
        case 'CONTROL_ACTIVE_VIDEO': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          let frameResp = null;
          if (activeTab?.id != null) {
            frameResp = await sendToVideoFrame(activeTab.id, {
              type: 'VIDEO_COMMAND',
              command: message.command,
              value: message.value
            });
          }
          sendResponse({ ok: true, ...(frameResp && typeof frameResp === 'object' ? frameResp : {}) });
          return;
        }
        case 'AUTHORIZE_WEB_FULLSCREEN': {
          const tabId = sender?.tab?.id;
          if (tabId == null) {
            sendResponse({ ok: false });
            return;
          }
          const token =
            typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
              ? crypto.randomUUID()
              : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
          await chrome.tabs
            .sendMessage(tabId, {
              type: 'WEB_FULLSCREEN_TOKEN',
              token,
              active: Boolean(message.active)
            })
            .catch(() => {});
          sendResponse({ ok: true, token });
          return;
        }
        case 'TOGGLE_WEB_FULLSCREEN': {
          const tabId = sender?.tab?.id;
          if (tabId != null) {
            await chrome.tabs
              .sendMessage(tabId, {
                type: 'APPLY_WEB_FULLSCREEN',
                active: Boolean(message.active),
                sourceFrameId: sender.frameId ?? 0,
                sourceUrl: sender.url || message.sourceUrl || ''
              })
              .catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'TEST_AI_CONNECTION': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const stored = await getSettings();
          const patch = sanitizeSettingPatch(message.payload, { allowSecrets: true });
          const testSettings = { ...stored, ...patch };
          // Guard against sending stored OpenAI key to a newly changed baseUrl unless key was explicitly provided
          if (
            patch.openaiBaseUrl &&
            patch.openaiBaseUrl !== stored.openaiBaseUrl &&
            !Object.prototype.hasOwnProperty.call(patch, 'openaiApiKey')
          ) {
            testSettings.openaiApiKey = '';
          }
          if (testSettings.aiProvider === 'free') {
            const t0 = Date.now();
            await googleTranslateSingle('hello', 'zh-TW', 'en');
            sendResponse({ ok: true, latencyMs: Date.now() - t0, provider: 'free' });
            return;
          }
          if (testSettings.aiProvider === 'gemini' && !testSettings.geminiApiKey) {
            sendResponse({ ok: false, error: '請先填入 Gemini API Key' });
            return;
          }
          if (testSettings.aiProvider === 'groq' && !testSettings.groqApiKey) {
            sendResponse({ ok: false, error: '請先填入 Groq API Key' });
            return;
          }
          if (testSettings.aiProvider === 'openai' && !testSettings.openaiApiKey) {
            sendResponse({ ok: false, error: '請先填入 OpenAI API Key' });
            return;
          }
          const t0 = Date.now();
          const res = await callAIJson('Reply with strict JSON: {"ok": true}', testSettings);
          if (res && typeof res === 'object') {
            sendResponse({
              ok: true,
              latencyMs: Date.now() - t0,
              provider: testSettings.aiProvider
            });
          } else {
            sendResponse({ ok: false, error: '未取得有效 AI 回應' });
          }
          return;
        }
        case 'SET_SIDEPANEL_TAB': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          await chrome.storage.session.set({ cuetap_desired_tab: String(message.tab || '') });
          chrome.runtime.sendMessage({ type: 'SWITCH_SIDEPANEL_TAB', tab: String(message.tab || '') }).catch(() => {});
          sendResponse({ ok: true });
          return;
        }
        case 'CONSUME_SIDEPANEL_TAB': {
          if (!fromUi) {
            sendResponse({ ok: false, error: 'Unauthorized sender' });
            return;
          }
          const res = await chrome.storage.session.get('cuetap_desired_tab');
          const tab = res.cuetap_desired_tab || '';
          if (tab) await chrome.storage.session.remove('cuetap_desired_tab');
          sendResponse({ ok: true, tab });
          return;
        }
        default:
          sendResponse({ ok: false, error: 'Unknown message type' });
      }
    } catch (err) {
      sendResponse({ ok: false, error: err?.message || String(err) });
    }
  })();
  return true;
});
