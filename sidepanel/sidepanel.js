import { DEFAULT_DISABLED_SITES, DEFAULT_SETTINGS, SUPPORT_LINKS, normalizeSiteDomain } from '../shared/constants.js';
import { getCardMastery, isDue, previewIntervals, sanitizeThumbnail } from '../shared/srs.js';
import { applyI18n, t } from '../shared/i18n.js';

const PRESET_GEMINI_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.8-flash'];
const PRESET_GROQ_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'];
const VALID_TABS = new Set(['transcript', 'review', 'vocab', 'settings']);

let transcript = null;
let activeCueIndex = -1;
let vocabList = [];
let settings = { ...DEFAULT_SETTINGS };
let reviewRevealed = false;
let currentTab = 'transcript';

// Smart auto-follow scroll state for Live Transcript
let autoFollow = true;
let programmaticScrollUntil = 0;

// SRS session progress tracking
let sessionTotalDue = 0;
let sessionReviewedCount = 0;

const elDuePill = document.getElementById('due-pill');
const elTranscriptMeta = document.getElementById('transcript-meta');
const elTranscriptList = document.getElementById('transcript-list');
const elTranscriptSearch = document.getElementById('transcript-search');
const elTranscriptFontDec = document.getElementById('btn-transcript-font-dec');
const elTranscriptFontInc = document.getElementById('btn-transcript-font-inc');
const elBackToLive = document.getElementById('btn-back-to-live');
const elReviewWrap = document.getElementById('review-wrap');
const elVocabSearch = document.getElementById('vocab-search');
const elVocabCount = document.getElementById('vocab-count');
const elVocabList = document.getElementById('vocab-list');
const elConfirmModal = document.getElementById('confirm-modal');
const elConfirmModalWord = document.getElementById('confirm-modal-word');
const elConfirmCancel = document.getElementById('btn-confirm-cancel');
const elConfirmOk = document.getElementById('btn-confirm-ok');

const TRANSCRIPT_FONT_SIZES = ['sm', 'md', 'lg'];
const TRANSCRIPT_FONT_LABELS = { sm: '精巧', md: '標準', lg: '大字' };
const TRANSCRIPT_FONT_STORAGE_KEY = 'cuetap_transcript_font_size';
let transcriptFontSize = 'md';

const elAiProvider = document.getElementById('ai-provider');
const elGeminiFields = document.getElementById('gemini-fields');
const elGroqFields = document.getElementById('groq-fields');
const elOpenaiFields = document.getElementById('openai-fields');
const elChromeAiFields = document.getElementById('chrome-ai-fields');
const elChromeAiStatus = document.getElementById('chrome-ai-status');
const elGeminiKey = document.getElementById('gemini-key');
const elGeminiModelPreset = document.getElementById('gemini-model-preset');
const elGeminiModelCustom = document.getElementById('gemini-model-custom');
const elGroqKey = document.getElementById('groq-key');
const elGroqModelPreset = document.getElementById('groq-model-preset');
const elGroqModelCustom = document.getElementById('groq-model-custom');
const elOpenaiBase = document.getElementById('openai-base');
const elOpenaiKey = document.getElementById('openai-key');
const elOpenaiModel = document.getElementById('openai-model');
const elHybridRow = document.getElementById('hybrid-row');
const elSubtitleFreeEngine = document.getElementById('subtitle-free-engine');
const elShortcuts = document.getElementById('shortcuts-enabled');
const elSlowRate = document.getElementById('slow-rate');
const elSettingsForm = document.getElementById('settings-form');
const elTestAiBtn = document.getElementById('btn-test-ai');
const elSaveMsg = document.getElementById('save-msg');

let renderedTranscriptKey = '';
const renderedCueNodes = new Map();
let chromeAiOptionVisible = true;

const SVG_NS = 'http://www.w3.org/2000/svg';

function clearEl(el) {
  while (el && el.firstChild) el.removeChild(el.firstChild);
}

function createEl(tag, className, text) {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text != null) el.textContent = String(text);
  return el;
}

function createSvgIcon(name, size = 14) {
  const svg = document.createElementNS(SVG_NS, 'svg');
  svg.setAttribute('width', String(size));
  svg.setAttribute('height', String(size));
  svg.setAttribute('viewBox', '0 0 24 24');
  svg.setAttribute('fill', 'none');
  svg.setAttribute('stroke', 'currentColor');
  svg.setAttribute('stroke-width', '2');
  svg.setAttribute('stroke-linecap', 'round');
  svg.setAttribute('stroke-linejoin', 'round');
  svg.setAttribute('aria-hidden', 'true');

  const add = (tag, attrs) => {
    const node = document.createElementNS(SVG_NS, tag);
    for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, String(v));
    svg.appendChild(node);
  };

  if (name === 'volume') {
    add('polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' });
    add('path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' });
    add('path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' });
  } else if (name === 'trash') {
    add('polyline', { points: '3 6 5 6 21 6' });
    add('path', { d: 'M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6' });
    add('path', { d: 'M10 11v6' });
    add('path', { d: 'M14 11v6' });
    add('path', { d: 'M9 6V4a1 1 0 0 1 1-1h4a1 1 0 0 1 1 1v2' });
  } else if (name === 'subtitles') {
    add('rect', { x: '2', y: '4', width: '20', height: '16', rx: '3' });
    add('path', { d: 'M6 12h4' });
    add('path', { d: 'M14 12h4' });
    add('path', { d: 'M6 16h8' });
    add('path', { d: 'M17 16h1' });
  } else if (name === 'check') {
    add('path', { d: 'M22 11.08V12a10 10 0 1 1-5.93-9.14' });
    add('polyline', { points: '22 4 12 14.01 9 11.01' });
  } else if (name === 'layers') {
    add('polygon', { points: '12 2 2 7 12 12 22 7 12 2' });
    add('polyline', { points: '2 17 12 22 22 17' });
    add('polyline', { points: '2 12 12 17 22 12' });
  } else if (name === 'book') {
    add('path', { d: 'M4 19.5A2.5 2.5 0 0 1 6.5 17H20' });
    add('path', { d: 'M6.5 2H20v20H6.5A2.5 2.5 0 0 1 4 19.5v-15A2.5 2.5 0 0 1 6.5 2z' });
  } else if (name === 'target') {
    add('circle', { cx: '12', cy: '12', r: '8' });
    add('circle', { cx: '12', cy: '12', r: '3' });
    add('line', { x1: '12', y1: '2', x2: '12', y2: '5' });
    add('line', { x1: '12', y1: '19', x2: '12', y2: '22' });
    add('line', { x1: '2', y1: '12', x2: '5', y2: '12' });
    add('line', { x1: '19', y1: '12', x2: '22', y2: '12' });
  }

  return svg;
}

function buildEmptyCard({ icon, iconClass = '', title, desc, steps = [] }) {
  const card = createEl('div', 'empty-card');
  const iconBox = createEl('div', `empty-icon${iconClass ? ' ' + iconClass : ''}`);
  iconBox.appendChild(createSvgIcon(icon, 22));
  card.appendChild(iconBox);
  card.appendChild(createEl('div', 'empty-title', title));
  if (desc) card.appendChild(createEl('div', 'empty-desc', desc));
  if (steps.length) {
    const list = createEl('div', 'empty-steps');
    steps.forEach((text, i) => {
      const row = createEl('div', 'empty-step');
      row.appendChild(createEl('span', 'step-num', String(i + 1)));
      row.appendChild(createEl('span', '', text));
      list.appendChild(row);
    });
    card.appendChild(list);
  }
  return card;
}

