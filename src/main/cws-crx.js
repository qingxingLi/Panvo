'use strict';
// Chrome Web Store CRX3 helpers & Chinese-localized curated extension catalog.
// Zero Electron dependency so all parsing & catalog helpers are directly unit-testable.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const CWS_ID_RE = /^[a-p]{32}$/;

// Known public CWS RSA SPKI keys (non-secret; embedded in official CWS CRX3 headers)
// used to backfill already-installed CWS directories that lack manifest.key.
const KNOWN_CWS_PUBLIC_KEYS = Object.freeze({
  jnakhhjmpmoohbjgfccbccfoifnmbdjd: 'MIIBIjANBgkqhkiG9w0BAQEFAAOCAQ8AMIIBCgKCAQEAud+Kpoe4Ju0njwgICKHHmEBG/pBR8F0jbTuUWDSmnWsiS002BE7FFhBoXVet4HEhAAIDdJYjanKN3G9rgOb/bf3NZPTAMrENViMGysmN9GefzbdAjcKrHI/3lABUemmRRM0OSjQ7Gs5Nsi11Y7VpA619XQjtrpqOXcT+nXKJ6l3GhWdBTyxaGy00snjrpV7G9TMk9IIV0TF8vgmyoxYCyR66ZGj6zzwnhyAtuOhK1bo6EpCDGLw58885DA/g2YSLuW47R7EeNL6yX9gap2XwNy7kBGe27VvzcHZDvRdN5znrVTo1YjZoJX46V2wl/T1RyS56QWDoc0n6+vo/vHYyJwIDAQAB',
});

const EXT_STORE_CATEGORIES = [
  { id: 'all', label: '全部', icon: 'layout-grid' },
  { id: 'featured', label: '精选推荐', icon: 'sparkles' },
  { id: 'ai', label: 'AI 与侧边栏', icon: 'bot' },
  { id: 'translate', label: '翻译与阅读', icon: 'languages' },
  { id: 'privacy', label: '隐私与净化', icon: 'shield' },
  { id: 'productivity', label: '效率与工具', icon: 'zap' },
  { id: 'devtools', label: '开发者工具', icon: 'code-2' },
  { id: 'appearance', label: '外观与脚本', icon: 'moon' },
];

const CWS_DETAIL_BASE = 'https' + '://chromewebstore.google.com/detail/';

