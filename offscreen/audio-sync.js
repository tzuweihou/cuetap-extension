/**
 * CueTap Offscreen Audio Capture Worker (MV3).
 * Temporarily captures tab audio for ~9–12s ONLY when the user triggers Auto-Sync:
 * - Pipes audio back to AudioContext.destination so tab sound never mutes
 * - Extracts a 300–3400Hz speech-band VAD envelope (for offline free sync)
 * - Optionally records a tiny ~32kbps WebM/Opus clip (for Groq Whisper / Gemini STT sync)
 */
(function () {
  'use strict';

  let activeCaptureStop = null;

  function arrayBufferToBase64(buffer) {
    const bytes = new Uint8Array(buffer);
    const chunkSize = 0x8000;
    let binary = '';
    for (let i = 0; i < bytes.length; i += chunkSize) {
      binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
    }
    return btoa(binary);
  }

  function rmsToVadEnvelope(rmsSamples) {
    if (!rmsSamples.length) return [];
    const sorted = [...rmsSamples].sort((a, b) => a - b);
    const noiseFloor = sorted[Math.floor(sorted.length * 0.2)] || 0;
    const peak = sorted[Math.floor(sorted.length * 0.95)] || 0;
    const span = Math.max(0.004, peak - noiseFloor);

    const raw = rmsSamples.map((r) => {
      const normalized = (r - noiseFloor * 1.15) / span;
      return Math.max(0, Math.min(1, normalized));
    });

    // 3-frame moving average to smooth transient clicks
    return raw.map((v, i) => {
      const prev = i > 0 ? raw[i - 1] : v;
      const next = i + 1 < raw.length ? raw[i + 1] : v;
      return Math.round(((prev + v * 2 + next) / 4) * 1000) / 1000;
    });
  }

  function pickRecorderMimeType() {
    if (typeof MediaRecorder === 'undefined') return '';
    const candidates = [
      'audio/webm;codecs=opus',
      'audio/webm',
      'audio/ogg;codecs=opus'
    ];
    for (const mime of candidates) {
      try {
        if (MediaRecorder.isTypeSupported(mime)) return mime;
      } catch {
        // Ignore
      }
    }
    return '';
  }

  async function captureTabAudio({ streamId, durationMs = 9500, frameMs = 100, recordAudio = true }) {
    if (activeCaptureStop) {
      try {
        activeCaptureStop();
      } catch {
        // Ignore
      }
      activeCaptureStop = null;
    }

    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId
        }
      },
      video: false
    });

    const audioCtx = new AudioContext();
    if (audioCtx.state === 'suspended') {
      await audioCtx.resume().catch(() => {});
    }
    let sampleTimer = null;
    let stopTimer = null;
    let recorder = null;
    const chunks = [];
    const rmsSamples = [];
    let startedAt = Date.now();
    let endedAt = startedAt;

    try {
      const source = audioCtx.createMediaStreamSource(stream);
      // CRITICAL: reconnect to speakers so user continues hearing video playback!
      source.connect(audioCtx.destination);

      // Raw analyser for FFT speech-band purity ratio (300–3400Hz vs bass explosions <250Hz & hiss >4000Hz)
      const fullAnalyser = audioCtx.createAnalyser();
      fullAnalyser.fftSize = 1024;
      fullAnalyser.smoothingTimeConstant = 0.2;
      source.connect(fullAnalyser);

      // Voice-band filter (300Hz–3400Hz) for clean speech-activity RMS extraction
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

      const timeBuf = new Float32Array(analyser.fftSize);
      const freqBuf = new Uint8Array(fullAnalyser.frequencyBinCount);
      const binHz = (audioCtx.sampleRate || 48000) / fullAnalyser.fftSize;
      const speechBinLo = Math.max(1, Math.floor(300 / binHz));
      const speechBinHi = Math.min(freqBuf.length - 1, Math.ceil(3400 / binHz));
      const lowBinHi = Math.max(1, Math.floor(240 / binHz));
      const highBinLo = Math.min(freqBuf.length - 1, Math.ceil(4200 / binHz));

      const sampleRms = () => {
        analyser.getFloatTimeDomainData(timeBuf);
        let sumSq = 0;
        for (let i = 0; i < timeBuf.length; i++) {
          sumSq += timeBuf[i] * timeBuf[i];
        }
        const voiceRms = Math.sqrt(sumSq / timeBuf.length);

        fullAnalyser.getByteFrequencyData(freqBuf);
        let speechE = 0;
        let nonSpeechE = 0;
        for (let i = 1; i < freqBuf.length; i++) {
          const e = freqBuf[i] * freqBuf[i];
          if (i >= speechBinLo && i <= speechBinHi) {
            speechE += e;
          } else if (i <= lowBinHi || i >= highBinLo) {
            nonSpeechE += e;
          }
        }
        const purity = speechE / (speechE + nonSpeechE * 1.15 + 1);
        // Weight voice RMS by speech-band purity so explosions & bass-heavy music are suppressed
        rmsSamples.push(voiceRms * (0.25 + 0.75 * purity));
      };

      const mimeType = recordAudio ? pickRecorderMimeType() : '';
      let recorderDone = Promise.resolve(null);
      if (recordAudio && typeof MediaRecorder !== 'undefined') {
        const opts = { audioBitsPerSecond: 32000 };
        if (mimeType) opts.mimeType = mimeType;
        recorder = new MediaRecorder(stream, opts);
        recorder.ondataavailable = (ev) => {
          if (ev.data && ev.data.size > 0) chunks.push(ev.data);
        };
        recorderDone = new Promise((resolve) => {
          recorder.onstop = () => {
            resolve(new Blob(chunks, { type: mimeType || 'audio/webm' }));
          };
          recorder.onerror = () => resolve(null);
        });
      }

      // Stamp wall-clock startedAt right at the moment audio recording & VAD sampling actually begin
      startedAt = Date.now();
      if (recorder) {
        recorder.start(500);
      }
      sampleTimer = setInterval(sampleRms, frameMs);
      sampleRms();

      await new Promise((resolve) => {
        const finish = () => {
          clearTimeout(stopTimer);
          clearInterval(sampleTimer);
          activeCaptureStop = null;
          endedAt = Date.now();
          resolve();
        };
        activeCaptureStop = finish;
        stopTimer = setTimeout(finish, Math.max(3000, Math.min(20000, Number(durationMs) || 10500)));
      });

      let audioBase64 = '';
      let finalMime = mimeType || 'audio/webm';
      if (recorder && recorder.state !== 'inactive') {
        recorder.stop();
        const blob = await recorderDone;
        if (blob && blob.size > 0 && blob.size <= 3_500_000) {
          finalMime = blob.type || finalMime;
          const buf = await blob.arrayBuffer();
          audioBase64 = arrayBufferToBase64(buf);
        }
      }

      return {
        ok: true,
        vadEnvelope: rmsToVadEnvelope(rmsSamples),
        frameMs,
        startedAt,
        endedAt,
        actualDurationMs: Math.max(1000, endedAt - startedAt),
        audioBase64,
        mimeType: finalMime
      };
    } finally {
      clearTimeout(stopTimer);
      clearInterval(sampleTimer);
      activeCaptureStop = null;
      try {
        stream.getTracks().forEach((t) => t.stop());
      } catch {
        // Ignore
      }
      try {
        await audioCtx.close();
      } catch {
        // Ignore
      }
    }
  }

  chrome.runtime.onMessage.addListener((message, _sender, sendResponse) => {
    if (!message || message.target !== 'offscreen') return;
    if (message.type === 'OFFSCREEN_CAPTURE_AUDIO') {
      captureTabAudio(message.payload || {})
        .then((res) => sendResponse(res))
        .catch((err) => sendResponse({ ok: false, error: err?.message || String(err) }));
      return true;
    }
    if (message.type === 'OFFSCREEN_ABORT_CAPTURE') {
      if (activeCaptureStop) activeCaptureStop();
      sendResponse({ ok: true });
      return;
    }
  });
})();