function buildHighlightedSentence(sentence, word) {
  const frag = document.createDocumentFragment();
  const text = String(sentence || '');
  const target = String(word || '').trim();
  if (!target) {
    frag.appendChild(document.createTextNode(text));
    return frag;
  }

  const escaped = target.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const isLatin = /^[A-Za-z0-9'-]+$/.test(target);
  const re = new RegExp(isLatin ? `\\b${escaped}\\b` : escaped, 'gi');
  let lastIndex = 0;
  let match;
  let found = false;

  while ((match = re.exec(text)) !== null) {
    found = true;
    if (match.index > lastIndex) {
      frag.appendChild(document.createTextNode(text.slice(lastIndex, match.index)));
    }
    const mark = createEl('mark', 'fc-hl', match[0]);
    frag.appendChild(mark);
    lastIndex = re.lastIndex;
    if (match[0].length === 0) break;
  }

  if (!found) {
    frag.appendChild(document.createTextNode(text));
  } else if (lastIndex < text.length) {
    frag.appendChild(document.createTextNode(text.slice(lastIndex)));
  }
  return frag;
}

function formatTime(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const m = Math.floor(s / 60);
  const r = s % 60;
  return `${m}:${String(r).padStart(2, '0')}`;
}

function speakWord(text, lang = 'en') {
  if (!text || typeof speechSynthesis === 'undefined') return;
  try {
    speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    const map = { en: 'en-US', ja: 'ja-JP', ko: 'ko-KR', zh: 'zh-TW', es: 'es-ES', fr: 'fr-FR', de: 'de-DE' };
    u.lang = map[lang] || lang || 'en-US';
    u.rate = 0.92;
    speechSynthesis.speak(u);
  } catch {
    // Ignore
  }
}

// --- Tab Navigation ---

function switchTab(target) {
  if (!VALID_TABS.has(target)) return;
  currentTab = target;
  document.querySelectorAll('.tab').forEach((b) => {
    const isTarget = b.dataset.tab === target;
    b.classList.toggle('active', isTarget);
    b.setAttribute('aria-selected', String(isTarget));
  });
  document.querySelectorAll('.panel').forEach((p) => {
    p.classList.toggle('active', p.id === `panel-${target}`);
  });
  if (target === 'review') renderReview();
  if (target === 'vocab') renderVocab();
}

document.querySelectorAll('.tab').forEach((tabBtn) => {
  tabBtn.addEventListener('click', () => switchTab(tabBtn.dataset.tab));
});

elDuePill.addEventListener('click', () => switchTab('review'));

// --- Panel 1: Live Transcript (Smart Auto-Follow Scroll + 3-in-1 Sync Bar) ---

const elSyncStateBadge = document.getElementById('sync-state-badge');
const elSyncResetBtn = document.getElementById('btn-sync-reset');
const elSpAutoSyncBtn = document.getElementById('btn-sp-auto-sync');
const elSpAutoSyncLabel = document.getElementById('sp-auto-sync-label');
const elSyncStatusLine = document.getElementById('sync-status-line');

function updateSyncBadge(offsetSec = 0, syncRate = 1) {
  if (!elSyncStateBadge) return;
  const off = Number(offsetSec) || 0;
  const rate = Number(syncRate) || 1;
  const sign = off >= 0 ? '+' : '';
  const hasDrift = Math.abs(rate - 1) >= 0.002;
  const isModified = Math.abs(off) >= 0.05 || hasDrift;
  elSyncStateBadge.textContent = hasDrift
    ? `偏移 ${sign}${off.toFixed(1)}s · ${rate.toFixed(3)}x`
    : `偏移 ${sign}${off.toFixed(1)}s`;
  elSyncStateBadge.classList.toggle('synced', isModified);
  if (elSyncResetBtn) elSyncResetBtn.classList.toggle('hidden', !isModified);
}

function setSyncStatusLine(text, variant = '') {
  if (!elSyncStatusLine) return;
  if (!text) {
    elSyncStatusLine.className = 'sync-status-line hidden';
    elSyncStatusLine.textContent = '';
    return;
  }
  elSyncStatusLine.textContent = text;
  elSyncStatusLine.className = `sync-status-line${variant ? ' ' + variant : ''}`;
}

elSyncResetBtn?.addEventListener('click', async () => {
  await chrome.runtime.sendMessage({ type: 'CONTROL_ACTIVE_VIDEO', command: 'RESET_SYNC' });
  updateSyncBadge(0, 1);
  setSyncStatusLine('時間軸與漂移校正已重設 ✓', 'ok');
});

elSpAutoSyncBtn?.addEventListener('click', async () => {
  elSpAutoSyncBtn.disabled = true;
  if (elSpAutoSyncLabel) elSpAutoSyncLabel.textContent = '收音中…';
  setSyncStatusLine('正在靜默聆聽 12 秒影片對話，請保持影片正常播放…');
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'RUN_AUTO_SYNC' });
    if (resp?.ok) {
      updateSyncBadge(resp.offsetSec, resp.syncRate);
      const sign = resp.offsetSec >= 0 ? '+' : '';
      const providerName =
        resp.provider === 'groq'
          ? 'Groq'
          : resp.provider === 'gemini'
          ? 'Gemini'
          : resp.provider === 'openai'
          ? 'OpenAI'
          : '本機';
      const cueNote = resp.lockedCueCount >= 2 ? `·${resp.lockedCueCount}句` : '';
      const tag =
        resp.method === 'ai-stt'
          ? `${providerName}${resp.wordAnchored ? `詞級${cueNote}` : resp.acousticRefined ? '語音+聲學精修' : '語音比對'}`
          : resp.method === 'ai-vad'
          ? `${providerName}語音節奏對齊`
          : '本機波形對齊';
      const sample = resp.matchedText ? ` · "${resp.matchedText.slice(0, 22)}…"` : '';
      if (resp.alreadySynced) {
        setSyncStatusLine(`目前字幕已同步（偏差 ${sign}${resp.offsetSec.toFixed(1)}s · ${tag}${sample}）✓`, 'ok');
      } else {
        setSyncStatusLine(`已矯正 ${sign}${resp.offsetSec.toFixed(1)}s（${tag}${sample}）✓`, 'ok');
      }
    } else {
      setSyncStatusLine(resp?.error || '自動對軸失敗，請點擊下方台詞旁的「對齊」手動快校', 'err');
    }
  } catch (err) {
    setSyncStatusLine(`自動對軸失敗：${err?.message || String(err)}`, 'err');
  } finally {
    elSpAutoSyncBtn.disabled = false;
    if (elSpAutoSyncLabel) elSpAutoSyncLabel.textContent = t('autoSyncBtn', '自動對軸');
  }
});

function setBackToLiveVisible(visible) {
  if (!elBackToLive) return;
  const hasActive = Boolean(transcript?.cues?.length && activeCueIndex >= 0 && !elTranscriptSearch.value.trim());
  elBackToLive.classList.toggle('hidden', !(visible && hasActive));
}

function scrollToActiveCue(behavior = 'smooth', settle = false) {
  const next = elTranscriptList.querySelector(`.cue-item[data-idx="${activeCueIndex}"]`);
  if (!next) return;
  programmaticScrollUntil = Date.now() + 900;
  next.scrollIntoView({ block: 'center', behavior });
  if (settle || behavior === 'auto') {
    // Second pass after content-visibility: auto recalculates real heights of scrolled-past rows
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        if (!autoFollow) return;
        const el = elTranscriptList.querySelector(`.cue-item[data-idx="${activeCueIndex}"]`);
        if (el) {
          programmaticScrollUntil = Date.now() + 400;
          el.scrollIntoView({ block: 'center', behavior: 'auto' });
        }
      });
    });
  }
}

