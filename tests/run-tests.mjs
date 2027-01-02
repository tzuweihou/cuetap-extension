import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCard, getCardMastery, previewIntervals, reviewCard, isDue, sanitizeThumbnail, sanitizeVideoUrl } from '../shared/srs.js';

const require = createRequire(import.meta.url);
const Parser = require('../content/subtitle-parser.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// 1. Verify manifest.json & all referenced files exist
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3, 'Must be Manifest V3');
assert.equal(manifest.default_locale, 'zh_TW', 'Must set default_locale to zh_TW');
assert.ok(manifest.action?.default_popup, 'Must declare action.default_popup');
assert.ok(manifest.side_panel?.default_path, 'Must declare side_panel.default_path');

const fileRefs = [
  manifest.action.default_popup,
  manifest.side_panel.default_path,
  manifest.background.service_worker,
  ...Object.values(manifest.icons || {}),
  ...Object.values(manifest.action.default_icon || {}),
  ...manifest.content_scripts.flatMap((cs) => cs.js || [])
];

for (const rel of fileRefs) {
  const full = path.join(ROOT, rel);
  assert.ok(fs.existsSync(full), `Referenced manifest file missing: ${rel}`);
}

// 2. Verify WebVTT parsing (including NOTE, STYLE, inline tags, MM:SS.mmm & HH:MM:SS.mmm)
const sampleVtt = `WEBVTT

NOTE Generated for test

00:01.000 --> 00:03.500 align:center
<i>With great power</i> comes great responsibility.

00:00:04.000 --> 00:00:06.250
<c.yellow>Brand new day</c> begins &amp; shines.
`;
const vttCues = Parser.parseSubtitles(sampleVtt, 'https://cdn.example.com/sub.vtt');
assert.equal(vttCues.length, 2);
assert.equal(vttCues[0].start, 1);
assert.equal(vttCues[0].end, 3.5);
assert.equal(vttCues[0].text, 'With great power comes great responsibility.');
assert.equal(vttCues[1].text, 'Brand new day begins & shines.');

// 3. Verify SRT parsing (comma decimals, multi-line cues)
const sampleSrt = `1
00:00:02,200 --> 00:00:05,000
Hello there,
Spider-Man!

2
00:00:06,100 --> 00:00:08,900
Ready for a brand new day?
`;
const srtCues = Parser.parseSubtitles(sampleSrt, 'movie.srt');
assert.equal(srtCues.length, 2);
assert.equal(srtCues[0].text, 'Hello there, Spider-Man!');
assert.equal(srtCues[1].start, 6.1);

// 4. Verify YouTube JSON3 parsing + ASR fragment merging
const sampleJson3 = JSON.stringify({
  events: [
    { tStartMs: 1000, dDurationMs: 1200, segs: [{ utf8: 'The secret is' }] },
    { tStartMs: 2250, dDurationMs: 1400, segs: [{ utf8: 'finding a method.' }] },
    { tStartMs: 5000, dDurationMs: 1500, segs: [{ utf8: 'That you enjoy.' }] }
  ]
});
const ytCues = Parser.parseSubtitles(sampleJson3, 'https://www.youtube.com/api/timedtext?fmt=json3');
assert.equal(ytCues.length, 2, 'Fragmented ASR cues should merge at sentence punctuation');
assert.equal(ytCues[0].text, 'The secret is finding a method.');
assert.equal(ytCues[1].text, 'That you enjoy.');

// 5. Verify ASS parsing
const sampleAss = `[Script Info]
Title: Test
[Events]
Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
Dialogue: 0,0:00:01.20,0:00:04.50,Default,,0,0,0,,{\\an8}いつか、また会えるよね。\\N本当に？
`;
const assCues = Parser.parseSubtitles(sampleAss, 'episode.ass');
assert.equal(assCues.length, 1);
assert.equal(assCues[0].text, 'いつか、また会えるよね。 本当に？');

// 6. Verify YouTube XML & Netflix TTML (ttp:tickRate) parsing
const sampleXml = `<transcript><text start="1.5" dur="2.0">Hello &amp; welcome</text></transcript>`;
const xmlCues = Parser.parseSubtitles(sampleXml, 'timedtext');
assert.equal(xmlCues.length, 1);
assert.equal(xmlCues[0].text, 'Hello & welcome');

const sampleTtml = `<?xml version="1.0" encoding="utf-8"?>
<tt ttp:tickRate="10000000" xmlns="http://www.w3.org/ns/ttml">
  <body><div>
    <p begin="15000000t" end="42500000t">First line<br/>Second line</p>
  </div></body>
</tt>`;
const ttmlCues = Parser.parseSubtitles(sampleTtml, 'https://nflxvideo.net/subs.dfxp');
assert.equal(ttmlCues.length, 1);
assert.equal(ttmlCues[0].start, 1.5);
assert.equal(ttmlCues[0].end, 4.25);
assert.equal(ttmlCues[0].text, 'First line Second line');

// 7. Verify binary search active cue lookup & offset
assert.equal(Parser.findActiveCueIndex(vttCues, 2.0, 0), 0);
assert.equal(Parser.findActiveCueIndex(vttCues, 3.8, 0), -1);
assert.equal(Parser.findActiveCueIndex(vttCues, 3.8, 0.5), 1);

// 8. Verify multilingual tokenization
const enTokens = Parser.tokenizeText("Don't stop, Spider-Man!", 'en');
assert.ok(enTokens.some((t) => t.isWord && t.text.includes('Spider')));
const jaTokens = Parser.tokenizeText('いつか、また会えるよね。', 'ja');
assert.ok(jaTokens.filter((t) => t.isWord).length >= 3);

// 9. Verify bilingual SRT/VTT export
const transMap = new Map([[vttCues[0].text, '能力越大，責任越大。']]);
const exportedSrt = Parser.exportSubtitles(vttCues, transMap, 'srt');
assert.ok(exportedSrt.includes('能力越大，責任越大。'));
assert.ok(exportedSrt.includes('00:00:01,000 --> 00:00:03,500'));
const exportedVtt = Parser.exportSubtitles(vttCues, transMap, 'vtt');
assert.ok(exportedVtt.startsWith('WEBVTT'));

// 10. Verify SRS flashcard scheduling, mastery levels & thumbnail sanitization
const card = createCard({ word: 'adaptable', meaning: '有適應力的', sentence: 'Your brain is adaptable.' });
assert.equal(isDue(card), true);
assert.equal(getCardMastery(card), 'new');
const preview = previewIntervals(card);
assert.equal(preview.again, '<1分');
assert.equal(preview.good, '1天');
const afterGood = reviewCard(card, 'good', 1000000);
assert.equal(afterGood.reps, 1);
assert.equal(afterGood.intervalDays, 1);
assert.equal(getCardMastery(afterGood), 'learning');
assert.equal(isDue(afterGood, 1000000 + 1000), false);
const masteredCard = { ...afterGood, reps: 3, intervalDays: 14 };
assert.equal(getCardMastery(masteredCard), 'mastered');
const afterAgain = reviewCard(afterGood, 'again', 2000000);
assert.equal(afterAgain.reps, 0);
assert.equal(afterAgain.lapses, 1);
assert.equal(sanitizeThumbnail('data:image/webp;base64,UklGRh4AAABXRUJQ'), 'data:image/webp;base64,UklGRh4AAABXRUJQ');
assert.equal(sanitizeThumbnail('javascript:alert(1)'), '');
assert.equal(sanitizeThumbnail('https://evil.example/img.png'), '');

