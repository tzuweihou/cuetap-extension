import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { createCard, previewIntervals, reviewCard, isDue } from '../shared/srs.js';

const require = createRequire(import.meta.url);
const Parser = require('../content/subtitle-parser.js');

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');

// 1. Verify manifest.json & all referenced files exist
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'manifest.json'), 'utf8'));
assert.equal(manifest.manifest_version, 3, 'Must be Manifest V3');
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

// 6. Verify YouTube XML parsing
const sampleXml = `<transcript><text start="1.5" dur="2.0">Hello &amp; welcome</text></transcript>`;
const xmlCues = Parser.parseSubtitles(sampleXml, 'timedtext');
assert.equal(xmlCues.length, 1);
assert.equal(xmlCues[0].text, 'Hello & welcome');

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

// 10. Verify SRS flashcard scheduling
const card = createCard({ word: 'adaptable', meaning: '有適應力的', sentence: 'Your brain is adaptable.' });
assert.equal(isDue(card), true);
const preview = previewIntervals(card);
assert.equal(preview.again, '<1分');
assert.equal(preview.good, '1天');
const afterGood = reviewCard(card, 'good', 1000000);
assert.equal(afterGood.reps, 1);
assert.equal(afterGood.intervalDays, 1);
assert.equal(isDue(afterGood, 1000000 + 1000), false);
const afterAgain = reviewCard(afterGood, 'again', 2000000);
assert.equal(afterAgain.reps, 0);
assert.equal(afterAgain.lapses, 1);

// 11. Static security check: ensure no innerHTML or eval in extension scripts
const jsFiles = [
  'background/service-worker.js',
  'content/page-bridge.js',
  'content/subtitle-parser.js',
  'content/overlay.js',
  'popup/popup.js',
  'sidepanel/sidepanel.js',
  'shared/constants.js',
  'shared/srs.js'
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
assert.ok(!overlayCode.includes('.lg-toolbar:focus-within'), 'Must not trap toolbar visible via :focus-within');
assert.ok(overlayCode.includes('scheduleToolbarHide'), 'Must implement idle auto-hide timer for toolbar');

const { DEFAULT_SETTINGS, SUPPORT_LINKS } = await import('../shared/constants.js');
assert.equal(DEFAULT_SETTINGS.groqModel, 'openai/gpt-oss-20b', 'Default Groq model must be set');
assert.equal(DEFAULT_SETTINGS.autoPauseOnSubtitleHover, true, 'Default hover-pause must be enabled');
assert.ok(/^https:\/\//.test(SUPPORT_LINKS.buyMeACoffee), 'Buy Me a Coffee URL must be HTTPS');
assert.ok(/^https:\/\//.test(SUPPORT_LINKS.portaly), 'Portaly URL must be HTTPS');

const swCode = fs.readFileSync(path.join(ROOT, 'background/service-worker.js'), 'utf8');
assert.ok(swCode.includes("https://api.groq.com/openai/v1"), 'Service worker must support native Groq endpoint');
assert.ok(swCode.includes('flushTranslationCacheToStorage'), 'Service worker must coalesce translation cache writes');

const spCode = fs.readFileSync(path.join(ROOT, 'sidepanel/sidepanel.js'), 'utf8');
assert.ok(spCode.includes('configureChromeAiOption'), 'Side panel must hide chrome-ai on unsupported browsers like Edge');
assert.ok(spCode.includes('renderedCueNodes'), 'Side panel must incrementally patch transcript translations');
assert.ok(overlayCode.includes('scheduleVideoScan') && overlayCode.includes('scheduleDomScan'), 'Overlay observers must be throttled');
assert.ok(overlayCode.includes('pauseVideoForHover') && overlayCode.includes('createGrammarSentenceRow'), 'Overlay must support hover-pause and grammar sentence TTS');

console.log('✅ All 12 CueTap verification suites passed!');
