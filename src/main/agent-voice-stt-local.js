'use strict';

/**
 * Panvo Built-in AI Personal Assistant — Local Offline Speech-to-Text (sherpa-onnx + SenseVoice)
 *
 * On-demand download & auto-install of sherpa-onnx prebuilt CLI/server + SenseVoice int8 multilingual
 * model (zh / en / ja / ko / yue, with automatic punctuation / ITN) into `<userData>/voice-stt/`.
 * Zero app bundle bloat, zero API key required, 100% offline after install on Windows / macOS / Linux.
 *
 * Keeps a warm `sherpa-onnx-offline-websocket-server` resident on 127.0.0.1 across turns so the
 * ~230 MB ONNX model is only loaded once, with automatic fallback to one-shot `sherpa-onnx-offline`.
 */

const fs = require('node:fs');
const net = require('node:net');
const os = require('node:os');
const path = require('node:path');
const { spawn, execFile } = require('node:child_process');

const SHERPA_RELEASE_TAG = 'v1.13.8';
const SHERPA_RELEASE_BASE = `https://github.com/k2-fsa/sherpa-onnx/releases/download/${SHERPA_RELEASE_TAG}`;
const SHERPA_MODELS_BASE = 'https://github.com/k2-fsa/sherpa-onnx/releases/download/asr-models';

const LOCAL_STT_MODELS = [
  {
    id: 'sense-voice-int8',
    name: 'SenseVoice Small (中/英/粤/日/韩)',
    langs: ['zh', 'en', 'yue', 'ja', 'ko'],
    sizeMB: 230,
    file: 'sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2',
    url: `${SHERPA_MODELS_BASE}/sherpa-onnx-sense-voice-zh-en-ja-ko-yue-int8-2024-07-17.tar.bz2`,
    modelFile: 'model.int8.onnx',
    tokensFile: 'tokens.txt',
  },
];

function getLocalSttModelSpec(modelId) {
  return LOCAL_STT_MODELS.find((m) => m.id === modelId) || LOCAL_STT_MODELS[0];
}

function getOptimalThreadCount(cpus = null) {
  const count = Number(Array.isArray(cpus) ? cpus.length : (os.cpus?.()?.length || 2));
  if (!Number.isFinite(count) || count <= 0) return 2;
  return Math.min(4, Math.max(2, Math.floor(count)));
}

function getSherpaRuntimeAsset(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') {
    const file = `sherpa-onnx-${SHERPA_RELEASE_TAG}-win-x64-shared-MT-Release.tar.bz2`;
    return {
      supported: arch === 'x64' || arch === 'ia32' || arch === 'arm64',
      archiveType: 'tar.bz2',
      file,
      url: `${SHERPA_RELEASE_BASE}/${file}`,
      sizeMB: 35,
      binName: 'sherpa-onnx-offline.exe',
      wsBinName: 'sherpa-onnx-offline-websocket-server.exe',
    };
  }
  if (platform === 'darwin') {
    const file = `sherpa-onnx-${SHERPA_RELEASE_TAG}-osx-universal2-shared.tar.bz2`;
    return {
      supported: true,
      archiveType: 'tar.bz2',
      file,
      url: `${SHERPA_RELEASE_BASE}/${file}`,
      sizeMB: 28,
      binName: 'sherpa-onnx-offline',
      wsBinName: 'sherpa-onnx-offline-websocket-server',
    };
  }
  if (platform === 'linux') {
    const file = `sherpa-onnx-${SHERPA_RELEASE_TAG}-linux-x64-shared.tar.bz2`;
    return {
      supported: arch === 'x64',
      archiveType: 'tar.bz2',
      file,
      url: `${SHERPA_RELEASE_BASE}/${file}`,
      sizeMB: 30,
      binName: 'sherpa-onnx-offline',
      wsBinName: 'sherpa-onnx-offline-websocket-server',
    };
  }
  return {
    supported: false,
    archiveType: '',
    file: '',
    url: '',
    sizeMB: 0,
    binName: 'sherpa-onnx-offline',
    wsBinName: 'sherpa-onnx-offline-websocket-server',
  };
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