// 11. Static security check: ensure no innerHTML or eval in extension scripts
const jsFiles = [
  'background/service-worker.js',
  'content/page-bridge.js',
  'content/subtitle-parser.js',
  'content/overlay.js',
  'offscreen/audio-sync.js',
  'popup/popup.js',
  'sidepanel/sidepanel.js',
  'shared/constants.js',
  'shared/srs.js',
  'shared/i18n.js',
  'shared/sync-engine.js'
];
for (const rel of jsFiles) {
  const code = fs.readFileSync(path.join(ROOT, rel), 'utf8');
  assert.ok(!code.includes('innerHTML'), `Unsafe innerHTML found in ${rel}`);
  assert.ok(!/\beval\s*\(/.test(code), `Unsafe eval() found in ${rel}`);
}

// 12. Verify native subtitle hiding hardening, toolbar auto-hide & sponsor links config
const overlayCode = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(overlayCode.includes('hiddenByCueTapTracks'), 'Must track CueTap-hidden textTracks for restoration');
assert.ok(overlayCode.includes("-webkit-media-text-track-container"), 'Must hide WebKit shadow DOM caption container');
assert.ok(overlayCode.includes("addEventListener('change'"), 'Must listen for textTracks change events');
assert.ok(overlayCode.includes('data-cuetap-native-caption'), 'Must tag dynamically detected DOM caption nodes');
assert.ok(overlayCode.includes('scanAndHideMatchingCaptionElements'), 'Must dynamically detect/hide custom DOM & Shadow DOM captions');
assert.ok(!overlayCode.includes('.lg-toolbar:focus-within'), 'Must not trap toolbar visible via :focus-within');
assert.ok(overlayCode.includes('scheduleToolbarHide'), 'Must implement idle auto-hide timer for toolbar');
assert.ok(overlayCode.includes('captureVideoThumbnail'), 'Must support scene thumbnail capture on word save');
assert.ok(overlayCode.includes('appendWordContentWithFurigana'), 'Must support Japanese kanji furigana ruby rendering');
assert.ok(overlayCode.includes('QUICK_GLOSS'), 'Must support hover quick-gloss tooltip');

const { DEFAULT_SETTINGS, SUPPORT_LINKS, WATCH_MODES, SUBTITLE_DISPLAY_MODES } = await import('../shared/constants.js');
assert.equal(DEFAULT_SETTINGS.groqModel, 'openai/gpt-oss-20b', 'Default Groq model must be set');
assert.equal(DEFAULT_SETTINGS.autoPauseOnSubtitleHover, true, 'Default hover-pause must be enabled');
assert.equal(WATCH_MODES.length, 3, 'Must define 3 orthogonal playback rhythm modes');
assert.equal(SUBTITLE_DISPLAY_MODES.length, 5, 'Must define 5 orthogonal subtitle display modes');
assert.ok(!SUPPORT_LINKS.buyMeACoffee || /^https:\/\//.test(SUPPORT_LINKS.buyMeACoffee), 'Buy Me a Coffee URL must be empty or HTTPS');
assert.ok(!SUPPORT_LINKS.portaly || /^https:\/\//.test(SUPPORT_LINKS.portaly), 'Portaly URL must be empty or HTTPS');
assert.ok(/^https:\/\//.test(SUPPORT_LINKS.github), 'GitHub URL must be HTTPS');

const swCode = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
assert.ok(swCode.includes("https://api.groq.com/openai/v1"), 'Service worker must support native Groq endpoint');
assert.ok(swCode.includes('flushTranslationCacheToStorage'), 'Service worker must coalesce translation cache writes');
assert.ok(swCode.includes("case 'EXPORT_BACKUP'") && swCode.includes("case 'IMPORT_BACKUP'"), 'Service worker must support JSON backup/restore');
assert.ok(swCode.includes("case 'QUICK_GLOSS'") && swCode.includes("case 'GET_FURIGANA'"), 'Service worker must handle QUICK_GLOSS and GET_FURIGANA');
assert.ok(swCode.includes("case 'RUN_AUTO_SYNC'") && swCode.includes('whisper-large-v3-turbo'), 'Service worker must support Auto-Sync with Groq Whisper');

const spCode = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
assert.ok(spCode.includes('configureChromeAiOption'), 'Side panel must hide chrome-ai on unsupported browsers like Edge');
assert.ok(spCode.includes('renderedCueNodes'), 'Side panel must incrementally patch transcript translations');
assert.ok(spCode.includes('EXPORT_BACKUP') && spCode.includes('IMPORT_BACKUP'), 'Side panel must expose JSON backup/restore');
assert.ok(spCode.includes('ALIGN_TO_CUE') && spCode.includes('RUN_AUTO_SYNC'), 'Side panel must expose Auto-Sync and per-cue align controls');
assert.ok(overlayCode.includes('scheduleVideoScan') && overlayCode.includes('scheduleDomScan'), 'Overlay observers must be throttled');
assert.ok(overlayCode.includes('pauseVideoForHover') && overlayCode.includes('buildGrammarHeader'), 'Overlay must support hover-pause and grammar sentence TTS');

// 13. Verify 5-language _locales JSON integrity & store length limits
const locales = ['zh_TW', 'en', 'ja', 'ko', 'zh_CN'];
const baseKeys = Object.keys(
  JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/zh_TW/messages.json'), 'utf8'))
);
for (const loc of locales) {
  const filePath = path.join(ROOT, '_locales', loc, 'messages.json');
  assert.ok(fs.existsSync(filePath), `Missing locale file: ${loc}`);
  const data = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  assert.ok(data.extName?.message && data.extName.message.length <= 75, `${loc} extName exceeds 75 chars`);
  assert.ok(
    data.extDescription?.message && data.extDescription.message.length <= 132,
    `${loc} extDescription exceeds 132 chars (${data.extDescription?.message?.length})`
  );
  for (const key of baseKeys) {
    assert.ok(typeof data[key]?.message === 'string' && data[key].message.length > 0, `${loc} missing i18n key: ${key}`);
  }
}

// 14. Verify 3-in-1 Auto-Sync Engine (Linear FPS drift, AI STT fuzzy match, Local VAD correlation)
const {
  computeLinearSync,
  alignByTranscriptMatch,
  alignWordStreamToCueOnsets,
  alignByVadCorrelation,
  buildSpeechEnvelopeFromSegments,
  resolveCaptureStartVideoTime,
  refineOffsetWithAcousticOnset,
  stripSubtitleNonSpeech,
  tokenizeOrderedWords
} = await import('../shared/sync-engine.js');
assert.ok(fs.existsSync(path.join(ROOT, 'offscreen/audio-sync.html')), 'Offscreen HTML missing');
assert.ok(manifest.permissions.includes('tabCapture') && manifest.permissions.includes('offscreen'), 'Must declare tabCapture & offscreen permissions');

// 14a. 1-point offset & 2-point 23.976->25fps linear drift
const onePt = computeLinearSync([{ videoTime: 100, cueTime: 103.5 }]);
assert.equal(onePt.mode, 'offset');
assert.equal(onePt.offsetSec, 3.5);
assert.equal(onePt.syncRate, 1);

const twoPt = computeLinearSync([
  { videoTime: 100, cueTime: 104.27 },
  { videoTime: 1100, cueTime: 1146.97 }
]);
assert.equal(twoPt.mode, 'drift');
assert.ok(Math.abs(twoPt.syncRate - 1.0427) < 0.001, `Expected ~1.0427 drift rate, got ${twoPt.syncRate}`);
assert.equal(twoPt.fpsHint, '23.976→25fps');

// 14b. AI STT fuzzy transcript alignment (English shifted +32.4s & Japanese shifted -18.5s)
const enCues = [
  { start: 100.0, end: 103.0, text: 'Welcome back to the laboratory.' },
  { start: 132.4, end: 135.8, text: 'With great power comes great responsibility.' },
  { start: 136.5, end: 139.2, text: 'We have to protect everyone in New York.' },
  { start: 145.0, end: 148.0, text: 'Let us head back before dark.' }
];
const sttEn = alignByTranscriptMatch(
  [
    { start: 0.0, end: 3.1, text: 'with great power comes great responsibility' },
    { start: 4.1, end: 6.8, text: 'we have to protect everyone in new york' }
  ],
  enCues,
  100.0
);
assert.equal(sttEn.ok, true, 'English STT alignment should succeed');
assert.ok(Math.abs(sttEn.offsetSec - 32.4) < 0.25, `Expected offset ~32.4s, got ${sttEn.offsetSec}`);

const jaCues = [
  { start: 50.0, end: 53.0, text: '今日は本当にありがとう。' },
  { start: 81.5, end: 85.0, text: 'いつか必ずまた会えるよね、約束だよ。' },
  { start: 90.0, end: 93.0, text: 'また明日学校でね。' }
];
const sttJa = alignByTranscriptMatch(
  [{ start: 0.0, end: 3.2, text: 'いつか必ずまた会えるよね約束だよ' }],
  jaCues,
  100.0
);
assert.equal(sttJa.ok, true, 'Japanese STT alignment should succeed');
assert.ok(Math.abs(sttJa.offsetSec - (-18.5)) < 0.25, `Expected offset ~-18.5s, got ${sttJa.offsetSec}`);

// 14c. Local offline VAD cross-correlation recovery (true offset = +4.2s)
const vadCues = [
  { start: 101.0, end: 102.5, text: 'Line 1' },
  { start: 105.2, end: 107.4, text: 'Line 2' },
  { start: 109.2, end: 111.0, text: 'Line 3' },
  { start: 113.2, end: 115.6, text: 'Line 4' },
  { start: 118.0, end: 120.0, text: 'Line 5' }
];
// Simulate audio captured starting at videoTime=100s where subtitles are 4.2s late (offset=+4.2s)
const trueShift = 4.2;
const vadEnv = [];
for (let f = 0; f < 120; f++) {
  const cueT = 100 + f * 0.1 + trueShift;
  const speaking = vadCues.some((c) => cueT >= c.start && cueT <= c.end);
  vadEnv.push(speaking ? 0.92 : 0.05);
}
const vadRes = alignByVadCorrelation(vadEnv, 100, vadCues, 100.0, { maxShiftSec: 20 });
assert.equal(vadRes.ok, true, 'Local VAD alignment should succeed');
assert.ok(Math.abs(vadRes.offsetSec - trueShift) <= 0.25, `Expected VAD offset ~${trueShift}s, got ${vadRes.offsetSec}`);

// 14d. Exported SRT respects syncRate + offsetSec
const syncedSrt = Parser.exportSubtitles(
  [{ start: 10.0, end: 12.0, text: 'Hello' }],
  new Map(),
  'srt',
  { offsetSec: 2.0, syncRate: 1.0 }
);
assert.ok(syncedSrt.includes('00:00:08,000 --> 00:00:10,000'), 'Exported SRT should apply sync offset');

// 14e. Nearest cue lookup for seeking into silent gaps & side panel seek-follow regression guard
assert.equal(Parser.findNearestCueIndex(vttCues, 3.8, 0, 1), 0, 'Silent gap between cues should resolve to nearest prior cue');
assert.equal(Parser.findNearestCueIndex(vttCues, 0.2, 0, 1), 0, 'Before first cue should resolve to index 0');
assert.ok(spCode.includes('refreshActiveTabTranscript') && !spCode.includes("elTranscriptList.addEventListener('scroll'"), 'Side panel must not disable auto-follow via fragile scroll listener');
assert.ok(overlayCode.includes('REFRESH_ACTIVE_CUE') && overlayCode.includes('findNearestCueIndex'), 'Overlay must emit nearest cue on seek and handle REFRESH_ACTIVE_CUE');

// 15. Full-codebase stability, memory & DOM/i18n contract verification
const normCues = Parser.normalizeCues([
  { start: 10, end: 12, text: 'Second' },
  { start: 2, end: 4, text: 'First' },
  { start: 2.05, end: 4.5, text: 'First' }
]);
assert.equal(normCues.length, 2, 'normalizeCues must sort and deduplicate overlapping cues');
assert.equal(normCues[0].text, 'First');
assert.equal(normCues[0].end, 4.5);

assert.ok(overlayCode.includes('resetTracksForNavigation') && overlayCode.includes('VIDEO_NAVIGATED'), 'Overlay must reset tracks/sync state on SPA navigation');
assert.ok(overlayCode.includes('boundVideos = new WeakSet()'), 'Overlay must guard bindVideo against duplicate listeners');
assert.ok(swCode.includes('chrome.tabs.onRemoved.addListener'), 'Service worker must clean up closed tab state');
const offscreenCode = fs.readFileSync(path.join(ROOT, 'offscreen/audio-sync.js'), 'utf8');
assert.ok(offscreenCode.includes("audioCtx.state === 'suspended'"), 'Offscreen AudioContext must resume if suspended');

// Verify every getElementById in popup.js & sidepanel.js exists in its HTML
for (const [jsRel, htmlRel] of [['popup/popup.js', 'popup/popup.html'], ['sidepanel/sidepanel.js', 'sidepanel/sidepanel.html']]) {
  const jCode = fs.readFileSync(path.join(ROOT, jsRel), 'utf8');
  const hCode = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
  const ids = [...new Set([...jCode.matchAll(/getElementById\(['"]([^'"]+)['"]\)/g)].map((m) => m[1]))];
  for (const id of ids) {
    assert.ok(hCode.includes(`id="${id}"`), `DOM id "${id}" referenced in ${jsRel} is missing in ${htmlRel}`);
  }
}

// Verify every data-i18n key in HTML exists in all 5 locales
const zhMessages = JSON.parse(fs.readFileSync(path.join(ROOT, '_locales/zh_TW/messages.json'), 'utf8'));
for (const htmlRel of ['popup/popup.html', 'sidepanel/sidepanel.html']) {
  const html = fs.readFileSync(path.join(ROOT, htmlRel), 'utf8');
  for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) {
    assert.ok(zhMessages[m[1]]?.message, `HTML i18n key "${m[1]}" in ${htmlRel} missing from _locales`);
  }
}

// 16. v1.5.3 Per-video sync persistence, playbackRate scaling, fetch timeouts & DOM scan perf
// 16a. AI STT alignment at 1.5x playback speed: wall-clock seg.start=2.0s corresponds to videoTime=100+3.0=103.0s
const stt15x = alignByTranscriptMatch(
  [
    { start: 0.0, end: 2.0, text: 'with great power comes great responsibility' },
    { start: 2.733, end: 4.5, text: 'we have to protect everyone in new york' }
  ],
  enCues,
  100.0,
  { playbackRate: 1.5 }
);
assert.equal(stt15x.ok, true, '1.5x playbackRate STT alignment should succeed');
assert.ok(Math.abs(stt15x.offsetSec - 32.4) < 0.25, `Expected 1.5x STT offset ~32.4s, got ${stt15x.offsetSec}`);

// 16b. Local VAD alignment at 1.5x playback speed
const vadEnv15x = [];
for (let f = 0; f < 100; f++) {
  const videoT = 100 + f * 0.1 * 1.5;
  const cueT = videoT + trueShift;
  const speaking = vadCues.some((c) => cueT >= c.start && cueT <= c.end);
  vadEnv15x.push(speaking ? 0.92 : 0.05);
}
const vadRes15x = alignByVadCorrelation(vadEnv15x, 100, vadCues, 100.0, {
  maxShiftSec: 20,
  playbackRate: 1.5
});
assert.equal(vadRes15x.ok, true, '1.5x playbackRate VAD alignment should succeed');
assert.ok(Math.abs(vadRes15x.offsetSec - trueShift) <= 0.3, `Expected 1.5x VAD offset ~${trueShift}s, got ${vadRes15x.offsetSec}`);

// 16c. Persistence, timeout, 3rd-run drift refinement, and DOM optimization contracts
assert.ok(
  swCode.includes('persistVideoSync') && swCode.includes("case 'GET_VIDEO_SYNC'") && swCode.includes('fetchWithTimeout'),
  'Service worker must support per-video sync persistence and fetch timeouts'
);
assert.ok(
  overlayCode.includes('restoreSavedVideoSync') &&
    overlayCode.includes('syncAnchors.length >= 1') &&
    overlayCode.includes('el.childElementCount > 12'),
  'Overlay must restore saved sync state, support 3rd-run drift refinement, and optimize DOM caption scan'
);

// 17. v1.5.4 Keyboard shortcut regression suite (R / S / A / D / E / Esc)
const shortcutCues = [
  { start: 10.0, end: 13.0, text: 'First cue' },
  { start: 20.0, end: 23.0, text: 'Second cue' },
  { start: 30.0, end: 33.0, text: 'Third cue' },
  { start: 40.0, end: 43.0, text: 'Fourth cue' }
];
// Inside cue #2 (31.5s): R/S replay #2, A -> #1, D -> #3
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 31.5, 'replay'), 2, 'R inside cue should replay current cue');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 31.5, 'slow'), 2, 'S inside cue should slow-replay current cue');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 31.5, 'prev'), 1, 'A inside cue should go to previous cue');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 31.5, 'next'), 3, 'D inside cue should go to next cue');

// CRITICAL regression: in silent gap after cue #2 (35.0s) — MUST NOT jump to cue #0!
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 35.0, 'replay'), 2, 'R in silent gap must replay last spoken cue (#2), NOT cue #0');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 35.0, 'slow'), 2, 'S in silent gap must slow-replay last spoken cue (#2), NOT cue #0');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 35.0, 'prev'), 2, 'A in silent gap must go to last spoken cue (#2), NOT cue #0');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 35.0, 'next'), 3, 'D in silent gap must jump to upcoming cue (#3), NOT cue #0');

// Before first cue (2.0s): D jumps to cue #0 instead of skipping it
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 2.0, 'next'), 0, 'D before first cue should jump to cue #0');
assert.equal(Parser.resolveShortcutCueTarget(shortcutCues, 2.0, 'replay'), 0, 'R before first cue should jump to cue #0');

// Rapid consecutive stepping via recentJumpIndex + offsetSec support
assert.equal(
  Parser.resolveShortcutCueTarget(shortcutCues, 35.0, 'prev', { recentJumpIndex: 2 }),
  1,
  'Second rapid A press after jumping to #2 should step to #1'
);
assert.equal(
  Parser.resolveShortcutCueTarget(shortcutCues, 25.0, 'replay', { offsetSec: 6.5, syncRate: 1 }),
  2,
  'Shortcut target must honor active sync offsetSec (25 + 6.5 = 31.5 -> cue #2)'
);

// Overlay shortcut hardening contracts
assert.ok(
  overlayCode.includes('resolveShortcutCueTarget') &&
    overlayCode.includes('isEditableEvent(e)') &&
    overlayCode.includes('resolveShortcutKey(e)') &&
    overlayCode.includes('else if (slowReplayTargetEnd != null)'),
  'Overlay must use resolveShortcutCueTarget, Shadow DOM isEditableEvent, IME key mapping, and preserve custom playbackRate'
);

// 18. v1.5.5+ Top-docked toolbar & zero progress-bar blocking invariants
assert.ok(
  overlayCode.includes('.lg-top-dock') &&
    overlayCode.includes('.lg-sub-dock') &&
    overlayCode.includes('bottom: max(78px, var(--lg-bottom, 11%))'),
  'Toolbar must dock at top-center and subtitles must preserve >=78px bottom clearance above player progress bars'
);
assert.ok(
  /\.lg-toolbar\s*\{\s*pointer-events:\s*none;/.test(overlayCode),
  'Hidden .lg-toolbar must have pointer-events: none so it never creates an invisible click dead-zone'
);
assert.ok(
  overlayCode.includes('rect.bottom - e.clientY <= 76'),
  'Moving cursor into the bottom progress-bar zone must auto-hide the toolbar immediately'
);

// 19. v1.5.6 Untranslated-echo detection, script-aware sourceLang fallback & dual-endpoint resilience
const echoFnCode = swCode.match(/function resolveEffectiveSourceLang[\s\S]*?function isUntranslatedEcho[\s\S]*?\n\}/)?.[0];
assert.ok(echoFnCode, 'Service worker must define resolveEffectiveSourceLang and isUntranslatedEcho');
const { resolveEffectiveSourceLang, isUntranslatedEcho } = new Function(
  `${echoFnCode}; return { resolveEffectiveSourceLang, isUntranslatedEcho };`
)();

