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
 * Aligns transcribed speech segments [{ start, end, text }] (relative to captureStartVideoTime)
 * against full subtitle cues [{ start, end, text }].
 * Uses multi-segment voting + offset clustering for ±0.1s robustness.
 */
export function alignByTranscriptMatch(segments, cues, captureStartVideoTime, options = {}) {
  const maxSearchSec = options.maxSearchSec ?? 240;
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;

  if (!Array.isArray(segments) || !segments.length || !Array.isArray(cues) || !cues.length) {
    return { ok: false, reason: '缺少語音辨識文字或字幕內容' };
  }

  const validSegs = segments
    .map((s) => ({
      start: Math.max(0, Number(s.start) || 0),
      end: Math.max(0, Number(s.end) || 0),
      text: String(s.text || '').trim(),
      tokens: tokenizeForAlignment(s.text)
    }))
    .filter((s) => s.tokens.length >= 2);

  if (!validSegs.length) {
    return { ok: false, reason: '此片段未辨識到足夠對話內容，請在有人說話時重試' };
  }

  // Also add a combined full-clip segment to catch matches spanning multiple cues
  const allText = validSegs.map((s) => s.text).join(' ');
  const combinedTokens = tokenizeForAlignment(allText);
  const probeSegs = [...validSegs];
  if (validSegs.length > 1 && combinedTokens.length >= 4) {
    probeSegs.push({
      start: validSegs[0].start,
      end: validSegs[validSegs.length - 1].end,
      text: allText,
      tokens: combinedTokens,
      isCombined: true
    });
  }

  const centerCueTime = captureStartVideoTime * currentSyncRate + currentOffsetSec;

  const runSearch = (radiusSec) => {
    const windowCues = [];
    for (let i = 0; i < cues.length; i++) {
      const c = cues[i];
      if (c.end >= centerCueTime - radiusSec && c.start <= centerCueTime + radiusSec) {
        windowCues.push({ idx: i, start: c.start, end: c.end, text: c.text, tokens: tokenizeForAlignment(c.text) });
      }
    }
    if (!windowCues.length) return [];

    // Pre-build 1-cue and 2-cue merged candidates for matching across cue splits
    const candidates = [];
    for (let i = 0; i < windowCues.length; i++) {
      const c1 = windowCues[i];
      if (c1.tokens.length >= 2) {
        candidates.push({ start: c1.start, text: c1.text, tokens: c1.tokens });
      }
      if (i + 1 < windowCues.length) {
        const c2 = windowCues[i + 1];
        if (c2.start - c1.end <= 4.0) {
          const mergedTokens = [...c1.tokens, ...c2.tokens];
          if (mergedTokens.length >= 3) {
            candidates.push({
              start: c1.start,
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
        if (sim > (best?.sim || 0)) {
          secondScore = best?.sim || 0;
          best = { sim, cand };
        } else if (sim > secondScore) {
          secondScore = sim;
        }
      }
      if (best && best.sim >= 0.34) {
        const speechVideoTime = captureStartVideoTime + seg.start * playbackRate;
        const offsetSec = best.cand.start - speechVideoTime * currentSyncRate;
        const lengthFactor = Math.min(2.2, Math.sqrt(seg.tokens.length) / 2);
        const uniqueness = Math.max(0.5, best.sim - secondScore * 0.5);
        votes.push({
          offsetSec,
          sim: best.sim,
          weight: best.sim * best.sim * lengthFactor * uniqueness * (seg.isCombined ? 1.25 : 1),
          segText: seg.text,
          cueText: best.cand.text
        });
      }
    }
    return votes;
  };

  let votes = runSearch(maxSearchSec);
  if (!votes.length && maxSearchSec < 900) {
    // Expand to ±15 min if subtitles are severely shifted
    votes = runSearch(900);
  }
  if (!votes.length) {
    return { ok: false, reason: '找不到與語音相符的字幕台詞（可能語言不符或字幕缺失）' };
  }

  // Cluster votes within ±0.85s to find strongest consensus offset
  let bestCluster = null;
  for (const anchor of votes) {
    const members = votes.filter((v) => Math.abs(v.offsetSec - anchor.offsetSec) <= 0.85);
    const totalWeight = members.reduce((sum, m) => sum + m.weight, 0);
    if (!bestCluster || totalWeight > bestCluster.totalWeight) {
      bestCluster = { members, totalWeight };
    }
  }

  const weightedOffset =
    bestCluster.members.reduce((sum, m) => sum + m.offsetSec * m.weight, 0) /
    bestCluster.totalWeight;
  const topVote = bestCluster.members.reduce((a, b) => (b.sim > a.sim ? b : a));
  const consensusBonus = Math.min(0.2, (bestCluster.members.length - 1) * 0.08);
  const confidence = Math.min(0.99, roundTo(topVote.sim + consensusBonus, 2));

  if (confidence < 0.36) {
    return { ok: false, reason: '語音比對信心度偏低，請在對話較清楚的片段重試' };
  }

  return {
    ok: true,
    offsetSec: roundTo(weightedOffset, 2),
    syncRate: currentSyncRate,
    confidence,
    matchedText: topVote.segText.slice(0, 60),
    matchedCueText: topVote.cueText.slice(0, 60),
    method: 'ai-stt'
  };
}

/**
 * Aligns a local 0..1 Voice Activity Detection envelope (sampled every frameMs)
 * against subtitle cue speech-presence using Normalized Cross-Correlation (NCC).
 */
export function alignByVadCorrelation(vadEnvelope, frameMs, cues, captureStartVideoTime, options = {}) {
  const maxShiftSec = options.maxShiftSec ?? 25;
  const currentOffsetSec = Number(options.currentOffsetSec) || 0;
  const currentSyncRate = Number(options.currentSyncRate) || 1;
  const rawPlaybackRate = Number(options.playbackRate) || 1;
  const playbackRate = rawPlaybackRate >= 0.25 && rawPlaybackRate <= 4 ? rawPlaybackRate : 1;

  if (!Array.isArray(vadEnvelope) || vadEnvelope.length < 25 || !Array.isArray(cues) || !cues.length) {
    return { ok: false, reason: '收音長度不足或無字幕資料' };
  }

  // Each wall-clock sample frameMs covers frameMs * playbackRate * currentSyncRate seconds of cue timeline
  const dtSec = Math.max(0.02, ((Number(frameMs) || 100) / 1000) * playbackRate * currentSyncRate);
  const n = vadEnvelope.length;
  const durationSec = n * dtSec;

  // Check speech signal variance
  let sumA = 0;
  for (let i = 0; i < n; i++) sumA += Number(vadEnvelope[i]) || 0;
  const meanA = sumA / n;
  let normA2 = 0;
  const zeroMeanA = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const d = (Number(vadEnvelope[i]) || 0) - meanA;
    zeroMeanA[i] = d;
    normA2 += d * d;
  }
  const stdA = Math.sqrt(normA2 / n);
  if (stdA < 0.06) {
    return { ok: false, reason: '此片段人聲停頓不明顯（靜音或背景音過大），請於對話段落重試' };
  }
  const normA = Math.sqrt(normA2);

  // Build subtitle speech-presence vector on the same dtSec grid
  const centerCueTime = captureStartVideoTime * currentSyncRate + currentOffsetSec;
  const gridStart = centerCueTime - maxShiftSec;
  const totalGridFrames = Math.ceil((2 * maxShiftSec + durationSec) / dtSec) + 2;
  const subVec = new Float64Array(totalGridFrames);

  for (const c of cues) {
    if (c.end < gridStart || c.start > gridStart + totalGridFrames * dtSec) continue;
    const i0 = Math.max(0, Math.floor((c.start - gridStart) / dtSec));
    const i1 = Math.min(totalGridFrames - 1, Math.ceil((c.end - gridStart) / dtSec));
    for (let i = i0; i <= i1; i++) {
      subVec[i] = 1;
    }
  }

  const maxLagFrames = Math.min(totalGridFrames - n, Math.floor((2 * maxShiftSec) / dtSec));
  if (maxLagFrames <= 0) {
    return { ok: false, reason: '字幕範圍不足以進行波形比對' };
  }

  const scores = new Float64Array(maxLagFrames + 1);
  let bestLag = -1;
  let bestScore = -Infinity;

  for (let lag = 0; lag <= maxLagFrames; lag++) {
    let sumB = 0;
    for (let i = 0; i < n; i++) sumB += subVec[lag + i];
    const meanB = sumB / n;
    let dot = 0;
    let normB2 = 0;
    for (let i = 0; i < n; i++) {
      const db = subVec[lag + i] - meanB;
      dot += zeroMeanA[i] * db;
      normB2 += db * db;
    }
    const score = normB2 > 1e-6 ? dot / (normA * Math.sqrt(normB2)) : 0;
    scores[lag] = score;
    if (score > bestScore) {
      bestScore = score;
      bestLag = lag;
    }
  }

  if (bestLag < 0 || bestScore < 0.18) {
    return {
      ok: false,
      reason: '本機波形對齊相關性偏低（建議設定免費 Groq API Key 啟用高精度 AI 語音對軸，或於側欄手動點選「對齊此句」）'
    };
  }

  // Estimate confidence from peak prominence above median correlation
  const sorted = Array.from(scores).sort((a, b) => a - b);
  const median = sorted[Math.floor(sorted.length / 2)] || 0;
  const prominence = Math.max(0, bestScore - median);
  const confidence = Math.min(0.95, roundTo(bestScore * 0.7 + prominence * 0.5, 2));

  const deltaFromCurrent = bestLag * dtSec - maxShiftSec;
  const newOffsetSec = roundTo(currentOffsetSec + deltaFromCurrent, 2);

  return {
    ok: true,
    offsetSec: newOffsetSec,
    syncRate: currentSyncRate,
    confidence,
    score: roundTo(bestScore, 3),
    method: 'vad'
  };
}