function findFileRecursive(rootDir, targetName, maxDepth = 4) {
  if (!rootDir || !targetName || !fs.existsSync(rootDir)) return '';
  const walk = (dir, depth) => {
    if (depth > maxDepth) return '';
    let entries;
    try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return ''; }
    for (const ent of entries) {
      const full = path.join(dir, ent.name);
      if (ent.isFile() && ent.name === targetName) return full;
      if (ent.isDirectory()) {
        const hit = walk(full, depth + 1);
        if (hit) return hit;
      }
    }
    return '';
  };
  return walk(rootDir, 0);
}

function parseSherpaOfflineOutput(rawOutput) {
  const text = String(rawOutput || '');
  if (!text.trim()) return '';
  const lines = text.split(/\r?\n/);
  for (let i = lines.length - 1; i >= 0; i--) {
    const line = lines[i].trim();
    if (!line) continue;
    const jsonStart = line.indexOf('{"');
    if (jsonStart >= 0) {
      const jsonStr = line.slice(jsonStart);
      try {
        const obj = JSON.parse(jsonStr);
        if (obj && typeof obj.text === 'string') {
          return obj.text.replace(/<\|[^|]*\|>/g, '').trim();
        }
      } catch {}
    }
  }
  return '';
}

function parseSherpaWsReply(rawData) {
  const raw = String(rawData ?? '').trim();
  if (!raw) return '';
  if (raw.startsWith('{')) {
    try {
      const obj = JSON.parse(raw);
      if (obj && typeof obj.text === 'string') {
        return obj.text.replace(/<\|[^|]*\|>/g, '').trim();
      }
    } catch {}
  }
  return raw.replace(/<\|[^|]*\|>/g, '').trim();
}

function decodePcm16Wav(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 44) return null;
  if (buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;
  let offset = 12;
  let audioFormat = 0;
  let channels = 0;
  let sampleRate = 0;
  let bitsPerSample = 0;
  let dataOffset = -1;
  let dataSize = 0;
  while (offset + 8 <= buf.length) {
    const chunkId = buf.toString('ascii', offset, offset + 4);
    const chunkSize = buf.readUInt32LE(offset + 4);
    const bodyStart = offset + 8;
    if (chunkId === 'fmt ' && bodyStart + 16 <= buf.length) {
      audioFormat = buf.readUInt16LE(bodyStart);
      channels = buf.readUInt16LE(bodyStart + 2);
      sampleRate = buf.readUInt32LE(bodyStart + 4);
      bitsPerSample = buf.readUInt16LE(bodyStart + 14);
    } else if (chunkId === 'data') {
      dataOffset = bodyStart;
      dataSize = Math.min(chunkSize, buf.length - bodyStart);
      break;
    }
    offset = bodyStart + chunkSize + (chunkSize % 2);
  }
  if (audioFormat !== 1 || bitsPerSample !== 16 || channels < 1 || sampleRate < 8000 || dataOffset < 0 || dataSize < 2) {
    return null;
  }
  const frameBytes = channels * 2;
  const sampleCount = Math.floor(dataSize / frameBytes);
  if (sampleCount <= 0) return null;
  const samples = new Float32Array(sampleCount);
  for (let i = 0; i < sampleCount; i++) {
    let sum = 0;
    const base = dataOffset + i * frameBytes;
    for (let c = 0; c < channels; c++) {
      sum += buf.readInt16LE(base + c * 2) / 32768.0;
    }
    samples[i] = Math.max(-1, Math.min(1, sum / channels));
  }
  return { sampleRate, samples };
}

function buildWsFrame(sampleRate, float32Samples) {
  const samples = float32Samples instanceof Float32Array ? float32Samples : new Float32Array(0);
  const pcmBytes = samples.byteLength;
  const frame = Buffer.allocUnsafe(8 + pcmBytes);
  frame.writeInt32LE(Math.round(Number(sampleRate) || 16000), 0);
  frame.writeInt32LE(pcmBytes, 4);
  if (pcmBytes > 0) {
    Buffer.from(samples.buffer, samples.byteOffset, pcmBytes).copy(frame, 8);
  }
  return frame;
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const addr = srv.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      srv.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Failed to allocate free localhost port'));
      });
    });
  });
}

