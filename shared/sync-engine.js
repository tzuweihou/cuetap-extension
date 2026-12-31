/**
 * CueTap v1.5.0 Subtitle Auto-Sync Engine (pure JS, zero DOM dependencies).
 * Supports:
 * 1. Linear 1-point offset & 2-point FPS drift correction (computeLinearSync)
 * 2. AI Speech-to-Text fuzzy transcript alignment (alignByTranscriptMatch)
 * 3. Local offline Voice Activity Detection cross-correlation (alignByVadCorrelation)
 */

export const MIN_DRIFT_SPAN_SEC = 60;
export const MIN_SYNC_RATE = 0.92;
export const MAX_SYNC_RATE = 1.08;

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
 * Normalizes multilingual text into comparable tokens:
 * - Latin/Cyrillic/Hangul words (lowercased, punctuation stripped)
 * - CJK / Japanese Kana character bigrams (plus unigrams for very short strings)
 */
export function tokenizeForAlignment(text) {
  const cleaned = String(text || '')
    .toLowerCase()
    .replace(/\[[^\]]*\]|\([^)]*\)|♪|♫/g, ' ')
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
          .map((w) => ({ start: Number(w.start) || 0, end: Math.max(Number(w.end) || 0, (Number(w.start) || 0) + 0.12) }))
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
 * Aligns transcribed speech segments [{ start, end, text }] (and optional word-level
 * timestamps [{ word, start, end }]) relative to captureStartVideoTime against full
 * subtitle cues [{ start, end, text }].
 * Handles leading silence via word timestamps, mid-sentence clip starts, and ±0.1s clustering.
 */