assert.equal(
  isUntranslatedEcho('And he began to hear the call of the buffalo.', 'And he began to hear the call of the buffalo.', 'zh-TW'),
  true,
  'Identical English echo for zh-TW target MUST be flagged as untranslated'
);
assert.equal(
  isUntranslatedEcho('And he began to hear the call of the buffalo.', '他開始聽到野牛的呼喚。', 'zh-TW'),
  false,
  'Valid Traditional Chinese translation must NOT be flagged as echo'
);
assert.equal(
  isUntranslatedEcho('他開始聽到野牛的呼喚。', '他開始聽到野牛的呼喚。', 'zh-TW'),
  false,
  'Text already in zh-TW should NOT be flagged as untranslated echo'
);
assert.equal(
  resolveEffectiveSourceLang('And he began to hear the call of the buffalo.', 'ja', 'zh-TW'),
  'auto',
  'Stale manual ja sourceLang on English text must auto-fallback to auto'
);
assert.equal(
  resolveEffectiveSourceLang('今日はいい天気ですね', 'ja', 'zh-TW'),
  'ja',
  'Matching ja sourceLang on Japanese text should be preserved'
);
assert.ok(
  swCode.includes('googleTranslateAltEndpoint') &&
    swCode.includes('clients5.google.com/translate_a/t') &&
    swCode.includes('translateSingleResilient'),
  'Service worker must include dual-endpoint resilient single-line translation fallback'
);

// 20. v1.5.7 VidSrc / Vidy layered-player stacking escape, caption selectors & UI button protection
const bridgeCode = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
assert.ok(
  overlayCode.includes('#vidy-player-wrapper') &&
    overlayCode.includes('.vidy-container') &&
    overlayCode.includes("startEl.closest(") &&
    overlayCode.includes("fsEl.tagName !== 'VIDEO'"),
  'Overlay must mount on Vidy/VidSrc outer player container and never mount inside <video> or inner z-0 wrappers'
);
assert.ok(
  overlayCode.includes("'.vidy-captions'") &&
    overlayCode.includes("'.vidy-cue'") &&
    overlayCode.includes('.vidy-controls-section'),
  'Overlay must detect/hide Vidy native captions and ignore Vidy header/controls during DOM scans'
);
assert.ok(
  bridgeCode.includes('opensubtitles') && bridgeCode.includes('wyzie'),
  'Page bridge must intercept OpenSubtitles and Wyzie subtitle endpoints used by VidSrc/Vidy'
);

// 21. v1.6.0 Auto-Sync precision overhaul (word timestamps, cross-language AI-VAD, z-score noise rejection, latency compensation)
// 21a. Whisper leading-silence bug: segment reports start=0.0 even though first word starts at 2.60s
const leadingSilenceStt = alignByTranscriptMatch(
  [{ start: 0.0, end: 5.8, text: 'with great power comes great responsibility' }],
  enCues,
  100.0,
  {
    words: [
      { word: 'with', start: 2.6, end: 2.9 },
      { word: 'great', start: 2.9, end: 3.3 },
      { word: 'power', start: 3.3, end: 3.8 },
      { word: 'comes', start: 3.8, end: 4.2 },
      { word: 'great', start: 4.2, end: 4.7 },
      { word: 'responsibility', start: 4.7, end: 5.7 }
    ]
  }
);
assert.equal(leadingSilenceStt.ok, true, 'Word-anchored STT alignment should succeed');
assert.equal(leadingSilenceStt.wordAnchored, true, 'Result must indicate word-level anchoring');
// True cue starts at 132.4s, speech started at 100.0 + 2.6 = 102.6s -> exact offset = +29.8s (NOT +32.4s!)
assert.ok(
  Math.abs(leadingSilenceStt.offsetSec - 29.8) < 0.15,
  `Expected word-anchored offset ~29.8s (compensating 2.6s leading silence), got ${leadingSilenceStt.offsetSec}`
);

// 21b. Cross-language AI-VAD alignment: English speech rhythm aligned against Chinese subtitles shifted +38.0s!
const zhShiftedCues = [
  { start: 139.0, end: 140.5, text: '第一句中文台詞' },
  { start: 143.2, end: 145.4, text: '第二句中文台詞' },
  { start: 147.2, end: 149.0, text: '第三句中文台詞' },
  { start: 151.2, end: 153.6, text: '第四句中文台詞' }
];
const aiVadEnv = buildSpeechEnvelopeFromSegments(
  [
    { start: 1.0, end: 2.5, text: 'first line' },
    { start: 5.2, end: 7.4, text: 'second line' },
    { start: 9.2, end: 11.0, text: 'third line' }
  ],
  [],
  12.0,
  100
);
const crossLangRes = alignByVadCorrelation(aiVadEnv, 100, zhShiftedCues, 100.0, {
  maxShiftSec: 60,
  methodTag: 'ai-vad'
});
assert.equal(crossLangRes.ok, true, 'Cross-language AI-VAD alignment at +38s should succeed');
assert.equal(crossLangRes.method, 'ai-vad');
assert.ok(
  Math.abs(crossLangRes.offsetSec - 38.0) <= 0.25,
  `Expected cross-language AI-VAD offset ~38.0s, got ${crossLangRes.offsetSec}`
);

// 21c. Strict VAD noise rejection: flat/random uncorrelated movie noise must NOT produce a false positive
const noiseEnv = Array.from({ length: 120 }, (_, i) => (Math.sin(i * 1.7) * 0.5 + 0.5) * 0.6 + 0.2);
const noiseRes = alignByVadCorrelation(noiseEnv, 100, zhShiftedCues, 100.0, { maxShiftSec: 60 });
assert.equal(noiseRes.ok, false, 'Uncorrelated periodic/noise envelope must be rejected instead of jumping randomly');

// 21d. Latency compensation, word granularities, FFT speech purity, and repeat-sync drift guard contracts
assert.ok(
  swCode.includes('exactCaptureStartVideoTime') &&
    swCode.includes("form.append('timestamp_granularities[]', 'word')") &&
    swCode.includes('buildSpeechEnvelopeFromSegments'),
  'Service worker must compensate startup latency, request Whisper word timestamps, and support AI-VAD fallback'
);
assert.ok(
  offscreenCode.includes('speechBinLo') && offscreenCode.includes('startedAt'),
  'Offscreen audio capture must compute FFT speech-band purity and return exact startedAt'
);
assert.ok(
  overlayCode.includes('wallNow: Date.now()') &&
    overlayCode.includes('Math.abs(payload.anchor.videoTime - syncAnchors[0].videoTime) >= 300'),
  'Overlay must emit wallNow clock and guard automatic FPS drift to >=300s high-confidence AI spans'
);

// 22. v1.6.1 Symbol-only cue translation guard (♪ ♪) & cross-origin iframe video discovery
assert.equal(
  isUntranslatedEcho('♪ ♪', '♪ ♪', 'zh-TW'),
  false,
  'Music-note / symbol-only cues must NOT be flagged as untranslated echoes'
);
assert.equal(
  isUntranslatedEcho('...', '...', 'zh-TW'),
  false,
  'Punctuation-only cues must NOT be flagged as untranslated echoes'
);
assert.ok(
  overlayCode.includes('function needsTranslation(text)') &&
    overlayCode.includes('if (!needsTranslation(origText))') &&
    overlayCode.includes("message.type === 'PING_VIDEO_FRAME'") &&
    overlayCode.includes("type: 'REGISTER_VIDEO_FRAME'"),
  'Overlay must skip translating symbol-only cues and respond to PING_VIDEO_FRAME for cross-origin iframe discovery'
);
assert.ok(
  swCode.includes('discoverVideoFrameForTab') &&
    swCode.includes("case 'REGISTER_VIDEO_FRAME'") &&
    swCode.includes("case 'GET_ACTIVE_FRAME_STATUS'"),
  'Service worker must support cross-origin iframe video discovery and frame status routing'
);
const popupCode = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
assert.ok(
  popupCode.includes("type: 'GET_ACTIVE_FRAME_STATUS'"),
  'Popup must check active tab video status via Service Worker GET_ACTIVE_FRAME_STATUS'
);

// 23. v1.6.2 Urgent 1-line translation express lane, 429 failover, c1+c2 silent-gap anchoring & full-track Auto-Sync
// 23a. 2-cue merged candidate with a 3.5s silent gap between c1 and c2 must anchor accurately even when spoken words start in c2
const gapCues = [
  { start: 100.0, end: 101.8, text: 'Wait a minute.' },
  // 3.5s silent pause between 101.8 and 105.3
  { start: 105.3, end: 109.1, text: 'Life can be busy when everyone is rushing around.' },
  { start: 112.0, end: 114.5, text: 'Let us take a deep breath together.' }
];
const gapSyncRes = alignByTranscriptMatch(
  [{ start: 0.0, end: 4.8, text: 'Wait a minute. Life can be busy when everyone is rushing around.' }],
  gapCues,
  100.0, // spoken "Wait" at 100.0 -> cue c1 starts at 100.0; spoken "Life" at 102.0 -> cue c2 starts at 105.3
  {
    words: [
      { word: 'Life', start: 2.0, end: 2.3 },
      { word: 'can', start: 2.3, end: 2.5 },
      { word: 'be', start: 2.5, end: 2.7 },
      { word: 'busy', start: 2.7, end: 3.1 },
      { word: 'when', start: 3.1, end: 3.3 },
      { word: 'everyone', start: 3.3, end: 3.8 },
      { word: 'is', start: 3.8, end: 4.0 },
      { word: 'rushing', start: 4.0, end: 4.4 },
      { word: 'around', start: 4.4, end: 4.8 }
    ]
  }
);
assert.equal(gapSyncRes.ok, true, 'Merged c1+c2 gap sync should succeed');
assert.ok(
  Math.abs(gapSyncRes.offsetSec - 3.3) <= 0.35,
  `Expected c2-anchored offset ~3.3s (not gap-interpolated), got ${gapSyncRes.offsetSec}`
);

// 23b. Full-track fallback search recovers a +420s (7-minute) offset beyond the local ±240s window
const farCues = [
  { start: 50.0, end: 53.0, text: 'Opening credits roll silently over the snow.' },
  { start: 520.0, end: 524.5, text: 'Welcome to the grand Biltmore Christmas celebration tonight.' },
  { start: 525.0, end: 528.0, text: 'The decorations look absolutely magical.' }
];
const farSyncRes = alignByTranscriptMatch(
  [{ start: 0.0, end: 4.4, text: 'Welcome to the grand Biltmore Christmas celebration tonight.' }],
  farCues,
  99.0, // spoken "Welcome" at videoTime 100.0 -> cue starts at 520.0 -> offset = +420.0s
  {
    words: [
      { word: 'Welcome', start: 1.0, end: 1.4 },
      { word: 'to', start: 1.4, end: 1.6 },
      { word: 'the', start: 1.6, end: 1.8 },
      { word: 'grand', start: 1.8, end: 2.2 },
      { word: 'Biltmore', start: 2.2, end: 2.7 },
      { word: 'Christmas', start: 2.7, end: 3.2 },
      { word: 'celebration', start: 3.2, end: 3.9 },
      { word: 'tonight', start: 3.9, end: 4.4 }
    ]
  }
);
assert.equal(farSyncRes.ok, true, 'Full-track fallback search must recover a +420s offset');
assert.ok(
  Math.abs(farSyncRes.offsetSec - 420.0) <= 0.35,
  `Expected full-track offset ~420.0s, got ${farSyncRes.offsetSec}`
);

// 23c. Code contracts for urgent 1-line translation lane, clients5 batching, 429 cooldown, Whisper 400 fallback & diagnostics
assert.ok(
  overlayCode.includes('async function translateUrgentLine(rawText)') &&
    overlayCode.includes('function scheduleUrgentRetry(t, delayMs)') &&
    overlayCode.includes('let lookaheadInFlight = false;') &&
    overlayCode.includes('pretranslateWindow(displayIdx, isSeek)'),
  'Overlay must implement urgent 1-line translation lane, retry timer, single-flight lookahead, and seek debouncing'
);
assert.ok(
  swCode.includes('async function googleTranslateAltBatch(') &&
    swCode.includes('gtxRateLimitedUntil') &&
    swCode.includes('async function postWhisperTranscription(') &&
    !swCode.includes('[[LG_SEP]]'),
  'Service worker must use clients5 multi-q batching, gtx 429 cooldown, Whisper HTTP 400 retry, and avoid [[LG_SEP]]'
);
const sidepanelCode = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
assert.ok(
  popupCode.includes('matchedText') && sidepanelCode.includes('matchedText'),
  'Popup and Side Panel must surface Auto-Sync provider and matchedText diagnostics'
);

