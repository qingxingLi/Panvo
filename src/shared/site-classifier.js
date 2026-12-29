'use strict';

(function (root, factory) {
  const api = factory(
    typeof require === 'function' ? require('./site-key') : (root && root.PanvoSiteKey ? root.PanvoSiteKey : null)
  );
  if (typeof module === 'object' && module.exports) module.exports = api;
  if (root) root.PanvoSiteClassifier = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function (siteKeyMod) {
  const SITE_SMART_CATS = [
    '效率与办公',
    'AI 与开发',
    '影音娱乐',
    '搜索与资讯',
    '购物与生活',
    '云盘与工具',
    '其他',
  ];

  const REAL_CATS = SITE_SMART_CATS.slice(0, -1);

  const STORE_CAT_MAP = [
    { cat: 'AI 与开发', re: /AI|开发|编程|设计|代码|开源|云原生|运维|接口/i },
    { cat: '效率与办公', re: /办公|效率|文档|学习|教育|翻译|协作|邮箱|笔记|思维导图/i },
    { cat: '影音娱乐', re: /影音|视频|音乐|娱乐|游戏|动漫|直播|电影|播客|图片|壁纸/i },
    { cat: '搜索与资讯', re: /搜索|资讯|社区|新闻|阅读|门户|社交|博客|百科|财经|科技/i },
    { cat: '购物与生活', re: /购物|生活|出行|旅行|电商|外卖|地图|天气|健康|票务/i },
    { cat: '云盘与工具', re: /云盘|网盘|工具|存储|NAS|下载|资源|转换|测速|安全/i },
  ];

  const SUBDOMAIN_RULES = [
    { cat: 'AI 与开发', w: 4, re: /^(?:ai|llm|gpt|chat|bot|agent|model|ml|git|gitlab|code|dev|developer|developers|api|apis|sdk|cli|console|cloud|lab|playground|studio|build|ci|cd|docs-api|openapi|swagger|repo|repos|packages|pkg|registry|npm|pypi|docker|k8s|grafana|jenkins|sentry)$/i },
    { cat: '效率与办公', w: 4, re: /^(?:docs|doc|wiki|kb|help|notes|note|notion|mail|webmail|mx|calendar|cal|meet|meeting|room|oa|erp|crm|hr|bpm|jira|linear|trello|asana|work|office|excel|sheet|sheets|slide|slides|ppt|form|forms|project|projects|task|tasks|todo|translate|fanyi|dict|board|whiteboard|design|figma|canva)$/i },
    { cat: '影音娱乐', w: 4, re: /^(?:video|videos|v|tv|movie|movies|film|anime|acg|comic|manga|music|audio|fm|radio|podcast|live|stream|play|player|game|games|sport|sports|photo|photos|gallery|img|image|wallpaper)$/i },
    { cat: '搜索与资讯', w: 3.5, re: /^(?:news|info|blog|bbs|forum|community|discuss|feed|rss|read|reader|book|books|search|so|ask|zhidao|baike|media|press|post|posts|article|articles|finance|stock|quote|home|portal)$/i },
    { cat: '购物与生活', w: 4, re: /^(?:shop|store|mall|buy|market|item|cart|order|orders|pay|deal|deals|coupon|travel|trip|hotel|flight|train|map|maps|ditu|food|takeout|ticket|tickets|life|service)$/i },
    { cat: '云盘与工具', w: 4, re: /^(?:pan|drive|yun|disk|cloud-disk|file|files|storage|share|oss|s3|nas|fnos|dsm|synology|qnap|alist|openlist|webdav|ftp|dl|download|downloads|down|tool|tools|util|utils|convert|pdf|ocr|speed|speedtest|dns|ip|whois|router|admin|panel|status|monitor|homeassistant|ha)$/i },
  ];

  const TLD_RULES = [
    { cat: 'AI 与开发', w: 4.2, re: /\.(?:ai|dev|codes|coder|computer|software|systems|engineering|tech|cloud)$/i },
    { cat: 'AI 与开发', w: 1.5, re: /\.(?:io|sh|app)$/i },
    { cat: '效率与办公', w: 2.5, re: /\.(?:edu|edu\.cn|ac\.cn|academy|school|study|courses)$/i },
    { cat: '搜索与资讯', w: 2.8, re: /\.(?:news|press|media|blog|wiki|gov|gov\.cn|org\.cn)$/i },
    { cat: '购物与生活', w: 3.8, re: /\.(?:shop|store|shopping|market|buy|sale|deals|travel|hotel|flights)$/i },
    { cat: '影音娱乐', w: 3.5, re: /\.(?:tv|movie|film|music|audio|fm|video|live|game|games|fun|club)$/i },
    { cat: '云盘与工具', w: 2.8, re: /\.(?:tools|download|file|files|storage|cloud|disk|local|lan|home\.arpa)$/i },
  ];

  const PATH_RULES = [
    { cat: 'AI 与开发', w: 2.6, re: /\/(?:api|developer|developers|sdk|repo|repos|issues|pull|pulls|merge_requests|blob|tree|commits|playground|console|models?|prompts?|skills?|mcp|benchmark|packages?|releases?)(?:\/|$|\?)/i },
    { cat: '效率与办公', w: 2.6, re: /\/(?:docs?|wiki|kb|spaces?|pages?|boards?|projects?|tasks?|todos?|mail|inbox|compose|calendar|meetings?|sheets?|slides?|forms?|templates?|translate|course|courses|learn|lesson)(?:\/|$|\?)/i },
    { cat: '影音娱乐', w: 2.6, re: /\/(?:video|videos|watch|play|bangumi|anime|movie|movies|tv|live|stream|music|song|album|playlist|artist|radio|podcast|games?|steam|episode)(?:\/|$|\?)/i },
    { cat: '搜索与资讯', w: 2.2, re: /\/(?:news|article|articles|blog|posts?|story|stories|topic|topics|question|answers?|forum|thread|bbs|search|s|hot|trending|headline|paper|papers)(?:\/|$|\?)/i },
    { cat: '购物与生活', w: 2.8, re: /\/(?:shop|store|mall|product|products|item|goods|cart|checkout|order|orders|deals?|coupon|price|buy|hotel|flight|train|map|route|trip|booking)(?:\/|$|\?)/i },
    { cat: '云盘与工具', w: 2.8, re: /\/(?:drive|pan|files?|folders?|share|disk|webdav|download|downloads|tool|tools|convert|compress|merge|split|pdf|ocr|qr|json|format|speedtest|calc)(?:\/|$|\?)/i },
  ];

  const KEYWORD_RULES = [
    // AI 与开发
    { cat: 'AI 与开发', w: 5.5, re: /\b(?:github|gitlab|gitee|bitbucket|stackoverflow|stackexchange|npmjs|pypi|docker|kubernetes|k8s|vercel|netlify|render|railway|cloudflare|supabase|firebase|planetscale|neon|turso|upstash|huggingface|hugging\s*face|kaggle|colab|codepen|codesandbox|stackblitz|replit|leetcode|nowcoder|codeforces|atcoder|juejin|csdn|cnblogs|oschina|segmentfault|v2ex|infoq|ycombinator|mdn|w3schools|devdocs|postman|apifox|swagger|grafana|prometheus|sentry|datadog|jetbrains|vscode|cursor|windsurf|zed|copilot|deepseek|openai|chatgpt|anthropic|claude|gemini|aistudio|perplexity|poe|kimi|moonshot|doubao|tongyi|qwen|zhipu|chatglm|bigmodel|baichuan|minimax|ernie|yiyan|hunyuan|coze|dify|fastgpt|ragflow|ollama|lmstudio|vllm|openrouter|groq|mistral|grok|midjourney|runway|suno|udio|kling|jimeng|comfyui|replicate|siliconflow|modelscope|prompt|mcp)\b/i },
    { cat: 'AI 与开发', w: 3.2, re: /(?:大模型|人工智能|开发者|开发文档|接口文档|编程|代码|开源|前端|后端|全栈|算法|数据库|云服务器|容器|运维|部署|正则|编译器|深度学习|机器学习|神经网络|智能体|工作流|提示词|向量数据库|模型推理|可灵|即梦|硅基流动|魔搭|api\s*key|sdk|cli|ide|llm|rag|agent|devops|documentation|open\s*source|framework|library|repository|programming|developer|software|typescript|javascript|python|rust|golang|swift|kotlin|react|vue|nextjs|tailwind|electron|nodejs|webpack|vite)/i },
    { cat: 'AI 与开发', w: 2.2, re: /(?:ui\s*组件|组件库|设计系统|设计稿|原型|dribbble|behance|zcool|站酷|huaban|花瓣|iconfont|lucide|heroicons|shadcn|radix|tailwindcss|figma|sketch|mastergo|即时设计|pixso|lanhu|蓝湖|modao|墨刀|ui\s*design|ux\s*design|icon\s*set|color\s*palette|gradient|svg\s*editor|字体|配色)/i },

    // 效率与办公
    { cat: '效率与办公', w: 5.5, re: /\b(?:wps|kdocs|notion|obsidian|logseq|craft|bear|roam|remnote|hepta|affine|anytype|wolai|flowus|feishu|lark|dingtalk|wecom|wxwork|shimo|yuque|gitmind|xmind|mindmaster|processon|whimsical|miro|excalidraw|tldraw|canva|trello|linear|jira|confluence|asana|clickup|monday|airtable|baserow|nocodb|teable|slack|teams|zoom|voov|calendly|gmail|outlook|hotmail|proton|fastmail|foxmail|exmail|office|evernote|onenote|todoist|ticktick|dida365|youdao|deepl|lingva|grammarly|overleaf|latex|typst|zotero|mendeley|coursera|udemy|edx|mooc|icourse163|xuetangx|duolingo)\b/i },
    { cat: '效率与办公', w: 3.2, re: /(?:金山文档|腾讯文档|石墨文档|语雀|飞书|钉钉|企业微信|腾讯会议|我来|幕布|滴答清单|印象笔记|有道|网易邮箱|企业邮箱|邮箱|邮件|思维导图|流程图|甘特图|在线文档|协同办公|协作|办公|效率|笔记|知识库|白板|表格|幻灯片|日程|日历|待办|清单|项目管理|需求管理|工单|审批|考勤|报销|发票|合同|翻译|词典|背单词|学习平台|网课|在线课程|题库|论文|参考文献|简历|排版|演示文稿|markdown|spreadsheet|presentation|project\s*management|note[- ]?taking|knowledge\s*base|productivity|calendar|meeting|email|webmail|translator|dictionary|mind\s*map|flowchart|whiteboard|resume|invoice|workspace|collaboration)/i },

    // 影音娱乐
    { cat: '影音娱乐', w: 5.5, re: /\b(?:bilibili|acfun|douyin|kuaishou|tiktok|youtube|vimeo|dailymotion|netflix|disneyplus|hulu|primevideo|iqiyi|youku|mgtv|ixigua|xigua|spotify|kugou|kuwo|tidal|deezer|soundcloud|bandcamp|xiaoyuzhoufm|ximalaya|twitch|huya|douyu|steam|steamcommunity|epicgames|ubisoft|xbox|playstation|nintendo|ign|gamersky|taptap|mihoyo|hoyoverse|bangumi|myanimelist|anilist|crunchyroll|pixiv|wallhaven|unsplash|pexels|moyu)\b/i },
    { cat: '影音娱乐', w: 3.2, re: /(?:哔哩哔哩|b站|抖音|快手|西瓜视频|爱奇艺|优酷|腾讯视频|芒果tv|网易云音乐|qq音乐|酷狗|酷我|汽水音乐|小宇宙|喜马拉雅|虎牙|斗鱼|游民星空|动漫|番剧|追番|漫画|电影|电视剧|综艺|短剧|纪录片|直播|音乐|歌单|歌词|播客|有声书|电台|游戏|攻略|模组|摸鱼|宝可梦|娱乐|壁纸|摄影|图库|视频剪辑|streaming|movie|cinema|anime|manga|comic|music|playlist|podcast|audiobook|livestream|gaming|esports|wallpaper|entertainment|trailer|字幕)/i },

    // 搜索与资讯
    { cat: '搜索与资讯', w: 5.2, re: /\b(?:google|bing|baidu|yandex|duckduckgo|sogou|yahoo|ecosia|searx|zhihu|weibo|xiaohongshu|douban|tieba|hupu|nga|chiphell|coolapk|reddit|twitter|threads|mastodon|facebook|instagram|linkedin|pinterest|quora|medium|substack|hashnode|36kr|huxiu|tmtpost|sspai|ithome|cnbeta|mydrivers|ifanr|pingwest|leiphone|zaobao|reuters|bbc|cnn|nytimes|wsj|bloomberg|economist|theverge|techcrunch|wired|arstechnica|engadget|toutiao|sina|sohu|ifeng|thepaper|caixin|yicai|wallstreetcn|eastmoney|xueqiu|futunn|wikipedia|wikimedia|britannica|arxiv|pubmed)\b/i },
    { cat: '搜索与资讯', w: 3.0, re: /(?:知乎|微博|小红书|豆瓣|贴吧|虎扑|酷安|少数派|36氪|虎嗅|钛媒体|爱范儿|it之家|快科技|今日头条|澎湃新闻|财新|第一财经|华尔街见闻|财联社|东方财富|雪球|维基百科|百度百科|谷歌学术|搜索引擎|搜索|资讯|新闻|财经|行情|股票|基金|社区|论坛|热榜|博客|专栏|杂志|期刊|百科|论文检索|头条|快讯|深度报道|社交|动态|research\s*paper|journal|encyclopedia|breaking\s*news|newsletter|community|forum|discussion|magazine|finance|market\s*news)/i },

    // 购物与生活
    { cat: '购物与生活', w: 5.5, re: /\b(?:taobao|tmall|pinduoduo|suning|dangdang|amazon|ebay|aliexpress|temu|shein|shopify|etsy|target|walmart|costco|bestbuy|ikea|uniqlo|vmall|meituan|dianping|ctrip|qunar|fliggy|tuniu|12306|airbnb|booking|agoda|expedia|klook|tripadvisor|uber|didi|amap|gaode|smzdm|dewu|poizon|goofish|xianyu|mercari|beike|lianjia|bosszhipin|zhipin|lagou|liepin|indeed|glassdoor)\b/i },
    { cat: '购物与生活', w: 3.2, re: /(?:淘宝|天猫|京东|拼多多|唯品会|苏宁|当当|小米商城|华为商城|亚马逊|闲鱼|得物|什么值得买|值得买|美团|大众点评|饿了么|携程|去哪儿|飞猪|同程|途牛|铁路12306|高德地图|百度地图|滴滴|贝壳|链家|安居客|boss直聘|拉勾|猎聘|前程无忧|智联|购物|商城|电商|比价|优惠券|折扣|海淘|团购|外卖|美食|餐厅|菜谱|旅游|机票|酒店|民宿|火车票|打车|导航|地图|租房|二手房|求职|招聘|生活服务|天气|健康|挂号|医疗|银行|信用卡|理财|保险|shopping|ecommerce|marketplace|checkout|hotel|flight|booking|travel|restaurant|recipe|delivery|grocery|job\s*board|career|real\s*estate|weather)/i },

    // 云盘与工具
    { cat: '云盘与工具', w: 5.5, re: /\b(?:jianguoyun|alipan|aliyundrive|quark|115|weiyun|pikpak|dropbox|onedrive|mega|mediafire|wetransfer|terabox|icloud|nextcloud|owncloud|synology|qnap|fnos|fnnas|ugreen|zspace|openlist|alist|immich|jellyfin|emby|plex|qbittorrent|transmission|aria2|portainer|proxmox|esxi|unraid|truenas|openwrt|ikuai|adguard|pihole|speedtest|ip138|ipinfo|itdog|tinypng|tinyjpg|squoosh|iloveimg|ilovepdf|smallpdf|pdf24|pdfescape|upscayl|photopea|cloudconvert|convertio|freeconvert|ezgif|regex101|jsoncrack|cyberchef|caniuse|bitwarden|1password|keepass|vaultwarden|authy|tailscale|zerotier|ngrok|frp|wayback|virustotal|urlscan|shodan|censys)\b/i },
    { cat: '云盘与工具', w: 3.2, re: /(?:坚果云|百度网盘|阿里云盘|夸克网盘|123云盘|微云|飞牛|群晖|威联通|极空间|绿联私有云|私有云|网盘|云盘|云端硬盘|对象存储|文件传输|图床|相册备份|离线下载|路由器|软路由|防火墙|内网穿透|虚拟化|容器管理|监控面板|测速|网络诊断|ip查询|图片压缩|抠图|格式转换|pdf转换|pdf编辑|在线工具|实用工具|计算器|二维码|短链接|密码管理|安全检测|抓包|json格式化|正则测试|base64|时间戳|file\s*sharing|cloud\s*storage|backup|converter|compressor|pdf\s*tool|online\s*tool|utility|calculator|password\s*manager|speed\s*test|dns\s*lookup|homelab|self[- ]?hosted|nas\b|webdav)/i },
  ];

  const OG_TYPE_RULES = [
    { cat: '影音娱乐', w: 3.2, re: /^(?:video|music)(?:\.|$)/i },
    { cat: '购物与生活', w: 3.2, re: /^(?:product|restaurant|hotel|place)(?:\.|$)/i },
    { cat: '搜索与资讯', w: 1.8, re: /^(?:article|book|profile)(?:\.|$)/i },
  ];

  function decodeEntities(s) {
    return String(s || '')
      .replace(/&amp;/gi, '&')
      .replace(/&lt;/gi, '<')
      .replace(/&gt;/gi, '>')
      .replace(/&quot;/gi, '"')
      .replace(/&#39;|&apos;/gi, "'")
      .replace(/&#(\d+);/g, (_, n) => {
        const c = parseInt(n, 10);
        return Number.isFinite(c) && c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
      })
      .replace(/&#x([0-9a-f]+);/gi, (_, h) => {
        const c = parseInt(h, 16);
        return Number.isFinite(c) && c > 0 && c < 0x110000 ? String.fromCodePoint(c) : '';
      })
      .replace(/\s+/g, ' ')
      .trim();
  }

  function extractAttr(tag, name) {
    const re = new RegExp(`\\b${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s"'=<>` + '`' + `]+))`, 'i');
    const m = String(tag || '').match(re);
    return m ? decodeEntities(m[1] ?? m[2] ?? m[3] ?? '') : '';
  }

  function extractMetaFromHtml(rawHtml) {
    const html = String(rawHtml || '').slice(0, 262144);
    if (!html) return { title: '', description: '', keywords: '', ogType: '', siteName: '' };
    let title = '';
    const titleM = html.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i);
    if (titleM) title = decodeEntities(titleM[1].replace(/<[^>]+>/g, ''));
    let description = '';
    let keywords = '';
    let ogType = '';
    let siteName = '';
    const metaTags = html.match(/<meta\b[^>]*>/gi) || [];
    for (const tag of metaTags) {
      const key = (extractAttr(tag, 'property') || extractAttr(tag, 'name') || extractAttr(tag, 'http-equiv')).toLowerCase();
      if (!key) continue;
      const content = extractAttr(tag, 'content');
      if (!content) continue;
      if ((key === 'description' || key === 'og:description' || key === 'twitter:description') && (!description || key === 'og:description')) {
        description = content.slice(0, 400);
      } else if (key === 'keywords' && !keywords) {
        keywords = content.slice(0, 300);
      } else if (key === 'og:type' && !ogType) {
        ogType = content.slice(0, 60);
      } else if ((key === 'og:site_name' || key === 'application-name') && !siteName) {
        siteName = content.slice(0, 120);
      }
    }
    return { title, description, keywords, ogType, siteName };
  }

  function mapStoreCategory(rawName) {
    const cn = String(rawName || '').trim();
    if (!cn) return '';
    for (const r of STORE_CAT_MAP) {
      if (r.re.test(cn)) return r.cat;
    }
    return '';
  }

  function parseUrlParts(rawUrl) {
    const s = String(rawUrl || '').trim();
    if (!s) return { url: '', host: '', root: '', sub: '', path: '', isLan: false, port: '' };
    const normalized = /^https?:\/\//i.test(s) ? s : ('https://' + s);
    try {
      const u = new URL(normalized);
      const host = u.hostname.toLowerCase().replace(/^www\./, '');
      const port = u.port || '';
      const isIpv4 = /^(?:\d{1,3}\.){3}\d{1,3}$/.test(host);
      const isLan = host === 'localhost'
        || host.endsWith('.local')
        || host.endsWith('.lan')
        || host.endsWith('.home.arpa')
        || /^192\.168\./.test(host)
        || /^10\./.test(host)
        || /^127\./.test(host)
        || /^172\.(?:1[6-9]|2\d|3[01])\./.test(host)
        || /^\[?(?:fe80|fc00|fd[0-9a-f]{2}|::1)/i.test(host)
        || (isIpv4 && !!port);
      const root = (siteKeyMod && typeof siteKeyMod.rootDomainOf === 'function')
        ? (siteKeyMod.rootDomainOf(u.href) || host)
        : host;
      let sub = '';
      if (!isIpv4 && root && host.length > root.length && host.endsWith('.' + root)) {
        sub = host.slice(0, -(root.length + 1));
      }
      return {
        url: u.href,
        host,
        root,
        sub,
        path: `${u.pathname || ''}${u.search || ''}`,
        isLan,
        port,
      };
    } catch {
      return { url: s, host: '', root: '', sub: '', path: '', isLan: false, port: '' };
    }
  }

  function scoreSiteCategories(input = {}) {
    const scores = Object.create(null);
    REAL_CATS.forEach(c => { scores[c] = 0; });
    const add = (cat, w) => {
      if (cat && scores[cat] !== undefined && w > 0) scores[cat] += w;
    };

    const parts = parseUrlParts(input.url);
    const title = String(input.title || '');
    const siteName = String(input.siteName || '');
    const description = String(input.description || '');
    const keywords = String(input.keywords || '');
    const ogType = String(input.ogType || '');

    const mappedStore = mapStoreCategory(input.storeCat);
    if (mappedStore) add(mappedStore, 7.5);

    if (parts.isLan) add('云盘与工具', 6.0);

    if (parts.sub) {
      for (const lbl of parts.sub.split('.')) {
        for (const r of SUBDOMAIN_RULES) {
          if (r.re.test(lbl)) add(r.cat, r.w);
        }
      }
    }

    if (parts.host) {
      for (const r of TLD_RULES) {
        if (r.re.test(parts.host)) add(r.cat, r.w);
      }
    }

    if (parts.path) {
      for (const r of PATH_RULES) {
        if (r.re.test(parts.path)) add(r.cat, r.w);
      }
    }

    if (ogType) {
      for (const r of OG_TYPE_RULES) {
        if (r.re.test(ogType)) add(r.cat, r.w);
      }
    }

    const primaryText = `${parts.host} ${parts.path} ${title} ${siteName}`;
    const metaText = `${description} ${keywords}`;
    for (const r of KEYWORD_RULES) {
      if (r.re.test(primaryText)) add(r.cat, r.w);
      if (metaText && r.re.test(metaText)) add(r.cat, Math.max(1.8, r.w * 0.65));
    }

    if (parts.port) {
      const p = Number(parts.port);
      if ([3000, 3001, 5173, 8000, 8080, 8888, 9000, 9090, 9443].includes(p) && parts.isLan) {
        add('云盘与工具', 2.0);
      }
      if ([8096, 8920, 32400, 2283].includes(p)) {
        add('影音娱乐', 4.5);
      }
      if ([5000, 5001, 5666, 5244, 6800, 8085, 8123].includes(p)) {
        add('云盘与工具', 4.0);
      }
    }

    let bestCat = '其他';
    let bestScore = 0;
    let secondScore = 0;
    for (const cat of REAL_CATS) {
      const val = scores[cat];
      if (val > bestScore) {
        secondScore = bestScore;
        bestScore = val;
        bestCat = cat;
      } else if (val > secondScore) {
        secondScore = val;
      }
    }

    const threshold = 2.0;
    if (bestScore < threshold) {
      return { category: '其他', score: bestScore, secondScore, scores, confident: false };
    }
    return {
      category: bestCat,
      score: bestScore,
      secondScore,
      scores,
      confident: bestScore >= 4.0 || (bestScore - secondScore) >= 1.5,
    };
  }

  function classifySite(input = {}) {
    return scoreSiteCategories(input).category;
  }

  return {
    SITE_SMART_CATS,
    mapStoreCategory,
    extractMetaFromHtml,
    scoreSiteCategories,
    classifySite,
  };
});
