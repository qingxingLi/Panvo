// 组装 macOS Panvo.app（darwin-arm64）
const fs = require('fs');
const path = require('path');
const os = require('os');
const { execFileSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8'));
const DIST = path.join(ROOT, 'dist');
const APP = path.join(DIST, 'Panvo.app');

function findElectronZip() {
  const cacheRoots = [
    path.join(ROOT, '.cache', 'electron'),
    path.join(os.homedir(), 'Library', 'Caches', 'electron'),
    path.join(os.homedir(), '.cache', 'electron'),
  ];
  const found = [];
  for (const cacheRoot of cacheRoots) {
    if (!fs.existsSync(cacheRoot)) continue;
    for (const d of fs.readdirSync(cacheRoot)) {
      const p = path.join(cacheRoot, d);
      try {
        const st = fs.statSync(p);
        if (st.isFile() && /^electron-v[\d.]+(?:\+wvcus)?-darwin-arm64\.zip$/.test(d) && st.size > 10 * 1024 * 1024) {
          found.push(p);
        } else if (st.isDirectory()) {
          for (const f of fs.readdirSync(p)) {
            const fp = path.join(p, f);
            if (/^electron-v[\d.]+(?:\+wvcus)?-darwin-arm64\.zip$/.test(f) && fs.statSync(fp).size > 10 * 1024 * 1024) {
              found.push(fp);
            }
          }
        }
      } catch {}
    }
  }
  const pinned = String(process.env.ELECTRON_VERSION || '').trim();
  if (pinned) {
    const exact = found.find(p => path.basename(p).includes(`v${pinned.replace(/^v/, '')}-`));
    if (exact) return exact;
    console.warn(`未在缓存中找到指定版本 ELECTRON_VERSION=${pinned}，将按版本降序自动选择`);
  }
  const parseVer = p => {
    const m = path.basename(p).match(/^electron-v(\d+)\.(\d+)\.(\d+)/);
    return m ? [+m[1], +m[2], +m[3]] : [0, 0, 0];
  };
  found.sort((a, b) => {
    const va = parseVer(a), vb = parseVer(b);
    for (let i = 0; i < 3; i++) {
      if (va[i] !== vb[i]) return vb[i] - va[i];
    }
    const aw = a.includes('+wvcus') ? 1 : 0;
    const bw = b.includes('+wvcus') ? 1 : 0;
    if (aw !== bw) return bw - aw;
    return fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs;
  });
  return found[0] || null;
}

let zipPath = findElectronZip();
const localElectronApp = path.join(ROOT, 'node_modules', 'electron', 'dist', 'Electron.app');
const canUseLocalArm64Electron = process.arch === 'arm64' && fs.existsSync(localElectronApp);
if (!zipPath && !canUseLocalArm64Electron) {
  const electronVer = String(process.env.ELECTRON_VERSION || pkg.devDependencies?.electron || '45.7.0').replace(/^[^0-9]*/, '');
  const cacheDir = path.join(ROOT, '.cache', 'electron');
  fs.mkdirSync(cacheDir, { recursive: true });
  const zipName = `electron-v${electronVer}-darwin-arm64.zip`;
  const dlTarget = path.join(cacheDir, zipName);
  const mirrorBase = (process.env.ELECTRON_MIRROR || 'https://github.com/electron/electron/releases/download').replace(/\/$/, '');
  const url = `${mirrorBase}/v${electronVer}/${zipName}`;
  console.log('Downloading Electron archive:', url);
  execFileSync('curl', ['-fSL', '--retry', '3', '-o', dlTarget + '.part', url], { stdio: 'inherit' });
  fs.renameSync(dlTarget + '.part', dlTarget);
  zipPath = dlTarget;
}

// 1. 解压或复制 Electron.app 到 dist/Panvo.app
const tmpDir = path.join(DIST, '.tmp-extract');
fs.rmSync(tmpDir, { recursive: true, force: true });
fs.rmSync(APP, { recursive: true, force: true });
fs.mkdirSync(DIST, { recursive: true });

if (zipPath) {
  console.log('Using Electron archive:', zipPath);
  fs.mkdirSync(tmpDir, { recursive: true });
  execFileSync('ditto', ['-x', '-k', zipPath, tmpDir], { stdio: 'inherit' });
  fs.renameSync(path.join(tmpDir, 'Electron.app'), APP);
  fs.rmSync(tmpDir, { recursive: true, force: true });
} else if (canUseLocalArm64Electron) {
  console.log('Using installed arm64 Electron.app:', localElectronApp);
  execFileSync('ditto', [localElectronApp, APP], { stdio: 'inherit' });
} else {
  throw new Error('未能获取 darwin-arm64 Electron 包，拒绝产出错误架构产物');
}

const fwBin = path.join(APP, 'Contents', 'Frameworks', 'Electron Framework.framework', 'Electron Framework');
const fwArchs = execFileSync('lipo', ['-archs', fwBin], { encoding: 'utf8' }).trim();
if (!fwArchs.split(/\s+/).includes('arm64')) {
  throw new Error(`Electron Framework 架构为 "${fwArchs}"，非 arm64，拒绝继续打包`);
}

// 写入当前 Git 短提交号到 build-meta.json，避免打包环境硬编码旧 hash
let gitHash = 'unknown';
try {
  gitHash = execFileSync('git', ['rev-parse', '--short', 'HEAD'], { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim() || 'unknown';
} catch {}
fs.writeFileSync(
  path.join(ROOT, 'src', 'main', 'build-meta.json'),
  JSON.stringify({ gitHash, builtAt: new Date().toISOString() }) + '\n',
  'utf8',
);

// 2. 放入应用源码，移除默认示例 default_app.asar
const resDir = path.join(APP, 'Contents', 'Resources');
fs.rmSync(path.join(resDir, 'default_app.asar'), { force: true });
const appDir = path.join(resDir, 'app');
fs.mkdirSync(appDir, { recursive: true });
fs.copyFileSync(path.join(ROOT, 'package.json'), path.join(appDir, 'package.json'));
if (fs.existsSync(path.join(ROOT, 'CHANGELOG.md'))) {
  fs.copyFileSync(path.join(ROOT, 'CHANGELOG.md'), path.join(appDir, 'CHANGELOG.md'));
}
if (fs.existsSync(path.join(ROOT, 'CHANGELOG.zh-CN.md'))) {
  fs.copyFileSync(path.join(ROOT, 'CHANGELOG.zh-CN.md'), path.join(appDir, 'CHANGELOG.zh-CN.md'));
}
fs.cpSync(path.join(ROOT, 'src'), path.join(appDir, 'src'), { recursive: true });
const customIcns = path.join(ROOT, 'build', 'icon.icns');
if (fs.existsSync(customIcns)) {
  fs.copyFileSync(customIcns, path.join(resDir, 'icon.icns'));
  fs.rmSync(path.join(resDir, 'electron.icns'), { force: true });
}
function collectRuntimeDeps(rootNodeModules, initialDeps) {
  const visited = new Set();
  const queue = [...initialDeps];
  while (queue.length) {
    const dep = queue.shift();
    if (!dep || visited.has(dep)) continue;
    const depDir = path.join(rootNodeModules, dep);
    if (!fs.existsSync(depDir)) continue;
    visited.add(dep);
    try {
      const depPkg = JSON.parse(fs.readFileSync(path.join(depDir, 'package.json'), 'utf8'));
      const nextDeps = Object.keys({ ...(depPkg.dependencies || {}), ...(depPkg.optionalDependencies || {}) });
      for (const next of nextDeps) {
        if (!visited.has(next)) queue.push(next);
      }
    } catch {}
  }
  return [...visited];
}

const rootNodeModules = path.join(ROOT, 'node_modules');
const runtimeDeps = collectRuntimeDeps(rootNodeModules, Object.keys(pkg.dependencies || {}));
if (runtimeDeps.length) {
  const destNodeModules = path.join(appDir, 'node_modules');
  fs.mkdirSync(destNodeModules, { recursive: true });
  for (const dep of runtimeDeps) {
    fs.cpSync(path.join(rootNodeModules, dep), path.join(destNodeModules, dep), {
      recursive: true,
      dereference: true,
    });
  }
  const crxPatchDir = path.join(ROOT, 'patches', 'electron-chrome-extensions');
  const crxDestDist = path.join(destNodeModules, 'electron-chrome-extensions', 'dist');
  if (fs.existsSync(crxPatchDir) && fs.existsSync(crxDestDist)) {
    fs.cpSync(crxPatchDir, crxDestDist, { recursive: true, force: true });
  }
}

const crypto = require('crypto');

// 改写 64-bit Mach-O 可执行文件的 LC_UUID（Apple TN3179）：
// 原版 Electron 二进制共用同一个固定 LC_UUID，macOS 15/26 的本地网络权限会与 Electron.app 冲突并拦截内网访问。
function patchMachoUuid(binPath, seed) {
  const buf = fs.readFileSync(binPath);
  if (buf.length < 32 || buf.readUInt32LE(0) !== 0xfeedfacf) return false;
  const ncmds = buf.readUInt32LE(16);
  let off = 32; // mach_header_64 固定 32 字节
  for (let i = 0; i < ncmds && off + 8 <= buf.length; i++) {
    const cmd = buf.readUInt32LE(off);
    const cmdsize = buf.readUInt32LE(off + 4);
    if (cmd === 0x1b && cmdsize === 24 && off + 24 <= buf.length) {
      const uuid = crypto.createHash('sha256').update(seed).digest().subarray(0, 16);
      uuid[6] = (uuid[6] & 0x0f) | 0x40;
      uuid[8] = (uuid[8] & 0x3f) | 0x80;
      uuid.copy(buf, off + 8);
      fs.writeFileSync(binPath, buf);
      return true;
    }
    if (cmdsize < 8) break;
    off += cmdsize;
  }
  return false;
}

const setPlistStr = (plistFile, key, val) => {
  try {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Set :${key} ${val}`, plistFile]);
  } catch {
    execFileSync('/usr/libexec/PlistBuddy', ['-c', `Add :${key} string ${val}`, plistFile]);
  }
};

// 3. 更新 Info.plist（产品名、可执行文件名、Bundle ID、版本号、图标、权限声明）
const macosDir = path.join(APP, 'Contents', 'MacOS');
const oldExec = path.join(macosDir, 'Electron');
const newExec = path.join(macosDir, 'Panvo');
if (fs.existsSync(oldExec)) fs.renameSync(oldExec, newExec);
patchMachoUuid(newExec, 'com.panvo.browser:main:v1');

const plistPath = path.join(APP, 'Contents', 'Info.plist');
const plistSet = (key, val) => setPlistStr(plistPath, key, val);
plistSet('CFBundleExecutable', 'Panvo');
plistSet('CFBundleName', 'Panvo');
plistSet('CFBundleDisplayName', 'Panvo');
plistSet('CFBundleIdentifier', 'com.panvo.browser');
if (fs.existsSync(customIcns)) plistSet('CFBundleIconFile', 'icon.icns');
plistSet('CFBundleShortVersionString', pkg.version || '0.8.0');
plistSet('CFBundleVersion', pkg.version || '0.8.0');
plistSet('CFBundleDevelopmentRegion', 'zh_CN');
try { execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :ElectronAsarIntegrity', plistPath]); } catch {}
try { execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :CFBundleLocalizations', plistPath]); } catch {}
try {
  execFileSync('/usr/libexec/PlistBuddy', [
    '-c', 'Add :CFBundleLocalizations array',
    '-c', 'Add :CFBundleLocalizations:0 string zh_CN',
    '-c', 'Add :CFBundleLocalizations:1 string zh_TW',
    '-c', 'Add :CFBundleLocalizations:2 string en',
    plistPath,
  ]);
} catch {}
const localNetDesc = 'Panvo 需要访问本地网络以打开局域网内的 NAS、路由器及其他内网网站。';
plistSet('NSLocalNetworkUsageDescription', localNetDesc);
plistSet('NSCameraUsageDescription', 'Panvo 需要访问摄像头以支持网页视频通话或拍照。');
plistSet('NSMicrophoneUsageDescription', 'Panvo 需要访问麦克风以支持网页语音通话或录音。');
try {
  execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :CFBundleDocumentTypes', plistPath]);
} catch {}
try {
  execFileSync('/usr/libexec/PlistBuddy', [
    '-c', 'Add :CFBundleDocumentTypes array',
    '-c', 'Add :CFBundleDocumentTypes:0 dict',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeName string HTML Document',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeRole string Viewer',
    '-c', 'Add :CFBundleDocumentTypes:0:LSHandlerRank string Alternate',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions array',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:0 string html',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:1 string htm',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:2 string xhtml',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:3 string svg',
    '-c', 'Add :CFBundleDocumentTypes:0:CFBundleTypeExtensions:4 string pdf',
    plistPath,
  ]);
} catch {}
plistSet('NSSpeechRecognitionUsageDescription', 'Panvo 需要访问系统语音识别以支持内置 AI 助手语音输入与语音对话。');
plistSet('NSAudioCaptureUsageDescription', 'Panvo 需要访问音频捕获以支持网页录制或语音通话。');
plistSet('NSBluetoothAlwaysUsageDescription', 'Panvo 需要访问蓝牙以连接网页蓝牙设备。');
plistSet('NSBluetoothPeripheralUsageDescription', 'Panvo 需要访问蓝牙以连接网页蓝牙外设。');
// 注册 http/https URL Scheme，使 macOS 默认浏览器外部调用能正常派发 open-url
try { execFileSync('/usr/libexec/PlistBuddy', ['-c', 'Delete :CFBundleURLTypes', plistPath]); } catch {}
try {
  execFileSync('/usr/libexec/PlistBuddy', [
    '-c', 'Add :CFBundleURLTypes array',
    '-c', 'Add :CFBundleURLTypes:0 dict',
    '-c', 'Add :CFBundleURLTypes:0:CFBundleURLName string Web site URL',
    '-c', 'Add :CFBundleURLTypes:0:CFBundleTypeRole string Viewer',
    '-c', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes array',
    '-c', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes:0 string http',
    '-c', 'Add :CFBundleURLTypes:0:CFBundleURLSchemes:1 string https',
    plistPath,
  ]);
} catch {}

// 同步重命名所有 Helper 包与可执行文件，并修正 Bundle ID / CFBundleName / LC_UUID
const helpers = [
  ['', 'com.panvo.browser.helper'],
  [' (GPU)', 'com.panvo.browser.helper.GPU'],
  [' (Plugin)', 'com.panvo.browser.helper.Plugin'],
  [' (Renderer)', 'com.panvo.browser.helper.Renderer'],
];
const fwDir = path.join(APP, 'Contents', 'Frameworks');
for (const [suffix, hId] of helpers) {
  const oldBundle = path.join(fwDir, `Electron Helper${suffix}.app`);
  const newName = `Panvo Helper${suffix}`;
  const newBundle = path.join(fwDir, `${newName}.app`);
  if (fs.existsSync(oldBundle) && !fs.existsSync(newBundle)) {
    fs.renameSync(oldBundle, newBundle);
  }
  if (!fs.existsSync(newBundle)) continue;
  const oldHBin = path.join(newBundle, 'Contents', 'MacOS', `Electron Helper${suffix}`);
  const newHBin = path.join(newBundle, 'Contents', 'MacOS', newName);
  if (fs.existsSync(oldHBin) && !fs.existsSync(newHBin)) {
    fs.renameSync(oldHBin, newHBin);
  }
  if (fs.existsSync(newHBin)) patchMachoUuid(newHBin, `${hId}:v1`);
  const hp = path.join(newBundle, 'Contents', 'Info.plist');
  if (fs.existsSync(hp)) {
    setPlistStr(hp, 'CFBundleIdentifier', hId);
    setPlistStr(hp, 'CFBundleExecutable', newName);
    setPlistStr(hp, 'CFBundleName', newName);
    setPlistStr(hp, 'CFBundleDisplayName', newName);
    setPlistStr(hp, 'NSLocalNetworkUsageDescription', localNetDesc);
  }
}

// 4. 调用 sign-dev.sh 由内向外逐层签名（含 entitlements，避免已弃用的 --deep）
console.log('Signing app bundle via scripts/sign-dev.sh...');
execFileSync('bash', [path.join(ROOT, 'scripts', 'sign-dev.sh')], { stdio: 'inherit' });

console.log('Built:', APP);