// 24. v1.6.3 Context invalidation handling, single-burst/multi-peak VAD guards, already-synced protection & repeated-line proximity
// 24a. Single-burst VAD clip must be rejected instead of jumping randomly across a sparse movie
const sparseCues = [
  { start: 75.0, end: 77.2, text: 'Random earlier line.' },
  { start: 102.0, end: 104.2, text: 'Only one line spoken right now.' },
  { start: 128.0, end: 130.2, text: 'Random later line.' }
];
const singleBurstEnv = Array.from({ length: 120 }, (_, i) => (i >= 20 && i <= 42 ? 0.9 : 0.05));
const singleBurstRes = alignByVadCorrelation(singleBurstEnv, 100, sparseCues, 100.0);
assert.equal(singleBurstRes.ok, false, 'Single-burst offline VAD clip must be rejected to prevent false jumps');

// 24b. Already-synced dialogue with identical rhythm 22s earlier must NOT jump -22s
const repeatedRhythmCues = [
  { start: 79.0, end: 81.0, text: 'Earlier line A.' },
  { start: 84.0, end: 86.2, text: 'Earlier line B.' },
  { start: 101.0, end: 103.0, text: 'Current line A.' },
  { start: 106.0, end: 108.2, text: 'Current line B.' }
];
const syncedEnv = Array.from({ length: 120 }, (_, i) => {
  const t = 100 + i * 0.1;
  return (t >= 101.0 && t <= 103.0) || (t >= 106.0 && t <= 108.2) ? 0.92 : 0.05;
});
const syncedVadRes = alignByVadCorrelation(syncedEnv, 100, repeatedRhythmCues, 100.0);
if (syncedVadRes.ok) {
  assert.ok(
    Math.abs(syncedVadRes.offsetSec) <= 0.5 && syncedVadRes.alreadySynced === true,
    `Already-synced VAD must stay near 0s (not jump -22s), got ${syncedVadRes.offsetSec}`
  );
}

// 24c. Repeated identical movie line ("Lat. 35, long. 114. Calling any survivors.") must pick the closer occurrence
const repeatCues = [
  { start: 300.0, end: 304.0, text: 'Lat. 35, long. 114. Calling any survivors.' },
  { start: 1933.0, end: 1937.0, text: 'Lat. 35, long. 114. Calling any survivors.' }
];
const repeatRes = alignByTranscriptMatch(
  [{ start: 0.5, end: 4.0, text: 'Lat 35 long 114 calling any survivors' }],
  repeatCues,
  1932.5,
  {
    maxSearchSec: 2000,
    words: [
      { word: 'Lat', start: 0.5, end: 0.8 },
      { word: '35', start: 0.8, end: 1.2 },
      { word: 'long', start: 1.2, end: 1.5 },
      { word: '114', start: 1.5, end: 2.0 },
      { word: 'calling', start: 2.1, end: 2.5 },
      { word: 'any', start: 2.5, end: 2.8 },
      { word: 'survivors', start: 2.8, end: 3.5 }
    ]
  }
);
assert.equal(repeatRes.ok, true, 'Repeated phrase match should succeed');
assert.ok(
  Math.abs(repeatRes.offsetSec) <= 0.5 && repeatRes.alreadySynced === true,
  `Repeated phrase must anchor to closer occurrence (offset ~0s), got ${repeatRes.offsetSec}`
);

// 24d. Code contracts for Extension context invalidated UX & no silent local VAD fallback on AI error
assert.ok(
  overlayCode.includes('runtimeContextInvalidated') &&
    overlayCode.includes('CONTEXT_INVALIDATED_MSG') &&
    overlayCode.includes('CueTap 已更新，請按 F5 重新整理頁面以恢復翻譯'),
  'Overlay must detect Extension context invalidated and display clear F5 reload prompt'
);
assert.ok(
  swCode.includes('if (useAiStt && sttError && !result?.ok)') &&
    swCode.includes('if (!useAiStt && !result?.ok') &&
    swCode.includes('alreadySynced: Boolean(result.alreadySynced)'),
  'Service worker must report AI STT API errors directly instead of silently falling back to noisy local VAD'
);

// 25. v1.6.4 Default social/short-video site filtering, subdomain matching & live enable/disable contracts
const { DEFAULT_DISABLED_SITES, normalizeSiteDomain, isSiteDisabled } = await import('../shared/constants.js');
assert.ok(
  DEFAULT_DISABLED_SITES.includes('facebook.com') &&
    DEFAULT_DISABLED_SITES.includes('instagram.com') &&
    DEFAULT_DISABLED_SITES.includes('tiktok.com') &&
    DEFAULT_DISABLED_SITES.includes('x.com') &&
    DEFAULT_DISABLED_SITES.includes('threads.net'),
  'DEFAULT_DISABLED_SITES must filter major social/short-video feed sites by default'
);
assert.equal(normalizeSiteDomain('https://www.facebook.com/reel/123456'), 'facebook.com');
assert.equal(normalizeSiteDomain('https://m.facebook.com/watch/'), 'm.facebook.com');
assert.equal(isSiteDisabled('https://www.facebook.com/reel/123456', DEFAULT_DISABLED_SITES), true);
assert.equal(isSiteDisabled('https://m.facebook.com/reel/999', DEFAULT_DISABLED_SITES), true);
assert.equal(isSiteDisabled('https://www.instagram.com/reels/abc', DEFAULT_DISABLED_SITES), true);
assert.equal(isSiteDisabled('https://www.tiktok.com/@user/video/1', DEFAULT_DISABLED_SITES), true);
assert.equal(isSiteDisabled('https://notfacebook.com/watch', DEFAULT_DISABLED_SITES), false, 'Suffix collision must NOT match facebook.com');
assert.equal(isSiteDisabled('https://www.youtube.com/watch?v=abc', DEFAULT_DISABLED_SITES), false, 'YouTube must remain enabled by default');
assert.equal(isSiteDisabled('https://wmovies.cc/resident-evil-extinction/', DEFAULT_DISABLED_SITES), false, 'Video sites must remain enabled by default');
assert.ok(
  overlayCode.includes('function teardownOverlayForDisabledSite()') &&
    overlayCode.includes('function isCurrentSiteDisabled(disabledSites)') &&
    overlayCode.includes('if (siteDisabled) return;'),
  'Overlay must enforce siteDisabled and tear down cleanly when toggled off'
);
assert.ok(
  swCode.includes('topHost') && swCode.includes('siteDisabled'),
  'Service worker must propagate topHost and siteDisabled status'
);
assert.ok(
  popupCode.includes('btn-site-toggle') && sidepanelCode.includes('renderDisabledSites'),
  'Popup must expose 1-click site toggle and Side Panel must render site filter chips'
);

// 26. v1.6.5 Pre-launch Store Compliance Audit (manifest fields, privacy policy, restricted-page guards)
assert.equal(manifest.minimum_chrome_version, '116', 'Manifest must declare minimum_chrome_version 116');
assert.ok(
  typeof manifest.homepage_url === 'string' && manifest.homepage_url.startsWith('https://'),
  'Manifest must declare a valid https homepage_url'
);
const privacyDoc = fs.readFileSync(path.join(ROOT, 'PRIVACY_POLICY.md'), 'utf8');
assert.ok(
  !privacyDoc.includes('[your-email@example.com]') && !privacyDoc.includes('[請填入您的聯絡信箱]'),
  'PRIVACY_POLICY.md must not contain unfinished email placeholders'
);
assert.ok(
  swCode.includes("!/^https?:\\/\\//i.test(tabUrl)") &&
    swCode.includes('目前在過濾名單中'),
  'Service worker must reject Auto-Sync gracefully on restricted browser pages and filtered sites'
);

// 27. v1.6.6 YouTube 2026 PO-token timedtext capture, XSSI/large-header json3, XHR arraybuffer & SPA re-binding
const paddedPens = Array.from({ length: 60 }, (_, i) => ({ szPenSize: 100 + i, fcForeColor: 16777215 }));
const xssiLargeJson3 =
  ")]}'\n" +
  JSON.stringify({
    wireMagic: 'pb3',
    pens: paddedPens,
    events: [
      { tStartMs: 1200, dDurationMs: 2400, segs: [{ utf8: 'Stay hungry, ' }, { utf8: 'stay foolish.' }] },
      { tStartMs: 4000, dDurationMs: 2200, segs: [{ utf8: 'Thank you all very much.' }] }
    ]
  });
assert.ok(xssiLargeJson3.indexOf('"events"') > 1800, 'Test fixture must push "events" past 1800 chars');
const ytParsed = Parser.parseSubtitles(xssiLargeJson3, 'https://www.youtube.com/api/timedtext?v=abc&pot=xyz&fmt=json3');
assert.equal(ytParsed.length, 2, 'XSSI-prefixed large-header YouTube json3 must parse all cues');
assert.equal(ytParsed[0].text, 'Stay hungry, stay foolish.');

const pageBridgeCode = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
assert.ok(
  pageBridgeCode.includes("rType === 'arraybuffer'") &&
    pageBridgeCode.includes("rType === 'json'") &&
    pageBridgeCode.includes('"wireMagic"') &&
    pageBridgeCode.includes("mp.loadModule('captions')") &&
    pageBridgeCode.includes('recordYouTubePotFromUrl') &&
    pageBridgeCode.includes("origFetch(url, { credentials: 'include' })"),
  'page-bridge.js must intercept XHR arraybuffer/json, detect wireMagic json3, activate YouTube captions module, and fetch timedtext in-page with credentials'
);
assert.ok(
  overlayCode.includes('async function fetchYouTubeCaptionText(url)') &&
    overlayCode.includes('#shorts-player') &&
    overlayCode.includes('explicitCaptionSel'),
  'overlay.js must support same-origin YouTube fetch, Shorts player container, and explicit player DOM caption fallback'
);

// 28. v1.6.7 Exact cue pause clearing (subtitles hide immediately during silent movie gaps)
const pauseTestCues = [
  { start: 10.0, end: 12.0, text: 'First line.' },
  { start: 16.0, end: 18.0, text: 'Second line after 4s silence.' }
];
assert.equal(Parser.findActiveCueIndex(pauseTestCues, 11.0, 0, 1), 0, 'Cue 0 must be active inside [10, 12]');
assert.equal(Parser.findActiveCueIndex(pauseTestCues, 12.3, 0, 1), -1, 'Silent gap at 12.3s must clear subtitle');
assert.equal(Parser.findActiveCueIndex(pauseTestCues, 15.5, 0, 1), -1, 'Silent gap at 15.5s must remain clear');
assert.equal(Parser.findActiveCueIndex(pauseTestCues, 16.2, 0, 1), 1, 'Cue 1 must appear at 16.2s');
assert.ok(
  !overlayCode.includes('cueTime - cues[nearestIdx].end <= 5.0') &&
    overlayCode.includes('return activeIdx >= 0 && cues[activeIdx] ? cues[activeIdx].text : \'\';'),
  'Overlay getCurrentOriginalText must follow exact cue [start, end] timing with zero lingering hangover'
);

// 29. v1.6.8 YouTube SPA video-switching race protection, per-video payload cache & videoId-aware switching
const pageBridgeCode29 = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
const overlayCode29 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(
  pageBridgeCode29.includes('cachedPayloadByYtVideo') &&
    pageBridgeCode29.includes('onYouTubeVideoSwitched') &&
    pageBridgeCode29.includes("window.addEventListener('yt-navigate-start'") &&
    pageBridgeCode29.includes("window.addEventListener('yt-page-data-updated'") &&
    pageBridgeCode29.includes('capturedTimedTextVideos.delete(nextVid)'),
  'page-bridge.js must track YouTube SPA transitions across start/finish/page-data/poll, cache payloads per videoId, and clear stale guards on switch'
);
assert.ok(
  overlayCode29.includes('function extractYouTubeVideoIdFromUrl(rawUrl)') &&
    overlayCode29.includes('forceActivate = false') &&
    overlayCode29.includes('if (nextVid && nextVid === currentYoutubeVideoId && tracksMap.size > 0)') &&
    overlayCode29.includes('if (pageYtVid && payloadYtVid !== pageYtVid) return;'),
  'overlay.js must guard VIDEO_NAVIGATED against wiping early-arrived tracks, drop stale payloads, and force-activate fresh YouTube tracks'
);

// 30. v1.6.9 YouTube Web Fullscreen black-screen fix (.html5-video-container expansion & zero-height wrapper guard)
const overlayCode30 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(
  overlayCode30.includes('.cuetap-webfs-target .html5-video-container') &&
    overlayCode30.includes('.cuetap-webfs-target .ytp-chrome-bottom') &&
    overlayCode30.includes('if (r.height < 40 || r.width < 80)'),
  'Web Fullscreen must expand YouTube .html5-video-container and any zero-height video wrappers to prevent black screen'
);

// 31. v1.8.0 Editorial Magazine + Interactive Colored Underlines + X-Ray Core Toggle + Frosted Spotlight + Japanese-only wordByWord
const swCode31 = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
const overlayCode31 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(
  swCode31.includes('function isJapaneseSentence(') &&
    swCode31.includes('async function handleAnalyzeGrammar') &&
    swCode31.includes('coreSummary') &&
    swCode31.includes('coachTip') &&
    swCode31.includes('paraphrases') &&
    swCode31.includes('speakAlong') &&
    swCode31.includes('const wordByWord = isJapanese'),
  'service-worker.js handleAnalyzeGrammar must emit spans/coreSummary/coachTip/paraphrases/speakAlong and restrict wordByWord to Japanese sentences'
);
assert.ok(
  overlayCode31.includes('.lg-popover.is-grammar') &&
    overlayCode31.includes('.lg-gr-span.type-core') &&
    overlayCode31.includes('.lg-gr-xray-btn') &&
    overlayCode31.includes('.lg-gr-inline-speak') &&
    overlayCode31.includes('.lg-gr-spotlight') &&
    overlayCode31.includes('.lg-gr-row-label.sky') &&
    overlayCode31.includes('.lg-gr-row-label.violet') &&
    overlayCode31.includes('.lg-gr-row-label.amber') &&
    overlayCode31.includes('.lg-gr-row-label.emerald') &&
    overlayCode31.includes('.lg-jp-token') &&
    overlayCode31.includes('activeGrammarStepper') &&
    overlayCode31.includes('grammarHoverTimer') &&
    overlayCode31.includes('g.isJapanese && Array.isArray(g.wordByWord)') &&
    overlayCode31.includes('const grammarCache = new Map()') &&
    overlayCode31.includes("ui.popover.classList.remove('hidden', 'is-grammar')"),
  'overlay.js must implement v1.8.0 editorial magazine flow, colored underlines with 90ms hover intent, inline speaker, X-Ray toggle, frosted spotlight stepper, colored left labels, keyboard arrows, and Japanese-only wordByWord'
);

