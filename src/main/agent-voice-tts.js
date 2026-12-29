'use strict';

/**
 * Panvo Built-in AI Personal Assistant — Local Offline Neural TTS (Piper) & Cloud Voice LLM TTS
 *
 * - Local Offline Neural TTS: On-demand download & auto-install of Piper prebuilt CLI + ONNX voice packs
 *   into `<userData>/voice-tts/` (zero app bundle bloat, 100% offline after install).
 * - Cloud Paid Voice LLM APIs: Fish Audio, Doubao Speech (Volcengine v3), MiniMax (t2a_v2), OpenAI-compatible.
 * - All network calls accept an injected `fetchImpl` (defaults to Electron `net.fetch` in main process)
 *   so Panvo proxy settings are honored automatically.
 */

const crypto = require('node:crypto');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');
const { scrubSecretFromText, classifyProviderError } = require('./agent-providers');

const buildHttps = (parts, suffix = '') => 'https://' + parts.join('.') + suffix;
const DOUBAO_TTS3_BASE_URL = buildHttps(['voice', 'cn-beijing', 'volces', 'com']);
const DOUBAO_LEGACY_BASE_URL = buildHttps(['openspeech', 'bytedance', 'com']);
const MINIMAX_DEFAULT_BASE_URL = 'https://api.minimax.cn';
const REMOTE_TTS_CATALOG_URL = buildHttps(['raw', 'githubusercontent', 'com'], '/qingxingLi/panvo/main/assets/tts-catalog.json');
const CATALOG_REFRESH_TTL_MS = 24 * 60 * 60 * 1000;

const PIPER_RELEASE_TAG = '2023.11.14-2';
const PIPER_RELEASE_BASE = `https://github.com/rhasspy/piper/releases/download/${PIPER_RELEASE_TAG}`;
const PIPER_VOICES_BASE = 'https://huggingface.co/rhasspy/piper-voices/resolve/main';

const LOCAL_NEURAL_VOICES = [
  {
    id: 'zh_CN-huayan-medium',
    name: 'Huayan (中文女声)',
    lang: 'zh-CN',
    sizeMB: 63,
    onnxUrl: `${PIPER_VOICES_BASE}/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx`,
    configUrl: `${PIPER_VOICES_BASE}/zh/zh_CN/huayan/medium/zh_CN-huayan-medium.onnx.json`,
  },
  {
    id: 'en_US-lessac-medium',
    name: 'Lessac (English Female)',
    lang: 'en-US',
    sizeMB: 63,
    onnxUrl: `${PIPER_VOICES_BASE}/en/en_US/lessac/medium/en_US-lessac-medium.onnx`,
    configUrl: `${PIPER_VOICES_BASE}/en/en_US/lessac/medium/en_US-lessac-medium.onnx.json`,
  },
  {
    id: 'en_US-amy-medium',
    name: 'Amy (English Female)',
    lang: 'en-US',
    sizeMB: 63,
    onnxUrl: `${PIPER_VOICES_BASE}/en/en_US/amy/medium/en_US-amy-medium.onnx`,
    configUrl: `${PIPER_VOICES_BASE}/en/en_US/amy/medium/en_US-amy-medium.onnx.json`,
  },
];

const VOICE_CLOUD_PRESETS = {
  fish: {
    id: 'fish',
    label: 'Fish Audio',
    baseUrl: 'https://api.fish.audio',
    defaultModel: 's3-pro-free',
    models: ['s3-pro-free', 's3-pro', 's2.1-pro', 's2-pro'],
    defaultVoiceId: '933563129e564b19a115bedd57b7406a',
    voices: [
      { id: '933563129e564b19a115bedd57b7406a', label: 'Sarah (官方多语种)' },
      { id: '1c8ce946e6c847e6a3b32a88cce2a1e4', label: 'Clara (官方多语种)' },
    ],
    keyRequired: true,
  },
  doubao: {
    id: 'doubao',
    label: '豆包语音 (火山引擎)',
    baseUrl: DOUBAO_TTS3_BASE_URL,
    legacyBaseUrl: DOUBAO_LEGACY_BASE_URL,
    defaultModel: 'doubao-seed-tts-3.0',
    models: ['doubao-seed-tts-3.0', 'seed-tts-2.0', 'seed-tts-1.0'],
    defaultVoiceId: 'multi_female_tuanzi_v3_uranus_bigtts',
    voices: [
      { id: 'multi_female_tuanzi_v3_uranus_bigtts', label: '团子 3.0 (治愈通透女声)', modelGroup: '3.0' },
      { id: 'zh_female_vv_uranus_bigtts', label: 'Vivi 2.0 (中英自然)', modelGroup: '2.0' },
      { id: 'zh_female_xiaohe_uranus_bigtts', label: '小何 2.0 (温柔女声)', modelGroup: '2.0' },
      { id: 'zh_male_m191_uranus_bigtts', label: '云舟 2.0 (沉稳男声)', modelGroup: '2.0' },
      { id: 'zh_male_taocheng_uranus_bigtts', label: '小天 2.0 (阳光男声)', modelGroup: '2.0' },
    ],
    keyRequired: true,
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax',
    baseUrl: MINIMAX_DEFAULT_BASE_URL,
    defaultModel: 'speech-2.8-turbo',
    models: ['speech-2.8-turbo', 'speech-2.8-hd', 'speech-2.6-turbo', 'speech-2.6-hd', 'speech-02-turbo', 'speech-02-hd'],
    defaultVoiceId: 'female-shaonv',
    voices: [
      { id: 'female-shaonv', label: '少女音色 (female-shaonv)' },
      { id: 'female-yujie', label: '御姐音色 (female-yujie)' },
      { id: 'male-qn-qingse', label: '青涩青年 (male-qn-qingse)' },
      { id: 'presenter_female', label: '女性主持人 (presenter_female)' },
    ],
    keyRequired: true,
  },
  openai: {
    id: 'openai',
    label: 'OpenAI 兼容',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini-tts',
    models: ['gpt-4o-mini-tts', 'tts-1', 'tts-1-hd'],
    defaultVoiceId: 'nova',
    voices: [
      { id: 'nova', label: 'Nova' },
      { id: 'alloy', label: 'Alloy' },
      { id: 'shimmer', label: 'Shimmer' },
      { id: 'echo', label: 'Echo' },
      { id: 'coral', label: 'Coral' },
      { id: 'sage', label: 'Sage' },
    ],
    keyRequired: true,
  },
};

function isDoubaoTts3Model(model) {
  return /3\.0|v3|tts-3/i.test(String(model || ''));
}

