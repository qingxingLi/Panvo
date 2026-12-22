#!/usr/bin/env node
'use strict';
/**
 * Panvo Windows packager (zero external build dependencies)
 *
 * Produces:
 *   - dist/Panvo-win32-<arch>/                       (unpacked portable directory)
 *   - dist/Panvo-<version>-win-<arch>-portable.zip   (portable ZIP + .sha256)
 *   - dist/Panvo-Setup-<version>-win-<arch>.exe      (NSIS installer + .sha256, when `makensis` is available)
 *
 * Usage:
 *   node scripts/build-win.js [--arch=x64|arm64] [--skip-zip] [--skip-nsis]
 */
const fs = require('fs');
const path = require('path');
const https = require('https');
const crypto = require('crypto');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const PKG = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const VERSION = PKG.version || '1.0.0';
const ELECTRON_VER = String(PKG.devDependencies?.electron || '45.7.0').replace(/^[^0-9]*/, '');

const args = process.argv.slice(2);
const archArg = (args.find(a => a.startsWith('--arch=')) || '').split('=')[1];
const ARCH = archArg || (process.arch === 'arm64' && process.platform === 'win32' ? 'arm64' : 'x64');
if (!['x64', 'arm64'].includes(ARCH)) {
  console.error(`[build:win] Unsupported Windows arch "${ARCH}". Supported: x64, arm64`);
  process.exit(1);
}
const SKIP_ZIP = args.includes('--skip-zip');
const SKIP_NSIS = args.includes('--skip-nsis');
const REQUIRE_NSIS = args.includes('--require-nsis');

const CACHE_DIR = path.join(ROOT, '.cache', 'electron');
const DIST_DIR = path.join(ROOT, 'dist');
const STAGE_DIR = path.join(DIST_DIR, `Panvo-win32-${ARCH}`);
const RESOURCES_APP = path.join(STAGE_DIR, 'resources', 'app');
const ICO_PATH = path.join(ROOT, 'build', 'icon.ico');

function run(cmd, cmdArgs, opts = {}) {
  console.log(`> ${cmd} ${cmdArgs.join(' ')}`);
  execFileSync(cmd, cmdArgs, { stdio: 'inherit', ...opts });
}

function downloadFile(url, destPath) {
  return new Promise((resolve, reject) => {
    const tmp = destPath + '.part';
    const follow = (curUrl, redirects = 0) => {
      if (redirects > 8) return reject(new Error('Too many redirects'));
      https.get(curUrl, { headers: { 'User-Agent': `Panvo-Builder/${VERSION}` } }, res => {
        if (res.statusCode >= 300 && res.statusCode < 400 && res.headers.location) {
          res.resume();
          return follow(new URL(res.headers.location, curUrl).href, redirects + 1);
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`HTTP ${res.statusCode} for ${curUrl}`));
        }
        const total = Number(res.headers['content-length'] || 0);
        let received = 0;
        let lastPct = -1;
        const ws = fs.createWriteStream(tmp);
        res.on('data', chunk => {
          received += chunk.length;
          if (total > 0) {
            const pct = Math.floor((received / total) * 100);
            if (pct !== lastPct && pct % 10 === 0) {
              lastPct = pct;
              process.stdout.write(`  downloading Electron ${ELECTRON_VER} (${ARCH}): ${pct}%\r`);
            }
          }
        });
        res.pipe(ws);
        ws.on('finish', () => {
          ws.close(() => {
            if (total > 0) process.stdout.write('\n');
            fs.renameSync(tmp, destPath);
            resolve(destPath);
          });
        });
        ws.on('error', err => { try { fs.unlinkSync(tmp); } catch {} reject(err); });
      }).on('error', err => { try { fs.unlinkSync(tmp); } catch {} reject(err); });
    };
    follow(url);
  });
}

async function ensureElectronZip() {
  fs.mkdirSync(CACHE_DIR, { recursive: true });
  const zipName = `electron-v${ELECTRON_VER}-win32-${ARCH}.zip`;
  const zipPath = path.join(CACHE_DIR, zipName);
  if (fs.existsSync(zipPath) && fs.statSync(zipPath).size > 10 * 1024 * 1024) {
    console.log(`[build:win] Using cached ${zipName}`);
    return zipPath;
  }
  const mirrorBase = process.env.ELECTRON_MIRROR || 'https://github.com/electron/electron/releases/download';
  const url = `${mirrorBase.replace(/\/$/, '')}/v${ELECTRON_VER}/${zipName}`;
  console.log(`[build:win] Downloading ${url}`);
  await downloadFile(url, zipPath);
  return zipPath;
}

function extractZip(zipPath, destDir) {
  fs.mkdirSync(destDir, { recursive: true });
  if (process.platform === 'win32') {
    run('tar.exe', ['-xf', zipPath, '-C', destDir]);
  } else {
    run('unzip', ['-q', '-o', zipPath, '-d', destDir]);
  }
}