// 32. v1.7.1–v1.8.0 Behavioral check for isJapaneseSentence detection (kana, ja+kanji vs English/Korean/Chinese)
const isJaMatch = swCode31.match(/function isJapaneseSentence[\s\S]*?\n\}/);
assert.ok(isJaMatch, 'isJapaneseSentence helper must exist in service-worker.js');
const isJapaneseSentenceFn = new Function(`return (${isJaMatch[0]});`)();
assert.equal(isJapaneseSentenceFn('これはペンです。', 'auto'), true, 'Hiragana/Katakana sentence must be detected as Japanese');
assert.equal(isJapaneseSentenceFn('本当ですか？', 'auto'), true, 'Mixed kanji+kana sentence must be detected as Japanese');
assert.equal(isJapaneseSentenceFn('大丈夫', 'ja'), true, 'Kanji-only phrase with sourceLang=ja must be detected as Japanese');
assert.equal(isJapaneseSentenceFn('大丈夫', 'zh-TW'), false, 'Chinese kanji phrase without ja sourceLang must not be Japanese');
assert.equal(isJapaneseSentenceFn('I had no idea you were coming.', 'en'), false, 'English sentence must not trigger Japanese wordByWord');
assert.equal(isJapaneseSentenceFn('정말 감사합니다.', 'ko'), false, 'Korean sentence must not trigger Japanese wordByWord');

// 33. v1.8.0 Behavioral check for buildSentenceSpanSegments (faithful substring alignment & fallback)
const segMatch = overlayCode31.match(/  function buildSentenceSpanSegments[\s\S]*?\n  \}/);
assert.ok(segMatch, 'buildSentenceSpanSegments helper must exist in overlay.js');
const buildSegmentsFn = new Function(`return (${segMatch[0]});`)();
const aligned = buildSegmentsFn("I'm not gonna lie, it slipped my mind.", [
  { text: "I'm not gonna lie,", type: 'expr' },
  { text: 'it slipped my mind.', type: 'core' }
]);
assert.equal(aligned.map((s) => s.text).join(''), "I'm not gonna lie, it slipped my mind.", 'Aligned segments must faithfully reconstruct the original sentence including spaces');
assert.equal(aligned.filter((s) => s.spanIndex >= 0).length, 2, 'Aligned segments must preserve span indices');
const jaAligned = buildSegmentsFn('実は昨日からずっと気になってたんだけど、聞いてもいい？', [
  { text: '実は昨日から', type: 'mod' },
  { text: 'ずっと気になってたんだけど、', type: 'expr' },
  { text: '聞いてもいい？', type: 'core' }
]);
assert.equal(jaAligned.map((s) => s.text).join(''), '実は昨日からずっと気になってたんだけど、聞いてもいい？', 'Japanese segments must concatenate with zero injected spaces');

// 34. v1.8.1 Strict JSON Schema builders & resilient normalizeGrammarPayload (unwrap nested objects, snake_case, synonyms)
const schemaMatch = swCode31.match(/function buildGrammarJsonSchemas[\s\S]*?\n\}/);
const normMatch = swCode31.match(/function normalizeGrammarPayload[\s\S]*?\n\}/);
assert.ok(schemaMatch && normMatch, 'buildGrammarJsonSchemas and normalizeGrammarPayload must exist in service-worker.js');
const buildSchemasFn = new Function(`return (${schemaMatch[0]});`)();
const normPayloadFn = new Function(`return (${normMatch[0]});`)();

const enSchemas = buildSchemasFn(false);
assert.ok(enSchemas.jsonSchema.required.includes('spans') && !enSchemas.jsonSchema.required.includes('wordByWord'), 'English JSON schema must require spans and omit wordByWord');
assert.equal(enSchemas.geminiSchema.type, 'OBJECT', 'Gemini schema must use uppercase OBJECT type');
const jaSchemas = buildSchemasFn(true);
assert.ok(jaSchemas.jsonSchema.required.includes('wordByWord'), 'Japanese JSON schema must require wordByWord');

const messyWrapped = {
  analysis: {
    translation: 'Roy，我們最好通知別人。',
    register: '日常口語 · 緊張提醒',
    cefr: 'B1',
    core_summary: 'we better alert someone → 我們最好通知別人',
    coach_tip: '口語中常把 had better 省略成 better。',
    chunks: [
      { segment: 'we better alert someone', role: 'core', role_label: '核心主幹', expression: 'had better', gloss: '最好', explanation: '口語省略 had。' }
    ],
    alternatives: [{ style: '較正式', sentence: 'We should inform someone about this.' }],
    examples: [{ sentence: 'You better get going.', translation: '你最好出發了。' }]
  }
};
const normalizedMessy = normPayloadFn(messyWrapped, '- Roy, we better alert someone about this.', false);
assert.equal(normalizedMessy.schemaVersion, 2, 'Normalized payload must include schemaVersion 2');
assert.equal(normalizedMessy.tone, '日常口語 · 緊張提醒');
assert.equal(normalizedMessy.level, 'B1');
assert.equal(normalizedMessy.spans.length, 1);
assert.equal(normalizedMessy.spans[0].phrase, 'had better');
assert.equal(normalizedMessy.paraphrases.length, 1);
assert.equal(normalizedMessy.speakAlong.length, 1);
assert.ok(
  overlayCode31.includes('g.schemaVersion !== 2') && overlayCode31.includes('bypassCache: true'),
  'overlay.js must detect stale service worker / hollow payload and expose a retry button'
);

// 35. v1.8.1 Reject WebVTT thumbnail sprites (e.g. p_0.jpg#xywh=...) & player subtitle settings menu UI text (e.g. Press4TV)
const spriteVtt = `WEBVTT

00:00:00.000 --> 00:00:05.000
p_0.jpg#xywh=0,0,150,84

00:24:45.000 --> 00:24:50.000
p_0.jpg#xywh=1350,756,150,84
`;
assert.equal(Parser.parseSubtitles(spriteVtt, 'https://cdn.example.com/v1/thumb.vtt').length, 0, 'Thumbnail sprite VTT must parse to 0 cues');
assert.equal(Parser.parseSubtitles(spriteVtt, 'https://cdn.example.com/p_sprite.vtt').length, 0, 'Sprite VTT regardless of URL must be rejected by cue inspection');
assert.equal(Parser.isNonDialogueCueText('p_0.jpg#xywh=1350,756,150,84'), true, '#xywh sprite cue must be flagged non-dialogue');
assert.equal(Parser.isNonDialogueCueText('https://cdn.site.com/thumbs/001.webp'), true, 'Standalone image URL cue must be flagged non-dialogue');
assert.equal(Parser.isNonDialogueCueText('Roy, we better alert someone about this.'), false, 'Normal English dialogue must not be flagged non-dialogue');

const press4MenuText =
  'SubtitlesCustomizeOffUpload subtitle fileSync subtitle to audioArabicCzechEnglishFrenchGermanItalianPolishPortugueseSlovakSpanishTurkish';
assert.equal(Parser.isLikelyPlayerUiText(press4MenuText), true, 'Press4TV subtitle settings menu text must be rejected');
assert.equal(Parser.isLikelyPlayerUiText('English French German Spanish Italian'), true, '4+ language list must be rejected as UI menu');
assert.equal(Parser.isLikelyPlayerUiText('I speak English, French, and Spanish.'), false, 'Normal dialogue mentioning 3 languages must NOT be rejected');

const pageBridgeCode35 = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
assert.ok(
  pageBridgeCode35.includes('looksLikeThumbnailSpriteVtt') &&
    pageBridgeCode35.includes('isThumbnailVttUrl') &&
    overlayCode31.includes("kind !== 'subtitles' && kind !== 'captions'") &&
    overlayCode31.includes('interactiveChildSel') &&
    overlayCode31.includes('isLikelyPlayerUiText'),
  'page-bridge.js and overlay.js must block thumbnail VTTs, metadata <track>s, and player subtitle menus'
);

// 36. v1.8.2 YouTube spoken-audio language auto-matching (Japanese videos -> ja subs, English videos -> en subs)
const pbCode36 = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
const normBaseMatch = pbCode36.match(/  function normalizeYtBaseLang[\s\S]*?\n  \}/);
const detectSpokenMatch = pbCode36.match(/  function detectYouTubeSpokenLanguage[\s\S]*?\n  \}/);
const pickTrackMatch = pbCode36.match(/  function pickPreferredYtTrack[\s\S]*?\n  \}/);
assert.ok(normBaseMatch && detectSpokenMatch && pickTrackMatch, 'YouTube spoken-language helpers must exist in page-bridge.js');

const ytHelpers = new Function(`
  const document = { title: '' };
  let cueTapReadyPrefs = { enabled: true, sourceLang: 'auto', targetLang: 'zh-TW' };
  ${normBaseMatch[0]}
  ${detectSpokenMatch[0]}
  ${pickTrackMatch[0]}
  return {
    setPrefs: (p) => { cueTapReadyPrefs = { ...cueTapReadyPrefs, ...p }; },
    detectYouTubeSpokenLanguage,
    pickPreferredYtTrack
  };
`)();

// 36a. Japanese video with ja ASR + en/ar/zh-TW manual fan subs -> MUST pick ja (NOT ar or en!)
const jpVideoTracks = [
  { languageCode: 'ar', kind: '' },
  { languageCode: 'en', kind: '' },
  { languageCode: 'ja', kind: 'asr' },
  { languageCode: 'zh-TW', kind: '' }
];
const jpSpoken = ytHelpers.detectYouTubeSpokenLanguage({ videoDetails: { title: '東京vlog' } }, jpVideoTracks);
assert.equal(jpSpoken, 'ja', 'Japanese video with ja ASR must detect spokenLang=ja');
assert.equal(ytHelpers.pickPreferredYtTrack(jpVideoTracks, jpSpoken).languageCode, 'ja', 'Japanese video must pick ja ASR over foreign manual subs');

// 36b. Japanese video with BOTH ja manual + ja ASR + en manual -> MUST pick ja manual!
const jpManualTracks = [
  { languageCode: 'en', kind: '' },
  { languageCode: 'ja', kind: 'asr' },
  { languageCode: 'ja', kind: '' }
];
const jpPickedManual = ytHelpers.pickPreferredYtTrack(jpManualTracks, 'ja');
assert.equal(jpPickedManual.languageCode, 'ja');
assert.equal(jpPickedManual.kind, '', 'Manual ja track must be preferred over ja ASR');

// 36c. English video with en ASR + ar/de/zh-TW manual subs -> MUST pick en (NOT ar!)
const enVideoTracks = [
  { languageCode: 'ar', kind: '' },
  { languageCode: 'de', kind: '' },
  { languageCode: 'en', kind: 'asr' },
  { languageCode: 'zh-TW', kind: '' }
];
const enSpoken = ytHelpers.detectYouTubeSpokenLanguage({ videoDetails: { title: 'Spider-Man Official Trailer' } }, enVideoTracks);
assert.equal(enSpoken, 'en', 'English video with en ASR must detect spokenLang=en');
assert.equal(ytHelpers.pickPreferredYtTrack(enVideoTracks, enSpoken).languageCode, 'en', 'English video must pick en over Arabic manual subs');

// 36d. Multi-audio video with default audioTrack.id = 'ja.4' -> detects ja even without ASR
const multiAudioPr = {
  streamingData: {
    adaptiveFormats: [
      { audioTrack: { id: 'en.4', audioIsDefault: false } },
      { audioTrack: { id: 'ja.4', audioIsDefault: true } }
    ]
  },
  videoDetails: { title: 'Anime Trailer' }
};
assert.equal(ytHelpers.detectYouTubeSpokenLanguage(multiAudioPr, [{ languageCode: 'en', kind: '' }, { languageCode: 'ja', kind: '' }]), 'ja', 'Default adaptiveFormat audioTrack must win for multi-audio videos');

// 36e. Explicit user sourceLang override ('ko') takes priority when available
ytHelpers.setPrefs({ sourceLang: 'ko' });
assert.equal(
  ytHelpers.pickPreferredYtTrack([{ languageCode: 'en', kind: '' }, { languageCode: 'ko', kind: '' }], 'en').languageCode,
  'ko',
  'Explicit sourceLang override must be honored'
);

assert.ok(
  pbCode36.includes('autoSwitchedYtVideos') &&
    pbCode36.includes('capturedYtLangByVideo') &&
    pbCode36.includes('spokenLang'),
  'page-bridge.js must auto-switch YouTube CC to spokenLang once per video without fighting manual overrides'
);