function waitForTcpReady(port, timeoutMs, isAlive) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const tryConnect = () => {
      if (!isAlive()) {
        reject(new Error('sherpa-onnx websocket server exited before becoming ready'));
        return;
      }
      const sock = net.createConnection({ host: '127.0.0.1', port });
      let done = false;
      const finish = (ok, err) => {
        if (done) return;
        done = true;
        try { sock.destroy(); } catch {}
        if (ok) resolve();
        else if (Date.now() >= deadline) reject(err || new Error('Timed out waiting for sherpa-onnx websocket server'));
        else setTimeout(tryConnect, 150);
      };
      sock.once('connect', () => finish(true));
      sock.once('error', (err) => finish(false, err));
      sock.setTimeout(500, () => finish(false, new Error('TCP probe timeout')));
    };
    tryConnect();
  });
}

function normalizeSenseVoiceLang(locale) {
  const s = String(locale || '').trim().toLowerCase();
  if (!s) return 'auto';
  if (s.startsWith('zh-hk') || s.startsWith('zh-mo') || s.startsWith('yue')) return 'yue';
  if (s.startsWith('zh')) return 'zh';
  if (s.startsWith('en')) return 'en';
  if (s.startsWith('ja')) return 'ja';
  if (s.startsWith('ko')) return 'ko';
  return 'auto';
}

