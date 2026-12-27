'use strict';
const { WebContentsView, safeStorage, nativeTheme } = require('electron');
const path = require('path');
const { execFile } = require('child_process');
const { normHostOf, rootDomainOf } = require('../shared/site-key');

const SRC_DIR = path.join(__dirname, '..');

function initPasswords(ctx) {
  function encPwd(raw) {
    const s = String(raw || '');
    if (safeStorage.isEncryptionAvailable()) {
      try { return { enc: safeStorage.encryptString(s).toString('base64') }; } catch {}
    }
    return null;
  }
  function decPwd(item) {
    if (!item) return '';
    if (item.enc && safeStorage.isEncryptionAvailable()) {
      try { return safeStorage.decryptString(Buffer.from(item.enc, 'base64')); } catch {}
    }
    return String(item.password || '');
  }
  function publicPwdList() {
    return (ctx.store?.passwords || []).map(p => ({
      id: p.id, host: p.host, username: p.username, password: decPwd(p), updatedAt: p.updatedAt, keychain: !!p.keychain,
    })).filter(p => p.host && p.username && p.password);
  }
  function publicPwdMetaList() {
    return (ctx.store?.passwords || [])
      .filter(p => p && p.host && p.username && (p.enc || p.password))
      .map(p => ({ id: p.id, host: p.host, username: p.username, updatedAt: p.updatedAt, keychain: !!p.keychain }));
  }
  function quoteSecArg(s) {
    return '"' + String(s || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"').replace(/[\r\n]/g, '') + '"';
  }
  function syncMacKeychain(host, username, password) {
    if (!ctx.isMac || ctx.store?.settings?.passwordKeychainSync === false) return;
    if (!host || !username || !password) return;
    const child = execFile('/usr/bin/security', ['-i'], { timeout: 4000 }, () => {});
    if (child && child.stdin) {
      const line = `add-internet-password -U -a ${quoteSecArg(username)} -s ${quoteSecArg(host)} -r htps -l ${quoteSecArg('Panvo (' + host + ')')} -w ${quoteSecArg(password)}\n`;
      try { child.stdin.end(line); } catch {}
    }
  }
  function deleteMacKeychain(host, username) {
    if (!ctx.isMac || !host || !username) return;
    execFile('/usr/bin/security', ['delete-internet-password', '-a', String(username), '-s', String(host)], { timeout: 4000 }, () => {});
  }
  function findInMacKeychain(rawHost) {
    return new Promise(resolve => {
      if (!ctx.isMac) return resolve({ ok: false, error: '仅 macOS 支持系统钥匙串' });
      const host = String(rawHost || '').trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
      if (!host) return resolve({ ok: false, error: '请输入网站域名' });
      const rd = rootDomainOf('https://' + host);
      const candidates = rd && rd !== host ? [host, rd] : [host];
      const tryOne = idx => {
        if (idx >= candidates.length) return resolve({ ok: false, error: '系统钥匙串中未找到该网站的密码' });
        const h = candidates[idx];
        execFile('/usr/bin/security', ['find-internet-password', '-s', h, '-g'], { timeout: 15000 }, (err, stdout, stderr) => {
          const out = String(stdout || '') + '\n' + String(stderr || '');
          const um = out.match(/"acct"<blob>="([^"]*)"/);
          const pm = out.match(/password:\s*"([^"]*)"/);
          if (!err && pm && pm[1]) {
            return resolve({ ok: true, host: h, username: um ? um[1] : '', password: pm[1] });
          }
          tryOne(idx + 1);
        });
      };
      tryOne(0);
    });
  }
  function upsertPassword({ host, username, password, syncKeychain = true }) {
    if (!host || !username || !password) return { ok: false };
    const normHost = String(host).trim().replace(/^https?:\/\//i, '').replace(/\/.*$/, '').toLowerCase();
    const list = Array.isArray(ctx.store.passwords) ? ctx.store.passwords : (ctx.store.passwords = []);
    const idx = list.findIndex(x => x.host === normHost && x.username === username);
    const encObj = encPwd(password);
    if (!encObj) return { ok: false, error: '系统加密存储不可用，已拒绝明文保存密码' };
    const useKc = ctx.isMac && ctx.store?.settings?.passwordKeychainSync !== false && syncKeychain !== false;
    if (idx >= 0) {
      delete list[idx].password; delete list[idx].enc;
      Object.assign(list[idx], encObj, { updatedAt: Date.now(), keychain: useKc || !!list[idx].keychain });
    } else {
      list.unshift({ id: 'pw' + Date.now() + Math.floor(Math.random() * 99), host: normHost, username, ...encObj, updatedAt: Date.now(), keychain: useKc });
    }
    const rd = rootDomainOf('https://' + normHost);
    if (Array.isArray(ctx.store.passwordNeverHosts)) {
      ctx.store.passwordNeverHosts = ctx.store.passwordNeverHosts.filter(h => h !== normHost && (!rd || h !== rd));
    }
    if (useKc) syncMacKeychain(normHost, username, password);
    ctx.saveStore();
    try { ctx.win?.webContents.send('pwd-updated'); } catch {}
    return { ok: true, list: publicPwdMetaList() };
  }
  const PWD_CAPTURE_JS = [
    '((__NONCE__) => {',
    '  if (window.__panvoPwdHook) return; window.__panvoPwdHook = true;',
    '  const UK = "__panvo_pw_u";',
    '  let lastSent = "", memPwd = "";',
    '  const isUserField = el => {',
    '    if (!el || el.tagName !== "INPUT" || el.disabled) return false;',
    '    const t = (el.type || "text").toLowerCase();',
    '    if (!["text", "email", "tel"].includes(t)) return false;',
    '    const sig = ((el.name || "") + " " + (el.id || "") + " " + (el.autocomplete || "") + " " + (el.placeholder || "")).toLowerCase();',
    '    if (/search|otp|code|captcha|verify|pin/.test(sig)) return false;',
    '    return true;',
    '  };',
    '  const rememberInputs = () => {',
    '    try {',
    '      const pw = [...document.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].find(x => x.value);',
    '      if (pw && pw.value) memPwd = pw.value;',
    '      const uEl = [...document.querySelectorAll("input")].filter(isUserField).find(x => x.value && x.value.trim());',
    '      if (uEl && uEl.value.trim()) sessionStorage.setItem(UK, JSON.stringify({ v: uEl.value.trim(), t: Date.now() }));',
    '    } catch {}',
    '  };',
    '  const findCreds = (prefForm) => {',
    '    const scope = prefForm || document;',
    '    const pws = [...scope.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].filter(x => x.value);',
    '    const pw = pws[0] || [...document.querySelectorAll("input[type=\\"password\\"]:not([disabled])")].find(x => x.value);',
    '    let password = pw ? pw.value : "";',
    '    let username = "";',
    '    if (pw) {',
    '      const form = pw.closest("form") || scope;',
    '      const all = [...form.querySelectorAll("input:not([type=\\"hidden\\"]):not([type=\\"submit\\"]):not([type=\\"button\\"]):not([type=\\"checkbox\\"]):not([type=\\"radio\\"])")];',
    '      const idx = all.indexOf(pw);',
    '      const cand = (idx > 0 ? all.slice(0, idx).reverse() : all.slice().reverse()).find(el => isUserField(el) && el.value && el.value.trim());',
    '      if (cand) username = cand.value.trim();',
    '    }',
    '    if (!username) {',
    '      const anyU = [...document.querySelectorAll("input")].find(el => isUserField(el) && el.value && el.value.trim());',
    '      if (anyU) username = anyU.value.trim();',
    '    }',
    '    if (!username) {',
    '      try { const raw = sessionStorage.getItem(UK); if (raw) { const o = JSON.parse(raw); if (o && o.v && Date.now() - o.t < 300000) username = o.v; } } catch {}',
    '    }',
    '    if (!password) password = memPwd || "";',
    '    if (!username || !password || username === password) return null;',
    '    return { host: location.hostname, url: location.href, username, password };',
    '  };',
    '  const emitCreds = (prefForm) => {',
    '    const c = findCreds(prefForm);',
    '    if (!c) return;',
    '    const sig = c.host + "|" + c.username + "|" + c.password;',
    '    if (sig === lastSent) return;',
    '    lastSent = sig;',
    '    memPwd = "";',
    '    console.debug("__PANVO_PWD__:" + __NONCE__ + ":" + JSON.stringify(c));',
    '  };',
    '  document.addEventListener("input", rememberInputs, true);',
    '  document.addEventListener("change", rememberInputs, true);',
    '  document.addEventListener("submit", e => emitCreds(e.target), true);',
    '  document.addEventListener("click", e => {',
    '    const btn = e.target && e.target.closest ? e.target.closest("button,[type=\\"submit\\"],[role=\\"button\\"],input[type=\\"button\\"]") : null;',
    '    if (btn) { rememberInputs(); setTimeout(() => emitCreds(btn.closest("form")), 40); }',
    '  }, true);',
    '  document.addEventListener("keydown", e => {',
    '    if (e.key === "Enter" && e.target && e.target.tagName === "INPUT") { rememberInputs(); setTimeout(() => emitCreds(e.target.closest("form")), 40); }',
    '  }, true);',
    '  window.addEventListener("pagehide", () => emitCreds(null));',
    '})'
  ].join('\n');
  function handleCapturedPassword(d, wc) {
    if (!d || !d.host || !d.username || !d.password) return;
    const host = String(d.host).trim().toLowerCase();
    if (wc && !wc.isDestroyed()) {
      try {
        const actualHost = new URL(wc.getURL()).hostname.toLowerCase();
        if (actualHost && actualHost !== host) return;
      } catch { return; }
    }
    const rd = rootDomainOf('https://' + host);
    const never = ctx.store.passwordNeverHosts || [];
    if (never.includes(host) || (rd && never.includes(rd))) return;
    const list = publicPwdList();
    const sameSite = list.filter(p => p.host === host || (rd && rootDomainOf('https://' + p.host) === rd));
    const exact = sameSite.find(p => p.username === d.username);
    if (exact && exact.password === d.password) return;
    showPwdPrompt({ mode: exact ? 'update' : 'save', host, username: d.username, password: d.password });
  }

  let pwdPromptData = null, pwdPromptTimer = null;
  function initPwdPromptView() {
    ctx.pwdPromptView = new WebContentsView({ webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true } });
    ctx.pwdPromptView.setBackgroundColor('#00000000');
    ctx.pwdPromptView.setBorderRadius(18);
    ctx.win.contentView.addChildView(ctx.pwdPromptView);
    ctx.pwdPromptView.setVisible(false);
    ctx.pwdPromptView.webContents.on('will-navigate', (e, url) => {
      e.preventDefault();
      if (!url.startsWith('panvo-pwd://')) return;
      const act = new URL(url).hostname;
      const cur = pwdPromptData;
      closePwdPrompt();
      if (!cur) return;
      if (act === 'save') {
        upsertPassword({ host: cur.host, username: cur.username, password: cur.password, syncKeychain: true });
      } else if (act === 'never') {
        const rd = rootDomainOf('https://' + cur.host) || cur.host;
        ctx.store.passwordNeverHosts = Array.isArray(ctx.store.passwordNeverHosts) ? ctx.store.passwordNeverHosts : [];
        if (!ctx.store.passwordNeverHosts.includes(rd)) ctx.store.passwordNeverHosts.push(rd);
        ctx.saveStore();
      }
    });
    ctx.win.on('resize', () => { if (pwdPromptData && ctx.pwdPromptView) positionPwdPrompt(); });
  }
  function positionPwdPrompt() {
    if (!ctx.win || ctx.win.isDestroyed() || !ctx.pwdPromptView) return;
    const b = ctx.win.getContentBounds();
    const pw = 342, ph = 164;
    ctx.pwdPromptView.setBounds({ x: Math.max(12, b.width - pw - 16), y: 46, width: pw, height: ph });
  }
  function closePwdPrompt() {
    clearTimeout(pwdPromptTimer); pwdPromptTimer = null;
    pwdPromptData = null;
    if (ctx.pwdPromptView) ctx.pwdPromptView.setVisible(false);
  }
  function showPwdPrompt(data) {
    if (!ctx.win || ctx.win.isDestroyed() || !data) return;
    if (!ctx.pwdPromptView) initPwdPromptView();
    if (!ctx.pwdPromptView) return;
    pwdPromptData = data;
    const dark = nativeTheme.shouldUseDarkColors;
    const isUpdate = data.mode === 'update';
    const escH = s => String(s || '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
    const kcTip = ctx.isMac && ctx.store?.settings?.passwordKeychainSync !== false ? '并同步到系统钥匙串' : '加密保存在本机';
    const html = 'data:text/html;charset=utf-8,' + encodeURIComponent(`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><style>
      *{box-sizing:border-box;margin:0;font-family:-apple-system,"SF Pro Display","PingFang SC",sans-serif;-webkit-user-select:none}
      html,body{width:100%;height:100%;background:transparent;overflow:hidden}
      .card{width:100%;height:100%;border-radius:18px;padding:14px 16px;display:flex;flex-direction:column;justify-content:space-between;
        background:${dark ? 'rgba(34,36,44,.97)' : 'rgba(252,252,254,.98)'};
        border:1px solid ${dark ? 'rgba(255,255,255,.16)' : 'rgba(20,24,40,.13)'};
        color:${dark ? '#f5f5f7' : '#111114'};
        box-shadow:${dark ? '0 14px 36px rgba(0,0,0,.48),inset 0 1px 0 rgba(255,255,255,.14)' : '0 14px 36px rgba(20,24,40,.16),inset 0 1px 0 #fff'};
        animation:in .22s cubic-bezier(.22,1.2,.36,1)}
      @keyframes in{from{opacity:0;transform:translateY(-8px) scale(.97)}to{opacity:1;transform:none}}
      .top{display:flex;align-items:flex-start;gap:10px}
      .ico{width:34px;height:34px;border-radius:10px;flex:none;display:flex;align-items:center;justify-content:center;
        background:linear-gradient(180deg,#0a84ff,#0066d6);color:#fff;box-shadow:0 4px 12px rgba(0,122,255,.32)}
      .tit{font-size:13.5px;font-weight:700;line-height:1.3}
      .sub{font-size:11.5px;opacity:.62;margin-top:2px}
      .cred{margin:8px 0;padding:7px 10px;border-radius:10px;font-size:12px;display:flex;align-items:center;justify-content:space-between;gap:8px;
        background:${dark ? 'rgba(255,255,255,.07)' : 'rgba(0,0,0,.045)'}}
      .cred span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:500}
      .acts{display:flex;align-items:center;justify-content:flex-end;gap:7px}
      .btn{border:0;border-radius:9px;padding:6px 12px;font-size:12px;font-weight:600;cursor:pointer;text-decoration:none;display:inline-flex;align-items:center}
      .btn.ghost{background:${dark ? 'rgba(255,255,255,.1)' : 'rgba(0,0,0,.06)'};color:inherit}
      .btn.ghost:hover{background:${dark ? 'rgba(255,255,255,.16)' : 'rgba(0,0,0,.1)'}}
      .btn.pri{background:#007aff;color:#fff}.btn.pri:hover{background:#0066d6}
    </style></head><body><div class="card">
      <div class="top">
        <div class="ico"><svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6"/><path d="m15.5 7.5 3 3L22 7l-3-3"/></svg></div>
        <div style="min-width:0;flex:1"><div class="tit">${isUpdate ? '要更新已保存的密码吗？' : '要保存此网站的密码吗？'}</div><div class="sub">${escH(data.host)} · ${kcTip}</div></div>
      </div>
      <div class="cred"><span>${escH(data.username)}</span><span style="opacity:.55;letter-spacing:1px">••••••••</span></div>
      <div class="acts">
        <a class="btn ghost" href="panvo-pwd://never">永不提示</a>
        <a class="btn ghost" href="panvo-pwd://dismiss">暂不</a>
        <a class="btn pri" href="panvo-pwd://save">${isUpdate ? '更新密码' : '保存密码'}</a>
      </div>
    </div></body></html>`);
    try { ctx.win.contentView.addChildView(ctx.pwdPromptView); } catch {}
    positionPwdPrompt();
    ctx.pwdPromptView.setVisible(true);
    ctx.pwdPromptView.webContents.loadURL(html).catch(() => {});
    clearTimeout(pwdPromptTimer);
    pwdPromptTimer = setTimeout(() => closePwdPrompt(), 25000);
  }
  Object.assign(ctx, { PWD_CAPTURE_JS, encPwd, decPwd, publicPwdList, publicPwdMetaList, deleteMacKeychain, findInMacKeychain, upsertPassword, handleCapturedPassword, initPwdPromptView, positionPwdPrompt, closePwdPrompt, showPwdPrompt });
}

module.exports = { initPasswords };
