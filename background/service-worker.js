import { DEFAULT_SETTINGS, LEGACY_STORAGE_KEYS, STORAGE_KEYS } from '../shared/constants.js';
import { createCard, getCardMastery, reviewCard, sanitizeThumbnail } from '../shared/srs.js';

const CACHE_KEY = 'cuetap_trans_cache_v1';
const FURIGANA_CACHE_KEY = 'cuetap_furigana_cache_v1';
const MAX_CACHE_ENTRIES = 600;
const SECRET_SETTING_KEYS = new Set(['geminiApiKey', 'groqApiKey', 'openaiApiKey']);

function buildWordLevels(vocab) {
  const map = {};
  for (const c of vocab || []) {
    if (c && c.normalizedWord) {
      map[c.normalizedWord] = getCardMastery(c);
    }
  }
  return map;
}

async function getSettings() {
  const res = await chrome.storage.local.get([STORAGE_KEYS.SETTINGS, LEGACY_STORAGE_KEYS.SETTINGS]);
  if (res[STORAGE_KEYS.SETTINGS]) {
    return { ...DEFAULT_SETTINGS, ...res[STORAGE_KEYS.SETTINGS] };
  }
  if (res[LEGACY_STORAGE_KEYS.SETTINGS]) {
    const migrated = { ...DEFAULT_SETTINGS, ...res[LEGACY_STORAGE_KEYS.SETTINGS] };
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

async function googleTranslateSingle(text, targetLang = 'zh-TW', sourceLang = 'auto') {
  const sl = sourceLang && sourceLang !== 'auto' ? sourceLang : 'auto';
  const url = `https://translate.googleapis.com/translate_a/single?client=gtx&sl=${encodeURIComponent(sl)}&tl=${encodeURIComponent(targetLang)}&dt=t&dt=bd&q=${encodeURIComponent(text)}`;
  const resp = await fetch(url);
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

async function googleTranslateBatch(texts, targetLang = 'zh-TW', sourceLang = 'auto') {
  const results = {};
  if (!texts.length) return results;

  // Pack lines into chunks of ~1600 chars with a resilient delimiter
  const SEP = '\n[[LG_SEP]]\n';
  const chunks = [];
  let current = [];
  let currentLen = 0;

  for (const t of texts) {
    const clean = String(t || '').trim();
    if (!clean) continue;
    if (current.length >= 12 || currentLen + clean.length > 1500) {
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
      try {
        const res = await googleTranslateSingle(chunk[0], targetLang, sourceLang);
        results[chunk[0]] = res.translated;
      } catch {
        results[chunk[0]] = '';
      }
      continue;
    }

    const joined = chunk.join(SEP);
    try {
      const res = await googleTranslateSingle(joined, targetLang, sourceLang);
      const parts = res.translated.split(/\s*\[\[\s*LG_SEP\s*\]\]\s*/i);
      if (parts.length === chunk.length) {
        chunk.forEach((orig, i) => {
          results[orig] = parts[i].trim();
        });
      } else {
        // Fallback per-line if translator altered delimiter count
        for (const orig of chunk) {
          try {
            const single = await googleTranslateSingle(orig, targetLang, sourceLang);
            results[orig] = single.translated;
          } catch {
            results[orig] = '';
          }
        }
      }
    } catch {
      for (const orig of chunk) {
        try {
          const single = await googleTranslateSingle(orig, targetLang, sourceLang);
          results[orig] = single.translated;
        } catch {
          results[orig] = '';
        }
      }
    }
  }

  return results;
}

function extractJsonObject(rawText) {
  const str = String(rawText || '').trim();
  const fenced = str.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fenced ? fenced[1].trim() : str;
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start === -1 || end === -1 || end <= start) {
    throw new Error('AI response did not contain valid JSON');
  }
  return JSON.parse(candidate.slice(start, end + 1));
}

function hasAiConfigured(settings) {
  return (
    (settings.aiProvider === 'gemini' && Boolean(settings.geminiApiKey)) ||
    (settings.aiProvider === 'groq' && Boolean(settings.groqApiKey)) ||
    (settings.aiProvider === 'openai' && Boolean(settings.openaiApiKey)) ||
    settings.aiProvider === 'chrome-ai'
  );
}

async function callOpenAICompatibleJson({ baseUrl, apiKey, model, prompt, providerLabel = 'OpenAI' }) {
  const base = String(baseUrl || 'https://api.openai.com/v1').replace(/\/+$/, '');
  const send = async (useJsonFormat) => {
    const body = {
      model,
      temperature: 0.2,
      messages: [
        { role: 'system', content: 'You are a concise, accurate bilingual language tutor. Always respond with valid JSON only.' },
        { role: 'user', content: prompt }
      ]
    };
    if (useJsonFormat) {
      body.response_format = { type: 'json_object' };
    }
    return fetch(`${base}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${apiKey.trim()}`
      },
      body: JSON.stringify(body)
    });
  };

  let resp = await send(true);
  if (resp.status === 400) {
    // Some OpenAI-compatible models (e.g. OpenRouter free models) reject response_format
    resp = await send(false);
  }
  if (!resp.ok) {
    const errText = await resp.text();
    throw new Error(`${providerLabel} API ${resp.status}: ${errText.slice(0, 160)}`);
  }
  const json = await resp.json();
  const text = json?.choices?.[0]?.message?.content || '';
  return extractJsonObject(text);
}

