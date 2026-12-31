/**
 * CueTap v1.9.0 Subtitle Auto-Sync Engine (pure JS, zero DOM dependencies).
 * Supports:
 * 1. Linear 1-point offset & 2-point FPS drift correction (computeLinearSync)
 * 2. Dual-clock capture-start video time bracketing (resolveCaptureStartVideoTime)
 * 3. Direct Word-Stream-to-Cue-Onset RANSAC alignment (alignWordStreamToCueOnsets)
 *    + improved segment-level fallback (alignByTranscriptMatch)
 * 4. High-resolution 20ms acoustic onset refinement for coarse LLM timestamps (refineOffsetWithAcousticOnset)
 * 5. Local offline Voice Activity Detection cross-correlation (alignByVadCorrelation)
 */

export const MIN_DRIFT_SPAN_SEC = 60;
export const MIN_SYNC_RATE = 0.92;
export const MAX_SYNC_RATE = 1.08;

const CONTRACTION_EXPANSIONS = {
  im: ['i', 'am'],
  ive: ['i', 'have'],
  ill: ['i', 'will'],
  id: ['i', 'would'],
  youre: ['you', 'are'],
  youve: ['you', 'have'],
  youll: ['you', 'will'],
  youd: ['you', 'would'],
  hes: ['he', 'is'],
  shes: ['she', 'is'],
  its: ['it', 'is'],
  were: ['we', 'are'],
  weve: ['we', 'have'],
  well: ['we', 'will'],
  theyre: ['they', 'are'],
  theyve: ['they', 'have'],
  theyll: ['they', 'will'],
  thats: ['that', 'is'],
  theres: ['there', 'is'],
  heres: ['here', 'is'],
  whats: ['what', 'is'],
  whos: ['who', 'is'],
  dont: ['do', 'not'],
  doesnt: ['does', 'not'],
  didnt: ['did', 'not'],
  cant: ['can', 'not'],
  cannot: ['can', 'not'],
  wont: ['will', 'not'],
  isnt: ['is', 'not'],
  arent: ['are', 'not'],
  wasnt: ['was', 'not'],
  werent: ['were', 'not'],
  havent: ['have', 'not'],
  hasnt: ['has', 'not'],
  hadnt: ['had', 'not'],
  shouldnt: ['should', 'not'],
  wouldnt: ['would', 'not'],
  couldnt: ['could', 'not'],
  lets: ['let', 'us'],
  gonna: ['going', 'to'],
  wanna: ['want', 'to'],
  gotta: ['got', 'to']
};

const WHISPER_HALLUCINATION_PHRASES = new Set([
  'thank you',
  'thank you very much',
  'thanks for watching',
  'thanks for listening',
  'thank you for watching',
  'please subscribe',
  'bye',
  'bye bye',
  'goodbye',
  'you',
  'music',
  'applause',
  'subtitles by',
  'ご視聴ありがとうございました',
  'お疲れ様でした'
]);

function roundTo(val, decimals = 2) {
  const f = 10 ** decimals;
  return Math.round(val * f) / f;
}

/**
 * Given 1 or 2 user/auto anchors [{ videoTime, cueTime }],
 * computes { offsetSec, syncRate, mode: 'offset' | 'drift', fpsHint }.
 * Forward timing formula: cueTime = videoTime * syncRate + offsetSec.
 */
export function computeLinearSync(anchors) {
  if (!Array.isArray(anchors) || anchors.length === 0) {
    return { offsetSec: 0, syncRate: 1, mode: 'offset', fpsHint: '' };
  }

  const last = anchors[anchors.length - 1];
  if (anchors.length === 1) {
    return {
      offsetSec: roundTo(last.cueTime - last.videoTime, 2),
      syncRate: 1,
      mode: 'offset',
      fpsHint: ''
    };
  }

  const first = anchors[0];
  const dv = last.videoTime - first.videoTime;
  const dc = last.cueTime - first.cueTime;

  if (Math.abs(dv) >= MIN_DRIFT_SPAN_SEC) {
    const rawRate = dc / dv;
    if (Number.isFinite(rawRate) && rawRate >= MIN_SYNC_RATE && rawRate <= MAX_SYNC_RATE) {
      const syncRate = roundTo(rawRate, 4);
      const offsetSec = roundTo(last.cueTime - last.videoTime * syncRate, 2);
      let fpsHint = '';
      if (Math.abs(syncRate - 1.0427) < 0.008) fpsHint = '23.976→25fps';
      else if (Math.abs(syncRate - 0.959) < 0.008) fpsHint = '25→23.976fps';
      else if (Math.abs(syncRate - 1) < 0.0015) {
        return {
          offsetSec: roundTo(last.cueTime - last.videoTime, 2),
          syncRate: 1,
          mode: 'offset',
          fpsHint: ''
        };
      }
      return { offsetSec, syncRate, mode: 'drift', fpsHint };
    }
  }

  return {
    offsetSec: roundTo(last.cueTime - last.videoTime, 2),
    syncRate: 1,
    mode: 'offset',
    fpsHint: ''
  };
}

/**
 * Dual-clock bracketing to compute the exact video timestamp corresponding to
 * audio sample #0 (t = 0.0s in the captured WAV/WebM clip).
 * Eliminates startup buffering skew during tabCapture/offscreen initialization!
 */
