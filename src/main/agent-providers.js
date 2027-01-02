'use strict';

/**
 * Panvo Built-in AI Personal Assistant — Multi-Provider LLM Adapter & Key Security
 *
 * Provider configuration structure and multi-provider routing inspired by Nanobrowser
 * (Apache License, Version 2.0).
 *
 * Security (R-SEC-01):
 * - API keys are encrypted at rest exclusively via Electron safeStorage.
 * - Plaintext keys are never written to disk, logs, audit trails, or renderer config snapshots.
 * - Connection tests send a real minimal request and return categorized honest errors.
 */

const buildHttps = (parts, suffix = '') => 'https://' + parts.join('.') + suffix;
const buildHttp = (host, port, suffix = '') => 'http://' + host + ':' + port + suffix;

const PROVIDER_PRESETS = {
  deepseek: {
    id: 'deepseek',
    label: 'DeepSeek',
    protocol: 'openai',
    baseUrl: buildHttps(['api', 'deepseek', 'com'], '/v1'),
    defaultModel: 'deepseek-chat',
    models: ['deepseek-chat', 'deepseek-reasoner'],
    keyRequired: true,
    guideHost: ['platform', 'deepseek', 'com'].join('.'),
  },
  minimax: {
    id: 'minimax',
    label: 'MiniMax',
    protocol: 'openai',
    baseUrl: buildHttps(['api', 'minimax', 'cn'], '/v1'),
    defaultModel: 'MiniMax-M4',
    models: ['MiniMax-M4', 'MiniMax-M4-Highspeed', 'MiniMax-M3.1-Flash', 'MiniMax-M3'],
    keyRequired: true,
    guideHost: ['platform', 'minimax', 'cn'].join('.'),
    voiceCloudProvider: 'minimax',
  },
  openai: {
    id: 'openai',
    label: 'OpenAI',
    protocol: 'openai',
    baseUrl: buildHttps(['api', 'openai', 'com'], '/v1'),
    defaultModel: 'gpt-4o-mini',
    models: ['gpt-4o-mini', 'gpt-4o', 'gpt-4.1-mini', 'o3-mini'],
    keyRequired: true,
    guideHost: ['platform', 'openai', 'com'].join('.'),
    voiceCloudProvider: 'openai',
  },
  anthropic: {
    id: 'anthropic',
    label: 'Anthropic Claude',
    protocol: 'anthropic',
    baseUrl: buildHttps(['api', 'anthropic', 'com'], '/v1'),
    defaultModel: 'claude-3-5-sonnet-latest',
    models: ['claude-3-5-sonnet-latest', 'claude-3-5-haiku-latest', 'claude-3-7-sonnet-latest'],
    keyRequired: true,
    guideHost: ['console', 'anthropic', 'com'].join('.'),
  },
  gemini: {
    id: 'gemini',
    label: 'Google Gemini',
    protocol: 'openai',
    baseUrl: buildHttps(['generativelanguage', 'googleapis', 'com'], '/v1beta/openai'),
    defaultModel: 'gemini-2.5-flash',
    models: ['gemini-2.5-flash', 'gemini-2.5-pro', 'gemini-2.0-flash'],
    keyRequired: true,
    guideHost: ['aistudio', 'google', 'com'].join('.'),
  },
  ollama: {
    id: 'ollama',
    label: 'Ollama (Local)',
    protocol: 'openai',
    baseUrl: buildHttp('127.0.0.1', 11434, '/v1'),
    defaultModel: 'qwen2.5:7b',
    models: ['qwen2.5:7b', 'llama3.1:8b', 'deepseek-r1:8b'],
    keyRequired: false,
    guideHost: 'ollama.com',
  },
  custom: {
    id: 'custom',
    label: 'Custom (OpenAI Compatible)',
    protocol: 'openai',
    baseUrl: '',
    defaultModel: 'gpt-4o-mini',
    models: [],
    keyRequired: true,
    guideHost: '',
  },
};

const DEFAULT_AGENT_CONFIG = {
  provider: 'deepseek',
  baseUrl: PROVIDER_PRESETS.deepseek.baseUrl,
  model: PROVIDER_PRESETS.deepseek.defaultModel,
  temperature: 0.3,
  maxSteps: 0,
  shortcut: 'Shift+CmdOrCtrl+A',
  assistantName: 'Panvo AI',
  assistantAvatar: 'robot',
  assistantAvatarPoster: '',
  personaPreset: 'balanced',
  customSystemPrompt: '',
  enabled: true,
  orbEnabled: true,
  memoryEnabled: true,
  streamingEffect: true,
  autoAttachPage: false,
  localExecEnabled: false,
  voiceAutoSpeak: false,
  voiceAutoSend: true,
  voiceRate: 1.05,
  voiceName: '',
  voiceMode: 'system',
  voiceLocalModel: 'zh_CN-huayan-medium',
  voiceCloudProvider: 'fish',
  voiceCloudBaseUrl: 'https://api.fish.audio',
  voiceCloudModel: 's3-pro-free',
  voiceCloudVoiceId: '933563129e564b19a115bedd57b7406a',
  encryptedApiKey: '',
  keyHint: '',
};