// 37. v1.8.3 Groq 429 TPM rate-limit resilience (lean token cap, dual-model failover, friendly zh-TW error formatting)
const retrySecMatch = swCode31.match(/function extractRetryAfterSeconds[\s\S]*?\n\}/);
const friendlyErrMatch = swCode31.match(/function formatFriendlyApiError[\s\S]*?\n\}/);
assert.ok(retrySecMatch && friendlyErrMatch, 'Rate-limit helper functions must exist in service-worker.js');
const errHelpers = new Function(`
  ${retrySecMatch[0]}
  ${friendlyErrMatch[0]}
  return { extractRetryAfterSeconds, formatFriendlyApiError };
`)();
assert.equal(
  errHelpers.extractRetryAfterSeconds('{"error":{"message":"Rate limit reached... Please try again in 4.2s."}}'),
  4.2,
  'Must extract seconds from Groq 429 message'
);
assert.equal(
  errHelpers.extractRetryAfterSeconds('Please try again in 1m12.5s'),
  72.5,
  'Must extract minutes+seconds from 429 message'
);
const friendly429 = errHelpers.formatFriendlyApiError(
  'Groq',
  429,
  '{"error":{"message":"Rate limit reached for model openai/gpt-oss-20b. Please try again in 6.1s."}}'
);
assert.ok(
  friendly429.includes('每分鐘上限') && friendly429.includes('7 秒') && !friendly429.includes('{"error"'),
  'Groq 429 error must be formatted as friendly zh-TW guidance with rounded wait seconds, not raw JSON'
);
assert.ok(
  swCode31.includes("const GROQ_FAILOVER_MODELS = ['openai/gpt-oss-20b', 'openai/gpt-oss-120b']") &&
    swCode31.includes('const tokenCap = isJapanese ? 1150 : 900'),
  'service-worker.js must enable Groq dual-model 429 failover and lean 900/1150 token cap'
);

// 38. v1.8.4 Balanced JSON extraction, loose repair & Whisper-first multi-STT auto-sync chain
const balMatch = swCode31.match(/function findBalancedJsonSlice[\s\S]*?\n\}/);
const repMatch = swCode31.match(/function repairLooseJson[\s\S]*?\n\}/);
const extMatch = swCode31.match(/function extractJsonObject[\s\S]*?\n\}/);
const sttChainMatch = swCode31.match(/function resolveSttProviderChain[\s\S]*?\n\}/);
assert.ok(balMatch && repMatch && extMatch && sttChainMatch, 'JSON repair and STT chain helpers must exist in service-worker.js');
const jsonAndStt = new Function(`
  ${balMatch[0]}
  ${repMatch[0]}
  ${extMatch[0]}
  ${sttChainMatch[0]}
  return { extractJsonObject, resolveSttProviderChain };
`)();

// 38a. Concatenated JSON objects (exact cause of Gemini "Unexpected non-whitespace character after JSON at position 90")
const concatOut = jsonAndStt.extractJsonObject('{"segments":[{"start":1.2,"end":3.4,"text":"Hello world."}]}\n{"note":"extra trailing block"}');
assert.equal(concatOut.segments[0].text, 'Hello world.', 'Must parse first balanced JSON object without crashing on trailing JSON');

// 38b. Top-level array returned by Gemini Audio
const arrOut = jsonAndStt.extractJsonObject('```json\n[{"start":0.8,"end":2.5,"text":"We better alert someone."}]\n```');
assert.ok(Array.isArray(arrOut) && arrOut[0].text === 'We better alert someone.', 'Must parse top-level JSON array cleanly');

// 38c. Trailing comma & raw newline inside string literal
const messyJson = '{\n  "translation": "我不是，\n你知道。",\n  "tone": "口語",\n}';
const repaired = jsonAndStt.extractJsonObject(messyJson);
assert.equal(repaired.tone, '口語', 'Must repair trailing comma and unescaped newline inside string');

// 38d. Whisper-first STT chain (Groq Whisper preferred even when chat aiProvider is Gemini!)
const sttChain = jsonAndStt.resolveSttProviderChain({
  aiProvider: 'gemini',
  geminiApiKey: 'AIzaTest',
  groqApiKey: 'gsk_Test',
  openaiApiKey: 'sk-Test'
});
assert.deepEqual(sttChain, ['groq', 'openai', 'gemini'], 'Groq Whisper must be prioritized first for auto-sync accuracy');
assert.ok(
  swCode31.includes('Math.max(Number(maxTokens) || 950, 2048)') &&
    swCode31.includes('audioSchema') &&
    swCode31.includes('for (const candidateProvider of sttChain)'),
  'service-worker.js must give Gemini 2048 output tokens, enforce Gemini Audio schema, and iterate sttChain failover'
);

// 39. v1.9.0 Auto-Sync Precision Overhaul (16kHz PCM WAV, dual-clock bracketing, direct cue-onset RANSAC, SDH stripping, 20ms acoustic refinement)
// 39a. SDH/HI speaker prefixes & contraction expansion
assert.equal(
  stripSubtitleNonSpeech('ELIZABETH: [sighs]\n- I\'m not going anywhere.'),
  "I'm not going anywhere.",
  'Must strip uppercase SDH speaker prefixes, brackets, and dialogue dashes'
);
assert.deepEqual(
  tokenizeOrderedWords("ELIZABETH: I'm not going anywhere."),
  ['i', 'am', 'not', 'going', 'anywhere'],
  'Must preserve 1-char words (I/a) and expand contractions for exact onset matching'
);

// 39b. Multi-cue Direct Cue-Onset RANSAC with dramatic 2.2s mid-cue pause, SDH labels, misheard first word, and 1 outlier cue
// Ground truth offset = +4.20s (captureStartVideoTime = 200.0s -> cueTime = videoTime + 4.20s)
const multiCueTrack = [
  { start: 190.0, end: 193.0, text: 'Earlier unrelated dialogue line.' },
  // Cue 1 starts at 205.20 -> spoken at clip t=1.00 (200+1.00=201.00 -> offset=+4.20s), with 2.2s mid-cue pause!
  { start: 205.20, end: 210.40, text: 'ELIZABETH: I told you... we are never going back there.' },
  // Cue 2 starts at 211.00 -> spoken at clip t=6.80 (offset=+4.20s), word 0 "Well" misheard as "We'll"
  { start: 211.00, end: 213.30, text: '- Well maybe you should listen carefully.' },
  // Cue 3 starts at 214.12 -> spoken at clip t=9.90 (offset=+4.22s, clean exact onset)
  { start: 214.12, end: 216.20, text: 'ROY: Everybody stay calm right now.' },
  // Cue 4 fansubbed 0.30s early (outlier at +3.90s)
  { start: 216.10, end: 218.00, text: 'Open the door immediately please.' }
];
const multiCueWords = [
  // Cue 1: "I" at 1.00, dramatic 2.2s pause before "we" at 3.80!
  { word: 'I', start: 1.00, end: 1.15 },
  { word: 'told', start: 1.15, end: 1.40 },
  { word: 'you', start: 1.40, end: 1.60 },
  { word: 'we', start: 3.80, end: 3.95 },
  { word: 'are', start: 3.95, end: 4.10 },
  { word: 'never', start: 4.10, end: 4.45 },
  { word: 'going', start: 4.45, end: 4.80 },
  { word: 'back', start: 4.80, end: 5.10 },
  { word: 'there', start: 5.10, end: 5.50 },
  // Cue 2: misheard word 0 ("Wheel" instead of "Well") at 6.80
  { word: 'Wheel', start: 6.80, end: 7.05 },
  { word: 'maybe', start: 7.08, end: 7.40 },
  { word: 'you', start: 7.40, end: 7.55 },
  { word: 'should', start: 7.55, end: 7.80 },
  { word: 'listen', start: 7.80, end: 8.20 },
  { word: 'carefully', start: 8.20, end: 8.80 },
  // Cue 3: exact onset at 9.90
  { word: 'Everybody', start: 9.90, end: 10.40 },
  { word: 'stay', start: 10.40, end: 10.70 },
  { word: 'calm', start: 10.70, end: 11.00 },
  { word: 'right', start: 11.00, end: 11.30 },
  { word: 'now', start: 11.30, end: 11.60 },
  // Cue 4: fansubbed 0.30s early (spoken at 12.20 vs cue 216.10 -> +3.90s)
  { word: 'Open', start: 12.20, end: 12.50 },
  { word: 'the', start: 12.50, end: 12.65 },
  { word: 'door', start: 12.65, end: 12.95 },
  { word: 'immediately', start: 12.95, end: 13.50 },
  { word: 'please', start: 13.50, end: 13.80 }
];
const multiRes = alignByTranscriptMatch([], multiCueTrack, 200.0, { words: multiCueWords });
assert.equal(multiRes.ok, true, 'Multi-cue word-onset alignment must succeed');
assert.equal(multiRes.wordAnchored, true, 'Must report wordAnchored=true');
assert.ok(multiRes.lockedCueCount >= 3, `Expected >= 3 locked cues, got ${multiRes.lockedCueCount}`);
assert.ok(
  Math.abs(multiRes.offsetSec - 4.20) <= 0.08,
  `Weighted median across cue onsets must nail +4.20s within ±0.08s, got ${multiRes.offsetSec}`
);

// 39c. Dual-clock captureStartVideoTime recovers from 1.8s startup buffering during tabCapture/offscreen init
const bufferedClock = resolveCaptureStartVideoTime(
  { currentTime: 100.0, wallNow: 10000 },
  { hasVideo: true, currentTime: 112.42, wallNow: 24220 },
  {
    captureMode: 'pcm-wav',
    firstSampleAt: 12200, // 2.2s after beforeCtx, during which video buffered 1.8s and only reached 100.40s
    lastSampleAt: 24200,
    exactAudioDurationSec: 12.0
  },
  1.0
);
assert.equal(bufferedClock.source, 'after-backproject', 'Must trust afterCtx back-projection when startup buffering caused clock skew');
assert.ok(
  Math.abs(bufferedClock.videoTime - 100.40) <= 0.03,
  `Expected exact start videoTime ~100.40s (healing 1.8s buffering skew), got ${bufferedClock.videoTime}`
);
const smoothClock = resolveCaptureStartVideoTime(
  { currentTime: 100.0, wallNow: 10000 },
  { hasVideo: true, currentTime: 112.82, wallNow: 22830 },
  {
    captureMode: 'pcm-wav',
    firstSampleAt: 10800,
    lastSampleAt: 22800,
    exactAudioDurationSec: 12.0
  },
  1.0
);
assert.equal(smoothClock.source, 'dual-avg', 'Must average both clocks when skew <= 0.25s');
assert.ok(Math.abs(smoothClock.videoTime - 100.80) <= 0.03, `Expected ~100.80s, got ${smoothClock.videoTime}`);

// 39d. 20ms Acoustic Onset Refinement snaps Gemini Audio's +1.15s sloppy timestamp back to true +10.00s
const refineCues = [
  { start: 111.0, end: 113.2, text: 'First spoken sentence.' },
  { start: 115.0, end: 117.4, text: 'Second spoken sentence.' },
  { start: 118.8, end: 120.6, text: 'Third spoken sentence.' }
];
// True offset = +10.00s at captureStartVideoTime = 100.0s -> speech in 20ms bins at t=[1.0..3.2], [5.0..7.4], [8.8..10.6]
const fineEnv = Array.from({ length: 600 }, (_, i) => {
  const t = i * 0.02;
  const active = (t >= 1.0 && t <= 3.2) || (t >= 5.0 && t <= 7.4) || (t >= 8.8 && t <= 10.6);
  return active ? 0.92 : 0.04;
});
const refinedRes = refineOffsetWithAcousticOnset(11.15, fineEnv, 20, refineCues, 100.0, {
  maxRefineSec: 1.8,
  currentSyncRate: 1,
  playbackRate: 1
});
assert.equal(refinedRes.applied, true, '20ms acoustic refinement must correct coarse Gemini +1.15s error');
assert.ok(
  Math.abs(refinedRes.offsetSec - 10.0) <= 0.12,
  `Expected acoustic-refined offset ~10.00s, got ${refinedRes.offsetSec}`
);

// 39e. Whisper silence hallucination ("Thank you.") must NOT yank the timeline
const hallucinationCues = [
  { start: 40.0, end: 42.0, text: 'Thank you.' },
  { start: 160.0, end: 163.0, text: 'Let us inspect the engine room right now.' }
];
const hallRes = alignByTranscriptMatch(
  [{ start: 0.5, end: 1.8, text: 'Thank you.' }],
  hallucinationCues,
  160.0,
  {
    words: [
      { word: 'Thank', start: 0.5, end: 0.9 },
      { word: 'you', start: 0.9, end: 1.3 }
    ]
  }
);
assert.equal(hallRes.ok, false, 'Single-cue Whisper silence hallucination must be rejected');

// 39f. Code contracts for v1.9.0 PCM WAV capture, WAV upload, dual-clock sync & wordAnchored drift guard
const offscreenCode39 = fs.readFileSync(path.join(ROOT, 'offscreen/audio-sync.js'), 'utf8');
assert.ok(
  offscreenCode39.includes('encodeInt16ChunksToWav') &&
    offscreenCode39.includes('computeFineSpeechEnvelope') &&
    offscreenCode39.includes('silentAudio') &&
    offscreenCode39.includes("captureMode: totalPcm16kSamples >= 8000 ? 'pcm-wav'"),
  'offscreen/audio-sync.js must capture sample-accurate 16kHz PCM WAV, 20ms speech envelope, and reject silent clips'
);
assert.ok(
  swCode31.includes("cleanMime.includes('wav') ? 'wav'") &&
    swCode31.includes('resolveCaptureStartVideoTime') &&
    swCode31.includes('refineOffsetWithAcousticOnset') &&
    swCode31.includes('useAiStt ? 12000 : 14000'),
  'service-worker.js must upload WAV, use dual-clock bracketing, run 20ms acoustic refinement, and capture 12s for AI STT'
);
assert.ok(
  overlayCode.includes('Boolean(payload.wordAnchored)') &&
    overlayCode.includes('encodePcm16ToWavBuffer'),
  'overlay.js must restrict 2-point auto-drift to wordAnchored anchors and support PCM WAV fallback capture'
);