function pauseAutoFollowFromUser() {
  if (!transcript?.cues?.length || activeCueIndex < 0) return;
  if (elTranscriptSearch.value.trim()) return;
  if (autoFollow) {
    autoFollow = false;
    setBackToLiveVisible(true);
  }
}

// Only pause auto-follow on genuine user scroll gestures (never on programmatic jumps or layout shifts)
elTranscriptList.addEventListener('wheel', pauseAutoFollowFromUser, { passive: true });
elTranscriptList.addEventListener('touchmove', pauseAutoFollowFromUser, { passive: true });
elTranscriptList.addEventListener('pointerdown', (e) => {
  const rect = elTranscriptList.getBoundingClientRect();
  if (e.clientX >= rect.right - 16) {
    pauseAutoFollowFromUser();
  }
}, { passive: true });
elTranscriptList.addEventListener('keydown', (e) => {
  if (['PageUp', 'PageDown', 'Home', 'End', 'ArrowUp', 'ArrowDown'].includes(e.key)) {
    pauseAutoFollowFromUser();
    return;
  }
  if ((e.key === 'Enter' || e.key === ' ') && e.target?.classList?.contains('cue-item')) {
    e.preventDefault();
    e.target.click();
  }
});

elBackToLive.addEventListener('click', () => {
  autoFollow = true;
  setBackToLiveVisible(false);
  scrollToActiveCue('auto', true);
});

elTranscriptList.addEventListener('click', async (e) => {
  const alignBtn = e.target?.closest ? e.target.closest('.cue-align-btn') : null;
  if (alignBtn && transcript?.cues) {
    e.stopPropagation();
    const idx = Number(alignBtn.dataset.alignIdx);
    const resp = await chrome.runtime.sendMessage({
      type: 'CONTROL_ACTIVE_VIDEO',
      command: 'ALIGN_TO_CUE',
      value: idx
    });
    if (resp?.ok) {
      updateSyncBadge(resp.offsetSec, resp.syncRate);
      if (resp.mode === 'drift') {
        setSyncStatusLine(`已啟用雙點漂移校正：速率 ${resp.syncRate.toFixed(3)}x ✓`, 'ok');
      } else {
        const sign = (resp.offsetSec || 0) >= 0 ? '+' : '';
        setSyncStatusLine(`已將時間軸對齊此句（${sign}${(resp.offsetSec || 0).toFixed(1)}s）· 1 分鐘後若又偏移再點一次可自動校正漂移`, 'ok');
      }
    }
    return;
  }

  const btn = e.target?.closest ? e.target.closest('.cue-item') : null;
  if (!btn || !transcript?.cues) return;
  const idx = Number(btn.dataset.idx);
  const cue = transcript.cues[idx];
  if (!cue) return;
  autoFollow = true;
  setBackToLiveVisible(false);
  chrome.runtime.sendMessage({
    type: 'CONTROL_ACTIVE_VIDEO',
    command: 'SEEK_TIME',
    value: cue.start
  });
});

function renderTranscript() {
  const query = elTranscriptSearch.value.trim().toLowerCase();

  if (!transcript || !Array.isArray(transcript.cues) || !transcript.cues.length) {
    renderedTranscriptKey = '';
    renderedCueNodes.clear();
    clearEl(elTranscriptList);
    elTranscriptMeta.textContent = '尚未偵測到播放中的影片字幕';
    setBackToLiveVisible(false);
    elTranscriptList.appendChild(
      buildEmptyCard({
        icon: 'subtitles',
        title: '等待影片字幕同步',
        desc: '在 YouTube 或任一支援字幕的影音網站播放影片後，CueTap 會自動同步雙語逐字稿到這裡。',
        steps: [
          '開啟任一部含有 CC 或外掛字幕的影片並開始播放',
          '點選影片字幕中任何單字，即可自動暫停並查詢語境詞義',
          '若字幕與聲音對不上，按上方「自動對軸」或點任意台詞旁的「對齊」'
        ]
      })
    );
    return;
  }

  if (typeof transcript.offsetSec === 'number' || typeof transcript.syncRate === 'number') {
    updateSyncBadge(transcript.offsetSec || 0, transcript.syncRate || 1);
  }

  const nextKey = `${transcript.videoUrl || ''}|${transcript.trackLabel || ''}|${transcript.cues.length}|${query}`;
  elTranscriptMeta.textContent = `${transcript.trackLabel || '字幕軌'} · 共 ${transcript.cues.length} 句 · 點擊跳轉`;

  // Fast path: patch only newly arrived translations in place without rebuilding the DOM
  if (!query && nextKey === renderedTranscriptKey && renderedCueNodes.size === transcript.cues.length) {
    for (let idx = 0; idx < transcript.cues.length; idx++) {
      const cue = transcript.cues[idx];
      const entry = renderedCueNodes.get(idx);
      if (!entry) continue;
      if (cue.translation) {
        if (!entry.transEl) {
          entry.transEl = createEl('div', 'cue-trans', cue.translation);
          entry.btn.appendChild(entry.transEl);
        } else if (entry.transEl.textContent !== cue.translation) {
          entry.transEl.textContent = cue.translation;
        }
      }
    }
    if (activeCueIndex >= 0) {
      highlightActiveCueInTranscript(activeCueIndex, { isSeek: false });
    }
    return;
  }

  renderedTranscriptKey = nextKey;
  renderedCueNodes.clear();
  clearEl(elTranscriptList);

  const frag = document.createDocumentFragment();
  let matchCount = 0;
  transcript.cues.forEach((cue, idx) => {
    if (
      query &&
      !cue.text.toLowerCase().includes(query) &&
      !(cue.translation || '').toLowerCase().includes(query)
    ) {
      return;
    }
    matchCount++;

    const btn = createEl('div', idx === activeCueIndex ? 'cue-item active' : 'cue-item');
    btn.setAttribute('role', 'button');
    btn.tabIndex = 0;
    btn.dataset.idx = String(idx);

    const head = createEl('div', 'cue-head');
    head.appendChild(createEl('div', 'cue-time', formatTime(cue.start)));
    const alignBtn = createEl('button', 'cue-align-btn');
    alignBtn.type = 'button';
    alignBtn.dataset.alignIdx = String(idx);
    alignBtn.title = '影片剛講到這句！立即對齊時間軸（相隔 1 分鐘以上點兩次可校正越看越歪）';
    alignBtn.append(createSvgIcon('target', 11), document.createTextNode('對齊'));
    head.appendChild(alignBtn);
    btn.appendChild(head);

    btn.appendChild(createEl('div', 'cue-orig', cue.text));
    let transEl = null;
    if (cue.translation) {
      transEl = createEl('div', 'cue-trans', cue.translation);
      btn.appendChild(transEl);
    }
    renderedCueNodes.set(idx, { btn, transEl });
    frag.appendChild(btn);
  });

  if (!matchCount) {
    renderedTranscriptKey = '';
    elTranscriptList.appendChild(
      buildEmptyCard({
        icon: 'subtitles',
        title: '找不到符合的台詞',
        desc: '試試其他關鍵字，或清空搜尋欄檢視完整逐字稿。'
      })
    );
    setBackToLiveVisible(false);
    return;
  }

  elTranscriptList.appendChild(frag);
  if (autoFollow && !query && activeCueIndex >= 0) {
    scrollToActiveCue('auto', true);
  } else {
    setBackToLiveVisible(!autoFollow);
  }
}

