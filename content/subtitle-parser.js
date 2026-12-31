(function (root) {
  'use strict';

  const ENTITY_MAP = {
    '&amp;': '&',
    '&lt;': '<',
    '&gt;': '>',
    '&quot;': '"',
    '&#39;': "'",
    '&apos;': "'",
    '&nbsp;': ' '
  };

  function decodeEntities(str) {
    if (!str) return '';
    return String(str)
      .replace(/&(amp|lt|gt|quot|apos|nbsp|#39);/g, (m) => ENTITY_MAP[m] || m)
      .replace(/&#(\d+);/g, (_, dec) => String.fromCodePoint(Number(dec)))
      .replace(/&#x([0-9a-fA-F]+);/g, (_, hex) => String.fromCodePoint(parseInt(hex, 16)));
  }

  function cleanCueText(raw) {
    if (!raw) return '';
    let text = String(raw);
    // Strip ASS override tags {\an8}, {\i1}, etc.
    text = text.replace(/\{\\[^}]*\}/g, '');
    // Strip WebVTT/HTML tags like <c.color>, <i>, <b>, <font ...>, <00:01:02.000>
    text = text.replace(/<\/?[a-zA-Z0-9._-]+(?:\s[^>]*)?>/g, '');
    text = text.replace(/<\d{1,2}:\d{2}(?::\d{2})?[.,]\d{3}>/g, '');
    text = decodeEntities(text);
    // Normalize ASS line breaks and whitespace
    text = text.replace(/\\[Nn]/g, '\n');
    text = text
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .join(' ');
    return text.replace(/\s{2,}/g, ' ').trim();
  }

  function parseTimestamp(ts, tickRate = 10000000) {
    if (typeof ts === 'number') return ts;
    const cleaned = String(ts || '').trim().replace(',', '.');
    if (!cleaned) return NaN;

    // TTML tick format (e.g. Netflix "123450000t")
    const tickMatch = cleaned.match(/^([\d.]+)t$/i);
    if (tickMatch) {
      const rate = Number(tickRate) > 0 ? Number(tickRate) : 10000000;
      return parseFloat(tickMatch[1]) / rate;
    }
    const msMatch = cleaned.match(/^([\d.]+)ms$/i);
    if (msMatch) return parseFloat(msMatch[1]) / 1000;
    const secMatch = cleaned.match(/^([\d.]+)s$/i);
    if (secMatch) return parseFloat(secMatch[1]) || 0;
    const minMatch = cleaned.match(/^([\d.]+)m$/i);
    if (minMatch) return (parseFloat(minMatch[1]) || 0) * 60;
    const hrMatch = cleaned.match(/^([\d.]+)h$/i);
    if (hrMatch) return (parseFloat(hrMatch[1]) || 0) * 3600;

    // Handles HH:MM:SS.mmm, MM:SS.mmm, HH:MM:SS:FF, or H:MM:SS.cc (ASS centiseconds)
    const parts = cleaned.split(':');
    if (parts.length === 4) {
      const h = parseFloat(parts[0]) || 0;
      const m = parseFloat(parts[1]) || 0;
      const s = parseFloat(parts[2]) || 0;
      const f = parseFloat(parts[3]) || 0;
      return h * 3600 + m * 60 + s + f / 30;
    }
    if (parts.length === 3) {
      const h = parseFloat(parts[0]) || 0;
      const m = parseFloat(parts[1]) || 0;
      const s = parseFloat(parts[2]) || 0;
      return h * 3600 + m * 60 + s;
    }
    if (parts.length === 2) {
      const m = parseFloat(parts[0]) || 0;
      const s = parseFloat(parts[1]) || 0;
      return m * 60 + s;
    }
    const num = parseFloat(cleaned);
    return Number.isFinite(num) ? num : NaN;
  }

  function parseVttOrSrt(content) {
    if (!content) return [];
    const text = String(content).replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const blocks = text.split(/\n{2,}/);
    const cues = [];

    for (const block of blocks) {
      const lines = block.split('\n').map((l) => l.trimEnd());
      if (!lines.length) continue;

      const first = lines[0].trim();
      if (
        first.startsWith('WEBVTT') ||
        first.startsWith('NOTE') ||
        first.startsWith('STYLE') ||
        first.startsWith('REGION')
      ) {
        continue;
      }

      let timeLineIdx = lines.findIndex((l) => l.includes('-->'));
      if (timeLineIdx === -1) continue;

      const timeLine = lines[timeLineIdx].trim();
      const arrowIdx = timeLine.indexOf('-->');
      const startStr = timeLine.slice(0, arrowIdx).trim();
      const endPart = timeLine.slice(arrowIdx + 3).trim().split(/\s+/)[0];

      const start = parseTimestamp(startStr);
      const end = parseTimestamp(endPart);
      if (!Number.isFinite(start) || !Number.isFinite(end)) continue;

      const body = cleanCueText(lines.slice(timeLineIdx + 1).join('\n'));
      if (!body) continue;

      cues.push({
        start,
        end: end > start ? end : start + 2.5,
        text: body
      });
    }

    return normalizeCues(cues);
  }

  function parseYouTubeJson3(content) {
    let data;
    try {
      data =
        typeof content === 'string'
          ? JSON.parse(content.replace(/^\uFEFF/, '').replace(/^\)\]\}'\s*/, ''))
          : content;
    } catch {
      return [];
    }
    if (!data || !Array.isArray(data.events)) return [];

    const rawCues = [];
    for (const ev of data.events) {
      if (!ev || !Array.isArray(ev.segs)) continue;
      const startMs = Number(ev.tStartMs);
      if (!Number.isFinite(startMs)) continue;
      const durMs = Number(ev.dDurationMs) || 2500;
      const text = cleanCueText(ev.segs.map((s) => s.utf8 || '').join(''));
      if (!text) continue;
      rawCues.push({
        start: startMs / 1000,
        end: (startMs + durMs) / 1000,
        text
      });
    }

    return mergeFragmentedCues(normalizeCues(rawCues));
  }

  function parseYouTubeXml(content) {
    if (!content) return [];
    const str = String(content);
    const cues = [];

    const tickMatch = str.match(/tickRate="(\d+)"/i);
    const tickRate = tickMatch ? Number(tickMatch[1]) : 10000000;

    // srv1 format: <text start="1.2" dur="3.4">...</text>
    const textRegex = /<text\b([^>]*)>([\s\S]*?)<\/text>/gi;
    let m;
    while ((m = textRegex.exec(str)) !== null) {
      const attrs = m[1];
      const startMatch = attrs.match(/start="([^"]+)"/);
      const durMatch = attrs.match(/dur="([^"]+)"/);
      if (!startMatch) continue;
      const start = parseFloat(startMatch[1]);
      const dur = durMatch ? parseFloat(durMatch[1]) : 2.5;
      const text = cleanCueText(m[2]);
      if (Number.isFinite(start) && text) {
        cues.push({ start, end: start + (Number.isFinite(dur) ? dur : 2.5), text });
      }
    }
    if (cues.length) return mergeFragmentedCues(normalizeCues(cues));

    // srv3 / timedtext / TTML / IMSC1 <p t="ms" d="ms"> or <p begin="..." end="..." dur="...">
    const pRegex = /<p\b([^>]*)>([\s\S]*?)<\/p>/gi;
    while ((m = pRegex.exec(str)) !== null) {
      const attrs = m[1];
      const tMatch = attrs.match(/\bt="([^"]+)"/);
      const dMatch = attrs.match(/\bd="([^"]+)"/);
      const beginMatch = attrs.match(/\bbegin="([^"]+)"/);
      const endMatch = attrs.match(/\bend="([^"]+)"/);
      const durAttrMatch = attrs.match(/\bdur="([^"]+)"/);

      let start = NaN;
      let end = NaN;
      if (tMatch) {
        start = parseFloat(tMatch[1]) / 1000;
        const dur = dMatch ? parseFloat(dMatch[1]) / 1000 : 2.5;
        end = start + dur;
      } else if (beginMatch) {
        start = parseTimestamp(beginMatch[1], tickRate);
        if (endMatch) {
          end = parseTimestamp(endMatch[1], tickRate);
        } else if (durAttrMatch) {
          const durVal = parseTimestamp(durAttrMatch[1], tickRate);
          end = Number.isFinite(durVal) ? start + durVal : start + 2.5;
        } else {
          end = start + 2.5;
        }
      }

      // Preserve line breaks from <br/> inside TTML paragraphs
      const rawBody = m[2].replace(/<br\s*\/?>/gi, ' ');
      const text = cleanCueText(rawBody);
      if (Number.isFinite(start) && text) {
        cues.push({ start, end: Number.isFinite(end) && end > start ? end : start + 2.5, text });
      }
    }

    return normalizeCues(cues);
  }

  function parseAss(content) {
    if (!content) return [];
    const lines = String(content).replace(/\r\n/g, '\n').split('\n');
    const cues = [];
    let formatCols = null;

    for (const line of lines) {
      const trimmed = line.trim();
      if (trimmed.startsWith('Format:') && !formatCols) {
        formatCols = trimmed
          .slice(7)
          .split(',')
          .map((c) => c.trim().toLowerCase());
        continue;
      }
      if (!trimmed.startsWith('Dialogue:')) continue;

      const rest = trimmed.slice(9).trim();
      const startIdx = formatCols ? formatCols.indexOf('start') : 1;
      const endIdx = formatCols ? formatCols.indexOf('end') : 2;
      const textIdx = formatCols ? formatCols.indexOf('text') : 9;
      if (startIdx < 0 || endIdx < 0 || textIdx < 0) continue;

      const parts = [];
      let cursor = 0;
      for (let i = 0; i < textIdx; i++) {
        const comma = rest.indexOf(',', cursor);
        if (comma === -1) break;
        parts.push(rest.slice(cursor, comma).trim());
        cursor = comma + 1;
      }
      parts.push(rest.slice(cursor));

      const start = parseTimestamp(parts[startIdx]);
      const end = parseTimestamp(parts[endIdx]);
      const text = cleanCueText(parts[textIdx]);
      if (Number.isFinite(start) && Number.isFinite(end) && text) {
        cues.push({ start, end: end > start ? end : start + 2.5, text });
      }
    }

    return normalizeCues(cues);
  }

  function normalizeCues(cues) {
    const sorted = cues
      .filter((c) => c && Number.isFinite(c.start) && c.text)
      .sort((a, b) => a.start - b.start || a.end - b.end);

    const deduped = [];
    for (const cue of sorted) {
      const prev = deduped[deduped.length - 1];
      if (
        prev &&
        Math.abs(prev.start - cue.start) < 0.08 &&
        prev.text === cue.text
      ) {
        prev.end = Math.max(prev.end, cue.end);
        continue;
      }
      // Prevent excessive overlap where a cue lingers well into the next one
      if (prev && prev.end > cue.start + 0.05 && prev.start < cue.start) {
        // Only trim if they are sequential speech lines (not simultaneous dual-speaker lines)
        if (cue.start - prev.start >= 0.4) {
          prev.end = Math.max(prev.start + 0.35, cue.start - 0.02);
        }
      }
      deduped.push({
        start: Number(cue.start.toFixed(3)),
        end: Number(Math.max(cue.end, cue.start + 0.4).toFixed(3)),
        text: cue.text
      });
    }
    return deduped;
  }

  /**
   * Merge YouTube auto-generated rolling short fragments into full sentence cues
   * (similar to Linglass's sentence re-segmentation for YouTube ASR).
   */
  function mergeFragmentedCues(cues) {
    if (cues.length < 3) return cues;
    // Detect if this track looks like fragmented ASR (short average duration / no punctuation)
    const avgWords =
      cues.reduce((sum, c) => sum + c.text.split(/\s+/).length, 0) / cues.length;
    if (avgWords > 9) return cues;

    const merged = [];
    let current = null;

    for (const cue of cues) {
      if (!current) {
        current = { ...cue };
        continue;
      }

      const gap = cue.start - current.end;
      const endsSentence = /[.!?。！？…]["'”’）)]*$/.test(current.text);
      const combinedLen = current.text.length + cue.text.length;
      const combinedDur = cue.end - current.start;

      if (!endsSentence && gap < 0.65 && combinedLen <= 115 && combinedDur <= 7.0) {
        const joiner = /[\u3040-\u30ff\u4e00-\u9fff\uac00-\ud7af]$/.test(current.text)
          ? ''
          : ' ';
        current.text = `${current.text}${joiner}${cue.text}`.trim();
        current.end = Math.max(current.end, cue.end);
      } else {
        merged.push(current);
        current = { ...cue };
      }
    }
    if (current) merged.push(current);
    return merged;
  }

  function detectFormat(content, url = '') {
    const trimmed = String(content || '')
      .replace(/^\uFEFF/, '')
      .replace(/^\)\]\}'\s*/, '')
      .trimStart();
    const lowerUrl = String(url || '').toLowerCase();

    if (
      trimmed.startsWith('{') &&
      (trimmed.includes('"events"') || trimmed.includes('"wireMagic"') || lowerUrl.includes('fmt=json3'))
    ) {
      return 'json3';
    }
    if (trimmed.startsWith('WEBVTT') || lowerUrl.includes('.vtt')) {
      return 'vtt';
    }
    if (trimmed.includes('[Script Info]') || trimmed.includes('Dialogue:') || lowerUrl.includes('.ass') || lowerUrl.includes('.ssa')) {
      return 'ass';
    }
    if (trimmed.startsWith('<') && (trimmed.includes('<transcript') || trimmed.includes('<timedtext') || trimmed.includes('<tt') || trimmed.includes('<text '))) {
      return 'xml';
    }
    if (/\d{1,2}:\d{2}:\d{2}[.,]\d{2,3}\s*-->\s*\d{1,2}:\d{2}:\d{2}[.,]\d{2,3}/.test(trimmed) ||
        /\d{1,2}:\d{2}[.,]\d{3}\s*-->\s*\d{1,2}:\d{2}[.,]\d{3}/.test(trimmed)) {
      return 'srt';
    }
    return 'unknown';
  }

  const THUMBNAIL_TRACK_URL_RE =
    /(?:^|[\/_.-])(thumbs?|thumbnails?|storyboards?|sprites?|trickplay|bif|previews?|chapters?)(?:[\/_.-]|\d|$)/i;
  const EXPLICIT_SUB_URL_RE = /(?:subtitles?|captions?|\/subs?\/|timedtext)/i;

  function isNonDialogueCueText(raw) {
    const t = String(raw || '').trim();
    if (!t) return true;
    // WebVTT preview thumbnail sprite coordinates (e.g. "p_0.jpg#xywh=1350,756,150,84")
    if (/#xywh\s*=\s*\d+\s*,\s*\d+/i.test(t)) return true;
    // Standalone image/media/playlist filename or URL
    if (
      /^(?:https?:\/\/|\/\/|\/|\.{1,2}\/)?[^\s"'<>]+\.(?:jpe?g|png|webp|gif|avif|bmp|svg|ico|vtt|srt|m3u8|mpd|ts|mp4|m4s|webm)(?:[?#][^\s]*)?$/i.test(
        t
      )
    ) {
      return true;
    }
    // Raw JSON metadata payload (used by kind="metadata" tracks)
    if (/^[\[{]\s*"[^"]+"\s*:[\s\S]*[\]}]$/.test(t)) return true;
    return false;
  }

  function isThumbnailTrackUrl(url) {
    const s = String(url || '');
    if (!s) return false;
    return THUMBNAIL_TRACK_URL_RE.test(s) && !EXPLICIT_SUB_URL_RE.test(s);
  }

  function parseSubtitles(content, url = '') {
    if (isThumbnailTrackUrl(url)) return [];
    const format = detectFormat(content, url);
    let rawCues = [];
    if (format === 'json3') rawCues = parseYouTubeJson3(content);
    else if (format === 'vtt' || format === 'srt') rawCues = parseVttOrSrt(content);
    else if (format === 'ass') rawCues = parseAss(content);
    else if (format === 'xml') rawCues = parseYouTubeXml(content);
    else return [];

    if (!rawCues.length) return [];
    let nonDialogueCount = 0;
    for (const c of rawCues) {
      if (isNonDialogueCueText(c.text)) nonDialogueCount++;
    }
    // If >= 35% of cues are thumbnail sprites, media URLs, or JSON metadata, reject the entire track
    if (nonDialogueCount / rawCues.length >= 0.35) {
      return [];
    }
    return nonDialogueCount > 0 ? rawCues.filter((c) => !isNonDialogueCueText(c.text)) : rawCues;
  }

  function isLikelySubtitlePayload(content, url = '') {
    if (isThumbnailTrackUrl(url)) return false;
    return detectFormat(content, url) !== 'unknown';
  }

  function findActiveCueIndex(cues, timeSec, offsetSec = 0, syncRate = 1) {
    if (!cues || !cues.length) return -1;
    const rate = Number.isFinite(syncRate) && syncRate > 0 ? syncRate : 1;
    const t = timeSec * rate + offsetSec;
    // Binary search for last cue with start <= t
    let lo = 0;
    let hi = cues.length - 1;
    let ans = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    if (ans !== -1 && t <= cues[ans].end + 0.05) {
      return ans;
    }
    return -1;
  }

  function findNearestCueIndex(cues, timeSec, offsetSec = 0, syncRate = 1) {
    if (!cues || !cues.length) return -1;
    const rate = Number.isFinite(syncRate) && syncRate > 0 ? syncRate : 1;
    const t = timeSec * rate + offsetSec;
    let lo = 0;
    let hi = cues.length - 1;
    let ans = 0;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (cues[mid].start <= t) {
        ans = mid;
        lo = mid + 1;
      } else {
        hi = mid - 1;
      }
    }
    return ans;
  }

  function formatSrtTime(sec) {
    const clamped = Math.max(0, sec);
    const h = Math.floor(clamped / 3600);
    const m = Math.floor((clamped % 3600) / 60);
    const s = Math.floor(clamped % 60);
    const ms = Math.round((clamped - Math.floor(clamped)) * 1000);
    return (
      String(h).padStart(2, '0') +
      ':' +
      String(m).padStart(2, '0') +
      ':' +
      String(s).padStart(2, '0') +
      ',' +
      String(ms % 1000).padStart(3, '0')
    );
  }

  function formatVttTime(sec) {
    return formatSrtTime(sec).replace(',', '.');
  }

  function exportSubtitles(cues, translationsMap, format = 'srt', syncOptions = null) {
    const getTrans = (text) =>
      translationsMap && typeof translationsMap.get === 'function'
        ? translationsMap.get(text) || ''
        : (translationsMap && translationsMap[text]) || '';
    const offset = Number(syncOptions?.offsetSec) || 0;
    const rate = Number(syncOptions?.syncRate) > 0 ? Number(syncOptions.syncRate) : 1;
    const mapTime = (cueSec) => Math.max(0, (cueSec - offset) / rate);

    if (format === 'vtt') {
      const lines = ['WEBVTT', ''];
      cues.forEach((cue, idx) => {
        const trans = getTrans(cue.text);
        lines.push(String(idx + 1));
        lines.push(`${formatVttTime(mapTime(cue.start))} --> ${formatVttTime(mapTime(cue.end))}`);
        lines.push(cue.text);
        if (trans) lines.push(trans);
        lines.push('');
      });
      return lines.join('\n');
    }

    if (format === 'txt') {
      return cues
        .map((cue) => {
          const trans = getTrans(cue.text);
          return trans
            ? `[${formatVttTime(mapTime(cue.start)).slice(0, 8)}] ${cue.text}\n${trans}`
            : `[${formatVttTime(mapTime(cue.start)).slice(0, 8)}] ${cue.text}`;
        })
        .join('\n\n');
    }

    // Default: SRT
    return cues
      .map((cue, idx) => {
        const trans = getTrans(cue.text);
        const body = trans ? `${cue.text}\n${trans}` : cue.text;
        return `${idx + 1}\n${formatSrtTime(mapTime(cue.start))} --> ${formatSrtTime(mapTime(cue.end))}\n${body}`;
      })
      .join('\n\n');
  }

  function detectTextLanguage(text) {
    const sample = String(text || '');
    if (/[\u3040-\u309f\u30a0-\u30ff]/.test(sample)) return 'ja';
    if (/[\uac00-\ud7af]/.test(sample)) return 'ko';
    if (/[\u4e00-\u9fff]/.test(sample)) return 'zh';
    if (/[\u0e00-\u0e7f]/.test(sample)) return 'th';
    if (/[\u0400-\u04ff]/.test(sample)) return 'ru';
    return 'en';
  }

  function tokenizeText(text, langHint = 'auto') {
    const str = String(text || '');
    if (!str) return [];
    const lang = langHint === 'auto' ? detectTextLanguage(str) : langHint;

    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      try {
        const segmenter = new Intl.Segmenter(lang || 'en', { granularity: 'word' });
        const tokens = [];
        for (const seg of segmenter.segment(str)) {
          tokens.push({
            text: seg.segment,
            isWord: Boolean(seg.isWordLike)
          });
        }
        return tokens;
      } catch {
        // Fallback below
      }
    }

    const regex = /([\p{L}\p{N}]+(?:['’-][\p{L}\p{N}]+)*)|([^\p{L}\p{N}]+)/gu;
    const tokens = [];
    let m;
    while ((m = regex.exec(str)) !== null) {
      tokens.push({
        text: m[0],
        isWord: Boolean(m[1])
      });
    }
    return tokens;
  }

  function normalizeCues(cues) {
    if (!Array.isArray(cues) || !cues.length) return [];
    const sorted = cues
      .filter((c) => c && typeof c.text === 'string' && c.text.trim())
      .map((c) => ({
        start: Math.max(0, Number(c.start) || 0),
        end: Math.max(Number(c.start) || 0, Number(c.end) || (Number(c.start) || 0) + 2.5),
        text: c.text.trim()
      }))
      .sort((a, b) => a.start - b.start || a.end - b.end);

    const out = [];
    for (const c of sorted) {
      const prev = out[out.length - 1];
      if (prev && Math.abs(prev.start - c.start) < 0.15 && prev.text === c.text) {
        prev.end = Math.max(prev.end, c.end);
        continue;
      }
      out.push(c);
    }
    return out;
  }

  function resolveShortcutCueTarget(cues, timeSec, action, options = {}) {
    if (!Array.isArray(cues) || !cues.length) return -1;
    const offsetSec = Number(options.offsetSec) || 0;
    const rate = Number.isFinite(options.syncRate) && options.syncRate > 0 ? options.syncRate : 1;
    const recentJumpIndex =
      typeof options.recentJumpIndex === 'number' &&
      options.recentJumpIndex >= 0 &&
      options.recentJumpIndex < cues.length
        ? options.recentJumpIndex
        : -1;

    const activeIdx = findActiveCueIndex(cues, timeSec, offsetSec, rate);
    const nearestIdx = findNearestCueIndex(cues, timeSec, offsetSec, rate);
    const cueTime = timeSec * rate + offsetSec;
    const baseIdx = recentJumpIndex >= 0 ? recentJumpIndex : activeIdx;

    if (action === 'replay' || action === 'slow') {
      return baseIdx >= 0 ? baseIdx : Math.max(0, nearestIdx);
    }
    if (action === 'prev') {
      if (baseIdx >= 0) return Math.max(0, baseIdx - 1);
      if (cueTime < cues[0].start) return 0;
      return Math.max(0, nearestIdx);
    }
    if (action === 'next') {
      if (baseIdx >= 0) return Math.min(cues.length - 1, baseIdx + 1);
      if (cueTime < cues[0].start) return 0;
      return Math.min(cues.length - 1, nearestIdx + 1);
    }
    return baseIdx >= 0 ? baseIdx : Math.max(0, nearestIdx);
  }

  const PLAYER_UI_PHRASE_RE =
    /(?:upload\s+subtitle|sync\s+subtitle|subtitle\s+settings?|caption\s+settings?|customize\s+subtitles?|subtitles?\s*customize|playback\s+speed|auto-?generated|font\s+size|background\s+opacity|character\s+edge)/i;
  const LANG_NAME_RE =
    /(Arabic|Bulgarian|Chinese|Croatian|Czech|Danish|Dutch|English|Estonian|Finnish|French|German|Greek|Hebrew|Hindi|Hungarian|Indonesian|Italian|Japanese|Korean|Latvian|Lithuanian|Malay|Norwegian|Persian|Polish|Portuguese|Romanian|Russian|Serbian|Slovak|Slovenian|Spanish|Swedish|Thai|Turkish|Ukrainian|Vietnamese)/gi;
  const GLUED_LANGS_RE =
    /(?:Arabic|Czech|English|French|German|Italian|Japanese|Korean|Polish|Portuguese|Russian|Slovak|Spanish|Turkish)(?:Arabic|Czech|English|French|German|Italian|Japanese|Korean|Polish|Portuguese|Russian|Slovak|Spanish|Turkish)/;

  function isLikelyPlayerUiText(raw) {
    const t = String(raw || '').trim();
    if (!t) return true;
    if (isNonDialogueCueText(t)) return true;
    if (PLAYER_UI_PHRASE_RE.test(t)) return true;
    if (GLUED_LANGS_RE.test(t)) return true;
    const langs = t.match(LANG_NAME_RE);
    if (langs && new Set(langs.map((l) => l.toLowerCase())).size >= 4) return true;
    return false;
  }

  const api = {
    decodeEntities,
    cleanCueText,
    isNonDialogueCueText,
    isThumbnailTrackUrl,
    isLikelyPlayerUiText,
    parseTimestamp,
    parseVttOrSrt,
    parseYouTubeJson3,
    parseYouTubeXml,
    parseAss,
    parseSubtitles,
    normalizeCues,
    detectFormat,
    isLikelySubtitlePayload,
    findActiveCueIndex,
    findNearestCueIndex,
    resolveShortcutCueTarget,
    exportSubtitles,
    detectTextLanguage,
    tokenizeText,
    formatSrtTime,
    formatVttTime
  };

  root.CueTapParser = api;
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : window);
