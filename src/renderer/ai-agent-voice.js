'use strict';

// Panvo Built-in AI Assistant — System Voice Input/Output & Continuous Voice Call Engine
// - System STT via native bridge (macOS SFSpeechRecognizer / Windows System.Speech)
// - Keep-alive warm AVAudioEngine across call turns for instant barge-in & resume
// - Streaming sentence-level System/Local/Cloud TTS with live output level metering
// - Auto-endpointing (VAD silence detection) & AEC-assisted Barge-in

(function initPanvoAgentVoice(globalScope) {
  const TERMINAL_PUNCT_RE = /[\u3002\uff01\uff1f.!?]\s*$/;
  const SENTENCE_SPLIT_RE = /[\u3002\uff01\uff1f\uff1b\n]|[.!?](?=\s|$)/g;

  function stripMarkdownForSpeech(raw) {
    let s = String(raw || '');
    s = s.replace(/<(think|thinking|thought|reasoning)>[\s\S]*?<\/\1>/gi, ' ');
    const openThink = s.search(/<(think|thinking|thought|reasoning)\b/i);
    if (openThink !== -1) s = s.slice(0, openThink);
    s = s.replace(/```[\s\S]*?```/g, ' ');
    const openFence = s.indexOf('```');
    if (openFence !== -1) s = s.slice(0, openFence);
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    s = s.replace(/https?:\/\/[^\s)]+/gi, ' ');
    s = s.replace(/`([^`]+)`/g, '$1');
    s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
    s = s.replace(/^\s{0,3}>\s?/gm, '');
    s = s.replace(/^\s*[-*+]\s+/gm, '');
    s = s.replace(/^\s*\d+\.\s+/gm, '');
    s = s.replace(/[*_~|]/g, '');
    s = s.replace(/[ \t\r]+/g, ' ').replace(/\n{2,}/g, '\n').trim();
    return s;
  }

  function extractSpeakableSentences(rawMarkdown, cursor = 0, flushAll = false) {
    const clean = stripMarkdownForSpeech(rawMarkdown);
    const start = Math.max(0, Math.min(cursor, clean.length));
    const tail = clean.slice(start);
    if (!tail) return { sentences: [], nextCursor: start, cleanLength: clean.length };

    const sentences = [];
    let localPos = 0;
    SENTENCE_SPLIT_RE.lastIndex = 0;
    let m;
    while ((m = SENTENCE_SPLIT_RE.exec(tail)) !== null) {
      const end = m.index + m[0].length;
      const chunk = tail.slice(localPos, end).trim();
      if (chunk.length >= 6 || /[\u3002\uff01\uff1f\n]$/.test(chunk)) {
        if (chunk.length >= 2) sentences.push(chunk);
        localPos = end;
      }
    }

    if (flushAll) {
      const rest = tail.slice(localPos).trim();
      if (rest.length >= 1) sentences.push(rest);
      localPos = tail.length;
    }

    return {
      sentences,
      nextCursor: start + localPos,
      cleanLength: clean.length,
    };
  }

  function normalizeTtsLang(locale) {
    const s = String(locale || '').trim();
    if (/^zh[-_]?(tw|hk|mo|hant)/i.test(s)) return 'zh-TW';
    if (/^zh/i.test(s)) return 'zh-CN';
    if (/^en/i.test(s)) return 'en-US';
    return 'zh-CN';
  }

  const NOVELTY_VOICE_RE = /^(albert|bad news|bahh|bells|boing|bubbles|cellos|wobble|fred|good news|jester|junior|kathy|organ|superstar|ralph|trinoids|whisper|zarvox|eddy|flo|grandma|grandpa|reed|rocko|sandy|shelley)\b/i;
  const QUALITY_VOICE_RE = /(siri|premium|enhanced|natural|neural|tingting|meijia|sinji|samantha|daniel|karen|moira|tessa|xiaoxiao|yunxi|yunjian|xiaoyi|huihui|yaoyao|kangkang|yating|hanhan|zira|aria|jenny|guy)/i;

  function getCuratedSystemVoices(synth, locale = 'zh-CN', maxCount = 8) {
    if (!synth || typeof synth.getVoices !== 'function') return [];
    const raw = (synth.getVoices() || []).filter((v) => v && v.name && !NOVELTY_VOICE_RE.test(String(v.name).trim()));
    if (!raw.length) return [];
    const target = normalizeTtsLang(locale).toLowerCase();
    const targetPrefix = target.split('-')[0];
    const allowedFamily = (v) => {
      const l = String(v.lang || '').toLowerCase().replace('_', '-');
      return l.startsWith('zh') || l.startsWith('en') || l.startsWith(targetPrefix);
    };
    const pool = raw.filter(allowedFamily);
    const candidates = pool.length ? pool : raw;
    const scoreVoice = (v) => {
      const name = String(v.name || '');
      const lang = String(v.lang || '').toLowerCase().replace('_', '-');
      let score = 0;
      if (lang === target) score += 50;
      else if (lang.startsWith(targetPrefix)) score += 35;
      else if (lang.startsWith('zh')) score += 28;
      else if (lang === 'en-us' || lang === 'en-gb') score += 20;
      if (/(premium|enhanced|siri|natural|neural)/i.test(name)) score += 30;
      if (QUALITY_VOICE_RE.test(name)) score += 20;
      if (v.localService) score += 8;
      return score;
    };
    const sorted = candidates.slice().sort((a, b) => {
      const diff = scoreVoice(b) - scoreVoice(a);
      if (diff !== 0) return diff;
      return String(a.name).localeCompare(String(b.name));
    });
    const seen = new Set();
    const curated = [];
    for (const v of sorted) {
      const key = `${String(v.name).toLowerCase()}|${String(v.lang || '').toLowerCase()}`;
      if (seen.has(key)) continue;
      seen.add(key);
      curated.push(v);
      if (curated.length >= maxCount) break;
    }
    return curated;
  }

  function pickSystemVoice(synth, lang, preferredName = '') {
    if (!synth || typeof synth.getVoices !== 'function') return null;
    const voices = synth.getVoices() || [];
    if (!voices.length) return null;
    const pref = String(preferredName || '').trim();
    if (pref) {
      const custom = voices.find((v) => v && (v.voiceURI === pref || v.name === pref));
      if (custom) return custom;
    }
    const curated = getCuratedSystemVoices(synth, lang, 12);
    if (curated.length) return curated[0];
    const target = normalizeTtsLang(lang).toLowerCase();
    const prefix = target.split('-')[0];
    const exact = voices.filter((v) => String(v.lang || '').toLowerCase().replace('_', '-') === target);
    const family = exact.length ? exact : voices.filter((v) => String(v.lang || '').toLowerCase().startsWith(prefix));
    if (!family.length) return null;
    const preferred = family.find((v) => QUALITY_VOICE_RE.test(String(v.name || '')));
    return preferred || family.find((v) => v.localService) || family[0];
  }

  function classifyBargeInFrame(timeDomain, freqDb = null, sampleRate = 48000, opts = {}) {
    const rmsThreshold = Number.isFinite(Number(opts.rmsThreshold)) ? Number(opts.rmsThreshold) : 0.085;
    const maxCrestFactor = Number.isFinite(Number(opts.maxCrestFactor)) ? Number(opts.maxCrestFactor) : 6.5;
    const minSpeechBandRatio = Number.isFinite(Number(opts.minSpeechBandRatio)) ? Number(opts.minSpeechBandRatio) : 0.42;
    const maxHighBandRatio = Number.isFinite(Number(opts.maxHighBandRatio)) ? Number(opts.maxHighBandRatio) : 0.52;
    if (!timeDomain || !timeDomain.length) {
      return { isSpeech: false, rms: 0, crestFactor: 0, speechBandRatio: 0, highBandRatio: 0 };
    }
    let sumSq = 0;
    let peak = 0;
    for (let i = 0; i < timeDomain.length; i++) {
      const v = Number(timeDomain[i]) || 0;
      sumSq += v * v;
      const av = Math.abs(v);
      if (av > peak) peak = av;
    }
    const rms = Math.min(1, Math.sqrt(sumSq / timeDomain.length));
    const crestFactor = rms > 1e-6 ? (peak / rms) : 0;
    if (rms < rmsThreshold) {
      return { isSpeech: false, rms, crestFactor, speechBandRatio: 0, highBandRatio: 0 };
    }
    if (crestFactor > maxCrestFactor) {
      return { isSpeech: false, rms, crestFactor, speechBandRatio: 0, highBandRatio: 0 };
    }
    let speechBandRatio = 1;
    let highBandRatio = 0;
    if (freqDb && freqDb.length > 0 && sampleRate > 0) {
      const nyquist = sampleRate / 2;
      const binHz = nyquist / freqDb.length;
      let totalPower = 0;
      let speechPower = 0;
      let highPower = 0;
      for (let i = 0; i < freqDb.length; i++) {
        const hz = i * binHz;
        if (hz < 80 || hz > 8000) continue;
        const db = Number(freqDb[i]);
        if (!Number.isFinite(db) || db <= -120) continue;
        const power = Math.pow(10, db / 10);
        totalPower += power;
        if (hz >= 300 && hz <= 3000) speechPower += power;
        if (hz >= 3500) highPower += power;
      }
      if (totalPower > 0) {
        speechBandRatio = speechPower / totalPower;
        highBandRatio = highPower / totalPower;
      } else {
        speechBandRatio = 0;
        highBandRatio = 0;
      }
      if (speechBandRatio < minSpeechBandRatio || highBandRatio > maxHighBandRatio) {
        return { isSpeech: false, rms, crestFactor, speechBandRatio, highBandRatio };
      }
    }
    return { isSpeech: true, rms, crestFactor, speechBandRatio, highBandRatio };
  }

  function base64ToAudioBlobUrl(base64, mimeType = 'audio/mpeg') {
    if (!base64 || typeof globalScope.atob !== 'function' || typeof globalScope.Blob !== 'function' || typeof globalScope.URL?.createObjectURL !== 'function') {
      return '';
    }
    const bin = globalScope.atob(base64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const blob = new globalScope.Blob([bytes], { type: mimeType || 'audio/mpeg' });
    return globalScope.URL.createObjectURL(blob);
  }

  function createVoiceController(opts = {}) {
    const api = opts.api || globalScope.api || {};
    const getLocale = opts.getLocale || (() => 'zh-CN');
    const getConfig = opts.getConfig || (() => ({}));
    const onPartialText = opts.onPartialText || (() => {});
    const onSubmitText = opts.onSubmitText || (() => {});
    const onBargeIn = opts.onBargeIn || (() => {});
    const onStateChange = opts.onStateChange || (() => {});
    const onError = opts.onError || (() => {});

    const state = {
      mode: 'idle', // 'idle' | 'dictating' | 'call'
      phase: 'idle', // 'idle' | 'starting' | 'listening' | 'thinking' | 'speaking'
      level: 0,
      muted: false,
      speakingMsgIdx: -1,
      partialText: '',
      sttSupported: true,
      ttsSupported: Boolean(globalScope.speechSynthesis),
    };

    // Streaming TTS queue state
    let ttsQueue = [];
    let ttsBusy = false;
    let ttsRunToken = 0;
    let streamCursor = 0;
    let streamActive = false;
    let streamDone = false;
    let activeAudioEl = null;
    let activeAudioUrl = '';

    // Live TTS output level meter (for orb waveform & call UI pulse during speaking)
    let ttsMeterTimer = null;
    let ttsMeterCtx = null;
    let ttsMeterTick = 0;

    // Auto-endpointing (VAD silence) state
    const SILENCE_ENDPOINT_MS = 1350;
    const SILENCE_PUNCT_MS = 950;
    const MIN_SPEECH_MS = 280;
    const SPEECH_RMS_THRESHOLD = 0.024;
    const STARTING_FALLBACK_MS = 2500;
    let endpointTimer = null;
    let startingFallbackTimer = null;
    let speechStartedAt = 0;
    let lastVoiceActivityAt = 0;
    let currentSttSessionId = 0;
    let listenStartSeq = 0;
    let sttStopPending = false;
    let committedInTurn = false;

    // Cloud STT recorder state (used on Windows when OpenAI/Fish key is configured)
    let sttHasNativeHelper = true;
    let cloudSttAvailable = false;
    let cloudRecStream = null;
    let cloudRecCtx = null;
    let cloudRecAnalyser = null;
    let cloudRecTimer = null;
    let cloudMediaRecorder = null;
    let cloudRecChunks = [];
    let cloudRecMimeType = 'audio/webm';
    let cloudRecActive = false;
    let cloudRecDetectedSpeech = false;

    // Barge-in AEC WebAudio monitor state (hardened against keyboard clicks & room noise)
    const BARGE_IN_RMS_THRESHOLD = 0.085;
    const BARGE_IN_MIN_FRAMES = 7; // ~385ms sustained human speech at 55ms poll interval
    const BARGE_IN_ARM_DELAY_MS = 400;
    let bargeStream = null;
    let bargeAudioCtx = null;
    let bargeAnalyser = null;
    let bargeTimer = null;
    let bargeSpeechFrames = 0;
    let bargeArmedAt = 0;
    let resumeListenTimer = null;

    function emitState() {
      try {
        onStateChange({ ...state });
      } catch {}
    }

    function clearEndpointTimer() {
      if (endpointTimer) {
        clearTimeout(endpointTimer);
        endpointTimer = null;
      }
    }

    function clearStartingFallbackTimer() {
      if (startingFallbackTimer) {
        clearTimeout(startingFallbackTimer);
        startingFallbackTimer = null;
      }
    }

    function markListeningReady() {
      clearStartingFallbackTimer();
      if (state.phase === 'starting') {
        state.phase = 'listening';
        lastVoiceActivityAt = Date.now();
        emitState();
      }
    }

    function clearResumeListenTimer() {
      if (resumeListenTimer) {
        clearTimeout(resumeListenTimer);
        resumeListenTimer = null;
      }
    }

    function stopTtsLevelMeter(resetLevel = true) {
      if (ttsMeterTimer) {
        clearInterval(ttsMeterTimer);
        ttsMeterTimer = null;
      }
      if (ttsMeterCtx) {
        try { ttsMeterCtx.close?.(); } catch {}
        ttsMeterCtx = null;
      }
      ttsMeterTick = 0;
      if (resetLevel && state.phase !== 'listening') {
        state.level = 0;
      }
    }

    function startProceduralTtsMeter() {
      stopTtsLevelMeter(false);
      ttsMeterTick = 0;
      ttsMeterTimer = setInterval(() => {
        if (state.phase !== 'speaking') {
          stopTtsLevelMeter(true);
          return;
        }
        ttsMeterTick += 1;
        const t = ttsMeterTick * 0.42;
        const env = 0.24 + 0.28 * Math.abs(Math.sin(t)) + 0.16 * Math.abs(Math.sin(t * 2.3 + 0.9));
        state.level = Math.max(0.08, Math.min(0.85, env));
        emitState();
      }, 65);
    }

    function startAudioElementTtsMeter(audioEl) {
      stopTtsLevelMeter(false);
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      if (!AudioCtx || !audioEl) {
        startProceduralTtsMeter();
        return;
      }
      try {
        ttsMeterCtx = new AudioCtx();
        const src = ttsMeterCtx.createMediaElementSource(audioEl);
        const analyser = ttsMeterCtx.createAnalyser();
        analyser.fftSize = 256;
        src.connect(analyser);
        analyser.connect(ttsMeterCtx.destination);
        const buf = new Float32Array(analyser.fftSize);
        ttsMeterTimer = setInterval(() => {
          if (state.phase !== 'speaking' || !activeAudioEl) {
            stopTtsLevelMeter(true);
            return;
          }
          analyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.min(1, Math.sqrt(sum / buf.length) * 2.2);
          state.level = rms;
          emitState();
        }, 60);
      } catch {
        startProceduralTtsMeter();
      }
    }

    function stopBargeInMonitor() {
      if (bargeTimer) {
        clearInterval(bargeTimer);
        bargeTimer = null;
      }
      bargeSpeechFrames = 0;
      if (bargeAudioCtx) {
        try { bargeAudioCtx.close?.(); } catch {}
        bargeAudioCtx = null;
      }
      bargeAnalyser = null;
      if (bargeStream) {
        try { bargeStream.getTracks().forEach((tr) => tr.stop()); } catch {}
        bargeStream = null;
      }
    }

    async function ensureBargeInMonitor() {
      if (state.mode !== 'call' || state.muted) return;
      if (bargeTimer && bargeAnalyser) return;
      if (!globalScope.navigator?.mediaDevices?.getUserMedia) return;
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      if (!AudioCtx) return;
      bargeArmedAt = Date.now() + BARGE_IN_ARM_DELAY_MS;
      try {
        bargeStream = await globalScope.navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: false,
          },
        });
        if (state.mode !== 'call' || state.muted) {
          stopBargeInMonitor();
          return;
        }
        bargeAudioCtx = new AudioCtx();
        const src = bargeAudioCtx.createMediaStreamSource(bargeStream);
        bargeAnalyser = bargeAudioCtx.createAnalyser();
        bargeAnalyser.fftSize = 1024;
        bargeAnalyser.smoothingTimeConstant = 0.25;
        src.connect(bargeAnalyser);
        const timeBuf = new Float32Array(bargeAnalyser.fftSize);
        const freqBuf = new Float32Array(bargeAnalyser.frequencyBinCount);
        bargeSpeechFrames = 0;
        bargeTimer = setInterval(() => {
          if (state.mode !== 'call' || state.muted || !bargeAnalyser) return;
          if (state.phase !== 'speaking' && state.phase !== 'thinking') {
            bargeSpeechFrames = 0;
            return;
          }
          if (Date.now() < bargeArmedAt) {
            bargeSpeechFrames = 0;
            return;
          }
          bargeAnalyser.getFloatTimeDomainData(timeBuf);
          if (typeof bargeAnalyser.getFloatFrequencyData === 'function') {
            bargeAnalyser.getFloatFrequencyData(freqBuf);
          }
          const frame = classifyBargeInFrame(timeBuf, freqBuf, bargeAudioCtx?.sampleRate || 48000, {
            rmsThreshold: BARGE_IN_RMS_THRESHOLD,
          });
          if (frame.isSpeech) {
            bargeSpeechFrames += 1;
            if (state.phase === 'thinking') {
              state.level = frame.rms;
              emitState();
            }
            if (bargeSpeechFrames >= BARGE_IN_MIN_FRAMES) {
              bargeSpeechFrames = 0;
              triggerBargeIn();
            }
          } else {
            bargeSpeechFrames = Math.max(0, bargeSpeechFrames - 2);
          }
        }, 55);
      } catch {
        // Barge-in mic monitor is best-effort; call mode still works via manual interrupt
      }
    }

    function triggerBargeIn() {
      if (state.mode !== 'call') return;
      clearResumeListenTimer();
      stopSpeaking(false);
      try { onBargeIn(); } catch {}
      if (state.muted) {
        state.phase = 'idle';
        state.level = 0;
        emitState();
        return;
      }
      startListeningTurn();
    }

    function stopActiveAudioEl() {
      stopTtsLevelMeter(false);
      if (activeAudioEl) {
        try {
          activeAudioEl.onended = null;
          activeAudioEl.onerror = null;
          activeAudioEl.pause?.();
          activeAudioEl.src = '';
        } catch {}
        activeAudioEl = null;
      }
      if (activeAudioUrl) {
        try { globalScope.URL?.revokeObjectURL?.(activeAudioUrl); } catch {}
        activeAudioUrl = '';
      }
    }

    function stopSpeaking(updatePhase = true) {
      ttsRunToken += 1;
      ttsQueue = [];
      ttsBusy = false;
      streamActive = false;
      streamDone = false;
      streamCursor = 0;
      state.speakingMsgIdx = -1;
      stopActiveAudioEl();
      stopTtsLevelMeter(true);
      try { globalScope.speechSynthesis?.cancel?.(); } catch {}
      if (updatePhase && state.phase === 'speaking') {
        state.phase = 'idle';
      }
      emitState();
    }

    function speakViaSystemFallback(next, cfg, token, finishChunk) {
      const synth = globalScope.speechSynthesis;
      if (!synth || typeof globalScope.SpeechSynthesisUtterance !== 'function') {
        finishChunk();
        return;
      }
      const utt = new globalScope.SpeechSynthesisUtterance(next.text);
      const lang = normalizeTtsLang(next.locale || getLocale());
      utt.lang = lang;
      const rate = Number(next.rate ?? cfg.voiceRate ?? 1.05);
      utt.rate = Number.isFinite(rate) ? Math.max(0.7, Math.min(1.6, rate)) : 1.05;
      const v = pickSystemVoice(synth, lang, next.voiceName ?? cfg.voiceName ?? '');
      if (v) utt.voice = v;
      const done = () => {
        stopTtsLevelMeter(true);
        finishChunk();
      };
      utt.onend = done;
      utt.onerror = done;
      try {
        if (state.mode === 'call') startProceduralTtsMeter();
        synth.speak(utt);
      } catch {
        done();
      }
    }

    function prefetchNextAudioChunk(cfg) {
      const mode = cfg?.voiceMode || 'system';
      if ((mode !== 'local' && mode !== 'cloud') || typeof api.agentVoiceSynthesize !== 'function') return;
      const upcoming = ttsQueue[0];
      if (!upcoming || upcoming._audioPromise) return;
      const rate = Number(upcoming.rate ?? cfg.voiceRate ?? 1.05);
      upcoming._audioPromise = api.agentVoiceSynthesize({
        text: upcoming.text,
        mode,
        rate: Number.isFinite(rate) ? Math.max(0.7, Math.min(1.6, rate)) : 1.05,
      }).catch(() => null);
    }

    function pumpTtsQueue(token) {
      if (token !== ttsRunToken) return;
      if (ttsBusy) return;
      const next = ttsQueue.shift();
      if (!next) {
        onTtsQueueDrained(token);
        return;
      }
      const cfg = getConfig() || {};
      const mode = cfg.voiceMode || 'system';
      const canUseExternalTts = (mode === 'local' || mode === 'cloud')
        && typeof api.agentVoiceSynthesize === 'function'
        && typeof globalScope.Audio === 'function';

      if (!canUseExternalTts) {
        const synth = globalScope.speechSynthesis;
        if (!synth || typeof globalScope.SpeechSynthesisUtterance !== 'function') {
          ttsQueue = [];
          ttsBusy = false;
          onTtsQueueDrained(token);
          return;
        }
      }

      ttsBusy = true;
      if (state.mode === 'call') {
        state.phase = 'speaking';
        ensureBargeInMonitor();
      }
      emitState();

      const finishChunk = () => {
        if (token !== ttsRunToken) return;
        stopActiveAudioEl();
        ttsBusy = false;
        pumpTtsQueue(token);
      };

      if (!canUseExternalTts) {
        speakViaSystemFallback(next, cfg, token, finishChunk);
        return;
      }

      const rate = Number(next.rate ?? cfg.voiceRate ?? 1.05);
      const synthPromise = next._audioPromise || api.agentVoiceSynthesize({
        text: next.text,
        mode,
        rate: Number.isFinite(rate) ? Math.max(0.7, Math.min(1.6, rate)) : 1.05,
      }).catch(() => null);

      prefetchNextAudioChunk(cfg);

      Promise.resolve(synthPromise).then((res) => {
        if (token !== ttsRunToken) return;
        if (!res?.ok || !res.audioBase64) {
          speakViaSystemFallback(next, cfg, token, finishChunk);
          return;
        }
        const blobUrl = base64ToAudioBlobUrl(res.audioBase64, res.mimeType || 'audio/mpeg');
        if (!blobUrl) {
          speakViaSystemFallback(next, cfg, token, finishChunk);
          return;
        }
        stopActiveAudioEl();
        activeAudioUrl = blobUrl;
        const audio = new globalScope.Audio(blobUrl);
        if (Number.isFinite(Number(res.playbackRate)) && Number(res.playbackRate) > 0) {
          audio.playbackRate = Math.max(0.5, Math.min(2.0, Number(res.playbackRate)));
        }
        activeAudioEl = audio;
        if (state.mode === 'call') startAudioElementTtsMeter(audio);
        audio.onended = finishChunk;
        audio.onerror = () => {
          stopActiveAudioEl();
          speakViaSystemFallback(next, cfg, token, finishChunk);
        };
        const playRes = audio.play?.();
        if (playRes && typeof playRes.catch === 'function') {
          playRes.catch(() => {
            if (token !== ttsRunToken) return;
            stopActiveAudioEl();
            speakViaSystemFallback(next, cfg, token, finishChunk);
          });
        }
      });
    }

    function onTtsQueueDrained(token) {
      if (token !== ttsRunToken) return;
      if (streamActive && !streamDone) return;
      state.speakingMsgIdx = -1;
      streamActive = false;
      streamDone = false;
      streamCursor = 0;
      stopTtsLevelMeter(true);
      if (state.mode === 'call' && state.phase === 'speaking') {
        state.phase = 'idle';
        state.level = 0;
        emitState();
        if (state.muted) return;
        // Brief echo-tail cooldown before warm-resuming STT
        clearResumeListenTimer();
        resumeListenTimer = setTimeout(() => {
          resumeListenTimer = null;
          if (state.mode === 'call' && !state.muted && state.phase === 'idle') {
            startListeningTurn();
          }
        }, 180);
        return;
      }
      emitState();
    }

    function speakMessage(rawMarkdown, msgIdx = -1) {
      if (state.speakingMsgIdx === msgIdx && msgIdx >= 0) {
        stopSpeaking(true);
        return false;
      }
      stopSpeaking(false);
      const locale = getLocale();
      const { sentences } = extractSpeakableSentences(rawMarkdown, 0, true);
      if (!sentences.length) return false;
      const token = ttsRunToken;
      state.speakingMsgIdx = msgIdx;
      streamActive = false;
      streamDone = true;
      for (const text of sentences) {
        ttsQueue.push({ text, locale });
      }
      pumpTtsQueue(token);
      return true;
    }

    function beginStreamingSpeech() {
      const cfg = getConfig() || {};
      const shouldSpeak = state.mode === 'call' || Boolean(cfg.voiceAutoSpeak);
      if (!shouldSpeak) return;
      stopSpeaking(false);
      streamActive = true;
      streamDone = false;
      streamCursor = 0;
      if (state.mode === 'call') {
        state.phase = 'thinking';
        ensureBargeInMonitor();
        emitState();
      }
    }

    function feedStreamingSpeech(fullRawMarkdown) {
      if (!streamActive) return;
      const locale = getLocale();
      const res = extractSpeakableSentences(fullRawMarkdown, streamCursor, false);
      streamCursor = res.nextCursor;
      if (res.sentences.length) {
        const token = ttsRunToken;
        for (const text of res.sentences) {
          ttsQueue.push({ text, locale });
        }
        pumpTtsQueue(token);
      }
    }

    function syncStreamingSpeechCursor(rawMarkdown = '') {
      if (!streamActive) return;
      const clean = stripMarkdownForSpeech(rawMarkdown);
      streamCursor = Math.min(streamCursor, clean.length);
      if (clean.length === 0) streamCursor = 0;
    }

    function discardQueuedStreamingSpeech() {
      if (!streamActive) return;
      ttsQueue = [];
    }

    function finishStreamingSpeech(fullRawMarkdown) {
      if (!streamActive) {
        if (state.mode === 'call' && state.phase === 'thinking') {
          state.phase = 'idle';
          state.level = 0;
          emitState();
          if (state.muted) return;
          clearResumeListenTimer();
          resumeListenTimer = setTimeout(() => {
            resumeListenTimer = null;
            if (state.mode === 'call' && !state.muted && state.phase === 'idle') startListeningTurn();
          }, 180);
        }
        return;
      }
      streamDone = true;
      const locale = getLocale();
      const res = extractSpeakableSentences(fullRawMarkdown, streamCursor, true);
      streamCursor = res.nextCursor;
      const token = ttsRunToken;
      if (res.sentences.length) {
        for (const text of res.sentences) {
          ttsQueue.push({ text, locale });
        }
        pumpTtsQueue(token);
      } else if (!ttsBusy && !ttsQueue.length) {
        onTtsQueueDrained(token);
      }
    }

    function scheduleEndpointCheck() {
      clearEndpointTimer();
      if (state.phase !== 'listening') return;
      const cfg = getConfig() || {};
      const autoEndpoint = state.mode === 'call' || cfg.voiceAutoSend !== false;
      if (!autoEndpoint) return;
      const txt = String(state.partialText || '').trim();
      if (!txt) return;
      const waitMs = TERMINAL_PUNCT_RE.test(txt) ? SILENCE_PUNCT_MS : SILENCE_ENDPOINT_MS;
      endpointTimer = setTimeout(() => {
        endpointTimer = null;
        if (state.phase !== 'listening') return;
        const curTxt = String(state.partialText || '').trim();
        if (!curTxt) return;
        const speechDur = Date.now() - speechStartedAt;
        const silentFor = Date.now() - lastVoiceActivityAt;
        if (speechDur < MIN_SPEECH_MS) {
          scheduleEndpointCheck();
          return;
        }
        const needSilence = TERMINAL_PUNCT_RE.test(curTxt) ? SILENCE_PUNCT_MS : SILENCE_ENDPOINT_MS;
        if (silentFor + 40 < needSilence) {
          scheduleEndpointCheck();
          return;
        }
        commitUtteranceAndSubmit(curTxt);
      }, waitMs);
    }

    async function pauseOrStopSttForTurn() {
      sttStopPending = true;
      try {
        if (state.mode === 'call' && typeof api.agentVoicePause === 'function') {
          await api.agentVoicePause();
        } else {
          await api.agentVoiceStop?.();
        }
      } catch {}
      sttStopPending = false;
    }

    async function commitUtteranceAndSubmit(text) {
      if (committedInTurn) return;
      committedInTurn = true;
      clearEndpointTimer();
      clearStartingFallbackTimer();
      const finalText = String(text || state.partialText || '').trim();
      await pauseOrStopSttForTurn();
      state.level = 0;
      state.partialText = '';
      if (!finalText) {
        if (state.mode === 'call' && !state.muted) {
          startListeningTurn();
        } else if (state.mode === 'call') {
          state.phase = 'idle';
          emitState();
        } else {
          state.mode = 'idle';
          state.phase = 'idle';
          emitState();
        }
        return;
      }
      if (state.mode === 'call') {
        state.phase = 'thinking';
        ensureBargeInMonitor();
      } else {
        state.mode = 'idle';
        state.phase = 'idle';
      }
      emitState();
      try { onSubmitText(finalText, { fromCall: state.mode === 'call' }); } catch {}
    }

    function stopCloudRecorderResources() {
      if (cloudRecTimer) {
        clearInterval(cloudRecTimer);
        cloudRecTimer = null;
      }
      if (cloudRecCtx) {
        try { cloudRecCtx.close?.(); } catch {}
        cloudRecCtx = null;
      }
      cloudRecAnalyser = null;
      if (cloudRecStream) {
        try { cloudRecStream.getTracks().forEach((tr) => tr.stop()); } catch {}
        cloudRecStream = null;
      }
      cloudRecActive = false;
    }

    function blobToBase64(blob) {
      return new Promise((resolve) => {
        if (!blob || typeof globalScope.FileReader !== 'function') { resolve(''); return; }
        const reader = new globalScope.FileReader();
        reader.onloadend = () => {
          const dataUrl = String(reader.result || '');
          const idx = dataUrl.indexOf(',');
          resolve(idx >= 0 ? dataUrl.slice(idx + 1) : '');
        };
        reader.onerror = () => resolve('');
        reader.readAsDataURL(blob);
      });
    }

    function finishCloudSttAndSubmit(shouldSubmit = true) {
      const rec = cloudMediaRecorder;
      cloudMediaRecorder = null;
      stopCloudRecorderResources();
      if (!rec) return;
      const mimeType = cloudRecMimeType || rec.mimeType || 'audio/webm';
      const finalize = async () => {
        const chunks = cloudRecChunks;
        cloudRecChunks = [];
        const hadSpeech = cloudRecDetectedSpeech;
        cloudRecDetectedSpeech = false;
        if (!shouldSubmit || !hadSpeech || !chunks.length || typeof globalScope.Blob !== 'function') {
          if (shouldSubmit && state.mode === 'call' && !state.muted) startListeningTurn();
          return;
        }
        const blob = new globalScope.Blob(chunks, { type: mimeType });
        const audioBase64 = await blobToBase64(blob);
        if (!audioBase64 || committedInTurn) return;
        if (state.mode === 'call') {
          state.phase = 'thinking';
          ensureBargeInMonitor();
        }
        state.level = 0;
        emitState();
        const res = await api.agentVoiceTranscribe?.({
          audioBase64,
          mimeType,
          locale: getLocale(),
        }).catch((err) => ({ ok: false, errorCode: 'IPC_ERROR', error: err?.message || String(err) }));
        if (!res?.ok) {
          if (state.mode === 'call' && !state.muted) {
            onError(res?.errorCode || 'STT_ERROR', res?.error || '');
            startListeningTurn();
          } else {
            state.mode = 'idle';
            state.phase = 'idle';
            emitState();
            onError(res?.errorCode || 'STT_ERROR', res?.error || '');
          }
          return;
        }
        const txt = String(res.text || '').trim();
        if (!txt) {
          if (state.mode === 'call' && !state.muted) startListeningTurn();
          else { state.mode = 'idle'; state.phase = 'idle'; emitState(); }
          return;
        }
        committedInTurn = true;
        onPartialText(txt, true);
        const cfg = getConfig() || {};
        if (state.mode === 'call' || cfg.voiceAutoSend !== false) {
          state.phase = state.mode === 'call' ? 'thinking' : 'idle';
          if (state.mode !== 'call') state.mode = 'idle';
          emitState();
          try { onSubmitText(txt, { fromCall: state.mode === 'call' }); } catch {}
        } else {
          state.mode = 'idle';
          state.phase = 'idle';
          emitState();
        }
      };
      if (rec.state !== 'inactive') {
        rec.onstop = finalize;
        try { rec.stop(); } catch { finalize(); }
      } else {
        finalize();
      }
    }

    async function startCloudSttTurn(mySeq) {
      if (!globalScope.navigator?.mediaDevices?.getUserMedia || typeof globalScope.MediaRecorder !== 'function') {
        return false;
      }
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      try {
        cloudRecStream = await globalScope.navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: true, autoGainControl: false },
        });
        if (mySeq !== listenStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
          stopCloudRecorderResources();
          return true;
        }
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
        const chosenMime = candidates.find((m) => globalScope.MediaRecorder.isTypeSupported?.(m)) || '';
        cloudRecMimeType = chosenMime || 'audio/webm';
        cloudRecChunks = [];
        cloudRecDetectedSpeech = false;
        const rec = chosenMime ? new globalScope.MediaRecorder(cloudRecStream, { mimeType: chosenMime }) : new globalScope.MediaRecorder(cloudRecStream);
        cloudMediaRecorder = rec;
        rec.ondataavailable = (ev) => {
          if (ev?.data && ev.data.size > 0) cloudRecChunks.push(ev.data);
        };
        rec.start(250);
        cloudRecActive = true;
        markListeningReady();

        if (AudioCtx) {
          cloudRecCtx = new AudioCtx();
          const src = cloudRecCtx.createMediaStreamSource(cloudRecStream);
          cloudRecAnalyser = cloudRecCtx.createAnalyser();
          cloudRecAnalyser.fftSize = 1024;
          src.connect(cloudRecAnalyser);
          const timeBuf = new Float32Array(cloudRecAnalyser.fftSize);
          cloudRecTimer = setInterval(() => {
            if (!cloudRecActive || state.phase !== 'listening' || !cloudRecAnalyser) return;
            cloudRecAnalyser.getFloatTimeDomainData(timeBuf);
            let sum = 0;
            for (let i = 0; i < timeBuf.length; i++) sum += timeBuf[i] * timeBuf[i];
            const rms = Math.min(1, Math.sqrt(sum / timeBuf.length));
            state.level = rms;
            const now = Date.now();
            if (rms >= SPEECH_RMS_THRESHOLD) {
              cloudRecDetectedSpeech = true;
              lastVoiceActivityAt = now;
              if (!speechStartedAt) speechStartedAt = now;
            } else if (cloudRecDetectedSpeech && speechStartedAt && (now - speechStartedAt) >= MIN_SPEECH_MS && (now - lastVoiceActivityAt) >= SILENCE_ENDPOINT_MS) {
              finishCloudSttAndSubmit(true);
              return;
            }
            emitState();
          }, 60);
        }
        return true;
      } catch {
        stopCloudRecorderResources();
        return false;
      }
    }

    async function startListeningTurn() {
      if (state.mode === 'call' && state.muted) {
        state.phase = 'idle';
        state.level = 0;
        emitState();
        return false;
      }
      const mySeq = ++listenStartSeq;
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      // Release WebAudio AEC mic stream before starting/resuming native STT
      stopBargeInMonitor();
      if (cloudMediaRecorder) finishCloudSttAndSubmit(false);
      committedInTurn = false;
      speechStartedAt = 0;
      lastVoiceActivityAt = Date.now();
      currentSttSessionId = 0;
      state.partialText = '';
      state.level = 0;
      state.phase = 'starting';
      emitState();

      if (!sttHasNativeHelper && cloudSttAvailable && typeof api.agentVoiceTranscribe === 'function') {
        const startedCloud = await startCloudSttTurn(mySeq);
        if (startedCloud) return true;
      }

      const res = await api.agentVoiceStart?.({
        locale: getLocale(),
        keepAlive: state.mode === 'call',
      }).catch((err) => ({
        ok: false,
        errorCode: 'IPC_ERROR',
        error: err?.message || String(err),
      }));
      if (mySeq !== listenStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) return false;
      if (!res?.ok) {
        clearStartingFallbackTimer();
        state.mode = 'idle';
        state.phase = 'idle';
        state.muted = false;
        stopBargeInMonitor();
        emitState();
        onError(res?.errorCode || 'UNAVAILABLE', res?.error || '');
        return false;
      }
      currentSttSessionId = Number(res.sessionId || 0);
      if (res.warm) {
        markListeningReady();
      } else if (state.phase === 'starting') {
        startingFallbackTimer = setTimeout(() => {
          startingFallbackTimer = null;
          markListeningReady();
        }, STARTING_FALLBACK_MS);
      }
      return true;
    }

    async function toggleDictation() {
      if (state.mode === 'call') {
        await stopAll();
        return;
      }
      if (state.mode === 'dictating') {
        clearEndpointTimer();
        clearStartingFallbackTimer();
        if (cloudMediaRecorder) {
          finishCloudSttAndSubmit(true);
          return;
        }
        const text = String(state.partialText || '').trim();
        sttStopPending = true;
        try { await api.agentVoiceStop?.(); } catch {}
        sttStopPending = false;
        state.mode = 'idle';
        state.phase = 'idle';
        state.level = 0;
        emitState();
        if (text) onPartialText(text, true);
        return;
      }
      stopSpeaking(false);
      state.mode = 'dictating';
      state.muted = false;
      await startListeningTurn();
    }

    async function toggleCall() {
      if (state.mode === 'call') {
        await stopAll();
        return;
      }
      stopSpeaking(false);
      state.mode = 'call';
      state.muted = false;
      await startListeningTurn();
    }

    async function toggleMute() {
      if (state.mode !== 'call') return false;
      const nextMuted = !state.muted;
      state.muted = nextMuted;
      if (nextMuted) {
        clearEndpointTimer();
        clearStartingFallbackTimer();
        clearResumeListenTimer();
        stopBargeInMonitor();
        if (state.phase === 'listening' || state.phase === 'starting') {
          await pauseOrStopSttForTurn();
          state.phase = 'idle';
          state.level = 0;
          state.partialText = '';
        }
        emitState();
      } else {
        emitState();
        if (state.phase === 'idle') {
          await startListeningTurn();
        } else if (state.phase === 'thinking' || state.phase === 'speaking') {
          ensureBargeInMonitor();
        }
      }
      return state.muted;
    }

    function interruptNow() {
      if (state.mode !== 'call') return false;
      if (state.phase !== 'thinking' && state.phase !== 'speaking') return false;
      if (state.muted) state.muted = false;
      triggerBargeIn();
      return true;
    }

    async function stopAll() {
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      stopBargeInMonitor();
      if (cloudMediaRecorder) finishCloudSttAndSubmit(false);
      stopCloudRecorderResources();
      stopSpeaking(false);
      sttStopPending = true;
      try { await api.agentVoiceStop?.(); } catch {}
      sttStopPending = false;
      state.mode = 'idle';
      state.phase = 'idle';
      state.muted = false;
      state.level = 0;
      state.partialText = '';
      emitState();
    }

    function handleVoiceEvent(ev) {
      if (!ev || !ev.type) return;
      if (currentSttSessionId && ev.sessionId && ev.sessionId !== currentSttSessionId) return;
      if (ev.type === 'ready') {
        markListeningReady();
        return;
      }
      if (ev.type === 'level') {
        if (state.muted) return;
        if (state.phase === 'starting') markListeningReady();
        const rms = Math.max(0, Math.min(1, Number(ev.rms) || 0));
        state.level = rms;
        if (state.phase === 'listening' && rms >= SPEECH_RMS_THRESHOLD) {
          lastVoiceActivityAt = Date.now();
          if (!speechStartedAt) speechStartedAt = lastVoiceActivityAt;
          if (state.partialText) scheduleEndpointCheck();
        }
        emitState();
        return;
      }
      if (ev.type === 'partial') {
        if (state.muted) return;
        if ((state.phase !== 'listening' && state.phase !== 'starting') || committedInTurn) return;
        if (state.phase === 'starting') markListeningReady();
        const txt = String(ev.text || '').trim();
        state.partialText = txt;
        lastVoiceActivityAt = Date.now();
        if (txt && !speechStartedAt) speechStartedAt = lastVoiceActivityAt;
        onPartialText(txt, false);
        scheduleEndpointCheck();
        emitState();
        return;
      }
      if (ev.type === 'final') {
        if (state.muted) return;
        if ((state.phase !== 'listening' && state.phase !== 'starting') || committedInTurn) return;
        if (state.phase === 'starting') markListeningReady();
        const txt = String(ev.text || '').trim();
        if (txt) {
          state.partialText = txt;
          onPartialText(txt, true);
          const cfg = getConfig() || {};
          if (state.mode === 'call' || cfg.voiceAutoSend !== false) {
            commitUtteranceAndSubmit(txt);
          }
        }
        return;
      }
      if (ev.type === 'paused') {
        if (sttStopPending || committedInTurn || state.muted) return;
        const reason = String(ev.reason || '');
        if (
          state.mode === 'call'
          && (state.phase === 'listening' || state.phase === 'starting')
          && (reason === 'silence' || reason === 'retry' || reason === 'final')
        ) {
          clearEndpointTimer();
          clearStartingFallbackTimer();
          const txt = String(state.partialText || ev.text || '').trim();
          if (txt) {
            commitUtteranceAndSubmit(txt);
          } else {
            clearResumeListenTimer();
            resumeListenTimer = setTimeout(() => {
              resumeListenTimer = null;
              if (state.mode === 'call' && !state.muted && (state.phase === 'listening' || state.phase === 'starting')) {
                startListeningTurn();
              }
            }, 25);
          }
        }
        return;
      }
      if (ev.type === 'error') {
        if (sttStopPending) return;
        clearEndpointTimer();
        clearStartingFallbackTimer();
        stopBargeInMonitor();
        state.mode = 'idle';
        state.phase = 'idle';
        state.muted = false;
        state.level = 0;
        emitState();
        onError(ev.code || 'ERROR', ev.message || '');
        return;
      }
      if (ev.type === 'stopped') {
        if (sttStopPending || committedInTurn) return;
        clearEndpointTimer();
        clearStartingFallbackTimer();
        if (state.mode === 'call' && !state.muted && (state.phase === 'listening' || state.phase === 'starting')) {
          const txt = String(state.partialText || ev.text || '').trim();
          if (txt) {
            commitUtteranceAndSubmit(txt);
          } else {
            clearResumeListenTimer();
            resumeListenTimer = setTimeout(() => {
              resumeListenTimer = null;
              if (state.mode === 'call' && !state.muted && (state.phase === 'listening' || state.phase === 'starting')) {
                startListeningTurn();
              }
            }, 180);
          }
        } else if (state.mode === 'dictating') {
          state.mode = 'idle';
          state.phase = 'idle';
          state.level = 0;
          emitState();
        }
      }
    }

    const unsub = api.onAgentVoiceEvent?.(handleVoiceEvent);

    api.agentVoiceCapabilities?.().then((caps) => {
      if (caps?.ok) {
        state.sttSupported = Boolean(caps.sttSupported);
        sttHasNativeHelper = caps.hasNativeHelper !== false;
        cloudSttAvailable = Boolean(caps.cloudSttAvailable);
        emitState();
      }
    }).catch(() => {});

    return {
      getState: () => ({ ...state }),
      toggleDictation,
      toggleCall,
      toggleMute,
      interruptNow,
      stopAll,
      speakMessage,
      stopSpeaking: () => stopSpeaking(true),
      beginStreamingSpeech,
      feedStreamingSpeech,
      syncStreamingSpeechCursor,
      discardQueuedStreamingSpeech,
      finishStreamingSpeech,
      handleVoiceEvent,
      destroy: () => {
        try { unsub?.(); } catch {}
        stopAll();
      },
    };
  }

  const exported = {
    stripMarkdownForSpeech,
    extractSpeakableSentences,
    normalizeTtsLang,
    getCuratedSystemVoices,
    pickSystemVoice,
    classifyBargeInFrame,
    base64ToAudioBlobUrl,
    createVoiceController,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalScope.PanvoAgentVoice = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
