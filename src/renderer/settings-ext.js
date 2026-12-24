/* Android App Manager style 2-level Extension Settings */
(function(){
  let selectedExtId = '';
  let extSearchQuery = '';
  let cachedExts = [];
  let permSiteQuery = '';
  let pinSiteQuery = '';
  let extListScroll = 0;

  const IS_MAC = typeof api !== 'undefined' && api?.platform === 'darwin';

  function safeIconUrl(u){
    return /^(?:data:image\/|chrome-extension:\/\/|https?:\/\/)/i.test(String(u || '')) ? String(u) : '';
  }

  function normalizeHostInput(raw){
    const s = String(raw || '').trim().toLowerCase();
    if (!s) return '';
    try {
      const u = s.includes('://') ? new URL(s) : new URL('https://' + s);
      const h = (u.hostname || '').replace(/^www\./, '');
      return h && h.includes('.') ? h : '';
    } catch {
      const cleaned = s.replace(/^https?:\/\//, '').replace(/\/.*$/, '').replace(/:\d+$/, '').replace(/^www\./, '');
      return cleaned && cleaned.includes('.') && !/\s/.test(cleaned) ? cleaned : '';
    }
  }

  function formatAcceleratorTokens(acc){
    const raw = String(acc || '').trim();
    if (!raw) return [];
    const mapMac = { CommandOrControl: '⌘', Command: '⌘', Cmd: '⌘', Control: '⌃', Ctrl: '⌃', Alt: '⌥', Option: '⌥', Shift: '⇧' };
    const mapWin = { CommandOrControl: 'Ctrl', Command: 'Ctrl', Cmd: 'Ctrl', Control: 'Ctrl', Ctrl: 'Ctrl', Alt: 'Alt', Option: 'Alt', Shift: 'Shift' };
    const m = IS_MAC ? mapMac : mapWin;
    return raw.split('+').filter(Boolean).map(p => m[p] || p);
  }

  function formatAcceleratorLabel(acc){
    const toks = formatAcceleratorTokens(acc);
    if (!toks.length) return '';
    return IS_MAC ? toks.join('') : toks.join('+');
  }

  function buildAcceleratorFromEvent(e){
    const key = String(e.key || '');
    const code = String(e.code || '');
    if (['Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'Tab'].includes(key)) return null;
    const mods = [];
    if (e.metaKey || e.ctrlKey) mods.push('CommandOrControl');
    if (e.altKey) mods.push('Alt');
    if (e.shiftKey) mods.push('Shift');
    let mainKey = '';
    if (/^Key([A-Z])$/.test(code)) mainKey = code.slice(3);
    else if (/^Digit([0-9])$/.test(code)) mainKey = code.slice(5);
    else if (/^F([1-9]|1[0-2])$/i.test(key)) mainKey = key.toUpperCase();
    else if (code === 'Space' || key === ' ') mainKey = 'Space';
    else if (key.length === 1 && /^[a-z0-9]$/i.test(key)) mainKey = key.toUpperCase();
    else if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(key)) mainKey = key.replace('Arrow', '');
    if (!mainKey) return null;
    const isFn = /^F([1-9]|1[0-2])$/.test(mainKey);
    if (!mods.length && !isFn) return null;
    return [...mods, mainKey].join('+');
  }

  function buildKnownSites(extraHosts){
    const byHost = new Map();
    const put = (rawUrlOrHost, name, color, priority) => {
      const host = normalizeHostInput(rawUrlOrHost);
      if (!host) return;
      const iconUrl = /^https?:\/\//i.test(String(rawUrlOrHost || '')) ? String(rawUrlOrHost) : ('https://' + host);
      const cur = byHost.get(host);
      if (!cur) {
        byHost.set(host, { host, url: iconUrl, name: (name || '').trim() || host, color: color || '', priority: priority || 0 });
      } else {
        if ((!cur.name || cur.name === cur.host) && name && name.trim()) cur.name = name.trim();
        if (!cur.color && color) cur.color = color;
        if ((priority || 0) > cur.priority) { cur.priority = priority || 0; cur.url = iconUrl; }
      }
    };
    const bms = Array.isArray(store?.bookmarks) ? store.bookmarks : [];
    for (const b of bms) {
      if (!b?.url) continue;
      const prio = b.onDesktop ? 4 : 3;
      put(b.url, b.title || b.name || '', b.color || '', prio);
    }
    for (const sk of (extraHosts || [])) {
      put(sk, sk, '', 2);
    }
    return [...byHost.values()].sort((a, b) => (b.priority - a.priority) || a.host.localeCompare(b.host));
  }

  function bindLazyIcons(root){
    root?.querySelectorAll('img.ext-lazy-ic').forEach(img => {
      const show = () => {
        if (img.naturalWidth > 0) {
          img.classList.add('ready');
          const fb = img.parentElement?.querySelector('.ext-ic-fb');
          if (fb) fb.style.display = 'none';
        } else {
          img.remove();
        }
      };
      const fail = () => img.remove();
      img.addEventListener('load', show, { once: true });
      img.addEventListener('error', fail, { once: true });
      if (img.complete) {
        if (img.naturalWidth > 0) show();
        else fail();
      }
    });
  }

  function renderIconHtml(iconUrl, cls, puzzleSize){
    const sic = safeIconUrl(iconUrl);
    return `<span class="${cls}">
      <span class="ext-ic-fb" style="display:inline-flex;width:100%;height:100%;align-items:center;justify-content:center">${svg('puzzle', puzzleSize)}</span>
      ${sic ? `<img class="ext-lazy-ic" src="${esc(sic)}" alt="">` : ''}
    </span>`;
  }

  function renderSummaryChips(x){
    const on = x.enabled !== false;
    const permTxt = x.permMode === 'sites'
      ? t('settings.ext.permSitesCount', { count: (x.permSites || []).length })
      : t('settings.ext.permAll');
    const pinTxt = x.pinMode === 'global'
      ? t('settings.ext.pinGlobal')
      : (x.pinMode === 'sites' ? t('settings.ext.pinSitesCount', { count: (x.pinSites || []).length }) : t('settings.ext.pinNone'));
    const activeCmds = (Array.isArray(x.commands) ? x.commands : []).filter(c => c && c.shortcut);
    const firstSc = activeCmds.length ? formatAcceleratorLabel(activeCmds[0].shortcut) : formatAcceleratorLabel(x.shortcut);
    const scTxt = activeCmds.length > 1 ? t('settings.ext.shortcutsMore', { first: firstSc, count: activeCmds.length }) : firstSc;
    return `
      <span class="ext-status-dot ${on ? '' : 'off'}"></span>
      <span>${esc(on ? t('settings.ext.statusRunning') : t('settings.ext.statusDisabled'))}</span>
      <span class="ext-chip ${x.permMode === 'all' && on ? 'accent' : ''}">${esc(permTxt)}</span>
      <span class="ext-chip">${esc(pinTxt)}</span>
      ${scTxt ? `<span class="ext-chip kbd">${esc(scTxt)}</span>` : ''}
    `;
  }

  function renderSiteAppPicker(kind, selectedList, query){
    const selectedSet = new Set((selectedList || []).map(h => normalizeHostInput(h)).filter(Boolean));
    const allSites = buildKnownSites([...selectedSet]);
    const q = String(query || '').trim().toLowerCase();
    const filtered = allSites.filter(s => !q || s.host.includes(q) || s.name.toLowerCase().includes(q));
    filtered.sort((a, b) => {
      const ca = selectedSet.has(a.host) ? 1 : 0;
      const cb = selectedSet.has(b.host) ? 1 : 0;
      if (ca !== cb) return cb - ca;
      return (b.priority - a.priority) || a.host.localeCompare(b.host);
    });
    const rowsHtml = filtered.length ? filtered.map(s => {
      const checked = selectedSet.has(s.host);
      const letter = (s.name || s.host || '?').slice(0, 1).toUpperCase();
      const tileBg = s.color ? `background:${esc(s.color)}` : '';
      return `<div class="ext-site-row ${checked ? 'checked' : ''}" data-site-kind="${kind}" data-site-host="${esc(s.host)}">
        <span class="tile ext-site-tile" data-icon-url="${esc(s.url)}" style="${tileBg}">
          <span class="fb">${esc(letter)}</span>
        </span>
        <div class="ext-site-info">
          <span class="ext-site-name">${esc(s.name)}</span>
          <span class="ext-site-host">${esc(s.host)}</span>
        </div>
        <span class="ext-site-check">${checked ? svg('check', 12) : ''}</span>
      </div>`;
    }).join('') : `<div style="padding:14px 8px;text-align:center;font-size:12px;color:var(--muted)">${esc(t('settings.ext.noMatchingSites'))}</div>`;

    return `<div class="ext-site-picker" data-picker-kind="${kind}">
      <div class="ext-site-add-bar">
        <input class="ext-site-add-in" data-site-input="${kind}" value="${esc(query || '')}" placeholder="${esc(t('settings.ext.siteSearchPlaceholder'))}">
        <button type="button" class="btn sm" data-site-add="${kind}">${esc(t('common.add'))}</button>
      </div>
      <div class="ext-site-list">${rowsHtml}</div>
    </div>`;
  }

  function renderLevel1Html(list){
    const q = extSearchQuery.trim().toLowerCase();
    const filtered = (list || []).filter(x => {
      if (!q) return true;
      return String(x.name || '').toLowerCase().includes(q)
        || String(x.description || '').toLowerCase().includes(q)
        || String(x.id || '').toLowerCase().includes(q);
    });
    const rowsHtml = filtered.length ? filtered.map(x => `
      <div class="setrow ext-app-row ${x.enabled === false ? 'is-disabled' : ''}" data-open-ext="${esc(x.id)}">
        ${renderIconHtml(x.icon, 'ext-app-ic', 18)}
        <div class="ext-app-meta">
          <div class="ext-app-name-row">
            <span class="ext-app-name" title="${esc(x.name)}">${esc(x.name)}</span>
            ${x.version ? `<span class="ext-app-ver">v${esc(x.version)}</span>` : ''}
          </div>
          <div class="ext-app-sub">${renderSummaryChips(x)}</div>
        </div>
        <span class="chev">${svg('chevron-right', 15)}</span>
      </div>
    `).join('') : `
      <div class="ext-empty-box">
        <div>${esc(list.length ? t('settings.ext.emptyFiltered') : t('settings.ext.emptyNone'))}</div>
        ${!list.length ? `<button type="button" class="btn pri sm" id="ext-empty-store">${esc(t('settings.ext.goStorePick'))}</button>` : ''}
      </div>
    `;
    return `
      <div class="ext-mgr-wrap">
        <div class="ext-mgr-toolbar">
          <div class="ext-mgr-search-box">
            <span class="ext-search-ic">${svg('search', 14)}</span>
            <input class="ext-mgr-search" id="ext-mgr-search" value="${esc(extSearchQuery)}" placeholder="${esc(t('settings.ext.searchPlaceholder'))}">
          </div>
          <button type="button" class="btn pri sm" id="ext-mgr-store">${svg('plus', 14)}${esc(t('topbar.store'))}</button>
          <div class="ext-inst-dd">
            <button type="button" class="btn sm" id="ext-mgr-inst-btn">${esc(t('settings.ext.installLocal'))} ▾</button>
            <div class="ext-inst-menu" id="ext-mgr-inst-menu">
              <button type="button" class="ext-inst-item" data-inst-act="zip">${svg('file-archive', 14)}${esc(t('settings.ext.installZip'))}</button>
              <button type="button" class="ext-inst-item" data-inst-act="dir">${svg('folder-open', 14)}${esc(t('settings.ext.loadUnpacked'))}</button>
            </div>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.ext.secAiContainer'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.allowInAiContainer'))}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${store?.settings?.extAllowInAiContainer === true ? 'on' : ''}" id="ext-opt-ai-container" role="switch" aria-checked="${store?.settings?.extAllowInAiContainer === true}"><i></i></div></div>
          </div>
        </div>
        <div class="set-sec">${esc(t('settings.ext.installedCount', { count: list.length }))}</div>
        <div class="setgroup ext-app-list">${rowsHtml}</div>
      </div>
    `;
  }

  function renderLevel2Html(x){
    const on = x.enabled !== false;
    const permMode = x.permMode === 'sites' ? 'sites' : 'all';
    const pinMode = x.pinMode === 'global' || x.pinMode === 'sites' ? x.pinMode : 'none';
    const cmdList = Array.isArray(x.commands) ? x.commands : [];

    return `
      <div class="ext-mgr-wrap">
        <div class="set-sub-hd" style="margin-bottom:0">
          <button type="button" class="set-back" id="ext-detail-back">${svg('chevron-left', 15)}<span>${esc(t('settings.tabs.extensions'))}</span></button>
          <h3>${esc(t('settings.ext.detailTitle'))}</h3>
        </div>

        <div class="setgroup ext-hero-card">
          <div class="ext-hero-top">
            ${renderIconHtml(x.icon, 'ext-app-ic ext-hero-ic', 24)}
            <div class="ext-hero-info">
              <div class="ext-hero-title">${esc(x.name)}</div>
              <div class="ext-hero-sub">
                <span class="ext-status-dot ${on ? '' : 'off'}"></span>
                <span>${esc(on ? t('settings.ext.statusRunning') : t('settings.ext.statusDisabled'))}</span>
                ${x.version ? `<span>· v${esc(x.version)}</span>` : ''}
              </div>
              ${x.description ? `<div class="ext-hero-desc" title="${esc(x.description)}">${esc(x.description)}</div>` : ''}
            </div>
          </div>
          <div class="ext-hero-actions">
            <button type="button" class="btn sm" id="ext-act-details">${svg('external-link', 13)}${esc(t('settings.ext.openDetails'))}</button>
            <button type="button" class="btn sm" id="ext-act-toggle-en">${esc(on ? t('settings.ext.disable') : t('settings.ext.reEnable'))}</button>
            <button type="button" class="btn danger sm" id="ext-act-remove">${esc(t('settings.ext.remove'))}</button>
          </div>
        </div>

        <div class="set-sec">${esc(t('settings.ext.secPermissions'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.effectiveScope'))}</span><div class="sp"></div>
            <div class="ext-seg">
              <button type="button" class="ext-seg-btn ${permMode === 'all' ? 'on' : ''}" data-perm-mode="all">${esc(t('settings.ext.permAll'))}</button>
              <button type="button" class="ext-seg-btn ${permMode === 'sites' ? 'on' : ''}" data-perm-mode="sites">${esc(t('settings.ext.permSites'))}</button>
            </div>
          </div>
          ${permMode === 'sites' ? renderSiteAppPicker('perm', x.permSites || [], permSiteQuery) : ''}
        </div>

        <div class="set-sec">${esc(t('settings.ext.secPin'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.topbarPin'))}</span><div class="sp"></div>
            <div class="ext-seg">
              <button type="button" class="ext-seg-btn ${pinMode === 'global' ? 'on' : ''}" data-pin-mode="global">${esc(t('settings.ext.pinGlobal'))}</button>
              <button type="button" class="ext-seg-btn ${pinMode === 'sites' ? 'on' : ''}" data-pin-mode="sites">${esc(t('settings.ext.pinSites'))}</button>
              <button type="button" class="ext-seg-btn ${pinMode === 'none' ? 'on' : ''}" data-pin-mode="none">${esc(t('settings.ext.pinNone'))}</button>
            </div>
          </div>
          ${pinMode === 'sites' ? renderSiteAppPicker('pin', x.pinSites || [], pinSiteQuery) : ''}
        </div>

        <div class="set-sec">${esc(t('settings.ext.secShortcuts', { count: cmdList.length }))}</div>
        <div class="setgroup">
          ${cmdList.length ? cmdList.map(c => {
            const toks = formatAcceleratorTokens(c.shortcut);
            const scopeVal = c.scope === 'global' ? 'global' : 'in_app';
            return `<div class="setrow ext-cmd-row">
              <span class="ext-cmd-desc">${esc(c.description || c.name)}</span>
              <div class="ext-cmd-ctl">
                <button type="button" class="ext-kbd-rec" data-cmd-rec="${esc(c.name)}" title="${esc(t('settings.ext.shortcutRecordTitle'))}">
                  ${toks.length ? toks.map(k => `<span class="ext-kbd-cap">${esc(k)}</span>`).join('') : `<span style="color:var(--muted)">${esc(t('settings.ext.shortcutUnset'))}</span>`}
                </button>
                ${c.shortcut ? `<button type="button" class="ext-kbd-clear" data-cmd-clear="${esc(c.name)}" title="${esc(t('settings.ext.shortcutClearTitle'))}">${svg('x', 13)}</button>` : ''}
                <select class="ext-scope-sel" data-cmd-scope="${esc(c.name)}" ${c.shortcut ? '' : 'disabled'}>
                  <option value="in_app" ${scopeVal === 'in_app' ? 'selected' : ''}>${esc(t('settings.ext.scopeInApp'))}</option>
                  <option value="global" ${scopeVal === 'global' ? 'selected' : ''}>${esc(t('settings.ext.scopeGlobal'))}</option>
                </select>
              </div>
            </div>`;
          }).join('') : `<div class="setrow" style="color:var(--muted)">${esc(t('settings.ext.noShortcuts'))}</div>`}
        </div>

        <div class="set-sec">${esc(t('settings.ext.secOther'))}</div>
        <div class="setgroup">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.isolationRole'))}</span><div class="sp"></div>
            <div class="set-ctl">
              <select class="setsel" id="ext-opt-role">
                <option value="auto" ${(x.policyRole || 'auto') === 'auto' ? 'selected' : ''}>${esc(t('settings.ext.roleAuto', { current: x.role === 'ai_isolated' ? t('settings.ext.roleAiContainer') : t('settings.ext.roleNormal') }))}</option>
                <option value="ai_isolated" ${x.policyRole === 'ai_isolated' ? 'selected' : ''}>${esc(t('settings.ext.roleAiIsolated'))}</option>
                <option value="standard" ${x.policyRole === 'standard' ? 'selected' : ''}>${esc(t('settings.ext.roleStandard'))}</option>
              </select>
            </div>
          </div>
          ${x.hasSidePanel ? `
            <div class="setrow">
              <span class="set-lbl">${esc(t('settings.ext.sidePanel'))}</span><div class="sp"></div>
              <div class="set-ctl"><div class="gswitch ${x.sidePanelEnabled ? 'on' : ''}" id="ext-opt-sidepanel" role="switch" aria-checked="${!!x.sidePanelEnabled}"><i></i></div></div>
            </div>
          ` : ''}
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.allowIncognito'))}</span><div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${x.allowIncognito ? 'on' : ''}" id="ext-opt-incog" role="switch" aria-checked="${!!x.allowIncognito}"><i></i></div></div>
          </div>
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.ext.extensionId'))}</span><div class="sp"></div>
            <div class="set-ctl" style="gap:8px">
              <span class="ext-id-code" title="${esc(x.id)}">${esc(x.id)}</span>
              <button type="button" class="btn sm" id="ext-copy-id">${esc(t('settings.ext.copy'))}</button>
            </div>
          </div>
        </div>
      </div>
    `;
  }

  window.renderExtSettingsPane = function(){
    return `<h3>${esc(t('settings.tabs.extensions'))}</h3><div id="ext-mgr-root"><div class="setgroup"><div class="setrow" style="color:var(--muted)">${esc(t('common.loading'))}</div></div></div>`;
  };

  window.wireExtSettingsPane = function(main){
    const root = main.querySelector('#ext-mgr-root');
    if (!root) return;
    let suppressRefreshUntil = 0;
    const holdSwitchAnim = () => { suppressRefreshUntil = Date.now() + 480; };
    const syncUi = () => {
      if (typeof syncAllExtUiState === 'function') syncAllExtUiState();
      else if (typeof refreshAllPinnedExtBars === 'function') refreshAllPinnedExtBars();
    };

    const renderNow = (animate = false, targetScroll = null) => {
      if (!root.isConnected) return;
      const heading = main.querySelector(':scope > h3');
      const cur = selectedExtId ? cachedExts.find(x => x.id === selectedExtId) : null;
      if (!cur) selectedExtId = '';
      if (heading) heading.style.display = cur ? 'none' : '';
      root.innerHTML = cur ? renderLevel2Html(cur) : renderLevel1Html(cachedExts);
      if (animate) {
        const wrap = root.querySelector('.ext-mgr-wrap');
        if (wrap) wrap.classList.add('setmain-anim');
      }
      bindLazyIcons(root);
      if (typeof hydrateIcons === 'function') hydrateIcons(root);
      if (typeof translateDOM === 'function') translateDOM(root);
      if (cur) wireLevel2(cur);
      else wireLevel1();
      if (targetScroll !== null) {
        main.scrollTop = targetScroll;
        requestAnimationFrame(() => { if (main.isConnected) main.scrollTop = targetScroll; });
      }
    };

    const reload = async () => {
      cachedExts = await api.listExtensions('').catch(() => []);
      renderNow();
    };

    const wireLevel1 = () => {
      const searchIn = root.querySelector('#ext-mgr-search');
      if (searchIn) {
        searchIn.oninput = () => {
          extSearchQuery = searchIn.value;
          const pos = searchIn.selectionStart;
          renderNow();
          const nextIn = root.querySelector('#ext-mgr-search');
          if (nextIn) { nextIn.focus(); try { nextIn.setSelectionRange(pos, pos); } catch {} }
        };
      }
      const openStore = (btn) => { if (typeof openSystem === 'function') openSystem('store', btn); };
      root.querySelector('#ext-mgr-store')?.addEventListener('click', e => openStore(e.currentTarget));
      root.querySelector('#ext-empty-store')?.addEventListener('click', e => openStore(e.currentTarget));

      const instBtn = root.querySelector('#ext-mgr-inst-btn');
      const instMenu = root.querySelector('#ext-mgr-inst-menu');
      if (instBtn && instMenu) {
        instBtn.onclick = (e) => {
          e.stopPropagation();
          instMenu.classList.toggle('open');
        };
        const closeMenu = () => instMenu.classList.remove('open');
        document.addEventListener('click', closeMenu, { once: true });
        instMenu.querySelectorAll('[data-inst-act]').forEach(btn => {
          btn.onclick = async () => {
            instMenu.classList.remove('open');
            const act = btn.dataset.instAct;
            if (act === 'zip') {
              const r = await api.installZipExt().catch(() => null);
              if (r?.ok) { toast(t('settings.ext.toastInstalled', { name: r.name })); syncUi(); reload(); }
              else if (r?.error) toast(t('settings.ext.toastInstallFailed', { error: r.error }));
            } else if (act === 'dir') {
              const r = await api.loadExtensionDir().catch(() => null);
              if (r?.ok) { toast(t('settings.ext.toastLoaded', { name: r.name })); syncUi(); reload(); }
              else if (r?.error) toast(t('settings.ext.toastLoadFailed', { error: r.error }));
            }
          };
        });
      }

      root.querySelector('#ext-opt-ai-container')?.addEventListener('click', (e) => {
        const sw = e.currentTarget;
        const next = !sw.classList.contains('on');
        holdSwitchAnim();
        sw.classList.toggle('on', next);
        sw.setAttribute('aria-checked', String(next));
        store.settings = store.settings || {};
        store.settings.extAllowInAiContainer = next;
        if (typeof save === 'function') save();
        toast(t(next ? 'settings.ext.toastAiContainerOn' : 'settings.ext.toastAiContainerOff'));
        if (typeof refreshAllPinnedExtBars === 'function') refreshAllPinnedExtBars();
      });

      root.querySelectorAll('[data-open-ext]').forEach(row => {
        row.onclick = () => {
          extListScroll = main.scrollTop;
          selectedExtId = row.dataset.openExt;
          permSiteQuery = '';
          pinSiteQuery = '';
          renderNow(true, 0);
        };
      });
    };

    const wireLevel2 = (ext) => {
      const updatePolicy = async (patch, msg) => {
        const r = await api.updateExtPolicy?.(ext.id, patch).catch(() => null);
        if (!r?.ok) { toast(t('settings.ext.toastSaveFailed', { error: r?.error || '' })); return; }
        if (msg) toast(msg);
        syncUi();
        await reload();
      };

      root.querySelector('#ext-detail-back')?.addEventListener('click', () => {
        selectedExtId = '';
        renderNow(true, extListScroll);
      });

      root.querySelector('#ext-act-details')?.addEventListener('click', async () => {
        const r = await api.openExtDetails?.(ext.id).catch(() => null);
        if (!r?.ok) toast(t('settings.ext.toastNoDetails'));
      });

      root.querySelector('#ext-act-toggle-en')?.addEventListener('click', async () => {
        const next = ext.enabled === false;
        const r = await api.setExtEnabled?.(ext.id, next).catch(() => null);
        if (!r?.ok) { toast(t('settings.ext.toastActionFailed', { error: r?.error || '' })); return; }
        toast(t(next ? 'settings.ext.toastEnabled' : 'settings.ext.toastDisabled', { name: ext.name }));
        syncUi();
        await reload();
      });

      root.querySelector('#ext-act-remove')?.addEventListener('click', async () => {
        const r = await api.removeExtension(ext.id, ext.path || '').catch(() => null);
        if (r?.ok) {
          selectedExtId = '';
          toast(t('settings.ext.toastMovedToTrash', { name: ext.name }));
          syncUi();
          await reload();
        } else {
          toast(t('settings.ext.toastRemoveFailed', { error: r?.error || '' }));
        }
      });

      root.querySelectorAll('[data-perm-mode]').forEach(btn => {
        btn.onclick = () => {
          const mode = btn.dataset.permMode;
          if (mode !== ext.permMode) updatePolicy({ permMode: mode });
        };
      });

      root.querySelectorAll('[data-pin-mode]').forEach(btn => {
        btn.onclick = () => {
          const mode = btn.dataset.pinMode;
          if (mode !== ext.pinMode) updatePolicy({ pinMode: mode });
        };
      });

      const wireSitePicker = (kind, field) => {
        const input = root.querySelector(`[data-site-input="${kind}"]`);
        const addBtn = root.querySelector(`[data-site-add="${kind}"]`);
        const doAdd = () => {
          const host = normalizeHostInput(input?.value || '');
          if (!host) { toast(t('settings.ext.toastInvalidDomain')); return; }
          const curList = Array.isArray(ext[field]) ? ext[field].slice() : [];
          if (!curList.includes(host)) curList.push(host);
          if (kind === 'perm') permSiteQuery = '';
          else pinSiteQuery = '';
          updatePolicy({ [field]: curList }, t('settings.ext.toastSiteAdded', { host }));
        };
        if (input) {
          input.oninput = () => {
            if (kind === 'perm') permSiteQuery = input.value;
            else pinSiteQuery = input.value;
            const pos = input.selectionStart;
            renderNow();
            const nextIn = root.querySelector(`[data-site-input="${kind}"]`);
            if (nextIn) { nextIn.focus(); try { nextIn.setSelectionRange(pos, pos); } catch {} }
          };
          input.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doAdd(); } };
        }
        if (addBtn) addBtn.onclick = doAdd;

        root.querySelectorAll(`[data-site-kind="${kind}"][data-site-host]`).forEach(row => {
          row.onclick = () => {
            const host = row.dataset.siteHost;
            const curList = Array.isArray(ext[field]) ? ext[field].slice() : [];
            const idx = curList.indexOf(host);
            if (idx >= 0) curList.splice(idx, 1);
            else curList.push(host);
            updatePolicy({ [field]: curList });
          };
        });
      };
      if (ext.permMode === 'sites') wireSitePicker('perm', 'permSites');
      if (ext.pinMode === 'sites') wireSitePicker('pin', 'pinSites');

      let activeRecCleanup = null;
      root.querySelectorAll('[data-cmd-rec]').forEach(recBtn => {
        const cmdName = recBtn.dataset.cmdRec;
        recBtn.onclick = () => {
          if (activeRecCleanup) {
            const wasSame = activeRecCleanup._btn === recBtn;
            activeRecCleanup();
            if (wasSame) return;
          }
          const onKey = (e) => {
            e.preventDefault();
            e.stopPropagation();
            if (e.key === 'Escape') { cleanup(); renderNow(); return; }
            if (e.key === 'Backspace' || e.key === 'Delete') {
              cleanup();
              updatePolicy({ commandUpdate: { name: cmdName, shortcut: '' } }, t('settings.ext.toastShortcutCleared'));
              return;
            }
            const acc = buildAcceleratorFromEvent(e);
            if (!acc) return;
            cleanup();
            updatePolicy({ commandUpdate: { name: cmdName, shortcut: acc } }, t('settings.ext.toastShortcutBound', { shortcut: formatAcceleratorLabel(acc) }));
          };
          const cleanup = () => {
            window.removeEventListener('keydown', onKey, true);
            if (activeRecCleanup === cleanup) activeRecCleanup = null;
          };
          cleanup._btn = recBtn;
          activeRecCleanup = cleanup;
          recBtn.classList.add('recording');
          recBtn.textContent = t('settings.ext.shortcutRecording');
          window.addEventListener('keydown', onKey, true);
        };
      });

      root.querySelectorAll('[data-cmd-clear]').forEach(btn => {
        btn.onclick = () => {
          if (activeRecCleanup) activeRecCleanup();
          updatePolicy({ commandUpdate: { name: btn.dataset.cmdClear, shortcut: '' } }, t('settings.ext.toastShortcutCleared'));
        };
      });

      root.querySelectorAll('[data-cmd-scope]').forEach(sel => {
        sel.onchange = () => {
          const scope = sel.value === 'global' ? 'global' : 'in_app';
          updatePolicy({ commandUpdate: { name: sel.dataset.cmdScope, scope } }, t(scope === 'global' ? 'settings.ext.toastScopeGlobal' : 'settings.ext.toastScopeInApp'));
        };
      });

      root.querySelector('#ext-opt-role')?.addEventListener('change', async (e) => {
        const role = e.currentTarget.value;
        const r = await api.setExtRole?.(ext.id, role).catch(() => null);
        if (r && r.ok === false) { toast(t('settings.ext.toastActionFailed', { error: r.error || '' })); return; }
        toast(t(r?.role === 'ai_isolated' ? 'settings.ext.toastRoleAi' : 'settings.ext.toastRoleStandard'));
        syncUi();
        await reload();
      });

      root.querySelector('#ext-opt-sidepanel')?.addEventListener('click', async (e) => {
        const sw = e.currentTarget;
        const next = !sw.classList.contains('on');
        holdSwitchAnim();
        sw.classList.toggle('on', next);
        sw.setAttribute('aria-checked', String(next));
        const r = await api.setExtSidePanelEnabled?.(ext.id, next).catch(() => null);
        if (r && r.ok === false) {
          sw.classList.toggle('on', !next);
          sw.setAttribute('aria-checked', String(!next));
          toast(t('settings.ext.toastActionFailed', { error: r.error || '' }));
          return;
        }
        ext.sidePanelEnabled = next;
        toast(t(next ? 'settings.ext.toastSidePanelOn' : 'settings.ext.toastSidePanelOff'));
        if (typeof refreshAllPinnedExtBars === 'function') refreshAllPinnedExtBars();
      });

      root.querySelector('#ext-opt-incog')?.addEventListener('click', async (e) => {
        const sw = e.currentTarget;
        const next = !sw.classList.contains('on');
        holdSwitchAnim();
        sw.classList.toggle('on', next);
        sw.setAttribute('aria-checked', String(next));
        const r = await api.updateExtPolicy?.(ext.id, { allowIncognito: next }).catch(() => null);
        if (!r?.ok) {
          sw.classList.toggle('on', !next);
          sw.setAttribute('aria-checked', String(!next));
          toast(t('settings.ext.toastSaveFailed', { error: r?.error || '' }));
          return;
        }
        ext.allowIncognito = next;
        if (typeof refreshAllPinnedExtBars === 'function') refreshAllPinnedExtBars();
      });

      root.querySelector('#ext-copy-id')?.addEventListener('click', () => {
        navigator.clipboard?.writeText(ext.id).then(() => toast(t('settings.ext.toastIdCopied'))).catch(() => {});
      });
    };

    window._refreshExtSettings = () => {
      if (!root.isConnected || setTab !== 'extensions') return;
      if (Date.now() < suppressRefreshUntil) return;
      reload();
    };
    reload();
  };
})();