function highlightActiveCueInTranscript(idx, options = {}) {
  const prevIdx = activeCueIndex;
  const targetIdx = typeof idx === 'number' && idx >= 0
    ? idx
    : typeof options.displayIndex === 'number' && options.displayIndex >= 0
      ? options.displayIndex
      : -1;

  if (options.isSeek && targetIdx >= 0) {
    // User explicitly scrubbed/fast-forwarded video: always resume auto-follow immediately
    autoFollow = true;
    setBackToLiveVisible(false);
  }

  if (targetIdx < 0) return;
  activeCueIndex = targetIdx;

  const prev = elTranscriptList.querySelector('.cue-item.active');
  if (prev) prev.classList.remove('active');
  const next = elTranscriptList.querySelector(`.cue-item[data-idx="${targetIdx}"]`);
  if (next) {
    next.classList.add('active');
    if (autoFollow && !elTranscriptSearch.value.trim()) {
      const isLargeJump = Boolean(options.isSeek) || prevIdx < 0 || Math.abs(targetIdx - prevIdx) >= 6;
      scrollToActiveCue(isLargeJump ? 'auto' : 'smooth', isLargeJump);
      setBackToLiveVisible(false);
    } else {
      setBackToLiveVisible(true);
    }
  }
}

elTranscriptSearch.addEventListener('input', renderTranscript);

document.getElementById('btn-export-srt').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CONTROL_ACTIVE_VIDEO', command: 'DOWNLOAD_SUBS', value: 'srt' });
});
document.getElementById('btn-export-vtt').addEventListener('click', () => {
  chrome.runtime.sendMessage({ type: 'CONTROL_ACTIVE_VIDEO', command: 'DOWNLOAD_SUBS', value: 'vtt' });
});

// --- Panel 2: SRS Flashcard Review ---

function updateDuePill() {
  const due = vocabList.filter((c) => isDue(c)).length;
  elDuePill.textContent = `${due} 張待複習`;
  elDuePill.classList.toggle('has-due', due > 0);
}

async function submitReviewRating(card, ratingId) {
  const resp = await chrome.runtime.sendMessage({
    type: 'REVIEW_VOCAB',
    id: card.id,
    rating: ratingId
  });
  if (resp?.ok && Array.isArray(resp.vocab)) {
    vocabList = resp.vocab;
  }
  if (ratingId !== 'again') {
    sessionReviewedCount += 1;
  }
  reviewRevealed = false;
  renderReview();
  renderVocab();
}

function renderReview() {
  clearEl(elReviewWrap);
  updateDuePill();

  const dueCards = vocabList.filter((c) => isDue(c));
  if (!dueCards.length) {
    sessionTotalDue = 0;
    sessionReviewedCount = 0;
    if (vocabList.length) {
      elReviewWrap.appendChild(
        buildEmptyCard({
          icon: 'check',
          iconClass: 'success',
          title: '今日複習全部完成！',
          desc: `太棒了！生字本中的 ${vocabList.length} 張單字卡都已排程完畢，等下次間隔重複時間到再回來鞏固記憶。`
        })
      );
    } else {
      elReviewWrap.appendChild(
        buildEmptyCard({
          icon: 'layers',
          title: '打造你的專屬記憶卡',
          desc: '看影片遇到生字時一鍵收藏，CueTap 會自動帶入原句並以間隔重複算法安排複習。',
          steps: [
            '在影片雙語字幕中點擊任何不熟的單字',
            '在彈出的語境詞典按「加入單字卡」',
            '回到這裡用 Space 翻面、1–4 評分快速複習'
          ]
        })
      );
    }
    return;
  }

  if (sessionTotalDue === 0 || dueCards.length + sessionReviewedCount > sessionTotalDue) {
    sessionTotalDue = dueCards.length + sessionReviewedCount;
  }

  const card = dueCards[0];
  const intervals = previewIntervals(card);
  const progressPct = Math.min(100, Math.round((sessionReviewedCount / Math.max(1, sessionTotalDue)) * 100));

  const sessionBar = createEl('div', 'fc-session-bar');
  const sessionMeta = createEl('div', 'fc-session-meta');
  sessionMeta.appendChild(createEl('span', '', `本輪進度 ${sessionReviewedCount} / ${sessionTotalDue}`));
  sessionMeta.appendChild(createEl('span', '', `剩餘 ${dueCards.length} 張`));
  const track = createEl('div', 'fc-progress-track');
  const fill = createEl('div', 'fc-progress-fill');
  fill.style.width = `${progressPct}%`;
  track.appendChild(fill);
  sessionBar.append(sessionMeta, track);
  elReviewWrap.appendChild(sessionBar);

  const box = createEl('div', 'flashcard');

  const safeThumb = sanitizeThumbnail(card.thumbnail);
  if (safeThumb) {
    const img = createEl('img', 'fc-thumb');
    img.src = safeThumb;
    img.alt = card.videoTitle || card.word || '';
    img.loading = 'lazy';
    box.appendChild(img);
  }

  const wordRow = createEl('div', 'fc-word-row');
  wordRow.appendChild(createEl('div', 'fc-word', card.word));
  const speakBtn = createEl('button', 'mini-btn icon-only');
  speakBtn.type = 'button';
  speakBtn.title = '朗讀發音';
  speakBtn.setAttribute('aria-label', '朗讀發音');
  speakBtn.appendChild(createSvgIcon('volume', 15));
  speakBtn.addEventListener('click', () => speakWord(card.word, card.sourceLang));
  wordRow.appendChild(speakBtn);
  box.appendChild(wordRow);

  if (card.phonetic) box.appendChild(createEl('div', 'fc-phonetic', card.phonetic));

  if (card.sentence) {
    const sentEl = createEl('div', 'fc-sentence');
    sentEl.appendChild(buildHighlightedSentence(card.sentence, card.word));
    box.appendChild(sentEl);
  }

  if (!reviewRevealed) {
    const showBtn = createEl('button', 'btn-primary');
    showBtn.type = 'button';
    showBtn.style.width = '100%';
    showBtn.appendChild(createEl('span', '', '顯示釋義與答案'));
    showBtn.appendChild(createEl('kbd', 'kbd-hint', 'Space'));
    showBtn.addEventListener('click', () => {
      reviewRevealed = true;
      renderReview();
    });
    box.appendChild(showBtn);
  } else {
    const ans = createEl('div', 'fc-answer');
    ans.appendChild(createEl('div', 'fc-meaning', card.meaning || '（無釋義）'));
    if (card.sentenceTranslation) {
      ans.appendChild(createEl('div', 'fc-trans', card.sentenceTranslation));
    }

    const ratings = [
      { id: 'again', key: '1', label: '再來一次', sub: intervals.again },
      { id: 'hard', key: '2', label: '困難', sub: intervals.hard },
      { id: 'good', key: '3', label: '良好', sub: intervals.good },
      { id: 'easy', key: '4', label: '簡單', sub: intervals.easy }
    ];
    const grid = createEl('div', 'rating-grid');
    for (const r of ratings) {
      const btn = createEl('button', `rate-btn ${r.id}`);
      btn.type = 'button';
      btn.appendChild(createEl('kbd', 'kbd-hint', r.key));
      btn.appendChild(createEl('strong', '', r.label));
      btn.appendChild(createEl('span', '', r.sub));
      btn.addEventListener('click', () => submitReviewRating(card, r.id));
      grid.appendChild(btn);
    }
    ans.appendChild(grid);
    box.appendChild(ans);
  }

  elReviewWrap.appendChild(box);

  const hintBar = createEl('div', 'fc-shortcut-hint');
  hintBar.appendChild(createEl('span', '', '鍵盤捷徑：'));
  hintBar.appendChild(createEl('kbd', 'kbd-hint', 'Space'));
  hintBar.appendChild(createEl('span', '', '翻面 ·'));
  hintBar.appendChild(createEl('kbd', 'kbd-hint', '1'));
  hintBar.appendChild(createEl('span', '', '–'));
  hintBar.appendChild(createEl('kbd', 'kbd-hint', '4'));
  hintBar.appendChild(createEl('span', '', '評分'));
  elReviewWrap.appendChild(hintBar);
}