// 40. v1.9.1 Universal non-YouTube SPA navigation & in-place <video> source-change auto-reset
const bridgeCode40 = fs.readFileSync(path.join(ROOT, 'content/page-bridge.js'), 'utf8');
const overlayCode40 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');

const spaNormMatch = bridgeCode40.match(/const TRANSIENT_TIME_PARAMS = [\s\S]*?const normalizeSpaUrlForReset = [\s\S]*?\n    \};/);
const srcKeyMatch = overlayCode40.match(/function normalizeVideoSrcKey[\s\S]*?\n  \}/);
const diffSrcMatch = overlayCode40.match(/function isDifferentVideoSource[\s\S]*?\n  \}/);
assert.ok(spaNormMatch && srcKeyMatch && diffSrcMatch, 'SPA URL normalizer and video source-change helpers must exist');

const navHelpers = new Function(`
  const window = { location: { href: 'https://example.com/' } };
  ${spaNormMatch[0]}
  ${srcKeyMatch[0]}
  ${diffSrcMatch[0]}
  return { normalizeSpaUrlForReset, normalizeVideoSrcKey, isDifferentVideoSource };
`)();

// 40a. Non-YouTube SPA URL changes trigger reset while transient timestamp/anchor changes do NOT
assert.notEqual(
  navHelpers.normalizeSpaUrlForReset('https://dulo.foo/watch/tv/12345/1/1'),
  navHelpers.normalizeSpaUrlForReset('https://dulo.foo/watch/tv/12345/1/2'),
  'Switching episode pathname must trigger SPA reset'
);
assert.notEqual(
  navHelpers.normalizeSpaUrlForReset('https://www.bilibili.com/video/BV1abc?p=1'),
  navHelpers.normalizeSpaUrlForReset('https://www.bilibili.com/video/BV1abc?p=2'),
  'Switching multi-part query param (?p=1 -> ?p=2) must trigger SPA reset'
);
assert.equal(
  navHelpers.normalizeSpaUrlForReset('https://site.example/watch/99?t=45#comments'),
  navHelpers.normalizeSpaUrlForReset('https://site.example/watch/99?t=180#player'),
  'Updating playback timestamp (?t=) or non-route hash must NOT wipe active subtitles'
);
assert.notEqual(
  navHelpers.normalizeSpaUrlForReset('https://spa.example/#/watch/ep1'),
  navHelpers.normalizeSpaUrlForReset('https://spa.example/#/watch/ep2'),
  'Hash-routed SPA episode switch (#/...) must trigger reset'
);

// 40b. In-place <video> source-change detector resets on new videos while preserving 720p->1080p quality switches
assert.equal(
  navHelpers.isDifferentVideoSource(
    { srcKey: navHelpers.normalizeVideoSrcKey('https://cdn.example/ep1.mp4?token=aaa'), duration: 2700, lastTime: 120 },
    { srcKey: navHelpers.normalizeVideoSrcKey('https://cdn.example/ep2.mp4?token=bbb'), duration: 2700, currentTime: 0 }
  ),
  true,
  'Switching direct video file path must reset subtitles'
);
assert.equal(
  navHelpers.isDifferentVideoSource(
    { srcKey: navHelpers.normalizeVideoSrcKey('https://cdn.example/ep1.mp4?token=aaa'), duration: 2700, lastTime: 120 },
    { srcKey: navHelpers.normalizeVideoSrcKey('https://cdn.example/ep1.mp4?token=zzz'), duration: 2700, currentTime: 120 }
  ),
  false,
  'Refreshing signed CDN query token on the same video path must NOT wipe subtitles'
);
assert.equal(
  navHelpers.isDifferentVideoSource(
    { srcKey: 'blob:https://player.example/aaa', duration: 2700, lastTime: 300 },
    { srcKey: 'blob:https://player.example/bbb', duration: 2950, currentTime: 0.2 }
  ),
  true,
  'New blob source with different duration must reset subtitles'
);
assert.equal(
  navHelpers.isDifferentVideoSource(
    { srcKey: 'blob:https://player.example/aaa', duration: 2700, lastTime: 300 },
    { srcKey: 'blob:https://player.example/bbb', duration: 2700, currentTime: 0.1 }
  ),
  true,
  'New blob source restarting from t=0 (e.g. next episode of identical length) must reset subtitles'
);
assert.equal(
  navHelpers.isDifferentVideoSource(
    { srcKey: 'blob:https://player.example/aaa', duration: 2700, lastTime: 300 },
    { srcKey: 'blob:https://player.example/bbb', duration: 2700.4, currentTime: 299.6 }
  ),
  false,
  'Blob MediaSource rebuild at same timestamp & duration (720p->1080p quality switch) must preserve subtitles'
);

// 40c. Code contracts for bridge reset event & history hooks
assert.ok(
  bridgeCode40.includes("const EVENT_RESET = '__cuetap_reset__'") &&
    bridgeCode40.includes('history.pushState = function') &&
    bridgeCode40.includes('history.replaceState = function') &&
    bridgeCode40.includes("isGenericNav: true"),
  'page-bridge.js must hook history.pushState/replaceState, emit VIDEO_NAVIGATED for non-YouTube SPAs, and listen for __cuetap_reset__'
);
assert.ok(
  overlayCode40.includes("video.addEventListener('emptied'") &&
    overlayCode40.includes("video.addEventListener('loadstart'") &&
    overlayCode40.includes('notifyBridgeClearCache()'),
  'overlay.js must detect in-place video source switches and flush page-bridge cache'
);

// 41. v1.9.2 Hover-pause reliability fix (WMOVIES/VidSrc overlay hit-test, display:none->flex missed pointerenter & 350ms play guard)
const overlayCode41 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(
  overlayCode41.includes('let hoverPauseGuardUntil = 0;') &&
    overlayCode41.includes('Date.now() < popoverPauseGuardUntil || Date.now() < hoverPauseGuardUntil') &&
    overlayCode41.includes('hoverPauseGuardUntil = Date.now() + 350;') &&
    overlayCode41.includes('let hoverUserUnpaused = false;'),
  'overlay.js must guard hover-pause against player auto-resume for 350ms while respecting intentional user play'
);
assert.ok(
  overlayCode41.includes("subBox.addEventListener('pointerover'") &&
    overlayCode41.includes('function isPointInSubBox(x, y)') &&
    overlayCode41.includes('{ capture: true, passive: true }') &&
    overlayCode41.includes('function checkHoverPauseAfterRender()') &&
    overlayCode41.includes('ui.checkHoverPauseAfterRender?.()') &&
    overlayCode41.includes('z-index:2147483646'),
  'overlay.js must implement triple-layer hover-pause (pointermove/pointerover, capture-phase bounding-rect hit-test, post-render check, and high z-index)'
);
assert.ok(
  overlayCode41.includes('if (activeVideo && !videos.includes(activeVideo))'),
  'pauseVideoForHover and pauseVideoForPopover must explicitly include Shadow-DOM activeVideo'
);

// 42. v1.9.3 Japanese/Korean Stage-1 word-onset alignment, nested Whisper segment words & empty-audio guard
const jaMultiCues = [
  { start: 105.50, end: 108.00, text: '今日は本当にいい天気ですね。' },
  { start: 109.20, end: 111.50, text: '駅まで一緒に歩きましょう。' }
];
const jaWords = [
  { word: '今日は', start: 1.50, end: 2.00 },
  { word: '本当に', start: 2.00, end: 2.50 },
  { word: 'いい', start: 2.50, end: 2.80 },
  { word: '天気ですね', start: 2.80, end: 3.60 },
  { word: '駅まで', start: 5.20, end: 5.80 },
  { word: '一緒に', start: 5.80, end: 6.40 },
  { word: '歩きましょう', start: 6.40, end: 7.40 }
];
const jaOnsetRes = alignWordStreamToCueOnsets(jaWords, jaMultiCues, 100.0);
assert.ok(jaOnsetRes?.ok, 'Japanese subtitles must succeed in Stage 1 alignWordStreamToCueOnsets');
assert.equal(jaOnsetRes.lockedCueCount, 2, 'Japanese 2-cue clip must lock both cues');
assert.ok(Math.abs(jaOnsetRes.offsetSec - 4.00) <= 0.05, `Expected Japanese onset offset +4.00s, got ${jaOnsetRes.offsetSec}`);

const koCues = [
  { start: 210.00, end: 212.50, text: '나 정말 여기 가기 싫어.' },
  { start: 214.00, end: 216.20, text: '지금 바로 출발하자.' }
];
const koWords = [
  { word: '나', start: 2.00, end: 2.20 },
  { word: '정말', start: 2.20, end: 2.60 },
  { word: '여기', start: 2.60, end: 3.00 },
  { word: '가기', start: 3.00, end: 3.40 },
  { word: '싫어', start: 3.40, end: 3.90 },
  { word: '지금', start: 6.00, end: 6.40 },
  { word: '바로', start: 6.40, end: 6.80 },
  { word: '출발하자', start: 6.80, end: 7.60 }
];
const koOnsetRes = alignWordStreamToCueOnsets(koWords, koCues, 200.0);
assert.ok(koOnsetRes?.ok && koOnsetRes.lockedCueCount === 2, 'Korean short-word subtitles must succeed in Stage 1 alignWordStreamToCueOnsets');
assert.ok(Math.abs(koOnsetRes.offsetSec - 8.00) <= 0.05, `Expected Korean onset offset +8.00s, got ${koOnsetRes.offsetSec}`);

const swCode42 = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
const offscreenCode42 = fs.readFileSync(path.join(ROOT, 'offscreen/audio-sync.js'), 'utf8');
assert.ok(
  swCode42.includes('data.segments.flatMap((s) => (Array.isArray(s?.words) ? s.words : []))') &&
    offscreenCode42.includes('if (recordAudio && !audioBase64)'),
  'Service worker must extract nested segment.words and offscreen must reject empty audioBase64 captures'
);

for (const assetName of [
  'edge-store-icon-300.png',
  'screenshot-1-bilingual-subtitles.png',
  'screenshot-2-word-lookup.png',
  'screenshot-3-grammar-card.png',
  'screenshot-4-learning-hub.png',
  'promo-small-440x280.png',
  'promo-marquee-1400x560.png'
]) {
  assert.ok(fs.existsSync(path.join(ROOT, 'store-assets', assetName)), `Missing store asset: store-assets/${assetName}`);
}

assert.equal(SUPPORT_LINKS.portaly, 'https://portaly.cc/cuetap/support', 'Portaly support URL must match live page');

// 43. v1.9.6 UI/UX polish: remove Buy Me a Coffee, amber-gold Portaly, 2-tab compact popup + calm site switch, 4-state display cycle
const spHtml43 = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.html'), 'utf8');
const spCss43 = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.css'), 'utf8');
const popupHtml43 = fs.readFileSync(path.join(ROOT, 'popup/popup.html'), 'utf8');
const popupCss43 = fs.readFileSync(path.join(ROOT, 'popup/popup.css'), 'utf8');
const overlay43 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');

assert.ok(!spHtml43.includes('link-bmac') && !spHtml43.includes('Buy Me a Coffee'), 'Buy Me a Coffee button must be completely removed from sidepanel.html');
assert.ok(spCss43.includes('.hidden { display: none !important; }') && spCss43.includes('rgba(251, 188, 4, 0.18)'), 'Portaly button must use golden amber palette and .hidden must enforce !important');
assert.ok(
  popupHtml43.includes('tab-btn-controls') &&
    popupHtml43.includes('tab-btn-appearance') &&
    popupHtml43.includes('type="checkbox" id="btn-site-toggle"') &&
    !popupCss43.includes('.btn-site-toggle'),
  'Popup must use compact 2-tab layout and calm inline checkbox switch instead of red disable button'
);
assert.ok(
  DEFAULT_SETTINGS.subtitleDisplayMode === 'bilingual' &&
    overlay43.includes("const SUBTITLE_DISPLAY_ORDER = ['bilingual', 'blur-trans', 'orig-only', 'trans-only', 'hidden']") &&
    overlay43.includes('function cycleSubtitleDisplayMode()') &&
    overlay43.includes('.lg-root[data-display="hidden"] .lg-sub-dock { display: none; }'),
  'Overlay must implement 5-state subtitle display cycle (雙/霧/原/譯/隱) while keeping toolbar reachable when hidden'
);

// 44. v1.9.7 security audit hardening & bug fixes
assert.equal(sanitizeVideoUrl('https://www.youtube.com/watch?v=abc'), 'https://www.youtube.com/watch?v=abc', 'Valid HTTPS videoUrl allowed');
assert.equal(sanitizeVideoUrl('javascript:alert(1)'), '', 'javascript: videoUrl must be blocked');
assert.equal(sanitizeVideoUrl('data:text/html,<script>alert(1)</script>'), '', 'data: videoUrl must be blocked');
assert.equal(sanitizeVideoUrl('file:///etc/passwd'), '', 'file: videoUrl must be blocked');

const safeCard = createCard({ word: 'test', meaning: '測試', videoUrl: 'javascript:alert(1)' });
assert.equal(safeCard.videoUrl, '', 'createCard must strip unsafe videoUrl schemes');

