'use strict';
const { app, ipcMain, dialog, net } = require('electron');
const path = require('path');
const fs = require('fs');
const { execFile } = require('child_process');
const { pathToFileURL } = require('url');

function registerWidgetsIpc(ctx, { fetchBuf }) {
  const _trCache = new Map();
  async function translateTextsViaFreeApi(texts, targetLang = 'zh-CN') {
    const tl = ['zh-CN', 'zh-TW', 'en', 'ja', 'ko'].includes(targetLang) ? targetLang : 'zh-CN';
    const out = new Array(texts.length).fill('');
    const missingIdx = [];
    const missingTexts = [];
    for (let i = 0; i < texts.length; i++) {
      const raw = String(texts[i] || '').trim().slice(0, 1600);
      if (!raw) continue;
      const ck = tl + '|' + raw;
      if (_trCache.has(ck)) out[i] = _trCache.get(ck);
      else { missingIdx.push(i); missingTexts.push(raw); }
    }
    if (!missingTexts.length) return out;
    const SEP = '\n⟪P⟫\n';
    const joined = missingTexts.join(SEP);
    let translated = null;
    try {
      const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(joined);
      const resp = await net.fetch(u, { signal: AbortSignal.timeout(7000) });
      if (resp.ok) {
        const data = await resp.json();
        if (Array.isArray(data?.[0])) {
          translated = data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('');
        }
      }
    } catch {}
    if (translated) {
      const parts = translated.split(/\s*⟪\s*P\s*⟫\s*/);
      if (parts.length === missingTexts.length) {
        parts.forEach((p, k) => {
          const val = String(p || '').trim();
          out[missingIdx[k]] = val;
          if (val) {
            if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
            _trCache.set(tl + '|' + missingTexts[k], val);
          }
        });
        return out;
      }
    }
    // Fallback: translate individually if delimiter split mismatched
    for (let k = 0; k < missingTexts.length; k++) {
      try {
        const u = 'https://translate.googleapis.com/translate_a/single?client=gtx&sl=auto&tl=' + encodeURIComponent(tl) + '&dt=t&q=' + encodeURIComponent(missingTexts[k]);
        const resp = await net.fetch(u, { signal: AbortSignal.timeout(5000) });
        if (!resp.ok) continue;
        const data = await resp.json();
        const val = Array.isArray(data?.[0]) ? data[0].map(seg => (Array.isArray(seg) && seg[0]) ? seg[0] : '').join('').trim() : '';
        if (val) {
          out[missingIdx[k]] = val;
          if (_trCache.size >= 1500) _trCache.delete(_trCache.keys().next().value);
          _trCache.set(tl + '|' + missingTexts[k], val);
        }
      } catch {}
    }
    return out;
  }
  ipcMain.handle('panvo:translate-batch', async (e, payload) => {
    const senderId = e?.sender?.id;
    let allowed = false;
    for (const t of ctx.wins.values()) {
      if (t && t.wcId === senderId) {
        const pref = ctx.getWinSitePref ? ctx.getWinSitePref(t) : ctx.getSitePref(t.siteKey);
        allowed = !!pref?.extensions?.pageTranslate;
        break;
      }
    }
    if (!allowed) return { ok: false, items: [] };
    const texts = Array.isArray(payload?.texts) ? payload.texts.slice(0, 16) : [];
    if (!texts.length) return { ok: true, items: [] };
    const items = await translateTextsViaFreeApi(texts, payload?.tl || 'zh-CN');
    return { ok: true, items };
  });

  let bingListCache = null;
  let bingListAt = 0;
  function wallpaperCacheDir() {
    const d = path.join(app.getPath('userData'), 'wallpaper-cache');
    fs.mkdirSync(d, { recursive: true });
    return d;
  }
  async function fetchBingList(force = false) {
    if (!force && bingListCache && Date.now() - bingListAt < 3 * 3600e3) return bingListCache;
    const urls = [
      'https://cn.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=zh-CN',
      'https://www.bing.com/HPImageArchive.aspx?format=js&idx=0&n=8&mkt=en-US',
    ];
    for (const api of urls) {
      const buf = await fetchBuf(api, 7000);
      if (!buf) continue;
      try {
        const data = JSON.parse(buf.toString('utf8'));
        const imgs = (data.images || []).filter(x => x.url).map(x => {
          const base = api.startsWith('https://cn.') ? 'https://cn.bing.com' : 'https://www.bing.com';
          const uhdPath = x.urlbase ? `${x.urlbase}_UHD.jpg` : x.url;
          return {
            id: x.startdate || x.hsh || String(Math.random()),
            url: new URL(uhdPath, base).href,
            fallbackUrl: new URL(x.url, base).href,
            title: x.title || (x.copyright || '').split('(')[0].trim() || '必应每日壁纸',
            copyright: x.copyright || '',
            date: x.startdate || '',
          };
        });
        if (imgs.length) {
          bingListCache = imgs;
          bingListAt = Date.now();
          try { fs.writeFileSync(path.join(wallpaperCacheDir(), 'meta.json'), JSON.stringify(imgs, null, 1)); } catch {}
          return imgs;
        }
      } catch {}
    }
    try {
      const saved = JSON.parse(fs.readFileSync(path.join(wallpaperCacheDir(), 'meta.json'), 'utf8'));
      if (Array.isArray(saved) && saved.length) { bingListCache = saved; return saved; }
    } catch {}
    return [];
  }
  async function getBingWallpaper(idx = 0, force = false) {
    const list = await fetchBingList(force);
    const dir = wallpaperCacheDir();
    if (!list.length) {
      try {
        const jpgs = fs.readdirSync(dir).filter(f => f.endsWith('.jpg')).sort().reverse();
        if (jpgs.length) return { src: pathToFileURL(path.join(dir, jpgs[0])).href, title: '必应壁纸（离线缓存）', copyright: '', idx: 0, total: 1 };
      } catch {}
      return null;
    }
    const safeIdx = ((Number(idx) || 0) % list.length + list.length) % list.length;
    const item = list[safeIdx];
    const file = path.join(dir, `bing-${item.id.replace(/[^a-z0-9_-]/gi, '')}.jpg`);
    if (!fs.existsSync(file)) {
      const buf = (await fetchBuf(item.url, 12000)) || (await fetchBuf(item.fallbackUrl, 12000));
      if (buf) fs.writeFileSync(file, buf);
    }
    const src = fs.existsSync(file) ? pathToFileURL(file).href : item.fallbackUrl;
    return { src, title: item.title, copyright: item.copyright, date: item.date, idx: safeIdx, total: list.length };
  }
  let weatherMem = null;
  function weatherCacheFile() { return path.join(app.getPath('userData'), 'weather-cache.json'); }
  function weatherKindFromCode(code) {
    const c = Number(code) || 113;
    if (c === 113) return 'sun';
    if ([116, 119, 122, 143, 248, 260].includes(c)) return 'cloud';
    if ([179, 182, 227, 230, 323, 326, 329, 332, 335, 338, 368, 371, 392, 395].includes(c)) return 'snow';
    return 'rain';
  }
  async function fetchWeather(cityInput, force = false) {
    const city = String(cityInput !== undefined ? cityInput : (ctx.store?.settings?.weatherCity || '')).trim();
    const cacheKey = city || '__auto__';
    if (!force && weatherMem && weatherMem.key === cacheKey && weatherMem.data?.hourly && Date.now() - weatherMem.at < 30 * 60e3) {
      return weatherMem.data;
    }
    if (!force) {
      try {
        const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
        if (disk && disk.key === cacheKey && disk.data?.hourly && Date.now() - disk.at < 30 * 60e3) {
          weatherMem = disk; return disk.data;
        }
      } catch {}
    }
    const target = city ? encodeURIComponent(city) : '';
    const urls = [
      `https://wttr.in/${target}?format=j1&lang=zh-cn`,
      `https://wttr.in/${target || 'Beijing'}?format=j1&lang=zh-cn`,
    ];
    for (const url of urls) {
      const buf = await fetchBuf(url, 8000);
      if (!buf) continue;
      try {
        const d = JSON.parse(buf.toString('utf8'));
        const cur = d.current_condition?.[0];
        const day = d.weather?.[0];
        const area = d.nearest_area?.[0];
        if (!cur) continue;
        const areaName = city || area?.areaName?.[0]?.value || area?.region?.[0]?.value || '当前城市';
        const desc = cur.lang_zh?.[0]?.value || cur['lang_zh-cn']?.[0]?.value || cur.weatherDesc?.[0]?.value || '晴';
        const hourly = (day?.hourly || []).slice(0, 8).map(h => {
          const hr = Math.floor(Number(h.time || 0) / 100);
          return {
            hour: String(hr).padStart(2, '0') + '时',
            temp: Number(h.tempC ?? cur.temp_C ?? 20),
            kind: weatherKindFromCode(h.weatherCode),
          };
        });
        const dayLabels = ['今天', '明天', '后天'];
        const days = (d.weather || []).slice(0, 3).map((wday, idx) => ({
          label: dayLabels[idx] || (wday.date || '').slice(5),
          high: Number(wday.maxtempC ?? 22),
          low: Number(wday.mintempC ?? 14),
          kind: weatherKindFromCode(wday.hourly?.[4]?.weatherCode || wday.hourly?.[0]?.weatherCode || cur.weatherCode),
        }));
        const data = {
          city: areaName,
          temp: Number(cur.temp_C ?? 20),
          feels: Number(cur.FeelsLikeC ?? cur.temp_C ?? 20),
          humidity: Number(cur.humidity ?? 50),
          wind: Number(cur.windspeedKmph ?? 0),
          uv: Number(cur.uvIndex ?? 0),
          visibility: Number(cur.visibility ?? 10),
          desc: String(desc).trim(),
          high: Number(day?.maxtempC ?? cur.temp_C ?? 22),
          low: Number(day?.mintempC ?? cur.temp_C ?? 14),
          kind: weatherKindFromCode(cur.weatherCode),
          hourly,
          days,
          updatedAt: Date.now(),
        };
        weatherMem = { key: cacheKey, at: Date.now(), data };
        try { fs.writeFileSync(weatherCacheFile(), JSON.stringify(weatherMem)); } catch {}
        return data;
      } catch {}
    }
    try {
      const disk = JSON.parse(fs.readFileSync(weatherCacheFile(), 'utf8'));
      if (disk?.data && disk.key === cacheKey) return disk.data;
    } catch {}
    return { city: city || '未连接网络', temp: '--', feels: '--', humidity: '--', wind: '--', uv: '--', visibility: '--', desc: '点击刷新获取天气', high: '--', low: '--', kind: 'cloud', updatedAt: Date.now() };
  }
  let calCache = null;
  function fetchSystemCalendarToday(force = false) {
    if (!force && calCache && Date.now() - calCache.at < 10 * 60e3) return Promise.resolve(calCache.data);
    if (process.platform !== 'darwin') return Promise.resolve({ ok: false, events: [], reason: 'unsupported' });
    const jxa = `
      const app = Application('Calendar');
      const now = new Date();
      const s = new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0);
      const e = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
      const out = [];
      const cals = app.calendars();
      for (let i = 0; i < cals.length; i++) {
        const cal = cals[i];
        let cname = '';
        try { cname = cal.name(); } catch {}
        let evs = [];
        try {
          evs = cal.events.whose({ _and: [{ startDate: { _greaterThanEquals: s } }, { startDate: { _lessThan: e } }] })();
        } catch { continue; }
        for (let j = 0; j < evs.length; j++) {
          try {
            const ev = evs[j];
            const sd = ev.startDate();
            const allDay = !!ev.alldayEvent();
            const hh = String(sd.getHours()).padStart(2, '0');
            const mm = String(sd.getMinutes()).padStart(2, '0');
            out.push({
              title: String(ev.summary() || '日程'),
              time: allDay ? '全天' : (hh + ':' + mm),
              ts: allDay ? 0 : sd.getTime(),
              calendar: cname,
              allDay,
            });
          } catch {}
        }
      }
      out.sort((a, b) => a.ts - b.ts);
      JSON.stringify(out.slice(0, 12));
    `;
    return new Promise(resolve => {
      execFile('osascript', ['-l', 'JavaScript', '-e', jxa], { timeout: 4500 }, (err, stdout) => {
        if (err) {
          const res = { ok: false, events: [], reason: String(err.message || '') };
          calCache = { at: Date.now(), data: res };
          resolve(res);
          return;
        }
        try {
          const events = JSON.parse(String(stdout || '[]').trim() || '[]');
          const res = { ok: true, events: Array.isArray(events) ? events : [] };
          calCache = { at: Date.now(), data: res };
          resolve(res);
        } catch {
          resolve({ ok: false, events: [] });
        }
      });
    });
  }
  ipcMain.handle('calendar:today', (e, force) => fetchSystemCalendarToday(!!force).catch(() => ({ ok: false, events: [] })));
  const MEDIA_ADAPTERS = [
    {
      match: '5sing.kugou.com', name: '5sing',
      title: ['.p_name a', '.song_name', '.jp-title', 'h1'],
      artist: ['.p_singer a', '.singer_name', '.user_name'],
      art: ['.p_img img', '.song_img img', '.user_pic img'],
      play: ['.w_play_btn', '.jp-play', '.jp-pause', '.play_btn'],
      playingSel: ['.w_play_pause', '.jp-state-playing', '.play_btn.pause'],
      prev: ['.w_prev', '.jp-previous', '.prev_btn'],
      next: ['.w_next', '.jp-next', '.next_btn'],
      time: ['.w_time', '.jp-current-time'],
      lyric: ['.lrc_box .on', '.lyric .cur'],
    },
    {
      match: '163.com', name: '网易云音乐',
      title: ['.m-playbar .fc1', '.m-playbar .name'],
      artist: ['.m-playbar .by a', '.m-playbar .by'],
      art: ['.m-playbar .head img'],
      play: ['.m-playbar .ply'],
      playingSel: ['.m-playbar .ply.pas'],
      prev: ['.m-playbar .prv'],
      next: ['.m-playbar .nxt'],
      time: ['.m-playbar .time'],
      bar: ['.m-playbar .m-pbar .barbg'],
      lyric: ['.m-playbar .listlyric .z-sel'],
    },
    {
      match: 'qq.com', name: 'QQ音乐',
      title: ['.player_music__info a:first-child', '.player_music__info a', '.songlist__item--playing .songlist__songname_txt a', '.song_name', '.song_info__name a'],
      artist: ['.player_music__info .singer_name', '.songlist__item--playing .songlist__artist a', '.singer_name', '.song_info__singer a'],
      art: ['.song_info__pic', '.player_music__pic img', 'img[src*="T002R"]', 'img[src*="photo_new"]'],
      play: ['.btn_big_play', '[class*="btn_big_play"]'],
      playingSel: ['.btn_big_play--pause', '[class*="btn_big_play--pause"]'],
      prev: ['.btn_big_prev', '[class*="btn_big_prev"]'],
      next: ['.btn_big_next', '[class*="btn_big_next"]'],
      time: ['.player_music__time', '[class*="player_music__time"]'],
      bar: ['.player_progress__inner', '.player_progress', '[class*="player_progress"]'],
      lyric: ['.song_info__lyric_inner .on', '.qrc_ctn .on', '.lyric__item--active', '[class*="lyric"] .on'],
    },
    {
      match: 'kugou.com', name: '酷狗音乐',
      title: ['#songName', '.songName', '.audioName', '.song_name'],
      artist: ['#singerName', '.singerName a', '.singerName', '.singer_name'],
      art: ['#albumImg', '.albumImg img', '.song_img img', 'img[src*="stdmusic"]'],
      play: ['#toggle', '.icon-playbar-play', '.icon-playbar-pause', '.btn_play', '.btn_pause'],
      playingSel: ['#toggle.icon-playbar-pause', '.icon-playbar-pause', '.btn_pause'],
      prev: ['#prev', '.icon-playbar-prev', '.btn_prev'],
      next: ['#next', '.icon-playbar-next', '.btn_next'],
      time: ['.change-time', '.time', '.play_time'],
      bar: ['#bar', '.bar', '.progress_bar'],
      lyric: ['.jspPane .playOver', '.displayNone .playOver', '.lrc_item.active', '.playOver'],
    },
    {
      match: 'kuwo.cn', name: '酷我音乐',
      title: ['.song_name', '.control_info .name', '.songName'],
      artist: ['.artist', '.control_info .artist', '.singer'],
      art: ['.song_img', '.control_img img', '.album_img img', 'img[src*="kuwo"]'],
      play: ['.play_btn', '.icon-bar_icon_play_', '.icon-bar_icon_pause_', '.play'],
      playingSel: ['.icon-bar_icon_pause_', '.play_btn.playing', '.pause'],
      prev: ['.prev_btn', '.icon-bar_icon_pre_', '.prev'],
      next: ['.next_btn', '.icon-bar_icon_next_', '.next'],
      time: ['.time_current', '.time'],
      bar: ['.progress_bar', '.process'],
      lyric: ['.lrcItem.active', '.lyric .active'],
    },
    {
      match: 'migu.cn', name: '咪咕音乐',
      title: ['.song-name', '.player-song-name', '.title-name'],
      artist: ['.singer-name', '.player-singer-name', '.artist-name'],
      art: ['.song-pic img', '.player-cover img', '.cover img'],
      play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
      playingSel: ['.play-btn.playing', '.btn-pause', '.icon-pause'],
      prev: ['.prev-btn', '.btn-prev', '.icon-prev'],
      next: ['.next-btn', '.btn-next', '.icon-next'],
      time: ['.player-time', '.time'],
      bar: ['.progress-bar', '.player-progress'],
      lyric: ['.lyric-item.active', '.lrc-active'],
    },
    {
      match: 'taihe.com', name: '千千音乐',
      title: ['.song-title', '.music-name', '.title a'],
      artist: ['.author', '.artist a', '.singer'],
      art: ['.album-pic img', '.cover img', '.pic img'],
      play: ['.play-btn', '.btn-play', '.icon-play', '.icon-pause'],
      playingSel: ['.play-btn.pause', '.playing', '.icon-pause'],
      prev: ['.prev-btn', '.btn-prev'],
      next: ['.next-btn', '.btn-next'],
      time: ['.time', '.play-time'],
      bar: ['.progress-bar', '.bar'],
      lyric: ['.lrc-item.on', '.lyric .active'],
    },
    {
      match: 'ximalaya.com', name: '喜马拉雅',
      title: ['.track-title', '.title-text', '.sound-title', 'h1.title'],
      artist: ['.anchor-name', '.album-title', '.user-name'],
      art: ['.track-cover img', '.cover-img img', '.album-cover img', 'img[src*="xmcdn"]'],
      play: ['.play-btn', '.xm-player-play', '[class*="playBtn"]', '[class*="play-btn"]'],
      playingSel: ['.play-btn.playing', '[class*="pause"]', '.is-playing'],
      prev: ['.prev-btn', '[class*="prev"]'],
      next: ['.next-btn', '[class*="next"]'],
      time: ['.time-info', '[class*="time"]'],
      bar: ['.progress-bar', '[class*="progress"]'],
      lyric: [],
    },
    {
      match: 'lizhi.fm', name: '荔枝',
      title: ['.voice-title', '.audio-name', '.player-title', 'h1'],
      artist: ['.radio-name', '.user-name', '.author'],
      art: ['.voice-cover img', '.player-cover img', '.cover img'],
      play: ['.play-btn', '.js-play', '.btn-play'],
      playingSel: ['.play-btn.pause', '.playing', '.is-play'],
      prev: ['.prev-btn', '.js-prev'],
      next: ['.next-btn', '.js-next'],
      time: ['.time', '.audio-time'],
      bar: ['.progress', '.bar'],
      lyric: [],
    },
    {
      match: 'qingting.fm', name: '蜻蜓FM',
      title: ['.program-name', '.title', '.channel-name', 'h1'],
      artist: ['.channel-title', '.podcaster', '.author'],
      art: ['.cover img', '.thumb img', 'img[src*="qingting"]'],
      play: ['.play-btn', '[class*="play"]', '.btn-play'],
      playingSel: ['[class*="pause"]', '.playing'],
      prev: ['.prev-btn', '[class*="prev"]'],
      next: ['.next-btn', '[class*="next"]'],
      time: ['.time', '[class*="time"]'],
      bar: ['.progress', '[class*="progress"]'],
      lyric: [],
    },
    {
      match: 'spotify.com', name: 'Spotify',
      title: ['[data-testid="context-item-link"]', '[data-testid="nowplaying-track-link"]'],
      artist: ['[data-testid="context-item-info-subtitles"] a', '[data-testid="context-item-info-artist"]'],
      art: ['[data-testid="cover-art-image"]', '[data-testid="now-playing-widget"] img'],
      play: ['[data-testid="control-button-playpause"]'],
      playingAttr: { sel: '[data-testid="control-button-playpause"]', attr: 'aria-label', re: 'pause|暂停' },
      prev: ['[data-testid="control-button-skip-back"]'],
      next: ['[data-testid="control-button-skip-forward"]'],
      time: ['[data-testid="playback-position"]'],
      durSel: ['[data-testid="playback-duration"]'],
      bar: ['[data-testid="playback-progressbar"]'],
      lyric: ['[data-testid="fullscreen-lyric"]'],
    },
    {
      match: 'music.apple.com', name: 'Apple Music',
      title: ['.lcd-meta-line__fragment', '.song-name', '[data-testid="lcd-song-name"]'],
      artist: ['.lcd-meta__secondary .lcd-meta-line__fragment', '[data-testid="lcd-artist-name"]'],
      art: ['.artwork-component img', 'amp-lcd img', 'picture img'],
      play: ['[aria-label="Play"]', '[aria-label="Pause"]', '[aria-label="播放"]', '[aria-label="暂停"]', '.playback-play__play', '.playback-play__pause'],
      playingSel: ['[aria-label="Pause"]', '[aria-label="暂停"]', '.playback-play__pause'],
      prev: ['[aria-label="Previous"]', '[aria-label="上一首"]', '.playback-play__previous'],
      next: ['[aria-label="Next"]', '[aria-label="下一首"]', '.playback-play__next'],
      time: ['.lcd-progress__time--elapsed'],
      durSel: ['.lcd-progress__time--remaining'],
      bar: ['.lcd-progress__slider', 'input[type="range"]'],
      lyric: ['.lyrics-line.is-active', '.lyric-line.active'],
    },
    {
      match: 'changba.com', name: '唱吧',
      title: ['.title', '.work-title', '.song-name', 'h1'],
      artist: ['.uname', '.author', '.user-name'],
      art: ['.poster img', '.cover img', '.user-head img'],
      play: ['.play-btn', '.btn-play', '.audio-play'],
      playingSel: ['.play-btn.pause', '.playing'],
      prev: ['.prev-btn'],
      next: ['.next-btn'],
      time: ['.time', '.cur-time'],
      bar: ['.progress-bar', '.progress'],
      lyric: ['.lrc .cur', '.lyric .active'],
    },
  ];
  function buildMediaProbeJS() {
    return `(() => {
      try {
        const ADAPTERS = ${JSON.stringify(MEDIA_ADAPTERS)};
        const qDeep = (sel, root = document) => {
          if (!sel || !root) return null;
          try { const hit = root.querySelector(sel); if (hit) return hit; } catch {}
          const all = root.querySelectorAll ? root.querySelectorAll('*') : [];
          for (let i = 0; i < all.length && i < 240; i++) {
            if (all[i].shadowRoot) { const hit = qDeep(sel, all[i].shadowRoot); if (hit) return hit; }
          }
          return null;
        };
        const firstEl = sels => { for (const s of (sels || [])) { const el = qDeep(s); if (el) return el; } return null; };
        const firstText = sels => { const el = firstEl(sels); return el ? (el.textContent || '').trim() : ''; };
        const parseTime = str => {
          const m = String(str || '').match(/(\\d{1,2}):(\\d{2})/);
          return m ? (+m[1]) * 60 + (+m[2]) : 0;
        };
        const getImgSrc = sels => {
          const el = firstEl(sels);
          if (!el) return '';
          let src = el.currentSrc || el.src || el.getAttribute?.('data-src') || '';
          if (!src) {
            const bg = getComputedStyle(el).backgroundImage || '';
            const m = bg.match(/url\\(["']?([^"')]+)["']?\\)/);
            if (m) src = m[1];
          }
          if (src && src.startsWith('//')) src = 'https:' + src;
          return src;
        };
        const ms = navigator.mediaSession;
        const md = ms && ms.metadata;
        const list = [...document.querySelectorAll('video, audio')];
        const m = list.find(x => !x.paused && x.readyState >= 2) || list.find(x => x.duration > 0) || list[0] || null;
        const host = location.hostname.replace(/^www\\./, '');
        const ad = ADAPTERS.find(a => host.includes(a.match));
        let playing = m ? !m.paused : (ms && ms.playbackState === 'playing');
        let cur = (m && Number.isFinite(m.currentTime)) ? m.currentTime : 0;
        let dur = (m && Number.isFinite(m.duration) && m.duration > 0) ? m.duration : 0;
        let title = (md && md.title) || '';
        let artist = (md && md.artist) || '';
        let artwork = (md && md.artwork && md.artwork.length) ? md.artwork[md.artwork.length - 1].src : '';
        let domLyric = '', domPrev = '', domNext = '', domNext2 = '';
        if (ad) {
          if (ad.playingAttr) {
            const pe = qDeep(ad.playingAttr.sel);
            if (pe) playing = new RegExp(ad.playingAttr.re, 'i').test(pe.getAttribute(ad.playingAttr.attr) || '');
          } else if (ad.playingSel?.length) {
            const pe = firstEl(ad.play);
            if (pe) playing = !!firstEl(ad.playingSel);
          }
          if (!title) title = firstText(ad.title);
          if (!artist) artist = firstText(ad.artist);
          if (!artwork) artwork = getImgSrc(ad.art);
          if (!dur && ad.time?.length) {
            const tStr = firstText(ad.time);
            if (tStr.includes('/')) {
              const parts = tStr.split('/');
              cur = parseTime(parts[0]); dur = parseTime(parts[1]);
            } else if (ad.durSel?.length) {
              cur = parseTime(tStr); dur = parseTime(firstText(ad.durSel));
            }
          }
          const lEl = firstEl(ad.lyric);
          if (lEl) {
            domLyric = (lEl.textContent || '').trim();
            const sib = (el, dir) => {
              let curEl = el;
              for (let k = 0; k < 4; k++) {
                curEl = dir < 0 ? curEl?.previousElementSibling : curEl?.nextElementSibling;
                if (!curEl) return '';
                const txt = (curEl.textContent || '').trim();
                if (txt) return txt;
              }
              return '';
            };
            domPrev = sib(lEl, -1);
            const n1 = lEl.nextElementSibling;
            domNext = sib(lEl, 1);
            if (n1) domNext2 = sib(n1, 1);
          }
        }
        if (!title && m) title = document.title || '';
        if (!m && !title) return null;
        return { title: title || document.title || host, artist: artist || (ad ? ad.name : host), siteName: ad ? ad.name : host, artwork, playing: !!playing, currentTime: cur, duration: dur, host, domLyric, domPrev, domNext, domNext2 };
      } catch { return null; }
    })()`;
  }
  const MEDIA_PROBE_JS = buildMediaProbeJS();
  const lyricCache = new Map(); // key -> Promise<{lines:Array<{t,text}>, cover?:string}>
  function parseLrc(lrc) {
    const out = [];
    for (const line of String(lrc || '').split(/\r?\n/)) {
      const matches = [...line.matchAll(/\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g)];
      if (!matches.length) continue;
      const text = line.replace(/\[[^\]]+\]/g, '').trim();
      if (!text) continue;
      for (const m of matches) {
        const t = (+m[1]) * 60 + (+m[2]) + (m[3] ? Number('0.' + m[3]) : 0);
        out.push({ t, text });
      }
    }
    return out.sort((a, b) => a.t - b.t);
  }
  async function fetchLyricsForTrack(title, artist) {
    const cleanTitle = String(title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() || String(title || '').trim();
    const cleanArtist = String(artist || '').split(/[\/,&、]/)[0].trim();
    if (!cleanTitle) return { lines: [], cover: '' };
    const key = (cleanTitle + '|' + cleanArtist).toLowerCase();
    if (lyricCache.has(key)) return lyricCache.get(key);
    const job = (async () => {
      let lines = [], cover = '';
      try {
        const s = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
        const sbuf = await fetchBuf(`https://music.163.com/api/search/get/web?s=${s}&type=1&limit=3`, 4500);
        if (sbuf) {
          const sd = JSON.parse(sbuf.toString('utf8'));
          const song = sd?.result?.songs?.[0];
          if (song?.album?.picUrl) cover = String(song.album.picUrl).replace(/^http:/, 'https:');
          if (song?.id) {
            const lbuf = await fetchBuf(`https://music.163.com/api/song/lyric?id=${song.id}&lv=1&tv=-1`, 4500);
            if (lbuf) {
              const ld = JSON.parse(lbuf.toString('utf8'));
              const parsed = parseLrc(ld?.lrc?.lyric || '');
              if (parsed.length) lines = parsed;
            }
          }
        }
      } catch {}
      if (!lines.length) {
        try {
          const q = encodeURIComponent(cleanTitle + (cleanArtist && !cleanArtist.includes('.') ? ' ' + cleanArtist : ''));
          const buf = await fetchBuf(`https://lrclib.net/api/search?q=${q}`, 4500);
          if (buf) {
            const arr = JSON.parse(buf.toString('utf8'));
            if (Array.isArray(arr) && arr.length) {
              const hit = arr.find(x => x.syncedLyrics) || arr[0];
              if (hit?.syncedLyrics) {
                const parsed = parseLrc(hit.syncedLyrics);
                if (parsed.length) lines = parsed;
              } else if (hit?.plainLyrics) {
                lines = hit.plainLyrics.split(/\r?\n/).map(s => s.trim()).filter(Boolean).slice(0, 40).map((text, i) => ({ t: i * 4, text }));
              }
            }
          }
        } catch {}
      }
      return { lines, cover };
    })();
    if (lyricCache.size >= 200) lyricCache.delete(lyricCache.keys().next().value);
    lyricCache.set(key, job);
    return job;
  }
  function getLyricSlice(lines, curSec, r) {
    if (r?.domLyric && (r.domPrev || r.domNext)) {
      return { prev: r.domPrev || '', cur: r.domLyric, next: r.domNext || '', next2: r.domNext2 || '' };
    }
    if (Array.isArray(lines) && lines.length) {
      let idx = 0;
      for (let i = 0; i < lines.length; i++) {
        if (lines[i].t <= curSec + 0.35) idx = i; else break;
      }
      return {
        prev: idx > 0 ? lines[idx - 1].text : '',
        cur: lines[idx]?.text || '',
        next: idx + 1 < lines.length ? lines[idx + 1].text : '',
        next2: idx + 2 < lines.length ? lines[idx + 2].text : '',
      };
    }
    if (r?.domLyric) return { prev: '', cur: r.domLyric, next: '', next2: '' };
    return { prev: '', cur: '', next: '', next2: '' };
  }
  let lastMediaWinId = null;
  let _lastSilentMediaProbeAt = 0;
  const mediaClock = new Map(); // winId -> { trackKey, baseCur, baseTs, lastDomCur }
  ipcMain.handle('media:state', async () => {
    const candidates = [...ctx.wins.entries()].filter(([, t]) => t && !t.view.webContents.isDestroyed() && t.url && !t.url.startsWith('about:'));
    if (!candidates.length) return { active: false };
    const isAud = t => !!(t.audible || t.view.webContents.isCurrentlyAudible?.());
    const hasAudible = candidates.some(([, t]) => isAud(t));
    const hasLastMedia = !!(lastMediaWinId && candidates.some(([id]) => id === lastMediaWinId));
    if (!hasAudible && !hasLastMedia) {
      const focused = candidates.find(([id]) => id === ctx.focusedId)?.[1];
      const focusedUrl = String(focused?.url || '').toLowerCase();
      const isKnownMediaSite = Boolean(focusedUrl && MEDIA_ADAPTERS.some(a => focusedUrl.includes(a.match)));
      if (!isKnownMediaSite) return { active: false };
      const now = Date.now();
      if (now - _lastSilentMediaProbeAt < 10000) return { active: false };
      _lastSilentMediaProbeAt = now;
    }
    candidates.sort(([idA, a], [idB, b]) => {
      const audA = isAud(a);
      const audB = isAud(b);
      const score = (id, aud) => (aud ? 100 : 0) + (id === lastMediaWinId ? 40 : 0) + (id === ctx.focusedId ? 10 : 0);
      return score(idB, audB) - score(idA, audA);
    });
    const probeList = candidates.filter(([id, t]) => isAud(t) || id === lastMediaWinId || (!hasAudible && id === ctx.focusedId)).slice(0, 3);
    if (!probeList.length) return { active: false };
    let fallback = null;
    for (const [id, t] of probeList) {
      try {
        let r = await t.view.webContents.executeJavaScript(MEDIA_PROBE_JS, true);
        const liveAudible = !!(t.view.webContents.isCurrentlyAudible?.() || t.audible);
        if (!r) {
          if (!liveAudible) continue;
          const cleanTitle = String(t.title || '').replace(/\s*[-–—|·]\s*(?:QQ音乐|网易云音乐|酷狗音乐|酷我音乐|Spotify|YouTube).*$/i, '').trim() || t.siteKey || '正在播放';
          r = {
            title: cleanTitle,
            artist: '',
            art: '',
            playing: true,
            currentTime: 0,
            duration: 0,
            site: t.siteKey || '',
            lyric: '',
            source: 'audible-fallback',
          };
        }
        const isPlaying = !!(r.playing || liveAudible);
        const key = (String(r.title || '').replace(/\s*[-–—(（\[【].*$/, '').trim() + '|' + String(r.artist || '').split(/[\/,&、]/)[0].trim()).toLowerCase();
        if (!lyricCache.has(key)) fetchLyricsForTrack(r.title, r.artist).catch(() => {});
        let lrcPack = { lines: [], cover: '' };
        try {
          const p = lyricCache.get(key);
          if (p) lrcPack = await Promise.race([p, new Promise(res => setTimeout(() => res({ lines: [], cover: '' }), 40))]);
        } catch {}
        const now = Date.now();
        let ck = mediaClock.get(id);
        const rawCur = Number(r.currentTime) || 0;
        const dur = Number(r.duration) || 0;
        let effectiveCur = rawCur, domStale = false;
        if (!ck || ck.trackKey !== key) {
          ck = { trackKey: key, baseCur: rawCur, baseTs: now, lastDomCur: rawCur };
          mediaClock.set(id, ck);
        } else if (rawCur !== ck.lastDomCur) {
          ck.baseCur = rawCur; ck.baseTs = now; ck.lastDomCur = rawCur;
        } else if (isPlaying) {
          const elapsed = (now - ck.baseTs) / 1000;
          if (!t.visible || elapsed > 1.4) {
            domStale = true;
            effectiveCur = dur > 0 ? Math.min(dur, ck.baseCur + elapsed) : (ck.baseCur + elapsed);
          }
        } else {
          ck.baseCur = rawCur; ck.baseTs = now;
        }
        const lyric = getLyricSlice(lrcPack.lines, effectiveCur, domStale ? null : r);
        const art = r.artwork || lrcPack.cover || t.favicon || '';
        const item = {
          active: true, winId: id, site: r.siteName || t.siteKey || r.host,
          title: r.title, artist: r.artist, artwork: art,
          playing: isPlaying, currentTime: effectiveCur, duration: dur,
          muted: !!t.muted, url: t.url, lyric,
        };
        if (item.playing) { lastMediaWinId = id; return item; }
        if (!fallback) fallback = item;
      } catch {}
    }
    if (fallback) { lastMediaWinId = fallback.winId; return fallback; }
    return { active: false };
  });
  ipcMain.handle('media:control', async (e, winId, cmd, val) => {
    const t = ctx.wins.get(winId);
    if (!t || t.view.webContents.isDestroyed()) return { ok: false };
    const wc = t.view.webContents;
    if (cmd === 'mute') {
      t.muted = !t.muted;
      wc.setAudioMuted(t.muted);
      ctx.sendState();
      return { ok: true, muted: t.muted };
    }
    const host = (() => { try { return new URL(t.url || '').hostname.replace(/^www\./, ''); } catch { return ''; } })();
    const ad = MEDIA_ADAPTERS.find(a => host.includes(a.match));
    const qDeepDef = `const qDeep=(s,r=document)=>{if(!s||!r)return null;try{const h=r.querySelector(s);if(h)return h}catch{}const a=r.querySelectorAll?r.querySelectorAll('*'):[];for(let i=0;i<a.length&&i<240;i++){if(a[i].shadowRoot){const h=qDeep(s,a[i].shadowRoot);if(h)return h}}return null};`;
    if (cmd === 'seek' && typeof val === 'number') {
      const barSels = ad?.bar || [];
      const timeSels = ad?.time || [];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        const m = [...document.querySelectorAll('video,audio')].find(x => x.duration > 0);
        if (m) { m.currentTime = ${Number(val)}; return; }
        const bar = (${JSON.stringify(barSels)}).map(s => qDeep(s)).find(Boolean);
        const tmEl = (${JSON.stringify(timeSels)}).map(s => qDeep(s)).find(Boolean);
        if (bar && tmEl) {
          const parts = (tmEl.textContent || '').split('/');
          const mm = String(parts[1] || parts[0] || '').match(/(\\d{1,2}):(\\d{2})/);
          const dur = mm ? (+mm[1]) * 60 + (+mm[2]) : 0;
          if (dur > 0) {
            const r = bar.getBoundingClientRect();
            const x = r.left + r.width * Math.max(0, Math.min(1, ${Number(val)} / dur));
            const y = r.top + r.height / 2;
            bar.dispatchEvent(new MouseEvent('mousedown', { bubbles: true, clientX: x, clientY: y }));
            bar.dispatchEvent(new MouseEvent('click', { bubbles: true, clientX: x, clientY: y }));
            window.dispatchEvent(new MouseEvent('mouseup', { bubbles: true, clientX: x, clientY: y }));
          }
        }
      })()`, true).catch(() => {});
      return { ok: true };
    }
    if (cmd === 'toggle') {
      const playSels = [...(ad?.play || []), '.bpx-player-ctrl-play', '.ytp-play-button', '#play-pause-button', '[aria-label*="播放"]', '[aria-label*="暂停"]', '[aria-label*="Play" i]', '[aria-label*="Pause" i]'];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        for (const s of ${JSON.stringify(playSels)}) {
          const btn = qDeep(s);
          if (btn) { btn.click(); return; }
        }
        const m = [...document.querySelectorAll('video,audio')].find(x => !x.paused) || document.querySelector('video,audio');
        if (m) { m.paused ? m.play().catch(()=>{}) : m.pause(); }
      })()`, true).catch(() => {});
      return { ok: true };
    }
    if (cmd === 'prev' || cmd === 'next') {
      const sels = cmd === 'prev'
        ? [...(ad?.prev || []), '.previous-button', '.ytp-prev-button', '[aria-label*="上一"]', '[title*="上一"]', '[aria-label*="Previous" i]']
        : [...(ad?.next || []), '.next-button', '.ytp-next-button', '.bpx-player-ctrl-next', '[aria-label*="下一"]', '[title*="下一"]', '[aria-label*="Next" i]'];
      await wc.executeJavaScript(`(() => {
        ${qDeepDef}
        for (const s of ${JSON.stringify(sels)}) {
          const el = qDeep(s);
          if (el) { el.click(); return true; }
        }
        return false;
      })()`, true).catch(() => {});
      return { ok: true };
    }
    return { ok: false };
  });
  ipcMain.handle('weather:get', (e, city, force) => fetchWeather(city, !!force).catch(() => null));
  ipcMain.handle('wallpaper:bing', (e, idx, force) => getBingWallpaper(idx, !!force).catch(() => null));
  ipcMain.handle('wallpaper:pick-local', async () => {
    try {
      const r = await dialog.showOpenDialog(ctx.win, {
        title: '选择本地桌面壁纸',
        properties: ['openFile'],
        filters: [{ name: '图片', extensions: ['jpg', 'jpeg', 'png', 'webp', 'heic', 'bmp'] }],
      });
      if (r.canceled || !r.filePaths?.length) return { ok: false, canceled: true };
      const srcPath = r.filePaths[0];
      const ext = (path.extname(srcPath) || '.jpg').toLowerCase();
      const dir = wallpaperCacheDir();
      const dest = path.join(dir, 'custom-wallpaper' + ext);
      fs.copyFileSync(srcPath, dest);
      return { ok: true, src: pathToFileURL(dest).href + '?t=' + Date.now(), name: path.basename(srcPath) };
    } catch (err) {
      return { ok: false, error: err.message };
    }
  });

  Object.assign(ctx, { mediaClock, getCalCache: () => calCache });
}

module.exports = { registerWidgetsIpc };