export function resolveCaptureStartVideoTime(beforeCtx, afterCtx, capture, playbackRate = 1) {
  const rate = playbackRate >= 0.25 && playbackRate <= 4 ? playbackRate : 1;
  const firstAt = Number(capture?.firstSampleAt || capture?.startedAt) || 0;
  const lastAt = Number(capture?.lastSampleAt || capture?.endedAt) || 0;
  const exactDurSec =
    Number(capture?.exactAudioDurationSec) > 0
      ? Number(capture.exactAudioDurationSec)
      : Number(capture?.actualDurationMs) > 0
      ? Number(capture.actualDurationMs) / 1000
      : 0;
  const isPcmWav = capture?.captureMode === 'pcm-wav' && Number(capture?.exactAudioDurationSec) > 0;

  let startFromBefore = NaN;
  if (Number.isFinite(beforeCtx?.currentTime)) {
    const startupDelaySec =
      firstAt && beforeCtx?.wallNow
        ? Math.max(0, Math.min(8, (firstAt - beforeCtx.wallNow) / 1000))
        : 0;
    startFromBefore = beforeCtx.currentTime + startupDelaySec * rate;
  }

  let startFromAfter = NaN;
  let tailLagSec = 0;
  if (afterCtx?.hasVideo && Number.isFinite(afterCtx.currentTime) && lastAt && afterCtx.wallNow && exactDurSec > 0) {
    tailLagSec = Math.max(0, Math.min(3, (afterCtx.wallNow - lastAt) / 1000));
    const videoTimeAtLastSample = afterCtx.currentTime - tailLagSec * rate;
    startFromAfter = Math.max(0, videoTimeAtLastSample - exactDurSec * rate);
  }

  if (Number.isFinite(startFromBefore) && Number.isFinite(startFromAfter)) {
    const clockSkewSec = roundTo(Math.abs(startFromAfter - startFromBefore), 3);
    if (isPcmWav) {
      // When both clocks closely agree, average them to cancel IPC jitter.
      // When they diverge (>0.25s), beforeCtx likely suffered startup buffering/IPC delay -> trust afterCtx back-projection!
      if (clockSkewSec <= 0.25) {
        return {
          videoTime: (startFromBefore + startFromAfter) / 2,
          source: 'dual-avg',
          clockSkewSec
        };
      }
      return {
        videoTime: startFromAfter,
        source: 'after-backproject',
        clockSkewSec
      };
    }
    if (tailLagSec <= 0.6 && clockSkewSec <= 0.5) {
      return {
        videoTime: (startFromBefore + startFromAfter) / 2,
        source: 'dual-avg',
        clockSkewSec
      };
    }
    return {
      videoTime: startFromBefore,
      source: 'before-forward',
      clockSkewSec
    };
  }

  if (Number.isFinite(startFromAfter)) {
    return { videoTime: startFromAfter, source: 'after-backproject', clockSkewSec: 0 };
  }
  return {
    videoTime: Number.isFinite(startFromBefore) ? startFromBefore : Number(beforeCtx?.currentTime) || 0,
    source: 'before-forward',
    clockSkewSec: 0
  };
}

/**
 * Strips non-spoken markup & SDH/HI speaker prefixes (e.g. "ELIZABETH:", "[LAUGHING]", "<i>", "- ")
 * so word-onset alignment anchors onto actual spoken words.
 */