const CURATED_CWS_CATALOG = [
  {
    id: 'cws-muse',
    cwsId: 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
    source: 'chrome-web-store',
    category: 'ai',
    featured: true,
    supportsSidePanel: true,
    name: 'Muse AI 助手',
    tag: 'AI 侧边栏',
    icon: 'bot',
    color: '#6366f1',
    desc: '官方原版 Muse AI 浏览器扩展，支持 Panvo 扩展小窗与受控网页协作（第三方扩展）',
    home: CWS_DETAIL_BASE + 'jnakhhjmpmoohbjgfccbccfoifnmbdjd',
  },
  {
    id: 'cws-immersive-translate',
    cwsId: 'bpoadfkcbjbfhfodiogcnhhhpibjhbnh',
    source: 'chrome-web-store',
    category: 'translate',
    featured: true,
    supportsSidePanel: false,
    name: '沉浸式翻译',
    tag: '双语对照',
    icon: 'languages',
    color: '#ec4899',
    desc: '主流双语对照网页翻译与 PDF/字幕翻译插件，保留原排版阅读外文内容',
    home: CWS_DETAIL_BASE + 'bpoadfkcbjbfhfodiogcnhhhpibjhbnh',
  },
  {
    id: 'cws-ubol',
    cwsId: 'ddkjiahejlhfcafbddmgiahcphecmpfh',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: true,
    supportsSidePanel: false,
    name: 'uBlock Origin Lite',
    tag: '广告拦截',
    icon: 'shield',
    color: '#e11d48',
    desc: '轻量级 MV3 广告与追踪器拦截器，低内存占用且无需持续后台权限',
    home: CWS_DETAIL_BASE + 'ddkjiahejlhfcafbddmgiahcphecmpfh',
  },
  {
    id: 'cws-darkreader',
    cwsId: 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
    source: 'chrome-web-store',
    category: 'appearance',
    featured: true,
    supportsSidePanel: false,
    name: 'Dark Reader',
    tag: '深色护眼',
    icon: 'moon',
    color: '#4f46e5',
    desc: '为任意网站精细调节深色模式、亮度与对比度的老牌护眼扩展',
    home: CWS_DETAIL_BASE + 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
  },
  {
    id: 'cws-tampermonkey',
    cwsId: 'dhdgffkkebhmkfjojejmpbldmpobfkfo',
    source: 'chrome-web-store',
    category: 'appearance',
    featured: true,
    supportsSidePanel: false,
    name: 'Tampermonkey（油猴）',
    tag: '用户脚本',
    icon: 'code-2',
    color: '#111827',
    desc: '最受欢迎的浏览器用户脚本管理器，支持 GreasyFork 等站点海量增强脚本',
    home: CWS_DETAIL_BASE + 'dhdgffkkebhmkfjojejmpbldmpobfkfo',
  },
  {
    id: 'cws-bitwarden',
    cwsId: 'nngceckbapebfimnlniiiahkandclblb',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    supportsSidePanel: false,
    name: 'Bitwarden 密码管理器',
    tag: '密码管理',
    icon: 'lock',
    color: '#2563eb',
    desc: '开源跨平台端到端加密密码库，支持网页登录自动填充与密钥管理',
    home: CWS_DETAIL_BASE + 'nngceckbapebfimnlniiiahkandclblb',
  },
  {
    id: 'cws-singlefile',
    cwsId: 'mpiodijhokgodhhofbcjdecpffjipkle',
    source: 'chrome-web-store',
    category: 'translate',
    featured: false,
    supportsSidePanel: false,
    name: 'SingleFile 网页归档',
    tag: '离线保存',
    icon: 'file-down',
    color: '#0ea5e9',
    desc: '一键将完整网页（含图片、字体与样式）打包保存为单个离线 HTML 文件',
    home: CWS_DETAIL_BASE + 'mpiodijhokgodhhofbcjdecpffjipkle',
  },
  {
    id: 'cws-vimium',
    cwsId: 'dbepggeogbaibhgnhhndojpepiihcmeb',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    supportsSidePanel: false,
    name: 'Vimium 键盘导航',
    tag: '键盘效率',
    icon: 'sliders-horizontal',
    color: '#10b981',
    desc: '全键盘快捷操作网页滚动、链接跳转与窗口切换，双手不离键盘',
    home: CWS_DETAIL_BASE + 'dbepggeogbaibhgnhhndojpepiihcmeb',
  },
  {
    id: 'cws-react-devtools',
    cwsId: 'fmkadmapgofadopljbjfkapdkoienihi',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: false,
    supportsSidePanel: false,
    name: 'React Developer Tools',
    tag: '开发调试',
    icon: 'code-2',
    color: '#0284c7',
    desc: 'React 官方开发者调试工具，检查组件树、Props、Hooks 与渲染性能',
    home: CWS_DETAIL_BASE + 'fmkadmapgofadopljbjfkapdkoienihi',
  },
  {
    id: 'cws-vue-devtools',
    cwsId: 'nhdogjmejiglipccpnnnanhbledajbpd',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: false,
    supportsSidePanel: false,
    name: 'Vue.js devtools',
    tag: '开发调试',
    icon: 'code-2',
    color: '#16a34a',
    desc: 'Vue 官方开发者调试工具，实时检查组件层级、状态管理与事件流',
    home: CWS_DETAIL_BASE + 'nhdogjmejiglipccpnnnanhbledajbpd',
  },
  {
    id: 'cws-json-viewer',
    cwsId: 'gbmdgpbipfallnflgajpaliibnhdgobh',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: false,
    supportsSidePanel: false,
    name: 'JSON Viewer',
    tag: 'JSON 格式化',
    icon: 'code-2',
    color: '#d97706',
    desc: '自动美化高亮接口返回的 JSON 数据，支持折叠展开与路径检索',
    home: CWS_DETAIL_BASE + 'gbmdgpbipfallnflgajpaliibnhdgobh',
  },
];

function extractCwsExtensionId(input) {
  const raw = String(input || '').trim();
  if (!raw) return '';
  const lower = raw.toLowerCase();
  if (CWS_ID_RE.test(lower)) return lower;
  try {
    const u = new URL(raw);
    const h = u.hostname.toLowerCase();
    if (h === 'chromewebstore.google.com' || h === 'chrome.google.com') {
      const segs = u.pathname.split('/').filter(Boolean);
      for (let i = segs.length - 1; i >= 0; i--) {
        const seg = segs[i].toLowerCase();
        if (CWS_ID_RE.test(seg)) return seg;
      }
    }
  } catch {}
  return '';
}