export function alignByTranscriptMatch(segments, cues, captureStartVideoTime, options = {}) {
  const maxSearchSec = options.maxSearchSec ?? 240;
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;
  const words = Array.isArray(options.words)
    ? options.words
        .map((w) => ({
          start: Math.max(0, Number(w.start) || 0),
          end: Math.max(0, Number(w.end) || 0),
          raw: String(w.word || w.text || '').trim(),
          tokens: tokenizeForAlignment(w.word || w.text || '')
        }))
        .filter((w) => w.raw && w.end >= w.start)
    : [];

  if ((!Array.isArray(segments) || !segments.length) && !words.length) {
    return { ok: false, reason: '缺少語音辨識文字或字幕內容' };
  }
  if (!Array.isArray(cues) || !cues.length) {
    return { ok: false, reason: '缺少語音辨識文字或字幕內容' };
  }

  // Refine segment start/end using word timestamps to eliminate Whisper's leading-silence start=0.0 bias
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

  // Build additional word-level sliding phrase probes (5-word & 8-word spans) for sub-0.1s onset anchoring
  const wordProbes = [];
  if (words.length >= 4) {
    const winSizes = [5, 8];
    for (const win of winSizes) {
      if (words.length < win) continue;
      for (let i = 0; i <= words.length - win; i += 2) {
        const slice = words.slice(i, i + win);
        const text = slice.map((w) => w.raw).join(' ').trim();
        const tokens = tokenizeForAlignment(text);
        if (tokens.length >= 3) {
          wordProbes.push({
            start: slice[0].start,
            end: slice[slice.length - 1].end,
            text,
            tokens,
            isWordProbe: true
          });
        }
      }
    }
  }

  if (!validSegs.length && !wordProbes.length) {
    return { ok: false, reason: '此片段未辨識到足夠對話內容，請在有人說話時重試' };
  }

  const probeSegs = [...validSegs, ...wordProbes];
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
    const firstIdx = cand.tokens.indexOf(seg.tokens[0]);
    // For 2-cue merged candidates, never linearly interpolate across the silent gap between c1 and c2!
    if (cand.splitIdx != null && firstIdx >= cand.splitIdx && cand.c2Start != null) {
      const c2Len = Math.max(1, cand.tokens.length - cand.splitIdx);
      const localIdx = firstIdx - cand.splitIdx;
      if (localIdx === 0) return cand.c2Start;
      const frac = Math.min(0.85, localIdx / c2Len);
      return cand.c2Start + frac * Math.max(0.4, cand.end - cand.c2Start);
    }

    // If segment starts right at 0.0s (recording likely cut mid-sentence) and matches the tail of a longer cue,
    // anchor on the matched opening token position or cue end instead of blindly assuming cand.start.
    if (seg.start < 0.25 && cand.tokens.length >= seg.tokens.length + 2) {
      if (firstIdx > 0) {
        const spanEnd = cand.c1End != null ? cand.c1End : cand.end;
        const spanLen = cand.splitIdx != null ? cand.splitIdx : cand.tokens.length;
        const frac = Math.min(0.85, firstIdx / Math.max(1, spanLen));
        return cand.start + frac * Math.max(0.5, spanEnd - cand.start);
      }
      if (seg.end > 0.4 && cand.end > cand.start) {
        return Math.max(cand.start, cand.end - seg.end * playbackRate * currentSyncRate);
      }
    }
    // For word-level probes inside a longer cue, interpolate within the single cue span
    if (seg.isWordProbe && cand.tokens.length > seg.tokens.length && firstIdx > 0) {
      const spanEnd = cand.c1End != null ? cand.c1End : cand.end;
      const spanLen = cand.splitIdx != null ? cand.splitIdx : cand.tokens.length;
      const frac = Math.min(0.85, firstIdx / Math.max(1, spanLen));
      return cand.start + frac * Math.max(0.5, spanEnd - cand.start);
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

    // Pre-build 1-cue and 2-cue merged candidates (storing c1/c2 split metadata to avoid gap interpolation error)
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
        const probeWeight = seg.isWordProbe ? 1.15 : seg.isCombined ? 1.1 : 1;
        const proxFactor = 0.85 + 0.15 / (1 + Math.abs(offsetSec - currentOffsetSec) / 240);
        votes.push({
          offsetSec,
          sim: best.sim,
          weight: best.sim * best.sim * lengthFactor * uniqueness * onsetWeight * probeWeight * proxFactor,
          segText: seg.text,
          cueText: best.cand.text,
          hasWordTimestamps: words.length > 0
        });
      }
    }
    return votes;
  };

  let votes = runSearch(maxSearchSec);
  const bestLocalSim = votes.reduce((m, v) => (v.sim > m ? v.sim : m), 0);
  if (bestLocalSim < 0.58) {
    // Expand to full movie track when local window had no strong match (handles >4min intro/version shifts)
    const fullVotes = runSearch(Infinity);
    const bestFullSim = fullVotes.reduce((m, v) => (v.sim > m ? v.sim : m), 0);
    if (bestFullSim > bestLocalSim + 0.08 || !votes.length) {
      votes = fullVotes;
    }
  }
  if (!votes.length) {
    return { ok: false, reason: '找不到與語音相符的字幕台詞（可能字幕語言與配音不同，或字幕缺失）' };
  }

  // Cluster votes within ±0.75s to find strongest consensus offset
  let bestCluster = null;
  for (const anchor of votes) {
    const members = votes.filter((v) => Math.abs(v.offsetSec - anchor.offsetSec) <= 0.75);
    const totalWeight = members.reduce((sum, m) => sum + m.weight, 0);
    if (!bestCluster || totalWeight > bestCluster.totalWeight) {
      bestCluster = { members, totalWeight };
    }
  }

  const weightedOffset =
    bestCluster.members.reduce((sum, m) => sum + m.offsetSec * m.weight, 0) /
    bestCluster.totalWeight;
  const topVote = bestCluster.members.reduce((a, b) => (b.sim > a.sim ? b : a));
  const consensusBonus = Math.min(0.22, (bestCluster.members.length - 1) * 0.06);
  const confidence = Math.min(0.99, roundTo(topVote.sim + consensusBonus, 2));

  if (confidence < 0.40) {
    return { ok: false, reason: '語音比對信心度偏低，請在對話較清楚的片段重試' };
  }

  const finalOffsetSec = roundTo(weightedOffset, 2);
  return {
    ok: true,
    offsetSec: finalOffsetSec,
    syncRate: currentSyncRate,
    alreadySynced: Math.abs(finalOffsetSec - currentOffsetSec) <= 0.4,
    confidence,
    wordAnchored: words.length > 0,
    matchedText: topVote.segText.slice(0, 60),
    matchedCueText: topVote.cueText.slice(0, 60),
    method: 'ai-stt'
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
    alreadySynced: Math.abs(deltaFromCurrent) <= 0.4,
    confidence,
    score: roundTo(chosenScore, 3),
    zScore: roundTo(zScore, 2),
    peakMargin: roundTo(peakMargin, 3),
    method: options.methodTag || 'vad'
  };
}
