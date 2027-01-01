/**
 * SM-2 inspired Spaced Repetition Scheduler (Linglass-style 4-grade review).
 * Ratings: 'again' | 'hard' | 'good' | 'easy'
 */

const MINUTE_MS = 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

export function sanitizeThumbnail(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 36000) return '';
  if (!/^data:image\/(webp|jpeg|png);base64,[A-Za-z0-9+/=]+$/.test(s)) return '';
  return s;
}

export function sanitizeVideoUrl(raw) {
  const s = String(raw || '').trim();
  if (!s || s.length > 2048) return '';
  try {
    const u = new URL(s);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return '';
    return u.toString();
  } catch {
    return '';
  }
}

export function createCard({
  word,
  normalizedWord,
  meaning,
  contextMeaning = '',
  phonetic = '',
  pos = '',
  sentence = '',
  sentenceTranslation = '',
  sourceLang = 'en',
  videoTitle = '',
  videoUrl = '',
  timestamp = 0,
  thumbnail = ''
}) {
  const now = Date.now();
  return {
    id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`,
    word: String(word || '').trim(),
    normalizedWord: String(normalizedWord || word || '').trim().toLowerCase(),
    meaning: String(meaning || '').trim(),
    contextMeaning: String(contextMeaning || '').trim(),
    phonetic: String(phonetic || '').trim(),
    pos: String(pos || '').trim(),
    sentence: String(sentence || '').trim(),
    sentenceTranslation: String(sentenceTranslation || '').trim(),
    sourceLang: sourceLang || 'en',
    videoTitle: String(videoTitle || '').trim(),
    videoUrl: sanitizeVideoUrl(videoUrl),
    timestamp: Number(timestamp) || 0,
    thumbnail: sanitizeThumbnail(thumbnail),
    createdAt: now,
    reps: 0,
    intervalDays: 0,
    ease: 2.5,
    lapses: 0,
    dueAt: now
  };
}

export function getCardMastery(card) {
  if (!card) return 'new';
  const reps = Number(card.reps) || 0;
  const intervalDays = Number(card.intervalDays) || 0;
  if (reps === 0) return 'new';
  if (reps >= 3 && intervalDays >= 14) return 'mastered';
  return 'learning';
}

export function previewIntervals(card) {
  const reps = card.reps || 0;
  const interval = card.intervalDays || 0;
  const ease = card.ease || 2.5;

  const hardDays = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2));
  const goodDays = reps === 0 ? 1 : reps === 1 ? 4 : Math.max(2, Math.round(interval * ease));
  const easyDays = reps === 0 ? 4 : Math.max(goodDays + 2, Math.round(interval * ease * 1.3));

  return {
    again: '<1分',
    hard: formatDays(hardDays),
    good: formatDays(goodDays),
    easy: formatDays(easyDays)
  };
}

export function reviewCard(card, rating, now = Date.now()) {
  const next = { ...card };
  let reps = next.reps || 0;
  let interval = next.intervalDays || 0;
  let ease = next.ease || 2.5;
  let lapses = next.lapses || 0;

  if (rating === 'again') {
    reps = 0;
    interval = 0;
    lapses += 1;
    ease = Math.max(1.3, +(ease - 0.2).toFixed(2));
    next.dueAt = now + MINUTE_MS;
  } else if (rating === 'hard') {
    interval = reps === 0 ? 1 : Math.max(1, Math.round(interval * 1.2));
    reps += 1;
    ease = Math.max(1.3, +(ease - 0.15).toFixed(2));
    next.dueAt = now + interval * DAY_MS;
  } else if (rating === 'good') {
    interval = reps === 0 ? 1 : reps === 1 ? 4 : Math.max(2, Math.round(interval * ease));
    reps += 1;
    next.dueAt = now + interval * DAY_MS;
  } else if (rating === 'easy') {
    const baseGood = reps === 0 ? 1 : reps === 1 ? 4 : Math.max(2, Math.round(interval * ease));
    interval = reps === 0 ? 4 : Math.max(baseGood + 2, Math.round(interval * ease * 1.3));
    reps += 1;
    ease = Math.min(3.2, +(ease + 0.15).toFixed(2));
    next.dueAt = now + interval * DAY_MS;
  }

  next.reps = reps;
  next.intervalDays = interval;
  next.ease = ease;
  next.lapses = lapses;
  next.lastReviewedAt = now;
  return next;
}

export function isDue(card, now = Date.now()) {
  return (card.dueAt || 0) <= now;
}

export function formatDays(days) {
  if (days < 1) return '<1天';
  if (days < 30) return `${days}天`;
  const months = Math.round((days / 30) * 10) / 10;
  return `${months}個月`;
}