// Keyboard shortcuts for SRS Flashcards
document.addEventListener('keydown', (e) => {
  if (currentTab !== 'review') return;
  if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey || e.isComposing || e.repeat) return;
  const tag = (e.target?.tagName || '').toUpperCase();
  if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || e.target?.isContentEditable) return;

  const dueCards = vocabList.filter((c) => isDue(c));
  if (!dueCards.length) return;
  const card = dueCards[0];

  if (!reviewRevealed && (e.code === 'Space' || e.key === 'Enter')) {
    if (e.key === 'Enter' && (tag === 'BUTTON' || tag === 'A') && !e.target.classList?.contains('reveal-btn')) {
      return;
    }
    e.preventDefault();
    reviewRevealed = true;
    renderReview();
    return;
  }

  if (reviewRevealed) {
    const keyMap = { '1': 'again', '2': 'hard', '3': 'good', '4': 'easy' };
    if (keyMap[e.key]) {
      e.preventDefault();
      submitReviewRating(card, keyMap[e.key]);
    }
  }
});

// --- Panel 3: Vocabulary List ---

const MASTERY_LABELS = {
  new: '新學',
  learning: '複習中',
  mastered: '已熟練'
};

// --- Transcript Font Size Stepper & Vocab Delete Confirmation Modal ---

let pendingConfirmResolver = null;
let confirmModalReturnFocus = null;

function resolveConfirmModal(accepted) {
  if (!elConfirmModal) return;
  elConfirmModal.classList.add('hidden');
  const resolver = pendingConfirmResolver;
  pendingConfirmResolver = null;
  const returnFocusEl = confirmModalReturnFocus;
  confirmModalReturnFocus = null;
  if (returnFocusEl && returnFocusEl.isConnected && typeof returnFocusEl.focus === 'function') {
    returnFocusEl.focus();
  }
  if (resolver) resolver(Boolean(accepted));
}

function confirmDeleteVocabWord(word, triggerEl) {
  if (!elConfirmModal || !elConfirmModalWord || !elConfirmCancel || !elConfirmOk) {
    return Promise.resolve(true);
  }
  if (pendingConfirmResolver) {
    resolveConfirmModal(false);
  }
  confirmModalReturnFocus = triggerEl || document.activeElement;
  elConfirmModalWord.textContent = String(word || '').trim() || '此生字';
  elConfirmModal.classList.remove('hidden');
  elConfirmCancel.focus();
  return new Promise((resolve) => {
    pendingConfirmResolver = resolve;
  });
}

elConfirmCancel?.addEventListener('click', () => resolveConfirmModal(false));
elConfirmOk?.addEventListener('click', () => resolveConfirmModal(true));
elConfirmModal?.addEventListener('click', (e) => {
  if (e.target === elConfirmModal) resolveConfirmModal(false);
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && pendingConfirmResolver) {
    e.preventDefault();
    e.stopPropagation();
    resolveConfirmModal(false);
  }
});

function applyTranscriptFontSize(sizeKey, persist = false) {
  const safeSize = TRANSCRIPT_FONT_SIZES.includes(sizeKey) ? sizeKey : 'md';
  transcriptFontSize = safeSize;
  if (elTranscriptList) {
    elTranscriptList.dataset.size = safeSize;
  }
  const idx = TRANSCRIPT_FONT_SIZES.indexOf(safeSize);
  const label = TRANSCRIPT_FONT_LABELS[safeSize] || '標準';
  if (elTranscriptFontDec) {
    elTranscriptFontDec.disabled = idx <= 0;
    elTranscriptFontDec.title = `縮小即時字幕字體（目前：${label}）`;
  }
  if (elTranscriptFontInc) {
    elTranscriptFontInc.disabled = idx >= TRANSCRIPT_FONT_SIZES.length - 1;
    elTranscriptFontInc.title = `放大即時字幕字體（目前：${label}）`;
  }
  if (persist) {
    chrome.storage.local.set({ [TRANSCRIPT_FONT_STORAGE_KEY]: safeSize }).catch(() => {});
  }
}

async function loadTranscriptFontSize() {
  try {
    const stored = await chrome.storage.local.get(TRANSCRIPT_FONT_STORAGE_KEY);
    applyTranscriptFontSize(stored?.[TRANSCRIPT_FONT_STORAGE_KEY] || 'md', false);
  } catch {
    applyTranscriptFontSize('md', false);
  }
}

elTranscriptFontDec?.addEventListener('click', () => {
  const idx = TRANSCRIPT_FONT_SIZES.indexOf(transcriptFontSize);
  if (idx > 0) applyTranscriptFontSize(TRANSCRIPT_FONT_SIZES[idx - 1], true);
});
elTranscriptFontInc?.addEventListener('click', () => {
  const idx = TRANSCRIPT_FONT_SIZES.indexOf(transcriptFontSize);
  if (idx >= 0 && idx < TRANSCRIPT_FONT_SIZES.length - 1) {
    applyTranscriptFontSize(TRANSCRIPT_FONT_SIZES[idx + 1], true);
  }
});

function renderVocab() {
  clearEl(elVocabList);
  updateDuePill();

  const q = elVocabSearch.value.trim().toLowerCase();
  const filtered = vocabList.filter(
    (c) =>
      !q ||
      c.word.toLowerCase().includes(q) ||
      (c.meaning || '').toLowerCase().includes(q) ||
      (c.sentence || '').toLowerCase().includes(q)
  );

  elVocabCount.textContent = `共 ${filtered.length} / ${vocabList.length} 個單字`;

  if (!filtered.length) {
    elVocabList.appendChild(
      buildEmptyCard({
        icon: 'book',
        title: vocabList.length ? '找不到符合的單字' : '生字本目前是空的',
        desc: vocabList.length
          ? '換個關鍵字試試看，或清除搜尋條件。'
          : '看影片時點擊任意字幕單字並按「加入單字卡」，就會自動收藏到這裡，還可一鍵匯出 Anki CSV。'
      })
    );
    return;
  }

  const frag = document.createDocumentFragment();
  for (const card of filtered) {
    const item = createEl('article', 'vocab-card');
    const top = createEl('div', 'vocab-top');

    const wordWrap = createEl('div', 'vocab-word-wrap');
    wordWrap.appendChild(createEl('span', 'vocab-word', card.word));
    const mastery = getCardMastery(card);
    wordWrap.appendChild(
      createEl('span', `mastery-badge mastery-${mastery}`, MASTERY_LABELS[mastery] || '新學')
    );
    top.appendChild(wordWrap);

    const actions = createEl('div', 'small-actions');
    const sp = createEl('button', 'mini-btn icon-only');
    sp.type = 'button';
    sp.title = '朗讀發音';
    sp.setAttribute('aria-label', '朗讀發音');
    sp.appendChild(createSvgIcon('volume', 13));
    sp.addEventListener('click', () => speakWord(card.word, card.sourceLang));

    const del = createEl('button', 'mini-btn icon-only danger');
    del.type = 'button';
    del.title = '刪除單字';
    del.setAttribute('aria-label', '刪除單字');
    del.appendChild(createSvgIcon('trash', 13));
    del.addEventListener('click', async () => {
      const confirmed = await confirmDeleteVocabWord(card.word, del);
      if (!confirmed) return;
      const resp = await chrome.runtime.sendMessage({ type: 'DELETE_VOCAB', id: card.id });
      if (resp?.ok && Array.isArray(resp.vocab)) {
        vocabList = resp.vocab;
        renderVocab();
        renderReview();
      }
    });

    actions.append(sp, del);
    top.appendChild(actions);
    item.appendChild(top);

    const safeThumb = sanitizeThumbnail(card.thumbnail);
    if (safeThumb) {
      const img = createEl('img', 'vocab-thumb');
      img.src = safeThumb;
      img.alt = card.videoTitle || card.word || '';
      img.loading = 'lazy';
      item.appendChild(img);
    }

    item.appendChild(createEl('div', 'vocab-meaning', card.meaning));
    if (card.sentence) {
      const sent = createEl('div', 'vocab-sent');
      sent.appendChild(buildHighlightedSentence(card.sentence, card.word));
      item.appendChild(sent);
    }

    const meta = createEl('div', 'vocab-meta');
    meta.appendChild(createEl('span', '', card.phonetic || card.pos || ''));
    if (card.videoUrl && /^https?:\/\//i.test(card.videoUrl)) {
      const a = createEl('a', '', `影片 ${formatTime(card.timestamp)} ↗`);
      a.href = card.videoUrl;
      a.target = '_blank';
      a.rel = 'noopener noreferrer';
      meta.appendChild(a);
    }
    item.appendChild(meta);
    frag.appendChild(item);
  }
  elVocabList.appendChild(frag);
}

