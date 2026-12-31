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

  // Homophone STT corrections for the brand name "Panvo" (Unicode escapes keep renderer CJK-free for check-i18n)
  const PANVO_STT_HOMOPHONE_RE = /(?:\u6f58\u74e6|\u76d8\u6c83|\u76fc\u6c83|\u6f58\u6c83|\u6500\u6c83|\u73ed\u6c83|\u80d6\u6c83|\u6f58\u4f5b|\u76d8\u4f5b|\u76fc\u4f5b|\u6f58\u535a|\u6f58\u6c83\u5c14)/g;

  function normalizeBrandTranscript(rawText) {
    const s = String(rawText || '');
    if (!s) return s;
    return s.replace(PANVO_STT_HOMOPHONE_RE, 'Panvo');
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
        if (hz >= 180 && hz <= 3200) speechPower += power;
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

  function encodePcm16Wav(float32Chunks, inputSampleRate = 48000, targetSampleRate = 16000) {
    const chunks = Array.isArray(float32Chunks) ? float32Chunks : [];
    let totalLen = 0;
    for (let i = 0; i < chunks.length; i++) totalLen += chunks[i]?.length || 0;
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      if (!ch || !ch.length) continue;
      merged.set(ch, offset);
      offset += ch.length;
    }
    const inRate = Math.max(8000, Number(inputSampleRate) || 16000);
    const outRate = Math.max(8000, Number(targetSampleRate) || 16000);
    let samples = merged;
    if (inRate !== outRate && merged.length > 0) {
      const ratio = inRate / outRate;
      const outLen = Math.max(1, Math.floor(merged.length / ratio));
      samples = new Float32Array(outLen);
      if (ratio > 1) {
        // Exact fractional box/area-integral downsampling (zero phase jitter at 24kHz->16kHz)
        for (let i = 0; i < outLen; i++) {
          const left = i * ratio;
          const right = Math.min(merged.length, (i + 1) * ratio);
          const first = Math.floor(left);
          const last = Math.min(merged.length - 1, Math.floor(right));
          let sum = 0;
          let weightSum = 0;
          for (let j = first; j <= last; j++) {
            const w = Math.min(right, j + 1) - Math.max(left, j);
            if (w > 0) {
              sum += merged[j] * w;
              weightSum += w;
            }
          }
          samples[i] = weightSum > 0 ? sum / weightSum : merged[first];
        }
      } else {
        // Linear interpolation for upsampling
        for (let i = 0; i < outLen; i++) {
          const pos = i * ratio;
          const idx = Math.floor(pos);
          const frac = pos - idx;
          const a = merged[idx] || 0;
          const b = merged[Math.min(merged.length - 1, idx + 1)] || a;
          samples[i] = a + (b - a) * frac;
        }
      }
    }
    const dataLen = samples.length * 2;
    const buffer = new ArrayBuffer(44 + dataLen);
    const view = new DataView(buffer);
    const writeStr = (pos, s) => {
      for (let i = 0; i < s.length; i++) view.setUint8(pos + i, s.charCodeAt(i));
    };
    writeStr(0, 'RIFF');
    view.setUint32(4, 36 + dataLen, true);
    writeStr(8, 'WAVE');
    writeStr(12, 'fmt ');
    view.setUint32(16, 16, true);
    view.setUint16(20, 1, true); // PCM
    view.setUint16(22, 1, true); // mono
    view.setUint32(24, outRate, true);
    view.setUint32(28, outRate * 2, true);
    view.setUint16(32, 2, true);
    view.setUint16(34, 16, true);
    writeStr(36, 'data');
    view.setUint32(40, dataLen, true);
    let p = 44;
    for (let i = 0; i < samples.length; i++) {
      const s = Math.max(-1, Math.min(1, samples[i]));
      view.setInt16(p, s < 0 ? s * 0x8000 : s * 0x7fff, true);
      p += 2;
    }
    return new Uint8Array(buffer);
  }

  const BARGE_IN_PUNCT_RE = /[\s\u3000-\u303f\uff00-\uffef.,!?;:'"()[\]{}<>~`@#$%^&*_+=|\\/-]+/g;
  const BARGE_IN_SHORT_KEYWORDS_ZH = new Set(['\u505c', '\u7b49', '\u522b', '\u6362', '\u5173', '\u9519', '\u5618']);
  const BARGE_IN_SHORT_KEYWORDS_EN = new Set(['stop', 'wait', 'no', 'hey', 'pause', 'quiet', 'cancel', 'hold']);
  const BARGE_IN_FILLER_ONLY_RE = /^(?:[\u554a\u5443\u55ef\u54e6\u5594\u5582\u54c8\u5509\u54ce\u563f\u5514\u5475\u5636\u5494\u54c7\u5440\u561b\u5450\u5566]+|[aehoum]+)$/i;

  function evaluateBargeInTranscript(rawText) {
    const raw = String(rawText || '').trim();
    if (!raw) return { accept: false, reason: 'empty', cleaned: '' };
    const cleaned = raw.replace(BARGE_IN_PUNCT_RE, '').trim();
    if (!cleaned) return { accept: false, reason: 'punct_only', cleaned: '' };
    const lower = cleaned.toLowerCase();
    if (BARGE_IN_SHORT_KEYWORDS_ZH.has(cleaned) || BARGE_IN_SHORT_KEYWORDS_EN.has(lower)) {
      return { accept: true, reason: 'keyword', cleaned };
    }
    if (BARGE_IN_FILLER_ONLY_RE.test(cleaned)) {
      return { accept: false, reason: 'filler', cleaned };
    }
    // Count CJK characters or ASCII alphanumeric words/chars
    const cjkCount = (cleaned.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) || []).length;
    if (cjkCount >= 2) {
      return { accept: true, reason: 'multi_char', cleaned };
    }
    // For English/mixed utterances, require at least 3 alphanumeric chars (filters single-letter glitches)
    const asciiLen = cleaned.replace(/[^a-zA-Z0-9]/g, '').length;
    if (asciiLen >= 3) {
      return { accept: true, reason: 'multi_char', cleaned };
    }
    return { accept: false, reason: 'too_short', cleaned };
  }

  function computeAdaptiveThresholds(noiseFloorRms = 0, opts = {}) {
    const floor = Math.max(0, Math.min(0.15, Number(noiseFloorRms) || 0));
    const baseSpeech = Number.isFinite(Number(opts.baseSpeechRms)) ? Number(opts.baseSpeechRms) : 0.024;
    const baseBarge = Number.isFinite(Number(opts.baseBargeRms)) ? Number(opts.baseBargeRms) : 0.085;
    // Hysteresis pair for listening VAD (start > end prevents mid-sentence chop)
    const vadStartRms = Math.max(baseSpeech, Math.min(0.08, floor * 2.6 + 0.012));
    const vadEndRms = Math.max(baseSpeech * 0.65, vadStartRms * 0.68);
    // Sensitive adaptive candidate threshold when SenseVoice two-stage verify is active
    const bargeCandidateRms = Math.max(0.032, Math.min(baseBarge, floor * 3.0 + 0.018));
    return { vadStartRms, vadEndRms, bargeCandidateRms };
  }

  function trimPcmSilence(float32Chunks, sampleRate = 16000, opts = {}) {
    const chunks = Array.isArray(float32Chunks) ? float32Chunks : [];
    let totalLen = 0;
    for (let i = 0; i < chunks.length; i++) totalLen += chunks[i]?.length || 0;
    if (totalLen <= 0) return [];
    const sr = Math.max(8000, Number(sampleRate) || 16000);
    const merged = new Float32Array(totalLen);
    let offset = 0;
    for (let i = 0; i < chunks.length; i++) {
      const ch = chunks[i];
      if (!ch || !ch.length) continue;
      merged.set(ch, offset);
      offset += ch.length;
    }
    const rmsThreshold = Number.isFinite(Number(opts.rmsThreshold)) ? Number(opts.rmsThreshold) : 0.016;
    const leadPadSamples = Math.floor(sr * (Number.isFinite(Number(opts.leadPadSec)) ? Number(opts.leadPadSec) : 0.14));
    const tailPadSamples = Math.floor(sr * (Number.isFinite(Number(opts.tailPadSec)) ? Number(opts.tailPadSec) : 0.16));
    const winSamples = Math.max(160, Math.floor(sr * 0.02)); // 20ms frame
    let firstActive = -1;
    let lastActive = -1;
    for (let start = 0; start < merged.length; start += winSamples) {
      const end = Math.min(merged.length, start + winSamples);
      let sumSq = 0;
      for (let j = start; j < end; j++) sumSq += merged[j] * merged[j];
      const rms = Math.sqrt(sumSq / (end - start));
      if (rms >= rmsThreshold) {
        if (firstActive === -1) firstActive = start;
        lastActive = end;
      }
    }
    if (firstActive === -1) return [merged];
    const trimStart = Math.max(0, firstActive - leadPadSamples);
    const trimEnd = Math.min(merged.length, lastActive + tailPadSamples);
    return [merged.subarray(trimStart, trimEnd)];
  }

  function uint8ToBase64(bytes) {
    if (!bytes || !bytes.length) return '';
    if (typeof globalScope.btoa === 'function') {
      let binary = '';
      const chunkSize = 0x8000;
      for (let i = 0; i < bytes.length; i += chunkSize) {
        binary += String.fromCharCode.apply(null, bytes.subarray(i, i + chunkSize));
      }
      return globalScope.btoa(binary);
    }
    if (typeof Buffer !== 'undefined') {
      return Buffer.from(bytes).toString('base64');
    }
    return '';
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
    let synthCancelTimer = null;
    let streamCursor = 0;
    let streamActive = false;
    let streamDone = false;
    let activeAudioEl = null;
    let activeAudioUrl = '';
    let activeUtterance = null;

    // Live TTS output level meter (for orb waveform & call UI pulse during speaking)
    let ttsMeterTimer = null;
    let ttsMeterCtx = null;
    let ttsMeterTick = 0;

    // Auto-endpointing (VAD silence) state
    const SILENCE_ENDPOINT_MS = 850;
    const SILENCE_PUNCT_MS = 700;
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

    // Local offline STT (sherpa-onnx + SenseVoice) & Cloud STT recorder state
    let sttHasNativeHelper = true;
    let cloudSttAvailable = false;
    let localSttReady = false;
    let activeRecBackend = ''; // 'local' | 'cloud'
    let cloudRecStream = null;
    let cloudRecCtx = null;
    let cloudRecAnalyser = null;
    let cloudRecProcessor = null;
    let cloudRecPcmChunks = [];
    let cloudRecSampleRate = 16000;
    let cloudRecMode = '';
    let cloudRecTimer = null;
    let cloudMediaRecorder = null;
    let cloudRecChunks = [];
    let cloudRecMimeType = 'audio/wav';
    let cloudRecActive = false;
    let cloudRecDetectedSpeech = false;

    // Unified single-pipeline WebAudio mic capture & two-stage barge-in monitor state
    const BARGE_IN_RMS_THRESHOLD = 0.085;
    const BARGE_IN_MIN_FRAMES = 7; // ~385ms sustained human speech at 55ms poll interval
    const BARGE_IN_ARM_DELAY_MS = 400;
    const BARGE_VERIFY_COLLECT_MS = 260;
    let bargeStream = null;
    let bargeAudioCtx = null;
    let bargeAnalyser = null;
    let bargeTimer = null;
    let bargeSpeechFrames = 0;
    let bargeArmedAt = 0;
    let bargeCooldownUntil = 0;
    let bargeStartPromise = null;
    let bargeStartSeq = 0;
    let bargeCaptureNode = null;
    let bargePreRollGain = null;
    let bargeWorkletUrl = '';
    let bargePreRollChunks = [];
    let bargePreRollSamples = 0;
    let bargePreRollSampleRate = 16000;
    let bargeNoiseFloorRms = 0.008;
    let bargeVerifyState = 'idle'; // 'idle' | 'collecting' | 'transcribing'
    let bargeVerifySeq = 0;
    let bargeVerifyStartedAt = 0;
    let bargeVerifyChunks = [];
    let bargeVerifyTailChunks = [];
    let resumeListenTimer = null;

    function usesWebAudioStt() {
      return Boolean(
        (localSttReady && typeof api.agentVoiceLocalSttTranscribe === 'function')
        || (!sttHasNativeHelper && cloudSttAvailable && typeof api.agentVoiceTranscribe === 'function'),
      );
    }

    function resetBargeVerify() {
      bargeVerifySeq += 1;
      bargeVerifyState = 'idle';
      bargeVerifyStartedAt = 0;
      bargeVerifyChunks = [];
      bargeVerifyTailChunks = [];
    }

    function hasLiveMicPipeline() {
      if (!bargeStream || !bargeAudioCtx || !bargeCaptureNode) return false;
      const tracks = bargeStream.getAudioTracks?.() || [];
      return tracks.some((tr) => tr && tr.readyState === 'live');
    }

    async function attachPcmCaptureNode(ctx, src, onChunk) {
      const silentGain = ctx.createGain();
      silentGain.gain.value = 0;
      const canUseWorklet = Boolean(
        ctx.audioWorklet
        && typeof ctx.audioWorklet.addModule === 'function'
        && typeof globalScope.AudioWorkletNode === 'function'
        && typeof globalScope.Blob === 'function'
        && typeof globalScope.URL?.createObjectURL === 'function',
      );
      if (canUseWorklet) {
        try {
          const workletCode = [
            'class PanvoPcmCaptureProcessor extends AudioWorkletProcessor {',
            '  constructor() {',
            '    super();',
            '    this._buf = new Float32Array(512);',
            '    this._off = 0;',
            '  }',
            '  process(inputs) {',
            '    const ch = inputs && inputs[0] && inputs[0][0];',
            '    if (!ch || !ch.length) return true;',
            '    let i = 0;',
            '    while (i < ch.length) {',
            '      const take = Math.min(ch.length - i, this._buf.length - this._off);',
            '      this._buf.set(ch.subarray(i, i + take), this._off);',
            '      this._off += take;',
            '      i += take;',
            '      if (this._off >= this._buf.length) {',
            '        const out = this._buf;',
            '        this._buf = new Float32Array(512);',
            '        this._off = 0;',
            '        this.port.postMessage(out, [out.buffer]);',
            '      }',
            '    }',
            '    return true;',
            '  }',
            '}',
            'registerProcessor("panvo-pcm-capture", PanvoPcmCaptureProcessor);',
          ].join('\n');
          const blob = new globalScope.Blob([workletCode], { type: 'application/javascript' });
          const url = globalScope.URL.createObjectURL(blob);
          bargeWorkletUrl = url;
          await ctx.audioWorklet.addModule(url);
          try { globalScope.URL.revokeObjectURL(url); } catch {}
          bargeWorkletUrl = '';
          const node = new globalScope.AudioWorkletNode(ctx, 'panvo-pcm-capture');
          node.port.onmessage = (ev) => {
            const data = ev?.data;
            if (data instanceof Float32Array && data.length) {
              onChunk(data);
            }
          };
          src.connect(node);
          node.connect(silentGain);
          silentGain.connect(ctx.destination);
          return { node, silentGain };
        } catch {
          if (bargeWorkletUrl) {
            try { globalScope.URL?.revokeObjectURL?.(bargeWorkletUrl); } catch {}
            bargeWorkletUrl = '';
          }
        }
      }
      if (typeof ctx.createScriptProcessor === 'function') {
        const proc = ctx.createScriptProcessor(1024, 1, 1);
        proc.onaudioprocess = (ev) => {
          const input = ev.inputBuffer?.getChannelData?.(0);
          if (!input || !input.length) return;
          onChunk(new Float32Array(input));
        };
        src.connect(proc);
        proc.connect(silentGain);
        silentGain.connect(ctx.destination);
        return { node: proc, silentGain };
      }
      try { silentGain.disconnect?.(); } catch {}
      return null;
    }

    function handlePipelinePcmChunk(chunk) {
      if (!chunk || !chunk.length) return;
      if (state.muted) return;

      // 1. Active recording turn (listening phase) — zero-gap direct PCM capture with hysteresis VAD
      if (cloudRecActive && cloudRecMode === 'wav' && state.phase === 'listening') {
        cloudRecPcmChunks.push(chunk);
        let sum = 0;
        for (let i = 0; i < chunk.length; i++) sum += chunk[i] * chunk[i];
        const rms = Math.min(1, Math.sqrt(sum / chunk.length));
        state.level = rms;
        const now = Date.now();
        const { vadStartRms, vadEndRms } = computeAdaptiveThresholds(bargeNoiseFloorRms, {
          baseSpeechRms: SPEECH_RMS_THRESHOLD,
        });
        if (!cloudRecDetectedSpeech) {
          if (rms >= vadStartRms) {
            cloudRecDetectedSpeech = true;
            lastVoiceActivityAt = now;
            if (!speechStartedAt) speechStartedAt = now;
          } else {
            bargeNoiseFloorRms = bargeNoiseFloorRms * 0.96 + rms * 0.04;
          }
        } else if (rms >= vadEndRms) {
          lastVoiceActivityAt = now;
        } else if (speechStartedAt && (now - speechStartedAt) >= MIN_SPEECH_MS && (now - lastVoiceActivityAt) >= SILENCE_ENDPOINT_MS) {
          finishCloudSttAndSubmit(true);
          return;
        }
        emitState();
        return;
      }

      // 2. Call-mode speaking/thinking monitor — maintain 800ms rolling pre-roll & feed two-stage verify
      if (state.mode === 'call' && (state.phase === 'speaking' || state.phase === 'thinking')) {
        const maxPreRollSamples = Math.floor((bargePreRollSampleRate || 16000) * 0.8);
        bargePreRollChunks.push(chunk);
        bargePreRollSamples += chunk.length;
        while (bargePreRollSamples > maxPreRollSamples && bargePreRollChunks.length > 1) {
          const dropped = bargePreRollChunks.shift();
          bargePreRollSamples -= dropped ? dropped.length : 0;
        }
        if (bargeVerifyState === 'collecting') {
          bargeVerifyChunks.push(chunk);
          if (Date.now() - bargeVerifyStartedAt >= BARGE_VERIFY_COLLECT_MS) {
            runTwoStageBargeInVerify();
          }
        } else if (bargeVerifyState === 'transcribing') {
          bargeVerifyTailChunks.push(chunk);
        }
      }
    }

    function runTwoStageBargeInVerify() {
      if (bargeVerifyState !== 'collecting') return;
      if (state.mode !== 'call' || state.muted || (state.phase !== 'speaking' && state.phase !== 'thinking')) {
        resetBargeVerify();
        return;
      }
      if (!localSttReady || typeof api.agentVoiceLocalSttTranscribe !== 'function') {
        resetBargeVerify();
        return;
      }
      bargeVerifyState = 'transcribing';
      const myVerifySeq = ++bargeVerifySeq;
      const sampleRate = bargePreRollSampleRate || bargeAudioCtx?.sampleRate || 16000;
      const verifyChunksSnapshot = bargeVerifyChunks.slice();
      bargeVerifyTailChunks = [];

      const trimmed = trimPcmSilence(verifyChunksSnapshot, sampleRate, {
        rmsThreshold: Math.max(0.014, bargeNoiseFloorRms * 1.8),
        leadPadSec: 0.14,
        tailPadSec: 0.08,
      });
      const wavBytes = encodePcm16Wav(trimmed, sampleRate, 16000);
      const audioBase64 = uint8ToBase64(wavBytes);
      if (!audioBase64) {
        resetBargeVerify();
        bargeCooldownUntil = Date.now() + 250;
        return;
      }

      Promise.resolve(api.agentVoiceLocalSttTranscribe({
        audioBase64,
        locale: getLocale(),
        wsOnly: true,
      }))
        .catch(() => ({ ok: false, text: '' }))
        .then((res) => {
          if (myVerifySeq !== bargeVerifySeq) return;
          if (state.mode !== 'call' || state.muted || (state.phase !== 'speaking' && state.phase !== 'thinking')) {
            resetBargeVerify();
            return;
          }
          // If warm WS worker is unavailable (e.g. cold-starting or Windows CLI fallback),
          // avoid stalling barge-in and fall back to immediate interrupt only if speech energy is strong.
          if (!res?.ok && res?.errorCode === 'ws_not_ready') {
            const combinedChunks = verifyChunksSnapshot.concat(bargeVerifyTailChunks);
            resetBargeVerify();
            bargeCooldownUntil = Date.now() + 300;
            let peakRms = 0;
            for (let i = 0; i < verifyChunksSnapshot.length; i++) {
              const ch = verifyChunksSnapshot[i];
              if (!ch || !ch.length) continue;
              let sq = 0;
              for (let j = 0; j < ch.length; j++) sq += ch[j] * ch[j];
              const r = Math.sqrt(sq / ch.length);
              if (r > peakRms) peakRms = r;
            }
            if (peakRms >= BARGE_IN_RMS_THRESHOLD) {
              triggerBargeIn({ reusePipeline: true, initialChunks: combinedChunks, sampleRate });
            }
            return;
          }
          const verdict = evaluateBargeInTranscript(res?.ok ? res.text : '');
          if (!verdict.accept) {
            resetBargeVerify();
            bargeCooldownUntil = Date.now() + 320;
            return;
          }
          // Confirmed real user speech — stop TTS now and seamlessly hand off continuous PCM chunks
          const combinedChunks = verifyChunksSnapshot.concat(bargeVerifyTailChunks);
          resetBargeVerify();
          triggerBargeIn({ reusePipeline: true, initialChunks: combinedChunks, sampleRate });
        });
    }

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
      // Avoid hijacking audioEl via a newly constructed AudioContext.createMediaElementSource()
      // inside async callbacks: on macOS CoreAudio a freshly-created/suspended AudioContext
      // silently drops or clips the very first sentence while spinning up. Let audioEl output
      // directly to system speakers and drive the live orb waveform via procedural meter.
      if (!audioEl) return;
      startProceduralTtsMeter();
    }

    function stopBargeInMonitor(keepStream = false) {
      bargeStartSeq += 1;
      bargeStartPromise = null;
      resetBargeVerify();
      if (bargeTimer) {
        clearInterval(bargeTimer);
        bargeTimer = null;
      }
      bargeSpeechFrames = 0;
      if (bargeCaptureNode) {
        try {
          if (bargeCaptureNode.port) bargeCaptureNode.port.onmessage = null;
          bargeCaptureNode.onaudioprocess = null;
          bargeCaptureNode.disconnect?.();
        } catch {}
        bargeCaptureNode = null;
      }
      if (bargePreRollGain) {
        try { bargePreRollGain.disconnect?.(); } catch {}
        bargePreRollGain = null;
      }
      if (bargeWorkletUrl) {
        try { globalScope.URL?.revokeObjectURL?.(bargeWorkletUrl); } catch {}
        bargeWorkletUrl = '';
      }
      const preRollChunks = keepStream ? bargePreRollChunks.slice() : null;
      const preRollSampleRate = bargePreRollSampleRate;
      bargePreRollChunks = [];
      bargePreRollSamples = 0;
      if (bargeAudioCtx) {
        try { bargeAudioCtx.close?.(); } catch {}
        bargeAudioCtx = null;
      }
      bargeAnalyser = null;
      const prevStream = bargeStream;
      bargeStream = null;
      if (!keepStream && prevStream) {
        try { prevStream.getTracks().forEach((tr) => tr.stop()); } catch {}
      }
      return keepStream
        ? { stream: prevStream, preRollChunks, preRollSampleRate }
        : null;
    }

    function ensureBargeInMonitor(forRecording = false) {
      if (!forRecording && (state.mode !== 'call' || state.muted)) return Promise.resolve(false);
      if (forRecording && (state.mode === 'idle' || (state.mode === 'call' && state.muted))) return Promise.resolve(false);
      if (hasLiveMicPipeline()) {
        if (bargeAudioCtx?.state === 'suspended') {
          try { bargeAudioCtx.resume?.().catch?.(() => {}); } catch {}
        }
        if (!forRecording && state.mode === 'call') {
          bargeArmedAt = Math.max(bargeArmedAt, Date.now() + BARGE_IN_ARM_DELAY_MS);
        }
        return Promise.resolve(true);
      }
      if (bargeStartPromise) return bargeStartPromise;
      if (!globalScope.navigator?.mediaDevices?.getUserMedia) return Promise.resolve(false);
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      if (!AudioCtx) return Promise.resolve(false);
      const myBargeSeq = ++bargeStartSeq;
      bargeArmedAt = Date.now() + BARGE_IN_ARM_DELAY_MS;
      const p = (async () => {
        let localStream = null;
        try {
          // Keep echoCancellation for speaker playback; disable browser AGC/NS on macOS to prevent
          // Bluetooth HFP (24kHz) consonant suppression, while keeping AGC enabled on Windows
          // where virtual/laptop microphones often output very low raw gain.
          const isWin = /win/i.test(String(globalScope.navigator?.platform || ''));
          localStream = await globalScope.navigator.mediaDevices.getUserMedia({
            audio: isWin
              ? {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true,
              }
              : {
                echoCancellation: true,
                noiseSuppression: false,
                autoGainControl: false,
              },
          });
          if (myBargeSeq !== bargeStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
            try { localStream.getTracks().forEach((tr) => tr.stop()); } catch {}
            return false;
          }
          bargeStream = localStream;
          bargeAudioCtx = new AudioCtx();
          if (bargeAudioCtx.state === 'suspended') {
            try { bargeAudioCtx.resume?.().catch?.(() => {}); } catch {}
          }
          const src = bargeAudioCtx.createMediaStreamSource(bargeStream);
          bargeAnalyser = bargeAudioCtx.createAnalyser();
          bargeAnalyser.fftSize = 1024;
          bargeAnalyser.smoothingTimeConstant = 0.25;
          src.connect(bargeAnalyser);
          bargePreRollChunks = [];
          bargePreRollSamples = 0;
          bargePreRollSampleRate = bargeAudioCtx.sampleRate || 16000;

          const attached = await attachPcmCaptureNode(bargeAudioCtx, src, handlePipelinePcmChunk);
          if (myBargeSeq !== bargeStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
            if (attached?.node) {
              try {
                if (attached.node.port) attached.node.port.onmessage = null;
                attached.node.onaudioprocess = null;
                attached.node.disconnect?.();
              } catch {}
            }
            if (attached?.silentGain) {
              try { attached.silentGain.disconnect?.(); } catch {}
            }
            stopBargeInMonitor();
            return false;
          }
          if (attached) {
            bargeCaptureNode = attached.node;
            bargePreRollGain = attached.silentGain;
          }

          const timeBuf = new Float32Array(bargeAnalyser.fftSize);
          const freqBuf = new Float32Array(bargeAnalyser.frequencyBinCount);
          bargeSpeechFrames = 0;
          const bargeWindow = [];
          let bargeHighConfFrames = 0;
          bargeTimer = setInterval(() => {
            if (state.mode !== 'call' || state.muted || !bargeAnalyser) return;
            const now = Date.now();
            if (bargeAudioCtx && bargeAudioCtx.state === 'suspended') {
              try { bargeAudioCtx.resume?.().catch?.(() => {}); } catch {}
              return;
            }
            if (state.phase !== 'speaking' && state.phase !== 'thinking') {
              bargeSpeechFrames = 0;
              bargeHighConfFrames = 0;
              bargeWindow.length = 0;
              return;
            }
            if (now < bargeArmedAt || now < bargeCooldownUntil || bargeVerifyState !== 'idle') {
              bargeSpeechFrames = 0;
              bargeHighConfFrames = 0;
              bargeWindow.length = 0;
              return;
            }
            bargeAnalyser.getFloatTimeDomainData(timeBuf);
            if (typeof bargeAnalyser.getFloatFrequencyData === 'function') {
              bargeAnalyser.getFloatFrequencyData(freqBuf);
            }
            const sr = bargeAudioCtx?.sampleRate || 48000;

            // Two-stage verified barge-in when warm local SenseVoice WS is ready:
            // Stage 1: Adaptive noise-floor candidate detection (keeps TTS playing).
            // Stage 2: 260ms collect + ~60ms SenseVoice WS confirm (>=2 chars or stop keyword).
            if (localSttReady && typeof api.agentVoiceLocalSttTranscribe === 'function' && bargeCaptureNode) {
              const { bargeCandidateRms } = computeAdaptiveThresholds(bargeNoiseFloorRms, {
                baseBargeRms: BARGE_IN_RMS_THRESHOLD,
              });
              const cand = classifyBargeInFrame(timeBuf, freqBuf, sr, {
                rmsThreshold: bargeCandidateRms,
                maxCrestFactor: 5.0,
                minSpeechBandRatio: 0.50,
                maxHighBandRatio: 0.28,
              });
              if (!cand.isSpeech) {
                bargeNoiseFloorRms = bargeNoiseFloorRms * 0.94 + Math.min(0.1, cand.rms) * 0.06;
              }
              bargeWindow.push(cand.isSpeech ? 1 : 0);
              if (bargeWindow.length > 6) bargeWindow.shift();
              const recentHits = bargeWindow.reduce((a, b) => a + b, 0);
              if (cand.isSpeech && recentHits >= 2) {
                bargeWindow.length = 0;
                bargeVerifyState = 'collecting';
                bargeVerifyStartedAt = now;
                bargeVerifyChunks = bargePreRollChunks.slice();
                bargeVerifyTailChunks = [];
              }
              return;
            }

            // Heuristic fallback when local SenseVoice is not installed (native/cloud STT)
            const frame = classifyBargeInFrame(timeBuf, freqBuf, sr, {
              rmsThreshold: BARGE_IN_RMS_THRESHOLD,
            });
            const pureVoice = frame.isSpeech
              ? frame
              : (frame.rms >= 0.055
                ? classifyBargeInFrame(timeBuf, freqBuf, sr, {
                  rmsThreshold: 0.055,
                  maxCrestFactor: 4.0,
                  minSpeechBandRatio: 0.82,
                  maxHighBandRatio: 0.08,
                })
                : frame);
            const isVoiceHit = frame.isSpeech || pureVoice.isSpeech;
            bargeWindow.push(isVoiceHit ? 1 : 0);
            if (bargeWindow.length > 10) bargeWindow.shift();
            const recentHits = bargeWindow.reduce((a, b) => a + b, 0);

            if (frame.isSpeech && frame.rms >= 0.18 && frame.crestFactor <= 3.6 && frame.speechBandRatio >= 0.80 && frame.highBandRatio <= 0.08) {
              bargeHighConfFrames += 1;
            } else {
              bargeHighConfFrames = Math.max(0, bargeHighConfFrames - 1);
            }

            if (isVoiceHit) {
              bargeSpeechFrames += 1;
              if (state.phase === 'thinking') {
                state.level = pureVoice.rms;
                emitState();
              }
              const isLoudClearSpeech = frame.isSpeech
                && frame.rms >= 0.28
                && frame.crestFactor <= 3.3
                && frame.speechBandRatio >= 0.78
                && frame.highBandRatio <= 0.06;
              if (isLoudClearSpeech || bargeSpeechFrames >= BARGE_IN_MIN_FRAMES || bargeHighConfFrames >= 3 || recentHits >= 4) {
                bargeSpeechFrames = 0;
                bargeHighConfFrames = 0;
                bargeWindow.length = 0;
                triggerBargeIn();
              }
            } else {
              bargeSpeechFrames = Math.max(0, bargeSpeechFrames - 1);
            }
          }, 55);
          return true;
        } catch (err) {
          if (localStream) {
            try { localStream.getTracks().forEach((tr) => tr.stop()); } catch {}
          }
          try {
            console.warn('[agent-voice] barge-in mic unavailable:', String(err?.message || err));
          } catch {}
          return false;
        } finally {
          if (myBargeSeq === bargeStartSeq) {
            bargeStartPromise = null;
          }
        }
      })();
      bargeStartPromise = p;
      return p;
    }

    function triggerBargeIn(confirmedHandoff = null) {
      if (state.mode !== 'call') return;
      clearResumeListenTimer();
      resetBargeVerify();
      stopSpeaking(false);
      try { onBargeIn(); } catch {}
      if (state.muted) {
        state.phase = 'idle';
        state.level = 0;
        emitState();
        return;
      }
      if (confirmedHandoff && confirmedHandoff.reusePipeline) {
        startListeningTurn(confirmedHandoff);
        return;
      }
      if (usesWebAudioStt() && hasLiveMicPipeline()) {
        startListeningTurn({
          reusePipeline: true,
          initialChunks: bargePreRollChunks.slice(),
          sampleRate: bargePreRollSampleRate,
        });
        return;
      }
      const handoff = usesWebAudioStt()
        ? stopBargeInMonitor(true)
        : null;
      startListeningTurn(handoff);
    }

    function stopActiveAudioEl() {
      stopTtsLevelMeter(false);
      if (activeAudioEl) {
        try {
          activeAudioEl.onended = null;
          activeAudioEl.onerror = null;
          activeAudioEl.muted = true;
          activeAudioEl.volume = 0;
          activeAudioEl.pause?.();
          activeAudioEl.removeAttribute?.('src');
          activeAudioEl.src = '';
          activeAudioEl.load?.();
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
      try {
        const synth = globalScope.speechSynthesis;
        if (activeUtterance) {
          activeUtterance.onend = null;
          activeUtterance.onerror = null;
          activeUtterance = null;
        }
        if (synth) {
          const synthActive = Boolean(synth.speaking || synth.pending);
          if (synthCancelTimer) {
            clearTimeout(synthCancelTimer);
            synthCancelTimer = null;
          }
          if (synthActive) {
            try { synth.cancel?.(); } catch {}
            if (typeof setTimeout === 'function') {
              const tokenAtStop = ttsRunToken;
              synthCancelTimer = setTimeout(() => {
                synthCancelTimer = null;
                if (tokenAtStop !== ttsRunToken || ttsBusy) return;
                try { synth.cancel?.(); } catch {}
              }, 40);
            }
          }
        }
      } catch {}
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
      activeUtterance = utt;
      const done = () => {
        if (activeUtterance === utt) activeUtterance = null;
        stopTtsLevelMeter(true);
        finishChunk();
      };
      utt.onend = done;
      utt.onerror = done;
      try {
        if (synthCancelTimer) {
          clearTimeout(synthCancelTimer);
          synthCancelTimer = null;
        }
        try { if (synth.paused) synth.resume?.(); } catch {}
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
      const cfg = getConfig() || {};
      const shouldSpeak = state.mode === 'call' || Boolean(cfg.voiceAutoSpeak);
      const rawText = String(fullRawMarkdown || '');
      if (!streamActive) {
        if (shouldSpeak && rawText.trim()) {
          // Recover when `start` event missed beginStreamingSpeech (e.g., very first turn of a new session)
          streamActive = true;
          streamDone = true;
          streamCursor = 0;
          const locale = getLocale();
          const res = extractSpeakableSentences(rawText, 0, true);
          streamCursor = res.nextCursor;
          const token = ttsRunToken;
          if (res.sentences.length) {
            for (const text of res.sentences) {
              ttsQueue.push({ text, locale });
            }
            pumpTtsQueue(token);
            return;
          }
        }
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
      const finalText = normalizeBrandTranscript(String(text || state.partialText || '').trim());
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
      if (cloudRecProcessor) {
        try {
          cloudRecProcessor.onaudioprocess = null;
          cloudRecProcessor.disconnect?.();
        } catch {}
        cloudRecProcessor = null;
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

    async function submitCloudSttAudio(audioBase64, mimeType) {
      if (!audioBase64 || committedInTurn) return;
      if (state.mode === 'call') {
        state.phase = 'thinking';
        ensureBargeInMonitor();
      }
      state.level = 0;
      emitState();
      const useLocalStt = activeRecBackend === 'local' && localSttReady && typeof api.agentVoiceLocalSttTranscribe === 'function';
      activeRecBackend = '';
      const res = useLocalStt
        ? await api.agentVoiceLocalSttTranscribe({
          audioBase64,
          locale: getLocale(),
        }).catch((err) => ({ ok: false, errorCode: 'IPC_ERROR', error: err?.message || String(err) }))
        : await api.agentVoiceTranscribe?.({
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
    }

    function finishCloudSttAndSubmit(shouldSubmit = true) {
      if (cloudRecMode === 'wav') {
        const pcmChunks = cloudRecPcmChunks;
        const sampleRate = cloudRecSampleRate || 16000;
        const hadSpeech = cloudRecDetectedSpeech;
        cloudRecPcmChunks = [];
        cloudRecDetectedSpeech = false;
        cloudRecMode = '';
        cloudRecActive = false;
        const keepPersistentPipeline = state.mode === 'call' && !state.muted && usesWebAudioStt() && hasLiveMicPipeline();
        if (keepPersistentPipeline) {
          // Keep the single AudioWorklet pipeline warm across turns — zero AudioContext teardown/rebuild
          bargePreRollChunks = [];
          bargePreRollSamples = 0;
          bargeArmedAt = Date.now() + BARGE_IN_ARM_DELAY_MS;
        } else {
          stopCloudRecorderResources();
          if (state.mode !== 'call') stopBargeInMonitor();
        }
        if (!shouldSubmit || !hadSpeech || !pcmChunks.length) {
          if (shouldSubmit && state.mode === 'call' && !state.muted) startListeningTurn();
          return;
        }
        const trimmedChunks = trimPcmSilence(pcmChunks, sampleRate, {
          rmsThreshold: Math.max(0.014, bargeNoiseFloorRms * 1.8),
          leadPadSec: 0.14,
          tailPadSec: 0.16,
        });
        const wavBytes = encodePcm16Wav(trimmedChunks, sampleRate, 16000);
        const audioBase64 = uint8ToBase64(wavBytes);
        submitCloudSttAudio(audioBase64, 'audio/wav');
        return;
      }

      const rec = cloudMediaRecorder;
      cloudMediaRecorder = null;
      cloudRecMode = '';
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
        await submitCloudSttAudio(audioBase64, mimeType);
      };
      if (rec.state !== 'inactive') {
        rec.onstop = finalize;
        try { rec.stop(); } catch { finalize(); }
      } else {
        finalize();
      }
    }

    async function startCloudSttTurn(mySeq, handedOffStream = null, preRollChunks = null, preRollSampleRate = 0, reusePipeline = false) {
      if (!reusePipeline && !handedOffStream && !globalScope.navigator?.mediaDevices?.getUserMedia) {
        return false;
      }
      const AudioCtx = globalScope.AudioContext || globalScope.webkitAudioContext;
      try {
        // Primary path: unified persistent AudioWorklet/ScriptProcessor pipeline (zero AudioContext rebuild)
        if (AudioCtx) {
          const pipelineOk = await ensureBargeInMonitor(true);
          if (mySeq !== listenStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
            if (state.mode !== 'call' || state.muted) stopBargeInMonitor();
            return true;
          }
          if (pipelineOk && hasLiveMicPipeline()) {
            cloudRecSampleRate = bargePreRollSampleRate || bargeAudioCtx?.sampleRate || 16000;
            cloudRecMimeType = 'audio/wav';
            cloudRecPcmChunks = [];
            cloudRecDetectedSpeech = false;
            if (Array.isArray(preRollChunks) && preRollChunks.length) {
              const prRate = Number(preRollSampleRate) || cloudRecSampleRate;
              if (prRate === cloudRecSampleRate) {
                cloudRecPcmChunks = preRollChunks.slice();
              } else {
                const ratio = prRate / cloudRecSampleRate;
                for (let c = 0; c < preRollChunks.length; c++) {
                  const ch = preRollChunks[c];
                  if (!ch || !ch.length) continue;
                  const outLen = Math.max(1, Math.floor(ch.length / ratio));
                  const resampled = new Float32Array(outLen);
                  for (let i = 0; i < outLen; i++) {
                    const left = i * ratio;
                    const right = Math.min(ch.length, (i + 1) * ratio);
                    const first = Math.floor(left);
                    const last = Math.min(ch.length - 1, Math.floor(right));
                    let sum = 0;
                    let weightSum = 0;
                    for (let j = first; j <= last; j++) {
                      const w = Math.min(right, j + 1) - Math.max(left, j);
                      if (w > 0) { sum += ch[j] * w; weightSum += w; }
                    }
                    resampled[i] = weightSum > 0 ? sum / weightSum : ch[first];
                  }
                  cloudRecPcmChunks.push(resampled);
                }
              }
              cloudRecDetectedSpeech = cloudRecPcmChunks.length > 0;
              if (cloudRecDetectedSpeech) {
                const prNow = Date.now();
                speechStartedAt = prNow;
                lastVoiceActivityAt = prNow;
              }
            }
            cloudRecMode = 'wav';
            cloudRecActive = true;
            markListeningReady();
            return true;
          }
        }

        // MediaRecorder fallback when WebAudio capture is unavailable
        cloudRecStream = handedOffStream || await globalScope.navigator.mediaDevices.getUserMedia({
          audio: { echoCancellation: true, noiseSuppression: false, autoGainControl: false },
        });
        if (mySeq !== listenStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
          stopCloudRecorderResources();
          return true;
        }

        if (typeof globalScope.MediaRecorder !== 'function') {
          stopCloudRecorderResources();
          return false;
        }
        const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4'];
        const chosenMime = candidates.find((m) => globalScope.MediaRecorder.isTypeSupported?.(m)) || '';
        cloudRecMimeType = chosenMime || 'audio/webm';
        cloudRecChunks = [];
        cloudRecDetectedSpeech = false;
        cloudRecMode = 'mediarecorder';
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

    async function startListeningTurn(handoff = null) {
      const isReuseHandoff = Boolean(handoff && typeof handoff === 'object' && handoff.reusePipeline);
      const hasHandoffObj = Boolean(handoff && typeof handoff === 'object' && ('stream' in handoff));
      const handedOffStream = hasHandoffObj ? handoff.stream : (!isReuseHandoff ? handoff : null);
      const preRollChunks = isReuseHandoff
        ? (handoff.initialChunks || null)
        : (hasHandoffObj ? handoff.preRollChunks : null);
      const preRollSampleRate = isReuseHandoff
        ? (handoff.sampleRate || 0)
        : (hasHandoffObj ? handoff.preRollSampleRate : 0);
      if (state.mode === 'call' && state.muted) {
        if (handedOffStream) {
          try { handedOffStream.getTracks().forEach((tr) => tr.stop()); } catch {}
        }
        state.phase = 'idle';
        state.level = 0;
        emitState();
        return false;
      }
      const mySeq = ++listenStartSeq;
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      resetBargeVerify();
      // Keep the warm single mic pipeline alive when staying in WebAudio STT call mode;
      // only tear down before native OS speech helper takes over the microphone.
      const keepWarmPipeline = isReuseHandoff || (state.mode === 'call' && usesWebAudioStt() && hasLiveMicPipeline());
      if (!keepWarmPipeline) {
        stopBargeInMonitor();
      }
      if (cloudRecActive || cloudMediaRecorder || cloudRecMode === 'wav') finishCloudSttAndSubmit(false);
      committedInTurn = false;
      speechStartedAt = 0;
      lastVoiceActivityAt = Date.now();
      currentSttSessionId = 0;
      state.partialText = '';
      state.level = 0;
      state.phase = 'starting';
      emitState();

      if (!sttHasNativeHelper) {
        await refreshCapabilities();
        if (mySeq !== listenStartSeq || state.mode === 'idle' || (state.mode === 'call' && state.muted)) {
          if (handedOffStream) {
            try { handedOffStream.getTracks().forEach((tr) => tr.stop()); } catch {}
          }
          return false;
        }
      }

      if (localSttReady && typeof api.agentVoiceLocalSttTranscribe === 'function') {
        activeRecBackend = 'local';
        const startedLocal = await startCloudSttTurn(mySeq, handedOffStream, preRollChunks, preRollSampleRate, keepWarmPipeline);
        if (startedLocal) return true;
        activeRecBackend = '';
      }

      if (!sttHasNativeHelper && cloudSttAvailable && typeof api.agentVoiceTranscribe === 'function') {
        activeRecBackend = 'cloud';
        const startedCloud = await startCloudSttTurn(mySeq, handedOffStream, preRollChunks, preRollSampleRate, keepWarmPipeline);
        if (startedCloud) return true;
        activeRecBackend = '';
      }

      if (handedOffStream) {
        try { handedOffStream.getTracks().forEach((tr) => tr.stop()); } catch {}
      }
      if (keepWarmPipeline) {
        stopBargeInMonitor();
      }

      if (!sttHasNativeHelper) {
        try {
          console.warn('[agent-voice] local/cloud STT unavailable or failed to start; falling back to system speech recognizer');
        } catch {}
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

    function warmupLocalSttIfNeeded() {
      if (localSttReady && typeof api.agentVoiceLocalSttWarmup === 'function') {
        try {
          Promise.resolve(api.agentVoiceLocalSttWarmup({ locale: getLocale() })).catch(() => {});
        } catch {}
      }
    }

    async function toggleDictation() {
      if (state.mode === 'call') {
        await stopAll();
        return;
      }
      if (state.mode === 'dictating') {
        clearEndpointTimer();
        clearStartingFallbackTimer();
        if (cloudRecActive || cloudMediaRecorder || cloudRecMode === 'wav') {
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
      warmupLocalSttIfNeeded();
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
      warmupLocalSttIfNeeded();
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
        if (cloudRecActive || cloudMediaRecorder || cloudRecMode === 'wav') finishCloudSttAndSubmit(false);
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
      if (state.phase !== 'thinking' && state.phase !== 'speaking' && !ttsBusy) return false;
      if (state.muted) state.muted = false;
      triggerBargeIn();
      return true;
    }

    async function stopAll() {
      clearEndpointTimer();
      clearStartingFallbackTimer();
      clearResumeListenTimer();
      stopBargeInMonitor();
      if (cloudRecActive || cloudMediaRecorder || cloudRecMode === 'wav') finishCloudSttAndSubmit(false);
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

    let capsRefreshPromise = null;
    function refreshCapabilities() {
      if (typeof api.agentVoiceCapabilities !== 'function') return Promise.resolve(null);
      if (capsRefreshPromise) return capsRefreshPromise;
      capsRefreshPromise = Promise.resolve(api.agentVoiceCapabilities())
        .then((caps) => {
          if (caps?.ok) {
            state.sttSupported = Boolean(caps.sttSupported);
            sttHasNativeHelper = caps.hasNativeHelper !== false;
            cloudSttAvailable = Boolean(caps.cloudSttAvailable);
            localSttReady = Boolean(caps.localSttReady);
            emitState();
          }
          return caps;
        })
        .catch(() => null)
        .finally(() => {
          capsRefreshPromise = null;
        });
      return capsRefreshPromise;
    }

    const unsubConfig = api.onAgentConfigUpdated?.(() => {
      refreshCapabilities();
    });

    refreshCapabilities();

    return {
      getState: () => ({ ...state }),
      refreshCapabilities,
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
        try { unsubConfig?.(); } catch {}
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
    evaluateBargeInTranscript,
    computeAdaptiveThresholds,
    trimPcmSilence,
    base64ToAudioBlobUrl,
    encodePcm16Wav,
    createVoiceController,
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
  } else {
    globalScope.PanvoAgentVoice = exported;
  }
})(typeof window !== 'undefined' ? window : globalThis);
