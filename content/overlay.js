(function () {
  'use strict';

  if (window.__CUETAP_OVERLAY_INSTALLED__) return;
  window.__CUETAP_OVERLAY_INSTALLED__ = true;

  const Parser = globalThis.CueTapParser;
  if (!Parser) return;

  const EVENT_IN = '__cuetap_bridge__';
  const EVENT_READY = '__cuetap_ready__';
  const HOST_ID = 'cuetap-shadow-host';
  const NATIVE_HIDE_STYLE_ID = 'cuetap-hide-native-subs';
  const NATIVE_CAPTION_ATTR = 'data-cuetap-native-caption';

  const NATIVE_CAPTION_SELECTORS = [
    '.ytp-caption-window-container',
    '.jw-captions',
    '.jw-text-track-container',
    '.vjs-text-track-display',
    '.vjs-text-track-cue',
    '.art-subtitle',
    '.plyr__captions',
    '.shaka-text-container',
    '.player-timedtext',
    '.player-timedtext-text-container',
    '.dss-subtitle-renderer-wrapper',
    '.dss-subtitle-renderer-cue',
    '.dss-subtitle-renderer-cue-window',
    '[data-testid="caption_renderer"]',
    '[data-testid*="caption" i]',
    '.atvwebplayersdk-captions-overlay',
    '.atvwebplayersdk-captions-text',
    '[data-purpose="captions-cue-text"]',
    '.dplayer-subtitle',
    '.xgplayer-texttrack',
    '.bpx-player-subtitle-wrap',
    '.fluid_subtitles_container',
    '.mejs__captions-layer',
    '.fp-captions',
    '.vp-captions',
    '[data-media-captions]',
    '.bmpui-ui-subtitle-overlay',
    '.libassjs-canvas-parent',
    'canvas.ass-canvas',
    '.subs-container',
    '.subtitle-overlay',
    '.cc-container',
    '.vidy-captions',
    '.vidy-cue',
    '.vtt-cue',
    '[data-subtitle]',
    `[${NATIVE_CAPTION_ATTR}="1"]`
  ];

  const DOM_CAPTION_QUERY = [
    '.jw-text-track-cue',
    '.jw-captions-text',
    '.vjs-text-track-cue',
    '.art-subtitle',
    '.plyr__caption',
    '.shaka-text-container span',
    '.ytp-caption-segment',
    '.player-timedtext-text-container',
    '.dss-subtitle-renderer-cue',
    '.atvwebplayersdk-captions-text',
    '[data-testid="caption_renderer"]',
    '[data-purpose="captions-cue-text"]',
    '.dplayer-subtitle',
    '.vidy-cue',
    '.vidy-captions',
    '.vtt-cue',
    '[class*="subtitle" i]:not(#cuetap-shadow-host)',
    '[class*="caption" i]:not(#cuetap-shadow-host)'
  ].join(',');

  const DEFAULT_DISABLED_SITES = [
    'facebook.com',
    'fb.watch',
    'instagram.com',
    'threads.net',
    'threads.com',
    'tiktok.com',
    'x.com',
    'twitter.com',
    'reddit.com',
    'pinterest.com',
    'linkedin.com',
    'line.me',
    'dcard.tw',
    'ptt.cc',
    'shopee.tw'
  ];

  function normalizeSiteDomain(raw) {
    let s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    if (s.includes('://')) {
      try {
        s = new URL(s).hostname.toLowerCase();
      } catch {
        return '';
      }
    } else {
      s = s.split('/')[0].split(':')[0].trim();
    }
    s = s.replace(/^\.+|\.+$/g, '').replace(/^www\./, '');
    if (!s || !/^[a-z0-9.-]+$/.test(s) || !s.includes('.')) return '';
    return s;
  }

  let topSiteHost = '';

  function isHostInDisabledList(host, disabledSites) {
    const list = Array.isArray(disabledSites) ? disabledSites : DEFAULT_DISABLED_SITES;
    if (!list.length) return false;
    const h = normalizeSiteDomain(host);
    if (!h) return false;
    for (const rawEntry of list) {
      const entry = normalizeSiteDomain(rawEntry);
      if (!entry) continue;
      if (h === entry || h.endsWith(`.${entry}`)) return true;
    }
    return false;
  }

  function isCurrentSiteDisabled(disabledSites) {
    if (topSiteHost && isHostInDisabledList(topSiteHost, disabledSites)) return true;
    if (isHostInDisabledList(window.location.hostname, disabledSites)) return true;
    if (window !== window.top && document.referrer && isHostInDisabledList(document.referrer, disabledSites)) {
      return true;
    }
    return false;
  }

  const DEFAULT_SETTINGS = {
    enabled: true,
    disabledSites: [...DEFAULT_DISABLED_SITES],
    sourceLang: 'auto',
    targetLang: 'zh-TW',
    showTranslation: true,
    subtitleDisplayMode: 'bilingual',
    hideNativeSubtitles: true,
    theme: 'classic',
    customOrigColor: '#ffffff',
    customTransColor: '#bae6fd',
    customBgColor: '#0f172a',
    customBgOpacity: 52,
    customBlur: 20,
    watchMode: 'normal',
    fontSize: 22,
    translationScale: 0.82,
    swapSubtitleOrder: false,
    subtitleLineGap: 4,
    autoPauseOnWordClick: true,
    autoPauseOnSubtitleHover: true,
    hoverQuickGloss: true,
    showFurigana: true,
    shortcutsEnabled: true,
    slowPlaybackRate: 0.72,
    aiProvider: 'free',
    subtitleUseFreeEngine: true
  };

  let settings = { ...DEFAULT_SETTINGS };
  let siteDisabled = isCurrentSiteDisabled(DEFAULT_DISABLED_SITES);
  let savedWordsSet = new Set();
  const savedWordsMap = new Map(); // normalizedWord -> 'new' | 'learning' | 'mastered'

  // Captured tracks in this frame: id -> { id, label, source, lang, cues: [] }
  const tracksMap = new Map();
  let activeTrackId = null;
  let offsetSec = 0;
  let syncRate = 1;
  let syncAnchors = [];
  let autoSyncRunning = false;
  let domFallbackText = '';
  let lastCueIndex = -1;

  function videoToCueTime(vTime) {
    return vTime * syncRate + offsetSec;
  }

  function cueToVideoTime(cTime) {
    return Math.max(0, (cTime - offsetSec) / (syncRate || 1));
  }
  let lastAutoPausedCueIdx = -1;
  let watchModeRafId = 0;
  let autoPauseGuardUntil = 0;
  let suppressNextSeekedReset = false;
  let suppressSeekedTimer = null;
  let appliedWatchMode = 'normal';
  let slowReplayTargetStart = null;
  let slowReplayTargetEnd = null;
  let normalPlaybackRateBeforeSlow = 1;
  let lastShortcutJump = null; // { index, targetVideoTime, at }
  let pausedByPopover = false;
  let pausedByHover = false;
  let hoverResumeTimer = null;
  let popoverPauseGuardUntil = 0;
  let hoverPauseGuardUntil = 0;
  let hoverUserUnpaused = false;
  let isPointerOverSubBox = false;
  let lastPointerX = -1;
  let lastPointerY = -1;
  let lastPointerMoveAt = 0;
  let bottomOffsetPct = 10; // draggable vertical offset from bottom (percentage)
  let isWebFullscreen = false;
  let webFsTargetEl = null;
  const WEB_FS_STYLE_ID = 'cuetap-web-fullscreen-style';

  // Local caches: translations, hover quick-gloss, and Japanese furigana
  const translationMap = new Map();
  const inFlightTranslations = new Set();
  let translationQueue = new Set();
  let translateFlushTimer = null;
  const glossCache = new Map();
  const grammarCache = new Map();
  let activeGrammarStepper = null;
  let grammarHoverTimer = null;
  const furiganaMap = new Map();
  const furiganaInFlight = new Set();

  // Video & DOM references
  let activeVideo = null;
  let shadowHost = null;
  let shadowRoot = null;
  let ui = null;
  let videoObserver = null;
  let domSubtitleObserver = null;
  let transcriptSyncTimer = null;

  // --- Utilities ---

  let runtimeContextInvalidated = false;
  const CONTEXT_INVALIDATED_MSG = 'CueTap 剛已更新或重新載入，請按 F5 重新整理此影片頁面即可恢復翻譯與查詞';

  function isContextInvalidatedError(msg) {
    return /Extension context invalidated|context invalidated/i.test(String(msg || ''));
  }

  function sendRuntimeMessage(msg) {
    return new Promise((resolve) => {
      if (runtimeContextInvalidated || !chrome?.runtime?.id) {
        runtimeContextInvalidated = true;
        resolve({ ok: false, contextInvalidated: true, error: CONTEXT_INVALIDATED_MSG });
        return;
      }
      try {
        chrome.runtime.sendMessage(msg, (resp) => {
          if (chrome.runtime.lastError) {
            const errMsg = chrome.runtime.lastError.message || '';
            if (isContextInvalidatedError(errMsg) || !chrome?.runtime?.id) {
              runtimeContextInvalidated = true;
              resolve({ ok: false, contextInvalidated: true, error: CONTEXT_INVALIDATED_MSG });
              return;
            }
            resolve({ ok: false, error: errMsg });
            return;
          }
          resolve(resp || { ok: false });
        });
      } catch (err) {
        const errMsg = err?.message || 'Runtime disconnected';
        if (isContextInvalidatedError(errMsg) || !chrome?.runtime?.id) {
          runtimeContextInvalidated = true;
          resolve({ ok: false, contextInvalidated: true, error: CONTEXT_INVALIDATED_MSG });
          return;
        }
        resolve({ ok: false, error: errMsg });
      }
    });
  }

  function getActiveTrack() {
    if (!activeTrackId) return null;
    return tracksMap.get(activeTrackId) || null;
  }

  function getActiveCues() {
    const track = getActiveTrack();
    return track ? track.cues : [];
  }

  function clearEl(el) {
    while (el && el.firstChild) el.removeChild(el.firstChild);
  }

  function createEl(tag, className, text) {
    const el = document.createElement(tag);
    if (className) el.className = className;
    if (text != null) el.textContent = String(text);
    return el;
  }

  function speakText(text, langHint, rate = 0.92) {
    if (!text || typeof speechSynthesis === 'undefined') return;
    try {
      speechSynthesis.cancel();
      const utter = new SpeechSynthesisUtterance(text);
      const lang = langHint && langHint !== 'auto' ? langHint : Parser.detectTextLanguage(text);
      const langMap = {
        en: 'en-US',
        ja: 'ja-JP',
        ko: 'ko-KR',
        zh: 'zh-TW',
        es: 'es-ES',
        fr: 'fr-FR',
        de: 'de-DE',
        it: 'it-IT',
        pt: 'pt-BR',
        ru: 'ru-RU',
        th: 'th-TH'
      };
      utter.lang = langMap[lang] || lang || 'en-US';
      utter.rate = Number.isFinite(rate) && rate >= 0.4 && rate <= 1.5 ? rate : 0.92;
      speechSynthesis.speak(utter);
    } catch {
      // Ignore speech synthesis errors
    }
  }

  function formatClock(sec) {
    const s = Math.max(0, Math.floor(sec || 0));
    const m = Math.floor(s / 60);
    const r = s % 60;
    return `${m}:${String(r).padStart(2, '0')}`;
  }

  function isEditableElement(target) {
    if (!target || target.nodeType !== 1) return false;
    const tag = (target.tagName || '').toLowerCase();
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
    if (target.isContentEditable) return true;
    const role = ((target.getAttribute && target.getAttribute('role')) || '').toLowerCase();
    if (role === 'textbox' || role === 'searchbox' || role === 'combobox') return true;
    return false;
  }

  function isEditableEvent(e) {
    if (!e) return false;
    if (isEditableElement(e.target)) return true;
    if (typeof e.composedPath === 'function') {
      const path = e.composedPath();
      for (let i = 0; i < path.length; i++) {
        if (isEditableElement(path[i])) return true;
      }
    }
    return false;
  }

  // --- Native Subtitle Hiding ---

  const hiddenByCueTapTracks = new WeakSet();
  const boundTrackListVideos = new WeakSet();
  const detectedDomCaptionNodes = new Set();
  const savedNativeNodeStyles = new WeakMap();

  function markDetectedNativeCaptionNode(node) {
    if (!node || node.nodeType !== 1 || node.id === HOST_ID) return;
    if (node.closest && node.closest(`#${HOST_ID}`)) return;
    if (!savedNativeNodeStyles.has(node)) {
      savedNativeNodeStyles.set(node, node.getAttribute('style'));
    }
    detectedDomCaptionNodes.add(node);
    if (settings.enabled && settings.hideNativeSubtitles) {
      node.setAttribute(NATIVE_CAPTION_ATTR, '1');
      try {
        node.style.setProperty('opacity', '0', 'important');
        node.style.setProperty('visibility', 'hidden', 'important');
        node.style.setProperty('pointer-events', 'none', 'important');
      } catch {
        // Ignore
      }
    }
  }

  function clearDetectedNativeCaptionAttrs(clearSet = false) {
    for (const node of detectedDomCaptionNodes) {
      try {
        if (node && node.removeAttribute) {
          node.removeAttribute(NATIVE_CAPTION_ATTR);
          if (savedNativeNodeStyles.has(node)) {
            const origStyle = savedNativeNodeStyles.get(node);
            if (origStyle == null) node.removeAttribute('style');
            else node.setAttribute('style', origStyle);
            savedNativeNodeStyles.delete(node);
          }
        }
      } catch {
        // Ignore detached/cross-realm errors
      }
    }
    if (clearSet) detectedDomCaptionNodes.clear();
  }

  function normalizeForCaptionMatch(str) {
    return String(str || '')
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim();
  }

  // Universal text-verified caption hider: catches Tailwind/custom players (e.g. press4tv.st) & open Shadow DOM captions
  function scanAndHideMatchingCaptionElements(rootContainer, activeText) {
    if (!rootContainer || !settings.enabled || !settings.hideNativeSubtitles) return;
    const normActive = normalizeForCaptionMatch(activeText);
    if (normActive.length < 4) return;

    const skipTags = new Set(['SCRIPT', 'STYLE', 'VIDEO', 'AUDIO', 'TRACK', 'SOURCE', 'SVG', 'PATH', 'IFRAME']);
    const skipControlSelector =
      '.ytp-chrome-bottom, .ytp-chrome-top, .vjs-control-bar, .jw-controls, .plyr__controls, .header-top, .player-surface, .vidy-controls-section';
    let visited = 0;
    const MAX_VISITED = 260;

    const walk = (root) => {
      if (!root || visited >= MAX_VISITED) return;
      const children = root.children;
      if (!children) return;
      for (let i = 0; i < children.length && visited < MAX_VISITED; i++) {
        const el = children[i];
        if (!el || el.id === HOST_ID || skipTags.has(el.tagName)) continue;
        if (el.matches && el.matches(skipControlSelector)) continue;
        visited++;

        if (el.shadowRoot) {
          walk(el.shadowRoot);
        }

        // Skip expensive textContent concatenation on large structural wrappers; drill directly into children
        if (el.childElementCount > 12) {
          walk(el);
          continue;
        }

        const rawTxt = el.textContent || '';
        if (!rawTxt || rawTxt.length > 360) {
          if (el.childElementCount > 0) walk(el);
          continue;
        }
        const normEl = normalizeForCaptionMatch(rawTxt);
        if (
          normEl.length >= 4 &&
          (normEl === normActive ||
            (normEl.length >= 6 && normActive.includes(normEl)) ||
            (normActive.length >= 6 && normEl.includes(normActive) && normEl.length <= normActive.length * 1.6))
        ) {
          // Prefer hiding the deepest matching leaf container rather than the whole player wrapper
          let childMatches = false;
          if (el.childElementCount > 0) {
            for (let j = 0; j < el.children.length; j++) {
              const cn = normalizeForCaptionMatch(el.children[j].textContent || '');
              if (cn.length >= 4 && (cn === normActive || normActive.includes(cn) || cn.includes(normActive))) {
                childMatches = true;
                break;
              }
            }
          }
          if (childMatches) {
            walk(el);
          } else {
            markDetectedNativeCaptionNode(el);
          }
        } else if (el.childElementCount > 0) {
          walk(el);
        }
      }
    };

    walk(rootContainer);
  }

  function syncNativeSubtitleVisibility() {
    const shouldHide =
      settings.enabled &&
      settings.hideNativeSubtitles &&
      Boolean(activeVideo) &&
      (getActiveCues().length > 0 || Boolean(domFallbackText));

    let styleEl = document.getElementById(NATIVE_HIDE_STYLE_ID);
    if (shouldHide) {
      if (!styleEl) {
        styleEl = document.createElement('style');
        styleEl.id = NATIVE_HIDE_STYLE_ID;
        styleEl.textContent = `
          ${NATIVE_CAPTION_SELECTORS.join(', ')} {
            opacity: 0 !important;
            visibility: hidden !important;
            pointer-events: none !important;
          }
          video::-webkit-media-text-track-container,
          video::-webkit-media-text-track-display,
          video::-webkit-media-text-track-display-backdrop {
            display: none !important;
            opacity: 0 !important;
            visibility: hidden !important;
          }
          video::cue {
            color: transparent !important;
            background: transparent !important;
            background-color: transparent !important;
            text-shadow: none !important;
            visibility: hidden !important;
          }
        `;
        (document.head || document.documentElement).appendChild(styleEl);
      }
      if (activeVideo && activeVideo.textTracks) {
        for (const tt of activeVideo.textTracks) {
          if (tt.mode === 'showing') {
            hiddenByCueTapTracks.add(tt);
            try {
              tt.mode = 'hidden';
            } catch {
              // Ignore
            }
          }
        }
      }
      for (const node of detectedDomCaptionNodes) {
        if (node && node.isConnected) {
          node.setAttribute(NATIVE_CAPTION_ATTR, '1');
        } else {
          detectedDomCaptionNodes.delete(node);
        }
      }
    } else {
      if (styleEl) styleEl.remove();
      clearDetectedNativeCaptionAttrs(false);
      if (activeVideo && activeVideo.textTracks) {
        for (const tt of activeVideo.textTracks) {
          if (hiddenByCueTapTracks.has(tt) && tt.mode === 'hidden') {
            try {
              tt.mode = 'showing';
            } catch {
              // Ignore
            }
            hiddenByCueTapTracks.delete(tt);
          }
        }
      }
    }
  }

  // --- Translation Pipeline (Urgent 1-Line Express Lane + Single-Flight Lookahead) ---

  const transFailState = new Map(); // text -> { count, nextTryAt }
  const urgentInFlight = new Set();
  let lookaheadInFlight = false;
  let seekPretranslateTimer = null;
  let urgentRetryTimer = null;

  function needsTranslation(text) {
    return /\p{L}/u.test(String(text || ''));
  }

  function sendTranslateBatchWithTimeout(texts, timeoutMs = 6500) {
    return Promise.race([
      sendRuntimeMessage({ type: 'TRANSLATE_BATCH', texts }),
      new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
    ]);
  }

  function applyTranslationResults(batch, resp) {
    if (resp?.contextInvalidated || runtimeContextInvalidated) {
      runtimeContextInvalidated = true;
      translationQueue.clear();
      clearTimeout(seekPretranslateTimer);
      clearTimeout(urgentRetryTimer);
      renderCurrentSubtitle(true);
      return;
    }
    const now = Date.now();
    if (resp?.ok && resp.translations) {
      for (const orig of batch) {
        const trans = String(resp.translations[orig] || '').trim();
        if (trans) {
          translationMap.set(orig, trans);
          transFailState.delete(orig);
        } else {
          const prev = transFailState.get(orig) || { count: 0, nextTryAt: 0 };
          const count = prev.count + 1;
          transFailState.set(orig, { count, nextTryAt: now + count * 1800 });
        }
      }
      if (translationMap.size > 2500) {
        let excess = translationMap.size - 2000;
        for (const k of translationMap.keys()) {
          translationMap.delete(k);
          if (--excess <= 0) break;
        }
      }
      if (transFailState.size > 400) {
        transFailState.clear();
      }
      renderCurrentSubtitle(true);
      scheduleTranscriptSync();
    } else {
      for (const orig of batch) {
        const prev = transFailState.get(orig) || { count: 0, nextTryAt: 0 };
        const count = prev.count + 1;
        transFailState.set(orig, { count, nextTryAt: now + count * 1800 });
      }
      renderCurrentSubtitle(true);
    }
  }

  function scheduleUrgentRetry(t, delayMs) {
    clearTimeout(urgentRetryTimer);
    urgentRetryTimer = setTimeout(() => {
      urgentRetryTimer = null;
      if (!translationMap.has(t) && getCurrentOriginalText() === t) {
        translateUrgentLine(t);
      }
    }, Math.max(150, Math.min(delayMs, 6000)));
  }

  // Express lane for the currently displayed subtitle line: never waits behind lookahead batches
  async function translateUrgentLine(rawText) {
    if (!settings.enabled || !settings.showTranslation) return;
    const t = String(rawText || '').trim();
    if (!t || !needsTranslation(t) || translationMap.has(t) || urgentInFlight.has(t)) return;
    const fail = transFailState.get(t);
    if (fail) {
      if (fail.count >= 3) return;
      const waitMs = fail.nextTryAt - Date.now();
      if (waitMs > 0) {
        scheduleUrgentRetry(t, waitMs + 80);
        return;
      }
    }

    translationQueue.delete(t);
    urgentInFlight.add(t);
    try {
      const resp = await sendTranslateBatchWithTimeout([t], 6500);
      applyTranslationResults([t], resp);
      if (!translationMap.has(t)) {
        const nextFail = transFailState.get(t);
        if (nextFail && nextFail.count < 3 && getCurrentOriginalText() === t) {
          scheduleUrgentRetry(t, Math.max(400, nextFail.nextTryAt - Date.now() + 80));
        }
      }
    } finally {
      urgentInFlight.delete(t);
    }
  }

  function queueTranslation(texts) {
    if (!settings.enabled || !settings.showTranslation) return;
    let added = false;
    const now = Date.now();
    for (const raw of texts) {
      const t = String(raw || '').trim();
      if (!t || !needsTranslation(t) || translationMap.has(t) || inFlightTranslations.has(t) || urgentInFlight.has(t)) {
        continue;
      }
      const fail = transFailState.get(t);
      if (fail && (fail.count >= 3 || now < fail.nextTryAt)) continue;
      translationQueue.add(t);
      added = true;
    }
    if (!added) return;
    if (!translateFlushTimer && !lookaheadInFlight) {
      translateFlushTimer = setTimeout(flushTranslationQueue, 90);
    }
  }

  async function flushTranslationQueue() {
    translateFlushTimer = null;
    if (lookaheadInFlight) return;
    const batch = [...translationQueue].slice(0, 6);
    if (!batch.length) return;
    lookaheadInFlight = true;
    for (const t of batch) {
      translationQueue.delete(t);
      inFlightTranslations.add(t);
    }

    try {
      const resp = await sendTranslateBatchWithTimeout(batch, 8500);
      applyTranslationResults(batch, resp);
    } finally {
      for (const t of batch) {
        inFlightTranslations.delete(t);
      }
      lookaheadInFlight = false;
      if (translationQueue.size > 0 && !translateFlushTimer) {
        translateFlushTimer = setTimeout(flushTranslationQueue, 160);
      }
    }
  }

  function pretranslateWindow(centerIndex, fromSeek = false) {
    const cues = getActiveCues();
    if (!cues.length || !settings.showTranslation) return;
    if (fromSeek) {
      // Drop stale pre-seek lines immediately so scrubbing never piles up old requests or triggers HTTP 429
      translationQueue.clear();
      clearTimeout(seekPretranslateTimer);
      seekPretranslateTimer = setTimeout(() => {
        seekPretranslateTimer = null;
        pretranslateWindow(centerIndex, false);
      }, 320);
      return;
    }
    const start = Math.max(0, centerIndex - 1);
    const end = Math.min(cues.length - 1, centerIndex + 8);
    const slice = [];
    for (let i = start; i <= end; i++) {
      slice.push(cues[i].text);
    }
    queueTranslation(slice);
  }

  // --- Track Management ---

  let currentYoutubeVideoId = '';
  const IS_YOUTUBE_PAGE = /(^|\.)youtube\.com$/i.test(window.location.hostname);
  let activeVideoSrcKey = '';
  let activeVideoDuration = 0;
  let activeVideoLastTime = 0;
  let pendingBlobSrcSwitch = null;

  function normalizeVideoSrcKey(rawSrc) {
    const s = String(rawSrc || '').trim();
    if (!s) return '';
    if (s.startsWith('blob:') || s.startsWith('data:')) return s;
    try {
      const u = new URL(s, window.location.href);
      return `${u.origin}${u.pathname}`;
    } catch {
      return s.split(/[?#]/)[0];
    }
  }

  function isDifferentVideoSource(prev, next) {
    if (!prev?.srcKey || !next?.srcKey || prev.srcKey === next.srcKey) return false;
    const prevIsBlob = prev.srcKey.startsWith('blob:');
    const nextIsBlob = next.srcKey.startsWith('blob:');
    if (!prevIsBlob && !nextIsBlob) return true;
    const durationChanged =
      Number.isFinite(prev.duration) &&
      Number.isFinite(next.duration) &&
      prev.duration > 5 &&
      next.duration > 5 &&
      Math.abs(next.duration - prev.duration) > 2.5;
    const restartedFromBeginning = (Number(prev.lastTime) || 0) > 3.0 && (Number(next.currentTime) || 0) < 2.0;
    return durationChanged || restartedFromBeginning;
  }

  function notifyBridgeClearCache() {
    try {
      window.dispatchEvent(new CustomEvent('__cuetap_reset__'));
    } catch {
      // Ignore
    }
  }

  function clearVisibleSubtitleDisplay() {
    if (ui?.subBox) ui.subBox.classList.add('empty');
    if (ui?.origLine) {
      ui.origLine.dataset.raw = '';
      clearEl(ui.origLine);
    }
    if (ui?.transLine) ui.transLine.textContent = '';
    ui?.hideGlossTip?.();
  }

  function resetTracksForNavigation() {
    tracksMap.clear();
    activeTrackId = null;
    offsetSec = 0;
    syncRate = 1;
    syncAnchors = [];
    pendingRestoredSyncToast = false;
    lastCueIndex = -1;
    lastAutoPausedCueIdx = -1;
    lastReportedVideoTime = -1;
    lastShortcutJump = null;
    activeVideoSrcKey = '';
    activeVideoDuration = 0;
    activeVideoLastTime = 0;
    pendingBlobSrcSwitch = null;
    pausedByHover = false;
    hoverPauseGuardUntil = 0;
    hoverUserUnpaused = false;
    isPointerOverSubBox = false;
    clearTimeout(hoverResumeTimer);
    hoverResumeTimer = null;
    translationQueue.clear();
    clearTimeout(seekPretranslateTimer);
    seekPretranslateTimer = null;
    clearTimeout(urgentRetryTimer);
    urgentRetryTimer = null;
    if (slowReplayTargetEnd != null && activeVideo) {
      activeVideo.playbackRate = normalPlaybackRateBeforeSlow || 1;
    }
    slowReplayTargetStart = null;
    slowReplayTargetEnd = null;
    domFallbackText = '';
    clearDetectedNativeCaptionAttrs(true);
    updateSyncBadgeUI();
    refreshTrackSelector();
    clearVisibleSubtitleDisplay();
    if (transcriptSyncTimer) {
      clearTimeout(transcriptSyncTimer);
      transcriptSyncTimer = null;
    }
    sendRuntimeMessage({
      type: 'UPDATE_TRANSCRIPT',
      payload: {
        videoTitle: document.title || '',
        videoUrl: window.location.href,
        source: '',
        trackLabel: '',
        cues: [],
        activeIndex: -1,
        offsetSec: 0,
        syncRate: 1
      }
    });
  }

  function registerTrack({ id, label, source, lang = '', cues, forceActivate = false }) {
    if (!Array.isArray(cues) || !cues.length) return;
    const cleanId = id || `${source}-${tracksMap.size + 1}`;
    const existing = tracksMap.get(cleanId);
    const track = {
      id: cleanId,
      label: label || source || '字幕軌',
      source: source || 'detected',
      lang,
      cues
    };
    tracksMap.set(cleanId, track);

    // Prefer manual uploaded > explicitly forced track (e.g. fresh YouTube video/CC switch) > richer track
    if (
      !activeTrackId ||
      source === 'upload' ||
      (forceActivate && activeTrackId !== 'upload') ||
      (!existing && cues.length > (getActiveCues().length || 0) && activeTrackId !== 'upload')
    ) {
      activeTrackId = cleanId;
      lastCueIndex = -1;
      lastAutoPausedCueIdx = -1;
      domFallbackText = '';
    }

    refreshTrackSelector();
    syncNativeSubtitleVisibility();

    if (activeVideo) {
      const idx = Parser.findActiveCueIndex(getActiveCues(), activeVideo.currentTime, offsetSec, syncRate);
      pretranslateWindow(Math.max(0, idx));
      renderCurrentSubtitle(true);
      scheduleTranscriptSync();
      if (pendingRestoredSyncToast && ui) {
        pendingRestoredSyncToast = false;
        showHudToast(`已自動套用上次對軸 ${formatSyncBadgeText()} ✓`);
      }
    }
  }

  function formatFriendlyTrackLabel(track, index) {
    const raw = String(track?.label || '').trim();
    const langNames = {
      en: '英文',
      ja: '日文',
      ko: '韓文',
      zh: '中文',
      es: '西班牙文',
      fr: '法文',
      de: '德文',
      th: '泰文',
      ru: '俄文'
    };

    if (track?.source === 'youtube' || track?.source === 'upload') {
      return raw || `字幕軌 ${index + 1}`;
    }

    // Replace ugly numeric/hash filenames like "1956048949.vtt (fetch)" with clean labels
    const cleaned = raw.replace(/\s*\((fetch|xhr|net|Track)\)\s*$/i, '').trim();
    const extMatch = cleaned.match(/\.(vtt|srt|ass|ssa|ttml)$/i);
    const extTag = extMatch ? extMatch[1].toUpperCase() : '';
    const stem = cleaned.replace(/\.(vtt|srt|ass|ssa|ttml)$/i, '');
    const isUglyHash = !stem || /^[0-9a-f_-]{6,}$/i.test(stem) || /^\d+$/.test(stem);

    const sampleText = track?.cues?.slice(0, 6).map((c) => c.text).join(' ') || '';
    const detected = track?.lang
      ? track.lang.slice(0, 2).toLowerCase()
      : Parser.detectTextLanguage(sampleText);
    const langLabel = langNames[detected] ? `${langNames[detected]}字幕` : `字幕軌 ${index + 1}`;

    if (isUglyHash) {
      return extTag ? `${langLabel} · ${extTag}` : langLabel;
    }
    return extTag ? `${stem.slice(0, 18)} · ${extTag}` : cleaned.slice(0, 22);
  }

  function refreshTrackSelector() {
    if (!ui || !ui.trackSelect) return;
    clearEl(ui.trackSelect);

    if (tracksMap.size === 0) {
      const opt = createEl('option', '', domFallbackText ? '畫面字幕（即時偵測）' : '等待字幕軌…');
      opt.value = '';
      ui.trackSelect.appendChild(opt);
      return;
    }

    let idx = 0;
    for (const track of tracksMap.values()) {
      const niceLabel = formatFriendlyTrackLabel(track, idx++);
      track.displayLabel = niceLabel;
      const opt = createEl('option', '', `${niceLabel}（${track.cues.length} 句）`);
      opt.value = track.id;
      if (track.id === activeTrackId) opt.selected = true;
      ui.trackSelect.appendChild(opt);
    }
  }

  // --- Subtitle Discovery Layers ---

  function getSegmentGroupId(url, label) {
    try {
      const u = new URL(url, window.location.href);
      const parts = u.pathname.split('/');
      const last = parts.pop() || '';
      // Treat numeric/chunked filenames (e.g. seg_001.vtt, 12.ttml) as segments of one track
      if (/^(seg|chunk|part|frag|sub)?[-_]?\d+\.(vtt|ttml|xml|srt)$/i.test(last)) {
        return `seg:${u.origin}${parts.join('/')}`;
      }
      return `net:${url}`;
    } catch {
      return `net:${url || label}`;
    }
  }

  function extractLangFromUrl(rawUrl) {
    try {
      if (!rawUrl) return '';
      const u = new URL(rawUrl, window.location.href);
      return u.searchParams.get('tlang') || u.searchParams.get('lang') || u.searchParams.get('srclang') || '';
    } catch {
      return '';
    }
  }

  function registerSegmentedOrFullTrack(url, label, source, cues, forceActivate = false, lang = '') {
    const id = getSegmentGroupId(url, label);
    const existing = tracksMap.get(id);
    const resolvedLang = lang || extractLangFromUrl(url);
    if (existing && id.startsWith('seg:')) {
      const merged = Parser.normalizeCues ? Parser.normalizeCues([...existing.cues, ...cues]) : [...existing.cues, ...cues];
      registerTrack({
        id,
        label: existing.label || label,
        source,
        lang: existing.lang || resolvedLang,
        cues: merged,
        forceActivate
      });
      return;
    }
    registerTrack({ id, label, source, lang: resolvedLang, cues, forceActivate });
  }

  function extractYouTubeVideoIdFromUrl(rawUrl) {
    try {
      if (!rawUrl) return '';
      const u = new URL(rawUrl, window.location.href);
      const v = u.searchParams.get('v');
      if (v) return v;
      if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || '';
    } catch {
      // Ignore
    }
    return '';
  }

  // Layer 1: Receive MAIN-world intercepted tracks & YouTube caption lists
  window.addEventListener(EVENT_IN, async (event) => {
    if (siteDisabled) return;
    let msg;
    try {
      msg = typeof event.detail === 'string' ? JSON.parse(event.detail) : event.detail;
    } catch {
      return;
    }
    if (!msg || !msg.kind) return;

    if (msg.kind === 'VIDEO_NAVIGATED') {
      const nextVid = msg.videoId || extractYouTubeVideoIdFromUrl(msg.url || window.location.href);
      // Do NOT wipe tracks if SUBTITLE_PAYLOAD for this exact new videoId already arrived before yt-navigate-finish!
      if (nextVid && nextVid === currentYoutubeVideoId && tracksMap.size > 0) {
        if (!activeVideo || !activeVideo.isConnected) {
          activeVideo = null;
          scanForVideos();
        }
        return;
      }
      resetTracksForNavigation();
      currentYoutubeVideoId = nextVid || '';
      activeVideo = null;
      setTimeout(() => {
        restoreSavedVideoSync(nextVid || '');
        scanForVideos();
      }, 200);
      setTimeout(() => {
        if (!activeVideo || !activeVideo.isConnected) {
          activeVideo = null;
        }
        scanForVideos();
      }, 1000);
      return;
    }

    if (msg.kind === 'SUBTITLE_PAYLOAD' && msg.text) {
      const isYtTimedText = String(msg.url || '').includes('/api/timedtext');
      const payloadYtVid = msg.videoId || (isYtTimedText ? extractYouTubeVideoIdFromUrl(msg.url) : '');
      if (payloadYtVid) {
        const pageYtVid = extractYouTubeVideoIdFromUrl(window.location.href);
        // Drop late-arriving subtitle response from a previous YouTube video
        if (pageYtVid && payloadYtVid !== pageYtVid) return;
        if (payloadYtVid !== currentYoutubeVideoId) {
          resetTracksForNavigation();
          currentYoutubeVideoId = payloadYtVid;
          restoreSavedVideoSync(payloadYtVid);
        }
      }
      const cues = Parser.parseSubtitles(msg.text, msg.url);
      if (cues.length) {
        registerSegmentedOrFullTrack(
          msg.url,
          msg.label || '字幕',
          msg.sourceType || 'network',
          cues,
          Boolean(payloadYtVid),
          msg.lang || ''
        );
      }
      return;
    }

    if (msg.kind === 'SUBTITLE_RESOURCE_URL' && msg.url) {
      const resp = await sendRuntimeMessage({ type: 'FETCH_SUBTITLE_URL', url: msg.url });
      if (resp?.ok && resp.text) {
        const cues = Parser.parseSubtitles(resp.text, msg.url);
        if (cues.length) {
          registerSegmentedOrFullTrack(msg.url, msg.label || '字幕', 'resource', cues);
        }
      }
      return;
    }

    if (msg.kind === 'PROGRAMMATIC_CUES' && Array.isArray(msg.cues) && msg.cues.length) {
      const cues = msg.cues
        .map((c) => ({
          start: Number(c.start) || 0,
          end: Number(c.end) || (Number(c.start) || 0) + 2.5,
          text: Parser.cleanCueText(c.text)
        }))
        .filter((c) => c.text);
      if (cues.length) {
        registerTrack({
          id: `prog:${msg.label}:${msg.language}`,
          label: `${msg.label || '播放器字幕'} (Track)`,
          source: 'programmatic',
          lang: msg.language || '',
          cues
        });
      }
      return;
    }

    if (msg.kind === 'YOUTUBE_TRACKS' && IS_YOUTUBE_PAGE && Array.isArray(msg.tracks) && msg.tracks.length) {
      const videoChanged = Boolean(msg.videoId && msg.videoId !== currentYoutubeVideoId);
      if (videoChanged) {
        if (currentYoutubeVideoId) {
          resetTracksForNavigation();
        }
        currentYoutubeVideoId = msg.videoId;
        await restoreSavedVideoSync(msg.videoId);
      }
      // Choose best source track: explicit sourceLang > video's spoken language (manual > ASR) > non-target
      const preferred = selectBestYouTubeTrack(msg.tracks, msg.spokenLang || '');
      if (preferred && preferred.baseUrl) {
        await fetchAndRegisterYouTubeTrack(preferred, msg.videoId, msg.pot || '', msg.potc || '');
      }
    }
  });

  function normalizeBaseLangCode(code) {
    const raw = String(code || '').trim().toLowerCase().split('.')[0];
    if (!raw) return '';
    if (raw.startsWith('zh')) return raw;
    return raw.split(/[-_]/)[0];
  }

  function selectBestYouTubeTrack(tracks, spokenLang = '') {
    if (!Array.isArray(tracks) || !tracks.length) return null;
    const manual = tracks.filter((t) => t.kind !== 'asr');
    const findByLang = (langCode) => {
      const want = normalizeBaseLangCode(langCode);
      if (!want) return null;
      const manualHit = manual.find((t) => normalizeBaseLangCode(t.languageCode) === want);
      if (manualHit) return manualHit;
      return tracks.find((t) => normalizeBaseLangCode(t.languageCode) === want) || null;
    };

    if (settings.sourceLang && settings.sourceLang !== 'auto') {
      const exact = findByLang(settings.sourceLang);
      if (exact) return exact;
    }

    const detectedSpoken =
      spokenLang ||
      (tracks.find((t) => t.kind === 'asr' && t.languageCode)?.languageCode || '');
    if (detectedSpoken) {
      const spokenHit = findByLang(detectedSpoken);
      if (spokenHit) return spokenHit;
    }

    const pool = manual.length ? manual : tracks;
    const tgt = normalizeBaseLangCode(settings.targetLang || '');
    const nonTarget = pool.find((t) => normalizeBaseLangCode(t.languageCode) !== tgt);
    return nonTarget || pool[0];
  }

  async function fetchYouTubeCaptionText(url) {
    try {
      const sameOriginResp = await fetch(url, { credentials: 'include' });
      if (sameOriginResp && sameOriginResp.ok) {
        const txt = await sameOriginResp.text();
        if (txt && txt.trim().length > 10) return txt;
      }
    } catch {
      // Fall back to background fetch below
    }
    try {
      const resp = await sendRuntimeMessage({ type: 'FETCH_SUBTITLE_URL', url });
      if (resp?.ok && resp.text && resp.text.trim().length > 10) return resp.text;
    } catch {
      // Ignore
    }
    return '';
  }

  async function fetchAndRegisterYouTubeTrack(track, videoId, pot = '', potc = '') {
    try {
      if (!IS_YOUTUBE_PAGE) return;
      const u = new URL(track.baseUrl);
      if (
        u.protocol !== 'https:' ||
        !/(^|\.)youtube\.com$/i.test(u.hostname) ||
        !u.pathname.includes('/api/timedtext')
      ) {
        return;
      }
      if (pot && !u.searchParams.get('pot')) {
        u.searchParams.set('pot', pot);
        if (potc) u.searchParams.set('potc', potc);
      }
      u.searchParams.set('fmt', 'json3');
      let rawText = await fetchYouTubeCaptionText(u.toString());
      if (!rawText) {
        u.searchParams.delete('fmt');
        rawText = await fetchYouTubeCaptionText(u.toString());
      }
      if (rawText) {
        const cues = Parser.parseSubtitles(rawText, u.toString());
        if (cues.length) {
          registerTrack({
            id: `yt:${videoId}:${track.languageCode}:${track.kind}`,
            label: `YouTube ${track.name}`,
            source: 'youtube',
            lang: track.languageCode || '',
            cues
          });
        }
      }
    } catch {
      // Ignore
    }
  }

  // Layer 2: Scan HTML5 <video> <track> tags & video.textTracks
  async function scanVideoTracks(video) {
    if (!video) return;

    // 2a. <track src="..."> elements (skip metadata / chapters / thumbnails / descriptions)
    const trackEls = video.querySelectorAll('track[src]');
    for (const el of trackEls) {
      const kind = String(el.kind || el.getAttribute('kind') || '').toLowerCase();
      if (kind && kind !== 'subtitles' && kind !== 'captions') continue;
      const src = el.src;
      if (!src || tracksMap.has(`el:${src}`)) continue;
      if (typeof Parser.isThumbnailTrackUrl === 'function' && Parser.isThumbnailTrackUrl(src)) continue;
      const resp = await sendRuntimeMessage({ type: 'FETCH_SUBTITLE_URL', url: src });
      if (resp?.ok && resp.text) {
        const cues = Parser.parseSubtitles(resp.text, src);
        if (cues.length) {
          registerTrack({
            id: `el:${src}`,
            label: el.label || el.srclang || 'HTML5 字幕',
            source: 'track-el',
            lang: el.srclang || '',
            cues
          });
        }
      }
    }

    // 2b. Live video.textTracks (including cues injected by HLS.js / Video.js / JWPlayer)
    if (video.textTracks && video.textTracks.length) {
      for (let i = 0; i < video.textTracks.length; i++) {
        const tt = video.textTracks[i];
        if (tt.kind !== 'subtitles' && tt.kind !== 'captions') continue;
        attachTextTrackListener(tt, i);
      }
    }
  }

  const attachedTextTracks = new WeakSet();
  function attachTextTrackListener(tt, index) {
    if (!tt || attachedTextTracks.has(tt)) return;
    attachedTextTracks.add(tt);

    if (tt.mode === 'disabled') {
      try {
        tt.mode = 'hidden';
      } catch {
        // Ignore
      }
    }

    const isBadCue = (t) =>
      typeof Parser.isNonDialogueCueText === 'function' ? Parser.isNonDialogueCueText(t) : false;

    const pullCues = () => {
      if (!tt.cues || !tt.cues.length) return;
      const cues = [];
      let nonDialogue = 0;
      let totalNonEmpty = 0;
      for (let i = 0; i < tt.cues.length; i++) {
        const c = tt.cues[i];
        const text = Parser.cleanCueText(c.text);
        if (!text) continue;
        totalNonEmpty++;
        if (isBadCue(text)) {
          nonDialogue++;
          continue;
        }
        cues.push({ start: c.startTime, end: c.endTime, text });
      }
      if (totalNonEmpty > 0 && nonDialogue / totalNonEmpty >= 0.35) return;
      if (cues.length) {
        registerTrack({
          id: `tt:${index}:${tt.label || tt.language}`,
          label: tt.label || tt.language || `字幕軌 ${index + 1}`,
          source: 'textTrack',
          lang: tt.language || '',
          cues
        });
      }
    };

    pullCues();
    tt.addEventListener('cuechange', () => {
      pullCues();
      if (settings.enabled && settings.hideNativeSubtitles && tt.mode === 'showing') {
        hiddenByCueTapTracks.add(tt);
        try {
          tt.mode = 'hidden';
        } catch {
          // Ignore
        }
      }
      // Fallback for single-active-cue tracks (clear immediately during silent pauses)
      if (!getActiveCues().length) {
        const liveText =
          tt.activeCues && tt.activeCues.length
            ? Array.from(tt.activeCues)
                .map((c) => Parser.cleanCueText(c.text))
                .filter((t) => t && !isBadCue(t))
                .join(' ')
            : '';
        if (liveText !== domFallbackText) {
          domFallbackText = liveText;
          if (liveText) {
            translateUrgentLine(liveText);
          }
          renderCurrentSubtitle(true);
        }
      }
    });
  }

  // Layer 3: DOM Subtitle Observer Fallback (for players rendering pure DOM captions)
  function startDomSubtitleObserver(container) {
    if (domSubtitleObserver) {
      domSubtitleObserver.disconnect();
      domSubtitleObserver = null;
    }
    if (!container) return;

    const readDomCaptions = () => {
      if (siteDisabled) return;
      const hasTimedCues = getActiveCues().length > 0;

      if (hasTimedCues) {
        if (settings.enabled && settings.hideNativeSubtitles) {
          const activeText = getCurrentOriginalText();
          if (activeText && activeText.length >= 4) {
            scanAndHideMatchingCaptionElements(container, activeText);
          }
        }
        return;
      }

      const ignoreUiSel =
        'button, a, input, select, textarea, ul, ol, li, h1, h2, h3, h4, article, header, footer, nav, figcaption, [role="heading"], [role="button"], [role="menu"], [role="menuitem"], [role="option"], [role="listbox"], [role="dialog"], .header-top, .player-surface, .vidy-controls-section, .ytp-chrome-bottom, .ytp-chrome-top, .vjs-control-bar, .jw-controls, .plyr__controls';
      const interactiveChildSel =
        'button, a, input, select, textarea, ul, ol, li, [role="menu"], [role="menuitem"], [role="option"], [role="radio"], [role="checkbox"], [role="switch"], [role="slider"], [role="listbox"]';
      const uiChromeClassRe =
        /(?:^|[\s_-])(menu|menus|popup|popover|modal|dialog|panel|drawer|settings?|controls?|toolbar|menubar|dropdown|picker|options?|selector|upload|customiz|toggle|switch|tabs?|btn|button|tooltip|badge|header|footer|nav|sidebar|list|item|track-list)(?:$|[\s_-])/i;
      const explicitCaptionSel =
        '.ytp-caption-segment, .jw-text-track-cue, .jw-captions-text, .vjs-text-track-cue, .art-subtitle, .plyr__caption, .shaka-text-container span, .player-timedtext-text-container, .dss-subtitle-renderer-cue, .atvwebplayersdk-captions-text, [data-testid="caption_renderer"], [data-purpose="captions-cue-text"], .dplayer-subtitle, .vidy-cue, .vidy-captions, .vtt-cue';
      const hasUiChromeAncestor = (el) => {
        let cur = el;
        let depth = 0;
        while (cur && cur !== container && cur !== document.body && depth < 5) {
          const cls = typeof cur.className === 'string' ? cur.className : '';
          const id = typeof cur.id === 'string' ? cur.id : '';
          if (uiChromeClassRe.test(cls) || uiChromeClassRe.test(id)) return true;
          cur = cur.parentElement;
          depth++;
        }
        return false;
      };
      const vRect = activeVideo ? activeVideo.getBoundingClientRect() : null;
      const nodes = container.querySelectorAll(DOM_CAPTION_QUERY);
      const pieces = [];
      for (const node of nodes) {
        if (!node || node.id === HOST_ID) continue;
        if (node.closest && node.closest(`#${HOST_ID}`)) continue;
        if ((node.matches && node.matches(ignoreUiSel)) || (node.closest && node.closest(ignoreUiSel))) continue;
        if (node.querySelector && node.querySelector(interactiveChildSel)) continue;
        if (node.getAttribute && node.getAttribute('aria-hidden') === 'true') continue;

        // Skip hidden player menus/panels (still allow elements hidden by CueTap itself)
        const hiddenByUs = Boolean(node.hasAttribute && node.hasAttribute(NATIVE_CAPTION_ATTR));
        try {
          const cs = window.getComputedStyle(node);
          if (cs.display === 'none') continue;
          if (!hiddenByUs && (cs.visibility === 'hidden' || Number(cs.opacity) === 0)) continue;
        } catch {
          // Ignore
        }

        const isExplicit = Boolean(node.matches && node.matches(explicitCaptionSel));
        if (!isExplicit) {
          if (node.childElementCount > 4) continue;
          if (hasUiChromeAncestor(node)) continue;
          if (vRect && vRect.width > 0 && vRect.height > 0) {
            const nr = node.getBoundingClientRect();
            if (
              nr.width <= 0 ||
              nr.height <= 0 ||
              nr.bottom < vRect.top - 12 ||
              nr.top > vRect.bottom + 12 ||
              nr.right < vRect.left - 12 ||
              nr.left > vRect.right + 12
            ) {
              continue;
            }
          }
        }
        const txt = Parser.cleanCueText(node.textContent || '');
        if (!txt || txt.length > 280) continue;
        if (typeof Parser.isLikelyPlayerUiText === 'function' && Parser.isLikelyPlayerUiText(txt)) continue;
        markDetectedNativeCaptionNode(node);
        if (!pieces.includes(txt)) {
          pieces.push(txt);
        }
      }
      const combined = pieces.join(' ').trim();
      if (combined !== domFallbackText) {
        domFallbackText = combined;
        if (combined) {
          translateUrgentLine(combined);
        }
        syncNativeSubtitleVisibility();
        renderCurrentSubtitle(true);
      }
    };

    let domScanTimer = null;
    const scheduleDomScan = () => {
      const hasTimedCues = getActiveCues().length > 0;
      if (hasTimedCues && (!settings.enabled || !settings.hideNativeSubtitles)) return;
      if (domScanTimer) return;
      const delay = hasTimedCues ? 450 : 140;
      domScanTimer = setTimeout(() => {
        domScanTimer = null;
        if (container.isConnected) readDomCaptions();
      }, delay);
    };

    domSubtitleObserver = new MutationObserver((mutations) => {
      let relevant = false;
      for (const m of mutations) {
        const t = m.target;
        if (!t) continue;
        if (t.id === HOST_ID || (t.closest && t.closest(`#${HOST_ID}`))) continue;
        relevant = true;
        break;
      }
      if (relevant) scheduleDomScan();
    });
    domSubtitleObserver.observe(container, {
      childList: true,
      subtree: true,
      characterData: true
    });
    readDomCaptions();
  }

  // --- Video Discovery & Mounting ---

  function findBestVideo() {
    const videos = Array.from(document.querySelectorAll('video'));
    if (!videos.length) return null;

    let best = null;
    let bestScore = -1;
    for (const v of videos) {
      const rect = v.getBoundingClientRect();
      const area = rect.width * rect.height;
      if (rect.width < 180 || rect.height < 100) continue;
      let score = area;
      if (!v.paused) score += 1e7;
      if (v.readyState >= 1) score += 1e6;
      if (score > bestScore) {
        bestScore = score;
        best = v;
      }
    }
    return best;
  }

  function findPlayerContainer(video) {
    if (!video) return document.body;
    const startEl = video.parentElement;
    if (!startEl) return document.body;

    const vRect = video.getBoundingClientRect();
    const minW = Math.max(160, vRect.width * 0.85);
    const minH = Math.max(90, vRect.height * 0.85);
    const isValidContainerBox = (el) => {
      if (!el || el === video || el.tagName === 'VIDEO') return false;
      const r = el.getBoundingClientRect();
      return r.width >= minW && r.height >= minH;
    };

    // Prefer known player root containers (always starting from parent so <video> itself is never matched)
    const known = startEl.closest(
      '#movie_player, #shorts-player, .html5-video-player, #vidy-player-wrapper, .vidy-container, .vidy, .jwplayer, .video-js, .art-video-player, .plyr, .dplayer, .xgplayer, [id*="player" i], [class*="player" i]'
    );
    if (known && isValidContainerBox(known)) {
      return known;
    }

    // Climb to the HIGHEST same-size player ancestor so CueTap escapes inner z-index: 0 video-only layers
    let bestSameSize = null;
    let bestPositioned = null;
    let parent = startEl;
    while (parent && parent !== document.body && parent !== document.documentElement) {
      const rect = parent.getBoundingClientRect();
      const style = window.getComputedStyle(parent);
      const coversVideo = rect.width >= minW && rect.height >= minH;
      const matchesVideoBox =
        coversVideo &&
        rect.width <= Math.max(vRect.width * 1.18, vRect.width + 40) &&
        rect.height <= Math.max(vRect.height * 1.18, vRect.height + 40);

      if (matchesVideoBox) {
        bestSameSize = parent;
        if (style.position !== 'static') {
          bestPositioned = parent;
        }
      } else if (coversVideo && !bestPositioned && style.position !== 'static' && style.zIndex !== '0') {
        bestPositioned = parent;
      }
      parent = parent.parentElement;
    }

    if (bestPositioned) return bestPositioned;
    if (bestSameSize) return bestSameSize;
    return isValidContainerBox(startEl) ? startEl : document.body;
  }

  function ensureOverlayMounted(video) {
    if (!video) return;

    const fsEl = document.fullscreenElement || document.webkitFullscreenElement;
    const container =
      fsEl && fsEl.tagName !== 'VIDEO'
        ? fsEl
        : findPlayerContainer(video);

    if (!container || container.tagName === 'VIDEO') return;

    if (!shadowHost) {
      shadowHost = document.createElement('div');
      shadowHost.id = HOST_ID;
      shadowHost.style.cssText =
        'position:absolute;inset:0;pointer-events:none;z-index:2147483646;overflow:visible;';
      shadowRoot = shadowHost.attachShadow({ mode: 'open' });
      buildShadowUI(shadowRoot);
    }

    if (shadowHost.parentElement !== container) {
      const containerStyle = window.getComputedStyle(container);
      if (container !== document.body && containerStyle.position === 'static') {
        container.style.position = 'relative';
      }
      container.appendChild(shadowHost);
    }

    // If mounted on a zero-height body inside a full-bleed player iframe, use fixed positioning
    const cRect = container.getBoundingClientRect();
    const vRect = video.getBoundingClientRect();
    const needFixed = container === document.body && cRect.height < Math.max(90, vRect.height * 0.5);
    shadowHost.style.position = needFixed ? 'fixed' : 'absolute';

    startDomSubtitleObserver(container);
  }

  const boundVideos = new WeakSet();

  function registerVideoFrameWithBackend() {
    if (!activeVideo) return;
    sendRuntimeMessage({
      type: 'REGISTER_VIDEO_FRAME',
      hasVideo: true,
      paused: Boolean(activeVideo.paused),
      cueCount: getActiveCues().length
    });
  }

  function bindVideo(video) {
    if (!video || video === activeVideo) return;
    const prevVideo = activeVideo;
    const incomingSrcKey = normalizeVideoSrcKey(video.currentSrc || video.getAttribute('src') || '');
    if (
      !IS_YOUTUBE_PAGE &&
      prevVideo &&
      !prevVideo.isConnected &&
      tracksMap.size > 0 &&
      (!incomingSrcKey ||
        !activeVideoSrcKey ||
        isDifferentVideoSource(
          { srcKey: activeVideoSrcKey, duration: activeVideoDuration, lastTime: activeVideoLastTime },
          { srcKey: incomingSrcKey, duration: Number(video.duration) || 0, currentTime: Number(video.currentTime) || 0 }
        ))
    ) {
      resetTracksForNavigation();
      notifyBridgeClearCache();
      restoreSavedVideoSync('');
    }
    activeVideo = video;
    if (!IS_YOUTUBE_PAGE) {
      if (incomingSrcKey) activeVideoSrcKey = incomingSrcKey;
      if (Number.isFinite(video.duration) && video.duration > 0) activeVideoDuration = video.duration;
    }
    lastReportedVideoTime = -1;
    ensureOverlayMounted(video);
    scanVideoTracks(video);
    registerVideoFrameWithBackend();

    if (!boundVideos.has(video)) {
      boundVideos.add(video);
      video.addEventListener('timeupdate', () => {
        if (video !== activeVideo) return;
        if (!IS_YOUTUBE_PAGE && video.currentTime > 0) {
          activeVideoLastTime = video.currentTime;
        }
        onVideoTimeUpdate(false);
      });
      video.addEventListener('seeked', () => {
        if (video !== activeVideo) return;
        if (suppressNextSeekedReset) {
          suppressNextSeekedReset = false;
          clearTimeout(suppressSeekedTimer);
          lastReportedVideoTime = video.currentTime;
          renderCurrentSubtitle(false);
          return;
        }
        lastAutoPausedCueIdx = -1;
        autoPauseGuardUntil = 0;
        onVideoTimeUpdate(true);
      });
      video.addEventListener('pause', () => {
        if (video !== activeVideo) return;
        stopWatchModeLoop();
      });
      video.addEventListener('ended', () => {
        if (video !== activeVideo) return;
        stopWatchModeLoop();
      });
      video.addEventListener('emptied', () => {
        if (video !== activeVideo || IS_YOUTUBE_PAGE) return;
        if (activeVideoSrcKey) {
          clearVisibleSubtitleDisplay();
          pendingBlobSrcSwitch = {
            prevSrcKey: activeVideoSrcKey,
            prevDuration: activeVideoDuration,
            prevTime: activeVideoLastTime
          };
        }
      });
      video.addEventListener('loadstart', () => {
        if (video !== activeVideo || IS_YOUTUBE_PAGE) return;
        const nextSrcKey = normalizeVideoSrcKey(video.currentSrc || video.getAttribute('src') || '');
        if (!nextSrcKey) return;
        if (activeVideoSrcKey && nextSrcKey !== activeVideoSrcKey) {
          if (!nextSrcKey.startsWith('blob:') && !activeVideoSrcKey.startsWith('blob:')) {
            resetTracksForNavigation();
            notifyBridgeClearCache();
            activeVideoSrcKey = nextSrcKey;
            restoreSavedVideoSync('');
          } else {
            clearVisibleSubtitleDisplay();
            pendingBlobSrcSwitch = {
              prevSrcKey: activeVideoSrcKey,
              prevDuration: activeVideoDuration,
              prevTime: activeVideoLastTime
            };
          }
        } else if (!activeVideoSrcKey) {
          activeVideoSrcKey = nextSrcKey;
        }
      });
      video.addEventListener('loadedmetadata', () => {
        if (video !== activeVideo) return;
        if (!IS_YOUTUBE_PAGE) {
          const nextSrcKey = normalizeVideoSrcKey(video.currentSrc || video.getAttribute('src') || '');
          const newDur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 0;
          const prevInfo =
            pendingBlobSrcSwitch ||
            (activeVideoSrcKey
              ? { prevSrcKey: activeVideoSrcKey, prevDuration: activeVideoDuration, prevTime: activeVideoLastTime }
              : null);
          if (
            prevInfo &&
            nextSrcKey &&
            isDifferentVideoSource(
              { srcKey: prevInfo.prevSrcKey, duration: prevInfo.prevDuration, lastTime: prevInfo.prevTime },
              { srcKey: nextSrcKey, duration: newDur, currentTime: Number(video.currentTime) || 0 }
            )
          ) {
            resetTracksForNavigation();
            notifyBridgeClearCache();
            restoreSavedVideoSync('');
          }
          pendingBlobSrcSwitch = null;
          if (nextSrcKey) activeVideoSrcKey = nextSrcKey;
          if (newDur > 0) activeVideoDuration = newDur;
        }
        scanVideoTracks(video);
        ensureOverlayMounted(video);
        registerVideoFrameWithBackend();
      });
      video.addEventListener('play', () => {
        if (video !== activeVideo) return;
        registerVideoFrameWithBackend();
        if (Date.now() < popoverPauseGuardUntil || Date.now() < hoverPauseGuardUntil || Date.now() < autoPauseGuardUntil) {
          video.pause();
          return;
        }
        if (pausedByPopover) pausedByPopover = false;
        if (pausedByHover) {
          pausedByHover = false;
          if (isPointerOverSubBox) hoverUserUnpaused = true;
        }
        syncWatchModeLoop();
      });
    }

    if (
      video.textTracks &&
      typeof video.textTracks.addEventListener === 'function' &&
      !boundTrackListVideos.has(video)
    ) {
      boundTrackListVideos.add(video);
      video.textTracks.addEventListener('addtrack', () => {
        if (video !== activeVideo) return;
        scanVideoTracks(video);
        syncNativeSubtitleVisibility();
      });
      video.textTracks.addEventListener('change', () => {
        if (video !== activeVideo) return;
        scanVideoTracks(video);
        if (settings.enabled && settings.hideNativeSubtitles) {
          syncNativeSubtitleVisibility();
        }
      });
    }

    syncNativeSubtitleVisibility();
    applyOverlaySettings();
    renderCurrentSubtitle(true);
    syncWatchModeLoop();
  }

  let lastReportedVideoTime = -1;

  function stopWatchModeLoop() {
    if (watchModeRafId) {
      cancelAnimationFrame(watchModeRafId);
      watchModeRafId = 0;
    }
  }

  function needsPrecisionWatchLoop() {
    return Boolean(
      settings.enabled &&
        (settings.watchMode === 'auto-pause' || settings.watchMode === 'repeat') &&
        activeVideo &&
        activeVideo.isConnected &&
        !activeVideo.paused &&
        !activeVideo.ended
    );
  }

  function watchModeRafTick() {
    watchModeRafId = 0;
    if (!needsPrecisionWatchLoop()) return;
    onVideoTimeUpdate(false);
    if (needsPrecisionWatchLoop()) {
      watchModeRafId = requestAnimationFrame(watchModeRafTick);
    }
  }

  function syncWatchModeLoop() {
    if (needsPrecisionWatchLoop()) {
      if (!watchModeRafId) {
        watchModeRafId = requestAnimationFrame(watchModeRafTick);
      }
    } else {
      stopWatchModeLoop();
    }
  }

  function markInternalWatchSeek() {
    suppressNextSeekedReset = true;
    clearTimeout(suppressSeekedTimer);
    suppressSeekedTimer = setTimeout(() => {
      suppressNextSeekedReset = false;
    }, 450);
  }

  function getEffectiveCueEnd(cues, cueIndex) {
    const cue = cues[cueIndex];
    if (!cue) return 0;
    const nextCue = cues[cueIndex + 1];
    if (nextCue && nextCue.start > cue.start + 0.05 && nextCue.start < cue.end) {
      return nextCue.start;
    }
    return cue.end;
  }

  function onVideoTimeUpdate(fromSeek = false) {
    if (!activeVideo || !settings.enabled) return;

    // Restore normal playback speed after slow replay finishes or if user manually seeks away
    if (
      slowReplayTargetEnd != null &&
      (activeVideo.currentTime >= slowReplayTargetEnd ||
        (fromSeek && slowReplayTargetStart != null && activeVideo.currentTime < slowReplayTargetStart - 0.5))
    ) {
      activeVideo.playbackRate = normalPlaybackRateBeforeSlow || 1;
      slowReplayTargetStart = null;
      slowReplayTargetEnd = null;
    }
    if (lastShortcutJump && fromSeek && Math.abs(activeVideo.currentTime - lastShortcutJump.targetVideoTime) > 1.5) {
      lastShortcutJump = null;
    }

    const cues = getActiveCues();
    if (!cues.length) return;

    const currentTime = activeVideo.currentTime;
    const isBigJump = lastReportedVideoTime >= 0 && Math.abs(currentTime - lastReportedVideoTime) >= 4.0;
    const isSeek = Boolean(fromSeek) || isBigJump;
    lastReportedVideoTime = currentTime;

    const idx = Parser.findActiveCueIndex(cues, currentTime, offsetSec, syncRate);
    const cueTime = videoToCueTime(currentTime);
    const playbackRate = Math.max(0.25, Math.min(4, Number(activeVideo.playbackRate) || 1));
    const effectiveRate = playbackRate * (Number.isFinite(syncRate) && syncRate > 0 ? syncRate : 1);
    const boundaryLeadSec = Math.min(0.14, Math.max(0.045, 0.045 * effectiveRate));

    // Watch Mode: Repeat current cue with precision rAF boundary & internal seek guard
    if (!isSeek && settings.watchMode === 'repeat' && lastCueIndex >= 0 && cues[lastCueIndex]) {
      const prevCue = cues[lastCueIndex];
      const effectiveEnd = getEffectiveCueEnd(cues, lastCueIndex);
      if (cueTime >= effectiveEnd - boundaryLeadSec && !activeVideo.paused) {
        const restartVideoTime = Math.max(0, cueToVideoTime(prevCue.start) + 0.02);
        markInternalWatchSeek();
        activeVideo.currentTime = restartVideoTime;
        lastReportedVideoTime = restartVideoTime;
        return;
      }
    }

    // Watch Mode: Auto-pause strictly inside the finished cue (prevents 250ms timeupdate overshoot into blank/next cue)
    if (
      !isSeek &&
      settings.watchMode === 'auto-pause' &&
      lastCueIndex >= 0 &&
      lastCueIndex !== lastAutoPausedCueIdx &&
      cues[lastCueIndex]
    ) {
      const prevCue = cues[lastCueIndex];
      const effectiveEnd = getEffectiveCueEnd(cues, lastCueIndex);
      if (cueTime >= effectiveEnd - boundaryLeadSec && !activeVideo.paused) {
        lastAutoPausedCueIdx = lastCueIndex;
        autoPauseGuardUntil = Date.now() + 250;
        activeVideo.pause();
        stopWatchModeLoop();
        const cueSpan = Math.max(0, effectiveEnd - prevCue.start);
        const safeCueTime =
          cueSpan > 0.14 ? effectiveEnd - 0.05 : prevCue.start + cueSpan * 0.5;
        if (cueTime > effectiveEnd - 0.025 || idx !== lastCueIndex) {
          const safeVideoTime = Math.max(0, cueToVideoTime(safeCueTime));
          markInternalWatchSeek();
          activeVideo.currentTime = safeVideoTime;
          lastReportedVideoTime = safeVideoTime;
        }
        if (ui?.subBox?.classList.contains('empty') || ui?.origLine?.dataset.raw !== prevCue.text) {
          renderCurrentSubtitle(true);
        }
        return;
      }
    }

    if (idx !== lastCueIndex || isSeek) {
      lastCueIndex = idx;
      const displayIdx =
        idx >= 0 ? idx : Parser.findNearestCueIndex(cues, currentTime, offsetSec, syncRate);
      if (displayIdx >= 0) {
        pretranslateWindow(displayIdx, isSeek);
      }
      renderCurrentSubtitle(isSeek);
      sendRuntimeMessage({
        type: 'UPDATE_ACTIVE_CUE',
        activeIndex: idx,
        displayIndex: displayIdx,
        isSeek,
        currentTime
      });
    }
  }

  // --- Shadow DOM UI Construction (Safe DOM APIs only) ---

  function buildShadowUI(root) {
    const style = document.createElement('style');
    style.textContent = `
      :host {
        all: initial;
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", "PingFang TC", sans-serif;
      }
      * { box-sizing: border-box; }

      .lg-root {
        position: absolute;
        inset: 0;
        pointer-events: none;
        user-select: text;
        z-index: 10;
      }
      .lg-root.hidden { display: none; }

      /* Top-Center Floating Toolbar Dock (never obstructs bottom video progress bar) */
      .lg-top-dock {
        position: absolute;
        top: 12px;
        left: 50%;
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        pointer-events: none;
        z-index: 22;
      }

      /* Bottom-Center Subtitle Dock (guaranteed clearance above player scrubber) */
      .lg-sub-dock {
        position: absolute;
        left: 50%;
        bottom: max(78px, var(--lg-bottom, 11%));
        transform: translateX(-50%);
        display: flex;
        flex-direction: column;
        align-items: center;
        max-width: 88%;
        width: max-content;
        pointer-events: none;
        z-index: 18;
      }

      .lg-toolbar {
        pointer-events: none;
        display: flex;
        align-items: center;
        gap: 5px;
        padding: 5px 10px;
        border-radius: 999px;
        background: linear-gradient(155deg, rgba(24, 34, 58, 0.62) 0%, rgba(11, 16, 30, 0.54) 100%);
        border: 1px solid rgba(255, 255, 255, 0.17);
        backdrop-filter: blur(22px) saturate(165%);
        -webkit-backdrop-filter: blur(22px) saturate(165%);
        color: #f1f5f9;
        font-size: 12px;
        opacity: 0;
        transform: translateY(-6px);
        transition: opacity 0.18s ease, transform 0.18s ease;
        will-change: opacity, transform;
        box-shadow: 0 10px 28px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.16);
      }
      .lg-toolbar > * {
        pointer-events: none;
      }
      .lg-root.bar-visible .lg-toolbar,
      .lg-root.pinned-bar .lg-toolbar,
      .lg-toolbar:has(:focus-visible) {
        opacity: 1;
        transform: translateY(0);
        pointer-events: auto;
      }
      .lg-root.bar-visible .lg-toolbar > *,
      .lg-root.pinned-bar .lg-toolbar > *,
      .lg-toolbar:has(:focus-visible) > * {
        pointer-events: auto;
      }

      .lg-drag {
        position: absolute;
        left: 5px;
        top: 50%;
        transform: translateY(-50%);
        display: inline-flex;
        align-items: center;
        justify-content: center;
        width: 18px;
        height: 26px;
        border-radius: 6px;
        cursor: ns-resize;
        color: rgba(226, 232, 240, 0.72);
        opacity: 0;
        transition: opacity 0.16s ease, background 0.15s ease, color 0.15s ease;
        user-select: none;
      }
      .lg-sub-box:hover .lg-drag,
      .lg-sub-box.dragging .lg-drag {
        opacity: 0.78;
      }
      .lg-drag:hover,
      .lg-sub-box.dragging .lg-drag {
        opacity: 1;
        color: #ffffff;
        background: rgba(255, 255, 255, 0.14);
      }
      .lg-btn {
        appearance: none;
        border: 1px solid rgba(255, 255, 255, 0.12);
        background: rgba(255, 255, 255, 0.08);
        color: #f1f5f9;
        font-size: 11.5px;
        font-weight: 500;
        padding: 3px 9px;
        border-radius: 999px;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
        white-space: nowrap;
      }
      .lg-btn:hover {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.28);
        color: #fff;
      }
      .lg-btn.active {
        background: rgba(66, 133, 244, 0.34);
        border-color: rgba(138, 180, 248, 0.62);
        color: #e8f0fe;
        font-weight: 600;
      }
      .lg-btn.mode-blur {
        background: rgba(139, 92, 246, 0.28);
        border-color: rgba(196, 181, 253, 0.56);
        color: #ede9fe;
        font-weight: 600;
      }
      .lg-btn.mode-orig {
        background: rgba(148, 163, 184, 0.22);
        border-color: rgba(203, 213, 225, 0.44);
        color: #f8fafc;
        font-weight: 600;
      }
      .lg-btn.mode-trans {
        background: rgba(251, 188, 4, 0.2);
        border-color: rgba(251, 188, 4, 0.48);
        color: #fef08a;
        font-weight: 600;
      }
      .lg-btn.mode-hidden {
        opacity: 0.65;
        color: #94a3b8;
      }
      .lg-btn.icon-pill {
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 25px;
        padding: 0 9px;
      }
      .lg-btn.icon-only {
        width: 26px;
        height: 25px;
        padding: 0;
        display: inline-flex;
        align-items: center;
        justify-content: center;
      }
      .lg-btn.is-syncing {
        background: rgba(56, 189, 248, 0.28);
        border-color: rgba(125, 211, 252, 0.72);
        color: #e0f2fe;
        animation: lg-sync-pulse 1.25s ease-in-out infinite;
      }
      @keyframes lg-sync-pulse {
        0%, 100% {
          box-shadow: 0 0 0 0 rgba(56, 189, 248, 0.45);
          opacity: 1;
        }
        50% {
          box-shadow: 0 0 0 5px rgba(56, 189, 248, 0);
          opacity: 0.76;
        }
      }

      /* Micro HUD Feedback Toast (anchored cleanly below top dock) */
      .lg-hud {
        pointer-events: none;
        position: absolute;
        top: calc(100% + 8px);
        left: 50%;
        padding: 5px 12px;
        border-radius: 999px;
        background: linear-gradient(155deg, rgba(20, 28, 48, 0.76) 0%, rgba(10, 15, 28, 0.68) 100%);
        border: 1px solid rgba(138, 180, 248, 0.3);
        backdrop-filter: blur(18px) saturate(160%);
        -webkit-backdrop-filter: blur(18px) saturate(160%);
        color: #f8fafc;
        font-size: 12px;
        font-weight: 600;
        letter-spacing: 0.01em;
        white-space: nowrap;
        box-shadow: 0 8px 24px rgba(0, 0, 0, 0.4);
        opacity: 0;
        transform: translateX(-50%) translateY(-4px) scale(0.96);
        transition: opacity 0.18s ease, transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
        z-index: 21;
      }
      .lg-hud.show {
        opacity: 1;
        transform: translateX(-50%) translateY(0) scale(1);
      }

      @keyframes lgPopDown {
        from {
          opacity: 0;
          transform: translateX(-50%) translateY(-6px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateX(-50%) translateY(0) scale(1);
        }
      }

      /* Compact Frosted More Menu Drawer (opens downward from top dock) */
      .lg-more-menu {
        pointer-events: auto;
        position: absolute;
        top: calc(100% + 8px);
        left: 50%;
        transform: translateX(-50%);
        width: 288px;
        background: linear-gradient(155deg, rgba(22, 32, 54, 0.78) 0%, rgba(10, 15, 28, 0.7) 100%);
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 16px;
        padding: 12px 13px;
        color: #f1f5f9;
        box-shadow: 0 18px 42px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.18);
        backdrop-filter: blur(24px) saturate(170%);
        -webkit-backdrop-filter: blur(24px) saturate(170%);
        display: flex;
        flex-direction: column;
        gap: 10px;
        z-index: 25;
        animation: lgPopDown 0.18s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .lg-more-menu.hidden { display: none; }
      .lg-menu-row {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
      }
      .lg-menu-label {
        font-size: 11.5px;
        color: rgba(203, 213, 225, 0.82);
        font-weight: 600;
        white-space: nowrap;
      }
      .lg-menu-actions {
        display: flex;
        align-items: center;
        gap: 5px;
      }

      .lg-select {
        background: rgba(255, 255, 255, 0.08);
        color: #f1f5f9;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 999px;
        font-size: 11.5px;
        padding: 4px 10px;
        max-width: 190px;
        width: 100%;
        outline: none;
        cursor: pointer;
      }
      .lg-select:focus { border-color: rgba(138, 180, 248, 0.65); }
      .lg-select option { background: #0f172a; color: #f8fafc; }
      .lg-offset-badge {
        font-variant-numeric: tabular-nums;
        font-size: 11.5px;
        font-weight: 600;
        color: #e2e8f0;
        min-width: 40px;
        text-align: center;
      }

      .lg-sub-box {
        position: relative;
        pointer-events: auto;
        display: flex;
        flex-direction: column;
        align-items: center;
        gap: var(--lg-line-gap, 4px);
        min-width: min(148px, 60vw);
        padding: 10px 26px;
        border-radius: 16px;
        text-align: center;
        line-height: 1.42;
        contain: layout style;
        transition: filter 0.2s ease, opacity 0.2s ease;
      }
      .lg-sub-box.empty { display: none; }
      .lg-root.swap-order .lg-sub-box {
        flex-direction: column-reverse;
      }

      /* Themes */
      .lg-root[data-theme="classic"] .lg-sub-box {
        background: linear-gradient(155deg, rgba(22, 32, 54, 0.56) 0%, rgba(10, 15, 28, 0.48) 100%);
        backdrop-filter: blur(22px) saturate(165%);
        -webkit-backdrop-filter: blur(22px) saturate(165%);
        border: 1px solid rgba(255, 255, 255, 0.16);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.38), inset 0 1px 0 rgba(255, 255, 255, 0.15);
      }
      .lg-root[data-theme="classic"] .lg-orig { color: #ffffff; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }
      .lg-root[data-theme="classic"] .lg-trans { color: #bae6fd; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.45); }

      .lg-root[data-theme="cinema"] .lg-sub-box {
        background: transparent;
        text-shadow: 0 2px 6px rgba(0,0,0,0.95), 0 0 14px rgba(0,0,0,0.85);
      }
      .lg-root[data-theme="cinema"] .lg-orig { color: #ffffff; font-weight: 600; }
      .lg-root[data-theme="cinema"] .lg-trans { color: #fde68a; font-weight: 500; }

      /* 暖夜 (Warm Amber Frosted Glass — gentle on eyes for late-night viewing) */
      .lg-root[data-theme="amber"] .lg-sub-box {
        background: linear-gradient(155deg, rgba(34, 27, 22, 0.62) 0%, rgba(18, 14, 11, 0.54) 100%);
        backdrop-filter: blur(22px) saturate(145%);
        -webkit-backdrop-filter: blur(22px) saturate(145%);
        border: 1px solid rgba(251, 191, 36, 0.22);
        box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(254, 243, 199, 0.14);
      }
      .lg-root[data-theme="amber"] .lg-orig { color: #fef3c7; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); }
      .lg-root[data-theme="amber"] .lg-trans { color: #fdba74; text-shadow: 0 1px 4px rgba(0, 0, 0, 0.5); }

      /* 自訂 (User-customized frosted glass & colors) */
      .lg-root[data-theme="custom"] .lg-sub-box {
        background: var(--lg-custom-bg, rgba(15, 23, 42, 0.52));
        backdrop-filter: blur(var(--lg-custom-blur, 20px)) saturate(155%);
        -webkit-backdrop-filter: blur(var(--lg-custom-blur, 20px)) saturate(155%);
        border: 1px solid var(--lg-custom-border, rgba(255, 255, 255, 0.16));
        box-shadow: var(--lg-custom-shadow, 0 12px 32px rgba(0, 0, 0, 0.36));
      }
      .lg-root[data-theme="custom"] .lg-orig {
        color: var(--lg-custom-orig, #ffffff);
        text-shadow: 0 1px 5px rgba(0, 0, 0, 0.65);
      }
      .lg-root[data-theme="custom"] .lg-trans {
        color: var(--lg-custom-trans, #bae6fd);
        text-shadow: 0 1px 5px rgba(0, 0, 0, 0.65);
      }

      /* Frosted translation spoiler-mask mode (hover subtitle to reveal) */
      .lg-orig,
      .lg-trans {
        transition: filter 0.18s ease, opacity 0.18s ease;
      }
      .lg-root[data-display="blur-trans"] .lg-sub-box .lg-trans {
        filter: blur(8px);
        opacity: 0.26;
      }
      .lg-root[data-display="blur-trans"] .lg-sub-box:hover .lg-trans {
        filter: none;
        opacity: 1;
      }

      .lg-orig {
        width: 100%;
        text-align: center;
        font-size: var(--lg-font-size, 22px);
        letter-spacing: 0.01em;
        display: flex;
        flex-wrap: wrap;
        justify-content: center;
        align-items: baseline;
      }
      .lg-trans {
        width: 100%;
        text-align: center;
        font-size: calc(var(--lg-font-size, 22px) * var(--lg-trans-scale, 0.82));
        opacity: 0.96;
        font-feature-settings: normal;
      }
      .lg-orig.hidden,
      .lg-trans.hidden { display: none; }
      .lg-root[data-display="hidden"] .lg-sub-dock { display: none; }

      .lg-word {
        appearance: none;
        background: transparent;
        border: none;
        color: inherit;
        font: inherit;
        padding: 0 2px;
        margin: 0 -2px;
        border-radius: 5px;
        cursor: pointer;
        transition: background 0.12s ease, color 0.12s ease;
        line-height: inherit;
      }
      .lg-word:hover,
      .lg-word:focus-visible {
        background: rgba(66, 133, 244, 0.36);
        color: #ffffff;
        outline: none;
      }
      /* SRS Mastery Color Coding */
      .lg-word.saved {
        text-decoration: underline;
        text-decoration-color: #facc15;
        text-decoration-thickness: 2px;
        text-underline-offset: 4px;
      }
      .lg-word.saved-new {
        text-decoration: underline;
        text-decoration-color: #facc15;
        text-decoration-thickness: 2px;
        text-underline-offset: 4px;
      }
      .lg-word.saved-learning {
        text-decoration: underline;
        text-decoration-color: #60a5fa;
        text-decoration-thickness: 2px;
        text-underline-offset: 4px;
      }
      .lg-word.saved-mastered {
        text-decoration: underline;
        text-decoration-color: rgba(52, 211, 153, 0.52);
        text-decoration-thickness: 1.5px;
        text-underline-offset: 4px;
      }
      .lg-ruby {
        ruby-position: over;
        ruby-align: center;
      }
      .lg-rt {
        font-size: 0.45em;
        line-height: 1.05;
        font-weight: 500;
        opacity: 0.88;
        letter-spacing: 0.02em;
        user-select: none;
      }
      .lg-punct {
        white-space: pre-wrap;
      }

      /* Hover Quick-Gloss Floating Tooltip (zero AI cost) */
      .lg-gloss-tip {
        pointer-events: none;
        position: absolute;
        left: 50%;
        bottom: calc(100% + 10px);
        transform: translateX(-50%);
        max-width: min(320px, 82vw);
        padding: 5px 11px;
        border-radius: 999px;
        background: linear-gradient(155deg, rgba(20, 28, 48, 0.82) 0%, rgba(10, 15, 28, 0.74) 100%);
        border: 1px solid rgba(138, 180, 248, 0.34);
        backdrop-filter: blur(18px) saturate(165%);
        -webkit-backdrop-filter: blur(18px) saturate(165%);
        color: #f8fafc;
        font-size: 12.5px;
        font-weight: 500;
        line-height: 1.3;
        white-space: nowrap;
        overflow: hidden;
        text-overflow: ellipsis;
        box-shadow: 0 10px 26px rgba(0, 0, 0, 0.42), inset 0 1px 0 rgba(255, 255, 255, 0.16);
        z-index: 26;
      }
      .lg-gloss-tip.hidden { display: none; }
      .lg-gloss-word {
        font-weight: 700;
        color: #a8c7fa;
        margin-right: 6px;
      }

      @keyframes lgPopIn {
        from {
          opacity: 0;
          transform: translateX(-50%) translateY(8px) scale(0.97);
        }
        to {
          opacity: 1;
          transform: translateX(-50%) translateY(0) scale(1);
        }
      }

      @keyframes lgShimmer {
        0% { background-position: -220% 0; }
        100% { background-position: 220% 0; }
      }

      /* Floating Lookup & Grammar Popover — Unified Frosted Glass */
      .lg-popover {
        pointer-events: auto;
        position: absolute;
        bottom: calc(100% + 12px);
        left: 50%;
        transform: translateX(-50%);
        width: min(420px, 88vw);
        max-height: 56vh;
        overflow-y: auto;
        background: linear-gradient(155deg, rgba(22, 32, 54, 0.66) 0%, rgba(10, 15, 28, 0.58) 100%);
        border: 1px solid rgba(255, 255, 255, 0.18);
        border-radius: 18px;
        padding: 15px 17px;
        color: #f8fafc;
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.18);
        backdrop-filter: blur(24px) saturate(170%);
        -webkit-backdrop-filter: blur(24px) saturate(170%);
        text-align: left;
        z-index: 30;
        scrollbar-width: thin;
        scrollbar-color: rgba(255, 255, 255, 0.22) transparent;
        animation: lgPopIn 0.2s cubic-bezier(0.16, 1, 0.3, 1);
      }
      .lg-popover.hidden { display: none; }
      .lg-popover.is-grammar {
        width: min(520px, 92vw);
        max-height: 70vh;
        padding: 15px 18px 16px;
        background: rgba(13, 19, 34, 0.84);
        backdrop-filter: blur(26px) saturate(175%);
        -webkit-backdrop-filter: blur(26px) saturate(175%);
        border: 1px solid rgba(255, 255, 255, 0.13);
        box-shadow: 0 24px 60px rgba(0, 0, 0, 0.56), inset 0 1px 0 rgba(255, 255, 255, 0.09);
      }

      /* v1.8.0 Editorial Magazine + Interactive Underlines Grammar Card */
      .lg-gr-topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        padding-bottom: 10px;
        border-bottom: 1px solid rgba(255, 255, 255, 0.09);
      }
      .lg-gr-title-wrap {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 7px;
        min-width: 0;
      }
      .lg-gr-title {
        display: inline-flex;
        align-items: center;
        gap: 5px;
        font-size: 12.5px;
        font-weight: 700;
        color: rgba(255, 255, 255, 0.96);
        letter-spacing: 0.01em;
      }
      .lg-gr-tone {
        font-size: 11px;
        color: rgba(203, 213, 225, 0.84);
        white-space: nowrap;
      }
      .lg-gr-level {
        font-size: 10.5px;
        font-weight: 700;
        padding: 1px 6px;
        border-radius: 5px;
        background: rgba(255, 255, 255, 0.10);
        color: #bae6fd;
      }
      .lg-gr-top-actions {
        display: flex;
        align-items: center;
        gap: 6px;
        flex-shrink: 0;
      }
      .lg-gr-xray-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        padding: 4px 10px;
        border-radius: 999px;
        border: 1px solid rgba(255, 255, 255, 0.14);
        background: rgba(255, 255, 255, 0.06);
        color: rgba(226, 232, 240, 0.9);
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .lg-gr-xray-btn:hover {
        background: rgba(255, 255, 255, 0.13);
        color: #ffffff;
      }
      .lg-gr-xray-btn.active {
        background: rgba(56, 189, 248, 0.22);
        border-color: rgba(56, 189, 248, 0.56);
        color: #bae6fd;
      }
      .lg-gr-hero {
        padding: 13px 0 11px;
      }
      .lg-gr-sentence {
        font-size: 16px;
        line-height: 1.78;
        font-weight: 600;
        color: #ffffff;
        letter-spacing: -0.01em;
        word-break: break-word;
      }
      .lg-gr-span {
        cursor: pointer;
        padding-bottom: 2px;
        border-radius: 3px 3px 0 0;
        transition: background 0.15s ease, opacity 0.2s ease, color 0.2s ease;
      }
      .lg-gr-span.type-core { border-bottom: 2px solid rgba(96, 165, 250, 0.88); }
      .lg-gr-span.type-core:hover,
      .lg-gr-span.type-core.is-active { background: rgba(96, 165, 250, 0.22); }
      .lg-gr-span.type-expr { border-bottom: 2px solid rgba(251, 191, 36, 0.88); }
      .lg-gr-span.type-expr:hover,
      .lg-gr-span.type-expr.is-active { background: rgba(251, 191, 36, 0.22); }
      .lg-gr-span.type-mod { border-bottom: 1.5px dashed rgba(192, 132, 252, 0.85); }
      .lg-gr-span.type-mod:hover,
      .lg-gr-span.type-mod.is-active { background: rgba(192, 132, 252, 0.22); }
      .lg-gr-span.xray-dim {
        opacity: 0.25;
        font-weight: 400;
        border-bottom-color: transparent;
        background: transparent;
      }
      .lg-gr-span.xray-lit {
        color: #7dd3fc;
        border-bottom: 2px solid #38bdf8;
        background: rgba(56, 189, 248, 0.15);
      }
      .lg-gr-inline-speak {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        vertical-align: middle;
        margin-left: 7px;
        width: 24px;
        height: 24px;
        border-radius: 50%;
        border: none;
        background: rgba(255, 255, 255, 0.10);
        color: #bae6fd;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease, transform 0.12s ease;
      }
      .lg-gr-inline-speak:hover {
        background: rgba(56, 189, 248, 0.28);
        color: #ffffff;
        transform: scale(1.06);
      }
      .lg-gr-trans {
        margin-top: 6px;
        font-size: 13px;
        font-weight: 500;
        color: rgba(253, 230, 138, 0.88);
        line-height: 1.5;
      }
      .lg-gr-spotlight {
        padding: 10px 12px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.055);
        border: 1px solid rgba(255, 255, 255, 0.065);
        margin-bottom: 12px;
        min-height: 64px;
      }
      .lg-gr-spot-head {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 8px;
        margin-bottom: 5px;
      }
      .lg-gr-spot-left {
        display: flex;
        align-items: center;
        gap: 6px;
        min-width: 0;
        flex-wrap: wrap;
      }
      .lg-gr-dot {
        width: 6px;
        height: 6px;
        border-radius: 50%;
        flex-shrink: 0;
      }
      .lg-gr-dot.core { background: #38bdf8; }
      .lg-gr-dot.expr { background: #fbbf24; }
      .lg-gr-dot.mod { background: #c084fc; }
      .lg-gr-spot-role {
        font-size: 11px;
        font-weight: 700;
        flex-shrink: 0;
      }
      .lg-gr-spot-role.core { color: #7dd3fc; }
      .lg-gr-spot-role.expr { color: #fcd34d; }
      .lg-gr-spot-role.mod { color: #d8b4fe; }
      .lg-gr-spot-phrase {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 4px;
        background: transparent;
        border: none;
        padding: 0;
        color: #ffffff;
        font-size: 12.5px;
        font-weight: 700;
        cursor: pointer;
        text-align: left;
        max-width: 100%;
      }
      .lg-gr-spot-phrase:hover {
        color: #bae6fd;
        text-decoration: underline;
      }
      .lg-gr-mini-spk {
        display: inline-flex;
        align-items: center;
        opacity: 0.58;
        color: #bae6fd;
        flex-shrink: 0;
        transition: opacity 0.15s ease;
      }
      .lg-gr-spot-phrase:hover .lg-gr-mini-spk,
      .lg-gr-click-line:hover .lg-gr-mini-spk {
        opacity: 1;
      }
      .lg-gr-spot-right {
        display: flex;
        align-items: center;
        gap: 4px;
        flex-shrink: 0;
      }
      .lg-expr-save {
        appearance: none;
        display: inline-flex;
        align-items: center;
        gap: 3px;
        padding: 2px 9px;
        border-radius: 999px;
        border: 1px solid rgba(147, 197, 253, 0.25);
        background: rgba(255, 255, 255, 0.10);
        color: #bae6fd;
        font-size: 11px;
        font-weight: 600;
        cursor: pointer;
        white-space: nowrap;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .lg-expr-save:hover {
        background: rgba(255, 255, 255, 0.20);
        color: #ffffff;
      }
      .lg-expr-save.is-saved {
        background: rgba(16, 185, 129, 0.22);
        border-color: rgba(110, 231, 183, 0.42);
        color: #6ee7b7;
      }
      .lg-gr-step-btn {
        appearance: none;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        border: none;
        background: rgba(255, 255, 255, 0.08);
        color: rgba(203, 213, 225, 0.9);
        font-size: 12px;
        line-height: 1;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        cursor: pointer;
        transition: background 0.15s ease, color 0.15s ease;
      }
      .lg-gr-step-btn:hover {
        background: rgba(255, 255, 255, 0.18);
        color: #ffffff;
      }
      .lg-gr-step-count {
        font-size: 10.5px;
        color: rgba(148, 163, 184, 0.92);
        font-variant-numeric: tabular-nums;
        padding: 0 2px;
      }
      .lg-gr-spot-body {
        font-size: 12px;
        color: rgba(226, 232, 240, 0.92);
        line-height: 1.55;
      }
      .lg-gr-rows {
        display: flex;
        flex-direction: column;
      }
      .lg-gr-row {
        display: grid;
        grid-template-columns: 52px minmax(0, 1fr);
        gap: 10px;
        padding: 9px 0;
        border-top: 1px solid rgba(255, 255, 255, 0.08);
        align-items: baseline;
      }
      .lg-gr-row:first-child {
        border-top: 1px solid rgba(255, 255, 255, 0.08);
      }
      .lg-gr-row:last-child {
        padding-bottom: 2px;
      }
      .lg-gr-row.align-top {
        align-items: start;
      }
      @media (max-width: 440px) {
        .lg-gr-row {
          grid-template-columns: 1fr;
          gap: 4px;
        }
      }
      .lg-gr-row-label {
        font-size: 11.5px;
        font-weight: 700;
        letter-spacing: 0.02em;
        white-space: nowrap;
      }
      .lg-gr-row-label.sky { color: #7dd3fc; }
      .lg-gr-row-label.violet { color: #c4b5fd; }
      .lg-gr-row-label.amber { color: #fcd34d; }
      .lg-gr-row-label.emerald { color: #6ee7b7; padding-top: 3px; }
      .lg-gr-row-body {
        font-size: 12px;
        color: rgba(241, 245, 249, 0.92);
        line-height: 1.55;
        min-width: 0;
      }
      .lg-gr-list {
        display: flex;
        flex-direction: column;
        gap: 6px;
      }
      .lg-gr-para-item {
        display: flex;
        align-items: baseline;
        gap: 7px;
      }
      .lg-gr-para-tag {
        font-size: 10.5px;
        color: rgba(148, 163, 184, 0.92);
        flex-shrink: 0;
        white-space: nowrap;
      }
      .lg-gr-click-line {
        appearance: none;
        background: transparent;
        border: none;
        padding: 0;
        color: rgba(241, 245, 249, 0.94);
        font-size: 12px;
        line-height: 1.48;
        text-align: left;
        cursor: pointer;
        display: inline-flex;
        align-items: baseline;
        gap: 5px;
        transition: color 0.15s ease;
      }
      .lg-gr-click-line:hover {
        color: #7dd3fc;
      }
      .lg-gr-speak-item {
        appearance: none;
        background: transparent;
        border: none;
        padding: 0;
        width: 100%;
        text-align: left;
        cursor: pointer;
        display: flex;
        flex-direction: column;
        gap: 1px;
      }
      .lg-gr-speak-orig {
        font-size: 12px;
        font-weight: 500;
        color: #ffffff;
        line-height: 1.45;
        display: inline-flex;
        align-items: center;
        gap: 5px;
        transition: color 0.15s ease;
      }
      .lg-gr-speak-item:hover .lg-gr-speak-orig {
        color: #fde68a;
      }
      .lg-gr-speak-item:hover .lg-gr-mini-spk {
        opacity: 1;
      }
      .lg-gr-speak-trans {
        font-size: 11px;
        color: rgba(148, 163, 184, 0.9);
        line-height: 1.4;
      }
      .lg-jp-inline-flow {
        display: flex;
        flex-wrap: wrap;
        align-items: flex-end;
        gap: 8px 12px;
      }
      .lg-jp-token {
        appearance: none;
        background: transparent;
        border: none;
        padding: 0;
        display: inline-flex;
        flex-direction: column;
        align-items: flex-start;
        text-align: left;
        cursor: pointer;
        transition: transform 0.12s ease;
      }
      .lg-jp-token:hover {
        transform: translateY(-1px);
      }
      .lg-jp-token-reading {
        font-size: 9.5px;
        line-height: 1.1;
        min-height: 11px;
        color: rgba(125, 211, 252, 0.88);
        font-weight: 500;
      }
      .lg-jp-token-word {
        font-size: 12.5px;
        font-weight: 700;
        line-height: 1.3;
        color: #ffffff;
        transition: color 0.15s ease;
      }
      .lg-jp-token.is-particle .lg-jp-token-word {
        color: #ddd6fe;
      }
      .lg-jp-token:hover .lg-jp-token-word {
        color: #6ee7b7;
      }
      .lg-jp-token-meta {
        font-size: 10px;
        line-height: 1.25;
        color: rgba(148, 163, 184, 0.92);
        display: inline-flex;
        align-items: baseline;
        gap: 3px;
      }
      .lg-jp-token-pos {
        font-weight: 700;
        color: rgba(110, 231, 183, 0.9);
      }
      .lg-jp-token.is-particle .lg-jp-token-pos {
        color: rgba(196, 181, 253, 0.92);
      }
      .lg-gr-free-card {
        margin-top: 8px;
        padding: 9px 12px;
        border-radius: 11px;
        background: rgba(66, 133, 244, 0.14);
        border: 1px solid rgba(138, 180, 248, 0.28);
        font-size: 12px;
        color: #d2e3fc;
        line-height: 1.5;
      }

      .lg-pop-header {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 10px;
        margin-bottom: 9px;
      }
      .lg-pop-word-wrap {
        display: flex;
        align-items: center;
        flex-wrap: wrap;
        gap: 6px;
        min-width: 0;
        flex: 1;
      }
      .lg-pop-word {
        font-size: 19px;
        font-weight: 700;
        color: #ffffff;
        letter-spacing: 0.01em;
        text-shadow: 0 1px 4px rgba(0, 0, 0, 0.35);
      }
      .lg-pop-phonetic {
        font-size: 12.5px;
        color: rgba(226, 232, 240, 0.72);
      }
      .lg-badge {
        font-size: 10.5px;
        font-weight: 600;
        padding: 2px 7px;
        border-radius: 999px;
        background: rgba(66, 133, 244, 0.22);
        border: 1px solid rgba(138, 180, 248, 0.34);
        color: #d2e3fc;
        white-space: nowrap;
      }
      .lg-badge-ai {
        background: rgba(52, 168, 83, 0.2);
        border: 1px solid rgba(129, 201, 149, 0.34);
        color: #ceead6;
      }
      .lg-pop-actions {
        display: flex;
        align-items: center;
        gap: 5px;
        flex-shrink: 0;
      }
      .lg-icon-btn {
        appearance: none;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        gap: 4px;
        height: 27px;
        padding: 0 9px;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.08);
        color: #f1f5f9;
        border-radius: 999px;
        font-size: 11.5px;
        font-weight: 500;
        line-height: 1;
        white-space: nowrap;
        flex-shrink: 0;
        cursor: pointer;
        transition: background 0.15s ease, border-color 0.15s ease, color 0.15s ease;
      }
      .lg-icon-btn:hover {
        background: rgba(255, 255, 255, 0.18);
        border-color: rgba(255, 255, 255, 0.3);
        color: #ffffff;
      }
      .lg-icon-btn.icon-only {
        width: 27px;
        padding: 0;
      }
      .lg-icon-btn.save-btn {
        background: rgba(66, 133, 244, 0.24);
        border-color: rgba(138, 180, 248, 0.42);
        color: #e8f0fe;
        font-weight: 600;
      }
      .lg-icon-btn.save-btn:hover {
        background: rgba(66, 133, 244, 0.36);
        border-color: rgba(138, 180, 248, 0.62);
      }
      .lg-icon-btn.save-btn.is-saved {
        background: rgba(52, 168, 83, 0.22);
        border-color: rgba(129, 201, 149, 0.45);
        color: #ceead6;
      }
      .lg-icon-btn.save-btn.is-saved:hover {
        background: rgba(52, 168, 83, 0.32);
      }

      .lg-pop-meaning {
        font-size: 15.5px;
        font-weight: 600;
        color: #a8c7fa;
        margin-bottom: 6px;
        line-height: 1.45;
        text-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
      }
      .lg-pop-note {
        font-size: 12.5px;
        color: rgba(241, 245, 249, 0.86);
        margin-bottom: 9px;
        line-height: 1.52;
      }
      .lg-grammar-sentence-row {
        display: flex;
        align-items: flex-start;
        justify-content: space-between;
        gap: 8px;
        padding: 8px 10px;
        margin-bottom: 10px;
        border-radius: 12px;
        background: rgba(255, 255, 255, 0.06);
        border: 1px solid rgba(255, 255, 255, 0.11);
      }
      .lg-grammar-sentence-text {
        flex: 1;
        font-size: 13.5px;
        color: #f8fafc;
        line-height: 1.5;
        word-break: break-word;
      }
      .lg-grammar-sentence-row .lg-icon-btn {
        flex-shrink: 0;
      }
      .lg-pop-section-title {
        font-size: 11px;
        font-weight: 700;
        text-transform: uppercase;
        letter-spacing: 0.05em;
        color: rgba(203, 213, 225, 0.72);
        margin: 10px 0 6px;
      }
      .lg-dict-list {
        display: flex;
        flex-direction: column;
        gap: 5px;
        margin: 0;
        padding: 0;
        list-style: none;
      }
      .lg-dict-item {
        font-size: 12.5px;
        color: rgba(248, 250, 252, 0.92);
        line-height: 1.48;
      }
      .lg-pos-tag {
        display: inline-block;
        font-size: 11px;
        color: #fbbc04;
        margin-right: 6px;
        font-weight: 600;
      }
      .lg-grammar-block {
        background: rgba(255, 255, 255, 0.07);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 12px;
        padding: 9px 11px;
        margin-bottom: 7px;
      }
      .lg-grammar-head {
        display: flex;
        align-items: center;
        gap: 6px;
        margin-bottom: 4px;
        font-weight: 700;
        font-size: 13px;
        color: #fff;
      }
      .lg-word-chips {
        display: flex;
        flex-wrap: wrap;
        gap: 6px;
        margin-bottom: 8px;
      }
      .lg-chip {
        background: rgba(255, 255, 255, 0.09);
        border: 1px solid rgba(255, 255, 255, 0.12);
        border-radius: 999px;
        padding: 3px 9px;
        font-size: 12px;
        color: #f1f5f9;
      }
      .lg-chip-sub {
        color: rgba(203, 213, 225, 0.78);
        font-size: 11px;
        margin-left: 4px;
      }
      /* Frosted Shimmer Skeleton Loader */
      .lg-skeleton-wrap {
        display: flex;
        flex-direction: column;
        gap: 8px;
        padding: 6px 0 4px;
      }
      .lg-skel {
        height: 12px;
        border-radius: 999px;
        background: linear-gradient(90deg, rgba(255, 255, 255, 0.07) 25%, rgba(255, 255, 255, 0.2) 50%, rgba(255, 255, 255, 0.07) 75%);
        background-size: 220% 100%;
        animation: lgShimmer 1.3s ease-in-out infinite;
      }
      .lg-skel.lg { height: 16px; width: 68%; }
      .lg-skel.md { width: 92%; }
      .lg-skel.sm { width: 54%; }
      .lg-hidden-input { display: none; }
    `;
    root.appendChild(style);

    const container = createEl('div', 'lg-root');
    container.dataset.theme = settings.theme;
    container.dataset.mode = settings.watchMode;

    // Top-center floating toolbar dock (isolated from bottom progress bar)
    const topDock = createEl('div', 'lg-top-dock');
    // Bottom-center subtitle dock (with guaranteed clearance above progress bar)
    const subDock = createEl('div', 'lg-sub-dock');

    // Micro HUD feedback pill (anchored below top toolbar)
    const hudPill = createEl('div', 'lg-hud');

    // Hover Quick-Gloss tooltip (zero AI quota, anchored to subtitle dock)
    const glossTip = createEl('div', 'lg-gloss-tip hidden');
    subDock.appendChild(glossTip);

    // Popover (anchored above subtitle box)
    const popover = createEl('div', 'lg-popover hidden');
    subDock.appendChild(popover);

    // Frosted "More" settings drawer (holds track selector, import, timing offset, export)
    const moreMenu = createEl('div', 'lg-more-menu hidden');

    const trackRow = createEl('div', 'lg-menu-row');
    trackRow.appendChild(createEl('span', 'lg-menu-label', '字幕軌'));
    const trackSelect = createEl('select', 'lg-select');
    trackSelect.title = '切換偵測到的字幕軌';
    trackSelect.addEventListener('change', () => {
      if (trackSelect.value && tracksMap.has(trackSelect.value)) {
        activeTrackId = trackSelect.value;
        lastCueIndex = -1;
        domFallbackText = '';
        pretranslateWindow(0);
        renderCurrentSubtitle(true);
        scheduleTranscriptSync();
        showHudToast(`已切換：${getActiveTrack()?.displayLabel || '字幕軌'}`);
      }
    });
    trackRow.appendChild(trackSelect);

    const offsetRow = createEl('div', 'lg-menu-row');
    offsetRow.appendChild(createEl('span', 'lg-menu-label', '時間軸同步'));
    const offsetControls = createEl('div', 'lg-menu-actions');

    const offsetMinus = createEl('button', 'lg-btn', '-0.5s');
    offsetMinus.type = 'button';
    offsetMinus.title = '字幕提早 0.5 秒';
    offsetMinus.addEventListener('click', () => adjustOffset(-0.5));

    const offsetBadge = createEl('span', 'lg-offset-badge', '0.0s');
    offsetBadge.title = '點擊重設時間軸與漂移校正';
    offsetBadge.style.cursor = 'pointer';
    offsetBadge.addEventListener('click', () => {
      resetSyncState();
      showHudToast('時間軸已重設 0.0s');
    });

    const offsetPlus = createEl('button', 'lg-btn', '+0.5s');
    offsetPlus.type = 'button';
    offsetPlus.title = '字幕延後 0.5 秒';
    offsetPlus.addEventListener('click', () => adjustOffset(0.5));

    offsetControls.append(offsetMinus, offsetBadge, offsetPlus);
    offsetRow.appendChild(offsetControls);

    const fileRow = createEl('div', 'lg-menu-row');
    fileRow.appendChild(createEl('span', 'lg-menu-label', '字幕檔案'));
    const fileActions = createEl('div', 'lg-menu-actions');

    const uploadInput = createEl('input', 'lg-hidden-input');
    uploadInput.type = 'file';
    uploadInput.accept = '.vtt,.srt,.ass,.ssa,.txt';
    uploadInput.addEventListener('change', async () => {
      const file = uploadInput.files?.[0];
      uploadInput.value = '';
      if (!file) return;
      if (file.size > 5 * 1024 * 1024) {
        showHudToast('字幕檔過大（上限 5 MB），請確認是否選錯檔案');
        return;
      }
      const text = await file.text();
      const cues = Parser.parseSubtitles(text, file.name);
      if (cues.length) {
        registerTrack({
          id: 'upload',
          label: file.name.slice(0, 20),
          source: 'upload',
          cues
        });
        showHudToast(`已匯入 ${cues.length} 句字幕`);
      } else {
        showHudToast('未能解析字幕內容，請確認為有效 SRT / VTT / ASS 檔');
      }
    });

    const uploadBtn = createEl('button', 'lg-btn icon-pill');
    uploadBtn.type = 'button';
    uploadBtn.title = '手動載入本機 .srt / .vtt 字幕檔';
    uploadBtn.append(createSvgIcon('upload', 12), document.createTextNode('匯入'));
    uploadBtn.addEventListener('click', () => uploadInput.click());

    const exportSrtBtn = createEl('button', 'lg-btn icon-pill');
    exportSrtBtn.type = 'button';
    exportSrtBtn.title = '下載雙語字幕 (.srt)';
    exportSrtBtn.append(createSvgIcon('download', 12), document.createTextNode('SRT'));
    exportSrtBtn.addEventListener('click', () => {
      downloadBilingualSubtitle('srt');
      showHudToast('已下載雙語 SRT');
    });

    const exportVttBtn = createEl('button', 'lg-btn', 'VTT');
    exportVttBtn.type = 'button';
    exportVttBtn.title = '下載雙語字幕 (.vtt)';
    exportVttBtn.addEventListener('click', () => {
      downloadBilingualSubtitle('vtt');
      showHudToast('已下載雙語 VTT');
    });

    fileActions.append(uploadBtn, uploadInput, exportSrtBtn, exportVttBtn);
    fileRow.appendChild(fileActions);

    moreMenu.append(trackRow, offsetRow, fileRow);

    // Sleek compact 6-control hover toolbar (3 learning pills + 3 utility icons)
    const toolbar = createEl('div', 'lg-toolbar');

    const dragHandle = createEl('span', 'lg-drag');
    dragHandle.title = '上下拖曳字幕位置（按兩下重設）';
    dragHandle.appendChild(createSvgIcon('grip', 13));

    const modeBtn = createEl('button', 'lg-btn icon-pill', '一般');
    modeBtn.type = 'button';
    modeBtn.title = '切換播放節奏：一般 / 每句暫停 / 單句循環';
    modeBtn.addEventListener('click', () => {
      const order = ['normal', 'auto-pause', 'repeat'];
      const labels = {
        normal: '一般播放',
        'auto-pause': '每句自動暫停（跟讀模式）',
        repeat: '單句循環模式'
      };
      const curIdx = order.indexOf(settings.watchMode);
      const next = order[(curIdx >= 0 ? curIdx + 1 : 1) % order.length];
      settings.watchMode = next;
      sendRuntimeMessage({ type: 'UPDATE_SETTINGS', payload: { watchMode: next } });
      applyOverlaySettings();
      showHudToast(labels[next]);
    });

    const grammarBtn = createEl('button', 'lg-btn icon-pill');
    grammarBtn.type = 'button';
    grammarBtn.title = '暫停影片並解析目前台詞文法（再點一次關閉並繼續播放）';
    grammarBtn.append(createSvgIcon('sparkles', 12), document.createTextNode('文法'));
    grammarBtn.addEventListener('pointerdown', () => {
      const isGrammarOpen =
        !popover.classList.contains('hidden') && popover.classList.contains('is-grammar');
      if (!isGrammarOpen && getCurrentOriginalText()) {
        pauseVideoForPopover({ force: true });
      }
    });
    grammarBtn.addEventListener('click', () => {
      moreMenu.classList.add('hidden');
      moreBtn.classList.remove('active');
      if (!popover.classList.contains('hidden') && popover.classList.contains('is-grammar')) {
        closePopover();
        return;
      }
      const text = getCurrentOriginalText();
      if (text) {
        openGrammarPopover(text);
      } else {
        container.classList.remove('pinned-bar');
        showHudToast('目前沒有可解析的台詞');
      }
    });

    const transToggleBtn = createEl('button', 'lg-btn icon-pill active', '雙');
    transToggleBtn.type = 'button';
    transToggleBtn.title = '循環切換字幕顯示：雙語 → 遮譯文（懸停偷看）→ 僅原文 → 僅譯文 → 隱藏字幕 (快捷鍵 E)';
    transToggleBtn.addEventListener('click', () => {
      cycleSubtitleDisplayMode();
    });

    const webFsBtn = createEl('button', 'lg-btn icon-only');
    webFsBtn.type = 'button';
    webFsBtn.title = '放大至全視窗（非全螢幕，按 Esc 縮回）';
    webFsBtn.setAttribute('aria-label', '放大至全視窗');
    webFsBtn.appendChild(createSvgIcon('expand', 13));
    webFsBtn.addEventListener('click', () => {
      toggleWebFullscreen();
    });

    const autoSyncBtn = createEl('button', 'lg-btn icon-only');
    autoSyncBtn.type = 'button';
    autoSyncBtn.title = '自動對軸：聽取影片聲音 12 秒並自動對齊字幕時間軸';
    autoSyncBtn.setAttribute('aria-label', '自動對軸');
    autoSyncBtn.appendChild(createSvgIcon('waveform', 13));
    autoSyncBtn.addEventListener('click', () => {
      moreMenu.classList.add('hidden');
      moreBtn.classList.remove('active');
      triggerAutoSyncFromOverlay();
    });

    const moreBtn = createEl('button', 'lg-btn icon-only');
    moreBtn.type = 'button';
    moreBtn.title = '字幕軌、時間軸與匯入匯出';
    moreBtn.setAttribute('aria-label', '更多字幕工具');
    moreBtn.appendChild(createSvgIcon('settings', 13));
    moreBtn.addEventListener('click', () => {
      const opening = moreMenu.classList.contains('hidden');
      if (opening && !popover.classList.contains('hidden')) {
        closePopover();
      }
      moreMenu.classList.toggle('hidden', !opening);
      moreBtn.classList.toggle('active', opening);
      container.classList.toggle('pinned-bar', opening);
      if (!opening) scheduleToolbarHide(1200);
    });

    toolbar.append(modeBtn, grammarBtn, transToggleBtn, webFsBtn, autoSyncBtn, moreBtn);
    topDock.append(toolbar, moreMenu, hudPill);

    // Subtitle box (drag handle sits unobtrusively inside left padding on hover)
    const subBox = createEl('div', 'lg-sub-box empty');
    const origLine = createEl('div', 'lg-orig');
    const transLine = createEl('div', 'lg-trans');
    subBox.append(dragHandle, origLine, transLine);
    subDock.appendChild(subBox);

    container.append(topDock, subDock);

    // Smart auto-hide controller (replaces sticky CSS :hover & :focus-within)
    let dragging = false;
    let toolbarIdleTimer = null;
    let toolbarLeaveTimer = null;

    function isToolbarLockedOpen() {
      return (
        !moreMenu.classList.contains('hidden') ||
        !popover.classList.contains('hidden')
      );
    }

    function hideToolbarNow() {
      clearTimeout(toolbarIdleTimer);
      clearTimeout(toolbarLeaveTimer);
      if (isToolbarLockedOpen()) return;
      container.classList.remove('bar-visible');
    }

    function scheduleToolbarHide(delayMs = 2200) {
      clearTimeout(toolbarIdleTimer);
      if (isToolbarLockedOpen()) return;
      toolbarIdleTimer = setTimeout(() => {
        if (!isToolbarLockedOpen()) {
          container.classList.remove('bar-visible');
        }
      }, delayMs);
    }

    function revealToolbar(idleDelayMs = 2200) {
      clearTimeout(toolbarLeaveTimer);
      container.classList.add('bar-visible');
      scheduleToolbarHide(idleDelayMs);
    }

    function isPointInElRect(x, y, el, pad = 4) {
      if (!el || !el.isConnected) return false;
      const r = el.getBoundingClientRect();
      if (!r.width || !r.height) return false;
      return x >= r.left - pad && x <= r.right + pad && y >= r.top - pad && y <= r.bottom + pad;
    }

    function isPointInSubBox(x, y) {
      if (!subBox || subBox.classList.contains('empty')) return false;
      return isPointInElRect(x, y, subBox, 4);
    }

    function pauseVideoForHover() {
      if (!settings.enabled || !settings.autoPauseOnSubtitleHover || hoverUserUnpaused || dragging) return;
      if (subBox.classList.contains('empty')) return;
      clearTimeout(hoverResumeTimer);
      if (!activeVideo || !activeVideo.isConnected) {
        activeVideo = findBestVideo();
      }
      const videos = Array.from(document.querySelectorAll('video'));
      if (activeVideo && !videos.includes(activeVideo)) {
        videos.unshift(activeVideo);
      }
      let didPause = false;
      for (const v of videos) {
        if (v && !v.paused) {
          v.pause();
          didPause = true;
          activeVideo = v;
        }
      }
      if (didPause) {
        pausedByHover = true;
        hoverPauseGuardUntil = Date.now() + 350;
      }
    }

    function resumeVideoFromHoverNow() {
      clearTimeout(hoverResumeTimer);
      hoverPauseGuardUntil = 0;
      if (!pausedByHover || isToolbarLockedOpen()) return;
      pausedByHover = false;
      if (activeVideo && activeVideo.paused) {
        activeVideo.play().catch(() => {});
      }
    }

    function scheduleHoverResume(delayMs = 220) {
      clearTimeout(hoverResumeTimer);
      if (!pausedByHover || isToolbarLockedOpen()) return;
      hoverResumeTimer = setTimeout(() => {
        if (pausedByHover && !isPointerOverSubBox && !isToolbarLockedOpen()) {
          pausedByHover = false;
          hoverPauseGuardUntil = 0;
          if (activeVideo && activeVideo.paused) {
            activeVideo.play().catch(() => {});
          }
        }
      }, delayMs);
    }

    function checkHoverPauseAfterRender() {
      if (!settings.enabled || !settings.autoPauseOnSubtitleHover || hoverUserUnpaused || dragging) return;
      if (subBox.classList.contains('empty')) return;
      // Catch Chromium missed pointerenter when subBox transitions display:none -> display:flex under a recently active cursor
      if (Date.now() - lastPointerMoveAt <= 1500 && isPointInSubBox(lastPointerX, lastPointerY)) {
        isPointerOverSubBox = true;
        pauseVideoForHover();
      }
    }

    function onSurfaceLeave() {
      clearTimeout(toolbarLeaveTimer);
      if (isToolbarLockedOpen()) return;
      toolbarLeaveTimer = setTimeout(() => {
        if (!isToolbarLockedOpen()) {
          container.classList.remove('bar-visible');
        }
      }, 220);
      scheduleHoverResume(220);
    }

    let lastPointerRevealAt = 0;
    const onSurfacePointerMove = (e) => {
      const now = Date.now();
      if (e.currentTarget === subBox && !subBox.classList.contains('empty')) {
        isPointerOverSubBox = true;
        clearTimeout(hoverResumeTimer);
        if (!pausedByHover && !hoverUserUnpaused && activeVideo && !activeVideo.paused) {
          pauseVideoForHover();
        }
      }
      if (container.classList.contains('bar-visible') && now - lastPointerRevealAt < 150) {
        return;
      }
      lastPointerRevealAt = now;
      revealToolbar(2200);
    };

    for (const surface of [subBox, toolbar, moreMenu, popover]) {
      surface.addEventListener('pointerenter', () => {
        clearTimeout(hoverResumeTimer);
        lastPointerRevealAt = Date.now();
        revealToolbar(2200);
        if (surface === subBox) {
          isPointerOverSubBox = true;
          pauseVideoForHover();
        }
      });
      surface.addEventListener('pointermove', onSurfacePointerMove, { passive: true });
      surface.addEventListener('pointerleave', () => {
        if (surface === subBox) {
          isPointerOverSubBox = false;
          hoverUserUnpaused = false;
        }
        onSurfaceLeave();
      });
    }
    subBox.addEventListener('pointerover', () => {
      if (subBox.classList.contains('empty')) return;
      isPointerOverSubBox = true;
      clearTimeout(hoverResumeTimer);
      if (!pausedByHover && !hoverUserUnpaused && activeVideo && !activeVideo.paused) {
        pauseVideoForHover();
      }
    });

    // Capture-phase top-edge hover reveal, bottom scrubber hide & bounding-rect subtitle hover fallback
    // (defeats player transparent click/control overlays on sites like WMOVIES/VidSrc that swallow subBox pointerenter)
    let lastEdgeScanAt = 0;
    let lastSubHitTestAt = 0;
    document.addEventListener(
      'pointermove',
      (e) => {
        if (!settings.enabled || !shadowHost || !activeVideo || dragging) return;
        const now = Date.now();
        lastPointerX = e.clientX;
        lastPointerY = e.clientY;
        lastPointerMoveAt = now;

        if (settings.autoPauseOnSubtitleHover && now - lastSubHitTestAt >= 55) {
          lastSubHitTestAt = now;
          const insideSub = isPointInSubBox(e.clientX, e.clientY);
          if (insideSub) {
            isPointerOverSubBox = true;
            clearTimeout(hoverResumeTimer);
            if (!pausedByHover && !hoverUserUnpaused && !activeVideo.paused) {
              pauseVideoForHover();
            }
          } else if (isPointerOverSubBox) {
            const onOtherUi =
              isPointInElRect(e.clientX, e.clientY, toolbar, 4) ||
              (!moreMenu.classList.contains('hidden') && isPointInElRect(e.clientX, e.clientY, moreMenu, 4)) ||
              (!popover.classList.contains('hidden') && isPointInElRect(e.clientX, e.clientY, popover, 4));
            isPointerOverSubBox = false;
            hoverUserUnpaused = false;
            if (!onOtherUi) {
              scheduleHoverResume(220);
            }
          }
        }

        if (now - lastEdgeScanAt < 110) return;
        lastEdgeScanAt = now;
        const rect = shadowHost.getBoundingClientRect();
        if (!rect.width || !rect.height) return;
        if (e.clientX < rect.left || e.clientX > rect.right || e.clientY < rect.top || e.clientY > rect.bottom) {
          return;
        }
        const relY = e.clientY - rect.top;
        if (relY <= 88) {
          revealToolbar(2200);
        } else if (rect.bottom - e.clientY <= 76 && !isToolbarLockedOpen()) {
          hideToolbarNow();
        }
      },
      { capture: true, passive: true }
    );

    // Hover Quick-Gloss controller (360ms delay, cached, zero AI quota)
    let glossTimer = null;
    let glossHoveredBtn = null;
    let glossReqSeq = 0;

    function hideGlossTip() {
      clearTimeout(glossTimer);
      glossTimer = null;
      glossHoveredBtn = null;
      glossReqSeq += 1;
      glossTip.classList.add('hidden');
    }

    function positionGlossTip(anchorEl) {
      if (!anchorEl || !anchorEl.isConnected) return;
      const dockRect = subDock.getBoundingClientRect();
      const btnRect = anchorEl.getBoundingClientRect();
      if (!dockRect.width || !btnRect.width) return;
      const centerX = btnRect.left - dockRect.left + btnRect.width / 2;
      const clampedX = Math.max(60, Math.min(dockRect.width - 60, centerX));
      const bottomOffset = Math.max(10, dockRect.bottom - btnRect.top + 8);
      glossTip.style.left = `${Math.round(clampedX)}px`;
      glossTip.style.bottom = `${Math.round(bottomOffset)}px`;
    }

    function renderGlossTip(word, meaning, anchorEl) {
      if (!meaning || !popover.classList.contains('hidden')) return;
      clearEl(glossTip);
      glossTip.append(
        createEl('span', 'lg-gloss-word', word),
        document.createTextNode(meaning)
      );
      glossTip.classList.remove('hidden');
      positionGlossTip(anchorEl);
    }

    origLine.addEventListener('pointerover', (e) => {
      const btn = e.target?.closest ? e.target.closest('button.lg-word') : null;
      if (!btn || btn === glossHoveredBtn) return;
      hideGlossTip();
      if (!settings.hoverQuickGloss || !popover.classList.contains('hidden')) return;
      const word = (btn.dataset.word || btn.textContent || '').trim();
      if (!word || word.length > 48) return;
      glossHoveredBtn = btn;
      const seq = ++glossReqSeq;
      const track = getActiveTrack();
      const srcLang = settings.sourceLang !== 'auto' ? settings.sourceLang : track?.lang || 'auto';
      const cacheKey = `${srcLang}::${settings.targetLang}::${word.toLowerCase()}`;

      glossTimer = setTimeout(async () => {
        if (seq !== glossReqSeq || glossHoveredBtn !== btn || !btn.isConnected) return;
        if (!popover.classList.contains('hidden')) return;
        const cached = glossCache.get(cacheKey);
        if (cached) {
          renderGlossTip(word, cached, btn);
          return;
        }
        const resp = await sendRuntimeMessage({
          type: 'QUICK_GLOSS',
          payload: { word, sourceLang: srcLang }
        });
        if (seq !== glossReqSeq || glossHoveredBtn !== btn || !btn.isConnected) return;
        const meaning = (resp?.ok && resp.gloss) ? String(resp.gloss).trim() : '';
        if (meaning) {
          glossCache.set(cacheKey, meaning);
          if (glossCache.size > 400) {
            const firstKey = glossCache.keys().next().value;
            glossCache.delete(firstKey);
          }
          renderGlossTip(word, meaning, btn);
        }
      }, 360);
    });

    origLine.addEventListener('pointerout', (e) => {
      const btn = e.target?.closest ? e.target.closest('button.lg-word') : null;
      if (!btn) return;
      const rel = e.relatedTarget?.closest ? e.relatedTarget.closest('button.lg-word') : null;
      if (rel !== btn) hideGlossTip();
    });
    origLine.addEventListener('pointerleave', hideGlossTip);

    // Delegated click & auto-pause handlers for subtitle words (avoids per-word closure allocations)
    origLine.addEventListener('pointerdown', (e) => {
      const btn = e.target?.closest ? e.target.closest('button.lg-word') : null;
      if (!btn) return;
      e.stopPropagation();
      hideGlossTip();
      pauseVideoForPopover();
    });
    origLine.addEventListener('click', (e) => {
      const btn = e.target?.closest ? e.target.closest('button.lg-word') : null;
      if (!btn) return;
      e.stopPropagation();
      hideGlossTip();
      const word = btn.dataset.word || btn.textContent || '';
      if (word) openWordPopover(word, origLine.dataset.raw || getCurrentOriginalText());
    });

    // Mouse-clicking a toolbar button must never trap focus and keep the toolbar stuck
    toolbar.addEventListener('click', (e) => {
      if (e.detail > 0) {
        const btn = e.target?.closest ? e.target.closest('button') : null;
        if (btn && typeof btn.blur === 'function') btn.blur();
      }
      if (!isToolbarLockedOpen()) scheduleToolbarHide(1800);
    });

    // Clear stuck hover state & resume hover-paused video when cursor exits an embedded iframe or window
    const onWindowExit = () => {
      isPointerOverSubBox = false;
      hoverUserUnpaused = false;
      hoverPauseGuardUntil = 0;
      hideGlossTip();
      hideToolbarNow();
      resumeVideoFromHoverNow();
    };
    document.addEventListener('mouseleave', onWindowExit);
    window.addEventListener('blur', onWindowExit);

    // Drag vertical positioning on subtitle box (keeps safe floor above progress bar)
    let startY = 0;
    let startPct = bottomOffsetPct;
    dragHandle.addEventListener('pointerdown', (e) => {
      dragging = true;
      subBox.classList.add('dragging');
      hideGlossTip();
      startY = e.clientY;
      startPct = bottomOffsetPct;
      dragHandle.setPointerCapture(e.pointerId);
      e.preventDefault();
      e.stopPropagation();
    });
    dragHandle.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const parentH = shadowHost?.getBoundingClientRect().height || window.innerHeight || 600;
      const deltaPct = ((startY - e.clientY) / parentH) * 100;
      bottomOffsetPct = Math.max(4, Math.min(78, startPct + deltaPct));
      container.style.setProperty('--lg-bottom', `${bottomOffsetPct.toFixed(1)}%`);
    });
    const finishDrag = (e) => {
      if (!dragging) return;
      dragging = false;
      subBox.classList.remove('dragging');
      try {
        dragHandle.releasePointerCapture(e.pointerId);
      } catch {
        // Ignore
      }
    };
    dragHandle.addEventListener('pointerup', finishDrag);
    dragHandle.addEventListener('pointercancel', finishDrag);
    dragHandle.addEventListener('dblclick', (e) => {
      e.stopPropagation();
      bottomOffsetPct = 10;
      container.style.setProperty('--lg-bottom', '10%');
      showHudToast('字幕位置已重設');
    });

    // Phrase drag selection lookup inside original subtitle line
    origLine.addEventListener('mouseup', () => {
      const sel = root.getSelection ? root.getSelection() : window.getSelection();
      const phrase = sel ? String(sel.toString() || '').trim() : '';
      if (phrase && phrase.includes(' ') && phrase.length <= 90) {
        hideGlossTip();
        openWordPopover(phrase, getCurrentOriginalText());
      }
    });

    // Isolate overlay pointer/click events so host video players never toggle play/pause or fullscreen on subtitle clicks
    const stopPlayerBubble = (e) => {
      e.stopPropagation();
    };
    for (const surface of [subBox, toolbar, popover, moreMenu]) {
      for (const evtName of ['pointerdown', 'mousedown', 'pointerup', 'mouseup', 'click', 'dblclick']) {
        surface.addEventListener(evtName, stopPlayerBubble);
      }
    }

    // Click outside popover or moreMenu closes them
    document.addEventListener('mousedown', (e) => {
      const path = e.composedPath ? e.composedPath() : [];
      if (!popover.classList.contains('hidden')) {
        if (!path.includes(popover) && !path.includes(subBox) && !path.includes(toolbar)) {
          closePopover();
        }
      }
      if (!moreMenu.classList.contains('hidden')) {
        if (!path.includes(moreMenu) && !path.includes(toolbar)) {
          moreMenu.classList.add('hidden');
          moreBtn.classList.remove('active');
          if (popover.classList.contains('hidden')) {
            container.classList.remove('pinned-bar');
            hideToolbarNow();
          }
        }
      }
    });

    root.appendChild(container);
    ui = {
      container,
      hudPill,
      glossTip,
      hideGlossTip,
      checkHoverPauseAfterRender,
      popover,
      moreMenu,
      moreBtn,
      toolbar,
      trackSelect,
      modeBtn,
      grammarBtn,
      offsetBadge,
      autoSyncBtn,
      transToggleBtn,
      webFsBtn,
      subBox,
      origLine,
      transLine
    };
  }

  // --- Unified 1.75px Lucide-Style SVG Icons, Skeletons & HUD Toast ---

  function createSvgIcon(name, size = 14) {
    const NS = 'http://www.w3.org/2000/svg';
    const svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', String(size));
    svg.setAttribute('height', String(size));
    svg.setAttribute('viewBox', '0 0 24 24');
    svg.setAttribute('fill', 'none');
    svg.setAttribute('stroke', 'currentColor');
    svg.setAttribute('stroke-width', '2');
    svg.setAttribute('stroke-linecap', 'round');
    svg.setAttribute('stroke-linejoin', 'round');
    svg.setAttribute('aria-hidden', 'true');

    const defs = {
      grip: [
        ['circle', { cx: '9', cy: '6', r: '1.2', fill: 'currentColor' }],
        ['circle', { cx: '15', cy: '6', r: '1.2', fill: 'currentColor' }],
        ['circle', { cx: '9', cy: '12', r: '1.2', fill: 'currentColor' }],
        ['circle', { cx: '15', cy: '12', r: '1.2', fill: 'currentColor' }],
        ['circle', { cx: '9', cy: '18', r: '1.2', fill: 'currentColor' }],
        ['circle', { cx: '15', cy: '18', r: '1.2', fill: 'currentColor' }]
      ],
      volume: [
        ['polygon', { points: '11 5 6 9 2 9 2 15 6 15 11 19 11 5' }],
        ['path', { d: 'M15.54 8.46a5 5 0 0 1 0 7.07' }],
        ['path', { d: 'M19.07 4.93a10 10 0 0 1 0 14.14' }]
      ],
      close: [
        ['path', { d: 'M18 6 6 18' }],
        ['path', { d: 'm6 6 12 12' }]
      ],
      sparkles: [
        ['path', { d: 'M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3z' }],
        ['path', { d: 'M19 16l.8 2.2L22 19l-2.2.8L19 22l-.8-2.2L16 19l2.2-.8L19 16z' }]
      ],
      waveform: [
        ['path', { d: 'M2 12h2' }],
        ['path', { d: 'M6 8v8' }],
        ['path', { d: 'M10 4v16' }],
        ['path', { d: 'M14 7v10' }],
        ['path', { d: 'M18 9v6' }],
        ['path', { d: 'M22 12h-2' }]
      ],
      settings: [
        ['circle', { cx: '12', cy: '12', r: '3' }],
        ['path', { d: 'M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.6.85 1 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z' }]
      ],
      upload: [
        ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
        ['polyline', { points: '17 8 12 3 7 8' }],
        ['line', { x1: '12', y1: '3', x2: '12', y2: '15' }]
      ],
      download: [
        ['path', { d: 'M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4' }],
        ['polyline', { points: '7 10 12 15 17 10' }],
        ['line', { x1: '12', y1: '15', x2: '12', y2: '3' }]
      ],
      bookmarkPlus: [
        ['path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }],
        ['line', { x1: '12', y1: '7', x2: '12', y2: '13' }],
        ['line', { x1: '9', y1: '10', x2: '15', y2: '10' }]
      ],
      bookmarkCheck: [
        ['path', { d: 'M19 21l-7-5-7 5V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z' }],
        ['polyline', { points: '9 10 11 12 15 8' }]
      ],
      expand: [
        ['path', { d: 'M15 3h6v6' }],
        ['path', { d: 'M9 21H3v-6' }],
        ['path', { d: 'M21 3l-7 7' }],
        ['path', { d: 'M3 21l7-7' }]
      ],
      collapse: [
        ['path', { d: 'M4 14h6v6' }],
        ['path', { d: 'M20 10h-6V4' }],
        ['path', { d: 'M10 14l-7 7' }],
        ['path', { d: 'M14 10l7-7' }]
      ]
    };

    for (const [tag, attrs] of defs[name] || []) {
      const node = document.createElementNS(NS, tag);
      for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
      svg.appendChild(node);
    }
    return svg;
  }

  function createSkeletonLoader() {
    const wrap = createEl('div', 'lg-skeleton-wrap');
    wrap.append(
      createEl('div', 'lg-skel lg'),
      createEl('div', 'lg-skel md'),
      createEl('div', 'lg-skel sm')
    );
    return wrap;
  }

  let hudTimer = null;
  function showHudToast(text) {
    if (!ui?.hudPill || !text) return;
    ui.hudPill.textContent = text;
    ui.hudPill.classList.add('show');
    clearTimeout(hudTimer);
    hudTimer = setTimeout(() => {
      if (ui?.hudPill) ui.hudPill.classList.remove('show');
    }, 1050);
  }

  // --- Web Fullscreen (Full Viewport / Non-OS Fullscreen) ---

  function updateWebFsButtonUI() {
    if (!ui?.webFsBtn) return;
    clearEl(ui.webFsBtn);
    ui.webFsBtn.appendChild(createSvgIcon(isWebFullscreen ? 'collapse' : 'expand', 13));
    ui.webFsBtn.classList.toggle('active', isWebFullscreen);
    ui.webFsBtn.title = isWebFullscreen
      ? '縮回原本大小（Esc）'
      : '放大至全視窗（非全螢幕，按 Esc 縮回）';
    ui.webFsBtn.setAttribute('aria-label', isWebFullscreen ? '縮回原本大小' : '放大至全視窗');
  }

  const savedWebFsStyles = new Map();

  function saveInlineStyle(el) {
    if (!el || savedWebFsStyles.has(el)) return;
    savedWebFsStyles.set(el, el.hasAttribute('style') ? el.getAttribute('style') : null);
  }

  function restoreAllInlineStyles() {
    for (const [el, orig] of savedWebFsStyles.entries()) {
      try {
        if (!el || !el.isConnected) continue;
        if (orig === null) {
          el.removeAttribute('style');
        } else {
          el.setAttribute('style', orig);
        }
      } catch {
        // Ignore
      }
    }
    savedWebFsStyles.clear();
  }

  function ensureWebFsStyle() {
    if (document.getElementById(WEB_FS_STYLE_ID)) return;
    const styleEl = document.createElement('style');
    styleEl.id = WEB_FS_STYLE_ID;
    styleEl.textContent = `
      html.cuetap-webfs-lock,
      body.cuetap-webfs-lock {
        overflow: hidden !important;
      }
      .cuetap-webfs-ancestor {
        transform: none !important;
        filter: none !important;
        backdrop-filter: none !important;
        -webkit-backdrop-filter: none !important;
        perspective: none !important;
        contain: none !important;
        will-change: auto !important;
        clip-path: none !important;
        overflow: visible !important;
        z-index: 2147483640 !important;
      }
      .cuetap-webfs-target {
        position: fixed !important;
        inset: 0 !important;
        top: 0 !important;
        left: 0 !important;
        right: 0 !important;
        bottom: 0 !important;
        width: 100vw !important;
        height: 100vh !important;
        max-width: 100vw !important;
        max-height: 100vh !important;
        min-width: 100vw !important;
        min-height: 100vh !important;
        margin: 0 !important;
        padding: 0 !important;
        border: none !important;
        border-radius: 0 !important;
        transform: none !important;
        z-index: 2147483645 !important;
        background: #000 !important;
      }
      .cuetap-webfs-target .html5-video-container,
      .cuetap-webfs-target .jw-media,
      .cuetap-webfs-target .plyr__video-wrapper {
        position: absolute !important;
        inset: 0 !important;
        top: 0 !important;
        left: 0 !important;
        width: 100% !important;
        height: 100% !important;
        padding: 0 !important;
        margin: 0 !important;
      }
      .cuetap-webfs-target video {
        position: absolute !important;
        inset: 0 !important;
        top: 0 !important;
        left: 0 !important;
        width: 100% !important;
        height: 100% !important;
        max-width: 100% !important;
        max-height: 100% !important;
        margin: 0 !important;
        transform: none !important;
        object-fit: contain !important;
      }
      .cuetap-webfs-target .ytp-chrome-bottom {
        width: calc(100% - 24px) !important;
        left: 12px !important;
      }
      .cuetap-webfs-target .ytp-progress-bar-container {
        width: 100% !important;
      }
    `;
    (document.head || document.documentElement).appendChild(styleEl);
  }

  function clearWebFullscreenInDocument() {
    document.documentElement.classList.remove('cuetap-webfs-lock');
    if (document.body) document.body.classList.remove('cuetap-webfs-lock');
    document.querySelectorAll('.cuetap-webfs-target').forEach((el) => {
      el.classList.remove('cuetap-webfs-target');
    });
    document.querySelectorAll('.cuetap-webfs-ancestor').forEach((el) => {
      el.classList.remove('cuetap-webfs-ancestor');
    });
    restoreAllInlineStyles();
    const styleEl = document.getElementById(WEB_FS_STYLE_ID);
    if (styleEl) styleEl.remove();
    webFsTargetEl = null;
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  function applyWebFullscreenToElement(targetEl) {
    if (!targetEl) return;
    clearWebFullscreenInDocument();
    ensureWebFsStyle();
    webFsTargetEl = targetEl;
    document.documentElement.classList.add('cuetap-webfs-lock');
    if (document.body) document.body.classList.add('cuetap-webfs-lock');

    // Override inline !important styles directly on targetEl so fixed dimensions cannot block expansion
    saveInlineStyle(targetEl);
    targetEl.classList.add('cuetap-webfs-target');
    const targetProps = {
      position: 'fixed',
      inset: '0',
      top: '0',
      left: '0',
      right: '0',
      bottom: '0',
      width: '100vw',
      height: '100vh',
      'max-width': '100vw',
      'max-height': '100vh',
      'min-width': '100vw',
      'min-height': '100vh',
      margin: '0',
      padding: '0',
      border: 'none',
      'border-radius': '0',
      transform: 'none',
      'z-index': '2147483646',
      background: '#000'
    };
    for (const [k, v] of Object.entries(targetProps)) {
      targetEl.style.setProperty(k, v, 'important');
    }

    // Prevent zero-height intermediate video wrappers (e.g. YouTube .html5-video-container) from collapsing <video> to 0px
    if (activeVideo && targetEl.contains(activeVideo)) {
      let inner = activeVideo.parentElement;
      while (inner && inner !== targetEl && inner !== document.body) {
        const r = inner.getBoundingClientRect();
        if (r.height < 40 || r.width < 80) {
          saveInlineStyle(inner);
          inner.style.setProperty('position', 'absolute', 'important');
          inner.style.setProperty('inset', '0', 'important');
          inner.style.setProperty('width', '100%', 'important');
          inner.style.setProperty('height', '100%', 'important');
        }
        inner = inner.parentElement;
      }
    }

    // Neutralize any ancestor containing blocks (transform/filter/contain/will-change/overflow)
    let parent = targetEl.parentElement;
    while (parent && parent !== document.documentElement) {
      if (parent !== document.body) {
        saveInlineStyle(parent);
        parent.classList.add('cuetap-webfs-ancestor');
        parent.style.setProperty('transform', 'none', 'important');
        parent.style.setProperty('filter', 'none', 'important');
        parent.style.setProperty('backdrop-filter', 'none', 'important');
        parent.style.setProperty('perspective', 'none', 'important');
        parent.style.setProperty('contain', 'none', 'important');
        parent.style.setProperty('will-change', 'auto', 'important');
        parent.style.setProperty('clip-path', 'none', 'important');
        parent.style.setProperty('overflow', 'visible', 'important');
        parent.style.setProperty('z-index', '2147483640', 'important');
      }
      parent = parent.parentElement;
    }
    window.dispatchEvent(new Event('resize'));
    requestAnimationFrame(() => window.dispatchEvent(new Event('resize')));
  }

  function findIframeByWindow(sourceWin) {
    if (!sourceWin) return null;
    const iframes = Array.from(document.querySelectorAll('iframe'));
    for (const f of iframes) {
      try {
        if (f.contentWindow === sourceWin) return f;
      } catch {
        // Ignore
      }
    }
    return null;
  }

  const authorizedWebFsTokens = new Map(); // token -> { active, expiresAt }

  function registerAuthorizedWebFsToken(token, active) {
    if (!token || typeof token !== 'string') return;
    const now = Date.now();
    for (const [k, v] of authorizedWebFsTokens.entries()) {
      if (v.expiresAt < now) authorizedWebFsTokens.delete(k);
    }
    authorizedWebFsTokens.set(token, { active: Boolean(active), expiresAt: now + 5000 });
  }

  function consumeAuthorizedWebFsToken(token, active) {
    if (!token || typeof token !== 'string') return false;
    const entry = authorizedWebFsTokens.get(token);
    if (!entry) return false;
    if (entry.expiresAt < Date.now() || entry.active !== Boolean(active)) {
      authorizedWebFsTokens.delete(token);
      return false;
    }
    return true;
  }

  // Exact multi-level cross-origin iframe ancestor chain propagation via SW-authorized token + e.source matching
  window.addEventListener('message', (e) => {
    const data = e.data;
    if (!data || data.__cuetap_webfs__ !== true || typeof data.active !== 'boolean') return;
    if (!consumeAuthorizedWebFsToken(data.token, data.active)) return;

    const childIframe = findIframeByWindow(e.source);
    if (!childIframe) return;

    const next = data.active;
    isWebFullscreen = next;
    if (next) {
      applyWebFullscreenToElement(childIframe);
    } else {
      clearWebFullscreenInDocument();
    }

    // Continue bubbling up if this frame itself is nested inside another parent frame
    if (window !== window.top && window.parent) {
      try {
        window.parent.postMessage({ __cuetap_webfs__: true, active: next, token: data.token }, '*');
      } catch {
        // Ignore
      }
    }
  });

  async function toggleWebFullscreen(forceState) {
    const next = typeof forceState === 'boolean' ? forceState : !isWebFullscreen;
    isWebFullscreen = next;
    updateWebFsButtonUI();

    if (next && activeVideo) {
      applyWebFullscreenToElement(findPlayerContainer(activeVideo));
      ensureOverlayMounted(activeVideo);
    } else {
      clearWebFullscreenInDocument();
      if (activeVideo) ensureOverlayMounted(activeVideo);
    }

    if (window !== window.top && window.parent) {
      try {
        const auth = await sendRuntimeMessage({ type: 'AUTHORIZE_WEB_FULLSCREEN', active: next });
        if (auth?.ok && auth.token) {
          window.parent.postMessage({ __cuetap_webfs__: true, active: next, token: auth.token }, '*');
        }
      } catch {
        // Ignore
      }
    }
    showHudToast(next ? '全視窗模式（按 Esc 縮回）' : '已縮回原視窗');
  }

  function formatSyncBadgeText() {
    const off = `${offsetSec >= 0 ? '+' : ''}${offsetSec.toFixed(1)}s`;
    if (Math.abs(syncRate - 1) >= 0.002) {
      return `${off} · ${syncRate.toFixed(3)}x`;
    }
    return off;
  }

  function updateSyncBadgeUI() {
    if (ui?.offsetBadge) {
      ui.offsetBadge.textContent = formatSyncBadgeText();
    }
  }

  let pendingRestoredSyncToast = false;

  function reportSyncState(method = '', skipPersist = false) {
    sendRuntimeMessage({
      type: 'SYNC_STATE_REPORT',
      offsetSec,
      syncRate,
      anchorCount: syncAnchors.length,
      anchors: syncAnchors,
      method,
      skipPersist
    });
  }

  async function restoreSavedVideoSync(videoIdHint = '') {
    try {
      const resp = await sendRuntimeMessage({
        type: 'GET_VIDEO_SYNC',
        videoId: videoIdHint || currentYoutubeVideoId || ''
      });
      const saved = resp?.ok ? resp.sync : null;
      if (!saved) return false;
      const savedOffset = Number(saved.offsetSec) || 0;
      const savedRate = Number(saved.syncRate) || 1;
      if (Math.abs(savedOffset) < 0.05 && Math.abs(savedRate - 1) < 0.0015) return false;

      offsetSec = Math.round(savedOffset * 100) / 100;
      syncRate = savedRate >= 0.9 && savedRate <= 1.1 ? Math.round(savedRate * 10000) / 10000 : 1;
      syncAnchors = Array.isArray(saved.anchors)
        ? saved.anchors
            .slice(-2)
            .filter((a) => a && Number.isFinite(a.videoTime) && Number.isFinite(a.cueTime))
            .map((a) => ({ videoTime: Number(a.videoTime), cueTime: Number(a.cueTime) }))
        : [];
      updateSyncBadgeUI();
      if (activeVideo) {
        onVideoTimeUpdate(false);
      }
      reportSyncState('restored', true);
      if (tracksMap.size > 0 && ui) {
        showHudToast(`已自動套用上次對軸 ${formatSyncBadgeText()} ✓`);
      } else {
        pendingRestoredSyncToast = true;
      }
      return true;
    } catch {
      return false;
    }
  }

  function resetSyncState() {
    offsetSec = 0;
    syncRate = 1;
    syncAnchors = [];
    pendingRestoredSyncToast = false;
    updateSyncBadgeUI();
    onVideoTimeUpdate();
    reportSyncState('reset');
  }

  function adjustOffset(delta) {
    offsetSec = Math.round((offsetSec + delta) * 100) / 100;
    pendingRestoredSyncToast = false;
    updateSyncBadgeUI();
    onVideoTimeUpdate();
    reportSyncState('manual');
    showHudToast(`時間軸偏移 ${formatSyncBadgeText()}`);
  }

  function applyCueAlignmentAnchor(cueIndex) {
    const cues = getActiveCues();
    if (!activeVideo || !cues[cueIndex]) return null;
    const videoTime = activeVideo.currentTime;
    const cueTime = cues[cueIndex].start;

    // Maintain up to 2 anchors: if >= 60s apart and rate in [0.92, 1.08], solve linear FPS drift
    let mode = 'offset';
    let fpsHint = '';
    if (syncAnchors.length >= 1) {
      const first = syncAnchors[0];
      const dv = videoTime - first.videoTime;
      const dc = cueTime - first.cueTime;
      const rawRate = Math.abs(dv) >= 60 ? dc / dv : NaN;
      if (Number.isFinite(rawRate) && rawRate >= 0.92 && rawRate <= 1.08) {
        if (Math.abs(rawRate - 1) >= 0.0015) {
          syncRate = Math.round(rawRate * 10000) / 10000;
          offsetSec = Math.round((cueTime - videoTime * syncRate) * 100) / 100;
          syncAnchors = [first, { videoTime, cueTime }];
          mode = 'drift';
          if (Math.abs(syncRate - 1.0427) < 0.008) fpsHint = ' (23.976→25fps)';
          else if (Math.abs(syncRate - 0.959) < 0.008) fpsHint = ' (25→23.976fps)';
        } else {
          syncRate = 1;
          offsetSec = Math.round((cueTime - videoTime) * 100) / 100;
          syncAnchors = [{ videoTime, cueTime }];
        }
      } else {
        syncRate = 1;
        offsetSec = Math.round((cueTime - videoTime) * 100) / 100;
        syncAnchors = [{ videoTime, cueTime }];
      }
    } else {
      syncRate = 1;
      offsetSec = Math.round((cueTime - videoTime) * 100) / 100;
      syncAnchors = [{ videoTime, cueTime }];
    }

    pendingRestoredSyncToast = false;
    updateSyncBadgeUI();
    onVideoTimeUpdate();
    reportSyncState(mode === 'drift' ? 'drift' : 'align-cue');
    showHudToast(
      mode === 'drift'
        ? `已校正漂移 ${syncRate.toFixed(3)}x${fpsHint} ✓`
        : `已對齊此句（偏移 ${formatSyncBadgeText()}）✓`
    );
    return { offsetSec, syncRate, mode, anchorCount: syncAnchors.length, anchors: syncAnchors };
  }

  function applySyncStateFromBackend(payload) {
    if (!payload) return null;
    if (typeof payload.offsetSec === 'number' && Number.isFinite(payload.offsetSec)) {
      offsetSec = Math.round(payload.offsetSec * 100) / 100;
    }
    if (typeof payload.syncRate === 'number' && payload.syncRate >= 0.9 && payload.syncRate <= 1.1) {
      syncRate = Math.round(payload.syncRate * 10000) / 10000;
    }
    if (payload.anchor && typeof payload.anchor.videoTime === 'number' && typeof payload.anchor.cueTime === 'number') {
      const canAutoDrift =
        payload.method === 'ai-stt' &&
        Boolean(payload.wordAnchored) &&
        (Number(payload.confidence) || 0) >= 0.72 &&
        syncAnchors.length >= 1 &&
        Math.abs(payload.anchor.videoTime - syncAnchors[0].videoTime) >= 300;

      if (canAutoDrift) {
        const dv = payload.anchor.videoTime - syncAnchors[0].videoTime;
        const dc = payload.anchor.cueTime - syncAnchors[0].cueTime;
        const rawRate = dc / dv;
        const nearStandardFps =
          Math.abs(rawRate - 1.0427) < 0.008 ||
          Math.abs(rawRate - 0.959) < 0.008 ||
          Math.abs(rawRate - 1.001) < 0.0025 ||
          Math.abs(rawRate - 0.999) < 0.0025;
        if (
          rawRate >= 0.92 &&
          rawRate <= 1.08 &&
          Math.abs(rawRate - 1) >= 0.002 &&
          (nearStandardFps || (Math.abs(dv) >= 900 && Math.abs(rawRate - 1) >= 0.004))
        ) {
          syncRate = Math.round(rawRate * 10000) / 10000;
          offsetSec = Math.round((payload.anchor.cueTime - payload.anchor.videoTime * syncRate) * 100) / 100;
          syncAnchors = [syncAnchors[0], payload.anchor];
        } else {
          syncRate = 1;
          offsetSec = Math.round((payload.anchor.cueTime - payload.anchor.videoTime) * 100) / 100;
          syncAnchors = [payload.anchor];
        }
      } else {
        // Avoid corrupting syncRate on repeated Auto-Sync clicks over short spans or non-word-anchored syncs
        syncRate = 1;
        offsetSec = Math.round((payload.anchor.cueTime - payload.anchor.videoTime) * 100) / 100;
        syncAnchors = payload.method === 'ai-stt' && payload.wordAnchored ? [payload.anchor] : [];
      }
    }
    pendingRestoredSyncToast = false;
    updateSyncBadgeUI();
    onVideoTimeUpdate();
    reportSyncState(payload.method || 'auto', true);

    const cueCountNote = payload.lockedCueCount >= 2 ? ` · ${payload.lockedCueCount}句鎖定` : '';
    const tag =
      payload.method === 'ai-stt'
        ? payload.wordAnchored
          ? `AI 詞級${cueCountNote}`
          : payload.acousticRefined
          ? 'AI 語音＋聲學精修'
          : 'AI 語音'
        : payload.method === 'ai-vad'
        ? 'AI 語音節奏'
        : payload.method === 'vad'
        ? '本機波形'
        : '自動';
    showHudToast(`已自動矯正 ${formatSyncBadgeText()}（${tag}）✓`);
    return { offsetSec, syncRate, anchors: syncAnchors };
  }

  function setAutoSyncButtonState(state, durationSec) {
    autoSyncRunning = state === 'capturing' || state === 'analyzing';
    if (!ui?.autoSyncBtn) return;
    ui.autoSyncBtn.disabled = autoSyncRunning;
    ui.autoSyncBtn.classList.toggle('active', autoSyncRunning);
    ui.autoSyncBtn.classList.toggle('is-syncing', autoSyncRunning);
    if (state === 'capturing') {
      const label = `自動對軸：收音中 (${durationSec || 12}s)…`;
      ui.autoSyncBtn.title = label;
      ui.autoSyncBtn.setAttribute('aria-label', label);
    } else if (state === 'analyzing') {
      const label = '自動對軸：比對計算中…';
      ui.autoSyncBtn.title = label;
      ui.autoSyncBtn.setAttribute('aria-label', label);
    } else {
      ui.autoSyncBtn.title = '自動對軸：聽取影片聲音 12 秒並自動對齊字幕時間軸';
      ui.autoSyncBtn.setAttribute('aria-label', '自動對軸');
    }
  }

  async function triggerAutoSyncFromOverlay() {
    if (autoSyncRunning) return;
    setAutoSyncButtonState('capturing', 12);
    showHudToast('正在靜默收音 12 秒以自動對齊字幕…');
    const resp = await sendRuntimeMessage({ type: 'RUN_AUTO_SYNC' });
    setAutoSyncButtonState('idle');
    if (!resp?.ok) {
      showHudToast(resp?.error || '自動對軸失敗');
    }
  }

  function encodePcm16ToWavBuffer(chunks, totalSamples, sampleRate) {
    const dataBytes = totalSamples * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);
    const putStr = (off, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
    };
    putStr(0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    putStr(8, 'WAVE');
    putStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true);
    view.setUint16(22, 1, true);
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    putStr(36, 'data');
    view.setUint32(40, dataBytes, true);
    const out = new Int16Array(buffer, 44, totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return buffer;
  }

  function normalizeRmsList(rmsSamples) {
    if (!rmsSamples.length) return [];
    const sorted = [...rmsSamples].sort((a, b) => a - b);
    const noise = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const peak = sorted[Math.floor(sorted.length * 0.95)] || 0;
    const span = Math.max(0.004, peak - noise);
    const raw = rmsSamples.map((r) => Math.max(0, Math.min(1, (r - noise * 1.15) / span)));
    return raw.map((v, i) => {
      const p = i > 0 ? raw[i - 1] : v;
      const n = i + 1 < raw.length ? raw[i + 1] : v;
      return Math.round(((p + v * 2 + n) / 4) * 1000) / 1000;
    });
  }

  function computeFallbackFineEnvelope(pcmChunks, totalSamples, sampleRate, binMs = 20) {
    const samplesPerBin = Math.max(64, Math.round((sampleRate * binMs) / 1000));
    const binCount = Math.floor(totalSamples / samplesPerBin);
    if (binCount < 20) return [];
    const dt = 1 / sampleRate;
    const alphaHp = (1 / (2 * Math.PI * 280)) / (1 / (2 * Math.PI * 280) + dt);
    const alphaLp = dt / (1 / (2 * Math.PI * 3400) + dt);
    let prevIn = 0;
    let prevHp = 0;
    let prevLp = 0;
    const bins = new Array(binCount);
    let bi = 0;
    let si = 0;
    let sq = 0;
    for (const chunk of pcmChunks) {
      for (let i = 0; i < chunk.length && bi < binCount; i++) {
        const x = chunk[i] / 32768;
        const hp = alphaHp * (prevHp + x - prevIn);
        prevIn = x;
        prevHp = hp;
        const lp = prevLp + alphaLp * (hp - prevLp);
        prevLp = lp;
        sq += lp * lp;
        si++;
        if (si === samplesPerBin) {
          bins[bi++] = Math.sqrt(sq / samplesPerBin);
          si = 0;
          sq = 0;
        }
      }
    }
    return normalizeRmsList(bins);
  }

  async function captureVideoAudioFallback({ durationMs = 12000, frameMs = 100, recordAudio = true }) {
    if (!activeVideo) return { ok: false, error: '找不到作用中影片' };
    const captureFn = activeVideo.captureStream || activeVideo.mozCaptureStream;
    if (typeof captureFn !== 'function') {
      return { ok: false, error: '此播放器不支援直接擷取音軌' };
    }
    const TARGET_RATE = 16000;
    let fullStream = null;
    let audioOnly = null;
    let audioCtx = null;
    let sampleTimer = null;
    let scriptNode = null;
    let silentGain = null;
    let captureActive = false;
    try {
      fullStream = captureFn.call(activeVideo);
      const audioTracks = fullStream ? fullStream.getAudioTracks() : [];
      if (!audioTracks.length) {
        return { ok: false, error: '此影片來源受跨網域限制，無法直接讀取音軌' };
      }
      audioOnly = new MediaStream(audioTracks);
      audioCtx = new AudioContext();
      if (audioCtx.state === 'suspended') {
        await audioCtx.resume().catch(() => {});
      }
      const source = audioCtx.createMediaStreamSource(audioOnly);
      const fullAnalyser = audioCtx.createAnalyser();
      fullAnalyser.fftSize = 1024;
      fullAnalyser.smoothingTimeConstant = 0.2;
      source.connect(fullAnalyser);

      const highpass = audioCtx.createBiquadFilter();
      highpass.type = 'highpass';
      highpass.frequency.value = 260;
      const bandpass = audioCtx.createBiquadFilter();
      bandpass.type = 'bandpass';
      bandpass.frequency.value = 1200;
      bandpass.Q.value = 0.65;
      const analyser = audioCtx.createAnalyser();
      analyser.fftSize = 1024;
      source.connect(highpass);
      highpass.connect(bandpass);
      bandpass.connect(analyser);

      const srcRate = audioCtx.sampleRate || 48000;
      const ratio = srcRate / TARGET_RATE;
      const pcm16kChunks = [];
      let totalPcm16kSamples = 0;
      let peakAbs = 0;
      let firstSampleAt = 0;
      let lastSampleAt = 0;
      let dsAcc = 0;
      let dsCount = 0;
      let dsPhase = 0;

      if (typeof audioCtx.createScriptProcessor === 'function') {
        scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
        silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        scriptNode.onaudioprocess = (ev) => {
          if (!captureActive) return;
          const input = ev.inputBuffer.getChannelData(0);
          if (!input || !input.length) return;
          const now = Date.now();
          if (!firstSampleAt) {
            firstSampleAt = Math.round(now - (input.length / srcRate) * 1000);
          }
          lastSampleAt = now;
          const outEst = Math.ceil((input.length + dsPhase) / ratio) + 2;
          const outChunk = new Int16Array(outEst);
          let outIdx = 0;
          for (let i = 0; i < input.length; i++) {
            const s = input[i];
            const abs = s < 0 ? -s : s;
            if (abs > peakAbs) peakAbs = abs;
            dsAcc += s;
            dsCount++;
            dsPhase += 1;
            if (dsPhase >= ratio) {
              const avg = dsCount > 0 ? dsAcc / dsCount : s;
              const clamped = avg < -1 ? -1 : avg > 1 ? 1 : avg;
              outChunk[outIdx++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
              dsAcc = 0;
              dsCount = 0;
              dsPhase -= ratio;
            }
          }
          if (outIdx > 0) {
            pcm16kChunks.push(outIdx === outChunk.length ? outChunk : outChunk.subarray(0, outIdx));
            totalPcm16kSamples += outIdx;
          }
        };
        source.connect(scriptNode);
        scriptNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      }

      const rmsSamples = [];
      const buf = new Float32Array(analyser.fftSize);
      const freqBuf = new Uint8Array(fullAnalyser.frequencyBinCount);
      const binHz = srcRate / fullAnalyser.fftSize;
      const speechBinLo = Math.max(1, Math.floor(300 / binHz));
      const speechBinHi = Math.min(freqBuf.length - 1, Math.ceil(3400 / binHz));
      const lowBinHi = Math.max(1, Math.floor(240 / binHz));
      const highBinLo = Math.min(freqBuf.length - 1, Math.ceil(4200 / binHz));

      const sample = () => {
        analyser.getFloatTimeDomainData(buf);
        let sq = 0;
        for (let i = 0; i < buf.length; i++) sq += buf[i] * buf[i];
        const voiceRms = Math.sqrt(sq / buf.length);

        fullAnalyser.getByteFrequencyData(freqBuf);
        let speechE = 0;
        let nonSpeechE = 0;
        for (let i = 1; i < freqBuf.length; i++) {
          const e = freqBuf[i] * freqBuf[i];
          if (i >= speechBinLo && i <= speechBinHi) speechE += e;
          else if (i <= lowBinHi || i >= highBinLo) nonSpeechE += e;
        }
        const purity = speechE / (speechE + nonSpeechE * 1.15 + 1);
        rmsSamples.push(voiceRms * (0.25 + 0.75 * purity));
      };

      const chunks = [];
      let recorder = null;
      let recorderDone = Promise.resolve(null);
      let mimeType = '';
      if (recordAudio && !scriptNode && typeof MediaRecorder !== 'undefined') {
        for (const m of ['audio/webm;codecs=opus', 'audio/webm', 'audio/ogg;codecs=opus']) {
          if (MediaRecorder.isTypeSupported(m)) {
            mimeType = m;
            break;
          }
        }
        const opts = { audioBitsPerSecond: 32000 };
        if (mimeType) opts.mimeType = mimeType;
        recorder = new MediaRecorder(audioOnly, opts);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorderDone = new Promise((resolve) => {
          recorder.onstop = () => resolve(new Blob(chunks, { type: mimeType || 'audio/webm' }));
          recorder.onerror = () => resolve(null);
        });
      }

      const startedAt = Date.now();
      captureActive = true;
      if (recorder) {
        recorder.start(500);
      }
      sampleTimer = setInterval(sample, frameMs);
      sample();
      await new Promise((r) => setTimeout(r, Math.max(3000, Math.min(20000, Number(durationMs) || 12000))));
      captureActive = false;
      clearInterval(sampleTimer);
      const endedAt = Date.now();

      if (scriptNode) {
        try {
          scriptNode.onaudioprocess = null;
          scriptNode.disconnect();
        } catch {
          // Ignore
        }
      }

      // Check if stream was muted by CORS taint (all zeros)
      const maxRms = rmsSamples.reduce((m, v) => (v > m ? v : m), 0);
      if (maxRms < 1e-5 && peakAbs < 1e-4) {
        return { ok: false, error: '此影片音軌受跨網域保護（靜音），請從右上角圖示或側欄執行自動對軸' };
      }

      let audioBase64 = '';
      let finalMime = 'audio/wav';
      let exactAudioDurationSec = 0;
      let fineVadEnvelope = [];

      const abToBase64 = (ab) => {
        const bytes = new Uint8Array(ab);
        let bin = '';
        for (let i = 0; i < bytes.length; i += 0x8000) {
          bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
        }
        return btoa(bin);
      };

      if (totalPcm16kSamples >= 8000) {
        exactAudioDurationSec = totalPcm16kSamples / TARGET_RATE;
        fineVadEnvelope = computeFallbackFineEnvelope(pcm16kChunks, totalPcm16kSamples, TARGET_RATE, 20);
        if (recordAudio) {
          const wavBuf = encodePcm16ToWavBuffer(pcm16kChunks, totalPcm16kSamples, TARGET_RATE);
          if (wavBuf.byteLength <= 3_500_000) {
            audioBase64 = abToBase64(wavBuf);
            finalMime = 'audio/wav';
          }
        }
      } else if (recorder && recorder.state !== 'inactive') {
        finalMime = mimeType || 'audio/webm';
        recorder.stop();
        const blob = await recorderDone;
        if (blob && blob.size > 0 && blob.size <= 3_500_000) {
          audioBase64 = abToBase64(await blob.arrayBuffer());
        }
      }

      return {
        ok: true,
        vadEnvelope: normalizeRmsList(rmsSamples),
        fineVadEnvelope,
        fineFrameMs: 20,
        frameMs,
        startedAt: firstSampleAt || startedAt,
        firstSampleAt: firstSampleAt || startedAt,
        lastSampleAt: lastSampleAt || endedAt,
        endedAt,
        exactAudioDurationSec,
        actualDurationMs: exactAudioDurationSec > 0
          ? Math.round(exactAudioDurationSec * 1000)
          : Math.max(1000, endedAt - startedAt),
        audioBase64,
        mimeType: finalMime,
        captureMode: totalPcm16kSamples >= 8000 ? 'pcm-wav' : 'media-recorder'
      };
    } catch (err) {
      return { ok: false, error: err?.message || '無法直接讀取影片音軌' };
    } finally {
      captureActive = false;
      clearInterval(sampleTimer);
      try {
        if (scriptNode) {
          scriptNode.onaudioprocess = null;
          scriptNode.disconnect();
        }
      } catch {
        // Ignore
      }
      try {
        if (silentGain) silentGain.disconnect();
      } catch {
        // Ignore
      }
      try {
        if (audioCtx) await audioCtx.close();
      } catch {
        // Ignore
      }
    }
  }

  function hexToRgb(hex) {
    const clean = String(hex || '#0f172a').replace('#', '').trim();
    const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
    const num = parseInt(full, 16);
    if (!Number.isFinite(num)) return { r: 15, g: 23, b: 42 };
    return { r: (num >> 16) & 255, g: (num >> 8) & 255, b: num & 255 };
  }

  const SUBTITLE_DISPLAY_ORDER = ['bilingual', 'blur-trans', 'orig-only', 'trans-only', 'hidden'];

  function resolveSubtitleDisplayMode() {
    const mode = settings.subtitleDisplayMode;
    if (SUBTITLE_DISPLAY_ORDER.includes(mode)) return mode;
    if (settings.watchMode === 'blur-trans' || settings.watchMode === 'blur-orig' || settings.watchMode === 'listening') {
      return 'blur-trans';
    }
    return settings.showTranslation === false ? 'orig-only' : 'bilingual';
  }

  function cycleSubtitleDisplayMode() {
    const cur = resolveSubtitleDisplayMode();
    const next = SUBTITLE_DISPLAY_ORDER[(SUBTITLE_DISPLAY_ORDER.indexOf(cur) + 1) % SUBTITLE_DISPLAY_ORDER.length];
    const nextShowTrans = next === 'bilingual' || next === 'blur-trans' || next === 'trans-only';
    settings.subtitleDisplayMode = next;
    settings.showTranslation = nextShowTrans;
    sendRuntimeMessage({
      type: 'UPDATE_SETTINGS',
      payload: { subtitleDisplayMode: next, showTranslation: nextShowTrans }
    });
    applyOverlaySettings();
    const toastLabels = {
      bilingual: '雙語字幕（原文＋譯文）',
      'blur-trans': '遮譯文練習（滑鼠移上顯示譯文）',
      'orig-only': '僅顯示原文',
      'trans-only': '僅顯示譯文',
      hidden: '已暫時隱藏字幕（移至頂部可隨時開啟）'
    };
    showHudToast(toastLabels[next]);
    if (nextShowTrans) {
      const cues = getActiveCues();
      const idx =
        lastCueIndex >= 0
          ? lastCueIndex
          : activeVideo && cues.length
          ? Parser.findNearestCueIndex(cues, activeVideo.currentTime, offsetSec, syncRate)
          : 0;
      pretranslateWindow(Math.max(0, idx));
      renderCurrentSubtitle(true);
    }
  }

  function applyOverlaySettings() {
    if (!ui) return;
    ui.container.classList.toggle('hidden', !settings.enabled);
    const rawTheme = settings.theme || 'classic';
    const resolvedTheme = rawTheme === 'comic' || rawTheme === 'high-contrast' ? 'amber' : rawTheme;
    ui.container.dataset.theme = resolvedTheme;
    const activeWatchMode =
      settings.watchMode === 'auto-pause' || settings.watchMode === 'repeat' ? settings.watchMode : 'normal';
    ui.container.dataset.mode = activeWatchMode;
    ui.container.classList.toggle('swap-order', Boolean(settings.swapSubtitleOrder));
    ui.container.style.setProperty('--lg-font-size', `${settings.fontSize || 22}px`);
    ui.container.style.setProperty('--lg-trans-scale', String(settings.translationScale || 0.82));
    const lineGap = Math.max(0, Math.min(20, Number(settings.subtitleLineGap ?? 4)));
    ui.container.style.setProperty('--lg-line-gap', `${lineGap}px`);

    // Apply custom theme CSS variables
    const rgb = hexToRgb(settings.customBgColor || '#0f172a');
    const alpha = Math.max(0, Math.min(90, Number(settings.customBgOpacity ?? 52))) / 100;
    const blurPx = alpha === 0 ? 0 : Math.max(0, Math.min(32, Number(settings.customBlur ?? 20)));
    ui.container.style.setProperty('--lg-custom-bg', `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${alpha.toFixed(2)})`);
    ui.container.style.setProperty('--lg-custom-blur', `${blurPx}px`);
    ui.container.style.setProperty(
      '--lg-custom-border',
      alpha === 0 ? 'transparent' : `rgba(255, 255, 255, ${(0.18 * Math.min(1, alpha * 2)).toFixed(2)})`
    );
    ui.container.style.setProperty(
      '--lg-custom-shadow',
      alpha === 0 ? 'none' : '0 12px 32px rgba(0, 0, 0, 0.36), inset 0 1px 0 rgba(255, 255, 255, 0.14)'
    );
    ui.container.style.setProperty('--lg-custom-orig', settings.customOrigColor || '#ffffff');
    ui.container.style.setProperty('--lg-custom-trans', settings.customTransColor || '#bae6fd');

    const displayMode = resolveSubtitleDisplayMode();
    ui.container.dataset.display = displayMode;
    ui.origLine.classList.toggle('hidden', displayMode === 'trans-only');
    ui.transLine.classList.toggle('hidden', displayMode === 'orig-only' || displayMode === 'hidden');

    const displayMeta = {
      bilingual: { short: '雙', title: '目前：雙語字幕（點擊切換至遮譯文 · 快捷鍵 E）' },
      'blur-trans': { short: '霧', title: '目前：遮譯文練習・滑鼠移入顯示（點擊切換至僅原文 · 快捷鍵 E）' },
      'orig-only': { short: '原', title: '目前：僅顯示原文（點擊切換至僅譯文 · 快捷鍵 E）' },
      'trans-only': { short: '譯', title: '目前：僅顯示譯文（點擊暫時隱藏字幕 · 快捷鍵 E）' },
      hidden: { short: '隱', title: '目前：已暫時隱藏字幕（點擊恢復雙語 · 快捷鍵 E）' }
    };
    const meta = displayMeta[displayMode] || displayMeta.bilingual;
    ui.transToggleBtn.textContent = meta.short;
    ui.transToggleBtn.title = meta.title;
    ui.transToggleBtn.classList.toggle('active', displayMode === 'bilingual');
    ui.transToggleBtn.classList.toggle('mode-blur', displayMode === 'blur-trans');
    ui.transToggleBtn.classList.toggle('mode-orig', displayMode === 'orig-only');
    ui.transToggleBtn.classList.toggle('mode-trans', displayMode === 'trans-only');
    ui.transToggleBtn.classList.toggle('mode-hidden', displayMode === 'hidden');

    const modeLabels = {
      normal: '一般',
      'auto-pause': '每句暫停',
      repeat: '單句循環'
    };
    ui.modeBtn.textContent = modeLabels[activeWatchMode] || '一般';
    ui.modeBtn.classList.toggle('active', activeWatchMode !== 'normal');
    if (activeWatchMode !== appliedWatchMode) {
      appliedWatchMode = activeWatchMode;
      lastAutoPausedCueIdx = -1;
      autoPauseGuardUntil = 0;
    }
    syncWatchModeLoop();
    syncNativeSubtitleVisibility();
  }

  function getCurrentOriginalText() {
    const cues = getActiveCues();
    if (cues.length && activeVideo) {
      const activeIdx = Parser.findActiveCueIndex(cues, activeVideo.currentTime, offsetSec, syncRate);
      return activeIdx >= 0 && cues[activeIdx] ? cues[activeIdx].text : '';
    }
    return domFallbackText || '';
  }

  function isJapaneseWithKanji(text, langHint) {
    if (!text || !/[\u4E00-\u9FFF]/.test(text)) return false;
    if (langHint && String(langHint).toLowerCase().startsWith('ja')) return true;
    return /[\u3040-\u309F\u30A0-\u30FF]/.test(text);
  }

  function requestFurigana(sentence) {
    if (!sentence || furiganaMap.has(sentence) || furiganaInFlight.has(sentence)) return;
    furiganaInFlight.add(sentence);
    sendRuntimeMessage({ type: 'GET_FURIGANA', payload: { sentence } })
      .then((resp) => {
        furiganaInFlight.delete(sentence);
        const map = resp?.ok && resp.map && typeof resp.map === 'object' ? resp.map : {};
        furiganaMap.set(sentence, map);
        if (furiganaMap.size > 200) {
          const oldest = furiganaMap.keys().next().value;
          furiganaMap.delete(oldest);
        }
        if (Object.keys(map).length && getCurrentOriginalText() === sentence) {
          renderCurrentSubtitle(true);
        }
      })
      .catch(() => {
        furiganaInFlight.delete(sentence);
      });
  }

  function appendWordContentWithFurigana(btn, wordText, fMap) {
    if (!fMap || !/[\u4E00-\u9FFF々ヶ]/.test(wordText)) {
      btn.textContent = wordText;
      return;
    }
    const parts = wordText.split(/([\u4E00-\u9FFF々ヶ]+)/g);
    let hasRuby = false;
    for (const part of parts) {
      if (!part) continue;
      const reading = fMap[part];
      if (reading && reading !== part) {
        const ruby = createEl('ruby', 'lg-ruby');
        ruby.appendChild(document.createTextNode(part));
        ruby.appendChild(createEl('rt', 'lg-rt', reading));
        btn.appendChild(ruby);
        hasRuby = true;
      } else {
        btn.appendChild(document.createTextNode(part));
      }
    }
    if (!hasRuby) {
      clearEl(btn);
      btn.textContent = wordText;
    }
  }

  function captureVideoThumbnail(video) {
    if (!video || video.readyState < 2 || !video.videoWidth || !video.videoHeight) return '';
    try {
      const targetW = 320;
      const targetH = 180;
      const canvas = document.createElement('canvas');
      canvas.width = targetW;
      canvas.height = targetH;
      const ctx = canvas.getContext('2d');
      if (!ctx) return '';
      const vw = video.videoWidth;
      const vh = video.videoHeight;
      const srcRatio = vw / vh;
      const dstRatio = targetW / targetH;
      let sx = 0;
      let sy = 0;
      let sw = vw;
      let sh = vh;
      if (srcRatio > dstRatio) {
        sw = vh * dstRatio;
        sx = (vw - sw) / 2;
      } else {
        sh = vw / dstRatio;
        sy = (vh - sh) / 2;
      }
      ctx.drawImage(video, sx, sy, sw, sh, 0, 0, targetW, targetH);
      let dataUrl = '';
      try {
        dataUrl = canvas.toDataURL('image/webp', 0.65);
      } catch {
        dataUrl = '';
      }
      if (!dataUrl || !dataUrl.startsWith('data:image/webp')) {
        dataUrl = canvas.toDataURL('image/jpeg', 0.68);
      }
      return dataUrl && dataUrl.length <= 36000 ? dataUrl : '';
    } catch {
      // Cross-origin / Widevine DRM canvas taint — silently skip thumbnail
      return '';
    }
  }

  let nativeCaptionSweepTimer = null;

  function renderCurrentSubtitle(force) {
    if (!ui || !settings.enabled) return;
    const origText = getCurrentOriginalText();
    if (!origText) {
      ui.subBox.classList.add('empty');
      if (!pausedByHover) isPointerOverSubBox = false;
      ui.hideGlossTip?.();
      return;
    }

    const wasEmpty = ui.subBox.classList.contains('empty');
    ui.subBox.classList.remove('empty');
    if (wasEmpty) {
      ui.checkHoverPauseAfterRender?.();
    }

    const origChanged = ui.origLine.dataset.raw !== origText;
    if (origChanged) {
      ui.hideGlossTip?.();
      if (settings.hideNativeSubtitles) {
        const container = shadowHost?.parentElement || (activeVideo ? findPlayerContainer(activeVideo) : null);
        if (container) {
          scanAndHideMatchingCaptionElements(container, origText);
          clearTimeout(nativeCaptionSweepTimer);
          nativeCaptionSweepTimer = setTimeout(() => {
            if (settings.enabled && settings.hideNativeSubtitles && container.isConnected) {
              scanAndHideMatchingCaptionElements(container, origText);
            }
          }, 90);
        }
      }
    }

    // Render tokenized clickable words safely in a single DocumentFragment
    if (force || origChanged) {
      ui.origLine.dataset.raw = origText;
      clearEl(ui.origLine);
      const track = getActiveTrack();
      const langHint = settings.sourceLang !== 'auto' ? settings.sourceLang : track?.lang || 'auto';
      const tokens = Parser.tokenizeText(origText, langHint);
      const wantFurigana = Boolean(settings.showFurigana) && isJapaneseWithKanji(origText, langHint);
      const fMap = wantFurigana ? furiganaMap.get(origText) : null;
      if (wantFurigana && !fMap) {
        requestFurigana(origText);
      }

      const frag = document.createDocumentFragment();
      for (const tok of tokens) {
        if (tok.isWord) {
          const btn = createEl('button', 'lg-word');
          btn.type = 'button';
          btn.dataset.word = tok.text;
          if (fMap) {
            appendWordContentWithFurigana(btn, tok.text, fMap);
          } else {
            btn.textContent = tok.text;
          }
          const lower = tok.text.toLowerCase();
          const mastery = savedWordsMap.get(lower);
          if (mastery) {
            btn.classList.add('saved', `saved-${mastery}`);
          } else if (savedWordsSet.has(lower)) {
            btn.classList.add('saved', 'saved-new');
          }
          frag.appendChild(btn);
        } else {
          frag.appendChild(createEl('span', 'lg-punct', tok.text));
        }
      }
      ui.origLine.appendChild(frag);
    }

    if (settings.showTranslation) {
      if (runtimeContextInvalidated) {
        const hint = 'CueTap 已更新，請按 F5 重新整理頁面以恢復翻譯';
        if (ui.transLine.textContent !== hint) {
          ui.transLine.textContent = hint;
        }
      } else if (!needsTranslation(origText)) {
        if (ui.transLine.textContent !== '') {
          ui.transLine.textContent = '';
        }
      } else {
        const trans = translationMap.get(origText);
        const exhausted = (transFailState.get(origText)?.count || 0) >= 3;
        const nextTrans = trans || (exhausted ? '' : '翻譯中…');
        if (ui.transLine.textContent !== nextTrans) {
          ui.transLine.textContent = nextTrans;
        }
        if (!trans && !exhausted) {
          translateUrgentLine(origText);
        }
      }
    }
  }

  // --- Lookup & Grammar Popover ---

  function pauseVideoForPopover({ force = false } = {}) {
    clearTimeout(hoverResumeTimer);
    hoverPauseGuardUntil = 0;
    if (!activeVideo || !activeVideo.isConnected) {
      activeVideo = findBestVideo();
    }
    const videos = Array.from(document.querySelectorAll('video'));
    if (activeVideo && !videos.includes(activeVideo)) {
      videos.unshift(activeVideo);
    }
    if (pausedByHover) {
      for (const v of videos) {
        if (!v.paused) {
          v.pause();
          activeVideo = v;
        }
      }
      if (activeVideo && !activeVideo.paused) activeVideo.pause();
      pausedByHover = false;
      pausedByPopover = true;
      popoverPauseGuardUntil = Date.now() + 350;
      return;
    }
    if (!force && !settings.autoPauseOnWordClick) return;
    let didPause = false;
    for (const v of videos) {
      if (!v.paused) {
        v.pause();
        didPause = true;
        activeVideo = v;
      }
    }
    if (didPause || (activeVideo && !activeVideo.paused)) {
      if (activeVideo && !activeVideo.paused) activeVideo.pause();
      pausedByPopover = true;
      popoverPauseGuardUntil = Date.now() + 350;
    }
  }

  let popoverReqSeq = 0;

  function closePopover() {
    if (!ui?.popover) return;
    popoverReqSeq += 1;
    activeGrammarStepper = null;
    if (grammarHoverTimer) {
      clearTimeout(grammarHoverTimer);
      grammarHoverTimer = null;
    }
    ui.popover.classList.add('hidden');
    ui.popover.classList.remove('is-grammar');
    delete ui.popover.dataset.grammarSentence;
    ui.grammarBtn?.classList.remove('active');
    ui.container.classList.remove('pinned-bar');
    ui.container.classList.remove('bar-visible');
    popoverPauseGuardUntil = 0;
    if (pausedByPopover && activeVideo && activeVideo.paused) {
      pausedByPopover = false;
      activeVideo.play().catch(() => {});
    }
  }

  async function openWordPopover(word, sentence) {
    if (!ui?.popover) return;
    const reqSeq = ++popoverReqSeq;
    activeGrammarStepper = null;
    if (grammarHoverTimer) {
      clearTimeout(grammarHoverTimer);
      grammarHoverTimer = null;
    }
    if (ui.moreMenu) {
      ui.moreMenu.classList.add('hidden');
      ui.moreBtn?.classList.remove('active');
    }
    pauseVideoForPopover();
    ui.popover.classList.remove('hidden', 'is-grammar');
    delete ui.popover.dataset.grammarSentence;
    ui.grammarBtn?.classList.remove('active');
    ui.container.classList.add('pinned-bar');
    clearEl(ui.popover);

    const header = createEl('div', 'lg-pop-header');
    const wordWrap = createEl('div', 'lg-pop-word-wrap');
    wordWrap.appendChild(createEl('span', 'lg-pop-word', word));
    const closeBtn = createEl('button', 'lg-icon-btn icon-only');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '關閉');
    closeBtn.appendChild(createSvgIcon('close', 13));
    closeBtn.addEventListener('click', closePopover);
    header.append(wordWrap, closeBtn);

    ui.popover.append(header, createSkeletonLoader());

    const track = getActiveTrack();
    const resp = await sendRuntimeMessage({
      type: 'LOOKUP_WORD',
      payload: {
        word,
        sentence,
        sourceLang: settings.sourceLang !== 'auto' ? settings.sourceLang : track?.lang || 'auto'
      }
    });

    if (reqSeq !== popoverReqSeq || ui.popover.classList.contains('hidden')) return;

    if (!resp?.ok || !resp.result) {
      clearEl(ui.popover);
      ui.popover.append(header, createEl('div', 'lg-pop-note', `查詢失敗：${resp?.error || '網路錯誤'}`));
      return;
    }

    const r = resp.result;
    clearEl(ui.popover);

    const top = createEl('div', 'lg-pop-header');
    const left = createEl('div', 'lg-pop-word-wrap');
    left.appendChild(createEl('span', 'lg-pop-word', r.word));
    if (r.phonetic) left.appendChild(createEl('span', 'lg-pop-phonetic', r.phonetic));
    if (r.level) left.appendChild(createEl('span', 'lg-badge', r.level));
    if (r.aiPowered) left.appendChild(createEl('span', 'lg-badge lg-badge-ai', 'AI 語境'));

    const actions = createEl('div', 'lg-pop-actions');

    const speakBtn = createEl('button', 'lg-icon-btn icon-only');
    speakBtn.type = 'button';
    speakBtn.title = '朗讀發音';
    speakBtn.setAttribute('aria-label', '朗讀發音');
    speakBtn.appendChild(createSvgIcon('volume', 13));
    speakBtn.addEventListener('click', () => {
      if (r.audioUrl && /^https:\/\//i.test(String(r.audioUrl))) {
        new Audio(r.audioUrl).play().catch(() => speakText(r.word, r.detectedLang));
      } else {
        speakText(r.word, r.detectedLang);
      }
    });

    const isSaved = savedWordsSet.has(r.word.toLowerCase());
    const saveBtn = createEl(
      'button',
      isSaved ? 'lg-icon-btn save-btn is-saved' : 'lg-icon-btn save-btn'
    );
    saveBtn.type = 'button';
    const renderSaveBtn = (saved) => {
      clearEl(saveBtn);
      saveBtn.append(
        createSvgIcon(saved ? 'bookmarkCheck' : 'bookmarkPlus', 13),
        document.createTextNode(saved ? '已儲存' : '單字卡')
      );
      saveBtn.classList.toggle('is-saved', saved);
    };
    renderSaveBtn(isSaved);
    saveBtn.addEventListener('click', async () => {
      const thumbnail = captureVideoThumbnail(activeVideo);
      const saveResp = await sendRuntimeMessage({
        type: 'SAVE_VOCAB',
        payload: {
          word: r.word,
          meaning: r.contextMeaning,
          contextMeaning: r.note || r.contextMeaning,
          phonetic: r.phonetic,
          pos: r.pos,
          sentence,
          sentenceTranslation: translationMap.get(sentence) || '',
          sourceLang: r.detectedLang || 'en',
          videoTitle: document.title || '',
          videoUrl: window.location.href,
          timestamp: activeVideo ? Math.floor(activeVideo.currentTime) : 0,
          thumbnail
        }
      });
      if (saveResp?.ok) {
        const lower = r.word.toLowerCase();
        savedWordsSet.add(lower);
        if (!savedWordsMap.has(lower)) savedWordsMap.set(lower, 'new');
        renderSaveBtn(true);
        renderCurrentSubtitle(true);
      }
    });

    const closeBtn2 = createEl('button', 'lg-icon-btn icon-only');
    closeBtn2.type = 'button';
    closeBtn2.setAttribute('aria-label', '關閉');
    closeBtn2.appendChild(createSvgIcon('close', 13));
    closeBtn2.addEventListener('click', closePopover);

    actions.append(speakBtn, saveBtn, closeBtn2);
    top.append(left, actions);
    ui.popover.appendChild(top);

    const meaningEl = createEl('div', 'lg-pop-meaning', r.contextMeaning);
    ui.popover.appendChild(meaningEl);

    if (r.lemma && r.lemma.toLowerCase() !== r.word.toLowerCase()) {
      ui.popover.appendChild(createEl('div', 'lg-pop-note', `原型：${r.lemma}${r.pos ? ` · ${r.pos}` : ''}`));
    } else if (r.pos) {
      ui.popover.appendChild(createEl('div', 'lg-pop-note', `詞性：${r.pos}`));
    }

    if (r.note) {
      ui.popover.appendChild(createEl('div', 'lg-pop-note', r.note));
    }

    if (Array.isArray(r.dictionary) && r.dictionary.length) {
      ui.popover.appendChild(createEl('div', 'lg-pop-section-title', '詞典釋義'));
      const list = createEl('ul', 'lg-dict-list');
      for (const item of r.dictionary.slice(0, 4)) {
        const li = createEl('li', 'lg-dict-item');
        if (item.pos) li.appendChild(createEl('span', 'lg-pos-tag', item.pos));
        li.appendChild(document.createTextNode(item.meaning || ''));
        list.appendChild(li);
      }
      ui.popover.appendChild(list);
    }

    if (sentence) {
      const footerActions = createEl('div', 'lg-pop-actions');
      footerActions.style.marginTop = '12px';
      const grammarTrigger = createEl('button', 'lg-icon-btn');
      grammarTrigger.type = 'button';
      grammarTrigger.append(createSvgIcon('sparkles', 12), document.createTextNode('解析整句文法'));
      grammarTrigger.addEventListener('click', () => openGrammarPopover(sentence));
      footerActions.appendChild(grammarTrigger);
      ui.popover.appendChild(footerActions);
    }
  }

  function getGrammarLangHint() {
    const track = getActiveTrack();
    return settings.sourceLang !== 'auto' ? settings.sourceLang : track?.lang || 'auto';
  }

  function buildSentenceSpanSegments(sentence, spans) {
    if (!Array.isArray(spans) || !spans.length) return [];
    const src = String(sentence || '');
    const lowerSrc = src.toLowerCase();
    const segments = [];
    let cursor = 0;
    let matchedAll = true;

    for (let i = 0; i < spans.length; i++) {
      const sp = spans[i];
      const text = String(sp?.text || '').trim();
      if (!text) continue;
      let idx = src.indexOf(text, cursor);
      if (idx < 0) idx = lowerSrc.indexOf(text.toLowerCase(), cursor);
      if (idx < 0) {
        matchedAll = false;
        break;
      }
      if (idx > cursor) {
        segments.push({ text: src.slice(cursor, idx), spanIndex: -1 });
      }
      segments.push({ text: src.slice(idx, idx + text.length), spanIndex: i });
      cursor = idx + text.length;
    }

    if (matchedAll && segments.length) {
      if (cursor < src.length) {
        segments.push({ text: src.slice(cursor), spanIndex: -1 });
      }
      return segments;
    }

    const isCjkLike = /[\u3040-\u30FF\u4E00-\u9FFF]/.test(src);
    const fallback = [];
    spans.forEach((sp, i) => {
      const text = String(sp?.text || '').trim();
      if (!text) return;
      if (i > 0 && !isCjkLike) fallback.push({ text: ' ', spanIndex: -1 });
      fallback.push({ text, spanIndex: i });
    });
    return fallback;
  }

  function buildGrammarHeader(opts = {}) {
    const { tone = '', level = '', showXray = false, onToggleXray = null } = opts;
    const header = createEl('div', 'lg-gr-topbar');
    const titleWrap = createEl('div', 'lg-gr-title-wrap');

    const title = createEl('span', 'lg-gr-title');
    title.append(createSvgIcon('sparkles', 13), document.createTextNode('句子精講'));
    titleWrap.appendChild(title);
    if (tone) titleWrap.appendChild(createEl('span', 'lg-gr-tone', tone));
    if (level) titleWrap.appendChild(createEl('span', 'lg-gr-level', level));

    const actions = createEl('div', 'lg-gr-top-actions');
    let xrayBtn = null;
    if (showXray && typeof onToggleXray === 'function') {
      xrayBtn = createEl('button', 'lg-gr-xray-btn', '✦ 透視主幹');
      xrayBtn.type = 'button';
      xrayBtn.title = '切換主幹透視模式（淡化修飾語、凸顯核心骨架）';
      xrayBtn.addEventListener('click', onToggleXray);
      actions.appendChild(xrayBtn);
    }

    const closeBtn = createEl('button', 'lg-icon-btn icon-only');
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', '關閉');
    closeBtn.appendChild(createSvgIcon('close', 13));
    closeBtn.addEventListener('click', closePopover);
    actions.appendChild(closeBtn);

    header.append(titleWrap, actions);
    return { header, xrayBtn };
  }

  function createMiniSpeakerCue() {
    const wrap = createEl('span', 'lg-gr-mini-spk');
    wrap.appendChild(createSvgIcon('volume', 11));
    return wrap;
  }

  function renderGrammarCardContent(sentence, g) {
    clearEl(ui.popover);
    activeGrammarStepper = null;
    if (grammarHoverTimer) {
      clearTimeout(grammarHoverTimer);
      grammarHoverTimer = null;
    }

    const langHint = getGrammarLangHint();
    const spans = Array.isArray(g.spans) ? g.spans.filter((s) => s && s.text) : [];
    const defaultCoreIdx = spans.findIndex((s) => s.type === 'core');
    let activeSpanIdx = defaultCoreIdx >= 0 ? defaultCoreIdx : 0;
    let xrayActive = false;

    const spanElementsByIndex = new Map();
    const spotlightEl = spans.length || g.coreSummary ? createEl('div', 'lg-gr-spotlight') : null;

    const hasXrayToggle = spans.length > 1 || Boolean(g.coreSummary);
    const { header, xrayBtn } = buildGrammarHeader({
      tone: g.tone || '',
      level: g.level || '',
      showXray: hasXrayToggle,
      onToggleXray: () => {
        xrayActive = !xrayActive;
        syncInteractiveState();
      }
    });
    ui.popover.appendChild(header);

    function stepSpan(delta) {
      if (spans.length <= 1) return;
      xrayActive = false;
      activeSpanIdx = (activeSpanIdx + delta + spans.length) % spans.length;
      syncInteractiveState();
    }

    if (spans.length > 1) {
      activeGrammarStepper = { step: stepSpan };
    }

    function renderSpotlightBox() {
      if (!spotlightEl) return;
      clearEl(spotlightEl);

      if (xrayActive) {
        const head = createEl('div', 'lg-gr-spot-head');
        const left = createEl('div', 'lg-gr-spot-left');
        left.append(createEl('span', 'lg-gr-dot core'), createEl('span', 'lg-gr-spot-role core', '核心主幹'));
        head.appendChild(left);
        spotlightEl.appendChild(head);

        const coreFallback = spans
          .filter((s) => s.type === 'core')
          .map((s) => s.text)
          .join(' ');
        const summaryText = g.coreSummary || coreFallback || sentence;
        spotlightEl.appendChild(createEl('div', 'lg-gr-spot-body', summaryText));
        return;
      }

      const sp = spans[Math.min(activeSpanIdx, spans.length - 1)];
      if (!sp) return;
      const roleType = sp.type === 'expr' || sp.type === 'mod' ? sp.type : 'core';
      const head = createEl('div', 'lg-gr-spot-head');
      const left = createEl('div', 'lg-gr-spot-left');

      left.append(
        createEl('span', `lg-gr-dot ${roleType}`),
        createEl('span', `lg-gr-spot-role ${roleType}`, sp.label || (roleType === 'core' ? '核心主幹' : roleType === 'expr' ? '道地片語' : '語境補充'))
      );

      const phraseText = sp.phrase || sp.text;
      const phraseBtn = createEl('button', 'lg-gr-spot-phrase');
      phraseBtn.type = 'button';
      phraseBtn.title = '點擊朗讀片語';
      phraseBtn.append(document.createTextNode(phraseText), createMiniSpeakerCue());
      phraseBtn.addEventListener('click', () => speakText(phraseText, langHint, 0.9));
      left.appendChild(phraseBtn);

      const right = createEl('div', 'lg-gr-spot-right');
      const normalizedPhrase = phraseText.toLowerCase().trim();
      const alreadySaved = savedWordsSet.has(normalizedPhrase);
      const saveBtn = createEl('button', `lg-expr-save${alreadySaved ? ' is-saved' : ''}`);
      saveBtn.type = 'button';
      const setSaveState = (saved) => {
        clearEl(saveBtn);
        saveBtn.classList.toggle('is-saved', saved);
        saveBtn.append(
          createSvgIcon(saved ? 'bookmarkCheck' : 'bookmarkPlus', 11),
          document.createTextNode(saved ? '已存' : '存卡')
        );
      };
      setSaveState(alreadySaved);
      saveBtn.addEventListener('click', async () => {
        const thumb = captureVideoThumbnail(activeVideo);
        const saveResp = await sendRuntimeMessage({
          type: 'SAVE_VOCAB',
          payload: {
            word: phraseText,
            meaning: sp.meaning || sp.detail || '',
            contextMeaning: sp.detail || sp.meaning || '',
            phonetic: '',
            sentence,
            sentenceTranslation: g.translation || translationMap.get(sentence) || '',
            sourceLang: langHint && langHint !== 'auto' ? langHint : Parser.detectTextLanguage(sentence),
            timestamp: activeVideo ? Math.floor(activeVideo.currentTime) : 0,
            thumbnail: thumb,
            videoTitle: document.title || '',
            videoUrl: window.location.href
          }
        });
        if (saveResp?.ok) {
          savedWordsSet.add(normalizedPhrase);
          if (!savedWordsMap.has(normalizedPhrase)) savedWordsMap.set(normalizedPhrase, 'new');
          setSaveState(true);
          showHudToast(`已收藏「${phraseText}」✓`);
        }
      });
      right.appendChild(saveBtn);

      if (spans.length > 1) {
        const prevBtn = createEl('button', 'lg-gr-step-btn', '‹');
        prevBtn.type = 'button';
        prevBtn.title = '上一個片段（←）';
        prevBtn.setAttribute('aria-label', '上一個片段');
        prevBtn.addEventListener('click', () => stepSpan(-1));

        const counter = createEl('span', 'lg-gr-step-count', `${activeSpanIdx + 1}/${spans.length}`);

        const nextBtn = createEl('button', 'lg-gr-step-btn', '›');
        nextBtn.type = 'button';
        nextBtn.title = '下一個片段（→）';
        nextBtn.setAttribute('aria-label', '下一個片段');
        nextBtn.addEventListener('click', () => stepSpan(1));

        right.append(prevBtn, counter, nextBtn);
      }

      head.append(left, right);
      spotlightEl.appendChild(head);

      const bodyText =
        sp.meaning && sp.detail
          ? `${sp.meaning} — ${sp.detail}`
          : sp.detail || sp.meaning || sp.text;
      spotlightEl.appendChild(createEl('div', 'lg-gr-spot-body', bodyText));
    }

    function syncInteractiveState() {
      if (xrayBtn) {
        xrayBtn.classList.toggle('active', xrayActive);
        xrayBtn.textContent = xrayActive ? '✦ 主幹透視：開' : '✦ 透視主幹';
      }
      for (const [idx, el] of spanElementsByIndex.entries()) {
        const sp = spans[idx];
        const isCore = sp?.type === 'core';
        el.classList.toggle('xray-lit', xrayActive && isCore);
        el.classList.toggle('xray-dim', xrayActive && !isCore);
        el.classList.toggle('is-active', !xrayActive && idx === activeSpanIdx);
      }
      renderSpotlightBox();
    }

    // Hero Sentence + Inline End-of-Sentence Speaker
    const hero = createEl('div', 'lg-gr-hero');
    const sentenceEl = createEl('div', 'lg-gr-sentence');
    const segments = buildSentenceSpanSegments(sentence, spans);

    if (segments.length) {
      for (const seg of segments) {
        if (seg.spanIndex < 0) {
          sentenceEl.appendChild(document.createTextNode(seg.text));
          continue;
        }
        const sp = spans[seg.spanIndex];
        const roleType = sp?.type === 'expr' || sp?.type === 'mod' ? sp.type : 'core';
        const spanEl = createEl('span', `lg-gr-span type-${roleType}`, seg.text);
        spanEl.addEventListener('mouseenter', () => {
          if (xrayActive || activeSpanIdx === seg.spanIndex) return;
          if (grammarHoverTimer) clearTimeout(grammarHoverTimer);
          grammarHoverTimer = setTimeout(() => {
            grammarHoverTimer = null;
            if (!xrayActive && activeSpanIdx !== seg.spanIndex) {
              activeSpanIdx = seg.spanIndex;
              syncInteractiveState();
            }
          }, 90);
        });
        spanEl.addEventListener('mouseleave', () => {
          if (grammarHoverTimer) {
            clearTimeout(grammarHoverTimer);
            grammarHoverTimer = null;
          }
        });
        spanEl.addEventListener('click', () => {
          if (grammarHoverTimer) {
            clearTimeout(grammarHoverTimer);
            grammarHoverTimer = null;
          }
          xrayActive = false;
          activeSpanIdx = seg.spanIndex;
          syncInteractiveState();
        });
        spanElementsByIndex.set(seg.spanIndex, spanEl);
        sentenceEl.appendChild(spanEl);
      }
    } else {
      sentenceEl.appendChild(document.createTextNode(sentence));
    }

    const inlineSpeakBtn = createEl('button', 'lg-gr-inline-speak');
    inlineSpeakBtn.type = 'button';
    inlineSpeakBtn.title = '朗讀整句';
    inlineSpeakBtn.setAttribute('aria-label', '朗讀整句');
    inlineSpeakBtn.appendChild(createSvgIcon('volume', 13));
    inlineSpeakBtn.addEventListener('click', () => speakText(sentence, langHint, 0.92));
    sentenceEl.appendChild(inlineSpeakBtn);
    hero.appendChild(sentenceEl);

    if (g.translation) {
      hero.appendChild(createEl('div', 'lg-gr-trans', g.translation));
    }
    ui.popover.appendChild(hero);

    if (spotlightEl) {
      ui.popover.appendChild(spotlightEl);
      syncInteractiveState();
    }

    // Editorial Left-Column Rows with Color-Coded Front Labels
    const rowsWrap = createEl('div', 'lg-gr-rows');
    let hasRows = false;

    if (g.coachTip) {
      const row = createEl('div', 'lg-gr-row');
      row.append(createEl('div', 'lg-gr-row-label sky', '語感'), createEl('div', 'lg-gr-row-body', g.coachTip));
      rowsWrap.appendChild(row);
      hasRows = true;
    }

    const paraphrases = Array.isArray(g.paraphrases) ? g.paraphrases.filter((p) => p && p.text) : [];
    if (paraphrases.length) {
      const row = createEl('div', 'lg-gr-row');
      const list = createEl('div', 'lg-gr-list');
      for (const p of paraphrases) {
        const item = createEl('div', 'lg-gr-para-item');
        if (p.tag) item.appendChild(createEl('span', 'lg-gr-para-tag', p.tag));
        const btn = createEl('button', 'lg-gr-click-line');
        btn.type = 'button';
        btn.title = '點擊朗讀';
        btn.append(document.createTextNode(p.text), createMiniSpeakerCue());
        btn.addEventListener('click', () => speakText(p.text, langHint, 0.92));
        item.appendChild(btn);
        list.appendChild(item);
      }
      row.append(createEl('div', 'lg-gr-row-label violet', '換句說'), list);
      rowsWrap.appendChild(row);
      hasRows = true;
    }

    const speakAlong = Array.isArray(g.speakAlong) ? g.speakAlong.filter((ex) => ex && ex.orig) : [];
    if (speakAlong.length) {
      const row = createEl('div', 'lg-gr-row');
      const list = createEl('div', 'lg-gr-list');
      for (const ex of speakAlong) {
        const btn = createEl('button', 'lg-gr-speak-item');
        btn.type = 'button';
        btn.title = '點擊跟讀發音';
        const origLine = createEl('span', 'lg-gr-speak-orig');
        origLine.append(document.createTextNode(ex.orig), createMiniSpeakerCue());
        btn.appendChild(origLine);
        if (ex.trans) btn.appendChild(createEl('span', 'lg-gr-speak-trans', ex.trans));
        btn.addEventListener('click', () => speakText(ex.orig, langHint, 0.92));
        list.appendChild(btn);
      }
      row.append(createEl('div', 'lg-gr-row-label amber', '直接用'), list);
      rowsWrap.appendChild(row);
      hasRows = true;
    }

    const jpTokens =
      g.isJapanese && Array.isArray(g.wordByWord) ? g.wordByWord.filter((w) => w && w.word) : [];
    if (jpTokens.length) {
      const row = createEl('div', 'lg-gr-row align-top');
      const flow = createEl('div', 'lg-jp-inline-flow');
      for (const tok of jpTokens) {
        const isParticle = /助|接|particle/i.test(tok.pos || '');
        const chip = createEl('button', `lg-jp-token${isParticle ? ' is-particle' : ''}`);
        chip.type = 'button';
        chip.title = '點擊朗讀此詞';
        const readingEl = createEl(
          'span',
          'lg-jp-token-reading',
          tok.reading && tok.reading !== tok.word ? tok.reading : '\u00A0'
        );
        chip.append(readingEl, createEl('span', 'lg-jp-token-word', tok.word));
        if (tok.pos || tok.meaning) {
          const meta = createEl('span', 'lg-jp-token-meta');
          if (tok.pos) meta.appendChild(createEl('span', 'lg-jp-token-pos', tok.pos));
          if (tok.meaning) meta.appendChild(document.createTextNode(tok.meaning));
          chip.appendChild(meta);
        }
        chip.addEventListener('click', () => speakText(tok.word, 'ja', 0.88));
        flow.appendChild(chip);
      }
      row.append(createEl('div', 'lg-gr-row-label emerald', '逐詞'), flow);
      rowsWrap.appendChild(row);
      hasRows = true;
    }

    if (hasRows) {
      ui.popover.appendChild(rowsWrap);
    }

    const hasDetailedContent =
      Boolean(spans.length) || hasRows || Boolean(g.coreSummary);
    if (g.aiPowered && !hasDetailedContent) {
      const diagBox = createEl('div', 'lg-gr-free-card');
      const isLegacySw = g.schemaVersion !== 2;
      const msg = isLegacySw
        ? '偵測到擴充背景程式仍為舊版格式，請到瀏覽器「擴充功能管理頁」對 CueTap 點一次「重新載入 ↻」，再按 F5 重整影片頁即可看到完整精講內容。'
        : 'AI 本次僅回傳了譯文、略過了詳細拆解欄位，請點下方重試或於側欄切換模型（建議 Groq openai/gpt-oss-20b 或 Gemini Flash）。';
      diagBox.appendChild(createEl('div', '', msg));
      const retryBtn = createEl('button', 'lg-expr-save', '↻ 重新解析');
      retryBtn.type = 'button';
      retryBtn.style.marginTop = '8px';
      retryBtn.addEventListener('click', () => openGrammarPopover(sentence, { bypassCache: true }));
      diagBox.appendChild(retryBtn);
      ui.popover.appendChild(diagBox);
    } else if (!g.aiPowered && g.freeHint) {
      ui.popover.appendChild(createEl('div', 'lg-gr-free-card', g.freeHint));
    }
  }

  async function openGrammarPopover(sentence, opts = {}) {
    if (!ui?.popover) return;
    const reqSeq = ++popoverReqSeq;
    if (ui.moreMenu) {
      ui.moreMenu.classList.add('hidden');
      ui.moreBtn?.classList.remove('active');
    }
    pauseVideoForPopover({ force: true });
    ui.popover.classList.remove('hidden');
    ui.popover.classList.add('is-grammar');
    ui.popover.dataset.grammarSentence = sentence;
    ui.grammarBtn?.classList.add('active');
    ui.container.classList.add('pinned-bar');

    const langHint = getGrammarLangHint();
    const cacheKey = `${settings.aiProvider || 'free'}|${langHint}|${settings.targetLang || 'zh-TW'}|${sentence}`;
    if (opts.bypassCache) {
      grammarCache.delete(cacheKey);
    }
    const cached = grammarCache.get(cacheKey);
    if (cached) {
      renderGrammarCardContent(sentence, cached);
      return;
    }

    clearEl(ui.popover);
    activeGrammarStepper = null;
    const { header: loadingHeader } = buildGrammarHeader();
    const loadingHero = createEl('div', 'lg-gr-hero');
    const loadingSent = createEl('div', 'lg-gr-sentence', sentence);
    const loadingSpk = createEl('button', 'lg-gr-inline-speak');
    loadingSpk.type = 'button';
    loadingSpk.title = '朗讀整句';
    loadingSpk.setAttribute('aria-label', '朗讀整句');
    loadingSpk.appendChild(createSvgIcon('volume', 13));
    loadingSpk.addEventListener('click', () => speakText(sentence, langHint, 0.92));
    loadingSent.appendChild(loadingSpk);
    loadingHero.appendChild(loadingSent);
    ui.popover.append(loadingHeader, loadingHero, createSkeletonLoader());

    const resp = await sendRuntimeMessage({
      type: 'ANALYZE_GRAMMAR',
      payload: { sentence, sourceLang: langHint }
    });

    if (reqSeq !== popoverReqSeq || ui.popover.classList.contains('hidden')) return;

    if (!resp?.ok || !resp.result || resp.result.error) {
      clearEl(ui.popover);
      const { header: errHeader } = buildGrammarHeader();
      const errBox = createEl('div', 'lg-gr-free-card');
      errBox.appendChild(createEl('div', '', resp?.result?.error || resp?.error || '句子解析失敗'));
      const retryBtn = createEl('button', 'lg-expr-save', '↻ 重新解析');
      retryBtn.type = 'button';
      retryBtn.style.marginTop = '8px';
      retryBtn.addEventListener('click', () => openGrammarPopover(sentence, { bypassCache: true }));
      errBox.appendChild(retryBtn);
      ui.popover.append(errHeader, loadingHero, errBox);
      return;
    }

    const r = resp.result;
    const isRichV2 =
      r.aiPowered &&
      r.schemaVersion === 2 &&
      (Boolean(r.spans?.length) || Boolean(r.coachTip) || Boolean(r.paraphrases?.length) || Boolean(r.speakAlong?.length));
    if (isRichV2) {
      grammarCache.set(cacheKey, r);
      if (grammarCache.size > 60) {
        const oldest = grammarCache.keys().next().value;
        grammarCache.delete(oldest);
      }
    }
    renderGrammarCardContent(sentence, r);
  }

  // --- Download Bilingual Subtitles ---

  function downloadBilingualSubtitle(format = 'srt') {
    const cues = getActiveCues();
    if (!cues.length) return;
    const content = Parser.exportSubtitles(cues, translationMap, format, { offsetSec, syncRate });
    const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const safeTitle = (document.title || 'cuetap-subtitles')
      .replace(/[\\/:*?"<>|]/g, '_')
      .slice(0, 60);
    a.href = url;
    a.download = `${safeTitle}-bilingual.${format}`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // --- Keyboard Shortcuts (A / S / D / E / R / Esc) ---

  function resolveShortcutKey(e) {
    const raw = typeof e.key === 'string' ? e.key.toLowerCase() : '';
    if (/^[a-z]$/.test(raw)) return raw;
    // Support CJK / Zhuyin (Bopomofo) IME left active while focus is on the video player
    const codeMap = {
      KeyA: 'a',
      KeyS: 's',
      KeyD: 'd',
      KeyR: 'r',
      KeyE: 'e'
    };
    return codeMap[e.code] || '';
  }

  function getRecentShortcutJumpIndex() {
    if (!lastShortcutJump || !activeVideo) return -1;
    if (Date.now() - lastShortcutJump.at > 700) {
      lastShortcutJump = null;
      return -1;
    }
    if (Math.abs(activeVideo.currentTime - lastShortcutJump.targetVideoTime) > 2.5) {
      lastShortcutJump = null;
      return -1;
    }
    return lastShortcutJump.index;
  }

  document.addEventListener(
    'keydown',
    (e) => {
      if (
        (e.key === 'ArrowLeft' || e.key === 'ArrowRight') &&
        !e.ctrlKey &&
        !e.metaKey &&
        !e.altKey &&
        activeGrammarStepper &&
        ui?.popover &&
        !ui.popover.classList.contains('hidden') &&
        ui.popover.classList.contains('is-grammar')
      ) {
        const tag = String(e.target?.tagName || '').toLowerCase();
        if (tag !== 'input' && tag !== 'textarea' && !e.target?.isContentEditable) {
          e.preventDefault();
          e.stopPropagation();
          activeGrammarStepper.step(e.key === 'ArrowLeft' ? -1 : 1);
          return;
        }
      }
      if (e.key === 'Escape') {
        if (ui?.popover && !ui.popover.classList.contains('hidden')) {
          e.preventDefault();
          e.stopPropagation();
          closePopover();
          return;
        }
        if (ui?.moreMenu && !ui.moreMenu.classList.contains('hidden')) {
          e.preventDefault();
          e.stopPropagation();
          ui.moreMenu.classList.add('hidden');
          ui.moreBtn?.classList.remove('active');
          ui.container.classList.remove('pinned-bar');
          ui.container.classList.remove('bar-visible');
          return;
        }
        if (isWebFullscreen) {
          e.preventDefault();
          e.stopPropagation();
          if (window === window.top && !activeVideo) {
            isWebFullscreen = false;
            clearWebFullscreenInDocument();
            sendRuntimeMessage({ type: 'TOGGLE_WEB_FULLSCREEN', active: false });
          } else {
            toggleWebFullscreen(false);
          }
          return;
        }
      }

      if (e.code === 'Space' || e.code === 'KeyK') {
        autoPauseGuardUntil = 0;
      }

      if (siteDisabled || !settings.enabled || !settings.shortcutsEnabled || !activeVideo) return;
      if (e.ctrlKey || e.metaKey || e.altKey || e.shiftKey) return;
      if (isEditableEvent(e)) return;

      const key = resolveShortcutKey(e);
      if (!key) return;
      const cues = getActiveCues();

      if (key === 'e') {
        if (e.repeat) return;
        e.preventDefault();
        e.stopPropagation();
        e.stopImmediatePropagation();
        cycleSubtitleDisplayMode();
        return;
      }

      if (!cues.length) return;

      const actionMap = { a: 'prev', d: 'next', s: 'slow', r: 'replay' };
      const action = actionMap[key];
      if (!action) return;
      if (e.repeat && (action === 'replay' || action === 'slow')) {
        e.preventDefault();
        e.stopPropagation();
        return;
      }

      e.preventDefault();
      e.stopPropagation();
      e.stopImmediatePropagation();

      const targetIdx = Parser.resolveShortcutCueTarget(cues, activeVideo.currentTime, action, {
        offsetSec,
        syncRate,
        recentJumpIndex: getRecentShortcutJumpIndex()
      });
      if (targetIdx < 0 || !cues[targetIdx]) return;

      jumpToCue(targetIdx, action === 'slow');
      if (action === 'prev') {
        showHudToast('上一句');
      } else if (action === 'next') {
        showHudToast('下一句');
      } else if (action === 'slow') {
        showHudToast(`${settings.slowPlaybackRate || 0.72}x 慢速重播`);
      } else {
        showHudToast('重播本句');
      }
    },
    true
  );

  function jumpToCue(index, slow) {
    const cues = getActiveCues();
    if (!activeVideo || !cues[index]) return;
    const cue = cues[index];
    const startPad = Math.min(0.02, Math.max(0, (cue.end - cue.start) * 0.2));
    const targetVideoTime = Math.max(0, cueToVideoTime(cue.start) + startPad);

    lastAutoPausedCueIdx = -1;
    if (slow) {
      if (slowReplayTargetEnd == null) {
        normalPlaybackRateBeforeSlow = activeVideo.playbackRate || 1;
      }
      activeVideo.playbackRate = settings.slowPlaybackRate || 0.72;
      slowReplayTargetStart = targetVideoTime;
      slowReplayTargetEnd = cueToVideoTime(cue.end);
    } else if (slowReplayTargetEnd != null) {
      activeVideo.playbackRate = normalPlaybackRateBeforeSlow || 1;
      slowReplayTargetStart = null;
      slowReplayTargetEnd = null;
    }

    lastCueIndex = index;
    lastShortcutJump = { index, targetVideoTime, at: Date.now() };
    activeVideo.currentTime = targetVideoTime;
    translateUrgentLine(cue.text);
    pretranslateWindow(index, true);
    renderCurrentSubtitle(true);
    if (activeVideo.paused) {
      activeVideo.play().catch(() => {});
    }
  }

  // --- Transcript Sync to Side Panel ---

  function scheduleTranscriptSync() {
    if (transcriptSyncTimer) clearTimeout(transcriptSyncTimer);
    transcriptSyncTimer = setTimeout(() => {
      transcriptSyncTimer = null;
      const track = getActiveTrack();
      if (!track || !track.cues.length) return;
      const payloadCues = track.cues.map((c) => ({
        start: c.start,
        end: c.end,
        text: c.text,
        translation: translationMap.get(c.text) || ''
      }));
      sendRuntimeMessage({
        type: 'UPDATE_TRANSCRIPT',
        payload: {
          videoTitle: document.title || '',
          videoUrl: window.location.href,
          source: track.source,
          trackLabel: track.displayLabel || formatFriendlyTrackLabel(track, 0),
          cues: payloadCues,
          activeIndex: lastCueIndex,
          offsetSec,
          syncRate
        }
      });
    }, 900);
  }

  // --- Context-Menu Selection Toast (Any Webpage) ---

  function showSelectionToast(word, lookup) {
    if (window !== window.top) return;
    const existing = document.getElementById('cuetap-selection-toast');
    if (existing) existing.remove();

    const host = document.createElement('div');
    host.id = 'cuetap-selection-toast';
    host.style.cssText = 'position:fixed;bottom:24px;right:24px;z-index:2147483647;';
    const root = host.attachShadow({ mode: 'open' });

    const style = document.createElement('style');
    style.textContent = `
      .toast {
        font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", "Noto Sans TC", sans-serif;
        width: 340px;
        background: linear-gradient(155deg, rgba(20, 26, 41, 0.82) 0%, rgba(12, 16, 26, 0.78) 100%);
        backdrop-filter: blur(24px) saturate(170%);
        -webkit-backdrop-filter: blur(24px) saturate(170%);
        color: #f8fafc;
        border: 1px solid rgba(255, 255, 255, 0.16);
        border-radius: 18px;
        padding: 15px 17px;
        box-shadow: 0 18px 46px rgba(0, 0, 0, 0.48), inset 0 1px 0 rgba(255, 255, 255, 0.14);
      }
      .top { display:flex; justify-content:space-between; align-items:center; gap:8px; margin-bottom:6px; }
      .word { font-size:17px; font-weight:700; color:#fff; }
      .meaning { font-size:15px; font-weight:600; color:#93c5fd; margin-bottom:6px; }
      .note { font-size:12.5px; color:rgba(241, 245, 249, 0.85); margin-bottom:10px; line-height:1.45; }
      .btns { display:flex; gap:6px; }
      button {
        display: inline-flex; align-items: center; justify-content: center; gap: 5px;
        height: 28px; padding: 0 10px; border-radius: 999px; font-size: 11.5px; font-weight: 500;
        cursor: pointer; white-space: nowrap;
        border: 1px solid rgba(255, 255, 255, 0.16);
        background: rgba(255, 255, 255, 0.08); color: #f1f5f9;
      }
      button:hover { background: rgba(255, 255, 255, 0.16); }
      button.icon-btn { width: 28px; padding: 0; }
      button.save {
        background: rgba(66, 133, 244, 0.24);
        border-color: rgba(138, 180, 248, 0.5);
        color: #d2e3fc;
        font-weight: 600;
      }
      button.save.saved {
        background: rgba(52, 168, 83, 0.24);
        border-color: rgba(134, 239, 172, 0.45);
        color: #bbf7d0;
      }
    `;
    root.appendChild(style);

    const card = createEl('div', 'toast');
    const top = createEl('div', 'top');
    top.appendChild(createEl('span', 'word', word));
    const close = createEl('button', 'icon-btn');
    close.type = 'button';
    close.setAttribute('aria-label', '關閉');
    close.appendChild(createSvgIcon('close', 13));
    close.addEventListener('click', () => host.remove());
    top.appendChild(close);

    card.appendChild(top);
    card.appendChild(createEl('div', 'meaning', lookup?.contextMeaning || '無法取得翻譯'));
    if (lookup?.note) card.appendChild(createEl('div', 'note', lookup.note));

    const btns = createEl('div', 'btns');
    const speak = createEl('button', '');
    speak.type = 'button';
    speak.appendChild(createSvgIcon('volume', 13));
    speak.appendChild(createEl('span', '', '朗讀'));
    speak.addEventListener('click', () => speakText(word, lookup?.detectedLang));

    const save = createEl('button', 'save');
    save.type = 'button';
    save.appendChild(createSvgIcon('bookmarkPlus', 13));
    save.appendChild(createEl('span', '', '存到單字卡'));
    save.addEventListener('click', async () => {
      const r = await sendRuntimeMessage({
        type: 'SAVE_VOCAB',
        payload: {
          word,
          meaning: lookup?.contextMeaning || '',
          phonetic: lookup?.phonetic || '',
          sentence: word,
          videoTitle: document.title || '',
          videoUrl: window.location.href
        }
      });
      if (r?.ok) {
        clearEl(save);
        save.classList.add('saved');
        save.appendChild(createSvgIcon('bookmarkCheck', 13));
        save.appendChild(createEl('span', '', '已儲存'));
      }
    });

    btns.append(speak, save);
    card.appendChild(btns);
    root.appendChild(card);
    document.body.appendChild(host);

    setTimeout(() => {
      if (host.isConnected) host.remove();
    }, 12000);
  }

  function applyWordLevels(words, wordLevels) {
    savedWordsSet = new Set(Array.isArray(words) ? words : []);
    savedWordsMap.clear();
    if (wordLevels && typeof wordLevels === 'object') {
      for (const [w, lvl] of Object.entries(wordLevels)) {
        savedWordsMap.set(w, lvl);
      }
    }
    for (const w of savedWordsSet) {
      if (!savedWordsMap.has(w)) savedWordsMap.set(w, 'new');
    }
  }

  function teardownOverlayForDisabledSite() {
    if (domSubtitleObserver) {
      domSubtitleObserver.disconnect();
      domSubtitleObserver = null;
    }
    if (activeVideo && activeVideo.textTracks) {
      for (let i = 0; i < activeVideo.textTracks.length; i++) {
        const tt = activeVideo.textTracks[i];
        if (hiddenByCueTapTracks.has(tt)) {
          try {
            tt.mode = 'showing';
          } catch {
            // Ignore
          }
          hiddenByCueTapTracks.delete(tt);
        }
      }
    }
    clearDetectedNativeCaptionAttrs(true);
    const nativeStyle = document.getElementById(NATIVE_HIDE_STYLE_ID);
    if (nativeStyle) nativeStyle.remove();
    if (isWebFullscreen) {
      isWebFullscreen = false;
      clearWebFullscreenInDocument();
    }
    if (shadowHost && shadowHost.isConnected) {
      shadowHost.remove();
    }
    translationQueue.clear();
    clearTimeout(seekPretranslateTimer);
    seekPretranslateTimer = null;
    clearTimeout(urgentRetryTimer);
    urgentRetryTimer = null;
    domFallbackText = '';
    activeVideo = null;
    lastCueIndex = -1;
  }

  // --- Chrome Runtime Messages ---

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || !message.type) return;

    if (message.type === 'SHOW_SELECTION_TOAST' && message.payload) {
      showSelectionToast(message.payload.word, message.payload.lookup);
      return;
    }

    if (message.type === 'WEB_FULLSCREEN_TOKEN' && message.token) {
      registerAuthorizedWebFsToken(message.token, message.active);
      return;
    }

    if (message.type === 'SETTINGS_CHANGED' && message.settings) {
      const targetChanged = message.settings.targetLang !== settings.targetLang;
      const sourceChanged = message.settings.sourceLang !== settings.sourceLang;
      const aiChanged =
        message.settings.aiProvider !== settings.aiProvider ||
        message.settings.geminiModel !== settings.geminiModel ||
        message.settings.groqModel !== settings.groqModel ||
        message.settings.openaiModel !== settings.openaiModel ||
        sourceChanged;
      const wasDisabled = siteDisabled;
      settings = { ...DEFAULT_SETTINGS, ...message.settings };
      siteDisabled = isCurrentSiteDisabled(settings.disabledSites);

      if (siteDisabled) {
        teardownOverlayForDisabledSite();
        return;
      }

      if ((wasDisabled && !siteDisabled) || sourceChanged || targetChanged) {
        window.dispatchEvent(
          new CustomEvent(EVENT_READY, {
            detail: JSON.stringify({
              enabled: Boolean(settings.enabled),
              sourceLang: settings.sourceLang || 'auto',
              targetLang: settings.targetLang || 'zh-TW'
            })
          })
        );
        if (wasDisabled && !siteDisabled) {
          scanForVideos();
        }
      }

      if (aiChanged) {
        grammarCache.clear();
      }
      if (targetChanged || sourceChanged) {
        translationMap.clear();
        transFailState.clear();
        translationQueue.clear();
        urgentInFlight.clear();
        clearTimeout(seekPretranslateTimer);
        seekPretranslateTimer = null;
        clearTimeout(urgentRetryTimer);
        urgentRetryTimer = null;
        glossCache.clear();
        grammarCache.clear();
        pretranslateWindow(Math.max(0, lastCueIndex));
      }
      applyOverlaySettings();
      renderCurrentSubtitle(true);
      return;
    }

    if (siteDisabled) return;

    if (message.type === 'VOCAB_UPDATED' && Array.isArray(message.words)) {
      applyWordLevels(message.words, message.wordLevels);
      renderCurrentSubtitle(true);
      return;
    }

    if (message.type === 'APPLY_WEB_FULLSCREEN' && !message.active) {
      isWebFullscreen = false;
      updateWebFsButtonUI();
      clearWebFullscreenInDocument();
      return;
    }

    if (message.type === 'AUTO_SYNC_STATUS') {
      if (activeVideo) {
        setAutoSyncButtonState(message.state || 'idle', message.durationSec);
        if (message.state === 'analyzing') {
          showHudToast('正在比對語音與字幕時間軸…');
        }
      }
      return;
    }

    if (message.type === 'PING_VIDEO_FRAME') {
      if (!activeVideo || !activeVideo.isConnected) {
        scanForVideos();
      }
      if (activeVideo) {
        registerVideoFrameWithBackend();
      }
      return;
    }

    if (message.type === 'GET_FRAME_STATUS') {
      if (!activeVideo || !activeVideo.isConnected) {
        scanForVideos();
      }
      if (activeVideo) {
        const currentTrack = getActiveTrack();
        sendResponse({
          hasVideo: true,
          trackCount: tracksMap.size,
          activeTrackLabel: currentTrack
            ? currentTrack.displayLabel || formatFriendlyTrackLabel(currentTrack, 0)
            : domFallbackText
              ? '畫面字幕偵測'
              : '尚未偵測到字幕',
          cueCount: getActiveCues().length,
          currentTime: formatClock(activeVideo.currentTime),
          offsetSec,
          syncRate
        });
      }
      return;
    }

    if (message.type === 'GET_SYNC_CONTEXT') {
      if (activeVideo) {
        const currentTrack = getActiveTrack();
        const cues = getActiveCues();
        sendResponse({
          hasVideo: true,
          paused: Boolean(activeVideo.paused),
          muted: Boolean(activeVideo.muted),
          volume: typeof activeVideo.volume === 'number' ? activeVideo.volume : 1,
          currentTime: Number(activeVideo.currentTime) || 0,
          wallNow: Date.now(),
          playbackRate: Number(activeVideo.playbackRate) || 1,
          offsetSec,
          syncRate,
          lang: currentTrack?.lang || 'auto',
          cues: cues.map((c) => ({ start: c.start, end: c.end, text: c.text }))
        });
      }
      return;
    }

    if (message.type === 'CAPTURE_VIDEO_AUDIO_FALLBACK') {
      if (activeVideo) {
        captureVideoAudioFallback(message)
          .then((res) => sendResponse(res))
          .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
        return true;
      }
      return;
    }

    if (message.type === 'VIDEO_COMMAND' && activeVideo) {
      const { command, value } = message;
      if (command === 'SEEK_TIME' && typeof value === 'number') {
        activeVideo.currentTime = Math.max(0, cueToVideoTime(value) + 0.02);
        if (activeVideo.paused) activeVideo.play().catch(() => {});
        sendResponse({ ok: true });
      } else if (command === 'DOWNLOAD_SUBS') {
        downloadBilingualSubtitle(value || 'srt');
        sendResponse({ ok: true });
      } else if (command === 'ADJUST_OFFSET' && typeof value === 'number') {
        adjustOffset(value);
        sendResponse({ ok: true, offsetSec, syncRate });
      } else if (command === 'SET_SYNC_STATE' && value && typeof value === 'object') {
        const applied = applySyncStateFromBackend(value);
        sendResponse({ ok: true, offsetSec, syncRate, anchors: syncAnchors, ...(applied || {}) });
      } else if (command === 'ALIGN_TO_CUE' && typeof value === 'number') {
        const res = applyCueAlignmentAnchor(value);
        sendResponse({ ok: Boolean(res), ...(res || {}) });
      } else if (command === 'RESET_SYNC') {
        resetSyncState();
        showHudToast('時間軸已重設 0.0s');
        sendResponse({ ok: true, offsetSec: 0, syncRate: 1 });
      } else if (command === 'REFRESH_ACTIVE_CUE') {
        const cues = getActiveCues();
        if (cues.length) {
          const t = activeVideo.currentTime;
          const idx = Parser.findActiveCueIndex(cues, t, offsetSec, syncRate);
          const displayIdx = idx >= 0 ? idx : Parser.findNearestCueIndex(cues, t, offsetSec, syncRate);
          lastCueIndex = idx;
          sendResponse({ ok: true, activeIndex: idx, displayIndex: displayIdx, offsetSec, syncRate });
        } else {
          sendResponse({ ok: false });
        }
      } else if (command === 'LOOKUP_GRAMMAR') {
        const text = getCurrentOriginalText();
        if (text) openGrammarPopover(text);
        sendResponse({ ok: true });
      }
    }
  });

  // --- Fullscreen & Video Watchdog ---

  function handleFullscreenChange() {
    if (siteDisabled) return;
    if (activeVideo) {
      ensureOverlayMounted(activeVideo);
    }
  }
  document.addEventListener('fullscreenchange', handleFullscreenChange);
  document.addEventListener('webkitfullscreenchange', handleFullscreenChange);

  function scanForVideos() {
    if (siteDisabled) return;
    const best = findBestVideo();
    if (best) {
      bindVideo(best);
      ensureOverlayMounted(best);
      scanVideoTracks(best);
    }
  }

  async function init() {
    const [settingsResp, vocabResp] = await Promise.all([
      sendRuntimeMessage({ type: 'GET_SETTINGS' }),
      sendRuntimeMessage({ type: 'GET_VOCAB' }),
      restoreSavedVideoSync()
    ]);

    if (settingsResp?.topHost) {
      topSiteHost = settingsResp.topHost;
    }
    if (settingsResp?.ok && settingsResp.settings) {
      settings = { ...DEFAULT_SETTINGS, ...settingsResp.settings };
    }
    siteDisabled = isCurrentSiteDisabled(settings.disabledSites);

    if (vocabResp?.ok) {
      const words = Array.isArray(vocabResp.words)
        ? vocabResp.words
        : Array.isArray(vocabResp.vocab)
          ? vocabResp.vocab.map((c) => c.normalizedWord)
          : [];
      applyWordLevels(words, vocabResp.wordLevels);
    }

    let videoScanTimer = null;
    const scheduleVideoScan = (scanTracksOnly) => {
      if (siteDisabled || videoScanTimer) return;
      videoScanTimer = setTimeout(() => {
        videoScanTimer = null;
        if (siteDisabled || document.hidden) return;
        if (!activeVideo || !activeVideo.isConnected) {
          activeVideo = null;
          scanForVideos();
        } else if (scanTracksOnly) {
          scanVideoTracks(activeVideo);
        }
      }, 350);
    };

    videoObserver = new MutationObserver((mutations) => {
      if (siteDisabled || document.hidden) return;
      if (!activeVideo || !activeVideo.isConnected) {
        for (const m of mutations) {
          if (m.addedNodes && m.addedNodes.length) {
            scheduleVideoScan(false);
            return;
          }
        }
        return;
      }
      // Once bound to an active video, only rescan tracks when a <track> or <video> node changes
      for (const m of mutations) {
        if (!m.addedNodes || !m.addedNodes.length) continue;
        for (const n of m.addedNodes) {
          if (n.nodeType !== 1) continue;
          const tag = n.tagName;
          if (tag === 'TRACK' || tag === 'VIDEO' || (n.querySelector && n.querySelector('video, track'))) {
            scheduleVideoScan(true);
            return;
          }
        }
      }
    });
    videoObserver.observe(document.documentElement, { childList: true, subtree: true });

    // Periodic lightweight check for dynamically sized videos (skips when tab is hidden or site is filtered)
    setInterval(() => {
      if (siteDisabled || document.hidden) return;
      if (!activeVideo || !activeVideo.isConnected) {
        scanForVideos();
      } else if (tracksMap.size === 0) {
        scanVideoTracks(activeVideo);
      }
    }, 3500);

    if (siteDisabled) {
      teardownOverlayForDisabledSite();
      return;
    }

    // Request buffered subtitles captured by MAIN-world page-bridge before document_idle
    window.dispatchEvent(
      new CustomEvent(EVENT_READY, {
        detail: JSON.stringify({
          enabled: Boolean(settings.enabled),
          sourceLang: settings.sourceLang || 'auto',
          targetLang: settings.targetLang || 'zh-TW'
        })
      })
    );
    scanForVideos();
  }

  init();
})();