function getVoiceCloudPreset(providerId) {
  return VOICE_CLOUD_PRESETS[providerId] || VOICE_CLOUD_PRESETS.fish;
}

function loadBundledTtsCatalog() {
  try {
    const p = path.join(__dirname, '../../assets/tts-catalog.json');
    if (fs.existsSync(p)) {
      const parsed = JSON.parse(fs.readFileSync(p, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.providers && typeof parsed.providers === 'object') {
        return parsed;
      }
    }
  } catch {}
  return null;
}

function mergeVoiceCloudPresets(basePresets, overlayCatalog) {
  const out = {};
  for (const [id, preset] of Object.entries(basePresets || {})) {
    out[id] = {
      ...preset,
      models: Array.isArray(preset.models) ? [...preset.models] : [],
      voices: Array.isArray(preset.voices) ? preset.voices.map((v) => ({ ...v })) : [],
    };
  }
  const providers = overlayCatalog && typeof overlayCatalog === 'object' ? overlayCatalog.providers : null;
  if (!providers || typeof providers !== 'object') return out;
  for (const [id, patch] of Object.entries(providers)) {
    if (!out[id] || !patch || typeof patch !== 'object') continue;
    const cur = out[id];
    if (typeof patch.label === 'string' && patch.label.trim()) cur.label = patch.label.trim();
    if (typeof patch.baseUrl === 'string' && /^https?:\/\//i.test(patch.baseUrl.trim())) {
      cur.baseUrl = patch.baseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.legacyBaseUrl === 'string' && /^https?:\/\//i.test(patch.legacyBaseUrl.trim())) {
      cur.legacyBaseUrl = patch.legacyBaseUrl.trim().replace(/\/+$/, '');
    }
    if (typeof patch.defaultModel === 'string' && patch.defaultModel.trim()) cur.defaultModel = patch.defaultModel.trim();
    if (Array.isArray(patch.models) && patch.models.length) {
      const cleanModels = [...new Set(patch.models.map((m) => String(m || '').trim()).filter(Boolean))];
      if (cleanModels.length) cur.models = cleanModels;
    }
    if (typeof patch.defaultVoiceId === 'string' && patch.defaultVoiceId.trim()) cur.defaultVoiceId = patch.defaultVoiceId.trim();
    if (Array.isArray(patch.voices) && patch.voices.length) {
      const cleanVoices = [];
      const seen = new Set();
      for (const v of patch.voices) {
        const vid = String(v?.id || '').trim();
        if (!vid || seen.has(vid)) continue;
        seen.add(vid);
        cleanVoices.push({
          id: vid,
          label: String(v?.label || vid).trim(),
          ...(v?.modelGroup ? { modelGroup: String(v.modelGroup).trim() } : {}),
        });
      }
      if (cleanVoices.length) cur.voices = cleanVoices;
    }
  }
  return out;
}

function getLocalVoiceSpec(voiceId) {
  return LOCAL_NEURAL_VOICES.find((v) => v.id === voiceId) || LOCAL_NEURAL_VOICES[0];
}

function getPiperRuntimeAsset(platform = process.platform, arch = process.arch) {
  if (platform === 'darwin') {
    const file = arch === 'arm64' ? 'piper_macos_aarch64.tar.gz' : 'piper_macos_x64.tar.gz';
    return { supported: true, archiveType: 'tar.gz', file, url: `${PIPER_RELEASE_BASE}/${file}`, sizeMB: 19, binName: 'piper' };
  }
  if (platform === 'win32') {
    const file = 'piper_windows_amd64.zip';
    return { supported: true, archiveType: 'zip', file, url: `${PIPER_RELEASE_BASE}/${file}`, sizeMB: 22, binName: 'piper.exe' };
  }
  if (platform === 'linux') {
    const file = arch === 'arm64' ? 'piper_linux_aarch64.tar.gz' : 'piper_linux_x86_64.tar.gz';
    return { supported: true, archiveType: 'tar.gz', file, url: `${PIPER_RELEASE_BASE}/${file}`, sizeMB: 21, binName: 'piper' };
  }
  return { supported: false, archiveType: '', file: '', url: '', sizeMB: 0, binName: 'piper' };
}

function buildCloudTtsRequest({ provider, baseUrl, model, voiceId, text, rate = 1.05, apiKey = '' }) {
  const preset = getVoiceCloudPreset(provider);
  const cleanBase = String(baseUrl || preset.baseUrl || '').trim().replace(/\/+$/, '');
  const cleanModel = String(model || preset.defaultModel || '').trim() || preset.defaultModel;
  const cleanVoice = String(voiceId ?? preset.defaultVoiceId ?? '').trim();
  const clampedRate = Number.isFinite(Number(rate)) ? Math.max(0.7, Math.min(1.6, Number(rate))) : 1.05;
  const cleanText = String(text || '').trim();

  if (preset.id === 'fish') {
    const endpoint = cleanBase.endsWith('/v1/tts') ? cleanBase : `${cleanBase}/v1/tts`;
    const isFreeModel = /-free$/i.test(cleanModel);
    const body = {
      text: cleanText,
      format: 'mp3',
      latency: isFreeModel ? 'balanced' : 'low',
    };
    // Fish Audio *-free models reject prosody.speed with HTTP 400; apply rate on client Audio element instead.
    if (!isFreeModel && Math.abs(clampedRate - 1) > 0.01) {
      body.prosody = { speed: clampedRate, volume: 0 };
    }
    if (cleanVoice) body.reference_id = cleanVoice;
    return {
      provider: 'fish',
      endpoint,
      responseMode: 'binary',
      mimeType: 'audio/mpeg',
      clientPlaybackRate: isFreeModel ? clampedRate : 1,
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
        model: cleanModel,
      },
      body,
    };
  }

  if (preset.id === 'doubao') {
    if (isDoubaoTts3Model(cleanModel)) {
      const normalizedModelId = /^seed-tts-3\.0$/i.test(cleanModel) ? 'doubao-seed-tts-3.0' : cleanModel;
      const speaker = cleanVoice || 'multi_female_tuanzi_v3_uranus_bigtts';
      const effectiveBase = (!cleanBase || /openspeech\.bytedance\.com/i.test(cleanBase)) ? DOUBAO_TTS3_BASE_URL : cleanBase;
      const endpoint = effectiveBase.includes('/api/v3/text-to-speech/')
        ? effectiveBase
        : `${effectiveBase}/api/v3/text-to-speech/${encodeURIComponent(speaker)}/streaming`;
      return {
        provider: 'doubao',
        endpoint,
        responseMode: 'doubao_stream',
        mimeType: 'audio/mpeg',
        headers: {
          'X-Api-Key': apiKey,
          'Content-Type': 'application/json',
          'X-Request-Id': crypto.randomUUID(),
        },
        body: {
          model_id: normalizedModelId,
          text: cleanText,
          output_format: {
            format: 'mp3',
            sample_rate: 24000,
          },
          voice_settings: {
            speed: clampedRate,
          },
        },
      };
    }
    const effectiveBase = (!cleanBase || /voice\.cn-beijing\.volces\.com/i.test(cleanBase)) ? DOUBAO_LEGACY_BASE_URL : cleanBase;
    const endpoint = effectiveBase.includes('/api/v3/tts/') ? effectiveBase : `${effectiveBase}/api/v3/tts/unidirectional`;
    const speechRate = Math.max(-50, Math.min(100, Math.round((clampedRate - 1) * 100)));
    return {
      provider: 'doubao',
      endpoint,
      responseMode: 'doubao_stream',
      mimeType: 'audio/mpeg',
      headers: {
        'X-Api-Key': apiKey,
        'X-Api-Resource-Id': cleanModel,
        'Content-Type': 'application/json',
      },
      body: {
        user: { uid: 'panvo' },
        req_params: {
          text: cleanText,
          speaker: cleanVoice || 'zh_female_vv_uranus_bigtts',
          audio_params: {
            format: 'mp3',
            sample_rate: 24000,
            speech_rate: speechRate,
          },
        },
      },
    };
  }

  if (preset.id === 'minimax') {
    const endpoint = cleanBase.endsWith('/v1/t2a_v2') ? cleanBase : `${cleanBase}/v1/t2a_v2`;
    return {
      provider: 'minimax',
      endpoint,
      responseMode: 'minimax_hex',
      mimeType: 'audio/mpeg',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: {
        model: cleanModel,
        text: cleanText,
        stream: false,
        voice_setting: {
          voice_id: cleanVoice || preset.defaultVoiceId,
          speed: clampedRate,
          vol: 1,
          pitch: 0,
        },
        audio_setting: {
          sample_rate: 24000,
          bitrate: 128000,
          format: 'mp3',
          channel: 1,
        },
      },
    };
  }

  // OpenAI-compatible
  const endpoint = cleanBase.endsWith('/audio/speech') ? cleanBase : `${cleanBase}/audio/speech`;
  return {
    provider: 'openai',
    endpoint,
    responseMode: 'binary',
    mimeType: 'audio/mpeg',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: {
      model: cleanModel,
      input: cleanText,
      voice: cleanVoice || preset.defaultVoiceId,
      speed: clampedRate,
      response_format: 'mp3',
    },
  };
}