elVocabSearch.addEventListener('input', renderVocab);

document.getElementById('btn-export-anki').addEventListener('click', () => {
  if (!vocabList.length) return;
  const csvEscape = (v) => {
    let s = String(v || '');
    if (/^[=+@\t\r]/.test(s)) s = `'${s}`;
    return `"${s.replace(/"/g, '""')}"`;
  };
  const rows = [
    ['Word', 'Phonetic', 'Meaning', 'Sentence', 'Translation', 'Source'].join(','),
    ...vocabList.map((c) =>
      [c.word, c.phonetic, c.meaning, c.sentence, c.sentenceTranslation, c.videoTitle]
        .map(csvEscape)
        .join(',')
    )
  ];
  const blob = new Blob(['\uFEFF' + rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'cuetap-anki-cards.csv';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
});

// --- Panel 4: AI & Playback Settings ---

function setStatusMessage(text, variant = 'ok', autoClearMs = 0) {
  elSaveMsg.textContent = text;
  elSaveMsg.className = `save-msg${variant === 'err' ? ' err' : variant === 'info' ? ' info' : ''}`;
  if (autoClearMs > 0) {
    setTimeout(() => {
      if (elSaveMsg.textContent === text) elSaveMsg.textContent = '';
    }, autoClearMs);
  }
}

function getSelectedGeminiModel() {
  if (elGeminiModelPreset.value === '__custom__') {
    return elGeminiModelCustom.value.trim() || 'gemini-3.5-flash-lite';
  }
  return elGeminiModelPreset.value || 'gemini-3.5-flash-lite';
}

function getSelectedGroqModel() {
  if (elGroqModelPreset.value === '__custom__') {
    return elGroqModelCustom.value.trim() || 'openai/gpt-oss-20b';
  }
  return elGroqModelPreset.value || 'openai/gpt-oss-20b';
}

function configureChromeAiOption() {
  const ua = navigator.userAgent || '';
  const isEdge = /\bEdg\//i.test(ua);
  const isOtherChromium = /\b(OPR|Opera|Vivaldi|SamsungBrowser)\//i.test(ua) || Boolean(navigator.brave);
  const hasApi = typeof globalThis.LanguageModel !== 'undefined';
  const isChrome = !isEdge && !isOtherChromium && (/\bChrome\//i.test(ua) || hasApi);

  chromeAiOptionVisible = isChrome;
  const opt = elAiProvider.querySelector('option[value="chrome-ai"]');
  if (!chromeAiOptionVisible && opt) {
    opt.remove();
  }
}

async function refreshChromeAiStatus() {
  if (!elChromeAiStatus) return;
  if (typeof globalThis.LanguageModel === 'undefined') {
    elChromeAiStatus.className = 'inline-note warn';
    elChromeAiStatus.textContent =
      '目前 Chrome 尚未啟用本機 AI：請至 chrome://flags 開啟 Prompt API for Gemini Nano 並重啟瀏覽器，或直接改用免費的 Groq / Gemini API。';
    return;
  }
  try {
    const status = await globalThis.LanguageModel.availability();
    if (status === 'available' || status === 'readily') {
      elChromeAiStatus.className = 'inline-note ok';
      elChromeAiStatus.textContent = 'Chrome 本機模型已就緒 ✓（完全離線、免金鑰）';
    } else if (status === 'downloadable' || status === 'downloading' || status === 'after-download') {
      elChromeAiStatus.className = 'inline-note';
      elChromeAiStatus.textContent = '支援本機模型：首次按「測試連線」或查詞時將由 Chrome 自動下載（需約 22GB 可用硬碟空間）。';
    } else {
      elChromeAiStatus.className = 'inline-note warn';
      elChromeAiStatus.textContent = '此裝置硬體暫不支援 Chrome 本機 AI（需求約 4GB 以上顯存），建議改用免費的 Groq 或 Gemini API。';
    }
  } catch {
    elChromeAiStatus.className = 'inline-note warn';
    elChromeAiStatus.textContent = '無法偵測本機 AI 狀態，建議按「測試連線」確認或改用免費的 Groq / Gemini API。';
  }
}

function toggleProviderFields() {
  const p = elAiProvider.value;
  elGeminiFields.classList.toggle('hidden', p !== 'gemini');
  elGroqFields.classList.toggle('hidden', p !== 'groq');
  elOpenaiFields.classList.toggle('hidden', p !== 'openai');
  if (elChromeAiFields) elChromeAiFields.classList.toggle('hidden', p !== 'chrome-ai');
  if (elHybridRow) elHybridRow.classList.toggle('hidden', p === 'free');
  if (p === 'chrome-ai') refreshChromeAiStatus();
}

function toggleGeminiCustomInput() {
  const isCustom = elGeminiModelPreset.value === '__custom__';
  elGeminiModelCustom.classList.toggle('hidden', !isCustom);
}

function toggleGroqCustomInput() {
  const isCustom = elGroqModelPreset.value === '__custom__';
  elGroqModelCustom.classList.toggle('hidden', !isCustom);
}

elAiProvider.addEventListener('change', toggleProviderFields);
elGeminiModelPreset.addEventListener('change', toggleGeminiCustomInput);
elGroqModelPreset.addEventListener('change', toggleGroqCustomInput);

function syncSettingsForm() {
  const savedProvider = settings.aiProvider || 'free';
  elAiProvider.value = !chromeAiOptionVisible && savedProvider === 'chrome-ai' ? 'free' : savedProvider;
  elGeminiKey.value = settings.geminiApiKey || '';

  const savedModel = settings.geminiModel || 'gemini-3.5-flash-lite';
  if (PRESET_GEMINI_MODELS.includes(savedModel)) {
    elGeminiModelPreset.value = savedModel;
    elGeminiModelCustom.value = '';
  } else {
    elGeminiModelPreset.value = '__custom__';
    elGeminiModelCustom.value = savedModel;
  }
  toggleGeminiCustomInput();

  elGroqKey.value = settings.groqApiKey || '';
  const savedGroqModel = settings.groqModel || 'openai/gpt-oss-20b';
  if (PRESET_GROQ_MODELS.includes(savedGroqModel)) {
    elGroqModelPreset.value = savedGroqModel;
    elGroqModelCustom.value = '';
  } else {
    elGroqModelPreset.value = '__custom__';
    elGroqModelCustom.value = savedGroqModel;
  }
  toggleGroqCustomInput();

  elOpenaiBase.value = settings.openaiBaseUrl || 'https://api.openai.com/v1';
  elOpenaiKey.value = settings.openaiApiKey || '';
  elOpenaiModel.value = settings.openaiModel || 'gpt-4o-mini';
  if (elSubtitleFreeEngine) elSubtitleFreeEngine.checked = settings.subtitleUseFreeEngine !== false;
  elShortcuts.checked = settings.shortcutsEnabled !== false;
  elSlowRate.value = String(settings.slowPlaybackRate || 0.72);
  toggleProviderFields();
  renderDisabledSites();
}

const elDisabledSitesList = document.getElementById('disabled-sites-list');
const elInputDisabledSite = document.getElementById('input-disabled-site');
const elBtnAddSite = document.getElementById('btn-add-site');
const elBtnResetSites = document.getElementById('btn-reset-sites');

async function saveDisabledSites(nextList) {
  const unique = [...new Set(nextList.map((d) => normalizeSiteDomain(d)).filter(Boolean))];
  settings.disabledSites = unique;
  renderDisabledSites();
  await chrome.runtime.sendMessage({
    type: 'UPDATE_SETTINGS',
    payload: { disabledSites: unique }
  });
}

function renderDisabledSites() {
  if (!elDisabledSitesList) return;
  clearEl(elDisabledSitesList);
  const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : DEFAULT_DISABLED_SITES;
  if (!list.length) {
    elDisabledSitesList.appendChild(createEl('span', 'hint', '目前沒有過濾任何網站（所有影音網站皆會啟用）'));
    return;
  }
  const frag = document.createDocumentFragment();
  for (const domain of list) {
    const chip = createEl('span', 'site-chip');
    chip.appendChild(createEl('span', '', domain));
    const delBtn = createEl('button', 'site-chip-del', '×');
    delBtn.type = 'button';
    delBtn.setAttribute('aria-label', `移除過濾 ${domain}`);
    delBtn.title = `從過濾名單移除 ${domain}`;
    delBtn.addEventListener('click', () => {
      const next = list.filter((item) => item !== domain);
      saveDisabledSites(next);
    });
    chip.appendChild(delBtn);
    frag.appendChild(chip);
  }
  elDisabledSitesList.appendChild(frag);
}

async function handleAddDisabledSite() {
  if (!elInputDisabledSite) return;
  const domain = normalizeSiteDomain(elInputDisabledSite.value);
  if (!domain) {
    setStatusMessage('請輸入有效的網域名稱（例如 facebook.com）', 'err');
    return;
  }
  const list = Array.isArray(settings.disabledSites) ? settings.disabledSites : [...DEFAULT_DISABLED_SITES];
  if (!list.includes(domain)) {
    await saveDisabledSites([...list, domain]);
  }
  elInputDisabledSite.value = '';
  setStatusMessage(`已將 ${domain} 加入過濾名單 ✓`, 'ok', 2800);
}

elBtnAddSite?.addEventListener('click', handleAddDisabledSite);
elInputDisabledSite?.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    handleAddDisabledSite();
  }
});
elBtnResetSites?.addEventListener('click', async () => {
  await saveDisabledSites([...DEFAULT_DISABLED_SITES]);
  setStatusMessage('已恢復預設社群網站過濾名單 ✓', 'ok', 2800);
});

