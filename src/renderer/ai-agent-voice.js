'use strict';

// Panvo Built-in AI Assistant — System Voice Input/Output & Continuous Voice Call Engine
// - System STT via native bridge (macOS SFSpeechRecognizer / Windows System.Speech)
// - Streaming sentence-level System TTS via window.speechSynthesis (inspired by lobe-tts)
// - Auto-endpointing (VAD silence detection) & AEC-assisted Barge-in (inspired by ricky0123/vad)

(function initPanvoAgentVoice(globalScope) {
  const TERMINAL_PUNCT_RE = /[\u3002\uff01\uff1f.!?]\s*$/;
  const SENTENCE_SPLIT_RE = /[\u3002\uff01\uff1f\uff1b\n]|[.!?](?=\s|$)/g;

  function stripMarkdownForSpeech(raw) {
    let s = String(raw || '');
    // Strip <think>...</think> reasoning blocks (complete or unclosed while streaming)
    s = s.replace(/<think>[\s\S]*?<\/think>/gi, ' ');
    const openThink = s.search(/<think>/i);
    if (openThink !== -1) s = s.slice(0, openThink);
    // Strip fenced code blocks
    s = s.replace(/```[\s\S]*?```/g, ' ');
    const openFence = s.indexOf('```');
    if (openFence !== -1) s = s.slice(0, openFence);
    // Replace markdown links & images with readable text
    s = s.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1');
    s = s.replace(/\[([^\]]+)\]\([^)]*\)/g, '$1');
    // Remove raw URLs
    s = s.replace(/https?:\/\/[^\s)]+/gi, ' ');
    // Strip inline code ticks, headings, quotes, list bullets, emphasis markers
    s = s.replace(/`([^`]+)`/g, '$1');
    s = s.replace(/^\s{0,3}#{1,6}\s+/gm, '');
    s = s.replace(/^\s{0,3}>\s?/gm, '');
    s = s.replace(/^\s*[-*+]\s+/gm, '');
    s = s.replace(/^\s*\d+\.\s+/gm, '');
    s = s.replace(/[*_~|]/g, '');
    // Normalize whitespace while preserving newlines for sentence boundaries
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
      // Avoid splitting on tiny fragments like "1." or single symbols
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

  function pickSystemVoice(synth, lang) {
    if (!synth || typeof synth.getVoices !== 'function') return null;
    const voices = synth.getVoices() || [];
    if (!voices.length) return null;
    const target = normalizeTtsLang(lang).toLowerCase();
    const prefix = target.split('-')[0];
    const exact = voices.filter((v) => String(v.lang || '').toLowerCase().replace('_', '-') === target);
    const family = exact.length ? exact : voices.filter((v) => String(v.lang || '').toLowerCase().startsWith(prefix));
    if (!family.length) return null;
    // Prefer natural macOS/system voices when present
    const preferred = family.find((v) => /tingting|meijia|sinji|samantha|enhanced|premium|siri|xiaoxiao|yunxi/i.test(String(v.name || '')));
    return preferred || family.find((v) => v.localService) || family[0];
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

    // Auto-endpointing (VAD silence) state
    const SILENCE_ENDPOINT_MS = 1350;
    const SILENCE_PUNCT_MS = 950;
    const MIN_SPEECH_MS = 280;
    const SPEECH_RMS_THRESHOLD = 0.028;
    const STARTING_FALLBACK_MS = 2500;
    let endpointTimer = null;
    let startingFallbackTimer = null;
    let speechStartedAt = 0;
    let lastVoiceActivityAt = 0;
    let currentSttSessionId = 0;
    let listenStartSeq = 0;
    let sttStopPending = false;
    let committedInTurn = false;

    // Barge-in AEC WebAudio monitor state (inspired by ricky0123/vad minSpeechFrames)
    const BARGE_IN_RMS_THRESHOLD = 0.055;
    const BARGE_IN_MIN_FRAMES = 4; // ~220ms at 55ms poll interval
    let bargeStream = null;
    let bargeAudioCtx = null;
    let bargeAnalyser = null;
    let bargeTimer = null;
    let bargeSpeechFrames = 0;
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
      if (state.mode !== 'call') return;
      if (bargeTimer && bargeAnalyser) return;
      if (!globalScope.navigator?.mediaDevices?.getUserMedia) return;
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      if (!AudioCtx) return;
      try {
        bargeStream = await globalScope.navigator.mediaDevices.getUserMedia({
          audio: {
            echoCancellation: true,
            noiseSuppression: true,
            autoGainControl: true,
          },
        });
        if (state.mode !== 'call') {
          stopBargeInMonitor();
          return;
        }
        bargeAudioCtx = new AudioCtx();
        const src = bargeAudioCtx.createMediaStreamSource(bargeStream);
        bargeAnalyser = bargeAudioCtx.createAnalyser();
        bargeAnalyser.fftSize = 512;
        src.connect(bargeAnalyser);
        const buf = new Float32Array(bargeAnalyser.fftSize);
        bargeSpeechFrames = 0;
        bargeTimer = setInterval(() => {
          if (state.mode !== 'call' || !bargeAnalyser) return;
          if (state.phase !== 'speaking' && state.phase !== 'thinking') {
            bargeSpeechFrames = 0;
            return;
          }
          bargeAnalyser.getFloatTimeDomainData(buf);
          let sum = 0;
          for (let i = 0; i < buf.length; i++) sum += buf[i] * buf[i];
          const rms = Math.min(1, Math.sqrt(sum / buf.length));
          if (rms >= BARGE_IN_RMS_THRESHOLD) {
            bargeSpeechFrames += 1;
            state.level = rms;
            if (bargeSpeechFrames >= BARGE_IN_MIN_FRAMES) {
              bargeSpeechFrames = 0;
              triggerBargeIn();
            }
          } else {
            bargeSpeechFrames = Math.max(0, bargeSpeechFrames - 1);
          }
        }, 55);
      } catch {
        // Barge-in mic monitor is best-effort; call mode still works via manual tap
      }
    }

    function triggerBargeIn() {
      if (state.mode !== 'call') return;
      clearResumeListenTimer();
      stopSpeaking(false);
      try { onBargeIn(); } catch {}
      startListeningTurn();
    }

    function stopSpeaking(updatePhase = true) {
      ttsRunToken += 1;
      ttsQueue = [];
      ttsBusy = false;
      streamActive = false;
      streamDone = false;
      streamCursor = 0;
      state.speakingMsgIdx = -1;
      try { globalScope.speechSynthesis?.cancel?.(); } catch {}
      if (updatePhase && state.phase === 'speaking') {
        state.phase = state.mode === 'call' ? 'idle' : 'idle';
      }
      emitState();
    }

    function pumpTtsQueue(token) {
      if (token !== ttsRunToken) return;
      const synth = globalScope.speechSynthesis;
      if (!synth || typeof globalScope.SpeechSynthesisUtterance !== 'function') {
        ttsQueue = [];
        ttsBusy = false;
        onTtsQueueDrained(token);
        return;
      }
      if (ttsBusy) return;
      const next = ttsQueue.shift();
      if (!next) {
        onTtsQueueDrained(token);
        return;
      }
      ttsBusy = true;
      if (state.mode === 'call') {
        state.phase = 'speaking';
        ensureBargeInMonitor();
      }
      emitState();

      const utt = new globalScope.SpeechSynthesisUtterance(next.text);
      const lang = normalizeTtsLang(next.locale || getLocale());
      utt.lang = lang;
      const cfg = getConfig() || {};
      const rate = Number(next.rate ?? cfg.voiceRate ?? 1.05);
      utt.rate = Number.isFinite(rate) ? Math.max(0.7, Math.min(1.6, rate)) : 1.05;
      const v = pickSystemVoice(synth, lang);
      if (v) utt.voice = v;

      const finishChunk = () => {
        if (token !== ttsRunToken) return;
        ttsBusy = false;
        pumpTtsQueue(token);
      };
      utt.onend = finishChunk;
      utt.onerror = finishChunk;
      try {
        synth.speak(utt);
      } catch {
        finishChunk();
      }
    }

    function onTtsQueueDrained(token) {
      if (token !== ttsRunToken) return;
      if (streamActive && !streamDone) return;
      state.speakingMsgIdx = -1;
      streamActive = false;
      streamDone = false;
      streamCursor = 0;
      if (state.mode === 'call' && state.phase === 'speaking') {
        state.phase = 'idle';
        emitState();
        // Echo-tail cooldown before reopening system STT
        clearResumeListenTimer();
        resumeListenTimer = setTimeout(() => {
          resumeListenTimer = null;
          if (state.mode === 'call' && state.phase === 'idle') {
            startListeningTurn();
          }
        }, 280);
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

    function finishStreamingSpeech(fullRawMarkdown) {
      if (!streamActive) {
        if (state.mode === 'call' && state.phase === 'thinking') {
          state.phase = 'idle';
          emitState();
          clearResumeListenTimer();
          resumeListenTimer = setTimeout(() => {
            resumeListenTimer = null;
            if (state.mode === 'call' && state.phase === 'idle') startListeningTurn();
          }, 260);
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

    async function commitUtteranceAndSubmit(text) {
      if (committedInTurn) return;
      committedInTurn = true;
      clearEndpointTimer();
      clearStartingFallbackTimer();
      const finalText = String(text || state.partialText || '').trim();
      sttStopPending = true;
      try { await api.agentVoiceStop?.(); } catch {}
      sttStopPending = false;
      state.level = 0;
      state.partialText = '';
      if (!finalText) {
        if (state.mode === 'call') {
          startListeningTurn();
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

    async function startListeningTurn() {
      const mySeq = ++listenStartSeq;
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      // Release WebAudio AEC mic stream before starting native STT to prevent macOS mic contention
      stopBargeInMonitor();
      committedInTurn = false;
      speechStartedAt = 0;
      lastVoiceActivityAt = Date.now();
      currentSttSessionId = 0;
      state.partialText = '';
      state.level = 0;
      state.phase = 'starting';
      emitState();

      const res = await api.agentVoiceStart?.({ locale: getLocale() }).catch((err) => ({
        ok: false,
        errorCode: 'IPC_ERROR',
        error: err?.message || String(err),
      }));
      if (mySeq !== listenStartSeq || state.mode === 'idle') return false;
      if (!res?.ok) {
        clearStartingFallbackTimer();
        state.mode = 'idle';
        state.phase = 'idle';
        stopBargeInMonitor();
        emitState();
        onError(res?.errorCode || 'UNAVAILABLE', res?.error || '');
        return false;
      }
      currentSttSessionId = Number(res.sessionId || 0);
      if (state.phase === 'starting') {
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
      await startListeningTurn();
    }

    async function toggleCall() {
      if (state.mode === 'call') {
        await stopAll();
        return;
      }
      stopSpeaking(false);
      state.mode = 'call';
      await startListeningTurn();
    }

    async function stopAll() {
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      stopBargeInMonitor();
      stopSpeaking(false);
      sttStopPending = true;
      try { await api.agentVoiceStop?.(); } catch {}
      sttStopPending = false;
      state.mode = 'idle';
      state.phase = 'idle';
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
      if (ev.type === 'error') {
        if (sttStopPending) return;
        clearEndpointTimer();
        clearStartingFallbackTimer();
        stopBargeInMonitor();
        state.mode = 'idle';
        state.phase = 'idle';
        state.level = 0;
        emitState();
        onError(ev.code || 'ERROR', ev.message || '');
        return;
      }
      if (ev.type === 'stopped') {
        if (sttStopPending || committedInTurn) return;
        clearEndpointTimer();
        clearStartingFallbackTimer();
        if (state.mode === 'call' && (state.phase === 'listening' || state.phase === 'starting')) {
          const txt = String(state.partialText || ev.text || '').trim();
          if (txt) {
            commitUtteranceAndSubmit(txt);
          } else {
            // System speech recognizer timed out silently — seamlessly restart listening in call mode
            clearResumeListenTimer();
            resumeListenTimer = setTimeout(() => {
              resumeListenTimer = null;
              if (state.mode === 'call' && (state.phase === 'listening' || state.phase === 'starting')) startListeningTurn();
            }, 220);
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
        emitState();
      }
    }).catch(() => {});

    return {
      getState: () => ({ ...state }),
      toggleDictation,
      toggleCall,
      stopAll,
      speakMessage,
      stopSpeaking: () => stopSpeaking(true),
      beginStreamingSpeech,
      feedStreamingSpeech,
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
    createVoiceController,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalScope.PanvoAgentVoice = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
