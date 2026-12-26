'use strict';
const { spawn } = require('child_process');

const PS_SCRIPT = [
  "Add-Type -TypeDefinition @'",
  'using System;',
  'using System.Runtime.InteropServices;',
  'using System.Threading;',
  'public static class PanvoModWatch {',
  '  [DllImport("user32.dll")]',
  '  static extern short GetAsyncKeyState(int vKey);',
  '  static bool Down(int vk) { return (GetAsyncKeyState(vk) & 0x8000) != 0; }',
  '  static bool AnyModDown() {',
  '    return Down(0x12) || Down(0x11) || Down(0x5B) || Down(0x5C);',
  '  }',
  '  public static void Run() {',
  '    Console.WriteLine("READY");',
  '    Console.Out.Flush();',
  '    while (Console.ReadLine() != null) {',
  '      while (AnyModDown()) { Thread.Sleep(16); }',
  '      Console.WriteLine("UP");',
  '      Console.Out.Flush();',
  '    }',
  '  }',
  '}',
  "'@",
  '[PanvoModWatch]::Run()',
].join('\n');

function createWinModWatch({ onRelease } = {}) {
  if (process.platform !== 'win32') {
    return { warmup() {}, arm() {}, disarm() {}, dispose() {} };
  }
  let proc = null;
  let ready = false;
  let watching = false;
  let armed = false;
  let pendingArm = false;
  let disposed = false;
  let buf = '';

  function ensureProc() {
    if (proc || disposed) return;
    try {
      const encoded = Buffer.from(PS_SCRIPT, 'utf16le').toString('base64');
      proc = spawn('powershell.exe', [
        '-NoProfile',
        '-NonInteractive',
        '-ExecutionPolicy', 'Bypass',
        '-WindowStyle', 'Hidden',
        '-EncodedCommand', encoded,
      ], {
        stdio: ['pipe', 'pipe', 'ignore'],
        windowsHide: true,
      });
      proc.unref?.();
      proc.stdout.setEncoding('utf8');
      proc.stdout.on('data', (chunk) => {
        buf += chunk;
        let idx;
        while ((idx = buf.indexOf('\n')) !== -1) {
          const line = buf.slice(0, idx).trim();
          buf = buf.slice(idx + 1);
          if (line === 'READY') {
            ready = true;
            if (pendingArm && armed) {
              pendingArm = false;
              sendWatch();
            }
          } else if (line === 'UP') {
            watching = false;
            if (armed) {
              armed = false;
              try { onRelease?.(); } catch {}
            }
          }
        }
      });
      const cleanup = () => {
        proc = null;
        ready = false;
        watching = false;
        pendingArm = false;
        buf = '';
      };
      proc.on('error', cleanup);
      proc.on('exit', cleanup);
    } catch {
      proc = null;
    }
  }

  function sendWatch() {
    if (!proc || !ready || watching) return;
    try {
      watching = true;
      proc.stdin.write('W\n');
    } catch {
      watching = false;
    }
  }

  return {
    warmup() {
      ensureProc();
    },
    arm() {
      armed = true;
      ensureProc();
      if (ready) {
        pendingArm = false;
        sendWatch();
      } else {
        pendingArm = true;
      }
    },
    disarm() {
      armed = false;
      pendingArm = false;
    },
    dispose() {
      disposed = true;
      armed = false;
      pendingArm = false;
      watching = false;
      if (proc) {
        try { proc.kill(); } catch {}
        proc = null;
      }
    },
  };
}

module.exports = { createWinModWatch };