export function stripSubtitleNonSpeech(text) {
  return String(text || '')
    .replace(/<[^>]+>/g, ' ')
    .replace(/\{\\[^}]*\}/g, ' ')
    .replace(/\[[^\]]*\]|\([^)]*\)|♪|♫/g, ' ')
    .replace(/(^|\r?\n)\s*(?:[-–—]\s*)?[A-Z][A-Z0-9 .'\-]{1,22}:\s*/g, '$1 ')
    .replace(/(^|\r?\n)\s*[-–—]\s+/g, '$1 ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normalizes multilingual text into comparable tokens:
 * - Latin/Cyrillic/Hangul words (lowercased, punctuation stripped)
 * - CJK / Japanese Kana character bigrams (plus unigrams for very short strings)
 */
export function tokenizeForAlignment(text) {
  const cleaned = stripSubtitleNonSpeech(text)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];

  const tokens = [];
  const cjkRuns = cleaned.match(/[\u3040-\u30ff\u3400-\u9fff]+/g) || [];
  for (const run of cjkRuns) {
    if (run.length === 1) {
      tokens.push(run);
    } else {
      for (let i = 0; i < run.length - 1; i++) {
        tokens.push(run.slice(i, i + 2));
      }
    }
  }

  const nonCjk = cleaned.replace(/[\u3040-\u30ff\u3400-\u9fff]+/g, ' ').trim();
  if (nonCjk) {
    for (const w of nonCjk.split(/\s+/)) {
      if (w.length >= 2) tokens.push(w);
    }
  }

  return tokens;
}

/**
 * Tokenizes text into an exact ordered sequence of spoken units (preserving 1-char words like "i"/"a"
 * and expanding common English contractions so "I'm" and "I am" align 1-to-1).
 */
export function tokenizeOrderedWords(text) {
  const cleaned = stripSubtitleNonSpeech(text)
    .toLowerCase()
    .replace(/['’`]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleaned) return [];
  const out = [];
  const parts = cleaned.match(/[\u3040-\u30ff\u3400-\u9fff]|[^\s\u3040-\u30ff\u3400-\u9fff]+/g) || [];
  for (const part of parts) {
    if (/^[\u3040-\u30ff\u3400-\u9fff]$/.test(part)) {
      out.push(part);
    } else if (CONTRACTION_EXPANSIONS[part]) {
      out.push(...CONTRACTION_EXPANSIONS[part]);
    } else if (part.length >= 1) {
      out.push(part);
    }
  }
  return out;
}

function normalizeWordStream(rawWords) {
  if (!Array.isArray(rawWords) || !rawWords.length) return [];
  const stream = [];
  for (const w of rawWords) {
    const start = Math.max(0, Number(w?.start) || 0);
    const end = Math.max(start, Number(w?.end) || start);
    const raw = String(w?.word || w?.text || '').trim();
    if (!raw) continue;
    const units = tokenizeOrderedWords(raw);
    if (!units.length) continue;
    const dur = Math.max(0, end - start);
    const step = units.length > 1 ? dur / units.length : dur;
    for (let i = 0; i < units.length; i++) {
      stream.push({
        word: units[i],
        raw,
        start: start + i * step,
        end: start + (i + 1) * step
      });
    }
  }
  return stream;
}

function wordMatchScore(a, b) {
  if (a === b) return 1.0;
  if (a.length >= 4 && b.length >= 4) {
    if (a.startsWith(b) || b.startsWith(a)) {
      if (Math.abs(a.length - b.length) <= 2) return 0.88;
    }
    // Single-character typo tolerance for longer words (>= 5 chars)
    if (a.length >= 5 && Math.abs(a.length - b.length) <= 1) {
      let diff = 0;
      const minL = Math.min(a.length, b.length);
      for (let i = 0; i < minL; i++) {
        if (a[i] !== b[i]) diff++;
        if (diff > 1) break;
      }
      if (diff + Math.abs(a.length - b.length) <= 1) return 0.82;
    }
  }
  return 0;
}

function tokenSimilarity(tokensA, tokensB) {
  if (!tokensA.length || !tokensB.length) return 0;
  const setA = new Set(tokensA);
  const setB = new Set(tokensB);
  let intersect = 0;
  for (const t of setA) {
    if (setB.has(t)) intersect++;
  }
  if (!intersect) return 0;
  const dice = (2 * intersect) / (setA.size + setB.size);
  const overlapMin = intersect / Math.min(setA.size, setB.size);
  // Reward high overlap when a shorter spoken segment matches inside a longer cue (or vice versa)
  return 0.65 * dice + 0.35 * overlapMin;
}

function weightedMedian(items, getVal, getWeight) {
  if (!items.length) return 0;
  const sorted = [...items].sort((a, b) => getVal(a) - getVal(b));
  const totalW = sorted.reduce((s, it) => s + Math.max(1e-6, getWeight(it)), 0);
  const half = totalW * 0.5;
  let acc = 0;
  for (let i = 0; i < sorted.length; i++) {
    acc += Math.max(1e-6, getWeight(sorted[i]));
    if (acc >= half) return getVal(sorted[i]);
  }
  return getVal(sorted[sorted.length - 1]);
}

function isLikelyHallucinationText(text) {
  const norm = stripSubtitleNonSpeech(text)
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return !norm || WHISPER_HALLUCINATION_PHRASES.has(norm);
}

/**
 * Builds a clean, music-free 0..1 speech-activity envelope directly from AI STT
 * word/segment timestamps. Enables accurate alignment even across different
 * languages (e.g. English movie audio + Chinese subtitle file).
 */
export function buildSpeechEnvelopeFromSegments(segments, words, durationSec, frameMs = 100) {
  const dt = Math.max(0.02, (Number(frameMs) || 100) / 1000);
  const totalSec = Math.max(3, Number(durationSec) || 10);
  const n = Math.max(30, Math.round(totalSec / dt));
  const env = new Array(n).fill(0);

  const spans =
    Array.isArray(words) && words.length >= 4
      ? words
          .map((w) => ({
            start: Number(w.start) || 0,
            end: Math.max(Number(w.end) || 0, (Number(w.start) || 0) + 0.12)
          }))
          .filter((w) => w.end > w.start)
      : Array.isArray(segments)
      ? segments
          .map((s) => ({ start: Number(s.start) || 0, end: Number(s.end) || 0 }))
          .filter((s) => s.end > s.start)
      : [];

  if (!spans.length) return [];

  for (const sp of spans) {
    const i0 = Math.max(0, Math.floor(sp.start / dt));
    const i1 = Math.min(n - 1, Math.ceil(sp.end / dt));
    for (let i = i0; i <= i1; i++) {
      env[i] = 1;
    }
  }
  return env;
}

/**
 * Stage 1 Primary Aligner (zero mid-cue interpolation):
 * Matches Whisper's flattened word-timestamp stream directly against exact subtitle cue
 * openings (including misheard-first-word recovery), giving at most ONE onset vote per
 * distinct cue, then solves via tight ±0.35s RANSAC clustering + weighted median.
 */
export function alignWordStreamToCueOnsets(rawWords, cues, captureStartVideoTime, options = {}) {
  const stream = normalizeWordStream(rawWords);
  if (stream.length < 2 || !Array.isArray(cues) || !cues.length) {
    return null;
  }

  const maxSearchSec = options.maxSearchSec ?? 240;
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;
  const centerCueTime = captureStartVideoTime * currentSyncRate + currentOffsetSec;

  const fullTranscript = stream.map((w) => w.word).join(' ');
  const hallucinationClip = isLikelyHallucinationText(fullTranscript);

  const isContentWordUnit = (w) => w.length >= 3 || /[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(w);

  // Align cue.words[cueStartIdx..] forward against stream[streamStartIdx..]
  const scoreForwardAlignment = (cueWords, cueStartIdx, streamStartIdx) => {
    let ci = cueStartIdx;
    let si = streamStartIdx;
    let scoreSum = 0;
    let matched = 0;
    let matchedLong = 0;
    let missesInRow = 0;
    let lastMatchedSi = streamStartIdx;
    const comparable = Math.min(cueWords.length - cueStartIdx, stream.length - streamStartIdx);
    if (comparable < 2) return null;

    while (ci < cueWords.length && si < stream.length) {
      const direct = wordMatchScore(cueWords[ci], stream[si].word);
      if (direct >= 0.8) {
        scoreSum += direct;
        matched++;
        if (isContentWordUnit(cueWords[ci])) matchedLong++;
        lastMatchedSi = si;
        ci++;
        si++;
        missesInRow = 0;
        continue;
      }
      // 1-word lookahead for minor insertion or deletion (e.g. filler word "uh" or dropped article)
      const skipStream = si + 1 < stream.length ? wordMatchScore(cueWords[ci], stream[si + 1].word) : 0;
      const skipCue = ci + 1 < cueWords.length ? wordMatchScore(cueWords[ci + 1], stream[si].word) : 0;
      if (skipStream >= 0.85 && skipStream >= skipCue) {
        scoreSum += skipStream * 0.9;
        matched++;
        if (isContentWordUnit(cueWords[ci])) matchedLong++;
        lastMatchedSi = si + 1;
        ci++;
        si += 2;
        missesInRow = 0;
      } else if (skipCue >= 0.85) {
        scoreSum += skipCue * 0.9;
        matched++;
        if (isContentWordUnit(cueWords[ci + 1])) matchedLong++;
        lastMatchedSi = si;
        ci += 2;
        si++;
        missesInRow = 0;
      } else {
        missesInRow++;
        ci++;
        si++;
        if (missesInRow >= 3 && matched < 2) break;
      }
    }

    const coverage = matched / comparable;
    const sim = scoreSum / comparable;
    // Also guard against stretched false matches across huge gaps (> cue duration + 3.5s)
    const spanSec = stream[lastMatchedSi].end - stream[streamStartIdx].start;
    return { matched, matchedLong, comparable, coverage, sim, lastMatchedSi, spanSec };
  };

  const searchRadius = (radiusSec) => {
    const votes = [];
    for (let idx = 0; idx < cues.length; idx++) {
      const c = cues[idx];
      if (Number.isFinite(radiusSec) && (c.end < centerCueTime - radiusSec || c.start > centerCueTime + radiusSec)) {
        continue;
      }
      const cWords = tokenizeOrderedWords(c.text);
      if (cWords.length < 2) continue;

      let bestCueMatch = null;
      const maxReasonableSpan = Math.max(4.5, (c.end - c.start) / playbackRate + 3.5);

      for (let k = 0; k < stream.length; k++) {
        // Case A: Direct cue onset — stream[k] matches cWords[0]
        if (wordMatchScore(cWords[0], stream[k].word) >= 0.82) {
          const aln = scoreForwardAlignment(cWords, 0, k);
          if (aln && aln.spanSec <= maxReasonableSpan) {
            const minMatched = cWords.length <= 3 ? 2 : 3;
            const minCov = cWords.length <= 3 ? 0.66 : 0.54;
            if (aln.matched >= minMatched && aln.coverage >= minCov && aln.matchedLong >= 1) {
              const rank = aln.sim * Math.sqrt(aln.matched) * 1.15;
              if (!bestCueMatch || rank > bestCueMatch.rank) {
                bestCueMatch = {
                  rank,
                  onsetSec: stream[k].start,
                  sim: aln.sim,
                  matched: aln.matched,
                  coverage: aln.coverage,
                  exactFirstWord: true,
                  startWordIdx: k,
                  endWordIdx: aln.lastMatchedSi
                };
              }
            }
          }
        }

        // Case B: Misheard word 0 recovery — stream[k] matches cWords[1], and stream[k-1] is adjacent (<0.38s)
        if (
          k >= 1 &&
          cWords.length >= 3 &&
          wordMatchScore(cWords[0], stream[k - 1].word) < 0.82 &&
          wordMatchScore(cWords[1], stream[k].word) >= 0.85 &&
          stream[k].start - stream[k - 1].end <= 0.38
        ) {
          const aln = scoreForwardAlignment(cWords, 1, k);
          if (aln && aln.spanSec <= maxReasonableSpan && aln.matched >= 3 && aln.coverage >= 0.65 && aln.matchedLong >= 2) {
            const rank = aln.sim * Math.sqrt(aln.matched) * 0.9;
            if (!bestCueMatch || rank > bestCueMatch.rank) {
              bestCueMatch = {
                rank,
                onsetSec: stream[k - 1].start,
                sim: aln.sim * 0.94,
                matched: aln.matched,
                coverage: aln.coverage,
                exactFirstWord: false,
                startWordIdx: k - 1,
                endWordIdx: aln.lastMatchedSi
              };
            }
          }
        }
      }

      if (bestCueMatch) {
        const speechVideoTime = captureStartVideoTime + bestCueMatch.onsetSec * playbackRate;
        const offsetSec = c.start - speechVideoTime * currentSyncRate;
        const onsetBonus = bestCueMatch.onsetSec >= 0.12 ? 1.25 : 0.88;
        const firstWordBonus = bestCueMatch.exactFirstWord ? 1.15 : 0.82;
        const lenFactor = Math.min(2.6, Math.sqrt(bestCueMatch.matched) / 1.5);
        const proxFactor = 0.86 + 0.14 / (1 + Math.abs(offsetSec - currentOffsetSec) / 240);
        const matchedPhrase = stream
          .slice(bestCueMatch.startWordIdx, bestCueMatch.endWordIdx + 1)
          .map((w) => w.raw)
          .join(' ')
          .trim();

        votes.push({
          cueIdx: idx,
          offsetSec,
          sim: Math.min(1, bestCueMatch.sim),
          matched: bestCueMatch.matched,
          weight: bestCueMatch.sim * bestCueMatch.sim * lenFactor * onsetBonus * firstWordBonus * proxFactor,
          segText: matchedPhrase,
          cueText: c.text
        });
      }
    }

    if (!votes.length) return null;

    // Tight ±0.35s RANSAC clustering across DISTINCT cues (multi-cue consensus wins decisively!)
    let bestCluster = null;
    for (const anchor of votes) {
      const members = votes.filter((v) => Math.abs(v.offsetSec - anchor.offsetSec) <= 0.35);
      const distinctCount = members.length; // Each cueIdx produced at most 1 vote
      const baseWeight = members.reduce((s, m) => s + m.weight, 0);
      const multiCueBoost = 1 + 0.55 * Math.min(5, distinctCount - 1);
      const clusterScore = baseWeight * multiCueBoost;
      if (!bestCluster || clusterScore > bestCluster.clusterScore) {
        bestCluster = { members, distinctCount, baseWeight, clusterScore };
      }
    }

    const topVote = bestCluster.members.reduce((a, b) => (b.sim * b.matched > a.sim * a.matched ? b : a));
    const medianOffset = weightedMedian(
      bestCluster.members,
      (m) => m.offsetSec,
      (m) => m.weight
    );
    const consensusBonus = Math.min(0.24, (bestCluster.distinctCount - 1) * 0.08);
    const confidence = Math.min(0.99, roundTo(topVote.sim * 0.92 + consensusBonus, 2));

    return {
      bestCluster,
      topVote,
      medianOffset,
      confidence,
      lockedCueCount: bestCluster.distinctCount
    };
  };

  let hit = searchRadius(maxSearchSec);
  const weakLocal =
    !hit ||
    (hit.lockedCueCount === 1 && hit.topVote.sim < 0.72) ||
    hit.confidence < 0.58;
  if (weakLocal && Number.isFinite(maxSearchSec)) {
    const fullHit = searchRadius(Infinity);
    if (
      fullHit &&
      (!hit ||
        fullHit.lockedCueCount > hit.lockedCueCount ||
        fullHit.bestCluster.clusterScore > hit.bestCluster.clusterScore * 1.15)
    ) {
      hit = fullHit;
    }
  }

  if (!hit) return null;

  // Reject single-cue Whisper silence hallucinations (e.g. "Thank you." on music)
  if (hallucinationClip && hit.lockedCueCount < 2) {
    return null;
  }

  // Single short cue match with low uniqueness shouldn't override cleanly; require solid match
  if (hit.lockedCueCount === 1 && hit.topVote.matched < 3 && hit.topVote.sim < 0.78) {
    return null;
  }

  const finalOffsetSec = roundTo(hit.medianOffset, 2);
  return {
    ok: true,
    offsetSec: finalOffsetSec,
    syncRate: currentSyncRate,
    alreadySynced: Math.abs(finalOffsetSec - currentOffsetSec) <= 0.18,
    confidence: hit.confidence,
    wordAnchored: true,
    lockedCueCount: hit.lockedCueCount,
    matchedText: hit.topVote.segText.slice(0, 60),
    matchedCueText: hit.topVote.cueText.slice(0, 60),
    method: 'ai-stt'
  };
}

/**
 * Aligns transcribed speech segments [{ start, end, text }] (and optional word-level
 * timestamps [{ word, start, end }]) relative to captureStartVideoTime against full
 * subtitle cues [{ start, end, text }].
 * Uses Stage 1 direct cue-onset word-stream alignment when word timestamps exist,
 * and falls back to Stage 2 cleaned segment-level alignment (no mid-cue linear interpolation spam).
 */
export function alignByTranscriptMatch(segments, cues, captureStartVideoTime, options = {}) {
  const maxSearchSec = options.maxSearchSec ?? 240;
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;
  const rawWords = Array.isArray(options.words) ? options.words : [];

  if ((!Array.isArray(segments) || !segments.length) && !rawWords.length) {
    return { ok: false, reason: '缺少語音辨識文字或字幕內容' };
  }
  if (!Array.isArray(cues) || !cues.length) {
    return { ok: false, reason: '缺少語音辨識文字或字幕內容' };
  }

  // Stage 1: Direct Word-Stream-to-Cue-Onset Alignment (zero mid-cue interpolation!)
  if (rawWords.length >= 2) {
    const onsetRes = alignWordStreamToCueOnsets(rawWords, cues, captureStartVideoTime, options);
    if (onsetRes?.ok) {
      return onsetRes;
    }
  }

  // Stage 2: Segment-level alignment (for Gemini Audio or mid-cue fallback)
  const words = rawWords
    .map((w) => ({
      start: Math.max(0, Number(w.start) || 0),
      end: Math.max(0, Number(w.end) || 0),
      raw: String(w.word || w.text || '').trim(),
      tokens: tokenizeForAlignment(w.word || w.text || '')
    }))
    .filter((w) => w.raw && w.end >= w.start);

  const rawSegs = Array.isArray(segments) ? segments : [];
  const validSegs = rawSegs
    .map((s) => {
      let start = Math.max(0, Number(s.start) || 0);
      let end = Math.max(start, Number(s.end) || 0);
      const text = String(s.text || '').trim();
      const tokens = tokenizeForAlignment(text);

      if (words.length && tokens.length >= 2) {
        const segWords = words.filter((w) => w.start >= start - 0.15 && w.end <= end + 0.25);
        if (segWords.length) {
          start = segWords[0].start;
          end = Math.max(start + 0.1, segWords[segWords.length - 1].end);
        }
      }
      return { start, end, text, tokens };
    })
    .filter((s) => s.tokens.length >= 2);

  if (!validSegs.length) {
    return { ok: false, reason: '此片段未辨識到足夠對話內容，請在有人說話時重試' };
  }

  const probeSegs = [...validSegs];
  if (validSegs.length > 1) {
    const allText = validSegs.map((s) => s.text).join(' ');
    const combinedTokens = tokenizeForAlignment(allText);
    if (combinedTokens.length >= 4) {
      probeSegs.push({
        start: validSegs[0].start,
        end: validSegs[validSegs.length - 1].end,
        text: allText,
        tokens: combinedTokens,
        isCombined: true
      });
    }
  }

  const centerCueTime = captureStartVideoTime * currentSyncRate + currentOffsetSec;

  const estimateMatchedCueTime = (seg, cand) => {
    // Find earliest aligned token among seg.tokens[0..2] so a misheard word 0 doesn't break alignment
    let firstIdx = -1;
    let segLeadOffset = 0;
    for (let j = 0; j < Math.min(3, seg.tokens.length); j++) {
      const idx = cand.tokens.indexOf(seg.tokens[j]);
      if (idx >= 0) {
        firstIdx = idx;
        segLeadOffset = j;
        break;
      }
    }
    const effectiveCueIdx = Math.max(0, firstIdx - segLeadOffset);

    // For 2-cue merged candidates, never linearly interpolate across the silent gap between c1 and c2!
    if (cand.splitIdx != null && firstIdx >= cand.splitIdx && cand.c2Start != null) {
      const c2Len = Math.max(1, cand.tokens.length - cand.splitIdx);
      const localIdx = Math.max(0, effectiveCueIdx - cand.splitIdx);
      if (localIdx === 0) return cand.c2Start;
      const frac = Math.min(0.85, localIdx / c2Len);
      return cand.c2Start + frac * Math.max(0.4, cand.end - cand.c2Start);
    }

    // If segment starts right at 0.0s (recording likely cut mid-sentence) and matches the tail of a longer cue
    if (seg.start < 0.25 && cand.tokens.length >= seg.tokens.length + 2) {
      if (effectiveCueIdx > 0) {
        const spanEnd = cand.c1End != null ? cand.c1End : cand.end;
        const spanLen = cand.splitIdx != null ? cand.splitIdx : cand.tokens.length;
        const frac = Math.min(0.85, effectiveCueIdx / Math.max(1, spanLen));
        return cand.start + frac * Math.max(0.5, spanEnd - cand.start);
      }
      if (seg.end > 0.4 && cand.end > cand.start) {
        return Math.max(cand.start, cand.end - seg.end * playbackRate * currentSyncRate);
      }
    }
    return cand.start;
  };

  const runSearch = (radiusSec) => {
    const windowCues = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (!Number.isFinite(radiusSec) || (c.end >= centerCueTime - radiusSec && c.start <= centerCueTime + radiusSec)) {
        windowCues.push({ idx: i, start: c.start, end: c.end, text: c.text, tokens: tokenizeForAlignment(c.text) });
      }
    }
    if (!windowCues.length) return [];

    const candidates = [];
    for (let i = 0; i < windowCues.length; i++) {
      const c1 = windowCues[i];
      if (c1.tokens.length >= 2) {
        candidates.push({ start: c1.start, end: c1.end, text: c1.text, tokens: c1.tokens });
      }
      if (i + 1 < windowCues.length) {
        const c2 = windowCues[i + 1];
        if (c2.start - c1.end <= 4.0) {
          const mergedTokens = [...c1.tokens, ...c2.tokens];
          if (mergedTokens.length >= 3) {
            candidates.push({
              start: c1.start,
              end: c2.end,
              c1End: c1.end,
              c2Start: c2.start,
              splitIdx: c1.tokens.length,
              text: `${c1.text} ${c2.text}`,
              tokens: mergedTokens
            });
          }
        }
      }
    }

    const votes = [];
    for (const seg of probeSegs) {
      if (isLikelyHallucinationText(seg.text) && probeSegs.length === 1) continue;
      let best = null;
      let secondScore = 0;
      for (const cand of candidates) {
        const sim = tokenSimilarity(seg.tokens, cand.tokens);
        const dist = Math.abs(cand.start - centerCueTime);
        if (
          !best ||
          sim > best.sim + 0.015 ||
          (Math.abs(sim - best.sim) <= 0.015 && dist < best.dist)
        ) {
          if (best && best.sim > secondScore) secondScore = best.sim;
          best = { sim, cand, dist };
        } else if (sim > secondScore) {
          secondScore = sim;
        }
      }
      const minSim = seg.tokens.length <= 3 ? 0.52 : 0.36;
      if (best && best.sim >= minSim) {
        const speechVideoTime = captureStartVideoTime + seg.start * playbackRate;
        const matchedCueTime = estimateMatchedCueTime(seg, best.cand);
        const offsetSec = matchedCueTime - speechVideoTime * currentSyncRate;
        const lengthFactor = Math.min(2.4, Math.sqrt(seg.tokens.length) / 1.9);
        const uniqueness = Math.max(0.45, best.sim - secondScore * 0.55);
        const onsetWeight = seg.start >= 0.25 ? 1.25 : 0.78;
        const probeWeight = seg.isCombined ? 1.05 : 1;
        const proxFactor = 0.85 + 0.15 / (1 + Math.abs(offsetSec - currentOffsetSec) / 240);
        votes.push({
          offsetSec,
          sim: best.sim,
          weight: best.sim * best.sim * lengthFactor * uniqueness * onsetWeight * probeWeight * proxFactor,
          segText: seg.text,
          cueText: best.cand.text
        });
      }
    }
    return votes;
  };

  let votes = runSearch(maxSearchSec);
  const bestLocalSim = votes.reduce((m, v) => (v.sim > m ? v.sim : m), 0);
  if (bestLocalSim < 0.58) {
    const fullVotes = runSearch(Infinity);
    const bestFullSim = fullVotes.reduce((m, v) => (v.sim > m ? v.sim : m), 0);
    if (bestFullSim > bestLocalSim + 0.08 || !votes.length) {
      votes = fullVotes;
    }
  }
  if (!votes.length) {
    return { ok: false, reason: '找不到與語音相符的字幕台詞（可能字幕語言與配音不同，或字幕缺失）' };
  }

  // Cluster votes within ±0.55s and pick weighted median for outlier robustness
  let bestCluster = null;
  for (const anchor of votes) {
    const members = votes.filter((v) => Math.abs(v.offsetSec - anchor.offsetSec) <= 0.55);
    const totalWeight = members.reduce((sum, m) => sum + m.weight, 0);
    if (!bestCluster || totalWeight > bestCluster.totalWeight) {
      bestCluster = { members, totalWeight };
    }
  }

  const medianOffset = weightedMedian(
    bestCluster.members,
    (m) => m.offsetSec,
    (m) => m.weight
  );
  const topVote = bestCluster.members.reduce((a, b) => (b.sim > a.sim ? b : a));
  const consensusBonus = Math.min(0.22, (bestCluster.members.length - 1) * 0.06);
  const confidence = Math.min(0.99, roundTo(topVote.sim + consensusBonus, 2));

  if (confidence < 0.40) {
    return { ok: false, reason: '語音比對信心度偏低，請在對話較清楚的片段重試' };
  }

  const finalOffsetSec = roundTo(medianOffset, 2);
  return {
    ok: true,
    offsetSec: finalOffsetSec,
    syncRate: currentSyncRate,
    alreadySynced: Math.abs(finalOffsetSec - currentOffsetSec) <= 0.18,
    confidence,
    wordAnchored: words.length > 0,
    lockedCueCount: bestCluster.members.length,
    matchedText: topVote.segText.slice(0, 60),
    matchedCueText: topVote.cueText.slice(0, 60),
    method: 'ai-stt'
  };
}

/**
 * High-resolution 20ms acoustic onset refinement for coarse LLM segment timestamps
 * (e.g. Gemini Audio, which lacks forced-aligned Whisper word timestamps and can drift ±0.5–1.5s).
 * Searches ONLY a tight ±1.8s neighborhood around the text-verified coarseOffsetSec so it
 * never suffers from global multi-peak ambiguity!
 */
export function refineOffsetWithAcousticOnset(
  coarseOffsetSec,
  fineVadEnvelope,
  fineFrameMs,
  cues,
  captureStartVideoTime,
  options = {}
) {
  const maxRefineSec = options.maxRefineSec ?? 1.8;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;

  if (!Array.isArray(fineVadEnvelope) || fineVadEnvelope.length < 60 || !Array.isArray(cues) || !cues.length) {
    return { applied: false, offsetSec: coarseOffsetSec, deltaSec: 0 };
  }

  const dtSec = Math.max(0.01, ((Number(fineFrameMs) || 20) / 1000) * playbackRate * currentSyncRate);
  const n = fineVadEnvelope.length;
  const durationSec = n * dtSec;

  let sumA = 0;
  for (let i = 0; i < n; i++) sumA += Number(fineVadEnvelope[i]) || 0;
  const meanA = sumA / n;
  let normA2 = 0;
  const zeroMeanA = new Float64Array(n);
  const onsetA = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const v = Number(fineVadEnvelope[i]) || 0;
    const prev = i > 0 ? Number(fineVadEnvelope[i - 1]) || 0 : v;
    const d = v - meanA;
    zeroMeanA[i] = d;
    normA2 += d * d;
    onsetA[i] = Math.max(0, v - prev);
  }
  const stdA = Math.sqrt(normA2 / n);
  if (stdA < 0.06) {
    return { applied: false, offsetSec: coarseOffsetSec, deltaSec: 0 };
  }
  const normA = Math.sqrt(normA2);

  // Smooth 20ms onset with 5-tap kernel (±40ms)
  const smoothOnsetA = new Float64Array(n);
  let sumOA = 0;
  for (let i = 0; i < n; i++) {
    const m2 = i >= 2 ? onsetA[i - 2] : 0;
    const m1 = i >= 1 ? onsetA[i - 1] : 0;
    const p1 = i + 1 < n ? onsetA[i + 1] : 0;
    const p2 = i + 2 < n ? onsetA[i + 2] : 0;
    const val = 0.1 * m2 + 0.2 * m1 + 0.4 * onsetA[i] + 0.2 * p1 + 0.1 * p2;
    smoothOnsetA[i] = val;
    sumOA += val;
  }
  const meanOA = sumOA / n;
  let normOA2 = 0;
  for (let i = 0; i < n; i++) {
    smoothOnsetA[i] -= meanOA;
    normOA2 += smoothOnsetA[i] * smoothOnsetA[i];
  }
  const normOA = Math.sqrt(normOA2);

  const centerCueTime = captureStartVideoTime * currentSyncRate + coarseOffsetSec;
  const gridStart = centerCueTime - maxRefineSec;
  const totalGridFrames = Math.ceil((2 * maxRefineSec + durationSec) / dtSec) + 2;
  const subVec = new Float64Array(totalGridFrames);
  const subOnset = new Float64Array(totalGridFrames);

  for (const c of cues) {
    if (c.end < gridStart || c.start > gridStart + totalGridFrames * dtSec) continue;
    const i0 = Math.max(0, Math.floor((c.start - gridStart) / dtSec));
    const i1 = Math.min(totalGridFrames - 1, Math.ceil((c.end - gridStart) / dtSec));
    for (let i = i0; i <= i1; i++) subVec[i] = 1;
    // Blur cue onset across ±40ms to match smoothed speech onset
    for (let off = -2; off <= 2; off++) {
      const idx = i0 + off;
      if (idx >= 0 && idx < totalGridFrames) {
        const w = off === 0 ? 1 : Math.abs(off) === 1 ? 0.65 : 0.3;
        subOnset[idx] = Math.max(subOnset[idx], w);
      }
    }
  }

  const maxLagFrames = Math.min(totalGridFrames - n, Math.floor((2 * maxRefineSec) / dtSec));
  if (maxLagFrames <= 0) {
    return { applied: false, offsetSec: coarseOffsetSec, deltaSec: 0 };
  }

  const scores = new Float64Array(maxLagFrames + 1);
  let bestLag = -1;
  let bestScore = -Infinity;
  const useOnset = normOA > 1e-4;

  for (let lag = 0; lag <= maxLagFrames; lag++) {
    let sumB = 0;
    let sumOB = 0;
    for (let i = 0; i < n; i++) {
      sumB += subVec[lag + i];
      if (useOnset) sumOB += subOnset[lag + i];
    }
    const meanB = sumB / n;
    const meanOB = useOnset ? sumOB / n : 0;

    let dot = 0;
    let normB2 = 0;
    let dotO = 0;
    let normOB2 = 0;
    for (let i = 0; i < n; i++) {
      const db = subVec[lag + i] - meanB;
      dot += zeroMeanA[i] * db;
      normB2 += db * db;
      if (useOnset) {
        const dob = subOnset[lag + i] - meanOB;
        dotO += smoothOnsetA[i] * dob;
        normOB2 += dob * dob;
      }
    }
    const presScore = normB2 > 1e-6 ? dot / (normA * Math.sqrt(normB2)) : 0;
    const onsetScore = useOnset && normOB2 > 1e-6 ? dotO / (normOA * Math.sqrt(normOB2)) : 0;
    const score = useOnset ? presScore * 0.58 + onsetScore * 0.42 : presScore;
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const zeroLag = Math.max(0, Math.min(maxLagFrames, Math.round(maxRefineSec / dtSec)));
  const coarseScore = scores[zeroLag];
  const sorted = Array.from(scores).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const deltaSec = roundTo(bestLag * dtSec - maxRefineSec, 2);

  const improved =
    bestLag >= 0 &&
    bestScore >= 0.30 &&
    bestScore >= coarseScore + 0.05 &&
    bestScore - median >= 0.12 &&
    Math.abs(deltaSec) >= 0.06 &&
    Math.abs(deltaSec) <= maxRefineSec;

  if (!improved) {
    return {
      applied: false,
      offsetSec: coarseOffsetSec,
      deltaSec: 0,
      coarseScore: roundTo(coarseScore, 3),
      bestScore: roundTo(bestScore, 3)
    };
  }

  return {
    applied: true,
    offsetSec: roundTo(coarseOffsetSec + deltaSec, 2),
    deltaSec,
    coarseScore: roundTo(coarseScore, 3),
    bestScore: roundTo(bestScore, 3)
  };
}

/**
 * Counts distinct speech bursts (separated by >= 0.3s low-energy gaps) so
 * single-burst clips cannot produce ambiguous matches across sparse movie tracks.
 */
function countDistinctSpeechBursts(vadEnvelope, meanA, stdA, dtSec) {
  const highTh = meanA + 0.35 * stdA;
  const lowTh = meanA + 0.1 * stdA;
  const minBurstFrames = Math.max(2, Math.round(0.2 / dtSec));
  const minGapFrames = Math.max(2, Math.round(0.3 / dtSec));

  let bursts = 0;
  let inBurst = false;
  let burstLen = 0;
  let gapLen = minGapFrames;

  for (let i = 0; i < vadEnvelope.length; i++) {
    const v = Number(vadEnvelope[i]) || 0;
    if (!inBurst) {
      if (v >= highTh && gapLen >= minGapFrames) {
        inBurst = true;
        burstLen = 1;
      } else {
        gapLen++;
      }
    } else {
      if (v >= lowTh) {
        burstLen++;
      } else {
        if (burstLen >= minBurstFrames) bursts++;
        inBurst = false;
        burstLen = 0;
        gapLen = 1;
      }
    }
  }
  if (inBurst && burstLen >= minBurstFrames) bursts++;
  return bursts;
}

/**
 * Aligns a 0..1 Voice Activity Detection envelope (sampled every frameMs)
 * against subtitle cue speech-presence + onset edges using Normalized Cross-Correlation (NCC)
 * with strict z-score, second-peak uniqueness margin, burst-count, and already-in-sync protection.
 */
export function alignByVadCorrelation(vadEnvelope, frameMs, cues, captureStartVideoTime, options = {}) {
  const isAiVad = options.methodTag === 'ai-vad';
  const maxShiftSec = options.maxShiftSec ?? (isAiVad ? 60 : 30);
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;
  const minScore = options.minScore ?? (isAiVad ? 0.30 : 0.38);
  const minZScore = options.minZScore ?? (isAiVad ? 2.3 : 2.8);
  const minPeakMargin = options.minPeakMargin ?? (isAiVad ? 0.05 : 0.09);

  if (!Array.isArray(vadEnvelope) || vadEnvelope.length < 25 || !Array.isArray(cues) || !cues.length) {
    return { ok: false, reason: '收音長度不足或無字幕資料' };
  }

  // Each wall-clock sample frameMs covers frameMs * playbackRate * currentSyncRate seconds of cue timeline
  const dtSec = Math.max(0.02, ((Number(frameMs) || 100) / 1000) * playbackRate * currentSyncRate);
  const n = vadEnvelope.length;
  const durationSec = n * dtSec;

  // Presence signal (zero-mean) + speech onset signal (positive derivative, blurred ±1 frame)
  let sumA = 0;
  for (let i = 0; i < n; i++) sumA += Number(vadEnvelope[i]) || 0;
  const meanA = sumA / n;
  let normA2 = 0;
  const zeroMeanA = new Float64Array(n);
  const onsetA = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const val = Number(vadEnvelope[i]) || 0;
    const prev = i > 0 ? Number(vadEnvelope[i - 1]) || 0 : val;
    const d = val - meanA;
    zeroMeanA[i] = d;
    normA2 += d * d;
    onsetA[i] = Math.max(0, val - prev);
  }
  const stdA = Math.sqrt(normA2 / n);
  if (stdA < 0.06) {
    return { ok: false, reason: '此片段人聲停頓不明顯（靜音或背景音樂過大），請於角色對話段落重試' };
  }
  const normA = Math.sqrt(normA2);

  // Require at least 2 distinct speech bursts so a single sentence cannot falsely match any random cue in the movie
  const burstCount = countDistinctSpeechBursts(vadEnvelope, meanA, stdA, dtSec);
  if (burstCount < 2) {
    return {
      ok: false,
      reason:
        '此片段僅偵測到單段人聲，本機波形無法唯一辨識時間差。請在連續多句對話段落重試，或至側欄設定免費 Groq API Key 啟用高精度 AI 詞級自動對軸！'
    };
  }

  // Smooth onsetA by 3-tap kernel so ±0.1s jitter still correlates sharply
  const smoothOnsetA = new Float64Array(n);
  let sumOA = 0;
  for (let i = 0; i < n; i++) {
    const p = i > 0 ? onsetA[i - 1] : 0;
    const nx = i + 1 < n ? onsetA[i + 1] : 0;
    const v = 0.25 * p + 0.5 * onsetA[i] + 0.25 * nx;
    smoothOnsetA[i] = v;
    sumOA += v;
  }
  const meanOA = sumOA / n;
  let normOA2 = 0;
  for (let i = 0; i < n; i++) {
    smoothOnsetA[i] -= meanOA;
    normOA2 += smoothOnsetA[i] * smoothOnsetA[i];
  }
  const normOA = Math.sqrt(normOA2);

  // Build subtitle speech-presence vector & cue-onset vector on the same dtSec grid
  const centerCueTime = captureStartVideoTime * currentSyncRate + currentOffsetSec;
  const gridStart = centerCueTime - maxShiftSec;
  const totalGridFrames = Math.ceil((2 * maxShiftSec + durationSec) / dtSec) + 2;
  const subVec = new Float64Array(totalGridFrames);
  const subOnset = new Float64Array(totalGridFrames);

  for (const c of cues) {
    if (c.end < gridStart || c.start > gridStart + totalGridFrames * dtSec) continue;
    const i0 = Math.max(0, Math.floor((c.start - gridStart) / dtSec));
    const i1 = Math.min(totalGridFrames - 1, Math.ceil((c.end - gridStart) / dtSec));
    for (let i = i0; i <= i1; i++) {
      subVec[i] = 1;
    }
    if (i0 >= 0 && i0 < totalGridFrames) {
      subOnset[i0] = 1;
      if (i0 > 0) subOnset[i0 - 1] = Math.max(subOnset[i0 - 1], 0.5);
      if (i0 + 1 < totalGridFrames) subOnset[i0 + 1] = Math.max(subOnset[i0 + 1], 0.5);
    }
  }

  const maxLagFrames = Math.min(totalGridFrames - n, Math.floor((2 * maxShiftSec) / dtSec));
  if (maxLagFrames <= 0) {
    return { ok: false, reason: '字幕範圍不足以進行波形比對' };
  }

  const scores = new Float64Array(maxLagFrames + 1);
  let bestLag = -1;
  let bestScore = -Infinity;
  let scoreSum = 0;
  let scoreSqSum = 0;
  const useOnset = normOA > 1e-4;

  for (let lag = 0; lag <= maxLagFrames; lag++) {
    let sumB = 0;
    let sumOB = 0;
    for (let i = 0; i < n; i++) {
      sumB += subVec[lag + i];
      if (useOnset) sumOB += subOnset[lag + i];
    }
    const meanB = sumB / n;
    const meanOB = useOnset ? sumOB / n : 0;

    let dot = 0;
    let normB2 = 0;
    let dotO = 0;
    let normOB2 = 0;
    for (let i = 0; i < n; i++) {
      const db = subVec[lag + i] - meanB;
      dot += zeroMeanA[i] * db;
      normB2 += db * db;
      if (useOnset) {
        const dob = subOnset[lag + i] - meanOB;
        dotO += smoothOnsetA[i] * dob;
        normOB2 += dob * dob;
      }
    }
    const presScore = normB2 > 1e-6 ? dot / (normA * Math.sqrt(normB2)) : 0;
    const onsetScore = useOnset && normOB2 > 1e-6 ? dotO / (normOA * Math.sqrt(normOB2)) : 0;
    const score = useOnset ? presScore * 0.72 + onsetScore * 0.28 : presScore;

    scores[lag] = score;
    scoreSum += score;
    scoreSqSum += score * score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  const count = maxLagFrames + 1;
  const meanScore = scoreSum / count;
  const stdScore = Math.sqrt(Math.max(1e-8, scoreSqSum / count - meanScore * meanScore));
  const zScore = (bestScore - meanScore) / stdScore;

  // Check second-highest independent peak (>= 2.5s away) to reject ambiguous multi-peak matches
  const excludeFrames = Math.max(3, Math.ceil(2.5 / dtSec));
  let secondBestScore = -Infinity;
  for (let lag = 0; lag <= maxLagFrames; lag++) {
    if (Math.abs(lag - bestLag) <= excludeFrames) continue;
    if (scores[lag] > secondBestScore) secondBestScore = scores[lag];
  }
  const peakMargin = bestScore - (Number.isFinite(secondBestScore) ? secondBestScore : 0);

  // Already-in-sync protection: measure best correlation within ±1.2s of current offset
  const zeroLag = Math.round(maxShiftSec / dtSec);
  const nearFrames = Math.max(2, Math.ceil(1.2 / dtSec));
  let nearZeroBestScore = -Infinity;
  let nearZeroBestLag = zeroLag;
  for (let lag = Math.max(0, zeroLag - nearFrames); lag <= Math.min(maxLagFrames, zeroLag + nearFrames); lag++) {
    if (scores[lag] > nearZeroBestScore) {
      nearZeroBestScore = scores[lag];
      nearZeroBestLag = lag;
    }
  }

  let chosenLag = bestLag;
  let chosenScore = bestScore;
  const rawDelta = bestLag * dtSec - maxShiftSec;

  // Never let a marginal distant peak yank an already-synced subtitle away!
  if (Math.abs(rawDelta) > 2.0 && nearZeroBestScore >= 0.25) {
    const overwhelminglyBetter =
      bestScore >= nearZeroBestScore + 0.15 &&
      zScore >= minZScore + 0.4 &&
      peakMargin >= minPeakMargin + 0.03;
    if (!overwhelminglyBetter) {
      if (nearZeroBestScore >= 0.30) {
        chosenLag = nearZeroBestLag;
        chosenScore = nearZeroBestScore;
      } else {
        return {
          ok: false,
          reason:
            '目前字幕與人聲已接近同步（或背景音干擾較大），為避免誤跳已保留原時間軸；如需精準對軸請在側欄設定免費 Groq API Key！'
        };
      }
    }
  } else if (bestLag < 0 || bestScore < minScore || zScore < minZScore || peakMargin < minPeakMargin) {
    return {
      ok: false,
      reason:
        '本機波形對齊特徵不足（多個位置相似度過近或背景音干擾較大）。為避免誤調已保留原時間軸；建議至側欄設定免費 Groq API Key 啟用高精度 AI 詞級自動對軸，或用側欄「對齊」一鍵校準！'
    };
  }

  const sorted = Array.from(scores).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const prominence = Math.max(0, chosenScore - median);
  const confidence = Math.min(0.95, roundTo(chosenScore * 0.65 + prominence * 0.55, 2));

  const deltaFromCurrent = chosenLag * dtSec - maxShiftSec;
  const newOffsetSec = roundTo(currentOffsetSec + deltaFromCurrent, 2);

  return {
    ok: true,
    offsetSec: newOffsetSec,
    syncRate: currentSyncRate,
    alreadySynced: Math.abs(deltaFromCurrent) <= 0.25,
    confidence,
    score: roundTo(chosenScore, 3),
    zScore: roundTo(zScore, 2),
    peakMargin: roundTo(peakMargin, 3),
    method: options.methodTag || 'vad'
  };
}
