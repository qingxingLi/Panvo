// System apps: AI Extension Assistant settings sub-page, extension picker, dedicated AI container & trilingual support

let _museLastStatus = null;
let _museSetupUnsub = null;
let _musePickerMode = false;
let _musePendingLogin = false;
const _museExpandedExtIds = new Set();
const _museCollapsedExtIds = new Set();

function resizeAvatarFileToDataUrl(file) {
  return new Promise((resolve, reject) => {
    if (!file) return reject(new Error('no file'));
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('read failed'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('decode failed'));
      img.onload = () => {
        try {
          const size = 128;
          const canvas = document.createElement('canvas');
          canvas.width = size;
          canvas.height = size;
          const ctx2d = canvas.getContext('2d');
          const minSide = Math.min(img.width || size, img.height || size);
          const sx = Math.max(0, ((img.width || size) - minSide) / 2);
          const sy = Math.max(0, ((img.height || size) - minSide) / 2);
          ctx2d.drawImage(img, sx, sy, minSide, minSide, 0, 0, size, size);
          resolve(canvas.toDataURL('image/png'));
        } catch (err) {
          reject(err);
        }
      };
      img.src = String(reader.result || '');
    };
    reader.readAsDataURL(file);
  });
}

function openPanvoStoreFromAssistant(btn) {
  if (typeof openSystem === 'function') {
    openSystem('store', btn);
  }
}

function renderMuseSettingsSubPage() {
  const hd = typeof setSubHeader === 'function'
    ? setSubHeader(t('settings.muse.back'), t('settings.muse.title'))
    : `<div class="set-sub-hd"><button type="button" class="set-back" id="set-sub-back">${svg('chevron-left', 15)}<span>${esc(t('settings.muse.back'))}</span></button><h3>${esc(t('settings.muse.title'))}</h3></div>`;
  return `${hd}
    <div id="muse-sub-root"><div class="setgroup"><div class="setrow"><span class="set-lbl" style="color:var(--muted)">${esc(t('settings.muse.checking'))}</span></div></div></div>`;
}

function syncMuseProfilesToStore(st) {
  if (Array.isArray(st?.profiles) && typeof store !== 'undefined' && store) {
    store.profiles = st.profiles;
  }
}