const VOICE_CLOUD_PROVIDER_DEFAULTS = {
  fish: { baseUrl: 'https://api.fish.audio', model: 's3-pro-free', voiceId: '933563129e564b19a115bedd57b7406a' },
  doubao: { baseUrl: buildHttps(['voice', 'cn-beijing', 'volces', 'com']), model: 'doubao-seed-tts-3.0', voiceId: 'multi_female_tuanzi_v3_uranus_bigtts' },
  minimax: { baseUrl: 'https://api.minimax.cn', model: 'speech-2.8-turbo', voiceId: 'female-shaonv' },
  openai: { baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini-tts', voiceId: 'nova' },
};

function normalizeCustomProviders(rawList = []) {
  const out = [];
  const seen = new Set();
  if (!Array.isArray(rawList)) return out;
  for (const item of rawList) {
    if (!item || typeof item !== 'object') continue;
    const id = String(item.id || '').trim();
    if (!/^custom_[a-zA-Z0-9_-]{1,40}$/.test(id) || seen.has(id)) continue;
    seen.add(id);
    const name = String(item.name || '').trim().slice(0, 32) || id;
    const baseUrl = item.baseUrl !== undefined && String(item.baseUrl).trim()
      ? normalizeBaseUrl(item.baseUrl, '')
      : '';
    const model = String(item.model || '').trim().slice(0, 120) || 'gpt-4o-mini';
    out.push({ id, name, baseUrl, model });
    if (out.length >= 20) break;
  }
  return out;
}

function isKnownProviderId(providerId, customProviders = []) {
  if (!providerId) return false;
  if (PROVIDER_PRESETS[providerId]) return true;
  if (Array.isArray(customProviders) && customProviders.some(cp => cp.id === providerId)) return true;
  return false;
}

function getPreset(providerId, customProviders = []) {
  if (PROVIDER_PRESETS[providerId]) return PROVIDER_PRESETS[providerId];
  if (typeof providerId === 'string' && providerId.startsWith('custom_')) {
    const found = Array.isArray(customProviders) ? customProviders.find(cp => cp.id === providerId) : null;
    return {
      ...PROVIDER_PRESETS.custom,
      id: providerId,
      label: found?.name || PROVIDER_PRESETS.custom.label,
      baseUrl: found?.baseUrl || '',
      defaultModel: found?.model || PROVIDER_PRESETS.custom.defaultModel,
      isCustomEntry: true,
    };
  }
  return PROVIDER_PRESETS.deepseek;
}

function normalizeBaseUrl(rawUrl, fallbackUrl = '') {
  const s = String(rawUrl || '').trim().replace(/\/+$/, '');
  if (!s) return String(fallbackUrl || '').trim().replace(/\/+$/, '');
  if (!/^https?:\/\//i.test(s)) return '';
  return s;
}

function normalizeProviderKeys(rawKeys = {}, fallbackProvider = '', fallbackEncrypted = '', fallbackHint = '', customProviders = []) {
  const out = {};
  if (rawKeys && typeof rawKeys === 'object') {
    for (const [pid, val] of Object.entries(rawKeys)) {
      if (!isKnownProviderId(pid, customProviders) || !val || typeof val !== 'object') continue;
      const enc = typeof val.encryptedApiKey === 'string' && val.encryptedApiKey.startsWith('enc:v1:')
        ? val.encryptedApiKey
        : '';
      if (enc) {
        out[pid] = {
          encryptedApiKey: enc,
          keyHint: String(val.keyHint || '').slice(0, 24),
        };
      }
    }
  }
  if (fallbackProvider && isKnownProviderId(fallbackProvider, customProviders) && !out[fallbackProvider]) {
    const enc = typeof fallbackEncrypted === 'string' && fallbackEncrypted.startsWith('enc:v1:')
      ? fallbackEncrypted
      : '';
    if (enc) {
      out[fallbackProvider] = {
        encryptedApiKey: enc,
        keyHint: String(fallbackHint || '').slice(0, 24),
      };
    }
  }
  return out;
}

function normalizeProviderConfigs(rawConfigs = {}, activeProvider = '', activeBaseUrl = '', activeModel = '', customProviders = []) {
  const out = {};
  if (rawConfigs && typeof rawConfigs === 'object') {
    for (const [pid, val] of Object.entries(rawConfigs)) {
      if (!isKnownProviderId(pid, customProviders) || !val || typeof val !== 'object') continue;
      const preset = getPreset(pid, customProviders);
      const baseUrl = val.baseUrl !== undefined && String(val.baseUrl).trim()
        ? normalizeBaseUrl(val.baseUrl, preset.baseUrl)
        : preset.baseUrl;
      const model = String(val.model || '').trim() || preset.defaultModel;
      out[pid] = { baseUrl, model };
    }
  }
  if (activeProvider && isKnownProviderId(activeProvider, customProviders)) {
    out[activeProvider] = {
      baseUrl: activeBaseUrl,
      model: activeModel,
    };
  }
  return out;
}

function normalizeVoiceCloudConfigs(rawConfigs = {}, activeProvider = '', activeBaseUrl = '', activeModel = '', activeVoiceId = '') {
  const out = {};
  if (rawConfigs && typeof rawConfigs === 'object') {
    for (const [vpid, val] of Object.entries(rawConfigs)) {
      if (!VOICE_CLOUD_PROVIDER_DEFAULTS[vpid] || !val || typeof val !== 'object') continue;
      const vcDef = VOICE_CLOUD_PROVIDER_DEFAULTS[vpid];
      const baseUrl = val.baseUrl !== undefined && String(val.baseUrl).trim()
        ? normalizeBaseUrl(val.baseUrl, vcDef.baseUrl)
        : vcDef.baseUrl;
      const model = String(val.model || '').trim().slice(0, 80) || vcDef.model;
      const voiceId = val.voiceId !== undefined
        ? String(val.voiceId || '').trim().slice(0, 120)
        : vcDef.voiceId;
      out[vpid] = { baseUrl, model, voiceId };
    }
  }
  if (activeProvider && VOICE_CLOUD_PROVIDER_DEFAULTS[activeProvider]) {
    out[activeProvider] = {
      baseUrl: activeBaseUrl,
      model: activeModel,
      voiceId: activeVoiceId,
    };
  }
  return out;
}

function normalizeAgentConfig(raw = {}) {
  const src = raw && typeof raw === 'object' ? raw : {};
  const customProviders = normalizeCustomProviders(src.customProviders);
  const provider = isKnownProviderId(src.provider, customProviders) ? src.provider : DEFAULT_AGENT_CONFIG.provider;
  const preset = getPreset(provider, customProviders);
  const baseUrl = src.baseUrl !== undefined && String(src.baseUrl).trim()
    ? normalizeBaseUrl(src.baseUrl, preset.baseUrl)
    : preset.baseUrl;
  const model = String(src.model || '').trim() || preset.defaultModel;
  const tempNum = Number(src.temperature);
  const temperature = Number.isFinite(tempNum) ? Math.min(2, Math.max(0, Math.round(tempNum * 100) / 100)) : DEFAULT_AGENT_CONFIG.temperature;
  // Step limit is permanently disabled (unlimited); ignore any legacy saved maxSteps value.
  const maxSteps = 0;
  const shortcut = String(src.shortcut || DEFAULT_AGENT_CONFIG.shortcut).trim() || DEFAULT_AGENT_CONFIG.shortcut;
  const assistantName = String(src.assistantName || DEFAULT_AGENT_CONFIG.assistantName).trim().slice(0, 32) || DEFAULT_AGENT_CONFIG.assistantName;
  const rawAv = String(src.assistantAvatar || DEFAULT_AGENT_CONFIG.assistantAvatar).trim();
  const isCustomImg = /^data:image\/(png|jpeg|jpg|webp|gif);base64,[A-Za-z0-9+/=]+$/i.test(rawAv);
  const isManagedLocalMedia = /^file:\/\/[^\s"'<>]+\/panvo-agent-avatar-[a-zA-Z0-9_-]+\.(mp4|webm|mov|gif|webp|png|jpe?g)(\?v=\d+)?$/i.test(rawAv);
  const assistantAvatar = isManagedLocalMedia
    ? rawAv
    : (isCustomImg
      ? rawAv.slice(0, 65536)
      : (['robot', 'spark', 'orbit', 'bot', 'leaf', 'aurora'].includes(rawAv) ? rawAv : DEFAULT_AGENT_CONFIG.assistantAvatar));
  const rawPoster = String(src.assistantAvatarPoster || '').trim();
  const isPosterImg = /^data:image\/(png|jpeg|jpg|webp);base64,[A-Za-z0-9+/=]+$/i.test(rawPoster);
  const assistantAvatarPoster = (isManagedLocalMedia && isPosterImg) ? rawPoster.slice(0, 65536) : '';
  const validPersonas = new Set(['balanced', 'researcher', 'coder', 'concise']);
  const personaPreset = validPersonas.has(src.personaPreset) ? src.personaPreset : DEFAULT_AGENT_CONFIG.personaPreset;
  const customSystemPrompt = String(src.customSystemPrompt || '').trim().slice(0, 2000);
  const enabled = src.enabled !== undefined ? Boolean(src.enabled) : DEFAULT_AGENT_CONFIG.enabled;
  const orbEnabled = src.orbEnabled !== undefined ? Boolean(src.orbEnabled) : DEFAULT_AGENT_CONFIG.orbEnabled;
  const memoryEnabled = src.memoryEnabled !== undefined ? Boolean(src.memoryEnabled) : DEFAULT_AGENT_CONFIG.memoryEnabled;
  const streamingEffect = src.streamingEffect !== undefined ? Boolean(src.streamingEffect) : DEFAULT_AGENT_CONFIG.streamingEffect;
  const autoAttachPage = src.autoAttachPage !== undefined ? Boolean(src.autoAttachPage) : DEFAULT_AGENT_CONFIG.autoAttachPage;
  const localExecEnabled = src.localExecEnabled !== undefined ? Boolean(src.localExecEnabled) : DEFAULT_AGENT_CONFIG.localExecEnabled;
  const voiceAutoSpeak = src.voiceAutoSpeak !== undefined ? Boolean(src.voiceAutoSpeak) : DEFAULT_AGENT_CONFIG.voiceAutoSpeak;
  const voiceAutoSend = src.voiceAutoSend !== undefined ? Boolean(src.voiceAutoSend) : DEFAULT_AGENT_CONFIG.voiceAutoSend;
  const rawRate = Number(src.voiceRate);
  const voiceRate = Number.isFinite(rawRate) ? Math.max(0.7, Math.min(1.6, Math.round(rawRate * 100) / 100)) : DEFAULT_AGENT_CONFIG.voiceRate;
  const voiceName = String(src.voiceName || '').trim().slice(0, 120);
  const validVoiceModes = new Set(['system', 'local', 'cloud']);
  const voiceMode = validVoiceModes.has(src.voiceMode) ? src.voiceMode : DEFAULT_AGENT_CONFIG.voiceMode;
  const voiceLocalModel = String(src.voiceLocalModel || DEFAULT_AGENT_CONFIG.voiceLocalModel).trim().slice(0, 80) || DEFAULT_AGENT_CONFIG.voiceLocalModel;
  const voiceCloudProvider = VOICE_CLOUD_PROVIDER_DEFAULTS[src.voiceCloudProvider] ? src.voiceCloudProvider : DEFAULT_AGENT_CONFIG.voiceCloudProvider;
  const vcDef = VOICE_CLOUD_PROVIDER_DEFAULTS[voiceCloudProvider];
  const voiceCloudBaseUrl = src.voiceCloudBaseUrl !== undefined && String(src.voiceCloudBaseUrl).trim()
    ? normalizeBaseUrl(src.voiceCloudBaseUrl, vcDef.baseUrl)
    : vcDef.baseUrl;
  const voiceCloudModel = String(src.voiceCloudModel || '').trim().slice(0, 80) || vcDef.model;
  const voiceCloudVoiceId = src.voiceCloudVoiceId !== undefined
    ? String(src.voiceCloudVoiceId || '').trim().slice(0, 120)
    : vcDef.voiceId;
  const voiceCloudKeys = {};
  if (src.voiceCloudKeys && typeof src.voiceCloudKeys === 'object') {
    for (const [vpid, vval] of Object.entries(src.voiceCloudKeys)) {
      if (!VOICE_CLOUD_PROVIDER_DEFAULTS[vpid] || !vval || typeof vval !== 'object') continue;
      const venc = typeof vval.encryptedApiKey === 'string' && vval.encryptedApiKey.startsWith('enc:v1:') ? vval.encryptedApiKey : '';
      if (venc) {
        voiceCloudKeys[vpid] = {
          encryptedApiKey: venc,
          keyHint: String(vval.keyHint || '').slice(0, 24),
        };
      }
    }
  }
  const providerKeys = normalizeProviderKeys(src.providerKeys, provider, src.encryptedApiKey, src.keyHint, customProviders);
  const providerConfigs = normalizeProviderConfigs(src.providerConfigs, provider, baseUrl, model, customProviders);
  const voiceCloudConfigs = normalizeVoiceCloudConfigs(
    src.voiceCloudConfigs,
    voiceCloudProvider,
    voiceCloudBaseUrl,
    voiceCloudModel,
    voiceCloudVoiceId
  );
  const activeKeyObj = providerKeys[provider] || null;
  const encryptedApiKey = activeKeyObj ? activeKeyObj.encryptedApiKey : '';
  const keyHint = activeKeyObj ? activeKeyObj.keyHint : '';
  return {
    provider,
    baseUrl,
    model,
    temperature,
    maxSteps,
    shortcut,
    assistantName,
    assistantAvatar,
    assistantAvatarPoster,
    personaPreset,
    customSystemPrompt,
    enabled,
    orbEnabled,
    memoryEnabled,
    streamingEffect,
    autoAttachPage,
    localExecEnabled,
    voiceAutoSpeak,
    voiceAutoSend,
    voiceRate,
    voiceName,
    voiceMode,
    voiceLocalModel,
    voiceCloudProvider,
    voiceCloudBaseUrl,
    voiceCloudModel,
    voiceCloudVoiceId,
    voiceCloudKeys,
    voiceCloudConfigs,
    encryptedApiKey,
    keyHint,
    providerKeys,
    providerConfigs,
    customProviders,
  };
}

function toPublicAgentConfig(raw = {}) {
  const cfg = normalizeAgentConfig(raw);
  const preset = getPreset(cfg.provider, cfg.customProviders);
  const activeVoiceKey = cfg.voiceCloudKeys?.[cfg.voiceCloudProvider] || null;
  return {
    provider: cfg.provider,
    protocol: preset.protocol,
    baseUrl: cfg.baseUrl,
    model: cfg.model,
    temperature: cfg.temperature,
    maxSteps: cfg.maxSteps,
    shortcut: cfg.shortcut,
    assistantName: cfg.assistantName,
    assistantAvatar: cfg.assistantAvatar,
    assistantAvatarPoster: cfg.assistantAvatarPoster,
    personaPreset: cfg.personaPreset,
    customSystemPrompt: cfg.customSystemPrompt,
    enabled: cfg.enabled,
    orbEnabled: cfg.orbEnabled,
    memoryEnabled: cfg.memoryEnabled,
    streamingEffect: cfg.streamingEffect,
    autoAttachPage: cfg.autoAttachPage,
    localExecEnabled: cfg.localExecEnabled,
    voiceAutoSpeak: cfg.voiceAutoSpeak,
    voiceAutoSend: cfg.voiceAutoSend,
    voiceRate: cfg.voiceRate,
    voiceName: cfg.voiceName,
    voiceMode: cfg.voiceMode,
    voiceLocalModel: cfg.voiceLocalModel,
    voiceCloudProvider: cfg.voiceCloudProvider,
    voiceCloudBaseUrl: cfg.voiceCloudBaseUrl,
    voiceCloudModel: cfg.voiceCloudModel,
    voiceCloudVoiceId: cfg.voiceCloudVoiceId,
    hasVoiceCloudKey: Boolean(activeVoiceKey?.encryptedApiKey),
    voiceCloudKeyHint: activeVoiceKey?.keyHint || '',
    hasApiKey: Boolean(cfg.encryptedApiKey),
    keyRequired: preset.keyRequired,
    keyHint: cfg.keyHint,
    customProviders: cfg.customProviders || [],
  };
}

function makeKeyHint(plainKey) {
  const k = String(plainKey || '').trim();
  if (k.length <= 6) return '***';
  const head = k.slice(0, Math.min(4, k.length - 4));
  const tail = k.slice(-4);
  return `${head}***${tail}`;
}

function encryptApiKey(plainKey, safeStorageObj) {
  const k = String(plainKey || '').trim();
  if (!k) return { ok: false, errorCode: 'empty_key', error: 'API key cannot be empty' };
  if (!safeStorageObj || typeof safeStorageObj.isEncryptionAvailable !== 'function' || !safeStorageObj.isEncryptionAvailable()) {
    return {
      ok: false,
      errorCode: 'encryption_unavailable',
      error: 'System keychain encryption (safeStorage) is unavailable; refusing plaintext storage.',
    };
  }
  try {
    const buf = safeStorageObj.encryptString(k);
    return {
      ok: true,
      encrypted: 'enc:v1:' + Buffer.from(buf).toString('base64'),
      keyHint: makeKeyHint(k),
    };
  } catch (err) {
    return {
      ok: false,
      errorCode: 'encrypt_failed',
      error: String(err?.message || 'Failed to encrypt API key'),
    };
  }
}

function decryptApiKey(encryptedStr, safeStorageObj) {
  const s = String(encryptedStr || '');
  if (!s.startsWith('enc:v1:')) return '';
  if (!safeStorageObj || typeof safeStorageObj.isEncryptionAvailable !== 'function' || !safeStorageObj.isEncryptionAvailable()) {
    return '';
  }
  try {
    const buf = Buffer.from(s.slice(7), 'base64');
    return String(safeStorageObj.decryptString(buf) || '').trim();
  } catch {
    return '';
  }
}

function scrubSecretFromText(text, secret) {
  let out = String(text ?? '');
  const s = String(secret || '').trim();
  if (s && s.length >= 6) {
    out = out.split(s).join('[REDACTED]');
  }
  out = out.replace(/(Bearer\s+)[A-Za-z0-9._\-]{12,}/gi, '$1[REDACTED]');
  out = out.replace(/(sk-[A-Za-z0-9_\-]{10,})/g, '[REDACTED]');
  return out;
}

function classifyProviderError(status, bodyText = '', err = null) {
  const raw = String(bodyText || err?.message || '').trim();
  const low = raw.toLowerCase();
  if (err && (err.name === 'AbortError' || low.includes('aborted'))) {
    return { errorCode: 'aborted', message: '请求已停止' };
  }
  if (!status || status === 0) {
    if (low.includes('enotfound') || low.includes('econnrefused') || low.includes('etimedout') || low.includes('network') || low.includes('fetch failed') || low.includes('socket') || low.includes('dns')) {
      return { errorCode: 'network', message: `网络不通或无法连接服务地址：${raw.slice(0, 180)}` };
    }
    return { errorCode: 'network', message: raw || '网络连接失败' };
  }
  if (status === 401 || status === 403 || low.includes('invalid_api_key') || low.includes('authentication') || low.includes('incorrect api key') || low.includes('unauthorized')) {
    return { errorCode: 'auth', message: `API Key 无效或无权限（HTTP ${status}）` };
  }
  if (status === 402 || status === 429 || low.includes('insufficient_balance') || low.includes('insufficient_quota') || low.includes('balance') || low.includes('quota') || low.includes('credit') || low.includes('rate_limit')) {
    return { errorCode: 'quota', message: `账户余额不足或触发限流（HTTP ${status}）` };
  }
  if (
    (status === 400 || status === 422) &&
    /(?:image_url|unknown variant [`'"]?image_url|does not support image|image input|not a vision|vision.*not support|multimodal.*not support|unsupported.*image)/i.test(raw)
  ) {
    return {
      errorCode: 'vision_unsupported',
      message: `当前模型不支持识图（HTTP ${status}），请切换支持视觉的模型（如 GPT-4o / Claude / Gemini / Qwen-VL）后重试`,
    };
  }
  if (status === 404 || low.includes('model_not_found') || low.includes('does not exist') || low.includes('not found')) {
    return { errorCode: 'model', message: `模型名称或接口路径不存在（HTTP ${status}）` };
  }
  return { errorCode: 'api_error', message: `模型接口报错（HTTP ${status}）：${raw.slice(0, 180)}` };
}

function safeParseArgs(jsonStr) {
  if (!jsonStr || typeof jsonStr !== 'string') return {};
  try {
    const parsed = JSON.parse(jsonStr);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function convertUserContentToAnthropic(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return String(content || '');
  const blocks = [];
  for (const part of content) {
    if (!part) continue;
    if (part.type === 'text') {
      const txt = String(part.text || '');
      if (txt) blocks.push({ type: 'text', text: txt });
    } else if (part.type === 'image_url' && typeof part.image_url?.url === 'string') {
      const m = part.image_url.url.match(/^data:(image\/[a-zA-Z0-9.+-]+);base64,(.+)$/i);
      if (m) {
        blocks.push({
          type: 'image',
          source: { type: 'base64', media_type: m[1].toLowerCase(), data: m[2] },
        });
      }
    }
  }
  return blocks.length ? blocks : '';
}

function pushMergedAnthropicUser(out, blocksOrText) {
  const toBlocks = (val) => {
    if (Array.isArray(val)) return val;
    const s = String(val || '');
    return s ? [{ type: 'text', text: s }] : [];
  };
  const prev = out[out.length - 1];
  if (prev && prev.role === 'user') {
    prev.content = [...toBlocks(prev.content), ...toBlocks(blocksOrText)];
    return;
  }
  out.push({ role: 'user', content: blocksOrText });
}

function convertMessagesToAnthropic(messages = []) {
  let system = '';
  const out = [];
  for (const m of messages) {
    if (!m) continue;
    if (m.role === 'system') {
      system += (system ? '\n' : '') + String(m.content || '');
      continue;
    }
    if (m.role === 'user') {
      pushMergedAnthropicUser(out, convertUserContentToAnthropic(m.content));
      continue;
    }
    if (m.role === 'assistant') {
      const blocks = [];
      if (m.content) blocks.push({ type: 'text', text: String(m.content) });
      if (Array.isArray(m.tool_calls)) {
        for (const tc of m.tool_calls) {
          blocks.push({
            type: 'tool_use',
            id: tc.id,
            name: tc.function?.name || tc.name,
            input: safeParseArgs(tc.function?.arguments || '{}'),
          });
        }
      }
      out.push({ role: 'assistant', content: blocks.length ? blocks : String(m.content || '') });
      continue;
    }
    if (m.role === 'tool') {
      pushMergedAnthropicUser(out, [{
        type: 'tool_result',
        tool_use_id: m.tool_call_id,
        content: String(m.content || ''),
      }]);
    }
  }
  return { system, messages: out };
}

function convertToolsToAnthropic(tools = []) {
  return (Array.isArray(tools) ? tools : []).map(t => ({
    name: t.function?.name || t.name,
    description: t.function?.description || '',
    input_schema: t.function?.parameters || { type: 'object', properties: {} },
  }));
}

const DEFAULT_STREAM_CONNECT_TIMEOUT_MS = 60000;
const DEFAULT_STREAM_IDLE_TIMEOUT_MS = 90000;

function makeAbortError() {
  const err = new Error('aborted');
  err.name = 'AbortError';
  err.errorCode = 'aborted';
  return err;
}

async function readSseStream(body, onEvent, opts = {}) {
  if (!body || typeof body.getReader !== 'function') return;
  const signal = opts.signal || null;
  const idleTimeoutMs = opts.idleTimeoutMs !== undefined
    ? Number(opts.idleTimeoutMs)
    : DEFAULT_STREAM_IDLE_TIMEOUT_MS;
  if (signal?.aborted) throw makeAbortError();

  const reader = body.getReader();
  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const readNextChunk = () => {
    if (signal?.aborted) {
      reader.cancel().catch(() => {});
      return Promise.reject(makeAbortError());
    }
    return new Promise((resolve, reject) => {
      let settled = false;
      let timer = null;
      const cleanup = () => {
        if (timer) { clearTimeout(timer); timer = null; }
        if (signal) signal.removeEventListener('abort', onAbort);
      };
      const onAbort = () => {
        if (settled) return;
        settled = true;
        cleanup();
        reader.cancel().catch(() => {});
        reject(makeAbortError());
      };
      if (signal) signal.addEventListener('abort', onAbort, { once: true });
      if (Number.isFinite(idleTimeoutMs) && idleTimeoutMs > 0) {
        timer = setTimeout(() => {
          if (settled) return;
          settled = true;
          cleanup();
          reader.cancel().catch(() => {});
          const err = new Error(`模型流式响应超时（超过 ${Math.round(idleTimeoutMs / 1000)}s 无新数据），已自动中止`);
          err.errorCode = 'network';
          reject(err);
        }, idleTimeoutMs);
        if (typeof timer.unref === 'function') timer.unref();
      }
      reader.read().then(
        (res) => {
          if (settled) return;
          settled = true;
          cleanup();
          resolve(res);
        },
        (err) => {
          if (settled) return;
          settled = true;
          cleanup();
          reject(signal?.aborted ? makeAbortError() : err);
        }
      );
    });
  };

  try {
    while (true) {
      const { done, value } = await readNextChunk();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      let idx;
      while ((idx = buffer.indexOf('\n\n')) !== -1) {
        const rawBlock = buffer.slice(0, idx);
        buffer = buffer.slice(idx + 2);
        const lines = rawBlock.split(/\r?\n/);
        let eventType = '';
        const dataLines = [];
        for (const line of lines) {
          if (line.startsWith('event:')) eventType = line.slice(6).trim();
          else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
        }
        if (dataLines.length) {
          onEvent(eventType, dataLines.join('\n'));
        }
      }
    }
    if (buffer.trim()) {
      const lines = buffer.split(/\r?\n/);
      let eventType = '';
      const dataLines = [];
      for (const line of lines) {
        if (line.startsWith('event:')) eventType = line.slice(6).trim();
        else if (line.startsWith('data:')) dataLines.push(line.slice(5).trim());
      }
      if (dataLines.length) onEvent(eventType, dataLines.join('\n'));
    }
  } finally {
    try { reader.releaseLock(); } catch {}
  }
}

const TRANSIENT_HTTP_STATUSES = new Set([500, 502, 503, 504]);
const TRANSIENT_RETRY_DELAYS_MS = [600, 1500];

function sleepWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) { reject(makeAbortError()); return; }
    let timer = null;
    const onAbort = () => {
      if (timer) { clearTimeout(timer); timer = null; }
      reject(makeAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    timer = setTimeout(() => {
      timer = null;
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (typeof timer.unref === 'function') timer.unref();
  });
}

async function streamChatCompletion({
  config,
  apiKey = '',
  messages = [],
  tools = [],
  signal,
  onDelta = () => {},
  fetchImpl = globalThis.fetch,
  connectTimeoutMs = DEFAULT_STREAM_CONNECT_TIMEOUT_MS,
  streamIdleTimeoutMs = DEFAULT_STREAM_IDLE_TIMEOUT_MS,
  retryDelaysMs = TRANSIENT_RETRY_DELAYS_MS,
}) {
  const cfg = normalizeAgentConfig(config);
  const preset = getPreset(cfg.provider);
  const baseUrl = normalizeBaseUrl(cfg.baseUrl, preset.baseUrl);
  if (!baseUrl) {
    const err = new Error('请先配置有效的 Base URL');
    err.errorCode = 'invalid_url';
    throw err;
  }
  if (preset.keyRequired && !String(apiKey || '').trim()) {
    const err = new Error('未配置 API Key，请先在设置中填写并测试连接');
    err.errorCode = 'missing_key';
    throw err;
  }
  if (typeof fetchImpl !== 'function') {
    const err = new Error('fetch is unavailable in current runtime');
    err.errorCode = 'network';
    throw err;
  }

  const isAnthropic = preset.protocol === 'anthropic';
  const endpoint = isAnthropic ? `${baseUrl}/messages` : `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  let reqBody;

  if (isAnthropic) {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    const conv = convertMessagesToAnthropic(messages);
    reqBody = {
      model: cfg.model,
      max_tokens: 4096,
      temperature: cfg.temperature,
      stream: true,
      system: conv.system,
      messages: conv.messages,
    };
    if (tools.length) reqBody.tools = convertToolsToAnthropic(tools);
  } else {
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    reqBody = {
      model: cfg.model,
      temperature: cfg.temperature,
      stream: true,
      messages,
    };
    if (tools.length) {
      reqBody.tools = tools;
      reqBody.tool_choice = 'auto';
    }
  }

  const delays = Array.isArray(retryDelaysMs) ? retryDelaysMs : [];
  let resp;
  for (let attempt = 0; attempt <= delays.length; attempt++) {
    const reqAc = new AbortController();
    let timedOutConnect = false;
    const onOuterAbort = () => reqAc.abort();
    if (signal) {
      if (signal.aborted) throw makeAbortError();
      signal.addEventListener('abort', onOuterAbort, { once: true });
    }
    const connectTimer = (Number.isFinite(connectTimeoutMs) && connectTimeoutMs > 0)
      ? setTimeout(() => { timedOutConnect = true; reqAc.abort(); }, connectTimeoutMs)
      : null;
    if (connectTimer && typeof connectTimer.unref === 'function') connectTimer.unref();

    try {
      resp = await fetchImpl(endpoint, {
        method: 'POST',
        headers,
        body: JSON.stringify(reqBody),
        signal: reqAc.signal,
      });
    } catch (err) {
      if (signal?.aborted) throw makeAbortError();
      if (timedOutConnect) {
        const e = new Error(`模型连接超时（>${Math.round(connectTimeoutMs / 1000)}s），请检查网络或服务状态`);
        e.errorCode = 'network';
        throw e;
      }
      const c = classifyProviderError(0, '', err);
      const e = new Error(scrubSecretFromText(c.message, apiKey));
      e.errorCode = c.errorCode;
      throw e;
    } finally {
      if (connectTimer) clearTimeout(connectTimer);
      if (signal) signal.removeEventListener('abort', onOuterAbort);
    }

    if (resp.ok) break;
    if (TRANSIENT_HTTP_STATUSES.has(resp.status) && attempt < delays.length) {
      try { await resp.text(); } catch {}
      await sleepWithAbort(delays[attempt], signal);
      continue;
    }
    let bodyText = '';
    try { bodyText = await resp.text(); } catch {}
    const c = classifyProviderError(resp.status, bodyText);
    const e = new Error(scrubSecretFromText(c.message, apiKey));
    e.errorCode = c.errorCode;
    e.status = resp.status;
    throw e;
  }

  const contentType = String(resp.headers?.get?.('content-type') || '').toLowerCase();
  if (contentType.includes('application/json') && !contentType.includes('text/event-stream')) {
    const data = await resp.json();
    if (isAnthropic) {
      let text = '';
      const toolCalls = [];
      for (const b of (data?.content || [])) {
        if (b?.type === 'text' && b.text) {
          text += b.text;
          onDelta(b.text);
        } else if (b?.type === 'tool_use') {
          toolCalls.push({
            id: b.id,
            name: b.name,
            args: b.input || {},
            argumentsJson: JSON.stringify(b.input || {}),
          });
        }
      }
      return { content: text, toolCalls };
    }
    const msg = data?.choices?.[0]?.message || {};
    const text = String(msg.content || '');
    if (text) onDelta(text);
    const toolCalls = (msg.tool_calls || []).map(tc => ({
      id: tc.id || `tc_${Math.random().toString(36).slice(2, 8)}`,
      name: tc.function?.name || '',
      args: safeParseArgs(tc.function?.arguments || '{}'),
      argumentsJson: tc.function?.arguments || '{}',
    })).filter(tc => tc.name);
    return { content: text, toolCalls };
  }

  let fullText = '';
  const toolMap = new Map();

  if (isAnthropic) {
    await readSseStream(resp.body, (evType, dataStr) => {
      if (!dataStr || dataStr === '[DONE]') return;
      let ev;
      try { ev = JSON.parse(dataStr); } catch { return; }
      const t = ev.type || evType;
      if (t === 'content_block_start' && ev.content_block?.type === 'tool_use') {
        toolMap.set(ev.index, {
          id: ev.content_block.id || `tc_${ev.index}`,
          name: ev.content_block.name || '',
          argumentsJson: '',
        });
      } else if (t === 'content_block_delta') {
        if (ev.delta?.type === 'text_delta' && ev.delta.text) {
          fullText += ev.delta.text;
          onDelta(ev.delta.text);
        } else if (ev.delta?.type === 'input_json_delta' && typeof ev.delta.partial_json === 'string') {
          const cur = toolMap.get(ev.index);
          if (cur) cur.argumentsJson += ev.delta.partial_json;
        }
      }
    }, { signal, idleTimeoutMs: streamIdleTimeoutMs });
  } else {
    await readSseStream(resp.body, (_evType, dataStr) => {
      if (!dataStr || dataStr === '[DONE]') return;
      let chunk;
      try { chunk = JSON.parse(dataStr); } catch { return; }
      const delta = chunk?.choices?.[0]?.delta;
      if (!delta) return;
      if (typeof delta.content === 'string' && delta.content) {
        fullText += delta.content;
        onDelta(delta.content);
      }
      if (Array.isArray(delta.tool_calls)) {
        for (const tc of delta.tool_calls) {
          const idx = tc.index ?? 0;
          let entry = toolMap.get(idx);
          if (!entry) {
            entry = {
              id: tc.id || `tc_${idx}_${Math.random().toString(36).slice(2, 6)}`,
              name: '',
              argumentsJson: '',
            };
            toolMap.set(idx, entry);
          }
          if (tc.id) entry.id = tc.id;
          if (tc.function?.name) entry.name += tc.function.name;
          if (typeof tc.function?.arguments === 'string') entry.argumentsJson += tc.function.arguments;
        }
      }
    }, { signal, idleTimeoutMs: streamIdleTimeoutMs });
  }

  const toolCalls = Array.from(toolMap.values())
    .filter(tc => tc.name)
    .map(tc => ({
      id: tc.id,
      name: tc.name,
      argumentsJson: tc.argumentsJson || '{}',
      args: safeParseArgs(tc.argumentsJson || '{}'),
    }));

  return { content: fullText, toolCalls };
}

async function testProviderConnection({
  config,
  apiKey = '',
  fetchImpl = globalThis.fetch,
  timeoutMs = 15000,
}) {
  const cfg = normalizeAgentConfig(config);
  const preset = getPreset(cfg.provider);
  const baseUrl = normalizeBaseUrl(cfg.baseUrl, preset.baseUrl);
  if (!baseUrl) {
    return { ok: false, errorCode: 'invalid_url', error: 'Base URL 无效，必须以 http:// 或 https:// 开头' };
  }
  if (preset.keyRequired && !String(apiKey || '').trim()) {
    return { ok: false, errorCode: 'missing_key', error: '请先填写 API Key' };
  }
  if (typeof fetchImpl !== 'function') {
    return { ok: false, errorCode: 'network', error: '当前环境不支持网络请求' };
  }

  const isAnthropic = preset.protocol === 'anthropic';
  const endpoint = isAnthropic ? `${baseUrl}/messages` : `${baseUrl}/chat/completions`;
  const headers = { 'Content-Type': 'application/json' };
  let body;
  if (isAnthropic) {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
    body = {
      model: cfg.model,
      max_tokens: 1,
      messages: [{ role: 'user', content: 'ping' }],
    };
  } else {
    if (apiKey) headers.Authorization = `Bearer ${apiKey}`;
    body = {
      model: cfg.model,
      max_tokens: 1,
      stream: false,
      messages: [{ role: 'user', content: 'ping' }],
    };
  }

  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  const t0 = Date.now();
  try {
    const resp = await fetchImpl(endpoint, {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: ac.signal,
    });
    const latencyMs = Date.now() - t0;
    if (!resp.ok) {
      let errText = '';
      try { errText = await resp.text(); } catch {}
      const c = classifyProviderError(resp.status, errText);
      return {
        ok: false,
        errorCode: c.errorCode,
        status: resp.status,
        latencyMs,
        error: scrubSecretFromText(c.message, apiKey),
      };
    }
    return {
      ok: true,
      provider: cfg.provider,
      model: cfg.model,
      latencyMs,
    };
  } catch (err) {
    const latencyMs = Date.now() - t0;
    const isTimeout = err?.name === 'AbortError';
    const c = isTimeout
      ? { errorCode: 'network', message: `连接超时（>${Math.round(timeoutMs / 1000)}s），请检查网络或 Base URL` }
      : classifyProviderError(0, '', err);
    return {
      ok: false,
      errorCode: c.errorCode,
      latencyMs,
      error: scrubSecretFromText(c.message, apiKey),
    };
  } finally {
    clearTimeout(timer);
  }
}

async function fetchProviderModels({ config, apiKey, fetchImpl = globalThis.fetch, timeoutMs = 10000 }) {
  const cfg = normalizeAgentConfig(config);
  const preset = getPreset(cfg.provider);
  const fallback = Array.isArray(preset.models) ? [...preset.models] : [];
  if (!cfg.baseUrl) {
    return { ok: false, models: fallback, source: 'fallback', error: 'Base URL 未配置' };
  }
  if (preset.keyRequired && !String(apiKey || '').trim()) {
    return { ok: false, models: fallback, source: 'fallback', error: '尚未配置 API Key' };
  }
  const base = cfg.baseUrl.replace(/\/+$/, '');
  const endpoint = base + '/models';
  const headers = { Accept: 'application/json' };
  if (preset.protocol === 'anthropic') {
    headers['x-api-key'] = apiKey;
    headers['anthropic-version'] = '2023-06-01';
  } else if (apiKey) {
    headers.Authorization = `Bearer ${apiKey}`;
  }
  const ac = new AbortController();
  const timer = setTimeout(() => ac.abort(), timeoutMs);
  if (typeof timer.unref === 'function') timer.unref();
  try {
    const resp = await fetchImpl(endpoint, { method: 'GET', headers, signal: ac.signal });
    if (!resp.ok) {
      let errText = '';
      try { errText = await resp.text(); } catch {}
      const c = classifyProviderError(resp.status, errText);
      return { ok: false, models: fallback, source: 'fallback', error: scrubSecretFromText(c.message, apiKey) };
    }
    const json = await resp.json().catch(() => null);
    let ids = [];
    if (Array.isArray(json?.data)) {
      ids = json.data.map(x => String(x?.id || '').trim()).filter(Boolean);
    } else if (Array.isArray(json?.models)) {
      ids = json.models.map(x => String(x?.id || x?.name || '').replace(/^models\//, '').trim()).filter(Boolean);
    }
    ids = [...new Set(ids)];
    if (!ids.length) {
      return { ok: false, models: fallback, source: 'fallback', error: '接口未返回模型列表' };
    }
    return { ok: true, models: ids, source: 'api' };
  } catch (err) {
    const msg = err?.name === 'AbortError' ? '拉取模型列表超时' : classifyProviderError(0, '', err).message;
    return { ok: false, models: fallback, source: 'fallback', error: scrubSecretFromText(msg, apiKey) };
  } finally {
    clearTimeout(timer);
  }
}

module.exports = {
  PROVIDER_PRESETS,
  DEFAULT_AGENT_CONFIG,
  getPreset,
  normalizeAgentConfig,
  toPublicAgentConfig,
  encryptApiKey,
  decryptApiKey,
  scrubSecretFromText,
  classifyProviderError,
  convertMessagesToAnthropic,
  streamChatCompletion,
  testProviderConnection,
  fetchProviderModels,
};