async function callAIJson(prompt, settings) {
  if (settings.aiProvider === 'gemini' && settings.geminiApiKey) {
    const model = settings.geminiModel || 'gemini-3.5-flash-lite';
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(settings.geminiApiKey.trim())}`;
    const resp = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ role: 'user', parts: [{ text: prompt }] }],
        generationConfig: {
          responseMimeType: 'application/json'
        }
      })
    });
    if (!resp.ok) {
      const errText = await resp.text();
      throw new Error(`Gemini API ${resp.status}: ${errText.slice(0, 160)}`);
    }
    const json = await resp.json();
    const text = json?.candidates?.[0]?.content?.parts?.[0]?.text || '';
    return extractJsonObject(text);
  }

  if (settings.aiProvider === 'groq' && settings.groqApiKey) {
    return callOpenAICompatibleJson({
      baseUrl: 'https://api.groq.com/openai/v1',
      apiKey: settings.groqApiKey,
      model: settings.groqModel || 'openai/gpt-oss-20b',
      prompt,
      providerLabel: 'Groq'
    });
  }

  if (settings.aiProvider === 'openai' && settings.openaiApiKey) {
    return callOpenAICompatibleJson({
      baseUrl: settings.openaiBaseUrl || 'https://api.openai.com/v1',
      apiKey: settings.openaiApiKey,
      model: settings.openaiModel || 'gpt-4o-mini',
      prompt,
      providerLabel: 'OpenAI'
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

  for (const text of unique) {
    const key = `${modeTag}|${targetLang}|${text}`;
    if (cache[key]) {
      output[text] = cache[key];
    } else {
      missing.push(text);
    }
  }

  if (!missing.length) return output;

  let fetched = null;

  // Use AI scene-aware subtitle translation only when hybrid quota-saving mode is off
  if (useAiForSubs) {
    try {
      const numbered = missing.map((line, i) => `${i}: ${line}`).join('\n');
      const prompt = `Translate these video subtitle lines naturally into ${targetLang} (preserving tone and spoken nuance). Return JSON with shape {"translations": ["line0", "line1", ...]} matching exact length ${missing.length}.\n\nLines:\n${numbered}`;
      const aiRes = await callAIJson(prompt, settings);
      if (aiRes && Array.isArray(aiRes.translations) && aiRes.translations.length === missing.length) {
        fetched = {};
        missing.forEach((orig, i) => {
          fetched[orig] = String(aiRes.translations[i] || '').trim();
        });
      }
    } catch {
      // Gracefully fall back to free translator
    }
  }

  if (!fetched) {
    fetched = await googleTranslateBatch(missing, targetLang, sourceLang);
  }

  let cacheChanged = false;
  for (const orig of missing) {
    const val = fetched[orig] || '';
    output[orig] = val;
    if (val) {
      cache[`${modeTag}|${targetLang}|${orig}`] = val;
      cacheChanged = true;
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
    const resp = await fetch(`https://api.dictionaryapi.dev/api/v2/entries/en/${encodeURIComponent(word.toLowerCase())}`);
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
  const word = String(payload.word || '').trim();
  const sentence = String(payload.sentence || '').trim();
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

async function handleAnalyzeGrammar(payload) {
  const settings = await getSettings();
  const sentence = String(payload.sentence || '').trim();
  const targetLang = settings.targetLang || 'zh-TW';
  if (!sentence) return { error: 'Empty sentence' };

  const hasAI = hasAiConfigured(settings);

  if (hasAI) {
    try {
      const prompt = `Analyze the grammar and structure of this subtitle line for a language learner.
Sentence: "${sentence}"
Target explanation language: ${targetLang}.
Return strict JSON:
{
  "translation": "natural translation in ${targetLang}",
  "summary": "1 short sentence describing the tone/pragmatic nuance in ${targetLang}",
  "wordByWord": [{"word": "token", "reading": "optional reading/phonetic", "meaning": "short gloss in ${targetLang}"}],
  "structures": [{"pattern": "grammar pattern", "level": "CEFR/JLPT/TOPIK/HSK level", "title": "short name in ${targetLang}", "explanation": "clear explanation in ${targetLang}"}]
}`;
      const ai = await callAIJson(prompt, settings);
      if (ai && (ai.translation || ai.structures)) {
        return { ...ai, aiPowered: true };
      }
    } catch (err) {
      return {
        aiPowered: false,
        error: `AI 文法解析失敗：${err.message}`
      };
    }
  }

  // Fallback without AI key: provide natural translation + helpful prompt
  const trans = await googleTranslateSingle(sentence, targetLang, settings.sourceLang).catch(() => ({
    translated: ''
  }));
  return {
    aiPowered: false,
    translation: trans.translated || '',
    summary: '目前使用免費翻譯模式。於側欄「設定」填入 Gemini / OpenAI API Key 或啟用 Chrome 內建 AI，即可解鎖完整逐詞拆解與文法等級標註。',
    wordByWord: [],
    structures: []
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
  const word = String(payload?.word || '').trim();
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
  const resp = await fetch(url);
  if (!resp.ok) return '';
  const data = await resp.json();
  const romaji = data?.[0]?.[0]?.[3] || data?.[0]?.[1]?.[3] || '';
  if (!romaji) return '';
  return romajiToHiragana(romaji);
}

async function handleGetFurigana(payload) {
  const sentence = String(payload?.sentence || '').trim();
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

async function broadcastToAllTabs(message) {
  try {
    const tabs = await chrome.tabs.query({});
    for (const tab of tabs) {
      if (tab.id != null) {
        chrome.tabs.sendMessage(tab.id, message).catch(() => {});
      }
    }
  } catch {
    // Ignore
  }
}

// --- Top-level synchronous listener registration ---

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
      await chrome.sidePanel.open({ windowId: tab.windowId });
    } catch {
      // Ignore if sidePanel cannot open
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
      // Fallback badge flash confirmation
      await chrome.action.setBadgeText({ text: 'OK', tabId: tab.id });
      await chrome.action.setBadgeBackgroundColor({ color: '#10b981', tabId: tab.id });
    }
  }
});

chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
  (async () => {
    try {
      switch (message?.type) {
        case 'GET_SETTINGS': {
          const settings = await getSettings();
          sendResponse({ ok: true, settings });
          return;
        }
        case 'UPDATE_SETTINGS': {
          const current = await getSettings();
          const next = { ...current, ...(message.payload || {}) };
          await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: next });
          await broadcastToAllTabs({ type: 'SETTINGS_CHANGED', settings: next });
          sendResponse({ ok: true, settings: next });
          return;
        }
        case 'TRANSLATE_BATCH': {
          const settings = await getSettings();
          const translations = await translateBatchWithSettings(message.texts || [], settings);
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
          const url = String(message.url || '');
          if (!/^https?:\/\//i.test(url)) {
            sendResponse({ ok: false, error: 'Unsupported URL scheme' });
            return;
          }
          const resp = await fetch(url);
          if (!resp.ok) {
            sendResponse({ ok: false, error: `HTTP ${resp.status}` });
            return;
          }
          const text = await resp.text();
          sendResponse({ ok: true, text, contentType: resp.headers.get('content-type') || '' });
          return;
        }
        case 'GET_VOCAB': {
          const vocab = await getVocab();
          sendResponse({ ok: true, vocab, wordLevels: buildWordLevels(vocab) });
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
              videoUrl: p.videoUrl || vocab[existingIdx].videoUrl,
              timestamp: p.timestamp ?? vocab[existingIdx].timestamp,
              thumbnail: cleanThumb || vocab[existingIdx].thumbnail || ''
            };
            vocab[existingIdx] = savedCard;
          } else {
            savedCard = createCard({
              ...p,
              thumbnail: cleanThumb,
              videoUrl: p.videoUrl || sender?.tab?.url || '',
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
          const raw = message.payload;
          if (!raw || typeof raw !== 'object') {
            sendResponse({ ok: false, error: '無效的備份檔格式' });
            return;
          }
          const currentSettings = await getSettings();
          const nextSettings = { ...currentSettings };
          if (raw.settings && typeof raw.settings === 'object') {
            for (const [k, v] of Object.entries(raw.settings)) {
              if (k in DEFAULT_SETTINGS && !SECRET_SETTING_KEYS.has(k)) {
                nextSettings[k] = v;
              }
            }
            await chrome.storage.local.set({ [STORAGE_KEYS.SETTINGS]: nextSettings });
            await broadcastToAllTabs({ type: 'SETTINGS_CHANGED', settings: nextSettings });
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
                  videoUrl: item.videoUrl || '',
                  timestamp: item.timestamp || 0,
                  thumbnail: item.thumbnail || ''
                });
                card.reps = Number(item.reps) || 0;
                card.intervalDays = Number(item.intervalDays) || 0;
                card.ease = Number(item.ease) || 2.5;
                card.lapses = Number(item.lapses) || 0;
                card.dueAt = Number(item.dueAt) || Date.now();
                if (Number(item.createdAt)) card.createdAt = Number(item.createdAt);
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
            const payload = {
              tabId,
              frameId: sender.frameId ?? 0,
              videoTitle: message.payload?.videoTitle || sender.tab.title || '',
              videoUrl: sender.tab.url || message.payload?.videoUrl || '',
              source: message.payload?.source || '',
              trackLabel: message.payload?.trackLabel || '',
              cues: (message.payload?.cues || []).slice(0, 2500),
              activeIndex: message.payload?.activeIndex ?? -1,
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
        case 'UPDATE_ACTIVE_CUE': {
          const tabId = sender?.tab?.id;
          if (tabId != null) {
            chrome.runtime
              .sendMessage({
                type: 'ACTIVE_CUE_PUSH',
                tabId,
                activeIndex: message.activeIndex,
                currentTime: message.currentTime
              })
              .catch(() => {});
          }
          sendResponse({ ok: true });
          return;
        }
        case 'GET_ACTIVE_TRANSCRIPT': {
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
          sendResponse({ ok: true, transcript });
          return;
        }
        case 'CONTROL_ACTIVE_VIDEO': {
          const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
          if (activeTab?.id != null) {
            await chrome.tabs.sendMessage(activeTab.id, {
              type: 'VIDEO_COMMAND',
              command: message.command,
              value: message.value
            });
          }
          sendResponse({ ok: true });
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
          const testSettings = { ...(await getSettings()), ...(message.payload || {}) };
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
          await chrome.storage.session.set({ cuetap_desired_tab: String(message.tab || '') });
          chrome.runtime.sendMessage({ type: 'SWITCH_SIDEPANEL_TAB', tab: String(message.tab || '') }).catch(() => {});
          sendResponse({ ok: true });
          return;
        }
        case 'CONSUME_SIDEPANEL_TAB': {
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