function wireMuseSettingsPane(main, body) {
  if (!main) return;

  const entryRow = main.querySelector('#muse-entry-row');
  const briefEl = main.querySelector('#muse-brief-status');
  const ctaBtn = main.querySelector('#muse-entry-cta');
  const cancelBtn = main.querySelector('#muse-entry-cancel');
  const chevEl = main.querySelector('#muse-entry-chev');
  const subRoot = main.querySelector('#muse-sub-root');

  const openSubPage = () => {
    if (typeof setSubReturnScroll !== 'undefined') setSubReturnScroll = main.scrollTop;
    setSubPage = 'ai-muse';
    if (typeof refreshSettingsMain === 'function') refreshSettingsMain(body, true, 0);
  };

  const renderEntryRow = (st) => {
    syncMuseProfilesToStore(st);
    if (!entryRow) return;
    const cfg = st?.config || {};
    const assistants = Array.isArray(st?.assistants) ? st.assistants : [];
    const isConfigured = assistants.length > 0 || !!(cfg.configured && st?.installed);
    if (cancelBtn) cancelBtn.style.display = 'none';
    if (!isConfigured) {
      if (briefEl) {
        briefEl.textContent = st?.authState === 'signing_in' ? t('settings.muse.signingIn') : t('settings.muse.unconfigured');
        briefEl.style.color = '';
      }
      if (ctaBtn) {
        ctaBtn.textContent = t('settings.muse.installConfigure');
        ctaBtn.style.display = '';
      }
      if (chevEl) chevEl.style.display = 'none';
      entryRow.classList.add('link');
    } else {
      const enabled = cfg.enabled !== false;
      let summary = '';
      if (assistants.length > 1) {
        const activeN = assistants.filter(a => a.enabled !== false && a.installed).length;
        summary = enabled ? `${t('settings.muse.multiReady', { count: activeN })}` : t('settings.muse.disabled');
      } else {
        const one = assistants[0];
        const nm = one?.name || st?.name || '';
        const oneOn = enabled && (one ? one.enabled !== false : true);
        summary = `${nm ? nm + ' · ' : ''}${oneOn ? t('settings.muse.ready') : t('settings.muse.disabled')}`;
      }
      if (briefEl) {
        briefEl.textContent = summary;
        briefEl.style.color = enabled ? '#16a34a' : '';
      }
      if (ctaBtn) ctaBtn.style.display = 'none';
      if (chevEl) chevEl.style.display = '';
      entryRow.classList.add('link');
    }
  };

  if (entryRow && !entryRow._wired) {
    entryRow._wired = true;
    entryRow.addEventListener('click', (e) => {
      if (e.target.closest('button')) return;
      openSubPage();
    });
  }
  if (ctaBtn && !ctaBtn._wired) {
    ctaBtn._wired = true;
    ctaBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      openSubPage();
    });
  }

  const renderSubPage = async (st) => {
    syncMuseProfilesToStore(st);
    if (!subRoot || !subRoot.isConnected) return;
    const cfg = st?.config || {};
    const assistants = Array.isArray(st?.assistants) ? st.assistants : [];
    const isConfigured = assistants.length > 0 || !!(cfg.configured && st?.installed);
    const waitingLogin = _musePendingLogin || st?.authState === 'signing_in';

    if (waitingLogin && !isConfigured) {
      subRoot.innerHTML = `
        <div class="setgroup">
          <div style="padding:18px 16px;display:flex;flex-direction:column;gap:12px">
            <div style="font-size:15px;font-weight:600">${esc(t('settings.muse.loginTitle'))}</div>
            <div style="font-size:12.5px;color:var(--muted);line-height:1.5">${esc(st?.authState === 'signing_in' ? t('settings.muse.loginDescWaiting') : t('settings.muse.loginDescIdle'))}</div>
            <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:4px">
              <button type="button" class="btn pri sm" id="muse-sub-login">${esc(st?.authState === 'signing_in' ? t('settings.muse.reopenBtn') : t('settings.muse.loginBtn'))}</button>
              <button type="button" class="btn sm" id="muse-sub-cancel">${esc(t('settings.muse.cancelBtn'))}</button>
            </div>
          </div>
        </div>`;
      subRoot.querySelector('#muse-sub-login')?.addEventListener('click', async () => {
        const act = st?.authState === 'signing_in' ? 'reopenLoginPage' : 'startSetupLogin';
        const r = await api.museAction?.(act).catch(() => null);
        if (r?.status) {
          _museLastStatus = r.status;
          renderSubPage(r.status);
        }
      });
      subRoot.querySelector('#muse-sub-cancel')?.addEventListener('click', async () => {
        _musePendingLogin = false;
        const r = await api.museAction?.('cancelSetupLogin').catch(() => null);
        if (r?.status) _museLastStatus = r.status;
        renderSubPage(_museLastStatus || st);
      });
      return;
    }

    if (!isConfigured || _musePickerMode) {
      const exts = await api.listExtensions?.('').catch(() => []) || [];
      const enabledExts = exts.filter(x => x && x.enabled !== false);
      let selectedId = '';
      let useIso = cfg.useIsolatedContainer !== false;

      const listHtml = enabledExts.length
        ? enabledExts.map(ext => {
            const checked = ext.id === selectedId;
            const iconHtml = ext.icon
              ? `<img src="${esc(ext.icon)}" style="width:28px;height:28px;border-radius:7px;object-fit:cover;flex-shrink:0" alt="">`
              : `<div style="width:28px;height:28px;border-radius:7px;background:rgba(139,92,246,.14);color:#8b5cf6;display:flex;align-items:center;justify-content:center;font-weight:700;font-size:13px;flex-shrink:0">${esc((ext.name || 'E').slice(0, 1).toUpperCase())}</div>`;
            const badge = ext.hasSidePanel ? t('settings.muse.sidePanelBadge') : t('settings.muse.popupBadge');
            return `<label class="setrow" data-ext-pick="${esc(ext.id)}" style="cursor:pointer;gap:10px;padding-top:10px;padding-bottom:10px">
              <input type="radio" name="ai-ext-pick" value="${esc(ext.id)}" ${checked ? 'checked' : ''} style="margin:0;accent-color:#007aff;flex-shrink:0">
              ${iconHtml}
              <div style="min-width:0;flex:1">
                <div style="font-size:13.5px;font-weight:500;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(ext.name || ext.id)}</div>
                <div style="font-size:11.5px;color:var(--muted)">v${esc(ext.version || '1.0')} · ${esc(badge)}</div>
              </div>
            </label>`;
          }).join('')
        : `<div style="padding:18px 16px;font-size:12.5px;color:var(--muted);line-height:1.55">${esc(t('settings.muse.noExtHint'))}</div>`;

      subRoot.innerHTML = `
        <div class="set-sec">${esc(t('settings.muse.pickTitle'))}</div>
        <div class="setgroup">
          <div style="padding:12px 16px 8px;font-size:12px;color:var(--muted);line-height:1.5">${esc(t('settings.muse.pickDesc'))}</div>
          ${listHtml}
        </div>
        ${enabledExts.length ? `
        <div class="setgroup" style="margin-top:12px">
          <div class="setrow">
            <span class="set-lbl">${esc(t('settings.muse.createContainer'))}<small style="display:block;font-size:11.5px;color:var(--muted);font-weight:400">${esc(t('settings.muse.createContainerHint'))}</small></span>
            <div class="sp"></div>
            <div class="set-ctl"><div class="gswitch ${useIso ? 'on' : ''}" id="muse-pick-iso" role="switch" aria-checked="${useIso}"><i></i></div></div>
          </div>
        </div>` : ''}
        <div style="display:flex;gap:8px;flex-wrap:wrap;margin-top:14px">
          ${enabledExts.length ? `<button type="button" class="btn pri sm" id="muse-pick-apply">${esc(t('settings.muse.enableSelected'))}</button>` : ''}
          <button type="button" class="btn ${enabledExts.length ? '' : 'pri '}sm" id="muse-pick-store">${esc(t('settings.muse.openStore'))}</button>
          <button type="button" class="btn sm" id="muse-pick-copy-prompt">${esc(t('settings.muse.copyPromptBtn'))}</button>
          ${isConfigured ? `<button type="button" class="btn sm" id="muse-pick-back">${esc(t('settings.muse.backToConfig'))}</button>` : ''}
        </div>`;

      subRoot.querySelectorAll('input[name="ai-ext-pick"]').forEach(inp => {
        inp.addEventListener('change', () => { selectedId = inp.value; });
      });
      const isoSw = subRoot.querySelector('#muse-pick-iso');
      isoSw?.addEventListener('click', () => {
        useIso = !useIso;
        isoSw.classList.toggle('on', useIso);
        isoSw.setAttribute('aria-checked', String(useIso));
      });
      subRoot.querySelector('#muse-pick-store')?.addEventListener('click', (e) => openPanvoStoreFromAssistant(e.currentTarget));
      subRoot.querySelector('#muse-pick-back')?.addEventListener('click', () => {
        _musePickerMode = false;
        renderSubPage(_museLastStatus || st);
      });
      subRoot.querySelector('#muse-pick-copy-prompt')?.addEventListener('click', () => {
        try { navigator.clipboard?.writeText(t('settings.muse.promptText')); toast(t('settings.muse.copiedPrompt')); } catch {}
      });
      const applyBtn = subRoot.querySelector('#muse-pick-apply');
      applyBtn?.addEventListener('click', async () => {
        if (!selectedId) { toast(t('settings.muse.selectFirstToast')); return; }
        applyBtn.disabled = true;
        applyBtn.textContent = t('settings.muse.enabling');
        const r = await api.museAction?.('addAssistant', {
          extensionId: selectedId,
          useIsolatedContainer: useIso,
        }).catch(() => null);
        if (!r?.ok) {
          applyBtn.disabled = false;
          applyBtn.textContent = t('settings.muse.enableSelected');
          toast(`${t('settings.muse.configureFail')}: ${r?.error || ''}`);
          return;
        }
        _musePickerMode = false;
        if (r.status) {
          _museLastStatus = r.status;
          syncMuseProfilesToStore(r.status);
        }
        if (r.needsLogin) {
          _musePendingLogin = true;
          renderSubPage(r.status || st);
          return;
        }
        toast(t('settings.muse.configuredToast'));
        renderSubPage(r.status || st);
      });
      return;
    }

    const enabled = cfg.enabled !== false;
    if (_museExpandedExtIds.size === 0 && assistants.length === 1 && !_museCollapsedExtIds.has(assistants[0].extensionId)) {
      _museExpandedExtIds.add(assistants[0].extensionId);
    }

    const assistantCardsHtml = assistants.map((a) => {
      const isOn = enabled && a.enabled !== false && a.installed;
      const statusText = !a.installed ? t('settings.muse.notInstalled') : (isOn ? t('settings.muse.ready') : t('settings.muse.disabled'));
      const statusColor = !a.installed ? '#ef4444' : (isOn ? '#16a34a' : 'var(--muted)');
      const isoText = a.useIsolatedContainer && a.profileName
        ? `${t('settings.muse.boundContainerLabel', { name: a.profileName })}`
        : t('settings.muse.followDefault');
      const expanded = _museExpandedExtIds.has(a.extensionId);
      const aSize = a.defaultSize === 'standard' ? 'standard' : 'compact';
      const aKeepAlive = a.keepAlive !== false;
      const aMinBlank = a.minimizeOnBlankClick !== false;
      const aPrewarm = typeof a.prewarmOnStartup === 'boolean' ? a.prewarmOnStartup : !!a.isMuse;
      const aHideBar = a.hideInnerStatusBar !== false;
      const previewSrc = a.avatar || a.icon || '';
      const initialChar = (String(a.name || 'A').trim()[0] || 'A').toUpperCase();
      const avatarThumbHtml = previewSrc
        ? `<img src="${esc(previewSrc)}" alt="" style="width:30px;height:30px;border-radius:50%;object-fit:cover;flex-shrink:0;border:1px solid var(--border)">`
        : `<span style="width:30px;height:30px;border-radius:50%;background:${esc(a.profileColor || '#af52de')};color:#fff;font-size:13px;font-weight:700;display:inline-flex;align-items:center;justify-content:center;flex-shrink:0">${esc(initialChar)}</span>`;
      return `
        <div class="setrow" style="flex-direction:column;align-items:stretch;gap:10px;padding-top:12px;padding-bottom:12px">
          <div style="display:flex;align-items:center;gap:10px">
            ${avatarThumbHtml}
            <div style="flex:1;min-width:0">
              <div style="font-weight:600;white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${esc(a.name)}${a.version ? ` <span style="font-weight:400;color:var(--muted);font-size:12px">v${esc(a.version)}</span>` : ''}</div>
              <div style="font-size:11.5px;color:var(--muted);margin-top:2px">${esc(isoText)} · <span style="color:${statusColor}">${esc(statusText)}</span></div>
            </div>
            <div class="gswitch ${a.enabled !== false ? 'on' : ''}" data-asst-toggle="${esc(a.extensionId)}" role="switch" aria-checked="${a.enabled !== false}"><i></i></div>
          </div>
          <div style="display:flex;align-items:center;gap:6px;flex-wrap:wrap">
            <button type="button" class="btn pri sm" data-asst-open="${esc(a.extensionId)}">${esc(t('settings.muse.openAssistant'))}</button>
            <button type="button" class="btn sm" data-asst-expand="${esc(a.extensionId)}">${esc(t('settings.muse.secAppearance'))} ${expanded ? '▴' : '▾'}</button>
            ${a.profileId ? `<button type="button" class="btn sm" data-asst-perms="${esc(a.profileId)}">${esc(t('settings.muse.permsBtn'))}</button>` : ''}
            <button type="button" class="btn sm" data-asst-reload="${esc(a.extensionId)}">${esc(t('settings.muse.reloadExt'))}</button>
            <button type="button" class="btn sm" data-asst-remove="${esc(a.extensionId)}" style="color:#ef4444">${esc(t('settings.muse.removeAssistant'))}</button>
          </div>
          ${expanded ? `
          <div style="margin-top:4px;padding:10px 12px;border-radius:12px;background:rgba(127,127,127,.06);border:1px solid var(--border);display:flex;flex-direction:column;gap:10px">
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.avatar'))}</span><div class="sp"></div>
              <input type="file" accept="image/*" data-asst-avatar-input="${esc(a.extensionId)}" style="display:none">
              <button type="button" class="btn sm" data-asst-avatar-pick="${esc(a.extensionId)}">${esc(t('settings.muse.uploadAvatar'))}</button>
              ${a.avatar ? `<button type="button" class="btn sm" data-asst-avatar-reset="${esc(a.extensionId)}">${esc(t('settings.muse.resetAvatar'))}</button>` : ''}
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.drawerSize'))}</span><div class="sp"></div>
              <div class="ext-seg" data-asst-size="${esc(a.extensionId)}">
                <button type="button" class="ext-seg-btn ${aSize === 'compact' ? 'on' : ''}" data-sz="compact">${esc(t('settings.muse.sizeCompact'))}</button>
                <button type="button" class="ext-seg-btn ${aSize === 'standard' ? 'on' : ''}" data-sz="standard">${esc(t('settings.muse.sizeStandard'))}</button>
              </div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.keepAlive'))}</span><div class="sp"></div>
              <div class="gswitch ${aKeepAlive ? 'on' : ''}" data-asst-opt="keepAlive" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aKeepAlive}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.minBlank'))}</span><div class="sp"></div>
              <div class="gswitch ${aMinBlank ? 'on' : ''}" data-asst-opt="minimizeOnBlankClick" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aMinBlank}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.prewarm'))}</span><div class="sp"></div>
              <div class="gswitch ${aPrewarm ? 'on' : ''}" data-asst-opt="prewarmOnStartup" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aPrewarm}"><i></i></div>
            </div>
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.useIsoContainer'))}</span><div class="sp"></div>
              <div class="gswitch ${a.useIsolatedContainer ? 'on' : ''}" data-asst-iso="${esc(a.extensionId)}" role="switch" aria-checked="${!!a.useIsolatedContainer}"><i></i></div>
            </div>
            ${a.isMuse ? `
            <div style="display:flex;align-items:center;gap:10px">
              <span style="font-size:13px;font-weight:500">${esc(t('settings.muse.hideBar'))}</span><div class="sp"></div>
              <div class="gswitch ${aHideBar ? 'on' : ''}" data-asst-opt="hideInnerStatusBar" data-ext-id="${esc(a.extensionId)}" role="switch" aria-checked="${aHideBar}"><i></i></div>
            </div>` : ''}
          </div>` : ''}
        </div>`;
    }).join('');

    subRoot.innerHTML = `
      <div class="set-sec">${esc(t('settings.muse.secAssistants'))} (${assistants.length})</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${esc(t('settings.muse.enabled'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <button type="button" class="btn pri sm" id="muse-act-add">+ ${esc(t('settings.muse.addAssistant'))}</button>
            <button type="button" class="btn sm" id="muse-act-copy-prompt">${esc(t('settings.muse.copyPromptBtn'))}</button>
            <div class="gswitch ${enabled ? 'on' : ''}" id="muse-opt-enabled" role="switch" aria-checked="${enabled}"><i></i></div>
          </div>
        </div>
        ${assistantCardsHtml}
      </div>

      <div class="set-sec">${esc(t('settings.muse.secPerms'))}</div>
      <div class="setgroup">
        <div class="setrow link" id="muse-go-perms">
          <span class="set-lbl">${esc(t('settings.muse.permsLink'))}</span><div class="sp"></div>
          <span class="chev">${svg('chevron-right', 15)}</span>
        </div>
      </div>`;

    const enabledSw = subRoot.querySelector('#muse-opt-enabled');
    enabledSw?.addEventListener('click', async () => {
      const next = !enabledSw.classList.contains('on');
      enabledSw.classList.toggle('on', next);
      enabledSw.setAttribute('aria-checked', String(next));
      await api.museUpdate?.({ enabled: next });
      toast(next ? t('settings.muse.enabledOn') : t('settings.muse.enabledOff'));
      const fresh = await api.museStatus?.().catch(() => null);
      if (fresh) { _museLastStatus = fresh; renderEntryRow(fresh); renderSubPage(fresh); }
    });

    subRoot.querySelector('#muse-act-add')?.addEventListener('click', () => {
      _musePickerMode = true;
      renderSubPage(_museLastStatus || st);
    });
    subRoot.querySelector('#muse-act-copy-prompt')?.addEventListener('click', () => {
      try { navigator.clipboard?.writeText(t('settings.muse.promptText')); toast(t('settings.muse.copiedPrompt')); } catch {}
    });

    subRoot.querySelectorAll('[data-asst-expand]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstExpand;
        if (_museExpandedExtIds.has(extId)) {
          _museExpandedExtIds.delete(extId);
          _museCollapsedExtIds.add(extId);
        } else {
          _museExpandedExtIds.add(extId);
          _museCollapsedExtIds.delete(extId);
        }
        renderSubPage(_museLastStatus || st);
      });
    });
    subRoot.querySelectorAll('[data-asst-toggle]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.asstToggle;
        const next = !el.classList.contains('on');
        const r = await api.museAction?.('toggleAssistant', { extensionId: extId, enabled: next }).catch(() => null);
        if (r?.status) { _museLastStatus = r.status; renderEntryRow(r.status); renderSubPage(r.status); }
      });
    });
    subRoot.querySelectorAll('[data-asst-open]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const r = await api.museAction?.('openDrawer', { extensionId: btn.dataset.asstOpen }).catch(() => null);
        if (r && r.ok === false && r.error) toast(r.error);
      });
    });
    subRoot.querySelectorAll('[data-asst-perms]').forEach(btn => {
      btn.addEventListener('click', () => {
        const pid = btn.dataset.asstPerms || '';
        if (typeof aiPermProfileId !== 'undefined') aiPermProfileId = pid;
        setSubPage = 'privacy-ai-perms';
        if (typeof switchSettingsTab === 'function') switchSettingsTab(body, 'privacy', true);
      });
    });
    subRoot.querySelectorAll('[data-asst-iso]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.asstIso;
        const r = await api.museAction?.('toggleAssistantIso', { extensionId: extId }).catch(() => null);
        if (r?.status) {
          _museLastStatus = r.status;
          syncMuseProfilesToStore(r.status);
          renderSubPage(r.status);
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-size]').forEach(seg => {
      const extId = seg.dataset.asstSize;
      seg.querySelectorAll('.ext-seg-btn').forEach(btn => {
        btn.addEventListener('click', async () => {
          const sz = btn.dataset.sz;
          seg.querySelectorAll('.ext-seg-btn').forEach(b => b.classList.toggle('on', b.dataset.sz === sz));
          const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, defaultSize: sz }).catch(() => null);
          if (r?.status) _museLastStatus = r.status;
          toast(t('settings.muse.sizeSaved'));
        });
      });
    });
    const optToastMap = {
      keepAlive: [t('settings.muse.keepAliveOn'), t('settings.muse.keepAliveOff')],
      minimizeOnBlankClick: [t('settings.muse.minBlankOn'), t('settings.muse.minBlankOff')],
      prewarmOnStartup: [t('settings.muse.prewarmOn'), t('settings.muse.prewarmOff')],
      hideInnerStatusBar: [t('settings.muse.hideBarOn'), t('settings.muse.hideBarOff')],
    };
    subRoot.querySelectorAll('[data-asst-opt]').forEach(el => {
      el.addEventListener('click', async () => {
        const extId = el.dataset.extId;
        const key = el.dataset.asstOpt;
        const next = !el.classList.contains('on');
        el.classList.toggle('on', next);
        el.setAttribute('aria-checked', String(next));
        const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, [key]: next }).catch(() => null);
        if (r?.status) _museLastStatus = r.status;
        const msgs = optToastMap[key];
        if (msgs) toast(next ? msgs[0] : msgs[1]);
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-pick]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstAvatarPick;
        const input = subRoot.querySelector(`[data-asst-avatar-input="${extId}"]`);
        input?.click();
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-input]').forEach(input => {
      input.addEventListener('change', async () => {
        const extId = input.dataset.asstAvatarInput;
        const file = input.files?.[0];
        if (!file) return;
        try {
          const dataUrl = await resizeAvatarFileToDataUrl(file);
          const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, avatar: dataUrl }).catch(() => null);
          if (r?.status) { _museLastStatus = r.status; renderSubPage(r.status); }
          toast(t('settings.muse.avatarSaved'));
        } catch {
          toast(t('settings.muse.avatarFail'));
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-avatar-reset]').forEach(btn => {
      btn.addEventListener('click', async () => {
        const extId = btn.dataset.asstAvatarReset;
        const r = await api.museAction?.('updateAssistantConfig', { extensionId: extId, avatar: '' }).catch(() => null);
        if (r?.status) { _museLastStatus = r.status; renderSubPage(r.status); }
        toast(t('settings.muse.avatarReset'));
      });
    });
    subRoot.querySelectorAll('[data-asst-reload]').forEach(btn => {
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        btn.textContent = t('settings.muse.reloading');
        const r = await api.museAction?.('reloadExtension', { extensionId: btn.dataset.asstReload }).catch(() => null);
        btn.disabled = false;
        btn.textContent = t('settings.muse.reloadExt');
        if (r?.ok) {
          toast(t('settings.muse.reloaded'));
          if (r.status) { _museLastStatus = r.status; renderSubPage(r.status); }
        } else {
          toast(`${t('settings.muse.reloadFail')}: ${r?.error || ''}`);
        }
      });
    });
    subRoot.querySelectorAll('[data-asst-remove]').forEach(btn => {
      btn.addEventListener('click', () => {
        const extId = btn.dataset.asstRemove;
        confirmDlg(t('settings.muse.removeTitle'), t('settings.muse.removeDesc'), async () => {
          const r = await api.museAction?.('removeAssistant', { extensionId: extId }).catch(() => null);
          _museExpandedExtIds.delete(extId);
          _museCollapsedExtIds.delete(extId);
          if (r?.status) {
            _museLastStatus = r.status;
            renderEntryRow(r.status);
            renderSubPage(r.status);
          }
          toast(t('settings.muse.removedToast'));
        });
      });
    });

    subRoot.querySelector('#muse-go-perms')?.addEventListener('click', () => {
      setSubPage = 'privacy-profiles';
      if (typeof switchSettingsTab === 'function') switchSettingsTab(body, 'privacy', true);
    });
  };

  const refresh = async () => {
    const st = await api.museStatus?.().catch(() => null);
    if (!st) return;
    _museLastStatus = st;
    syncMuseProfilesToStore(st);
    renderEntryRow(st);
    renderSubPage(st);
  };

  window.refreshMuseSettingsPane = () => {
    if (_museLastStatus) {
      renderEntryRow(_museLastStatus);
      renderSubPage(_museLastStatus);
    } else {
      refresh();
    }
  };

  if (_museSetupUnsub) {
    try { _museSetupUnsub(); } catch {}
    _museSetupUnsub = null;
  }
  if (typeof api.onMuseSetupEvent === 'function') {
    _museSetupUnsub = api.onMuseSetupEvent((ev) => {
      if (!ev || ev.step === 'muse-unread-alert' || ev.step === 'muse-unread-clear' || ev.type === 'muse-unread-alert' || ev.type === 'muse-unread-clear') {
        return;
      }
      if (ev?.status) _museLastStatus = ev.status;
      if (ev?.step === 'verified' || ev?.step === 'configured') {
        _musePendingLogin = false;
        _musePickerMode = false;
        if (ev.step === 'verified') toast(t('settings.muse.loginDoneToast'));
      }
      if (ev?.step === 'reset') {
        _musePendingLogin = false;
        _musePickerMode = false;
      }
      if (_museLastStatus) {
        renderEntryRow(_museLastStatus);
        renderSubPage(_museLastStatus);
      }
    });
  }

  refresh();
}

window.renderMuseSettingsSubPage = renderMuseSettingsSubPage;
window.wireMuseSettingsPane = wireMuseSettingsPane;