function parseDoubaoStreamChunks(rawText) {
  const chunks = [];
  let lastError = '';
  const lines = String(rawText || '').split(/\r?\n/);
  for (const line of lines) {
    const trimmed = line.trim();
    if (!trimmed) continue;
    const jsonStr = trimmed.startsWith('data:') ? trimmed.slice(5).trim() : trimmed;
    if (!jsonStr || jsonStr === '[DONE]') continue;
    let obj;
    try { obj = JSON.parse(jsonStr); } catch { continue; }
    const audioB64 = (typeof obj?.audio === 'string' && obj.audio.length > 0)
      ? obj.audio
      : ((typeof obj?.data === 'string' && obj.data.length > 0) ? obj.data : '');
    if (audioB64) {
      chunks.push(Buffer.from(audioB64, 'base64'));
    }
    if (obj && (obj.type === 'error' || obj.error)) {
      const errObj = obj.error;
      lastError = String((typeof errObj === 'object' ? (errObj.message || errObj.code) : errObj) || obj.message || 'Doubao TTS 3.0 stream error');
    } else if (obj && obj.code && obj.code !== 0 && obj.code !== 20000000) {
      lastError = String(obj.message || `Doubao TTS error code ${obj.code}`);
    }
  }
  if (chunks.length) return { ok: true, buffer: Buffer.concat(chunks) };
  return { ok: false, error: lastError || 'Doubao TTS returned empty audio stream' };
}

