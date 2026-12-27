'use strict';
// Chrome Web Store CRX3 helpers & Chinese-localized curated extension catalog.
// Zero Electron dependency so all parsing & catalog helpers are directly unit-testable.

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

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
    id: 'cws-insidebar-ai',
    cwsId: 'jhlfjcmiemebjjnbdoddhoohbdjnfece',
    source: 'chrome-web-store',
    category: 'ai',
    featured: true,
    openSource: true,
    supportsSidePanel: true,
    repo: 'xiaolai/insidebar-ai',
    name: 'insidebar.ai',
    tag: '免 Key · 多 AI',
    icon: 'sparkles',
    color: '#0f172a',
    desc: 'GitHub 开源多 AI 侧边栏，复用浏览器已有登录态直连 ChatGPT、Claude、Gemini、Grok、DeepSeek，零追踪免填 Key',
    home: CWS_DETAIL_BASE + 'jhlfjcmiemebjjnbdoddhoohbdjnfece',
  },
  {
    id: 'cws-page-assist',
    cwsId: 'jfgfiigpkhlkbnfnbobbkinehhfdhndo',
    source: 'chrome-web-store',
    category: 'ai',
    featured: true,
    openSource: true,
    supportsSidePanel: true,
    repo: 'n4ze3m/page-assist',
    name: 'Page Assist',
    tag: '本地 / 自填 Key',
    icon: 'sparkles',
    color: '#0d9488',
    desc: 'GitHub 高星开源 AI 侧边栏，支持 Ollama 本地模型与自定义 OpenAI 兼容 API（DeepSeek、LM Studio 等）及网页/PDF 对话',
    home: CWS_DETAIL_BASE + 'jfgfiigpkhlkbnfnbobbkinehhfdhndo',
  },
  {
    id: 'cws-nanobrowser',
    cwsId: 'imbddededgmcgfhfpcjmijokokekbkal',
    source: 'chrome-web-store',
    category: 'ai',
    featured: true,
    openSource: true,
    supportsSidePanel: true,
    repo: 'nanobrowser/nanobrowser',
    name: 'Nanobrowser',
    tag: '开源 AI Agent',
    icon: 'zap',
    color: '#2563eb',
    desc: 'GitHub 开源多智能体浏览器自动化侧边栏，自填 API Key 即可让 AI 在网页中自动规划并执行跨页任务',
    home: CWS_DETAIL_BASE + 'imbddededgmcgfhfpcjmijokokekbkal',
  },
  {
    id: 'cws-chathub',
    cwsId: 'iaakpnchhognanibcahlpcplchdfmgma',
    source: 'chrome-web-store',
    category: 'ai',
    featured: true,
    openSource: true,
    supportsSidePanel: true,
    repo: 'chathub-dev/chathub',
    name: 'ChatHub 多模型对比',
    tag: '同屏多 AI',
    icon: 'bot',
    color: '#4f46e5',
    desc: 'GitHub 开源多模型客户端，一次提问同时并排对比 ChatGPT、Claude、Gemini、DeepSeek 与 Ollama 回答',
    home: CWS_DETAIL_BASE + 'iaakpnchhognanibcahlpcplchdfmgma',
  },
  {
    id: 'cws-runi',
    cwsId: 'dhdgahnfefoojenfojbcdaohbbdoabcd',
    source: 'chrome-web-store',
    category: 'ai',
    featured: false,
    openSource: true,
    supportsSidePanel: true,
    repo: 'OmniMindNB/ai-assistant-for-browsers',
    name: 'Runi AI 助手',
    tag: 'MIT 开源',
    icon: 'bot',
    color: '#7c3aed',
    desc: 'MIT 开源轻量级浏览器 AI 侧边栏助手，支持网页上下文问答、摘要与自定义模型接口',
    home: CWS_DETAIL_BASE + 'dhdgahnfefoojenfojbcdaohbbdoabcd',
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
    id: 'cws-kiss-translator',
    cwsId: 'bdiifdefkgmcblbcghdlonllpjhhjgof',
    source: 'chrome-web-store',
    category: 'translate',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'fishjar/kiss-translator',
    name: '简约翻译 (KISS)',
    tag: '开源双语',
    icon: 'languages',
    color: '#0ea5e9',
    desc: 'GitHub 高星 GPL-3.0 开源双语对照翻译，支持网页、YouTube 字幕、PDF/EPUB 及本机离线 AI 翻译',
    home: CWS_DETAIL_BASE + 'bdiifdefkgmcblbcghdlonllpjhhjgof',
  },
  {
    id: 'cws-read-frog',
    cwsId: 'modkelfkcfjpgbfmnbnllalkiogfofhb',
    source: 'chrome-web-store',
    category: 'translate',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'mengxi-ream/read-frog',
    name: 'Read Frog 陪读蛙',
    tag: 'AI 精读',
    icon: 'book-open',
    color: '#16a34a',
    desc: 'GitHub 开源 AI 沉浸翻译与外语精读工具，支持全文语境翻译、生词闪卡复习与视频双语字幕',
    home: CWS_DETAIL_BASE + 'modkelfkcfjpgbfmnbnllalkiogfofhb',
  },
  {
    id: 'cws-openai-translator',
    cwsId: 'ogjibjphoadhljaoicdnjnmgokohngcc',
    source: 'chrome-web-store',
    category: 'translate',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'openai-translator/openai-translator',
    name: 'OpenAI Translator',
    tag: '划词润色',
    icon: 'languages',
    color: '#10b981',
    desc: 'GitHub 开源 AI 划词翻译扩展，支持多语种翻译、文本润色、要点总结与自定义提示词动作',
    home: CWS_DETAIL_BASE + 'ogjibjphoadhljaoicdnjnmgokohngcc',
  },
  {
    id: 'cws-obsidian-clipper',
    cwsId: 'cnjifjpddelmedmihgijeibhnjfabmlf',
    source: 'chrome-web-store',
    category: 'translate',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'obsidianmd/obsidian-clipper',
    name: 'Obsidian Web Clipper',
    tag: 'Markdown 剪藏',
    icon: 'file-down',
    color: '#8b5cf6',
    desc: '开源网页剪藏工具，将文章与高亮批注保存为本地 Markdown 笔记，支持自定义模板与离线阅读',
    home: CWS_DETAIL_BASE + 'cnjifjpddelmedmihgijeibhnjfabmlf',
  },
  {
    id: 'cws-singlefile',
    cwsId: 'mpiodijhokgodhhofbcjdecpffjipkle',
    source: 'chrome-web-store',
    category: 'translate',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'gildas-lormeau/SingleFile',
    name: 'SingleFile 网页归档',
    tag: '离线保存',
    icon: 'file-down',
    color: '#0ea5e9',
    desc: '一键将完整网页（含图片、字体与样式）打包保存为单个离线 HTML 文件',
    home: CWS_DETAIL_BASE + 'mpiodijhokgodhhofbcjdecpffjipkle',
  },
  {
    id: 'cws-ubol',
    cwsId: 'ddkjiahejlhfcafbddmgiahcphecmpfh',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'uBlockOrigin/uBOL-home',
    name: 'uBlock Origin Lite',
    tag: '广告拦截',
    icon: 'shield',
    color: '#e11d48',
    desc: '轻量级 MV3 开源广告与追踪器拦截器，低内存占用且无需持续后台权限',
    home: CWS_DETAIL_BASE + 'ddkjiahejlhfcafbddmgiahcphecmpfh',
  },
  {
    id: 'cws-privacy-badger',
    cwsId: 'pkehgijcmpdhfbdbbnkijodmdjhbjlgp',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'EFForg/privacybadger',
    name: 'Privacy Badger',
    tag: '追踪拦截',
    icon: 'shield',
    color: '#f97316',
    desc: 'EFF 出品的开源隐私保护扩展，自动学习并拦截隐蔽的第三方跨站追踪器',
    home: CWS_DETAIL_BASE + 'pkehgijcmpdhfbdbbnkijodmdjhbjlgp',
  },
  {
    id: 'cws-sponsorblock',
    cwsId: 'mnjggcdmjocbbbhaepdhchncahnbgone',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'ajayyy/SponsorBlock',
    name: 'SponsorBlock',
    tag: '跳过赞助',
    icon: 'play-circle',
    color: '#dc2626',
    desc: '开源众包 YouTube 片段跳过工具，自动跳过视频中的口播广告、片头与无关段落',
    home: CWS_DETAIL_BASE + 'mnjggcdmjocbbbhaepdhchncahnbgone',
  },
  {
    id: 'cws-ublacklist',
    cwsId: 'pncfbmialoiaghdehhbnbhkkgmjanfhe',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'iorate/ublacklist',
    name: 'uBlacklist 搜索净化',
    tag: '屏蔽内容农场',
    icon: 'shield',
    color: '#475569',
    desc: 'GitHub 开源搜索结果净化工具，一键屏蔽 Google/Bing 中的低质内容农场站点，支持订阅社区黑名单',
    home: CWS_DETAIL_BASE + 'pncfbmialoiaghdehhbnbhkkgmjanfhe',
  },
  {
    id: 'cws-istilldontcareaboutcookies',
    cwsId: 'edibdbjcniadpccecjdfdjjppcpchdlm',
    source: 'chrome-web-store',
    category: 'privacy',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'OhMyGuus/I-Still-Dont-Care-About-Cookies',
    name: 'Cookie 弹窗屏蔽',
    tag: '免打扰',
    icon: 'shield',
    color: '#b45309',
    desc: 'GitHub 开源无商业化分支，自动隐藏或处理海外网站烦人的 Cookie 隐私同意横幅',
    home: CWS_DETAIL_BASE + 'edibdbjcniadpccecjdfdjjppcpchdlm',
  },
  {
    id: 'cws-screenity',
    cwsId: 'kbbdabhdfibnancpjfhlkhafgdilcnji',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'alyssaxuu/screenity',
    name: 'Screenity 开源录屏',
    tag: '录屏标注',
    icon: 'camera',
    color: '#2563eb',
    desc: 'GitHub 19k★ 开源免费录屏与实时画笔标注工具，支持本地离线剪辑导出，无需注册账号',
    home: CWS_DETAIL_BASE + 'kbbdabhdfibnancpjfhlkhafgdilcnji',
  },
  {
    id: 'cws-harper',
    cwsId: 'lodbfhdipoipcjmlebjbgmmgekckhpfb',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'automattic/harper',
    name: 'Harper 离线语法检查',
    tag: 'Rust 离线',
    icon: 'clipboard-check',
    color: '#0f766e',
    desc: 'GitHub 18k★ Rust 驱动的本地离线英文语法拼写检查器，毫秒级响应且不上传任何输入内容',
    home: CWS_DETAIL_BASE + 'lodbfhdipoipcjmlebjbgmmgekckhpfb',
  },
  {
    id: 'cws-rsshub-radar',
    cwsId: 'kefjpfngnndepjbopdmoebkipbgkggaa',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'DIYgod/RSSHub-Radar',
    name: 'RSSHub Radar',
    tag: 'RSS 发现',
    icon: 'globe',
    color: '#f97316',
    desc: 'GitHub 开源 RSS 订阅发现工具，自动嗅探当前网站的 RSS 与 RSSHub 订阅源并一键复制',
    home: CWS_DETAIL_BASE + 'kefjpfngnndepjbopdmoebkipbgkggaa',
  },
  {
    id: 'cws-bitwarden',
    cwsId: 'nngceckbapebfimnlniiiahkandclblb',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'bitwarden/clients',
    name: 'Bitwarden 密码管理器',
    tag: '密码管理',
    icon: 'lock',
    color: '#2563eb',
    desc: '开源跨平台端到端加密密码库，支持网页登录自动填充与密钥管理',
    home: CWS_DETAIL_BASE + 'nngceckbapebfimnlniiiahkandclblb',
  },
  {
    id: 'cws-vimium',
    cwsId: 'dbepggeogbaibhgnhhndojpepiihcmeb',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'philc/vimium',
    name: 'Vimium 键盘导航',
    tag: '键盘效率',
    icon: 'sliders-horizontal',
    color: '#10b981',
    desc: '全键盘快捷操作网页滚动、链接跳转与窗口切换，双手不离键盘',
    home: CWS_DETAIL_BASE + 'dbepggeogbaibhgnhhndojpepiihcmeb',
  },
  {
    id: 'cws-video-speed-controller',
    cwsId: 'nffaoalbilbmmfgbnbgppjihopabppdk',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'igrigorik/videospeed',
    name: 'Video Speed Controller',
    tag: '视频倍速',
    icon: 'play-circle',
    color: '#10b981',
    desc: '为任意 HTML5 网页视频提供精细倍速调节、快捷键进退与画中画控制',
    home: CWS_DETAIL_BASE + 'nffaoalbilbmmfgbnbgppjihopabppdk',
  },

  {
    id: 'cws-onetab',
    cwsId: 'chphlpgkkbolifaimnlloiipkdnihall',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    supportsSidePanel: false,
    name: 'OneTab 标签整理',
    tag: '省内存',
    icon: 'layout-grid',
    color: '#0284c7',
    desc: '一键将大量打开的标签页收纳为清爽清单，显著降低内存占用并支持随时恢复',
    home: CWS_DETAIL_BASE + 'chphlpgkkbolifaimnlloiipkdnihall',
  },
  {
    id: 'cws-gofullpage',
    cwsId: 'fdpohaocaechififmbbbbbknoalclacl',
    source: 'chrome-web-store',
    category: 'productivity',
    featured: false,
    supportsSidePanel: false,
    name: 'GoFullPage 长截图',
    tag: '整页截图',
    icon: 'camera',
    color: '#0ea5e9',
    desc: '一键滚动截取完整网页长图，支持导出高清 PNG 或 PDF 文件',
    home: CWS_DETAIL_BASE + 'fdpohaocaechififmbbbbbknoalclacl',
  },
  {
    id: 'cws-refined-github',
    cwsId: 'hlepfoohegkhhmjieoechaddaejaokhf',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'refined-github/refined-github',
    name: 'Refined GitHub',
    tag: 'GitHub 增强',
    icon: 'code-2',
    color: '#111827',
    desc: 'GitHub 25k★ 开源增强神器，为 GitHub 带来 200+ 实用界面优化、PR 快捷操作与代码可读性改进',
    home: CWS_DETAIL_BASE + 'hlepfoohegkhhmjieoechaddaejaokhf',
  },
  {
    id: 'cws-react-devtools',
    cwsId: 'fmkadmapgofadopljbjfkapdkoienihi',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'facebook/react',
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
    openSource: true,
    supportsSidePanel: false,
    repo: 'vuejs/devtools',
    name: 'Vue.js devtools',
    tag: '开发调试',
    icon: 'code-2',
    color: '#16a34a',
    desc: 'Vue 官方开发者调试工具，实时检查组件层级、状态管理与事件流',
    home: CWS_DETAIL_BASE + 'nhdogjmejiglipccpnnnanhbledajbpd',
  },

  {
    id: 'cws-wappalyzer',
    cwsId: 'gppongmhjkpfnbhagpmjfkannfbllamg',
    source: 'chrome-web-store',
    category: 'devtools',
    featured: false,
    supportsSidePanel: false,
    name: 'Wappalyzer 技术识别',
    tag: '技术栈',
    icon: 'code-2',
    color: '#6d28d9',
    desc: '一键识别当前网站使用的前端框架、CMS、统计服务、CDN 与构建工具',
    home: CWS_DETAIL_BASE + 'gppongmhjkpfnbhagpmjfkannfbllamg',
  },
  {
    id: 'cws-darkreader',
    cwsId: 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
    source: 'chrome-web-store',
    category: 'appearance',
    featured: true,
    openSource: true,
    supportsSidePanel: false,
    repo: 'darkreader/darkreader',
    name: 'Dark Reader',
    tag: '深色护眼',
    icon: 'moon',
    color: '#4f46e5',
    desc: 'GitHub 22k★ 老牌开源护眼扩展，为任意网站精细调节深色模式、亮度与对比度',
    home: CWS_DETAIL_BASE + 'eimadpbcbfnmbkopoojfekhnkhdbieeh',
  },
  {
    id: 'cws-violentmonkey',
    cwsId: 'jinjaccalgkegednnccohejagnlnfdag',
    source: 'chrome-web-store',
    category: 'appearance',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'violentmonkey/violentmonkey',
    name: 'Violentmonkey（暴力猴）',
    tag: '开源脚本',
    icon: 'code-2',
    color: '#7c3aed',
    desc: 'GitHub MIT 开源轻量用户脚本管理器，支持 GreasyFork 脚本与 WebDAV 同步，完全开源透明',
    home: CWS_DETAIL_BASE + 'jinjaccalgkegednnccohejagnlnfdag',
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
    id: 'cws-stylus',
    cwsId: 'clngdbkpkpeebahjckkjfobafhncgmne',
    source: 'chrome-web-store',
    category: 'appearance',
    featured: false,
    openSource: true,
    supportsSidePanel: false,
    repo: 'openstyles/stylus',
    name: 'Stylus 网页换肤',
    tag: '自定义 CSS',
    icon: 'palette',
    color: '#14b8a6',
    desc: '开源用户样式管理器，为常用网站安装社区主题或编写自定义 CSS 美化排版',
    home: CWS_DETAIL_BASE + 'clngdbkpkpeebahjckkjfobafhncgmne',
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

const DYNAMIC_SIDE_PANEL_CANDIDATES = [
  'sidepanel.html',
  'side-panel.html',
  'sidebar.html',
  'side_panel.html',
  'sidepanel/index.html',
  'side-panel/index.html',
  'panel/index.html',
  'panel.html',
];

function getSidePanelPathFromManifest(manifest, extDir = '') {
  if (!manifest || typeof manifest !== 'object') return '';
  const sp = manifest.side_panel?.default_path;
  if (typeof sp === 'string' && sp.trim()) return sp.trim().replace(/^\/+/, '');
  const perms = Array.isArray(manifest.permissions) ? manifest.permissions : [];
  if (extDir && perms.includes('sidePanel')) {
    for (const rel of DYNAMIC_SIDE_PANEL_CANDIDATES) {
      try {
        if (fs.existsSync(path.join(extDir, rel))) return rel;
      } catch {}
    }
  }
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

function inflateRawAsync(buf) {
  return new Promise((resolve, reject) => {
    zlib.inflateRaw(buf, (err, out) => (err ? reject(err) : resolve(out)));
  });
}

function makeUnsupportedZipError(reason) {
  const err = new Error(reason || 'Unsupported ZIP feature');
  err.code = 'UNSUPPORTED_ZIP_METHOD';
  return err;
}

/**
 * Pure Node.js in-memory ZIP extractor (Store=0 / Deflate=8) with Zip-Slip
 * validation and bounded parallel disk writes. Avoids spawning PowerShell
 * Expand-Archive on Windows (which is 10-30x slower and triggers AV scans per file).
 * Throws err.code === 'UNSUPPORTED_ZIP_METHOD' for ZIP64 / encrypted / exotic
 * compression methods so callers can fall back to the OS unzip helper.
 */
async function extractZipBuffer(zipBuf, destDir, onProgress) {
  if (!Buffer.isBuffer(zipBuf) || zipBuf.length < 22) {
    throw new Error('无效的 ZIP 压缩包');
  }
  // Scan backwards for End of Central Directory (EOCD: 0x06054b50)
  const minOff = Math.max(0, zipBuf.length - 65557);
  let eocdOff = -1;
  for (let i = zipBuf.length - 22; i >= minOff; i--) {
    if (zipBuf.readUInt32LE(i) === 0x06054b50) {
      const commentLen = zipBuf.readUInt16LE(i + 20);
      if (i + 22 + commentLen === zipBuf.length) {
        eocdOff = i;
        break;
      }
    }
  }
  if (eocdOff < 0) throw new Error('ZIP 文件缺少目录尾记录');

  const diskNum = zipBuf.readUInt16LE(eocdOff + 4);
  const cdDisk = zipBuf.readUInt16LE(eocdOff + 6);
  const cdEntryCount = zipBuf.readUInt16LE(eocdOff + 10);
  const cdSize = zipBuf.readUInt32LE(eocdOff + 12);
  const cdOffset = zipBuf.readUInt32LE(eocdOff + 16);
  if (
    diskNum === 0xffff || cdDisk === 0xffff || cdEntryCount === 0xffff ||
    cdSize === 0xffffffff || cdOffset === 0xffffffff || diskNum !== 0 || cdDisk !== 0
  ) {
    throw makeUnsupportedZipError('ZIP64 or multi-disk archive');
  }
  if (cdOffset + cdSize > zipBuf.length) {
    throw new Error('ZIP 中央目录越界');
  }

  const destRoot = path.resolve(destDir);
  const destPrefix = destRoot.endsWith(path.sep) ? destRoot : destRoot + path.sep;
  const entries = [];
  let pos = cdOffset;
  const cdEnd = cdOffset + cdSize;

  while (pos < cdEnd) {
    if (pos + 46 > cdEnd || zipBuf.readUInt32LE(pos) !== 0x02014b50) {
      throw new Error('ZIP 中央目录记录损坏');
    }
    const flags = zipBuf.readUInt16LE(pos + 8);
    const method = zipBuf.readUInt16LE(pos + 10);
    const compSize = zipBuf.readUInt32LE(pos + 20);
    const uncompSize = zipBuf.readUInt32LE(pos + 24);
    const nameLen = zipBuf.readUInt16LE(pos + 28);
    const extraLen = zipBuf.readUInt16LE(pos + 30);
    const commentLen = zipBuf.readUInt16LE(pos + 32);
    const localOff = zipBuf.readUInt32LE(pos + 42);
    if (flags & 0x01) throw makeUnsupportedZipError('Encrypted ZIP entry');
    if (method !== 0 && method !== 8) throw makeUnsupportedZipError(`Unsupported method ${method}`);
    if (compSize === 0xffffffff || uncompSize === 0xffffffff || localOff === 0xffffffff) {
      throw makeUnsupportedZipError('ZIP64 entry');
    }
    const nameStart = pos + 46;
    const nameEnd = nameStart + nameLen;
    if (nameEnd > cdEnd) throw new Error('ZIP 文件名越界');
    const rawName = zipBuf.subarray(nameStart, nameEnd).toString('utf8');
    pos = nameEnd + extraLen + commentLen;

    // Zip-Slip & unsafe path check before touching disk
    if (
      !rawName ||
      rawName.includes('\0') ||
      rawName.startsWith('/') ||
      rawName.startsWith('\\') ||
      /^[A-Za-z]:/.test(rawName) ||
      /(^|[\\/])\.\.([\\/]|$)/.test(rawName)
    ) {
      throw new Error('压缩包包含不安全路径: ' + rawName.slice(0, 80));
    }
    const isDir = rawName.endsWith('/') || rawName.endsWith('\\');
    const normalizedRel = rawName.replace(/\\/g, '/').replace(/\/+$/, '');
    if (!normalizedRel) continue;
    const outPath = path.resolve(destRoot, normalizedRel);
    if (outPath !== destRoot && !outPath.startsWith(destPrefix)) {
      throw new Error('压缩包包含不安全路径: ' + rawName.slice(0, 80));
    }
    entries.push({ outPath, isDir, method, compSize, localOff });
  }

  fs.rmSync(destRoot, { recursive: true, force: true });
  fs.mkdirSync(destRoot, { recursive: true });

  const createdDirs = new Set([destRoot]);
  const ensureDir = (dir) => {
    if (createdDirs.has(dir)) return;
    fs.mkdirSync(dir, { recursive: true });
    createdDirs.add(dir);
  };

  const files = [];
  for (const entry of entries) {
    if (entry.isDir) { ensureDir(entry.outPath); continue; }
    files.push(entry);
  }

  const total = files.length;
  if (total === 0) {
    try { onProgress?.({ done: 0, total: 0 }); } catch {}
    return { files: 0 };
  }

  let nextIdx = 0;
  let done = 0;
  let lastEmit = 0;
  const concurrency = Math.min(16, total);

  const worker = async () => {
    while (true) {
      const idx = nextIdx++;
      if (idx >= total) return;
      const entry = files[idx];
      if (entry.localOff + 30 > zipBuf.length || zipBuf.readUInt32LE(entry.localOff) !== 0x04034b50) {
        throw new Error('ZIP 本地文件头损坏');
      }
      const lhNameLen = zipBuf.readUInt16LE(entry.localOff + 26);
      const lhExtraLen = zipBuf.readUInt16LE(entry.localOff + 28);
      const dataStart = entry.localOff + 30 + lhNameLen + lhExtraLen;
      const dataEnd = dataStart + entry.compSize;
      if (dataEnd > zipBuf.length) throw new Error('ZIP 数据段越界');
      const compSlice = zipBuf.subarray(dataStart, dataEnd);
      const payload = entry.method === 0 ? compSlice : await inflateRawAsync(compSlice);
      ensureDir(path.dirname(entry.outPath));
      await fs.promises.writeFile(entry.outPath, payload);
      done++;
      const now = Date.now();
      if (onProgress && (done === total || now - lastEmit >= 40)) {
        lastEmit = now;
        try { onProgress({ done, total }); } catch {}
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return { files: total };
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
  extractZipBuffer,
};
