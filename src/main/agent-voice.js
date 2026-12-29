'use strict';

// Panvo Built-in AI Assistant — System Speech-to-Text Bridge
// macOS: spawns native SFSpeechRecognizer helper (src/native/panvo_mac_speech)
// Windows: uses built-in PowerShell System.Speech.Recognition engine

const fs = require('node:fs');
const path = require('node:path');
const { spawn } = require('node:child_process');

function normalizeSpeechLocale(raw) {
  const s = String(raw || '').trim();
  if (/^zh[-_]?(tw|hk|mo|hant)/i.test(s)) return 'zh-TW';
  if (/^zh/i.test(s)) return 'zh-CN';
  if (/^en/i.test(s)) return 'en-US';
  return 'zh-CN';
}

function resolveMacHelperPath(baseDir = __dirname) {
  const candidates = [
    path.join(baseDir, '..', 'native', 'panvo_mac_speech'),
    path.join(process.cwd(), 'src', 'native', 'panvo_mac_speech'),
  ];
  for (const p of candidates) {
    try {
      if (fs.existsSync(p)) return p;
    } catch {}
  }
  return '';
}

const MAX_STDOUT_BUF_CHARS = 64 * 1024;

function buildWindowsSpeechScript(locale) {
  const culture = normalizeSpeechLocale(locale);
  return [
    '$ErrorActionPreference = "Stop"',
    '$rec = $null',
    'try {',
    '  Add-Type -AssemblyName System.Speech',
    `  $ci = New-Object System.Globalization.CultureInfo("${culture}")`,
    '  try { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine($ci) } catch { $rec = New-Object System.Speech.Recognition.SpeechRecognitionEngine }',
    '  $rec.LoadGrammar((New-Object System.Speech.Recognition.DictationGrammar))',
    '  try { $rec.EndSilenceTimeout = [TimeSpan]::FromMilliseconds(600) } catch {}',
    '  try { $rec.EndSilenceTimeoutAmbiguous = [TimeSpan]::FromMilliseconds(800) } catch {}',
    '  $rec.SetInputToDefaultAudioDevice()',
    '  [Console]::OutputEncoding = [System.Text.Encoding]::UTF8',
    '  Register-ObjectEvent -InputObject $rec -EventName SpeechHypothesized -SourceIdentifier "PanvoHyp" | Out-Null',
    '  Register-ObjectEvent -InputObject $rec -EventName SpeechRecognized -SourceIdentifier "PanvoRec" | Out-Null',
    '  Register-ObjectEvent -InputObject $rec -EventName RecognizeCompleted -SourceIdentifier "PanvoDone" | Out-Null',
    '  $rec.RecognizeAsync([System.Speech.Recognition.RecognizeMode]::Multiple)',
    '  $ready = @{ type = "ready"; locale = $rec.RecognizerInfo.Culture.Name } | ConvertTo-Json -Compress',
    '  Write-Output $ready',
    '  [Console]::Out.Flush()',
    '  while ($true) {',
    '    $evt = Wait-Event -Timeout 1',
    '    if ($null -eq $evt) { continue }',
    '    try {',
    '      $src = $evt.SourceIdentifier',
    '      if ($src -eq "PanvoHyp") {',
    '        $txt = $evt.SourceEventArgs.Result.Text',
    '        if ($txt) {',
    '          $ev = @{ type = "partial"; text = $txt } | ConvertTo-Json -Compress',
    '          Write-Output $ev',
    '          [Console]::Out.Flush()',
    '        }',
    '      } elseif ($src -eq "PanvoRec") {',
    '        $txt = $evt.SourceEventArgs.Result.Text',
    '        if ($txt) {',
    '          $ev = @{ type = "final"; text = $txt } | ConvertTo-Json -Compress',
    '          Write-Output $ev',
    '          [Console]::Out.Flush()',
    '        }',
    '      } elseif ($src -eq "PanvoDone") {',
    '        if ($evt.SourceEventArgs.Error) {',
    '          $err = @{ type = "error"; code = "recognition_error"; message = $evt.SourceEventArgs.Error.Message } | ConvertTo-Json -Compress',
    '          Write-Output $err',
    '          [Console]::Out.Flush()',
    '          break',
    '        }',
    '      }',
    '    } finally {',
    '      Remove-Event -EventIdentifier $evt.EventIdentifier -ErrorAction SilentlyContinue',
    '    }',
    '  }',
    '} catch {',
    '  $err = @{ type = "error"; code = "unavailable"; message = $_.Exception.Message } | ConvertTo-Json -Compress',
    '  Write-Output $err',
    '  [Console]::Out.Flush()',
    '  exit 1',
    '} finally {',
    '  try { Unregister-Event -SourceIdentifier "PanvoHyp" -ErrorAction SilentlyContinue } catch {}',
    '  try { Unregister-Event -SourceIdentifier "PanvoRec" -ErrorAction SilentlyContinue } catch {}',
    '  try { Unregister-Event -SourceIdentifier "PanvoDone" -ErrorAction SilentlyContinue } catch {}',
    '  if ($null -ne $rec) {',
    '    try { $rec.RecognizeAsyncCancel() } catch {}',
    '    try { $rec.Dispose() } catch {}',
    '  }',
    '}',
  ].join('\n');
}