function buildCwsCrxDownloadUrl(extId, chromeVersion = '136.0.0.0') {
  const id = extractCwsExtensionId(extId);
  if (!id) throw new Error('无效的 Chrome 扩展 ID');
  const ver = String(chromeVersion || '136.0.0.0').replace(/[^0-9.]/g, '') || '136.0.0.0';
  const base = 'https' + '://clients2.google.com/service/update2/crx';
  return `${base}?response=redirect&prodversion=${encodeURIComponent(ver)}&acceptformat=crx2,crx3&x=id%3D${id}%26uc`;
}

function stripCrxHeader(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 4) {
    throw new Error('无效的扩展安装包数据');
  }
  // Raw ZIP passthrough
  if (buf[0] === 0x50 && buf[1] === 0x4b) {
    return buf;
  }
  if (buf.length >= 16 && buf.subarray(0, 4).toString('ascii') === 'Cr24') {
    const ver = buf.readUInt32LE(4);
    let offset = -1;
    if (ver === 2) {
      const pubLen = buf.readUInt32LE(8);
      const sigLen = buf.readUInt32LE(12);
      offset = 16 + pubLen + sigLen;
    } else if (ver === 3) {
      const headerLen = buf.readUInt32LE(8);
      offset = 12 + headerLen;
    }
    if (offset > 0 && offset + 2 <= buf.length && buf[offset] === 0x50 && buf[offset + 1] === 0x4b) {
      return buf.subarray(offset);
    }
    const pk = buf.indexOf(Buffer.from([0x50, 0x4b, 0x03, 0x04]));
    if (pk >= 0) return buf.subarray(pk);
  }
  throw new Error('无效的 CRX 扩展包格式');
}

function deriveExtensionIdFromPublicKey(pubKeyBuf) {
  if (!Buffer.isBuffer(pubKeyBuf) || !pubKeyBuf.length) return '';
  const hash = crypto.createHash('sha256').update(pubKeyBuf).digest();
  let out = '';
  for (let i = 0; i < 16; i++) {
    out += String.fromCharCode(97 + (hash[i] >> 4));
    out += String.fromCharCode(97 + (hash[i] & 0x0f));
  }
  return out;
}

function parseProtobufFields(buf) {
  const fields = [];
  let pos = 0;
  const readVarint = () => {
    let val = 0;
    let shift = 0;
    while (pos < buf.length && shift < 49) {
      const b = buf[pos++];
      val += (b & 0x7f) * (2 ** shift);
      if ((b & 0x80) === 0) return val;
      shift += 7;
    }
    return -1;
  };
  while (pos < buf.length) {
    const tag = readVarint();
    if (tag < 0) break;
    const fieldNum = Math.floor(tag / 8);
    const wireType = tag & 7;
    if (wireType === 0) {
      if (readVarint() < 0) break;
    } else if (wireType === 1) {
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint();
      if (len < 0 || pos + len > buf.length) break;
      fields.push({ fieldNum, wireType, data: buf.subarray(pos, pos + len) });
      pos += len;
    } else if (wireType === 5) {
      pos += 4;
    } else {
      break;
    }
  }
  return fields;
}

