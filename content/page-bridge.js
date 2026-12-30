(function () {
  'use strict';

  if (window.__CUETAP_BRIDGE_INSTALLED__) return;
  window.__CUETAP_BRIDGE_INSTALLED__ = true;

  const EVENT_OUT = '__cuetap_bridge__';
  const EVENT_READY = '__cuetap_ready__';
  const MAX_BUFFER = 30;
  const MAX_PAYLOAD_BYTES = 4 * 1024 * 1024;
  const buffer = [];
  const seenUrls = new Set();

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

  window.addEventListener(EVENT_READY, () => {
    for (const serialized of buffer) {
      try {
        window.dispatchEvent(new CustomEvent(EVENT_OUT, { detail: serialized }));
      } catch {
        // Ignore
      }
    }
    scanYouTubePlayerResponse();
  });

  const SUBTITLE_URL_RE =
    /(\/api\/timedtext|\.(vtt|srt|ass|ssa|ttml|dfxp)(\?|#|$)|subtitles?|captions?|\/subs\/|opensubtitles|wyzie|subdl|tracks?\/.*\.(vtt|srt|txt))/i;
  const IGNORE_MEDIA_RE =
    /\.(mp4|m4s|m4v|m4a|ts|webm|mkv|avi|mov|mp3|aac|ogg|jpg|jpeg|png|gif|webp|avif|svg|woff2?|ttf|otf|css|js|wasm)(\?|#|$)/i;

  function looksLikeSubtitleText(text) {
    if (!text || text.length < 12 || text.length > MAX_PAYLOAD_BYTES) return false;
    const head = text.slice(0, 1500).replace(/^\uFEFF/, '').trimStart();
    if (head.startsWith('WEBVTT')) return true;
    if (/\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}\s*-->\s*\d{1,2}:\d{2}(?::\d{2})?[.,]\d{2,3}/.test(head)) {
      return true;
    }
    if (head.includes('[Script Info]') && text.includes('Dialogue:')) return true;
    if (head.startsWith('<') && (head.includes('<transcript') || head.includes('<timedtext') || head.includes('<tt'))) {
      return true;
    }
    if (head.startsWith('{') && head.includes('"events"') && text.includes('"tStartMs"')) {
      return true;
    }
    return false;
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

  function handleCapturedPayload(url, text, sourceType) {
    if (!text || !looksLikeSubtitleText(text)) return;
    const key = `${url}::${text.length}`;
    if (seenUrls.has(key)) return;
    if (seenUrls.size >= 500) seenUrls.clear();
    seenUrls.add(key);

    emit({
      kind: 'SUBTITLE_PAYLOAD',
      sourceType,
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

  // 2. Patch XMLHttpRequest non-invasively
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
          this.addEventListener('load', () => {
            try {
              if (this.status < 200 || this.status >= 300) return;
              if (this.responseType && this.responseType !== '' && this.responseType !== 'text') return;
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

              const body = this.responseText;
              if (!body || body.length > MAX_PAYLOAD_BYTES) return;
              if (urlMatches || looksLikeSubtitleText(body)) {
                handleCapturedPayload(url, body, 'xhr');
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

  // 4. YouTube player metadata scanner (for automatic caption discovery)
  let lastYtVideoId = '';
  function scanYouTubePlayerResponse() {
    try {
      if (!/youtube\.com$|youtu\.be$/i.test(window.location.hostname)) return;

      let pr = window.ytInitialPlayerResponse;
      const moviePlayer = document.getElementById('movie_player');
      if (moviePlayer && typeof moviePlayer.getPlayerResponse === 'function') {
        const livePr = moviePlayer.getPlayerResponse();
        if (livePr && livePr.videoDetails) pr = livePr;
      }
      if (!pr || !pr.videoDetails) return;

      const videoId = pr.videoDetails.videoId || '';
      const tracks = pr?.captions?.playerCaptionsTracklistRenderer?.captionTracks;
      if (!videoId || !Array.isArray(tracks) || !tracks.length) return;
      if (videoId === lastYtVideoId) return;
      lastYtVideoId = videoId;

      emit({
        kind: 'YOUTUBE_TRACKS',
        videoId,
        title: pr.videoDetails.title || document.title || '',
        tracks: tracks.map((t) => ({
          baseUrl: t.baseUrl,
          languageCode: t.languageCode || '',
          name: t.name?.simpleText || t.name?.runs?.map((r) => r.text).join('') || t.languageCode || 'Subtitle',
          kind: t.kind || ''
        }))
      });
    } catch {
      // Ignore
    }
  }

  if (/youtube\.com$|youtu\.be$/i.test(window.location.hostname)) {
    window.addEventListener('yt-navigate-finish', () => {
      lastYtVideoId = '';
      buffer.length = 0;
      if (seenUrls.size > 500) seenUrls.clear();
      if (seenPerfUrls.size > 500) seenPerfUrls.clear();
      emit({ kind: 'VIDEO_NAVIGATED', url: window.location.href });
      setTimeout(scanYouTubePlayerResponse, 500);
      setTimeout(scanYouTubePlayerResponse, 1800);
    });
    window.addEventListener('DOMContentLoaded', () => {
      setTimeout(scanYouTubePlayerResponse, 400);
      setTimeout(scanYouTubePlayerResponse, 1600);
    });
  }

  // 5. PerformanceObserver fallback for Web-Worker / streaming subtitle URLs (Disney+, Max, Prime Video)
  const seenPerfUrls = new Set();
  const PERF_SUB_RE = /(\.(vtt|srt|ass|ssa|ttml|dfxp|xml)(\?|#|$)|\/api\/timedtext|\/subtitles?\/|\/captions?\/|\/text\/.*\.(vtt|ttml|xml))/i;
  function inspectResourceEntry(entry) {
    try {
      const url = entry && typeof entry.name === 'string' ? entry.name : '';
      if (!url || seenPerfUrls.has(url) || IGNORE_MEDIA_RE.test(url)) return;
      if (!PERF_SUB_RE.test(url)) return;
      // Skip if already captured via fetch/XHR
      for (const seen of seenUrls) {
        if (seen.startsWith(`${url}::`)) return;
      }
      if (seenPerfUrls.size >= 500) seenPerfUrls.clear();
      seenPerfUrls.add(url);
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