function createAgentVoiceManager({ emitEvent = () => {}, platform = process.platform, helperPath = '', spawnImpl = spawn } = {}) {
  let activeProc = null;
  let activeSessionId = 0;
  let activeKeepAlive = false;
  let activeLocale = '';
  let startSeq = 0;
  let stdoutBuf = '';
  let lastText = '';

  function getCapabilities() {
    if (platform === 'darwin') {
      const bin = helperPath || resolveMacHelperPath();
      return {
        sttSupported: Boolean(bin),
        ttsSupported: true,
        platform,
        engine: 'macos-speech',
        hasNativeHelper: Boolean(bin),
      };
    }
    if (platform === 'win32') {
      return {
        sttSupported: true,
        ttsSupported: true,
        platform,
        engine: 'windows-speech',
        hasNativeHelper: false,
      };
    }
    return {
      sttSupported: false,
      ttsSupported: true,
      platform,
      engine: 'unsupported',
      hasNativeHelper: false,
    };
  }

  function isWarmProcessReusable(locale, keepAlive) {
    return Boolean(
      keepAlive
      && activeKeepAlive
      && platform === 'darwin'
      && activeProc
      && activeProc.exitCode === null
      && !activeProc.killed
      && activeLocale === locale
      && activeProc.stdin
      && !activeProc.stdin.destroyed
      && activeProc.stdin.writable
    );
  }

  function killActive(silent = false) {
    const proc = activeProc;
    const sid = activeSessionId;
    const wasKeepAlive = activeKeepAlive;
    activeProc = null;
    activeKeepAlive = false;
    activeLocale = '';
    stdoutBuf = '';
    if (proc) {
      if (wasKeepAlive && proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
        try {
          proc.stdin.write('quit\n');
          proc.stdin.end();
        } catch {}
      }
      try { proc.kill('SIGTERM'); } catch {}
      const killTimer = setTimeout(() => {
        try { if (proc.exitCode === null && !proc.killed) proc.kill('SIGKILL'); } catch {}
      }, 450);
      killTimer.unref?.();
      if (!silent) {
        emitEvent({ type: 'stopped', sessionId: sid, text: lastText });
      }
    }
    return { ok: true, text: lastText };
  }

  function killActiveAndWait(silent = true) {
    const proc = activeProc;
    const sid = activeSessionId;
    const wasKeepAlive = activeKeepAlive;
    activeProc = null;
    activeKeepAlive = false;
    activeLocale = '';
    stdoutBuf = '';
    if (!proc || proc.exitCode !== null) {
      return Promise.resolve();
    }
    if (!silent) {
      emitEvent({ type: 'stopped', sessionId: sid, text: lastText });
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(termTimer);
        clearTimeout(hardTimer);
        resolve();
      };
      proc.once('exit', finish);
      if (wasKeepAlive && proc.stdin && !proc.stdin.destroyed && proc.stdin.writable) {
        try {
          proc.stdin.write('quit\n');
          proc.stdin.end();
        } catch {}
      }
      try { proc.kill('SIGTERM'); } catch { finish(); return; }
      const termTimer = setTimeout(() => {
        try { if (proc.exitCode === null) proc.kill('SIGKILL'); } catch {}
      }, 320);
      const hardTimer = setTimeout(finish, 460);
    });
  }

  async function start(opts = {}) {
    const caps = getCapabilities();
    if (!caps.sttSupported) {
      return { ok: false, errorCode: 'UNSUPPORTED', error: 'System speech recognition is not available on this platform.' };
    }

    const locale = normalizeSpeechLocale(opts.locale || 'zh-CN');
    const keepAlive = Boolean(opts.keepAlive && platform === 'darwin');

    // Fast warm resume: reuse already-running keep-alive AVAudioEngine process (<20ms)
    if (isWarmProcessReusable(locale, keepAlive)) {
      startSeq += 1;
      activeSessionId += 1;
      const sid = activeSessionId;
      lastText = '';
      try {
        activeProc.stdin.write('listen\n');
        console.info(`[agent-voice] warm-resume sid=${sid} locale=${locale} engine=${caps.engine}`);
        return { ok: true, sessionId: sid, locale, engine: caps.engine, warm: true };
      } catch (err) {
        console.warn('[agent-voice] warm-resume write failed, respawning:', err?.message || err);
      }
    }

    const mySeq = ++startSeq;
    await killActiveAndWait(true);
    if (mySeq !== startSeq) {
      return { ok: false, errorCode: 'SUPERSEDED', error: 'Voice start superseded' };
    }

    activeSessionId += 1;
    const sid = activeSessionId;
    lastText = '';
    stdoutBuf = '';

    let proc = null;
    try {
      if (platform === 'darwin') {
        const bin = helperPath || resolveMacHelperPath();
        const args = ['--locale', locale];
        if (keepAlive) args.push('--keep-alive');
        proc = spawnImpl(bin, args, {
          stdio: [keepAlive ? 'pipe' : 'ignore', 'pipe', 'pipe'],
        });
      } else if (platform === 'win32') {
        const script = buildWindowsSpeechScript(locale);
        proc = spawnImpl('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', script], {
          stdio: ['ignore', 'pipe', 'pipe'],
          windowsHide: true,
        });
      }
    } catch (err) {
      console.warn('[agent-voice] spawn failed:', err?.message || err);
      return { ok: false, errorCode: 'SPAWN_FAILED', error: err?.message || String(err) };
    }

    if (!proc) {
      return { ok: false, errorCode: 'SPAWN_FAILED', error: 'Unable to start speech helper' };
    }

    activeProc = proc;
    activeKeepAlive = keepAlive;
    activeLocale = locale;
    const startedAt = Date.now();
    let firstPartialMs = -1;
    let maxRms = 0;
    let levelFrames = 0;
    let stderrTail = '';
    let stdoutOverflow = false;
    console.info(`[agent-voice] start sid=${sid} locale=${locale} engine=${caps.engine} keepAlive=${keepAlive}`);

    proc.stdout?.on('data', (chunk) => {
      if (proc !== activeProc) return;
      const curSid = activeSessionId;
      let text = String(chunk || '');
      if (!text) return;

      if (stdoutOverflow) {
        const nl = text.indexOf('\n');
        if (nl === -1) return;
        stdoutOverflow = false;
        text = text.slice(nl + 1);
        if (!text) return;
      }

      if (stdoutBuf.length + text.length > MAX_STDOUT_BUF_CHARS) {
        const firstNl = text.indexOf('\n');
        if (firstNl === -1) {
          console.warn(`[agent-voice] stdout exceeded ${MAX_STDOUT_BUF_CHARS} chars without newline; dropping dirty buffer (sid=${curSid})`);
          stdoutBuf = '';
          stdoutOverflow = true;
          return;
        }
        if (stdoutBuf.length + firstNl > MAX_STDOUT_BUF_CHARS) {
          console.warn(`[agent-voice] stdout line exceeded ${MAX_STDOUT_BUF_CHARS} chars; dropping oversized line (sid=${curSid})`);
          stdoutBuf = '';
          text = text.slice(firstNl + 1);
          if (!text) return;
        }
      }

      stdoutBuf += text;
      let nl = stdoutBuf.indexOf('\n');
      while (nl !== -1) {
        const line = stdoutBuf.slice(0, nl).trim();
        stdoutBuf = stdoutBuf.slice(nl + 1);
        if (line && line.length <= MAX_STDOUT_BUF_CHARS) {
          try {
            const ev = JSON.parse(line);
            if (ev && typeof ev === 'object') {
              if (ev.type === 'level') {
                levelFrames += 1;
                const r = Number(ev.rms) || 0;
                if (r > maxRms) maxRms = r;
              } else if (ev.type === 'ready') {
                console.info(`[agent-voice] ready sid=${curSid} locale=${ev.locale || locale} rate=${ev.sampleRate || 0} ch=${ev.channels || 0} onDevice=${Boolean(ev.onDeviceSupported)} onDeviceUsed=${Boolean(ev.onDeviceUsed)} firstAudioMs=${ev.firstAudioMs ?? (Date.now() - startedAt)} warm=${Boolean(ev.warm)}`);
              } else if (ev.type === 'error') {
                console.warn(`[agent-voice] error sid=${curSid} code=${ev.code || ''} msg=${String(ev.message || '').slice(0, 240)}`);
              } else if ((ev.type === 'partial' || ev.type === 'final') && typeof ev.text === 'string') {
                if (firstPartialMs < 0 && ev.text.trim()) {
                  firstPartialMs = Date.now() - startedAt;
                }
                lastText = ev.text;
              }
              emitEvent({ ...ev, sessionId: curSid });
            }
          } catch {}
        }
        nl = stdoutBuf.indexOf('\n');
      }
      if (stdoutBuf.length > MAX_STDOUT_BUF_CHARS) {
        console.warn(`[agent-voice] stdout trailing buffer exceeded ${MAX_STDOUT_BUF_CHARS} chars without newline; dropping dirty buffer (sid=${curSid})`);
        stdoutBuf = '';
        stdoutOverflow = true;
      }
    });

    proc.stderr?.on('data', (chunk) => {
      const s = String(chunk || '').trim();
      if (s) stderrTail = (stderrTail + ' ' + s).trim().slice(-320);
    });

    proc.on('error', (err) => {
      if (proc !== activeProc) return;
      const curSid = activeSessionId;
      activeProc = null;
      activeKeepAlive = false;
      activeLocale = '';
      console.warn(`[agent-voice] proc error sid=${curSid}:`, err?.message || err);
      emitEvent({ type: 'error', sessionId: curSid, code: 'spawn_error', message: err?.message || String(err) });
    });

    proc.on('exit', (code) => {
      if (proc !== activeProc) return;
      const curSid = activeSessionId;
      activeProc = null;
      activeKeepAlive = false;
      activeLocale = '';
      console.info(`[agent-voice] exit sid=${curSid} code=${code ?? 0} frames=${levelFrames} maxRms=${maxRms.toFixed(4)} textLen=${lastText.length} firstPartialMs=${firstPartialMs}${stderrTail ? ' stderr=' + stderrTail : ''}`);
      emitEvent({ type: 'stopped', sessionId: curSid, code: code ?? 0, text: lastText });
    });

    return { ok: true, sessionId: sid, locale, engine: caps.engine, warm: false };
  }

  function pause() {
    if (
      activeKeepAlive
      && activeProc
      && activeProc.exitCode === null
      && !activeProc.killed
      && activeProc.stdin
      && !activeProc.stdin.destroyed
      && activeProc.stdin.writable
    ) {
      try {
        activeProc.stdin.write('pause\n');
        return { ok: true, paused: true, text: lastText };
      } catch (err) {
        console.warn('[agent-voice] pause write failed, killing active:', err?.message || err);
      }
    }
    return killActive(true);
  }

  function stop() {
    startSeq += 1;
    return killActive(false);
  }

  function isActive() {
    return Boolean(activeProc);
  }

  return {
    getCapabilities,
    start,
    pause,
    stop,
    isActive,
  };
}

module.exports = {
  MAX_STDOUT_BUF_CHARS,
  normalizeSpeechLocale,
  resolveMacHelperPath,
  buildWindowsSpeechScript,
  createAgentVoiceManager,
};
