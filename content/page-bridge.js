(function () {
  'use strict';

  if (window.__CUETAP_BRIDGE_INSTALLED__) return;
  window.__CUETAP_BRIDGE_INSTALLED__ = true;

  const EVENT_OUT = '__cuetap_bridge__';
  const EVENT_READY = '__cuetap_ready__';
  const EVENT_RESET = '__cuetap_reset__';
  const MAX_BUFFER = 30;
  const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
  const buffer = [];
  const seenUrls = new Set();
  const seenPerfUrls = new Set();

  window.addEventListener(EVENT_RESET, () => {
    buffer.length = 0;
    seenUrls.clear();
    seenPerfUrls.clear();
  });

  function emit(msg) {
    try {
      const serialized = JSON.stringify(msg);
      if (buffer.length >= MAX_BUFFER) buffer.shift();
      buffer.push(serialized);
      window.dispatchEvent(new CustomEvent(EVENT_OUT, { detail: serialized }));
    } catch {
      // Ignore serialization errors
    }
  }

  let cueTapReadyPrefs = { enabled: false, sourceLang: 'auto', targetLang: 'zh-TW' };
  const capturedTimedTextVideos = new Set();
  const capturedYtLangByVideo = new Map();
  const autoActivatedYtVideos = new Set();
  const autoSwitchedYtVideos = new Set();
  const lastYtPotByVideo = new Map();
  const cachedPayloadByYtVideo = new Map(); // videoId -> { url, label, sourceType, text }

  window.addEventListener(EVENT_READY, (ev) => {
    const prevSourceLang = cueTapReadyPrefs.sourceLang;
    try {
      const detail = typeof ev?.detail === 'string' ? JSON.parse(ev.detail) : ev?.detail;
      if (detail && typeof detail === 'object') {
        cueTapReadyPrefs = {
          enabled: detail.enabled !== false,
          sourceLang: detail.sourceLang || 'auto',
          targetLang: detail.targetLang || 'zh-TW'
        };
      } else {
        cueTapReadyPrefs.enabled = true;
      }
    } catch {
      cueTapReadyPrefs.enabled = true;
    }

    if (prevSourceLang !== cueTapReadyPrefs.sourceLang) {
      const curVid = getCurrentYouTubeVideoId();
      if (curVid) {
        autoSwitchedYtVideos.delete(curVid);
        capturedYtLangByVideo.delete(curVid);
      }
    }

    for (const serialized of buffer) {
      try {
        window.dispatchEvent(new CustomEvent(EVENT_OUT, { detail: serialized }));
      } catch {
        // Ignore
      }
    }
    scanYouTubePlayerResponse();
    if (cueTapReadyPrefs.enabled) {
      scheduleYouTubeCaptionActivation();
    }
  });

  const SUBTITLE_URL_RE =
    /(\/api\/timedtext|\.(vtt|srt|ass|ssa|ttml|dfxp)(\?|#|$)|subtitles?|captions?|\/subs\/|opensubtitles|wyzie|subdl|tracks?\/.*\.(vtt|srt|txt))/i;
  const THUMBNAIL_VTT_URL_RE =
    /(?:^|[\/_.-])(thumbs?|thumbnails?|storyboards?|sprites?|trickplay|bif|previews?|chapters?)(?:[\/_.-]|\d|$)/i;
  const EXPLICIT_SUB_URL_RE = /(?:subtitles?|captions?|\/subs?\/|timedtext)/i;
  const IGNORE_MEDIA_RE =
    /\.(mp4|m4s|m4v|m4a|ts|webm|mkv|avi|mov|mp3|aac|ogg|jpg|jpeg|png|gif|webp|avif|svg|woff2?|ttf|otf|css|js|wasm)(\?|#|$)/i;

  function isThumbnailVttUrl(url) {
    const s = String(url || '');
    if (!s) return false;
    return THUMBNAIL_VTT_URL_RE.test(s) && !EXPLICIT_SUB_URL_RE.test(s);
  }

  function stripXssiPrefix(text) {
    return String(text || '')
      .replace(/^\uFEFF/, '')
      .replace(/^\)\]\}'\s*/, '')
      .trimStart();
  }

  function looksLikeThumbnailSpriteVtt(head) {
    if (/#xywh\s*=\s*\d+\s*,\s*\d+/i.test(head)) return true;
    const imgLines = head.match(/^(?:https?:\/\/|\/\/|\/|\.{1,2}\/)?[^\s"'<>]+\.(?:jpe?g|png|webp|gif|avif)(?:[?#][^\s]*)?$/gim);
    if (imgLines && imgLines.length >= 2) return true;
    return false;
  }

  function looksLikeSubtitleText(text) {
    if (!text || text.length < 12 || text.length > MAX_PAYLOAD_BYTES) return false;
    const cleaned = stripXssiPrefix(text);
    const head = cleaned.slice(0, 2000);
    if (looksLikeThumbnailSpriteVtt(head)) return false;
    if (head.startsWith('WEBVTT')) return true;
    if (/\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}/.test(head)) {
      return true;
    }
    if (head.includes('[Script Info]') && cleaned.includes('Dialogue:')) return true;
    if (
      head.startsWith('<') &&
      (head.includes('<transcript') ||
        head.includes('<timedtext') ||
        head.includes('<tt') ||
        head.includes('<text '))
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

  function capSetOrMap(col, maxSize = 60) {
    if (col.size <= maxSize) return;
    const oldest = col.keys().next().value;
    if (oldest !== undefined) col.delete(oldest);
  }

  function recordYouTubePotFromUrl(url) {
    try {
      if (!url || !url.includes('/api/timedtext')) return;
      const u = new URL(url, window.location.href);
      const vid = u.searchParams.get('v') || '';
      const pot = u.searchParams.get('pot') || '';
      const potc = u.searchParams.get('potc') || '';
      if (vid && pot) {
        lastYtPotByVideo.set(vid, { pot, potc });
        capSetOrMap(lastYtPotByVideo, 50);
      }
    } catch {
      // Ignore
    }
  }

  function guessLabelFromUrl(url) {
    try {
      const u = new URL(url, window.location.href);
      const lang = u.searchParams.get('lang') || u.searchParams.get('tlang') || u.searchParams.get('srclang');
      if (lang) return lang.toUpperCase();
      const seg = decodeURIComponent(u.pathname.split('/').pop() || '');
      if (seg && seg.length <= 42) return seg;
      return u.hostname;
    } catch {
      return 'Subtitle';
    }
  }

  function normalizeYtBaseLang(code) {
    const raw = String(code || '')
      .trim()
      .toLowerCase()
      .split('.')[0];
    if (!raw) return '';
    if (raw.startsWith('zh')) return raw;
    return raw.split(/[-_]/)[0];
  }

  function handleCapturedPayload(url, text, sourceType) {
    if (isThumbnailVttUrl(url)) return;
    if (!text || !looksLikeSubtitleText(text)) return;
    recordYouTubePotFromUrl(url);
    let ytVideoId = '';
    let capturedLang = '';
    try {
      const u = new URL(url, window.location.href);
      capturedLang = u.searchParams.get('tlang') || u.searchParams.get('lang') || u.searchParams.get('srclang') || '';
      if (String(url || '').includes('/api/timedtext')) {
        ytVideoId = u.searchParams.get('v') || '';
        if (ytVideoId) {
          capturedTimedTextVideos.add(ytVideoId);
          capSetOrMap(capturedTimedTextVideos, 60);
          if (capturedLang) {
            capturedYtLangByVideo.set(ytVideoId, normalizeYtBaseLang(capturedLang));
            capSetOrMap(capturedYtLangByVideo, 60);
          }
          cachedPayloadByYtVideo.set(ytVideoId, {
            url: String(url || ''),
            label: guessLabelFromUrl(url),
            lang: capturedLang,
            sourceType,
            text
          });
          capSetOrMap(cachedPayloadByYtVideo, 15);
        }
      }
    } catch {
      // Ignore
    }
    const key = `${url}::${text.length}`;
    if (seenUrls.has(key)) return;
    if (seenUrls.size >= 500) seenUrls.clear();
    seenUrls.add(key);

    emit({
      kind: 'SUBTITLE_PAYLOAD',
      sourceType,
      videoId: ytVideoId,
      lang: capturedLang,
      url: String(url || ''),
      label: guessLabelFromUrl(url),
      text
    });
  }

  // 1. Patch window.fetch non-invasively
  const origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function (...args) {
      const req = args[0];
      const url = typeof req === 'string' ? req : req && typeof req.url === 'string' ? req.url : '';
      const promise = origFetch.apply(this, args);

      if (url && !IGNORE_MEDIA_RE.test(url)) {
        recordYouTubePotFromUrl(url);
        promise
          .then((response) => {
            try {
              if (!response || !response.ok) return;
              const ct = (response.headers.get('content-type') || '').toLowerCase();
              if (ct.startsWith('video/') || ct.startsWith('audio/') || ct.startsWith('image/')) return;

              const cl = Number(response.headers.get('content-length') || 0);
              if (cl > MAX_PAYLOAD_BYTES) return;

              const urlMatches = SUBTITLE_URL_RE.test(url);
              const ctMatches =
                ct.includes('vtt') ||
                ct.includes('subrip') ||
                ct.includes('srt') ||
                ct.includes('ttml') ||
                ct.includes('xml') ||
                ct.includes('text/plain');

              if (!urlMatches && !ctMatches) return;

              const clone = response.clone();
              clone
                .text()
                .then((body) => handleCapturedPayload(url, body, 'fetch'))
                .catch(() => {});
            } catch {
              // Ignore
            }
          })
          .catch(() => {});
      }

      return promise;
    };
  }

  // 2. Patch XMLHttpRequest non-invasively (supports text, json, arraybuffer & blob for YouTube/Shaka)
  const OrigXHR = window.XMLHttpRequest;
  if (OrigXHR && OrigXHR.prototype) {
    const origOpen = OrigXHR.prototype.open;
    const origSend = OrigXHR.prototype.send;

    OrigXHR.prototype.open = function (method, url, ...rest) {
      try {
        this.__lgUrl = typeof url === 'string' ? url : String(url || '');
      } catch {
        this.__lgUrl = '';
      }
      return origOpen.call(this, method, url, ...rest);
    };

    OrigXHR.prototype.send = function (...args) {
      try {
        const url = this.__lgUrl || '';
        if (url && !IGNORE_MEDIA_RE.test(url)) {
          recordYouTubePotFromUrl(url);
          this.addEventListener('load', () => {
            try {
              if (this.status < 200 || this.status >= 300) return;
              const ct = (this.getResponseHeader('content-type') || '').toLowerCase();
              if (
                ct.startsWith('video/') ||
                ct.startsWith('audio/') ||
                ct.startsWith('image/') ||
                ct.includes('text/html') ||
                ct.includes('text/css') ||
                ct.includes('javascript')
              ) {
                return;
              }
              const cl = Number(this.getResponseHeader('content-length') || 0);
              if (cl > MAX_PAYLOAD_BYTES) return;

              const urlMatches = SUBTITLE_URL_RE.test(url);
              const ctMatches =
                !ct ||
                ct.includes('vtt') ||
                ct.includes('subrip') ||
                ct.includes('srt') ||
                ct.includes('ttml') ||
                ct.includes('xml') ||
                ct.includes('text/plain') ||
                ct.includes('json');
              if (!urlMatches && !ctMatches) return;

              const rType = this.responseType || '';
              const processBody = (body) => {
                if (!body || body.length > MAX_PAYLOAD_BYTES) return;
                if (urlMatches || looksLikeSubtitleText(body)) {
                  handleCapturedPayload(url, body, 'xhr');
                }
              };

              if (rType === '' || rType === 'text') {
                processBody(this.responseText);
              } else if (rType === 'json' && this.response && typeof this.response === 'object') {
                if (urlMatches || Array.isArray(this.response.events)) {
                  processBody(JSON.stringify(this.response));
                }
              } else if (rType === 'arraybuffer' && urlMatches && this.response instanceof ArrayBuffer) {
                if (this.response.byteLength > 0 && this.response.byteLength <= MAX_PAYLOAD_BYTES) {
                  processBody(new TextDecoder('utf-8').decode(new Uint8Array(this.response)));
                }
              } else if (rType === 'blob' && urlMatches && this.response && typeof this.response.text === 'function') {
                this.response.text().then(processBody).catch(() => {});
              }
            } catch {
              // Ignore
            }
          });
        }
      } catch {
        // Ignore
      }
      return origSend.apply(this, args);
    };
  }

  // 3. Hook HTMLMediaElement.prototype.addTextTrack & TextTrack.prototype.addCue
  try {
    const origAddCue = window.TextTrack && window.TextTrack.prototype && window.TextTrack.prototype.addCue;
    if (typeof origAddCue === 'function') {
      const cueBatchMap = new WeakMap();
      let flushTimer = null;
      const dirtyTracks = new Set();

      const flushTracks = () => {
        flushTimer = null;
        for (const track of dirtyTracks) {
          const cues = cueBatchMap.get(track);
          if (cues && cues.length) {
            emit({
              kind: 'PROGRAMMATIC_CUES',
              label: track.label || track.language || 'Player Track',
              language: track.language || '',
              cues: cues.slice()
            });
          }
        }
        dirtyTracks.clear();
      };

      window.TextTrack.prototype.addCue = function (cue) {
        try {
          if (cue && typeof cue.text === 'string' && cue.text.trim()) {
            let list = cueBatchMap.get(this);
            if (!list) {
              list = [];
              cueBatchMap.set(this, list);
            }
            list.push({
              start: Number(cue.startTime) || 0,
              end: Number(cue.endTime) || (Number(cue.startTime) || 0) + 2.5,
              text: cue.text
            });
            dirtyTracks.add(this);
            if (!flushTimer) {
              flushTimer = setTimeout(flushTracks, 450);
            }
          }
        } catch {
          // Ignore
        }
        return origAddCue.apply(this, arguments);
      };
    }
  } catch {
    // Ignore
  }

  // 4. YouTube player metadata scanner + official player caption-module activator (supports 2026 PO-token flow)
  const IS_YOUTUBE = /youtube\.com$|youtu\.be$/i.test(window.location.hostname);
  let lastYtVideoId = '';
  let ytActivateTimer1 = null;
  let ytActivateTimer2 = null;

  function getYouTubePlayerEl() {
    const candidates = [document.getElementById('movie_player'), document.getElementById('shorts-player')];
    for (const el of candidates) {
      if (el && el.offsetWidth > 0 && el.offsetHeight > 0) return el;
    }
    return candidates[0] || candidates[1] || null;
  }

  function getCurrentYouTubeVideoId() {
    try {
      const mp = getYouTubePlayerEl();
      if (mp && typeof mp.getVideoData === 'function') {
        const vd = mp.getVideoData();
        if (vd && vd.video_id) return vd.video_id;
      }
      const u = new URL(window.location.href);
      const v = u.searchParams.get('v');
      if (v) return v;
      if (u.pathname.startsWith('/shorts/')) return u.pathname.split('/')[2] || '';
    } catch {
      // Ignore
    }
    return '';
  }

  function getLiveYouTubePlayerResponse(mp) {
    let pr = window.ytInitialPlayerResponse;
    if (mp && typeof mp.getPlayerResponse === 'function') {
      try {
        const livePr = mp.getPlayerResponse();
        if (livePr && livePr.videoDetails) pr = livePr;
      } catch {
        // Ignore
      }
    }
    return pr || null;
  }

  function detectYouTubeSpokenLanguage(pr, tracklist) {
    try {
      // 1. Default audio track in streamingData.adaptiveFormats (handles multi-audio / dubbed videos)
      const formats = pr?.streamingData?.adaptiveFormats;
      if (Array.isArray(formats)) {
        const defAudio = formats.find((f) => f && f.audioTrack && f.audioTrack.audioIsDefault && f.audioTrack.id);
        if (defAudio?.audioTrack?.id) {
          const lang = normalizeYtBaseLang(defAudio.audioTrack.id);
          if (lang) return lang;
        }
        const anyAudio = formats.find((f) => f && f.audioTrack && f.audioTrack.id);
        if (anyAudio?.audioTrack?.id) {
          const lang = normalizeYtBaseLang(anyAudio.audioTrack.id);
          if (lang) return lang;
        }
      }

      // 2. Explicit defaultAudioLanguage metadata
      const metaLang =
        pr?.videoDetails?.defaultAudioLanguage ||
        pr?.microformat?.playerMicroformatRenderer?.defaultAudioLanguage ||
        '';
      if (metaLang) {
        const lang = normalizeYtBaseLang(metaLang);
        if (lang) return lang;
      }

      // 3. YouTube's auto-generated speech recognition (ASR) track is always in the video's spoken language
      const prTracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      const allTracks = Array.isArray(tracklist) && tracklist.length ? tracklist : Array.isArray(prTracks) ? prTracks : [];
      const asrTrack = allTracks.find((t) => t && t.kind === 'asr' && t.languageCode);
      if (asrTrack) {
        const lang = normalizeYtBaseLang(asrTrack.languageCode);
        if (lang) return lang;
      }

      // 4. Title script fallback (when video has only manual subtitles and no audioTrack metadata)
      const title = String(pr?.videoDetails?.title || document.title || '');
      if (/[\u3040-\u309F\u30A0-\u30FF]/.test(title)) return 'ja';
      if (/[\uAC00-\uD7AF]/.test(title)) return 'ko';
      if (/[A-Za-z]{4,}/.test(title) && !/[\u4E00-\u9FFF]/.test(title)) return 'en';
    } catch {
      // Ignore
    }
    return '';
  }

  function pickPreferredYtTrack(tracklist, spokenLang = '') {
    if (!Array.isArray(tracklist) || !tracklist.length) return null;
    const manual = tracklist.filter((t) => t && t.kind !== 'asr');
    const findByLang = (langCode) => {
      const want = normalizeYtBaseLang(langCode);
      if (!want) return null;
      const manualHit = manual.find((t) => normalizeYtBaseLang(t.languageCode) === want);
      if (manualHit) return manualHit;
      return tracklist.find((t) => normalizeYtBaseLang(t.languageCode) === want) || null;
    };

    // 1. Explicit user-locked sourceLang (if not 'auto')
    const src = String(cueTapReadyPrefs.sourceLang || 'auto').toLowerCase();
    if (src && src !== 'auto') {
      const locked = findByLang(src);
      if (locked) return locked;
    }

    // 2. Match the video's actual spoken language (e.g. ja for Japanese videos, en for English videos):
    //    Manual subtitle in spoken language > Auto-generated (ASR) in spoken language!
    if (spokenLang) {
      const spokenHit = findByLang(spokenLang);
      if (spokenHit) return spokenHit;
    }

    // 3. Fallback: prefer non-target manual track > non-target any track > first track
    const pool = manual.length ? manual : tracklist;
    const tgt = normalizeYtBaseLang(cueTapReadyPrefs.targetLang || 'zh-tw');
    const nonTarget = pool.find((t) => normalizeYtBaseLang(t.languageCode) !== tgt);
    return nonTarget || pool[0];
  }

  function activateYouTubeCaptionsForCurrentVideo() {
    try {
      if (!IS_YOUTUBE || !cueTapReadyPrefs.enabled) return;
      const vid = getCurrentYouTubeVideoId();
      if (!vid) return;

      const mp = getYouTubePlayerEl();
      if (!mp) return;

      // Load YouTube's official captions module so YouTube's player generates its own PO token & fetches /api/timedtext
      if (typeof mp.loadModule === 'function') {
        try {
          mp.loadModule('captions');
        } catch {
          // Ignore
        }
      }

      if (typeof mp.getOption === 'function' && typeof mp.setOption === 'function') {
        const currentTrack = mp.getOption('captions', 'track');
        const tracklist = mp.getOption('captions', 'tracklist');
        if (!Array.isArray(tracklist) || !tracklist.length) return;

        const pr = getLiveYouTubePlayerResponse(mp);
        const spokenLang = detectYouTubeSpokenLanguage(pr, tracklist);
        const preferredTrack = pickPreferredYtTrack(tracklist, spokenLang);
        if (!preferredTrack || !preferredTrack.languageCode) return;

        const currentBase = normalizeYtBaseLang(currentTrack?.languageCode);
        const preferredBase = normalizeYtBaseLang(preferredTrack.languageCode);
        const capturedBase = capturedYtLangByVideo.get(vid) || '';

        // If we already captured the preferred language (or user manually switched after we auto-switched), stay out of the way
        if (capturedTimedTextVideos.has(vid) && (capturedBase === preferredBase || autoSwitchedYtVideos.has(vid))) {
          return;
        }

        // Case 1: CC is OFF or set to a different language (e.g. YouTube defaulted to zh-TW / en on a Japanese video)
        if (!autoSwitchedYtVideos.has(vid) && (!currentBase || currentBase !== preferredBase)) {
          autoSwitchedYtVideos.add(vid);
          autoActivatedYtVideos.add(vid);
          mp.setOption('captions', 'track', preferredTrack);
          if (!currentBase && typeof mp.toggleSubtitles === 'function') {
            setTimeout(() => {
              try {
                const ccBtn = mp.querySelector('.ytp-subtitles-button');
                if (
                  !capturedTimedTextVideos.has(vid) &&
                  ccBtn &&
                  ccBtn.getAttribute('aria-pressed') === 'false'
                ) {
                  mp.toggleSubtitles();
                }
              } catch {
                // Ignore
              }
            }, 450);
          }
          return;
        }

        // Case 2: CC was already ON with the right language before CueTap hooked XHR -> gently re-select once to capture PO-token payload
        if (currentBase === preferredBase && !capturedTimedTextVideos.has(vid) && !autoActivatedYtVideos.has(`reload:${vid}`)) {
          autoActivatedYtVideos.add(`reload:${vid}`);
          autoSwitchedYtVideos.add(vid);
          mp.setOption('captions', 'track', {});
          setTimeout(() => {
            if (!capturedTimedTextVideos.has(vid)) {
              try {
                mp.setOption('captions', 'track', preferredTrack);
              } catch {
                // Ignore
              }
            }
          }, 120);
        }
      }
    } catch {
      // Ignore
    }
  }

  function scheduleYouTubeCaptionActivation() {
    if (!IS_YOUTUBE) return;
    clearTimeout(ytActivateTimer1);
    clearTimeout(ytActivateTimer2);
    ytActivateTimer1 = setTimeout(activateYouTubeCaptionsForCurrentVideo, 850);
    ytActivateTimer2 = setTimeout(activateYouTubeCaptionsForCurrentVideo, 2400);
  }

  function scanYouTubePlayerResponse() {
    try {
      if (!IS_YOUTUBE) return;

      const moviePlayer = getYouTubePlayerEl();
      const pr = getLiveYouTubePlayerResponse(moviePlayer);
      if (!pr || !pr.videoDetails) return;

      const videoId = pr.videoDetails.videoId || '';
      const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!videoId || !Array.isArray(tracks) || !tracks.length) return;
      if (videoId === lastYtVideoId) return;
      lastYtVideoId = videoId;

      const spokenLang = detectYouTubeSpokenLanguage(pr, tracks);
      const potInfo = lastYtPotByVideo.get(videoId) || null;
      emit({
        kind: 'YOUTUBE_TRACKS',
        videoId,
        spokenLang,
        title: pr.videoDetails.title || document.title || '',
        pot: potInfo?.pot || '',
        potc: potInfo?.potc || '',
        tracks: tracks.map((t) => ({
          baseUrl: t.baseUrl,
          languageCode: t.languageCode || '',
          name: t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || t.languageCode || 'Subtitle',
          kind: t.kind || ''
        }))
      });
      if (cueTapReadyPrefs.enabled) {
        scheduleYouTubeCaptionActivation();
      }
    } catch {
      // Ignore
    }
  }

  if (IS_YOUTUBE) {
    let lastNavigatedYtVid = getCurrentYouTubeVideoId();
    let lastObservedHref = window.location.href;

    const onYouTubeVideoSwitched = (reason) => {
      const nextVid = getCurrentYouTubeVideoId();
      if (nextVid === lastNavigatedYtVid && reason !== 'force') {
        if (nextVid && !capturedTimedTextVideos.has(nextVid)) {
          scanYouTubePlayerResponse();
          if (cueTapReadyPrefs.enabled) scheduleYouTubeCaptionActivation();
        }
        return;
      }

      lastNavigatedYtVid = nextVid;
      lastYtVideoId = '';
      buffer.length = 0;
      seenUrls.clear();
      seenPerfUrls.clear();
      if (nextVid) {
        autoActivatedYtVideos.delete(nextVid);
        autoActivatedYtVideos.delete(`reload:${nextVid}`);
        autoSwitchedYtVideos.delete(nextVid);
        capturedYtLangByVideo.delete(nextVid);
      }

      emit({ kind: 'VIDEO_NAVIGATED', videoId: nextVid, url: window.location.href });

      if (nextVid && cachedPayloadByYtVideo.has(nextVid)) {
        const cached = cachedPayloadByYtVideo.get(nextVid);
        if (cached.lang) {
          capturedYtLangByVideo.set(nextVid, normalizeYtBaseLang(cached.lang));
        }
        emit({
          kind: 'SUBTITLE_PAYLOAD',
          sourceType: cached.sourceType || 'cache',
          videoId: nextVid,
          lang: cached.lang || '',
          url: cached.url,
          label: cached.label,
          text: cached.text
        });
      } else if (nextVid) {
        capturedTimedTextVideos.delete(nextVid);
      }

      setTimeout(scanYouTubePlayerResponse, 400);
      setTimeout(scanYouTubePlayerResponse, 1500);
      if (cueTapReadyPrefs.enabled) {
        scheduleYouTubeCaptionActivation();
      }
    };

    window.addEventListener('yt-navigate-start', () => {
      // Clear stale dedupe state BEFORE YouTube begins fetching the next video's timedtext
      seenUrls.clear();
      seenPerfUrls.clear();
    });
    window.addEventListener('yt-navigate-finish', () => onYouTubeVideoSwitched('finish'));
    window.addEventListener('yt-page-data-updated', () => onYouTubeVideoSwitched('page-data'));
    window.addEventListener('popstate', () => onYouTubeVideoSwitched('popstate'));
    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(scanYouTubePlayerResponse, 400);
      setTimeout(scanYouTubePlayerResponse, 1600);
    });

    // Catch YouTube Shorts swipes, playlist auto-advance & miniplayer transitions that bypass yt-navigate-finish
    setInterval(() => {
      if (document.hidden) return;
      const href = window.location.href;
      const vid = getCurrentYouTubeVideoId();
      if (href !== lastObservedHref || (vid && vid !== lastNavigatedYtVid)) {
        lastObservedHref = href;
        onYouTubeVideoSwitched('poll');
      }
    }, 650);
  } else {
    // Universal SPA navigation detector for non-YouTube sites (Netflix, Disney+, Bilibili, streaming SPAs, embedded players)
    const TRANSIENT_TIME_PARAMS = new Set(['t', 'time', 'start', 'seek', 'timestamp', 'progress', 'from']);
    const normalizeSpaUrlForReset = (rawUrl) => {
      try {
        const u = new URL(rawUrl, window.location.href);
        const kept = [];
        for (const [k, v] of u.searchParams.entries()) {
          if (!TRANSIENT_TIME_PARAMS.has(k.toLowerCase())) {
            kept.push(`${k}=${v}`);
          }
        }
        kept.sort();
        const routeHash = /^#[!/]/.test(u.hash) ? u.hash : '';
        return `${u.origin}${u.pathname}${kept.length ? `?${kept.join('&')}` : ''}${routeHash}`;
      } catch {
        return String(rawUrl || '');
      }
    };

    let lastGenericNavKey = normalizeSpaUrlForReset(window.location.href);

    const onGenericSpaNavigate = (reason) => {
      const href = window.location.href;
      const nextKey = normalizeSpaUrlForReset(href);
      if (!nextKey || nextKey === lastGenericNavKey) return;
      lastGenericNavKey = nextKey;
      buffer.length = 0;
      seenUrls.clear();
      seenPerfUrls.clear();
      emit({ kind: 'VIDEO_NAVIGATED', url: href, isGenericNav: true, reason });
    };

    try {
      const origPushState = history.pushState;
      if (typeof origPushState === 'function') {
        history.pushState = function (...args) {
          const ret = origPushState.apply(this, args);
          onGenericSpaNavigate('pushState');
          return ret;
        };
      }
      const origReplaceState = history.replaceState;
      if (typeof origReplaceState === 'function') {
        history.replaceState = function (...args) {
          const ret = origReplaceState.apply(this, args);
          onGenericSpaNavigate('replaceState');
          return ret;
        };
      }
    } catch {
      // Ignore if history API is locked
    }

    window.addEventListener('popstate', () => onGenericSpaNavigate('popstate'));
    window.addEventListener('hashchange', () => onGenericSpaNavigate('hashchange'));

    setInterval(() => {
      if (document.hidden) return;
      onGenericSpaNavigate('poll');
    }, 750);
  }

  // 5. PerformanceObserver fallback for Web-Worker / buffered streaming subtitle URLs (YouTube, Disney+, Max, Prime)
  const PERF_SUB_RE = /(\.(vtt|srt|ass|ssa|ttml|dfxp|xml)(\?|#|$)|\/api\/timedtext|\/subtitles?\/|\/captions?\/|\/text\/.*\.(vtt|ttml|xml))/i;
  function inspectResourceEntry(entry) {
    try {
      const url = entry && typeof entry.name === 'string' ? entry.name : '';
      if (!url || seenPerfUrls.has(url) || IGNORE_MEDIA_RE.test(url)) return;
      if (!PERF_SUB_RE.test(url)) return;
      recordYouTubePotFromUrl(url);
      // Skip if already captured via fetch/XHR
      for (const seen of seenUrls) {
        if (seen.startsWith(`${url}::`)) return;
      }
      if (seenPerfUrls.size >= 500) seenPerfUrls.clear();
      seenPerfUrls.add(url);

      // For same-origin /api/timedtext (with player PO token), fetch directly in-page with session cookies!
      if (url.includes('/api/timedtext') && typeof origFetch === 'function') {
        origFetch(url, { credentials: 'include' })
          .then((r) => (r && r.ok ? r.text() : ''))
          .then((body) => {
            if (body) handleCapturedPayload(url, body, 'perf-fetch');
          })
          .catch(() => {});
        return;
      }

      emit({
        kind: 'SUBTITLE_RESOURCE_URL',
        url,
        label: guessLabelFromUrl(url)
      });
    } catch {
      // Ignore
    }
  }

  if (typeof PerformanceObserver === 'function') {
    try {
      const po = new PerformanceObserver((list) => {
        for (const entry of list.getEntries()) {
          inspectResourceEntry(entry);
        }
      });
      po.observe({ type: 'resource', buffered: true });
    } catch {
      // Ignore if buffered resource observer is unsupported
    }
  }
})();