function createZip(srcDir, outZip) {
  if (fs.existsSync(outZip)) fs.unlinkSync(outZip);
  if (process.platform === 'win32') {
    // Use .NET ZipFile directly so Windows Explorer extracts it cleanly (avoids bsdtar's `./`
    // root entry bug and PowerShell 7 vs 5.1 Microsoft.PowerShell.Archive module conflicts).
    let psBin = 'powershell.exe';
    try {
      execFileSync('pwsh.exe', ['-v'], { stdio: 'ignore' });
      psBin = 'pwsh.exe';
    } catch {}
    run(psBin, [
      '-NoProfile', '-NonInteractive', '-Command',
      'Add-Type -AssemblyName System.IO.Compression.FileSystem; ' +
      '[System.IO.Compression.ZipFile]::CreateFromDirectory(' +
      '$env:PANVO_ZIP_SRC, $env:PANVO_ZIP_OUT, ' +
      '[System.IO.Compression.CompressionLevel]::Optimal, $true)',
    ], {
      env: { ...process.env, PANVO_ZIP_SRC: srcDir, PANVO_ZIP_OUT: outZip },
    });
  } else {
    run('zip', ['-rq', outZip, path.basename(srcDir)], { cwd: path.dirname(srcDir) });
  }
}

function copyFiltered(src, dest, skipFn) {
  const st = fs.lstatSync(src);
  if (skipFn && skipFn(src, st)) return;
  if (st.isDirectory()) {
    fs.mkdirSync(dest, { recursive: true });
    for (const name of fs.readdirSync(src)) {
      copyFiltered(path.join(src, name), path.join(dest, name), skipFn);
    }
  } else if (st.isSymbolicLink()) {
    const real = fs.realpathSync(src);
    copyFiltered(real, dest, skipFn);
  } else {
    fs.mkdirSync(path.dirname(dest), { recursive: true });
    fs.copyFileSync(src, dest);
  }
}

function writeSha256(filePath) {
  const hash = crypto.createHash('sha256').update(fs.readFileSync(filePath)).digest('hex');
  const out = `${filePath}.sha256`;
  fs.writeFileSync(out, `${hash}  ${path.basename(filePath)}\n`, 'utf8');
  console.log(`[build:win] SHA-256 (${path.basename(filePath)}): ${hash}`);
}

function tryPatchExeWithRcedit(exePath) {
  if (process.platform !== 'win32') return;
  const candidates = [
    process.env.RCEDIT_PATH,
    path.join(ROOT, 'node_modules', 'rcedit', 'bin', 'rcedit-x64.exe'),
    path.join(ROOT, 'node_modules', 'rcedit', 'bin', 'rcedit.exe'),
  ].filter(Boolean);
  const rcedit = candidates.find(p => fs.existsSync(p));
  if (!rcedit) {
    console.log('[build:win] rcedit not found; skipping EXE icon/metadata patch (optional)');
    return;
  }
  const rcArgs = [
    exePath,
    '--set-version-string', 'ProductName', 'Panvo',
    '--set-version-string', 'FileDescription', 'Panvo Browser',
    '--set-version-string', 'CompanyName', 'Panvo',
    '--set-version-string', 'InternalName', 'Panvo',
    '--set-version-string', 'OriginalFilename', 'Panvo.exe',
    '--set-file-version', VERSION,
    '--set-product-version', VERSION,
  ];
  if (fs.existsSync(ICO_PATH)) rcArgs.push('--set-icon', ICO_PATH);
  run(rcedit, rcArgs);
}

function findMakensis() {
  const candidates = process.platform === 'win32'
    ? [
        'makensis.exe',
        'C:\\Program Files (x86)\\NSIS\\makensis.exe',
        'C:\\Program Files\\NSIS\\makensis.exe',
        'C:\\ProgramData\\chocolatey\\bin\\makensis.exe',
      ]
    : ['makensis'];
  for (const bin of candidates) {
    try {
      execFileSync(bin, ['-VERSION'], { stdio: 'ignore' });
      return bin;
    } catch {}
  }
  return null;
}