assert.equal(
  Parser.decodeEntities('Hello &#65; &#99999999; &#xFFFFFF;'),
  'Hello A &#99999999; &#xFFFFFF;',
  'decodeEntities must not throw RangeError on out-of-range code points'
);
assert.equal(Parser.formatSrtTime(1.9996), '00:00:02,000', 'formatSrtTime must carry millisecond rounding cleanly');
assert.equal(Parser.formatSrtTime(59.9996), '00:01:00,000', 'formatSrtTime must carry minute rounding cleanly');

const parserSrc44 = fs.readFileSync(path.join(ROOT, 'content/subtitle-parser.js'), 'utf8');
assert.equal(
  (parserSrc44.match(/function normalizeCues\(/g) || []).length,
  1,
  'normalizeCues must only be declared once (no dead-code shadowing)'
);
const trimmedOverlap = Parser.normalizeCues([
  { start: 1.0, end: 5.0, text: 'First line' },
  { start: 2.5, end: 4.5, text: 'Second line' }
]);
assert.ok(
  trimmedOverlap[0].end < 2.5,
  `Overlapping sequential cue must be trimmed before next cue starts (got ${trimmedOverlap[0].end})`
);

const swSrc44 = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
assert.ok(
  swSrc44.includes('sender?.id && sender.id !== chrome.runtime.id') &&
    swSrc44.includes('function isExtensionUiSender(sender)') &&
    swSrc44.includes('function sanitizeSettingsForContent(settings)') &&
    swSrc44.includes('CONTENT_ALLOWED_SETTING_KEYS') &&
    swSrc44.includes('function isPrivateOrLocalHost(') &&
    swSrc44.includes('function validateOpenAiBaseUrl(') &&
    swSrc44.includes('function looksLikeSubtitleContent(') &&
    swSrc44.includes("credentials: sameOrigin ? 'same-origin' : 'omit'") &&
    swSrc44.includes('if (inFlightAutoSyncTabs.size > 0)') &&
    swSrc44.includes("case 'AUTHORIZE_WEB_FULLSCREEN':"),
  'service-worker.js must enforce sender privilege separation, secret stripping, SSRF protection, OpenAI URL validation, global offscreen lock, and Web Fullscreen token authorization'
);

const overlay44 = fs.readFileSync(path.join(ROOT, 'content/overlay.js'), 'utf8');
assert.ok(
  overlay44.includes('consumeAuthorizedWebFsToken(data.token, data.active)') &&
    overlay44.includes("type: 'AUTHORIZE_WEB_FULLSCREEN'") &&
    overlay44.includes('let popoverReqSeq = 0;') &&
    overlay44.includes("if (reqSeq !== popoverReqSeq || ui.popover.classList.contains('hidden')) return;") &&
    overlay44.includes("sentenceTranslation: g.translation || translationMap.get(sentence) || ''") &&
    overlay44.includes('message.settings.geminiModel !== settings.geminiModel') &&
    !overlay44.includes('message.settings.aiModel') &&
    overlay44.includes('r.audioUrl && /^https:\\/\\//i.test(String(r.audioUrl))') &&
    overlay44.includes('file.size > 5 * 1024 * 1024'),
  'overlay.js must enforce authenticated Web Fullscreen tokens, popover race guards, Grammar Card sentenceTranslation, model cache invalidation, HTTPS audio check, and 5MB upload limit'
);

const popupJs44 = fs.readFileSync(path.join(ROOT, 'popup/popup.js'), 'utf8');
const spJs44 = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
assert.ok(
  popupJs44.includes('function savePatchDebounced(') &&
    popupJs44.includes("window.addEventListener('pagehide', flushPendingSliderPatch)"),
  'popup.js must debounce slider saves and flush on pagehide'
);
assert.ok(
  spJs44.includes('/^[=+@\\t\\r]/.test(s)') &&
    spJs44.includes('file.size > 10 * 1024 * 1024') &&
    spJs44.includes("msg.type === 'SETTINGS_CHANGED'"),
  'sidepanel.js must neutralize CSV formula injection, cap backup uploads at 10MB, and sync SETTINGS_CHANGED'
);

const offscreenJs44 = fs.readFileSync(path.join(ROOT, 'offscreen/audio-sync.js'), 'utf8');
assert.ok(
  overlay44.includes("msg.kind === 'YOUTUBE_TRACKS' && IS_YOUTUBE_PAGE") &&
    overlay44.includes("!u.pathname.includes('/api/timedtext')") &&
    offscreenJs44.includes('if (!sender || sender.id !== chrome.runtime.id || sender.tab) return;') &&
    swSrc44.includes('.slice(0, 600)') &&
    swSrc44.includes('.slice(0, 500)'),
  'Pass-2 security checks: YouTube timedtext URL guard, offscreen sender guard, and API input length caps must all be enforced'
);

// 45. v1.9.9 orthogonal playback rhythm (3-state) & subtitle display (5-state) controls
assert.deepEqual(
  WATCH_MODES.map((m) => m.id),
  ['normal', 'auto-pause', 'repeat'],
  'WATCH_MODES must contain only the 3 pure playback rhythm modes'
);
assert.deepEqual(
  SUBTITLE_DISPLAY_MODES.map((m) => m.id),
  ['bilingual', 'blur-trans', 'orig-only', 'trans-only', 'hidden'],
  'SUBTITLE_DISPLAY_MODES must contain all 5 display modes (雙/霧/原/譯/隱)'
);
assert.ok(
  overlay44.includes('.lg-btn.mode-blur') &&
    overlay44.includes('.lg-root[data-display="blur-trans"] .lg-sub-box .lg-trans') &&
    !overlay44.includes('.lg-root[data-mode="blur-trans"]') &&
    !overlay44.includes('.lg-root[data-mode="blur-orig"]') &&
    !overlay44.includes('.lg-root[data-mode="listening"]') &&
    overlay44.includes("const order = ['normal', 'auto-pause', 'repeat'];"),
  'overlay.js must decouple blur-trans onto data-display and cycle modeBtn strictly across 3 playback rhythm modes'
);
assert.ok(
  popupHtml43.includes('id="display-mode-group"') &&
    popupHtml43.includes('pill-group cols-5') &&
    !popupHtml43.includes('id="show-translation"') &&
    popupHtml43.includes('雙／霧／原／譯／隱') &&
    popupCss43.includes('.pill-group.cols-5') &&
    popupJs44.includes('elPreviewBox.dataset.display = displayMode'),
  'Popup must expose 3-state playback rhythm + 5-state subtitle display without redundant show-translation checkbox'
);
assert.ok(
  swSrc44.includes('LEGACY_BLUR_WATCH_MODES') &&
    swSrc44.includes('function normalizeLoadedSettings(raw)') &&
    swSrc44.includes("new Set(['normal', 'auto-pause', 'repeat'])") &&
    swSrc44.includes("new Set(['bilingual', 'blur-trans', 'orig-only', 'trans-only', 'hidden'])"),
  'service-worker.js must validate 3 watch modes + 5 display modes and migrate legacy blur watch modes seamlessly'
);

// 46. v1.9.10 toolbar Auto-Sync icon placement (between webFsBtn & moreBtn) + Grammar auto-pause & toggle-resume
assert.ok(
  overlay44.includes('toolbar.append(modeBtn, grammarBtn, transToggleBtn, webFsBtn, autoSyncBtn, moreBtn);') &&
    overlay44.includes('moreMenu.append(trackRow, offsetRow, fileRow);') &&
    !overlay44.includes('const autoSyncRow') &&
    overlay44.includes('.lg-btn.is-syncing') &&
    overlay44.includes('@keyframes lg-sync-pulse'),
  'Auto-Sync must live as an icon-only button on the toolbar between webFsBtn and moreBtn with pulse feedback and no duplicate row in moreMenu'
);
assert.ok(
  overlay44.includes('function pauseVideoForPopover({ force = false } = {})') &&
    overlay44.includes("if (!force && !settings.autoPauseOnWordClick) return;") &&
    overlay44.includes("grammarBtn.addEventListener('pointerdown'") &&
    overlay44.includes('pauseVideoForPopover({ force: true });') &&
    overlay44.includes("if (!popover.classList.contains('hidden') && popover.classList.contains('is-grammar')) {\n        closePopover();\n        return;\n      }") &&
    overlay44.includes("ui.grammarBtn?.classList.add('active')") &&
    overlay44.includes("ui.grammarBtn?.classList.remove('active')"),
  'Clicking Grammar button must force-pause immediately, highlight active state, and toggle-close + resume playback on second click'
);

// 47. v1.9.11 precision auto-pause/repeat rAF + clamp, sidepanel transcript typography & A-/A+ stepper, and vocab delete confirmation modal
assert.ok(
  overlay44.includes('function syncWatchModeLoop()') &&
    overlay44.includes('function getEffectiveCueEnd(cues, cueIndex)') &&
    overlay44.includes('function markInternalWatchSeek()') &&
    overlay44.includes('if (suppressNextSeekedReset)') &&
    overlay44.includes('Date.now() < autoPauseGuardUntil') &&
    overlay44.includes('if (activeWatchMode !== appliedWatchMode)'),
  'overlay.js must run precision rAF monitoring, overlapping-cue effective end calculation, anti-overshoot clamping, and seeked guard for auto-pause & repeat'
);
assert.ok(
  spHtml43.includes('id="btn-transcript-font-dec"') &&
    spHtml43.includes('id="btn-transcript-font-inc"') &&
    spHtml43.includes('id="transcript-list" data-size="md"') &&
    spCss43.includes('--cue-orig-size: 15.5px;') &&
    spCss43.includes('--cue-trans-size: 14px;') &&
    spCss43.includes('.transcript-list[data-size="sm"]') &&
    spCss43.includes('.transcript-list[data-size="lg"]') &&
    spJs44.includes('cuetap_transcript_font_size') &&
    spJs44.includes('function applyTranscriptFontSize('),
  'Sidepanel transcript must default to 15.5px/14px and provide persistent sm/md/lg A-/A+ font stepper'
);
assert.ok(
  spHtml43.includes('id="confirm-modal"') &&
    spHtml43.includes('id="btn-confirm-cancel"') &&
    spHtml43.includes('id="btn-confirm-ok"') &&
    spCss43.includes('.modal-backdrop') &&
    spCss43.includes('.btn-danger-solid') &&
    spJs44.includes('function confirmDeleteVocabWord(') &&
    spJs44.includes('const confirmed = await confirmDeleteVocabWord(card.word, del);'),
  'Sidepanel vocab deletion must show custom dark frosted confirmation modal with word preview before calling DELETE_VOCAB'
);

// 48. v1.9.12 Firefox MV3 single-codebase dual-package architecture & official CueTap website integration
const { buildFirefoxManifest } = await import('../scripts/build-packages.mjs');
const chromeManifest48 = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
const fxManifest48 = buildFirefoxManifest(chromeManifest48);

assert.equal(chromeManifest48.homepage_url, 'https://tzuweihou.github.io/CueTap/', 'Chrome manifest homepage_url must point to official website');
assert.equal(SUPPORT_LINKS.website, 'https://tzuweihou.github.io/CueTap/', 'SUPPORT_LINKS.website must point to official website');
assert.ok(
  spHtml43.includes('id="link-website"') &&
    spHtml43.includes('https://tzuweihou.github.io/CueTap/') &&
    spJs44.includes("document.getElementById('link-website')"),
  'Side panel footer must expose official CueTap website link'
);

assert.equal(fxManifest48.manifest_version, 3, 'Firefox manifest must be Manifest V3');
assert.equal(fxManifest48.minimum_chrome_version, undefined, 'Firefox manifest must strip minimum_chrome_version');
assert.equal(fxManifest48.side_panel, undefined, 'Firefox manifest must strip Chrome side_panel');
assert.deepEqual(
  fxManifest48.background,
  { scripts: ['background/service-worker.js'], type: 'module' },
  'Firefox manifest must use background.scripts module array'
);
assert.equal(
  fxManifest48.sidebar_action?.default_panel,
  'sidepanel/sidepanel.html',
  'Firefox manifest must configure sidebar_action pointing to sidepanel.html'
);
assert.ok(
  !fxManifest48.permissions.includes('sidePanel') &&
    !fxManifest48.permissions.includes('tabCapture') &&
    !fxManifest48.permissions.includes('offscreen') &&
    fxManifest48.permissions.includes('storage') &&
    fxManifest48.permissions.includes('tabs') &&
    fxManifest48.permissions.includes('contextMenus'),
  'Firefox manifest must strip Chrome-only permissions while keeping storage/tabs/contextMenus'
);
assert.equal(
  fxManifest48.browser_specific_settings?.gecko?.id,
  'cuetap@tzuweihou.github.io',
  'Firefox manifest must declare gecko add-on ID for AMO signing'
);
assert.equal(
  fxManifest48.browser_specific_settings?.gecko?.strict_min_version,
  '140.0',
  'Firefox manifest must declare strict_min_version 140.0'
);
assert.deepEqual(
  fxManifest48.browser_specific_settings?.gecko?.data_collection_permissions?.required,
  ['websiteContent'],
  'Firefox manifest must declare AMO data_collection_permissions'
);
assert.ok(
  popupHtml43.includes('id="host-perm-banner"') &&
    popupHtml43.includes('id="btn-grant-host-perm"') &&
    popupJs44.includes('globalThis.browser?.sidebarAction') &&
    popupJs44.includes('chrome.permissions?.contains') &&
    popupJs44.includes('chrome.permissions?.request') &&
    swSrc44.includes('globalThis.browser?.sidebarAction') &&
    overlay44.includes('activeVideo.mozCaptureStream'),
  'Popup, service worker, and overlay must include full Firefox MV3 compatibility layer'
);

console.log('✅ All 48 CueTap v1.9.12 security & cross-browser verification suites passed!');