function buildSettingsPatchFromForm() {
  return {
    aiProvider: elAiProvider.value,
    subtitleUseFreeEngine: elSubtitleFreeEngine ? elSubtitleFreeEngine.checked : true,
    geminiApiKey: elGeminiKey.value.trim(),
    geminiModel: getSelectedGeminiModel(),
    groqApiKey: elGroqKey.value.trim(),
    groqModel: getSelectedGroqModel(),
    openaiBaseUrl: elOpenaiBase.value.trim() || 'https://api.openai.com/v1',
    openaiApiKey: elOpenaiKey.value.trim(),
    openaiModel: elOpenaiModel.value.trim() || 'gpt-4o-mini',
    shortcutsEnabled: elShortcuts.checked,
    slowPlaybackRate: Number(elSlowRate.value) || 0.72
  };
}

elTestAiBtn.addEventListener('click', async () => {
  const payload = buildSettingsPatchFromForm();
  elTestAiBtn.disabled = true;
  setStatusMessage('正在測試引擎連線…', 'info');
  try {
    const resp = await chrome.runtime.sendMessage({
      type: 'TEST_AI_CONNECTION',
      payload
    });
    if (resp?.ok) {
      setStatusMessage(`連線成功 · 延遲 ${resp.latencyMs} ms ✓`, 'ok', 5000);
    } else {
      setStatusMessage(`連線失敗：${resp?.error || '未知錯誤'}`, 'err');
    }
  } catch (err) {
    setStatusMessage(`連線測試失敗：${err?.message || String(err)}`, 'err');
  } finally {
    elTestAiBtn.disabled = false;
  }
});

elSettingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  const patch = buildSettingsPatchFromForm();
  const resp = await chrome.runtime.sendMessage({ type: 'UPDATE_SETTINGS', payload: patch });
  if (resp?.ok) {
    settings = resp.settings;
    setStatusMessage('設定已儲存 ✓', 'ok', 2500);
  } else {
    setStatusMessage(`儲存失敗：${resp?.error || '未知錯誤'}`, 'err');
  }
});

// --- One-Click JSON Backup & Restore (never exports/overwrites API keys) ---

const elExportBackupBtn = document.getElementById('btn-export-backup');
const elImportBackupBtn = document.getElementById('btn-import-backup');
const elImportBackupInput = document.getElementById('input-import-backup');
const elBackupMsg = document.getElementById('backup-msg');

function setBackupMsg(text, isErr = false) {
  if (!elBackupMsg) return;
  elBackupMsg.textContent = text;
  elBackupMsg.className = isErr ? 'backup-msg err' : 'backup-msg';
}