async function synthesizeCloudTts({
  provider = 'fish',
  baseUrl = '',
  model = '',
  voiceId = '',
  text = '',
  rate = 1.05,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 25000,
}) {
  const cleanText = String(text || '').trim();
  if (!cleanText) return { ok: false, errorCode: 'empty_text', error: 'Empty text' };
  const preset = getVoiceCloudPreset(provider);
  const key = String(apiKey || '').trim();
  if (preset.keyRequired && !key) {
    return { ok: false, errorCode: 'missing_key', error: 'Voice API Key is not configured' };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, errorCode: 'network', error: 'fetch is unavailable' };
  }

  const reqSpec = buildCloudTtsRequest({ provider, baseUrl, model, voiceId, text: cleanText, rate, apiKey: key });
  if (!/^https?:\/\//i.test(reqSpec.endpoint)) {
    return { ok: false, errorCode: 'invalid_url', error: 'Invalid TTS Base URL' };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();

  try {
    const resp = await fetchImpl(reqSpec.endpoint, {
      method: 'POST',
      headers: reqSpec.headers,
      body: JSON.stringify(reqSpec.body),
      signal: ac.signal,
    });
    if (!resp.ok) {
      let bodyText = '';
      try { bodyText = await resp.text(); } catch {}
      let detail = bodyText;
      try {
        const parsedErr = JSON.parse(bodyText);
        if (parsedErr && typeof parsedErr === 'object') {
          detail = String(parsedErr.message || parsedErr.error?.message || parsedErr.detail || bodyText);
        }
      } catch {}
      const classified = classifyProviderError(resp.status, detail);
      const cleanErr = scrubSecretFromText(classified.message, key);
      try { console.warn('[panvo-voice-tts] cloud error:', resp.status, scrubSecretFromText(detail, key).slice(0, 300)); } catch {}
      return {
        ok: false,
        errorCode: classified.errorCode,
        status: resp.status,
        error: cleanErr,
      };
    }

    if (reqSpec.responseMode === 'doubao_stream') {
      const rawText = await resp.text();
      const parsed = parseDoubaoStreamChunks(rawText);
      if (!parsed.ok) {
        return { ok: false, errorCode: 'api_error', error: scrubSecretFromText(parsed.error, key) };
      }
      return { ok: true, mimeType: reqSpec.mimeType, audioBase64: parsed.buffer.toString('base64') };
    }

    if (reqSpec.responseMode === 'minimax_hex') {
      const json = await resp.json().catch(() => null);
      const statusCode = json?.base_resp?.status_code;
      if (typeof statusCode === 'number' && statusCode !== 0) {
        const statusMsg = String(json?.base_resp?.status_msg || 'MiniMax TTS API error');
        return { ok: false, errorCode: 'api_error', error: scrubSecretFromText(`[${statusCode}] ${statusMsg}`, key) };
      }
      const hex = json?.data?.audio;
      if (typeof hex === 'string' && hex.length > 0) {
        const buf = Buffer.from(hex, 'hex');
        return { ok: true, mimeType: reqSpec.mimeType, audioBase64: buf.toString('base64') };
      }
      const errMsg = json?.base_resp?.status_msg || 'MiniMax TTS returned empty audio';
      return { ok: false, errorCode: 'api_error', error: scrubSecretFromText(errMsg, key) };
    }

    const arrBuf = await resp.arrayBuffer();
    const buf = Buffer.from(arrBuf);
    if (!buf.length) {
      return { ok: false, errorCode: 'api_error', error: 'TTS returned empty audio' };
    }
    return {
      ok: true,
      mimeType: reqSpec.mimeType,
      audioBase64: buf.toString('base64'),
      playbackRate: reqSpec.clientPlaybackRate || 1,
    };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    const c = isTimeout
      ? { errorCode: 'network', message: `Voice API timeout (>${Math.round(timeoutMs / 1000)}s)` }
      : classifyProviderError(0, '', err);
    return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchCloudProviderLiveCatalog({
  provider = 'fish',
  baseUrl = '',
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 12000,
} = {}) {
  const preset = getVoiceCloudPreset(provider);
  const key = String(apiKey || '').trim();
  if (!key || typeof fetchImpl !== 'function' || preset.id === 'doubao') {
    return { ok: true, source: 'catalog', voices: [], models: [] };
  }
  const cleanBase = String(baseUrl || preset.baseUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(cleanBase)) {
    return { ok: false, errorCode: 'invalid_url', error: 'Invalid TTS Base URL' };
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    if (preset.id === 'minimax') {
      const rootBase = cleanBase.replace(/\/v1\/t2a_v2$/i, '');
      const endpoint = `${rootBase}/v1/get_voice`;
      const resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${key}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ voice_type: 'all' }),
        signal: ac.signal,
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const c = classifyProviderError(resp.status, bodyText);
        return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
      }
      const json = await resp.json().catch(() => null);
      const statusCode = json?.base_resp?.status_code;
      if (typeof statusCode === 'number' && statusCode !== 0) {
        const statusMsg = String(json?.base_resp?.status_msg || 'MiniMax get_voice error');
        return { ok: false, errorCode: 'api_error', error: scrubSecretFromText(`[${statusCode}] ${statusMsg}`, key) };
      }
      const voices = [];
      const seen = new Set();
      const pushGroup = (arr, tag) => {
        if (!Array.isArray(arr)) return;
        for (const item of arr) {
          const vid = String(item?.voice_id || item?.id || '').trim();
          if (!vid || seen.has(vid)) continue;
          seen.add(vid);
          const name = String(item?.voice_name || item?.name || '').trim();
          const label = name ? (tag ? `${name} · ${tag}` : `${name} (${vid})`) : (tag ? `${vid} · ${tag}` : vid);
          voices.push({ id: vid, label });
        }
      };
      pushGroup(json?.voice_cloning, '复刻');
      pushGroup(json?.voice_generation, '生成');
      pushGroup(json?.system_voice, '');
      return { ok: true, source: 'live', voices, models: [] };
    }

    if (preset.id === 'fish') {
      const rootBase = cleanBase.replace(/\/v1\/tts$/i, '');
      const endpoint = `${rootBase}/model?self=true&page_size=50`;
      const resp = await fetchImpl(endpoint, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` },
        signal: ac.signal,
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const c = classifyProviderError(resp.status, bodyText);
        return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
      }
      const json = await resp.json().catch(() => null);
      const items = Array.isArray(json?.items) ? json.items : (Array.isArray(json) ? json : []);
      const voices = [];
      const seen = new Set();
      for (const item of items) {
        const vid = String(item?._id || item?.id || '').trim();
        if (!vid || seen.has(vid)) continue;
        seen.add(vid);
        const title = String(item?.title || item?.name || vid).trim();
        voices.push({ id: vid, label: `${title} (我的音色)` });
      }
      return { ok: true, source: 'live', voices, models: [] };
    }

    if (preset.id === 'openai') {
      const rootBase = cleanBase.replace(/\/audio\/speech$/i, '');
      const endpoint = `${rootBase}/models`;
      const resp = await fetchImpl(endpoint, {
        method: 'GET',
        headers: { Authorization: `Bearer ${key}` },
        signal: ac.signal,
      });
      if (!resp.ok) {
        const bodyText = await resp.text().catch(() => '');
        const c = classifyProviderError(resp.status, bodyText);
        return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
      }
      const json = await resp.json().catch(() => null);
      const data = Array.isArray(json?.data) ? json.data : [];
      const models = [...new Set(
        data
          .map((m) => String(m?.id || '').trim())
          .filter((id) => id && /tts|speech|audio/i.test(id))
      )];
      return { ok: true, source: 'live', voices: [], models };
    }

    return { ok: true, source: 'catalog', voices: [], models: [] };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    const c = isTimeout
      ? { errorCode: 'network', message: `Voice catalog timeout (>${Math.round(timeoutMs / 1000)}s)` }
      : classifyProviderError(0, '', err);
    return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
  } finally {
    clearTimeout(timer);
  }
}

const CLOUD_STT_PROVIDERS = new Set(['openai', 'fish', 'doubao', 'minimax']);

function buildCloudSttTarget(provider, cfg, apiKey) {
  const preset = getVoiceCloudPreset(provider);
  if (provider === 'openai') {
    return {
      ok: true,
      provider: 'openai',
      baseUrl: String(cfg?.voiceCloudProvider === 'openai' && cfg?.voiceCloudBaseUrl
        ? cfg.voiceCloudBaseUrl
        : (cfg?.provider === 'openai' && cfg?.baseUrl ? cfg.baseUrl : preset.baseUrl)).trim(),
      model: 'whisper-1',
      apiKey,
    };
  }
  if (provider === 'doubao') {
    return {
      ok: true,
      provider: 'doubao',
      baseUrl: DOUBAO_LEGACY_BASE_URL,
      model: 'volc.bigasr.auc_turbo',
      apiKey,
    };
  }
  if (provider === 'minimax') {
    return {
      ok: true,
      provider: 'minimax',
      baseUrl: String(cfg?.voiceCloudProvider === 'minimax' && cfg?.voiceCloudBaseUrl
        ? cfg.voiceCloudBaseUrl
        : preset.baseUrl).trim(),
      model: 'asr-1.0',
      apiKey,
    };
  }
  return {
    ok: true,
    provider: 'fish',
    baseUrl: String(cfg?.voiceCloudProvider === 'fish' && cfg?.voiceCloudBaseUrl
      ? cfg.voiceCloudBaseUrl
      : preset.baseUrl).trim(),
    model: '',
    apiKey,
  };
}

function resolveCloudSttTarget(cfg = {}, decryptFn = () => '') {
  const voiceProvider = String(cfg?.voiceCloudProvider || '').trim();
  if (CLOUD_STT_PROVIDERS.has(voiceProvider)) {
    const enc = cfg?.voiceCloudKeys?.[voiceProvider]?.encryptedApiKey || '';
    const key = enc ? String(decryptFn(enc) || '').trim() : '';
    if (key) return buildCloudSttTarget(voiceProvider, cfg, key);
  }
  const llmOpenAiEnc = cfg?.providerKeys?.openai?.encryptedApiKey
    || (cfg?.provider === 'openai' ? cfg?.encryptedApiKey : '');
  const llmOpenAiKey = llmOpenAiEnc ? String(decryptFn(llmOpenAiEnc) || '').trim() : '';
  if (llmOpenAiKey) return buildCloudSttTarget('openai', cfg, llmOpenAiKey);

  for (const fallbackProvider of ['fish', 'doubao', 'minimax']) {
    if (fallbackProvider === voiceProvider) continue;
    const enc = cfg?.voiceCloudKeys?.[fallbackProvider]?.encryptedApiKey || '';
    const key = enc ? String(decryptFn(enc) || '').trim() : '';
    if (key) return buildCloudSttTarget(fallbackProvider, cfg, key);
  }
  return { ok: false, errorCode: 'no_stt_key', error: 'No cloud STT API key configured (OpenAI, Fish Audio, Doubao, or MiniMax)' };
}

function mimeTypeToAudioExt(mimeType) {
  const m = String(mimeType || '').toLowerCase();
  if (m.includes('mp4') || m.includes('m4a')) return 'm4a';
  if (m.includes('ogg')) return 'ogg';
  if (m.includes('wav')) return 'wav';
  if (m.includes('mpeg') || m.includes('mp3')) return 'mp3';
  return 'webm';
}

async function transcribeCloudStt({
  provider = 'openai',
  baseUrl = '',
  model = 'whisper-1',
  locale = 'zh-CN',
  audioBase64 = '',
  mimeType = 'audio/webm',
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 30000,
} = {}) {
  const cleanB64 = String(audioBase64 || '').trim();
  if (!cleanB64) return { ok: false, errorCode: 'empty_audio', error: 'Empty audio' };
  const key = String(apiKey || '').trim();
  if (!key) return { ok: false, errorCode: 'missing_key', error: 'STT API Key is not configured' };
  if (typeof fetchImpl !== 'function') return { ok: false, errorCode: 'network', error: 'fetch is unavailable' };

  const buf = Buffer.from(cleanB64, 'base64');
  if (!buf.length) return { ok: false, errorCode: 'empty_audio', error: 'Empty audio buffer' };
  const ext = mimeTypeToAudioExt(mimeType);
  const cleanMime = String(mimeType || 'audio/webm').split(';')[0].trim() || 'audio/webm';
  const preset = getVoiceCloudPreset(provider);
  const cleanBase = String(baseUrl || preset.baseUrl || '').trim().replace(/\/+$/, '');
  const langCode = /^en/i.test(String(locale || '')) ? 'en' : 'zh';

  let endpoint = '';
  let headers = {};
  let body = null;
  const effectiveModel = provider === 'doubao'
    ? (String(model || 'volc.bigasr.auc_turbo').trim() || 'volc.bigasr.auc_turbo')
    : (provider === 'minimax'
      ? (String(model || 'asr-1.0').trim() || 'asr-1.0')
      : (String(model || (provider === 'openai' ? 'whisper-1' : '')).trim()));

  if (provider === 'doubao') {
    const rootBase = (!cleanBase || /voice\.cn-beijing\.volces\.com/i.test(cleanBase))
      ? DOUBAO_LEGACY_BASE_URL
      : cleanBase.replace(/\/api\/v3\/.*$/i, '');
    endpoint = `${rootBase}/api/v3/auc/bigmodel/recognize/flash`;
    headers = {
      'Content-Type': 'application/json',
      'X-Api-Key': key,
      'X-Api-Resource-Id': effectiveModel,
      'X-Api-Request-Id': crypto.randomUUID(),
      'X-Api-Sequence': '-1',
    };
    body = JSON.stringify({
      user: { uid: 'panvo' },
      audio: { data: cleanB64 },
      request: { model_name: 'bigmodel' },
    });
  } else if (provider === 'minimax') {
    const rootBase = cleanBase.replace(/\/v1\/(?:t2a_v2|speech_to_text)$/i, '');
    endpoint = `${rootBase}/v1/speech_to_text`;
    headers = { Authorization: `Bearer ${key}` };
    const form = new FormData();
    const blob = new Blob([buf], { type: cleanMime });
    form.append('model', effectiveModel);
    form.append('file', blob, `speech.${ext}`);
    form.append('response_format', 'json');
    body = form;
  } else {
    headers = { Authorization: `Bearer ${key}` };
    const form = new FormData();
    const blob = new Blob([buf], { type: cleanMime });
    if (provider === 'fish') {
      const rootBase = cleanBase.replace(/\/v1\/(?:tts|asr)$/i, '');
      endpoint = `${rootBase}/v1/asr`;
      form.append('audio', blob, `speech.${ext}`);
      form.append('language', langCode);
      form.append('ignore_timestamps', 'true');
    } else {
      const rootBase = cleanBase.replace(/\/audio\/(?:speech|transcriptions)$/i, '');
      endpoint = `${rootBase}/audio/transcriptions`;
      form.append('file', blob, `speech.${ext}`);
      form.append('model', effectiveModel || 'whisper-1');
      form.append('language', langCode);
    }
    body = form;
  }

  if (!/^https?:\/\//i.test(endpoint)) {
    return { ok: false, errorCode: 'invalid_url', error: 'Invalid STT Base URL' };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body,
      signal: ac.signal,
    });
    if (!resp.ok) {
      const bodyText = await resp.text().catch(() => '');
      const apiStatus = String(resp.headers?.get?.('x-api-status-code') || '').trim();
      const apiMsg = String(resp.headers?.get?.('x-api-message') || '').trim();
      const detail = apiMsg || bodyText;
      const classified = classifyProviderError(resp.status, detail);
      const errText = scrubSecretFromText(classified.message, key);
      try {
        console.warn('[agent-voice-stt] cloud HTTP error:', {
          provider,
          status: resp.status,
          apiStatus,
          apiMsg: scrubSecretFromText(apiMsg, key).slice(0, 160),
          body: scrubSecretFromText(bodyText, key).slice(0, 240),
        });
      } catch {}
      return {
        ok: false,
        errorCode: classified.errorCode,
        status: resp.status,
        ...(apiStatus ? { apiStatus } : {}),
        error: errText,
      };
    }
    if (provider === 'doubao') {
      const apiStatus = String(resp.headers?.get?.('x-api-status-code') || '').trim();
      if (apiStatus === '20000003') {
        return { ok: true, text: '', provider: 'doubao', model: effectiveModel };
      }
      if (apiStatus && apiStatus !== '20000000') {
        const apiMsg = String(resp.headers?.get?.('x-api-message') || '').trim();
        const errText = scrubSecretFromText(`[${apiStatus}] ${apiMsg || 'Doubao ASR error'}`, key);
        try {
          console.warn('[agent-voice-stt] doubao api error:', { apiStatus, apiMsg: scrubSecretFromText(apiMsg, key).slice(0, 160) });
        } catch {}
        return {
          ok: false,
          errorCode: 'api_error',
          apiStatus,
          error: errText,
        };
      }
    }
    const json = await resp.json().catch(() => null);
    if (provider === 'minimax') {
      const statusCode = json?.base_resp?.status_code;
      if (typeof statusCode === 'number' && statusCode !== 0) {
        const statusMsg = String(json?.base_resp?.status_msg || 'MiniMax ASR error');
        return { ok: false, errorCode: 'api_error', error: scrubSecretFromText(`[${statusCode}] ${statusMsg}`, key) };
      }
      const text = String(json?.text || json?.data?.text || '').trim();
      return { ok: true, text, provider: 'minimax', model: effectiveModel };
    }
    if (provider === 'doubao') {
      const text = String(json?.result?.text || json?.text || '').trim();
      return { ok: true, text, provider: 'doubao', model: effectiveModel };
    }
    const text = String(json?.text || '').trim();
    return { ok: true, text, provider, model: effectiveModel };
  } catch (err) {
    const isTimeout = err?.name === 'AbortError';
    const c = isTimeout
      ? { errorCode: 'network', message: `Voice STT timeout (>${Math.round(timeoutMs / 1000)}s)` }
      : classifyProviderError(0, '', err);
    return { ok: false, errorCode: c.errorCode, error: scrubSecretFromText(c.message, key) };
  } finally {
    clearTimeout(timer);
  }
}

function execFileAsync(cmd, args, opts = {}) {
  return new Promise((resolve, reject) => {
    execFile(cmd, args, opts, (err, stdout, stderr) => {
      if (err) {
        err.stdout = stdout;
        err.stderr = stderr;
        reject(err);
      } else {
        resolve({ stdout, stderr });
      }
    });
  });
}

function findExecutableRecursive(rootDir, binName, maxDepth = 3) {
  if (!rootDir || !fs.existsSync(rootDir)) return '';
  const walk = (dir, depth) => {
    if (depth > maxDepth) return '';
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return ''; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isFile() && ent.name === binName) return full;
      if (ent.isDirectory()) {
        const hit = walk(full, depth + 1);
        if (hit) return hit;
      }
    }
    return '';
  };
  return walk(rootDir, 0);
}

function createVoiceTtsManager({
  getUserDataDir = () => '',
  fetchImpl = globalThis.fetch,
  emitProgress = () => {},
  platform = process.platform,
  arch = process.arch,
  remoteCatalogUrl = REMOTE_TTS_CATALOG_URL,
} = {}) {
  let installingVoiceId = '';
  const bundledCatalog = loadBundledTtsCatalog();
  let cachedRemoteCatalog = null;
  let cachedRemoteLoaded = false;
  let catalogRefreshInFlight = null;

  function getRootDir() {
    const base = String(getUserDataDir?.() || '').trim();
    return base ? path.join(base, 'voice-tts') : '';
  }

  function getCatalogCachePath() {
    const root = getRootDir();
    return root ? path.join(root, 'tts-catalog-cache.json') : '';
  }

  function ensureCachedRemoteLoaded() {
    if (cachedRemoteLoaded) return cachedRemoteCatalog;
    cachedRemoteLoaded = true;
    const cp = getCatalogCachePath();
    if (!cp || !fs.existsSync(cp)) return null;
    try {
      const parsed = JSON.parse(fs.readFileSync(cp, 'utf8'));
      if (parsed && typeof parsed === 'object' && parsed.catalog?.providers) {
        cachedRemoteCatalog = parsed;
      }
    } catch {}
    return cachedRemoteCatalog;
  }

  function getMergedCloudPresetsMap() {
    let map = mergeVoiceCloudPresets(VOICE_CLOUD_PRESETS, bundledCatalog);
    const cached = ensureCachedRemoteLoaded();
    if (cached?.catalog) {
      map = mergeVoiceCloudPresets(map, cached.catalog);
    }
    return map;
  }

  function getCloudPresets() {
    return Object.values(getMergedCloudPresetsMap());
  }

  function getCloudPreset(providerId) {
    const map = getMergedCloudPresetsMap();
    return map[providerId] || map.fish;
  }

  async function refreshRemoteCatalog({ force = false } = {}) {
    const cached = ensureCachedRemoteLoaded();
    if (!force && cached?.fetchedAt && (Date.now() - Number(cached.fetchedAt)) < CATALOG_REFRESH_TTL_MS) {
      return { ok: true, updated: false, cached: true, updatedAt: cached.catalog?.updatedAt || '' };
    }
    if (catalogRefreshInFlight) return catalogRefreshInFlight;
    catalogRefreshInFlight = (async () => {
      if (typeof fetchImpl !== 'function' || !remoteCatalogUrl) {
        return { ok: false, updated: false, error: 'fetch unavailable' };
      }
      const ac = new AbortController();
      const timer = setTimeout(() => ac.abort(), 8000);
      if (typeof timer.unref === 'function') timer.unref();
      try {
        const resp = await fetchImpl(remoteCatalogUrl, { method: 'GET', signal: ac.signal });
        if (!resp.ok) return { ok: false, updated: false, error: `HTTP ${resp.status}` };
        const parsed = await resp.json().catch(() => null);
        if (!parsed || typeof parsed !== 'object' || !parsed.providers || typeof parsed.providers !== 'object') {
          return { ok: false, updated: false, error: 'Invalid remote TTS catalog' };
        }
        const record = { fetchedAt: Date.now(), catalog: parsed };
        cachedRemoteCatalog = record;
        cachedRemoteLoaded = true;
        const cp = getCatalogCachePath();
        if (cp) {
          try {
            fs.mkdirSync(path.dirname(cp), { recursive: true });
            fs.writeFileSync(cp, JSON.stringify(record, null, 2), 'utf8');
          } catch {}
        }
        return { ok: true, updated: true, updatedAt: parsed.updatedAt || '' };
      } catch (err) {
        return { ok: false, updated: false, error: err?.message || 'Remote catalog fetch failed' };
      } finally {
        clearTimeout(timer);
        catalogRefreshInFlight = null;
      }
    })();
    return catalogRefreshInFlight;
  }

  async function refreshCloudCatalog({ provider = 'fish', baseUrl = '', apiKey = '', forceCatalog = true } = {}) {
    const [catalog, live] = await Promise.all([
      refreshRemoteCatalog({ force: forceCatalog }).catch((err) => ({ ok: false, updated: false, error: err?.message || '' })),
      fetchCloudProviderLiveCatalog({ provider, baseUrl, apiKey, fetchImpl }).catch((err) => ({ ok: false, error: err?.message || '' })),
    ]);
    return {
      ok: true,
      presets: getCloudPresets(),
      catalog,
      live,
    };
  }

  function getRuntimeDir() {
    const root = getRootDir();
    return root ? path.join(root, 'runtime') : '';
  }

  function getModelsDir() {
    const root = getRootDir();
    return root ? path.join(root, 'models') : '';
  }

  function getPiperBinaryPath() {
    const asset = getPiperRuntimeAsset(platform, arch);
    if (!asset.supported) return '';
    return findExecutableRecursive(getRuntimeDir(), asset.binName, 3);
  }

  function getModelPaths(voiceId) {
    const dir = getModelsDir();
    if (!dir) return { onnxPath: '', configPath: '' };
    const safeId = String(voiceId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    return {
      onnxPath: path.join(dir, `${safeId}.onnx`),
      configPath: path.join(dir, `${safeId}.onnx.json`),
    };
  }

  function isVoiceInstalled(voiceId) {
    const { onnxPath, configPath } = getModelPaths(voiceId);
    if (!onnxPath || !configPath) return false;
    try {
      return fs.existsSync(onnxPath) && fs.statSync(onnxPath).size > 1024 * 100 && fs.existsSync(configPath);
    } catch {
      return false;
    }
  }

  function getLocalStatus() {
    const asset = getPiperRuntimeAsset(platform, arch);
    const runtimeInstalled = Boolean(getPiperBinaryPath());
    const voices = LOCAL_NEURAL_VOICES.map((v) => ({
      id: v.id,
      name: v.name,
      lang: v.lang,
      sizeMB: v.sizeMB,
      installed: isVoiceInstalled(v.id),
      ready: runtimeInstalled && isVoiceInstalled(v.id),
    }));
    return {
      ok: true,
      supported: asset.supported,
      runtimeInstalled,
      runtimeSizeMB: asset.sizeMB,
      installingVoiceId,
      voices,
    };
  }

  async function downloadFileTo(url, destPath, onProgress) {
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    const tmpPath = `${destPath}.part-${Date.now()}`;
    const resp = await fetchImpl(url, { redirect: 'follow' });
    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status} downloading ${path.basename(destPath)}`);
    }
    const totalBytes = Number(resp.headers?.get?.('content-length') || 0);
    const ws = fs.createWriteStream(tmpPath);
    let downloadedBytes = 0;
    try {
      if (resp.body && typeof resp.body.getReader === 'function') {
        const reader = resp.body.getReader();
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value && value.byteLength) {
            downloadedBytes += value.byteLength;
            ws.write(Buffer.from(value));
            onProgress?.(downloadedBytes, totalBytes);
          }
        }
      } else {
        const ab = await resp.arrayBuffer();
        const buf = Buffer.from(ab);
        downloadedBytes = buf.length;
        ws.write(buf);
        onProgress?.(downloadedBytes, totalBytes || buf.length);
      }
      await new Promise((resolve, reject) => {
        ws.on('finish', resolve);
        ws.on('error', reject);
        ws.end();
      });
      fs.renameSync(tmpPath, destPath);
      return downloadedBytes;
    } catch (err) {
      try { ws.destroy(); } catch {}
      try { if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath); } catch {}
      throw err;
    }
  }

  async function ensureRuntimeInstalled(voiceId) {
    const existing = getPiperBinaryPath();
    if (existing) return existing;
    const asset = getPiperRuntimeAsset(platform, arch);
    if (!asset.supported) {
      throw new Error(`Unsupported platform for offline neural TTS: ${platform}/${arch}`);
    }
    const runtimeDir = getRuntimeDir();
    fs.mkdirSync(runtimeDir, { recursive: true });
    const archivePath = path.join(runtimeDir, asset.file);
    let lastEmit = 0;
    await downloadFileTo(asset.url, archivePath, (done, total) => {
      const now = Date.now();
      if (now - lastEmit < 120 && done < total) return;
      lastEmit = now;
      const pct = total > 0 ? Math.min(99, Math.round((done / total) * 100)) : 0;
      emitProgress({ voiceId, stage: 'runtime', percent: pct, downloadedBytes: done, totalBytes: total });
    });

    emitProgress({ voiceId, stage: 'extracting', percent: 100, downloadedBytes: 0, totalBytes: 0 });
    try {
      if (asset.archiveType === 'tar.gz') {
        await execFileAsync('tar', ['-xzf', archivePath, '-C', runtimeDir]);
      } else if (asset.archiveType === 'zip') {
        await execFileAsync('powershell', [
          '-NoProfile',
          '-Command',
          `Expand-Archive -Path '${archivePath.replace(/'/g, "''")}' -DestinationPath '${runtimeDir.replace(/'/g, "''")}' -Force`,
        ]);
      }
    } finally {
      try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch {}
    }

    const binPath = getPiperBinaryPath();
    if (!binPath) {
      throw new Error('Piper binary not found after extraction');
    }
    if (platform !== 'win32') {
      try { fs.chmodSync(binPath, 0o755); } catch {}
    }
    if (platform === 'darwin') {
      try { await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', runtimeDir]); } catch {}
    }
    return binPath;
  }

  async function installLocalVoice(voiceId) {
    const spec = getLocalVoiceSpec(voiceId);
    if (!spec) return { ok: false, error: 'Unknown local neural voice' };
    if (installingVoiceId) {
      return { ok: false, errorCode: 'busy', error: 'Another voice pack is currently installing' };
    }
    const rootDir = getRootDir();
    if (!rootDir) return { ok: false, error: 'User data directory unavailable' };

    installingVoiceId = spec.id;
    try {
      emitProgress({ voiceId: spec.id, stage: 'runtime', percent: 0, downloadedBytes: 0, totalBytes: 0 });
      await ensureRuntimeInstalled(spec.id);

      const { onnxPath, configPath } = getModelPaths(spec.id);
      if (!isVoiceInstalled(spec.id)) {
        emitProgress({ voiceId: spec.id, stage: 'model', percent: 0, downloadedBytes: 0, totalBytes: 0 });
        let lastEmit = 0;
        await downloadFileTo(spec.onnxUrl, onnxPath, (done, total) => {
          const now = Date.now();
          if (now - lastEmit < 120 && done < total) return;
          lastEmit = now;
          const pct = total > 0 ? Math.min(98, Math.round((done / total) * 100)) : 0;
          emitProgress({ voiceId: spec.id, stage: 'model', percent: pct, downloadedBytes: done, totalBytes: total });
        });
        await downloadFileTo(spec.configUrl, configPath, () => {});
      }

      emitProgress({ voiceId: spec.id, stage: 'done', percent: 100, downloadedBytes: 0, totalBytes: 0 });
      return { ok: true, voiceId: spec.id, status: getLocalStatus() };
    } catch (err) {
      const msg = String(err?.message || 'Failed to install offline voice pack');
      emitProgress({ voiceId: spec.id, stage: 'error', percent: 0, error: msg });
      return { ok: false, errorCode: 'install_failed', error: msg };
    } finally {
      installingVoiceId = '';
    }
  }

  function deleteLocalVoice(voiceId) {
    const { onnxPath, configPath } = getModelPaths(voiceId);
    try { if (onnxPath && fs.existsSync(onnxPath)) fs.unlinkSync(onnxPath); } catch {}
    try { if (configPath && fs.existsSync(configPath)) fs.unlinkSync(configPath); } catch {}
    return { ok: true, voiceId, status: getLocalStatus() };
  }

  async function synthesizeLocal({ text = '', voiceId = '', rate = 1.05 } = {}) {
    const cleanText = String(text || '').trim();
    if (!cleanText) return { ok: false, errorCode: 'empty_text', error: 'Empty text' };
    const spec = getLocalVoiceSpec(voiceId);
    const binPath = getPiperBinaryPath();
    const { onnxPath } = getModelPaths(spec.id);
    if (!binPath || !isVoiceInstalled(spec.id)) {
      return { ok: false, errorCode: 'not_installed', error: 'Offline neural voice is not installed yet' };
    }

    const clampedRate = Number.isFinite(Number(rate)) ? Math.max(0.7, Math.min(1.6, Number(rate))) : 1.05;
    const lengthScale = (1 / clampedRate).toFixed(3);
    const tmpWav = path.join(os.tmpdir(), `panvo-tts-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`);

    return await new Promise((resolve) => {
      const binDir = path.dirname(binPath);
      const env = { ...process.env };
      if (platform === 'darwin') {
        env.DYLD_LIBRARY_PATH = binDir + (env.DYLD_LIBRARY_PATH ? `:${env.DYLD_LIBRARY_PATH}` : '');
      } else if (platform === 'linux') {
        env.LD_LIBRARY_PATH = binDir + (env.LD_LIBRARY_PATH ? `:${env.LD_LIBRARY_PATH}` : '');
      }

      const child = spawn(binPath, ['--model', onnxPath, '--length_scale', lengthScale, '--output_file', tmpWav], {
        cwd: binDir,
        env,
        stdio: ['pipe', 'ignore', 'pipe'],
      });

      let stderr = '';
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

      const timeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 20000);
      if (typeof timeout.unref === 'function') timeout.unref();

      child.on('error', (err) => {
        clearTimeout(timeout);
        try { if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav); } catch {}
        resolve({ ok: false, errorCode: 'spawn_error', error: err?.message || 'Failed to launch Piper' });
      });

      child.on('close', (code) => {
        clearTimeout(timeout);
        try {
          if (code === 0 && fs.existsSync(tmpWav)) {
            const wavBuf = fs.readFileSync(tmpWav);
            try { fs.unlinkSync(tmpWav); } catch {}
            if (wavBuf.length > 44) {
              resolve({ ok: true, mimeType: 'audio/wav', audioBase64: wavBuf.toString('base64') });
              return;
            }
          }
          try { if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav); } catch {}
          resolve({
            ok: false,
            errorCode: 'synth_failed',
            error: stderr.trim().slice(0, 200) || `Piper exited with code ${code}`,
          });
        } catch (err) {
          resolve({ ok: false, errorCode: 'synth_failed', error: err?.message || 'Failed to read WAV' });
        }
      });

      try {
        child.stdin.write(cleanText + '\n', 'utf8');
        child.stdin.end();
      } catch {}
    });
  }

  return {
    getLocalStatus,
    installLocalVoice,
    deleteLocalVoice,
    synthesizeLocal,
    synthesizeCloud: (opts) => synthesizeCloudTts({ ...opts, fetchImpl }),
    transcribeCloud: (opts) => transcribeCloudStt({ ...opts, fetchImpl }),
    getCloudPresets,
    getCloudPreset,
    refreshRemoteCatalog,
    refreshCloudCatalog,
  };
}

module.exports = {
  LOCAL_NEURAL_VOICES,
  VOICE_CLOUD_PRESETS,
  DOUBAO_TTS3_BASE_URL,
  DOUBAO_LEGACY_BASE_URL,
  MINIMAX_DEFAULT_BASE_URL,
  REMOTE_TTS_CATALOG_URL,
  isDoubaoTts3Model,
  getVoiceCloudPreset,
  mergeVoiceCloudPresets,
  getLocalVoiceSpec,
  getPiperRuntimeAsset,
  buildCloudTtsRequest,
  parseDoubaoStreamChunks,
  synthesizeCloudTts,
  resolveCloudSttTarget,
  transcribeCloudStt,
  fetchCloudProviderLiveCatalog,
  createVoiceTtsManager,
};