function createLocalSttManager({
  getUserDataDir = () => '',
  fetchImpl = globalThis.fetch,
  emitProgress = () => {},
  platform = process.platform,
  arch = process.arch,
  idleTimeoutMs = 180000,
} = {}) {
  let installingModelId = '';
  let wsServerProc = null;
  let wsServerPort = 0;
  let wsServerKey = '';
  let wsReadyPromise = null;
  let wsWarnedFallback = false;
  let wsFailedUntil = 0;
  let wsIdleTimer = null;

  function clearWsIdleTimer() {
    if (wsIdleTimer) {
      clearTimeout(wsIdleTimer);
      wsIdleTimer = null;
    }
  }

  function touchWsIdleTimer() {
    clearWsIdleTimer();
    const waitMs = Number(idleTimeoutMs);
    if (!Number.isFinite(waitMs) || waitMs <= 0 || !wsServerProc) return;
    wsIdleTimer = setTimeout(() => {
      wsIdleTimer = null;
      stopServer();
    }, waitMs);
    if (typeof wsIdleTimer.unref === 'function') wsIdleTimer.unref();
  }

  function getRootDir() {
    const base = String(getUserDataDir?.() || '').trim();
    return base ? path.join(base, 'voice-stt') : '';
  }

  function getRuntimeDir() {
    const root = getRootDir();
    return root ? path.join(root, 'runtime') : '';
  }

  function getModelsDir() {
    const root = getRootDir();
    return root ? path.join(root, 'models') : '';
  }

  function getSherpaBinaryPath() {
    const asset = getSherpaRuntimeAsset(platform, arch);
    if (!asset.supported) return '';
    return findFileRecursive(getRuntimeDir(), asset.binName, 4);
  }

  function getSherpaWsBinaryPath() {
    const asset = getSherpaRuntimeAsset(platform, arch);
    if (!asset.supported || !asset.wsBinName) return '';
    return findFileRecursive(getRuntimeDir(), asset.wsBinName, 4);
  }

  function buildChildEnv(binPath) {
    const binDir = path.dirname(binPath);
    const libDir = path.resolve(binDir, '..', 'lib');
    const env = { ...process.env };
    if (platform === 'win32') {
      const add = [binDir, fs.existsSync(libDir) ? libDir : ''].filter(Boolean).join(';');
      const existingPath = env.PATH || env.Path || '';
      const merged = add + (existingPath ? `;${existingPath}` : '');
      env.PATH = merged;
      if ('Path' in env) env.Path = merged;
    } else if (platform === 'darwin') {
      const add = [binDir, fs.existsSync(libDir) ? libDir : ''].filter(Boolean).join(':');
      env.DYLD_LIBRARY_PATH = add + (env.DYLD_LIBRARY_PATH ? `:${env.DYLD_LIBRARY_PATH}` : '');
    } else if (platform === 'linux') {
      const add = [binDir, fs.existsSync(libDir) ? libDir : ''].filter(Boolean).join(':');
      env.LD_LIBRARY_PATH = add + (env.LD_LIBRARY_PATH ? `:${env.LD_LIBRARY_PATH}` : '');
    }
    return { binDir, env };
  }

  function stopServer() {
    clearWsIdleTimer();
    const proc = wsServerProc;
    wsServerProc = null;
    wsServerPort = 0;
    wsServerKey = '';
    wsReadyPromise = null;
    if (proc) {
      try { proc.kill('SIGTERM'); } catch {}
    }
  }

  function getModelDir(modelId) {
    const dir = getModelsDir();
    if (!dir) return '';
    const safeId = String(modelId || '').replace(/[^a-zA-Z0-9._-]/g, '');
    return path.join(dir, safeId);
  }

  function getModelFiles(modelId) {
    const spec = getLocalSttModelSpec(modelId);
    const modelDir = getModelDir(spec.id);
    if (!modelDir || !fs.existsSync(modelDir)) return { modelPath: '', tokensPath: '' };
    return {
      modelPath: findFileRecursive(modelDir, spec.modelFile, 3),
      tokensPath: findFileRecursive(modelDir, spec.tokensFile, 3),
    };
  }

  function isModelInstalled(modelId) {
    const { modelPath, tokensPath } = getModelFiles(modelId);
    if (!modelPath || !tokensPath) return false;
    try {
      return fs.statSync(modelPath).size > 1024 * 1024 && fs.statSync(tokensPath).size > 100;
    } catch {
      return false;
    }
  }

  function getLocalStatus() {
    const asset = getSherpaRuntimeAsset(platform, arch);
    const runtimeInstalled = Boolean(getSherpaBinaryPath());
    const models = LOCAL_STT_MODELS.map((m) => {
      const installed = isModelInstalled(m.id);
      return {
        id: m.id,
        name: m.name,
        langs: m.langs,
        sizeMB: m.sizeMB,
        installed,
        ready: runtimeInstalled && installed,
      };
    });
    const anyReady = models.some((m) => m.ready);
    return {
      ok: true,
      supported: asset.supported,
      runtimeInstalled,
      runtimeSizeMB: asset.sizeMB,
      installingModelId,
      ready: anyReady,
      models,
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

  async function extractTarBz2(archivePath, destDir) {
    fs.mkdirSync(destDir, { recursive: true });
    try {
      await execFileAsync('tar', ['-xjf', archivePath, '-C', destDir]);
    } catch (err) {
      if (platform === 'win32') {
        await execFileAsync('tar', ['-xf', archivePath, '-C', destDir]);
      } else {
        throw err;
      }
    }
  }

  async function ensureRuntimeInstalled(modelId) {
    const existing = getSherpaBinaryPath();
    if (existing) return existing;
    const asset = getSherpaRuntimeAsset(platform, arch);
    if (!asset.supported) {
      throw new Error(`Unsupported platform for offline STT: ${platform}/${arch}`);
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
      emitProgress({ modelId, stage: 'runtime', percent: pct, downloadedBytes: done, totalBytes: total });
    });

    emitProgress({ modelId, stage: 'extracting', percent: 100, downloadedBytes: 0, totalBytes: 0 });
    try {
      await extractTarBz2(archivePath, runtimeDir);
    } finally {
      try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch {}
    }

    const binPath = getSherpaBinaryPath();
    if (!binPath) {
      throw new Error('sherpa-onnx-offline binary not found after extraction');
    }
    const wsBinPath = getSherpaWsBinaryPath();
    if (platform !== 'win32') {
      try { fs.chmodSync(binPath, 0o755); } catch {}
      if (wsBinPath) { try { fs.chmodSync(wsBinPath, 0o755); } catch {} }
    }
    if (platform === 'darwin') {
      try { await execFileAsync('xattr', ['-dr', 'com.apple.quarantine', runtimeDir]); } catch {}
    }
    wsWarnedFallback = false;
    return binPath;
  }

  async function installLocalModel(modelId = 'sense-voice-int8') {
    const spec = getLocalSttModelSpec(modelId);
    if (!spec) return { ok: false, error: 'Unknown local STT model' };
    if (installingModelId) {
      return { ok: false, errorCode: 'busy', error: 'Another STT model is currently installing' };
    }
    const rootDir = getRootDir();
    if (!rootDir) return { ok: false, error: 'User data directory unavailable' };

    installingModelId = spec.id;
    try {
      emitProgress({ modelId: spec.id, stage: 'runtime', percent: 0, downloadedBytes: 0, totalBytes: 0 });
      await ensureRuntimeInstalled(spec.id);

      if (!isModelInstalled(spec.id)) {
        const modelDir = getModelDir(spec.id);
        fs.mkdirSync(modelDir, { recursive: true });
        const archivePath = path.join(modelDir, spec.file);
        emitProgress({ modelId: spec.id, stage: 'model', percent: 0, downloadedBytes: 0, totalBytes: 0 });
        let lastEmit = 0;
        await downloadFileTo(spec.url, archivePath, (done, total) => {
          const now = Date.now();
          if (now - lastEmit < 120 && done < total) return;
          lastEmit = now;
          const pct = total > 0 ? Math.min(98, Math.round((done / total) * 100)) : 0;
          emitProgress({ modelId: spec.id, stage: 'model', percent: pct, downloadedBytes: done, totalBytes: total });
        });

        emitProgress({ modelId: spec.id, stage: 'extracting', percent: 100, downloadedBytes: 0, totalBytes: 0 });
        try {
          await extractTarBz2(archivePath, modelDir);
        } finally {
          try { if (fs.existsSync(archivePath)) fs.unlinkSync(archivePath); } catch {}
        }
        if (!isModelInstalled(spec.id)) {
          throw new Error('SenseVoice model files not found after extraction');
        }
      }

      emitProgress({ modelId: spec.id, stage: 'done', percent: 100, downloadedBytes: 0, totalBytes: 0 });
      return { ok: true, modelId: spec.id, status: getLocalStatus() };
    } catch (err) {
      const msg = String(err?.message || 'Failed to install offline STT model');
      emitProgress({ modelId: spec.id, stage: 'error', percent: 0, error: msg });
      return { ok: false, errorCode: 'install_failed', error: msg };
    } finally {
      installingModelId = '';
    }
  }

  function deleteLocalModel(modelId = 'sense-voice-int8') {
    stopServer();
    const modelDir = getModelDir(modelId);
    try {
      if (modelDir && fs.existsSync(modelDir)) fs.rmSync(modelDir, { recursive: true, force: true });
    } catch {}
    return { ok: true, modelId, status: getLocalStatus() };
  }

  async function ensureWsServerReady({ wsBinPath, modelPath, tokensPath, lang, modelId, numThreads }) {
    const key = `${modelId}|${lang}`;
    if (wsServerProc && wsServerPort > 0 && wsServerKey === key && wsReadyPromise && wsServerProc.exitCode === null) {
      await wsReadyPromise;
      return wsServerPort;
    }

    stopServer();
    const port = await getFreePort();
    const { binDir, env } = buildChildEnv(wsBinPath);
    if (platform !== 'win32') {
      try { fs.chmodSync(wsBinPath, 0o755); } catch {}
    }

    const args = [
      `--tokens=${tokensPath}`,
      `--sense-voice-model=${modelPath}`,
      '--sense-voice-use-itn=1',
      `--sense-voice-language=${lang}`,
      `--num-threads=${numThreads}`,
      `--port=${port}`,
    ];

    const proc = spawn(wsBinPath, args, {
      cwd: binDir,
      env,
      stdio: ['ignore', 'pipe', 'pipe'],
      windowsHide: true,
    });
    if (typeof proc.unref === 'function') proc.unref();

    let lastOutput = '';
    const appendOutput = (d) => {
      if (lastOutput.length < 512) lastOutput += d.toString('utf8');
    };
    proc.stdout?.on('data', appendOutput);
    proc.stderr?.on('data', appendOutput);

    wsServerProc = proc;
    wsServerPort = port;
    wsServerKey = key;

    const clearIfCurrent = () => {
      if (wsServerProc === proc) {
        wsServerProc = null;
        wsServerPort = 0;
        wsServerKey = '';
        wsReadyPromise = null;
      }
    };
    proc.once('error', clearIfCurrent);
    proc.once('exit', clearIfCurrent);

    const startTimeoutMs = platform === 'win32' ? 45000 : 25000;
    const readyPromise = waitForTcpReady(port, startTimeoutMs, () => wsServerProc === proc && proc.exitCode === null);
    wsReadyPromise = readyPromise;
    try {
      await readyPromise;
      wsFailedUntil = 0;
      touchWsIdleTimer();
      return port;
    } catch (err) {
      stopServer();
      wsFailedUntil = Date.now() + 60000;
      const detail = lastOutput.trim().slice(0, 200);
      throw new Error(detail ? `${err?.message || 'WS start failed'}: ${detail}` : (err?.message || 'WS start failed'));
    }
  }

  async function transcribeViaWs(buf, ctx) {
    const WsCtor = globalThis.WebSocket;
    if (typeof WsCtor !== 'function') throw new Error('WebSocket API unavailable');
    const decoded = decodePcm16Wav(buf);
    if (!decoded) throw new Error('Unsupported WAV format for websocket STT');
    const port = await ensureWsServerReady(ctx);
    touchWsIdleTimer();
    const frame = buildWsFrame(decoded.sampleRate, decoded.samples);

    return await new Promise((resolve, reject) => {
      let settled = false;
      let ws = null;
      const timer = setTimeout(() => {
        finish(false, new Error('sherpa-onnx websocket transcription timed out'));
      }, 15000);
      if (typeof timer.unref === 'function') timer.unref();

      const finish = (ok, val) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (ws) {
          try { ws.onopen = null; ws.onmessage = null; ws.onerror = null; ws.onclose = null; } catch {}
          try { if (ws.readyState === 1) ws.send('Done'); } catch {}
          try { ws.close(); } catch {}
          ws = null;
        }
        if (ok) resolve(val);
        else reject(val);
      };

      try {
        ws = new WsCtor(`ws://127.0.0.1:${port}`);
        ws.binaryType = 'arraybuffer';
        ws.onopen = () => {
          try { ws.send(frame); } catch (err) { finish(false, err); }
        };
        ws.onmessage = (ev) => {
          const text = parseSherpaWsReply(ev?.data);
          finish(true, text);
        };
        ws.onerror = () => {
          finish(false, new Error('sherpa-onnx websocket connection error'));
        };
        ws.onclose = () => {
          if (!settled) finish(false, new Error('sherpa-onnx websocket closed before reply'));
        };
      } catch (err) {
        finish(false, err);
      }
    });
  }

  async function transcribeLocal({ audioBase64 = '', locale = 'zh-CN', modelId = 'sense-voice-int8', wsOnly = false } = {}) {
    const cleanB64 = String(audioBase64 || '').trim();
    if (!cleanB64) return { ok: false, errorCode: 'empty_audio', error: 'Empty audio' };
    const spec = getLocalSttModelSpec(modelId);
    const binPath = getSherpaBinaryPath();
    const { modelPath, tokensPath } = getModelFiles(spec.id);
    if (!binPath || !modelPath || !tokensPath || !isModelInstalled(spec.id)) {
      return { ok: false, errorCode: 'not_installed', error: 'Offline STT model is not installed yet' };
    }

    const buf = Buffer.from(cleanB64, 'base64');
    if (buf.length <= 44) {
      return { ok: false, errorCode: 'empty_audio', error: 'Audio buffer too short' };
    }

    const lang = normalizeSenseVoiceLang(locale);
    const numThreads = getOptimalThreadCount();
    const wsBinPath = getSherpaWsBinaryPath();
    const wsWarmNow = Boolean(wsServerProc && wsServerPort > 0 && wsServerProc.exitCode === null && wsReadyPromise);

    if (wsOnly) {
      if (!wsBinPath || !wsWarmNow || Date.now() < wsFailedUntil || typeof globalThis.WebSocket !== 'function') {
        return { ok: false, errorCode: 'ws_not_ready', error: 'Warm websocket STT worker is not ready' };
      }
      try {
        const text = await transcribeViaWs(buf, { wsBinPath, modelPath, tokensPath, lang, modelId: spec.id, numThreads });
        return { ok: true, text, provider: 'local-sherpa', model: spec.id, mode: 'ws' };
      } catch (err) {
        return { ok: false, errorCode: 'ws_not_ready', error: String(err?.message || err).slice(0, 200) };
      }
    }

    if (wsBinPath && Date.now() >= wsFailedUntil && typeof globalThis.WebSocket === 'function') {
      try {
        const text = await transcribeViaWs(buf, { wsBinPath, modelPath, tokensPath, lang, modelId: spec.id, numThreads });
        return { ok: true, text, provider: 'local-sherpa', model: spec.id, mode: 'ws' };
      } catch (err) {
        if (!wsWarnedFallback) {
          wsWarnedFallback = true;
          console.warn('[agent-voice-stt-local] warm ws worker unavailable, falling back to cli:', String(err?.message || err).slice(0, 200));
        }
      }
    }

    const tmpWav = path.join(os.tmpdir(), `panvo-stt-${Date.now()}-${Math.random().toString(36).slice(2, 7)}.wav`);
    try {
      fs.writeFileSync(tmpWav, buf);
    } catch (err) {
      return { ok: false, errorCode: 'io_error', error: err?.message || 'Failed to write temp WAV' };
    }

    const { binDir, env } = buildChildEnv(binPath);
    const args = [
      `--tokens=${tokensPath}`,
      `--sense-voice-model=${modelPath}`,
      '--sense-voice-use-itn=1',
      `--sense-voice-language=${lang}`,
      `--num-threads=${numThreads}`,
      '--debug=0',
      tmpWav,
    ];

    return await new Promise((resolve) => {
      let stdout = '';
      let stderr = '';
      const child = spawn(binPath, args, {
        cwd: binDir,
        env,
        stdio: ['ignore', 'pipe', 'pipe'],
        windowsHide: true,
      });

      child.stdout.on('data', (d) => { stdout += d.toString('utf8'); });
      child.stderr.on('data', (d) => { stderr += d.toString('utf8'); });

      const timeout = setTimeout(() => {
        try { child.kill('SIGKILL'); } catch {}
      }, 30000);
      if (typeof timeout.unref === 'function') timeout.unref();

      const cleanup = () => {
        clearTimeout(timeout);
        try { if (fs.existsSync(tmpWav)) fs.unlinkSync(tmpWav); } catch {}
      };

      child.on('error', (err) => {
        cleanup();
        resolve({ ok: false, errorCode: 'spawn_error', error: err?.message || 'Failed to launch sherpa-onnx-offline' });
      });

      child.on('close', (code) => {
        cleanup();
        if (code !== 0) {
          resolve({
            ok: false,
            errorCode: 'stt_failed',
            error: stderr.trim().slice(0, 240) || `sherpa-onnx-offline exited with code ${code}`,
          });
          return;
        }
        const text = parseSherpaOfflineOutput(stdout + '\n' + stderr);
        resolve({ ok: true, text, provider: 'local-sherpa', model: spec.id, mode: 'cli' });
      });
    });
  }

  async function warmup({ locale = 'zh-CN', modelId = 'sense-voice-int8' } = {}) {
    if (typeof globalThis.WebSocket !== 'function') return { ok: false, reason: 'no_ws' };
    const spec = getLocalSttModelSpec(modelId);
    const wsBinPath = getSherpaWsBinaryPath();
    const { modelPath, tokensPath } = getModelFiles(spec.id);
    if (!wsBinPath || !modelPath || !tokensPath || !isModelInstalled(spec.id)) {
      return { ok: false, reason: 'not_ready' };
    }
    const lang = normalizeSenseVoiceLang(locale);
    const key = `${spec.id}|${lang}`;
    if (wsServerProc && wsServerPort > 0 && wsServerKey === key && wsReadyPromise && wsServerProc.exitCode === null) {
      return { ok: true, alreadyWarm: true };
    }
    const numThreads = getOptimalThreadCount();
    try {
      await ensureWsServerReady({ wsBinPath, modelPath, tokensPath, lang, modelId: spec.id, numThreads });
      return { ok: true, alreadyWarm: false };
    } catch (err) {
      return { ok: false, error: String(err?.message || err).slice(0, 200) };
    }
  }

  return {
    getLocalStatus,
    installLocalModel,
    deleteLocalModel,
    transcribeLocal,
    warmup,
    stopServer,
  };
}

module.exports = {
  LOCAL_STT_MODELS,
  SHERPA_RELEASE_TAG,
  getLocalSttModelSpec,
  getOptimalThreadCount,
  getSherpaRuntimeAsset,
  parseSherpaOfflineOutput,
  parseSherpaWsReply,
  decodePcm16Wav,
  buildWsFrame,
  normalizeSenseVoiceLang,
  createLocalSttManager,
};