async function main() {
  if (!fs.existsSync(ICO_PATH)) {
    run(process.execPath, [path.join(__dirname, 'build-ico.js')]);
  }

  const electronZip = await ensureElectronZip();

  console.log(`[build:win] Preparing ${path.relative(ROOT, STAGE_DIR)}`);
  fs.rmSync(STAGE_DIR, { recursive: true, force: true });
  extractZip(electronZip, STAGE_DIR);

  // Remove default_app.asar if present
  const defaultAsar = path.join(STAGE_DIR, 'resources', 'default_app.asar');
  if (fs.existsSync(defaultAsar)) fs.unlinkSync(defaultAsar);

  // Rename electron.exe -> Panvo.exe
  const electronExe = path.join(STAGE_DIR, 'electron.exe');
  const panvoExe = path.join(STAGE_DIR, 'Panvo.exe');
  if (fs.existsSync(electronExe)) fs.renameSync(electronExe, panvoExe);

  // Copy application files
  fs.mkdirSync(RESOURCES_APP, { recursive: true });
  copyFiltered(path.join(ROOT, 'src'), path.join(RESOURCES_APP, 'src'), (p) => {
    const rel = path.relative(ROOT, p).replace(/\\/g, '/');
    // Skip macOS-only native addon
    if (rel.startsWith('src/native/') && (rel.endsWith('.node') || rel.endsWith('.mm'))) return true;
    return false;
  });
  const bundledExtDir = path.join(ROOT, 'extensions');
  if (fs.existsSync(bundledExtDir)) {
    copyFiltered(bundledExtDir, path.join(RESOURCES_APP, 'extensions'));
  }
  if (fs.existsSync(ICO_PATH)) {
    fs.mkdirSync(path.join(RESOURCES_APP, 'build'), { recursive: true });
    fs.copyFileSync(ICO_PATH, path.join(RESOURCES_APP, 'build', 'icon.ico'));
  }

  // Write minimal production package.json
  const prodPkg = {
    name: PKG.name,
    version: PKG.version,
    description: PKG.description,
    main: PKG.main,
    repository: PKG.repository,
    dependencies: PKG.dependencies || {},
  };
  fs.writeFileSync(path.join(RESOURCES_APP, 'package.json'), JSON.stringify(prodPkg, null, 2) + '\n', 'utf8');
  if (fs.existsSync(path.join(ROOT, 'CHANGELOG.md'))) {
    fs.copyFileSync(path.join(ROOT, 'CHANGELOG.md'), path.join(RESOURCES_APP, 'CHANGELOG.md'));
  }
  if (fs.existsSync(path.join(ROOT, 'CHANGELOG.zh-CN.md'))) {
    fs.copyFileSync(path.join(ROOT, 'CHANGELOG.zh-CN.md'), path.join(RESOURCES_APP, 'CHANGELOG.zh-CN.md'));
  }

  // Copy runtime dependencies (including transitive deps like debug/ms) if present
  const rootNodeModules = path.join(ROOT, 'node_modules');
  const visitedDeps = new Set();
  const depQueue = Object.keys(PKG.dependencies || {});
  while (depQueue.length) {
    const dep = depQueue.shift();
    if (!dep || visitedDeps.has(dep)) continue;
    const depSrc = path.join(rootNodeModules, dep);
    if (!fs.existsSync(depSrc)) continue;
    visitedDeps.add(dep);
    copyFiltered(depSrc, path.join(RESOURCES_APP, 'node_modules', dep));
    try {
      const depPkg = JSON.parse(fs.readFileSync(path.join(depSrc, 'package.json'), 'utf8'));
      for (const next of Object.keys({ ...(depPkg.dependencies || {}), ...(depPkg.optionalDependencies || {}) })) {
        if (!visitedDeps.has(next)) depQueue.push(next);
      }
    } catch {}
  }
  const crxPatchDir = path.join(ROOT, 'patches', 'electron-chrome-extensions');
  const crxDestDist = path.join(RESOURCES_APP, 'node_modules', 'electron-chrome-extensions', 'dist');
  if (fs.existsSync(crxPatchDir) && fs.existsSync(crxDestDist)) {
    copyFiltered(crxPatchDir, crxDestDist);
  }

  tryPatchExeWithRcedit(panvoExe);

  if (!SKIP_ZIP) {
    const outZip = path.join(DIST_DIR, `Panvo-${VERSION}-win-${ARCH}-portable.zip`);
    console.log(`[build:win] Creating portable ZIP: ${path.basename(outZip)}`);
    createZip(STAGE_DIR, outZip);
    writeSha256(outZip);
  }

  if (!SKIP_NSIS) {
    const makensis = findMakensis();
    const nsiScript = path.join(ROOT, 'build', 'installer.nsi');
    if (makensis && fs.existsSync(nsiScript)) {
      const outExe = path.join(DIST_DIR, `Panvo-Setup-${VERSION}-win-${ARCH}.exe`);
      const viMatch = String(VERSION).match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?/);
      const viVersion = viMatch ? `${viMatch[1]}.${viMatch[2] || '0'}.${viMatch[3] || '0'}.${viMatch[4] || '0'}` : '1.0.0.0';
      const d = process.platform === 'win32' ? '/D' : '-D';
      const flag = process.platform === 'win32' ? '/' : '-';
      run(makensis, [
        `${flag}INPUTCHARSET`, 'UTF8',
        `${d}APP_VERSION=${VERSION}`,
        `${d}APP_VI_VERSION=${viVersion}`,
        `${d}APP_ARCH=${ARCH}`,
        `${d}SOURCE_DIR=${STAGE_DIR}`,
        `${d}OUT_FILE=${outExe}`,
        `${d}ICON_FILE=${ICO_PATH}`,
        nsiScript,
      ]);
      if (!fs.existsSync(outExe)) {
        throw new Error(`NSIS finished without producing ${outExe}`);
      }
      writeSha256(outExe);
    } else if (REQUIRE_NSIS) {
      throw new Error('makensis not found (or build/installer.nsi missing) while --require-nsis is set.');
    } else {
      console.log('[build:win] makensis not found; skipped NSIS installer (.exe). Install NSIS or run via GitHub Actions.');
    }
  }

  console.log(`[build:win] Done! Output in ${path.relative(ROOT, DIST_DIR)}`);
}

main().catch(err => {
  console.error('[build:win] Failed:', err.message);
  process.exit(1);
});