elExportBackupBtn?.addEventListener('click', async () => {
  try {
    const resp = await chrome.runtime.sendMessage({ type: 'EXPORT_BACKUP' });
    if (!resp?.ok || !resp.backup) {
      setBackupMsg(`匯出失敗：${resp?.error || '無法讀取資料'}`, true);
      return;
    }
    const dateTag = new Date().toISOString().slice(0, 10);
    const blob = new Blob([JSON.stringify(resp.backup, null, 2)], {
      type: 'application/json;charset=utf-8'
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `cuetap-backup-${dateTag}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    const count = Array.isArray(resp.backup.vocab) ? resp.backup.vocab.length : 0;
    setBackupMsg(`已匯出備份（含 ${count} 個單字，未含 API Key）✓`);
  } catch (err) {
    setBackupMsg(`匯出失敗：${err?.message || String(err)}`, true);
  }
});

elImportBackupBtn?.addEventListener('click', () => {
  elImportBackupInput?.click();
});

elImportBackupInput?.addEventListener('change', async () => {
  const file = elImportBackupInput.files?.[0];
  elImportBackupInput.value = '';
  if (!file) return;
  if (file.size > 10 * 1024 * 1024) {
    setBackupMsg('還原失敗：備份檔超過 10 MB 上限，請確認檔案是否正確', true);
    return;
  }
  try {
    const text = await file.text();
    const parsed = JSON.parse(text);
    const resp = await chrome.runtime.sendMessage({
      type: 'IMPORT_BACKUP',
      payload: parsed
    });
    if (!resp?.ok) {
      setBackupMsg(`還原失敗：${resp?.error || '備份格式不符'}`, true);
      return;
    }
    if (resp.settings) {
      settings = { ...DEFAULT_SETTINGS, ...resp.settings };
      syncSettingsForm();
    }
    if (Array.isArray(resp.vocab)) {
      vocabList = resp.vocab;
      renderVocab();
      renderReview();
    }
    setBackupMsg(
      `還原完成 · 新增合併 ${resp.importedCount ?? 0} 個單字（共 ${resp.totalVocab ?? vocabList.length} 字）✓`
    );
  } catch {
    setBackupMsg('還原失敗：請選擇有效的 CueTap JSON 備份檔', true);
  }
});

// --- Live Updates from Service Worker ---

let currentBrowserTabId = null;

async function refreshActiveTabTranscript(forceScroll = false) {
  try {
    const [activeTab] = await chrome.tabs.query({ active: true, currentWindow: true });
    currentBrowserTabId = activeTab?.id ?? null;
  } catch {
    // Ignore
  }
  const [transResp, liveResp] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_ACTIVE_TRANSCRIPT' }).catch(() => null),
    chrome.runtime.sendMessage({ type: 'CONTROL_ACTIVE_VIDEO', command: 'REFRESH_ACTIVE_CUE' }).catch(() => null)
  ]);

  if (transResp?.ok && transResp.transcript) {
    transcript = transResp.transcript;
    if (typeof transcript.activeIndex === 'number' && transcript.activeIndex >= 0) {
      activeCueIndex = transcript.activeIndex;
    }
  }
  if (liveResp?.ok) {
    const liveIdx =
      typeof liveResp.activeIndex === 'number' && liveResp.activeIndex >= 0
        ? liveResp.activeIndex
        : typeof liveResp.displayIndex === 'number'
          ? liveResp.displayIndex
          : -1;
    if (liveIdx >= 0) activeCueIndex = liveIdx;
    if (typeof liveResp.offsetSec === 'number' || typeof liveResp.syncRate === 'number') {
      updateSyncBadge(liveResp.offsetSec || 0, liveResp.syncRate || 1);
    }
  }
  if (forceScroll) {
    autoFollow = true;
    setBackToLiveVisible(false);
  }
  renderTranscript();
  if (activeCueIndex >= 0 && autoFollow) {
    highlightActiveCueInTranscript(activeCueIndex, { isSeek: forceScroll });
  }
}

chrome.runtime.onMessage.addListener((msg) => {
  if (!msg || !msg.type) return;
  if (msg.type === 'TRANSCRIPT_PUSH' && msg.payload) {
    if (currentBrowserTabId != null && msg.payload.tabId != null && msg.payload.tabId !== currentBrowserTabId) {
      return;
    }
    const isSameTrack =
      transcript &&
      transcript.videoUrl === msg.payload.videoUrl &&
      transcript.trackLabel === msg.payload.trackLabel;
    transcript = msg.payload;
    if (!isSameTrack || (typeof msg.payload.activeIndex === 'number' && msg.payload.activeIndex >= 0)) {
      activeCueIndex = msg.payload.activeIndex ?? -1;
    }
    renderTranscript();
  } else if (msg.type === 'ACTIVE_CUE_PUSH') {
    if (currentBrowserTabId != null && msg.tabId != null && msg.tabId !== currentBrowserTabId) {
      return;
    }
    highlightActiveCueInTranscript(msg.activeIndex, {
      displayIndex: msg.displayIndex,
      isSeek: Boolean(msg.isSeek)
    });
  } else if (msg.type === 'SYNC_STATE_UPDATED') {
    if (currentBrowserTabId != null && msg.tabId != null && msg.tabId !== currentBrowserTabId) {
      return;
    }
    updateSyncBadge(msg.offsetSec, msg.syncRate);
  } else if (msg.type === 'AUTO_SYNC_STATUS') {
    if (msg.state === 'capturing') {
      if (elSpAutoSyncBtn) elSpAutoSyncBtn.disabled = true;
      if (elSpAutoSyncLabel) elSpAutoSyncLabel.textContent = `收音中(${msg.durationSec || 12}s)`;
      setSyncStatusLine('正在靜默聆聽影片對話，請保持影片正常播放…');
    } else if (msg.state === 'analyzing') {
      if (elSpAutoSyncLabel) elSpAutoSyncLabel.textContent = '比對中…';
      setSyncStatusLine('正在比對語音與字幕時間軸…');
    } else if (msg.state === 'idle') {
      if (elSpAutoSyncBtn) elSpAutoSyncBtn.disabled = false;
      if (elSpAutoSyncLabel) elSpAutoSyncLabel.textContent = t('autoSyncBtn', '自動對軸');
    }
  } else if (msg.type === 'SETTINGS_CHANGED' && msg.settings) {
    // Merge non-secret updates (e.g. site filter toggled from popup) while preserving local API keys
    settings = { ...settings, ...msg.settings };
    renderDisabledSites();
  } else if (msg.type === 'VOCAB_UPDATED') {
    loadVocab();
  } else if (msg.type === 'SWITCH_SIDEPANEL_TAB' && msg.tab) {
    switchTab(msg.tab);
  }
});

if (chrome.tabs && chrome.tabs.onActivated) {
  chrome.tabs.onActivated.addListener(() => {
    refreshActiveTabTranscript(true);
  });
}

async function loadVocab() {
  const resp = await chrome.runtime.sendMessage({ type: 'GET_VOCAB' });
  if (resp?.ok && Array.isArray(resp.vocab)) {
    vocabList = resp.vocab;
    renderVocab();
    renderReview();
  }
}

function applySupportLinks() {
  const grid = document.getElementById('sponsor-grid');
  const portaly = document.getElementById('link-portaly');
  const website = document.getElementById('link-website');
  const gh = document.getElementById('link-github');
  let visibleCount = 0;
  if (portaly) {
    if (SUPPORT_LINKS.portaly) {
      portaly.href = SUPPORT_LINKS.portaly;
      portaly.classList.remove('hidden');
      visibleCount++;
    } else {
      portaly.classList.add('hidden');
    }
  }
  if (grid) {
    grid.classList.toggle('hidden', visibleCount === 0);
  }
  if (website && SUPPORT_LINKS.website) website.href = SUPPORT_LINKS.website;
  if (gh && SUPPORT_LINKS.github) gh.href = SUPPORT_LINKS.github;
}

async function init() {
  applyI18n(document);
  configureChromeAiOption();
  applySupportLinks();
  const [settingsResp, vocabResp, tabResp] = await Promise.all([
    chrome.runtime.sendMessage({ type: 'GET_SETTINGS' }),
    chrome.runtime.sendMessage({ type: 'GET_VOCAB' }),
    chrome.runtime.sendMessage({ type: 'CONSUME_SIDEPANEL_TAB' }),
    loadTranscriptFontSize()
  ]);

  if (settingsResp?.ok && settingsResp.settings) {
    settings = { ...DEFAULT_SETTINGS, ...settingsResp.settings };
  }
  if (vocabResp?.ok && Array.isArray(vocabResp.vocab)) {
    vocabList = vocabResp.vocab;
  }

  syncSettingsForm();
  await refreshActiveTabTranscript(true);
  renderVocab();
  renderReview();

  if (tabResp?.ok && tabResp.tab && VALID_TABS.has(tabResp.tab)) {
    switchTab(tabResp.tab);
  }
}

init();