function extractCrxPublicKey(buf, expectedExtId = '') {
  if (!Buffer.isBuffer(buf) || buf.length < 16) return '';
  if (buf.subarray(0, 4).toString('ascii') !== 'Cr24') return '';
  const ver = buf.readUInt32LE(4);
  if (ver === 2) {
    const pubLen = buf.readUInt32LE(8);
    if (pubLen > 0 && 16 + pubLen <= buf.length) {
      return buf.subarray(16, 16 + pubLen).toString('base64');
    }
    return '';
  }
  if (ver === 3) {
    const headerLen = buf.readUInt32LE(8);
    if (headerLen <= 0 || 12 + headerLen > buf.length) return '';
    const headerBuf = buf.subarray(12, 12 + headerLen);
    const topFields = parseProtobufFields(headerBuf);
    const pubKeys = [];
    let signedCrxIdHex = '';
    for (const f of topFields) {
      if (f.fieldNum === 2 || f.fieldNum === 3) {
        const proofFields = parseProtobufFields(f.data);
        for (const pf of proofFields) {
          if (pf.fieldNum === 1 && pf.data.length > 0) pubKeys.push(pf.data);
        }
      } else if (f.fieldNum === 10000) {
        const sdFields = parseProtobufFields(f.data);
        for (const sf of sdFields) {
          if (sf.fieldNum === 1 && sf.data.length === 16) {
            let id = '';
            for (let i = 0; i < 16; i++) {
              id += String.fromCharCode(97 + (sf.data[i] >> 4));
              id += String.fromCharCode(97 + (sf.data[i] & 0x0f));
            }
            signedCrxIdHex = id;
          }
        }
      }
    }
    if (!pubKeys.length) return '';
    const targetId = String(expectedExtId || signedCrxIdHex || '').toLowerCase();
    if (targetId) {
      const matched = pubKeys.find((pk) => deriveExtensionIdFromPublicKey(pk) === targetId);
      if (matched) return matched.toString('base64');
    }
    return pubKeys[0].toString('base64');
  }
  return '';
}

function injectManifestKeyIfMissing(manifestDir, pubKeyBase64) {
  if (!manifestDir || !pubKeyBase64) return false;
  const mfPath = path.join(manifestDir, 'manifest.json');
  try {
    if (!fs.existsSync(mfPath)) return false;
    const raw = fs.readFileSync(mfPath, 'utf8');
    const mf = JSON.parse(raw.replace(/^\uFEFF/, ''));
    if (!mf || typeof mf !== 'object' || mf.key) return false;
    mf.key = String(pubKeyBase64).trim();
    fs.writeFileSync(mfPath, JSON.stringify(mf, null, 2) + '\n', 'utf8');
    return true;
  } catch {
    return false;
  }
}

function getSidePanelPathFromManifest(manifest) {
  if (!manifest || typeof manifest !== 'object') return '';
  const sp = manifest.side_panel?.default_path;
  if (typeof sp === 'string' && sp.trim()) return sp.trim().replace(/^\/+/, '');
  return '';
}

function normalizePanvoLocale(lang, osLocale = '') {
  const raw = String(lang || '').trim().toLowerCase();
  if (raw === 'zh-tw' || raw === 'zh_tw' || raw === 'zh-hant' || raw === 'zh-hk' || raw === 'zh-mo') return 'zh-TW';
  if (raw === 'zh-cn' || raw === 'zh_cn' || raw === 'zh-hans') return 'zh-CN';
  if (raw === 'en' || raw.startsWith('en-') || raw.startsWith('en_')) return 'en-US';
  if (!raw || raw === 'system') {
    const sys = String(osLocale || '').trim().toLowerCase();
    if (sys.startsWith('zh-tw') || sys.startsWith('zh_tw') || sys.startsWith('zh-hk') || sys.startsWith('zh-mo') || sys.includes('hant')) return 'zh-TW';
    if (sys.startsWith('zh')) return 'zh-CN';
    if (sys.startsWith('en')) return 'en-US';
  }
  return 'zh-CN';
}

function getLocalePriorityList(panvoLang, defaultLocale = 'en', osLocale = '') {
  const norm = normalizePanvoLocale(panvoLang, osLocale);
  let list;
  if (norm === 'zh-TW') {
    list = ['zh_TW', 'zh-TW', 'zh_HK', 'zh', defaultLocale, 'zh_CN', 'en', 'en_US'];
  } else if (norm === 'en-US') {
    list = ['en', 'en_US', 'en-US', defaultLocale, 'zh_CN', 'zh'];
  } else {
    list = ['zh_CN', 'zh-CN', 'zh', defaultLocale, 'en', 'en_US'];
  }
  return [...new Set(list.filter(Boolean))];
}

module.exports = {
  CWS_ID_RE,
  KNOWN_CWS_PUBLIC_KEYS,
  EXT_STORE_CATEGORIES,
  CURATED_CWS_CATALOG,
  extractCwsExtensionId,
  buildCwsCrxDownloadUrl,
  stripCrxHeader,
  deriveExtensionIdFromPublicKey,
  extractCrxPublicKey,
  injectManifestKeyIfMissing,
  getSidePanelPathFromManifest,
  normalizePanvoLocale,
  getLocalePriorityList,
};
