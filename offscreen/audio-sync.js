/**
 * CueTap Offscreen Audio Capture Worker (MV3).
 * Temporarily captures tab audio for ~12–14s ONLY when the user triggers Auto-Sync:
 * - Pipes audio back to AudioContext.destination so tab sound never mutes
 * - Captures sample-accurate 16kHz 16-bit mono PCM WAV directly from AudioContext
 *   (eliminates MediaRecorder Opus/WebM preroll & container timestamp drift!)
 * - Computes a sample-0-locked 20ms speech-band envelope (for fine acoustic refinement)
 * - Extracts a 100ms FFT purity-weighted VAD envelope (for offline free sync)
 */
(function () {
  'use strict';

  const TARGET_SAMPLE_RATE = 16000;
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

  function writeAscii(view, offset, str) {
    for (let i = 0; i < str.length; i++) {
      view.setUint8(offset + i, str.charCodeAt(i));
    }
  }

  function encodeInt16ChunksToWav(chunks, totalSamples, sampleRate) {
    const dataBytes = totalSamples * 2;
    const buffer = new ArrayBuffer(44 + dataBytes);
    const view = new DataView(buffer);

    writeAscii(view, 0, 'RIFF');
    view.setUint32(4, 36 + dataBytes, true);
    writeAscii(view, 8, 'WAVE');
    writeAscii(view, 12, 'fmt ');
    view.setUint32(16, 16, true); // PCM chunk size
    view.setUint16(20, 1, true); // Linear PCM
    view.setUint16(22, 1, true); // Mono
    view.setUint32(24, sampleRate, true);
    view.setUint32(28, sampleRate * 2, true); // Byte rate
    view.setUint16(32, 2, true); // Block align
    view.setUint16(34, 16, true); // Bits per sample
    writeAscii(view, 36, 'data');
    view.setUint32(40, dataBytes, true);

    const out = new Int16Array(buffer, 44, totalSamples);
    let offset = 0;
    for (const chunk of chunks) {
      out.set(chunk, offset);
      offset += chunk.length;
    }
    return buffer;
  }

  /**
   * Computes a sample-0-locked 20ms speech-band (300–3400Hz) energy envelope
   * directly from the captured 16kHz PCM samples for sub-0.1s acoustic onset refinement.
   */
  function computeFineSpeechEnvelope(pcmChunks, totalSamples, sampleRate, binMs = 20) {
    const samplesPerBin = Math.max(64, Math.round((sampleRate * binMs) / 1000));
    const binCount = Math.floor(totalSamples / samplesPerBin);
    if (binCount < 20) return [];

    // 1st-order high-pass (~280Hz) + low-pass (~3400Hz) at 16kHz
    const rcHp = 1 / (2 * Math.PI * 280);
    const dt = 1 / sampleRate;
    const alphaHp = rcHp / (rcHp + dt);
    const rcLp = 1 / (2 * Math.PI * 3400);
    const alphaLp = dt / (rcLp + dt);

    let prevIn = 0;
    let prevHp = 0;
    let prevLp = 0;

    const rmsBins = new Array(binCount);
    let binIdx = 0;
    let sampleInBin = 0;
    let sumSq = 0;

    for (const chunk of pcmChunks) {
      for (let i = 0; i < chunk.length && binIdx < binCount; i++) {
        const x = chunk[i] / 32768;
        const hp = alphaHp * (prevHp + x - prevIn);
        prevIn = x;
        prevHp = hp;
        const lp = prevLp + alphaLp * (hp - prevLp);
        prevLp = lp;

        sumSq += lp * lp;
        sampleInBin++;
        if (sampleInBin === samplesPerBin) {
          rmsBins[binIdx++] = Math.sqrt(sumSq / samplesPerBin);
          sampleInBin = 0;
          sumSq = 0;
        }
      }
    }

    return rmsToVadEnvelope(rmsBins);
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

  async function captureTabAudio({ streamId, durationMs = 12000, frameMs = 100, recordAudio = true }) {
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
    let scriptNode = null;
    let silentGain = null;
    const chunks = [];
    const rmsSamples = [];
    const pcm16kChunks = [];
    let totalPcm16kSamples = 0;
    let peakAbs = 0;
    let captureActive = false;
    let startedAt = Date.now();
    let firstSampleAt = 0;
    let lastSampleAt = 0;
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

      // Direct 16kHz mono PCM capture (zero MediaRecorder preroll, exact sample-locked timing!)
      const srcRate = audioCtx.sampleRate || 48000;
      const ratio = srcRate / TARGET_SAMPLE_RATE;
      let dsAcc = 0;
      let dsCount = 0;
      let dsPhase = 0;

      if (typeof audioCtx.createScriptProcessor === 'function') {
        scriptNode = audioCtx.createScriptProcessor(4096, 1, 1);
        silentGain = audioCtx.createGain();
        silentGain.gain.value = 0;
        scriptNode.onaudioprocess = (ev) => {
          if (!captureActive) return;
          const input = ev.inputBuffer.getChannelData(0);
          if (!input || !input.length) return;
          const now = Date.now();
          if (!firstSampleAt) {
            firstSampleAt = Math.round(now - (input.length / srcRate) * 1000);
          }
          lastSampleAt = now;

          const outEst = Math.ceil((input.length + dsPhase) / ratio) + 2;
          const outChunk = new Int16Array(outEst);
          let outIdx = 0;
          for (let i = 0; i < input.length; i++) {
            const s = input[i];
            const abs = s < 0 ? -s : s;
            if (abs > peakAbs) peakAbs = abs;
            dsAcc += s;
            dsCount++;
            dsPhase += 1;
            if (dsPhase >= ratio) {
              const avg = dsCount > 0 ? dsAcc / dsCount : s;
              const clamped = avg < -1 ? -1 : avg > 1 ? 1 : avg;
              outChunk[outIdx++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
              dsAcc = 0;
              dsCount = 0;
              dsPhase -= ratio;
            }
          }
          if (outIdx > 0) {
            pcm16kChunks.push(outIdx === outChunk.length ? outChunk : outChunk.subarray(0, outIdx));
            totalPcm16kSamples += outIdx;
          }
        };
        source.connect(scriptNode);
        scriptNode.connect(silentGain);
        silentGain.connect(audioCtx.destination);
      }

      const timeBuf = new Float32Array(analyser.fftSize);
      const freqBuf = new Uint8Array(fullAnalyser.frequencyBinCount);
      const binHz = srcRate / fullAnalyser.fftSize;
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

      // Only start MediaRecorder as backup if ScriptProcessor is unavailable
      const mimeType = recordAudio && !scriptNode ? pickRecorderMimeType() : '';
      let recorderDone = Promise.resolve(null);
      if (recordAudio && !scriptNode && typeof MediaRecorder !== 'undefined') {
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

      // Begin sample-locked PCM capture & VAD sampling simultaneously
      startedAt = Date.now();
      captureActive = true;
      if (recorder) {
        recorder.start(500);
      }
      sampleTimer = setInterval(sampleRms, frameMs);
      sampleRms();

      await new Promise((resolve) => {
        const finish = () => {
          captureActive = false;
          clearTimeout(stopTimer);
          clearInterval(sampleTimer);
          activeCaptureStop = null;
          endedAt = Date.now();
          resolve();
        };
        activeCaptureStop = finish;
        stopTimer = setTimeout(finish, Math.max(3000, Math.min(20000, Number(durationMs) || 12000)));
      });

      if (scriptNode) {
        try {
          scriptNode.onaudioprocess = null;
          scriptNode.disconnect();
        } catch {
          // Ignore
        }
      }

      // Reject pure-silence captures early so Whisper never hallucinates "Thank you."
      if (totalPcm16kSamples >= 8000 && peakAbs < 0.0012) {
        return {
          ok: false,
          silentAudio: true,
          error: '未偵測到影片人聲或音訊輸出（可能正處於靜音段或瀏覽器未輸出聲音），請於角色說話時再試'
        };
      }

      let audioBase64 = '';
      let finalMime = 'audio/wav';
      let exactAudioDurationSec = 0;
      let fineVadEnvelope = [];

      if (totalPcm16kSamples >= 8000) {
        exactAudioDurationSec = totalPcm16kSamples / TARGET_SAMPLE_RATE;
        fineVadEnvelope = computeFineSpeechEnvelope(pcm16kChunks, totalPcm16kSamples, TARGET_SAMPLE_RATE, 20);
        if (recordAudio) {
          const wavBuf = encodeInt16ChunksToWav(pcm16kChunks, totalPcm16kSamples, TARGET_SAMPLE_RATE);
          if (wavBuf.byteLength <= 3_500_000) {
            audioBase64 = arrayBufferToBase64(wavBuf);
            finalMime = 'audio/wav';
          }
        }
      } else if (recorder && recorder.state !== 'inactive') {
        finalMime = mimeType || 'audio/webm';
        recorder.stop();
        const blob = await recorderDone;
        if (blob && blob.size > 0 && blob.size <= 3_500_000) {
          finalMime = blob.type || finalMime;
          const buf = await blob.arrayBuffer();
          audioBase64 = arrayBufferToBase64(buf);
        }
      }

      if (recordAudio && !audioBase64) {
        return {
          ok: false,
          error: '未擷取到有效的分頁音訊資料，請確認影片正常播放且有聲音輸出後重試'
        };
      }

      return {
        ok: true,
        vadEnvelope: rmsToVadEnvelope(rmsSamples),
        fineVadEnvelope,
        fineFrameMs: 20,
        frameMs,
        startedAt: firstSampleAt || startedAt,
        firstSampleAt: firstSampleAt || startedAt,
        lastSampleAt: lastSampleAt || endedAt,
        endedAt,
        exactAudioDurationSec,
        actualDurationMs: exactAudioDurationSec > 0
          ? Math.round(exactAudioDurationSec * 1000)
          : Math.max(1000, endedAt - startedAt),
        audioBase64,
        mimeType: finalMime,
        captureMode: totalPcm16kSamples >= 8000 ? 'pcm-wav' : 'media-recorder'
      };
    } finally {
      captureActive = false;
      clearTimeout(stopTimer);
      clearInterval(sampleTimer);
      activeCaptureStop = null;
      try {
        if (scriptNode) {
          scriptNode.onaudioprocess = null;
          scriptNode.disconnect();
        }
      } catch {
        // Ignore
      }
      try {
        if (silentGain) silentGain.disconnect();
      } catch {
        // Ignore
      }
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

  chrome.runtime.onMessage.addListener((message, sender, sendResponse) => {
    if (!sender || sender.id !== chrome.runtime.id || sender.tab) return;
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
