// Panvo Built-in AI Personal Assistant — Inline Apple macOS Settings View & Actions
(() => {
  'use strict';

  function tr(key, vars) {
    return typeof t === 'function' ? t(key, vars) : key;
  }

  function escHtml(s) {
    if (typeof esc === 'function') return esc(String(s ?? ''));
    return String(s ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function countMemoryItems(text) {
    const lines = String(text || '')
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !/^#+\s/.test(l) && !/^---+$/.test(l));
    return lines.length;
  }

  function renderPanvoAgentInline(s) {
    const scVal = (s?.shortcuts && s.shortcuts['toggle-ai-agent']) || 'Shift+CmdOrCtrl+A';
    const avSvg = (k) => window.PanvoAgentUI?.avatarSvg?.(k) || '';

    return `<div id="ag-settings-root">
      <div class="set-sec">${escHtml(tr('agent.configTitle'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <button type="button" class="ag-inline-av" id="ag-avatar-trigger" title="${escHtml(tr('agent.clickToEditAvatar'))}">
            <span id="ag-hero-av">${avSvg('robot')}</span>
          </button>
          <div class="set-lbl-col">
            <span class="set-lbl" id="ag-hero-name">Panvo AI</span>
            <span class="set-sub" id="ag-hero-status"><span class="ag-inline-dot"></span>${escHtml(tr('agent.statusUnconfiguredShort'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
            <button type="button" class="btn sm" id="ag-profile-edit-btn">${escHtml(tr('agent.editProfileBtn'))}</button>
            <button type="button" class="btn pri sm" id="ag-hero-open">${escHtml(tr('agent.openAssistantBtn'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.providerLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-provider-sel"></select>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-baseurl-row" style="display:none">
          <span class="set-lbl">${escHtml(tr('agent.customBaseUrlLabel'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:6px">
            <input class="set-in" id="ag-cfg-baseurl" placeholder="${escHtml(tr('agent.baseUrlPlaceholder'))}" style="width:220px">
            <button type="button" class="btn sm" id="ag-cfg-reseturl">${escHtml(tr('agent.resetDefault'))}</button>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-apikey-row">
          <div class="set-lbl-col">
            <span class="set-lbl">API Key</span>
            <span class="set-sub" id="ag-cfg-keyhint">${escHtml(tr('agent.apiKeyStatusUnset'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl" style="gap:6px">
            <input class="set-in" id="ag-cfg-apikey" type="password" autocomplete="off" placeholder="${escHtml(tr('agent.apiKeyPlaceholder'))}" style="width:186px">
            <button type="button" class="btn sm" id="ag-cfg-savekey">${escHtml(tr('common.save'))}</button>
            <button type="button" class="btn sm" id="ag-cfg-editkey" style="display:none">${escHtml(tr('agent.editApiKeyBtn'))}</button>
            <button type="button" class="btn sm" id="ag-cfg-clearkey" style="display:none">${escHtml(tr('agent.resetApiKeyBtn'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.modelLabel'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:6px">
            <button type="button" class="ag-refresh-btn" id="ag-cfg-refresh-models" title="${escHtml(tr('agent.refreshModels'))}">↻</button>
            <select class="set-sel" id="ag-cfg-model-sel"></select>
            <input class="set-in" id="ag-cfg-model" placeholder="${escHtml(tr('agent.modelPlaceholder'))}" style="display:none;width:168px">
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.testConnection'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <span class="set-val" id="ag-cfg-testres" style="max-width:260px"></span>
            <button type="button" class="btn sm" id="ag-cfg-testbtn">${escHtml(tr('agent.testConnection'))}</button>
          </div>
        </div>
      </div>

      <div class="set-sec">${escHtml(tr('agent.personaSection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.personaLabel'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <select class="set-sel" id="ag-cfg-persona-sel">
              <option value="balanced">${escHtml(tr('agent.personaBalanced'))}</option>
              <option value="researcher">${escHtml(tr('agent.personaResearcher'))}</option>
              <option value="coder">${escHtml(tr('agent.personaCoder'))}</option>
              <option value="concise">${escHtml(tr('agent.personaConcise'))}</option>
              <option value="custom">${escHtml(tr('agent.personaCustom'))}</option>
            </select>
            <button type="button" class="btn sm" id="ag-cfg-edit-prompt">${escHtml(tr('agent.editPromptBtn'))}</button>
          </div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.memoryEnabledLabel'))}</span>
            <span class="set-sub">${escHtml(tr('agent.memorySubtitle'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="ag-cfg-memory" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.memoryRowLabel'))}</span><div class="sp"></div>
          <div class="set-ctl" style="gap:8px">
            <span class="set-val" id="ag-memory-stat">${escHtml(tr('agent.memoryEmpty'))}</span>
            <button type="button" class="btn sm" id="ag-cfg-view-memory">${escHtml(tr('agent.memoryViewEdit'))}</button>
          </div>
        </div>
      </div>

      <div class="set-sec">${escHtml(tr('agent.configBehaviorSection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.temperatureLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <div class="set-range-wrap">
              <span class="set-range-end">${escHtml(tr('agent.tempPrecise'))}</span>
              <input type="range" id="ag-cfg-temp" min="0" max="1.5" step="0.1" value="0.3" style="width:136px">
              <span class="set-range-end">${escHtml(tr('agent.tempCreative'))}</span>
            </div>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.streamingLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="ag-cfg-stream" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.autoAttachPageLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="ag-cfg-autoattach" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow link" id="ag-cfg-sc-row">
          <span class="set-lbl">${escHtml(tr('agent.wakeShortcutLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><kbd id="ag-cfg-sc-kbd">${escHtml(formatAccelDisplay(scVal))}</kbd><span class="chev">${svg('chevron-right', 15)}</span></div>
        </div>
      </div>
    </div>`;
  }

  function wirePanvoAgentSettings(main, body) {
    if (!main || !main.querySelector('#ag-settings-root')) return;
    let agentPresets = [];
    let personaDefaults = {};
    let liveModels = null;
    let lastAgentCfg = null;
    let lastMemoryText = '';

    const syncProviderSelect = (cfg) => {
      const pSel = main.querySelector('#ag-cfg-provider-sel');
      if (!pSel || !agentPresets.length) return;
      const activeId = cfg.provider || 'deepseek';
      const shortLabels = {
        deepseek: 'DeepSeek',
        openai: 'OpenAI',
        anthropic: 'Claude',
        gemini: 'Gemini',
        ollama: 'Ollama',
        custom: tr('agent.providerCustomShort'),
      };
      pSel.innerHTML = agentPresets.map(p => {
        const lbl = shortLabels[p.id] || p.label;
        return `<option value="${escHtml(p.id)}"${p.id === activeId ? ' selected' : ''}>${escHtml(lbl)}</option>`;
      }).join('');
      pSel.value = activeId;
      pSel._gsSync?.();
    };

    const syncModelSelect = (cfg) => {
      const mSel = main.querySelector('#ag-cfg-model-sel');
      const mIn = main.querySelector('#ag-cfg-model');
      if (!mSel || !mIn) return;
      const preset = agentPresets.find(x => x.id === (cfg.provider || 'deepseek'));
      const models = (Array.isArray(liveModels) && liveModels.length)
        ? liveModels
        : (Array.isArray(preset?.models) ? preset.models : []);
      const cur = cfg.model || '';
      const gsWrap = mSel.closest('.gselect');
      if (!models.length) {
        mSel.style.display = 'none';
        if (gsWrap) gsWrap.style.display = 'none';
        mIn.style.display = '';
        if (document.activeElement !== mIn) mIn.value = cur;
        return;
      }
      mSel.style.display = '';
      if (gsWrap) gsWrap.style.display = '';
      mSel.innerHTML = models.map(m => `<option value="${escHtml(m)}">${escHtml(m)}</option>`).join('')
        + `<option value="__custom__">${escHtml(tr('agent.modelCustomOption'))}</option>`;
      if (models.includes(cur)) {
        mSel.value = cur;
        mIn.style.display = 'none';
      } else {
        mSel.value = '__custom__';
        mIn.style.display = '';
      }
      if (document.activeElement !== mIn) mIn.value = cur;
      mSel._gsSync?.();
    };

    const loadLiveModels = async (cfg, override = null) => {
      const refBtn = main.querySelector('#ag-cfg-refresh-models');
      if (refBtn) refBtn.classList.add('spin');
      try {
        const r = await api.agentListModels?.(override).catch(() => null);
        if (!main.isConnected) return;
        liveModels = (r?.ok && Array.isArray(r.models) && r.models.length) ? r.models : null;
        syncModelSelect(cfg || lastAgentCfg || {});
      } finally {
        if (refBtn) refBtn.classList.remove('spin');
      }
    };

    const refreshMemoryUI = async () => {
      const r = await api.agentGetMemory?.().catch(() => null);
      if (!main.isConnected || !r?.ok) return;
      lastMemoryText = r.content || '';
      const stat = main.querySelector('#ag-memory-stat');
      const cnt = countMemoryItems(lastMemoryText);
      if (stat) stat.textContent = cnt ? tr('agent.memoryEntries', { count: cnt }) : tr('agent.memoryEmpty');
    };

    const syncAgentCfgUI = (cfg) => {
      if (!cfg) return;
      lastAgentCfg = cfg;
      const ready = Boolean(cfg.hasApiKey || cfg.keyRequired === false);
      const preset = agentPresets.find(x => x.id === cfg.provider);

      const heroAv = main.querySelector('#ag-hero-av');
      const heroName = main.querySelector('#ag-hero-name');
      const heroStatus = main.querySelector('#ag-hero-status');
      const avKind = cfg.assistantAvatar || 'robot';
      const isCustomImg = typeof avKind === 'string' && avKind.startsWith('data:image/');
      if (heroAv) {
        heroAv.innerHTML = isCustomImg
          ? `<img src="${escHtml(avKind)}" alt="avatar">`
          : (window.PanvoAgentUI?.avatarSvg?.(avKind) || window.PanvoAgentUI?.avatarSvg?.('robot') || '');
      }
      if (heroName) heroName.textContent = cfg.assistantName || 'Panvo AI';
      if (heroStatus) {
        const stTxt = ready
          ? tr('agent.statusConnected', { model: cfg.model || preset?.defaultModel || '' })
          : tr('agent.statusUnconfiguredShort');
        heroStatus.innerHTML = `<span class="ag-inline-dot${ready ? ' ok' : ''}"></span>${escHtml(stTxt)}`;
      }

      syncProviderSelect(cfg);
      syncModelSelect(cfg);

      const urlRow = main.querySelector('#ag-cfg-baseurl-row');
      const uIn = main.querySelector('#ag-cfg-baseurl');
      const resetUrlBtn = main.querySelector('#ag-cfg-reseturl');
      const showUrlRow = cfg.provider === 'custom' || cfg.provider === 'ollama' || (preset?.baseUrl && cfg.baseUrl && cfg.baseUrl !== preset.baseUrl);
      if (urlRow) urlRow.style.display = showUrlRow ? '' : 'none';
      if (uIn && document.activeElement !== uIn) uIn.value = cfg.baseUrl || '';
      if (resetUrlBtn) resetUrlBtn.style.display = preset?.baseUrl ? '' : 'none';

      const keyRow = main.querySelector('#ag-cfg-apikey-row');
      const kh = main.querySelector('#ag-cfg-keyhint');
      const keyIn = main.querySelector('#ag-cfg-apikey');
      const saveKeyBtn = main.querySelector('#ag-cfg-savekey');
      const editKeyBtn = main.querySelector('#ag-cfg-editkey');
      const clrBtn = main.querySelector('#ag-cfg-clearkey');
      const hasKey = Boolean(cfg.hasApiKey);
      if (keyRow) keyRow.style.display = cfg.keyRequired === false ? 'none' : '';
      if (kh) kh.textContent = hasKey ? tr('agent.apiKeySavedHint', { hint: cfg.keyHint || '***' }) : tr('agent.apiKeyStatusUnset');
      if (keyIn) keyIn.style.display = hasKey ? 'none' : '';
      if (saveKeyBtn) saveKeyBtn.style.display = hasKey ? 'none' : '';
      if (editKeyBtn) editKeyBtn.style.display = hasKey ? '' : 'none';
      if (clrBtn) clrBtn.style.display = hasKey ? '' : 'none';

      const personaSel = main.querySelector('#ag-cfg-persona-sel');
      if (personaSel) {
        const hasCustomPrompt = Boolean((cfg.customSystemPrompt || '').trim());
        personaSel.value = hasCustomPrompt ? 'custom' : (cfg.personaPreset || 'balanced');
        personaSel._gsSync?.();
      }

      const memSw = main.querySelector('#ag-cfg-memory');
      const streamSw = main.querySelector('#ag-cfg-stream');
      const autoSw = main.querySelector('#ag-cfg-autoattach');
      const tRng = main.querySelector('#ag-cfg-temp');
      if (memSw) {
        const on = cfg.memoryEnabled !== false;
        memSw.classList.toggle('on', on);
        memSw.setAttribute('aria-checked', String(on));
      }
      if (streamSw) {
        const on = cfg.streamingEffect !== false;
        streamSw.classList.toggle('on', on);
        streamSw.setAttribute('aria-checked', String(on));
      }
      if (autoSw) {
        const on = Boolean(cfg.autoAttachPage);
        autoSw.classList.toggle('on', on);
        autoSw.setAttribute('aria-checked', String(on));
      }
      if (tRng) tRng.value = String(cfg.temperature ?? 0.3);
    };

    const saveAgentPatch = async (patch, silent = false) => {
      const r = await api.agentSaveConfig?.(patch).catch(() => null);
      if (r?.ok && r.config) {
        syncAgentCfgUI(r.config);
        window.panvoAgentSidebar?.refreshConfig?.();
        if (!silent && typeof toast === 'function') toast(tr('agent.savedToast'));
      } else if (r && !r.ok && typeof toast === 'function') {
        toast(r.error || tr('settings.actions.saveFailed'));
      }
      return r;
    };

    const openPromptSheet = () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const pid = lastAgentCfg?.personaPreset || 'balanced';
      const defText = personaDefaults[pid] || '';
      const curText = (lastAgentCfg?.customSystemPrompt || '').trim() || defText;
      window.openSettingsSheet({
        title: tr('agent.promptSheetTitle'),
        bodyHtml: `
          <textarea id="sheet-sysprompt" placeholder="${escHtml(tr('agent.customPromptPlaceholder'))}">${escHtml(curText)}</textarea>
          <div class="set-sheet-foot">
            <button type="button" class="btn ghost sm" id="sheet-prompt-reset">${escHtml(tr('agent.resetDefault'))}</button>
            <button type="button" class="btn pri sm" id="sheet-prompt-save">${escHtml(tr('common.save'))}</button>
          </div>`,
        onMount: (sheetEl, close) => {
          const ta = sheetEl.querySelector('#sheet-sysprompt');
          sheetEl.querySelector('#sheet-prompt-reset')?.addEventListener('click', async () => {
            if (ta) ta.value = defText;
            await saveAgentPatch({ customSystemPrompt: '' });
            close();
          });
          sheetEl.querySelector('#sheet-prompt-save')?.addEventListener('click', async () => {
            const val = String(ta?.value || '').trim();
            await saveAgentPatch({ customSystemPrompt: val === defText ? '' : val });
            close();
          });
          setTimeout(() => ta?.focus(), 60);
        },
      });
    };

    const openMemorySheet = async () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      await refreshMemoryUI();
      window.openSettingsSheet({
        title: tr('agent.memoryRowLabel'),
        bodyHtml: `
          <textarea id="sheet-memory-text" placeholder="${escHtml(tr('agent.memoryPlaceholder'))}">${escHtml(lastMemoryText)}</textarea>
          <div class="set-sheet-foot">
            <button type="button" class="btn danger sm" id="sheet-mem-clear">${escHtml(tr('agent.clearMemoryBtn'))}</button>
            <button type="button" class="btn pri sm" id="sheet-mem-save">${escHtml(tr('agent.saveMemoryBtn'))}</button>
          </div>`,
        onMount: (sheetEl, close) => {
          const ta = sheetEl.querySelector('#sheet-memory-text');
          sheetEl.querySelector('#sheet-mem-clear')?.addEventListener('click', async () => {
            const r = await api.agentClearMemory?.().catch(() => null);
            if (r?.ok) {
              if (ta) ta.value = '';
              await refreshMemoryUI();
              if (typeof toast === 'function') toast(tr('agent.memoryClearedToast'));
              close();
            }
          });
          sheetEl.querySelector('#sheet-mem-save')?.addEventListener('click', async () => {
            const txt = ta?.value || '';
            const r = await api.agentSaveMemory?.(txt).catch(() => null);
            if (r?.ok) {
              await refreshMemoryUI();
              if (typeof toast === 'function') toast(tr('agent.memorySavedToast'));
              close();
            }
          });
          setTimeout(() => ta?.focus(), 60);
        },
      });
    };

    const openProfileSheet = () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const avKind = lastAgentCfg?.assistantAvatar || 'robot';
      const isCustomImg = typeof avKind === 'string' && avKind.startsWith('data:image/');
      const avSvg = (k) => window.PanvoAgentUI?.avatarSvg?.(k) || '';
      window.openSettingsSheet({
        title: tr('agent.profileSheetTitle'),
        bodyHtml: `
          <div style="display:flex;flex-direction:column;gap:12px">
            <div>
              <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${escHtml(tr('agent.assistantNameLabel'))}</div>
              <input class="set-in" id="sheet-ag-name" maxlength="24" value="${escHtml(lastAgentCfg?.assistantName || 'Panvo AI')}" style="width:100%">
            </div>
            <div>
              <div style="font-size:12px;color:var(--muted);margin-bottom:6px">${escHtml(tr('agent.assistantAvatarLabel'))}</div>
              <div class="ag-avatar-picker" style="display:flex;gap:10px">
                <button type="button" class="ag-av-choice${!isCustomImg ? ' active' : ''}" id="sheet-av-robot">
                  <span class="ag-av-thumb">${avSvg('robot')}</span>
                  <span>${escHtml(tr('agent.defaultRobotAvatar'))}</span>
                </button>
                <button type="button" class="ag-av-choice${isCustomImg ? ' active' : ''}" id="sheet-av-upload">
                  <span class="ag-av-thumb" id="sheet-av-thumb">${isCustomImg ? `<img class="ag-custom-av-img" src="${escHtml(avKind)}" alt="avatar">` : '+'}</span>
                  <span>${escHtml(tr('agent.uploadCustomAvatar'))}</span>
                </button>
                <input type="file" id="sheet-av-file" accept="image/*" style="display:none">
              </div>
            </div>
          </div>
          <div class="set-sheet-foot">
            <button type="button" class="btn pri sm" id="sheet-prof-save">${escHtml(tr('common.save'))}</button>
          </div>`,
        onMount: (sheetEl, close) => {
          const nIn = sheetEl.querySelector('#sheet-ag-name');
          const fileIn = sheetEl.querySelector('#sheet-av-file');
          let nextAvatar = avKind;
          sheetEl.querySelector('#sheet-av-robot')?.addEventListener('click', () => {
            nextAvatar = 'robot';
            sheetEl.querySelector('#sheet-av-robot')?.classList.add('active');
            sheetEl.querySelector('#sheet-av-upload')?.classList.remove('active');
          });
          sheetEl.querySelector('#sheet-av-upload')?.addEventListener('click', () => fileIn?.click());
          fileIn?.addEventListener('change', () => {
            const f = fileIn.files?.[0];
            if (!f) return;
            const reader = new FileReader();
            reader.onload = () => {
              const img = new Image();
              img.onload = () => {
                const sz = 128;
                const cv = document.createElement('canvas');
                cv.width = sz;
                cv.height = sz;
                const c2 = cv.getContext('2d');
                const minSide = Math.min(img.width, img.height);
                c2.drawImage(img, (img.width - minSide) / 2, (img.height - minSide) / 2, minSide, minSide, 0, 0, sz, sz);
                nextAvatar = cv.toDataURL('image/jpeg', 0.86);
                const thumb = sheetEl.querySelector('#sheet-av-thumb');
                if (thumb) thumb.innerHTML = `<img class="ag-custom-av-img" src="${escHtml(nextAvatar)}" alt="avatar">`;
                sheetEl.querySelector('#sheet-av-robot')?.classList.remove('active');
                sheetEl.querySelector('#sheet-av-upload')?.classList.add('active');
              };
              img.src = String(reader.result || '');
            };
            reader.readAsDataURL(f);
            fileIn.value = '';
          });
          sheetEl.querySelector('#sheet-prof-save')?.addEventListener('click', async () => {
            const nextName = String(nIn?.value || '').trim() || 'Panvo AI';
            await saveAgentPatch({ assistantName: nextName, assistantAvatar: nextAvatar });
            close();
          });
          setTimeout(() => nIn?.focus(), 60);
        },
      });
    };

    const openShortcutSheet = () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const curVal = (store?.settings?.shortcuts && store.settings.shortcuts['toggle-ai-agent']) || 'Shift+CmdOrCtrl+A';
      let onKey = null;
      window.openSettingsSheet({
        title: tr('agent.shortcutSheetTitle'),
        bodyHtml: `
          <div style="text-align:center;padding:18px 8px">
            <kbd id="sheet-sc-preview" style="font-size:18px;padding:8px 18px;border-radius:10px;background:var(--fill);border:1px solid var(--line)">${escHtml(formatAccelDisplay(curVal))}</kbd>
            <div style="margin-top:12px;font-size:12px;color:var(--muted)">${escHtml(tr('agent.shortcutSheetHint'))}</div>
          </div>
          <div class="set-sheet-foot">
            <button type="button" class="btn ghost sm" id="sheet-sc-reset">${escHtml(tr('agent.resetDefault'))}</button>
            <button type="button" class="btn sm" id="sheet-sc-close">${escHtml(tr('common.close'))}</button>
          </div>`,
        onMount: (sheetEl, close) => {
          const prevEl = sheetEl.querySelector('#sheet-sc-preview');
          const kbdEl = main.querySelector('#ag-cfg-sc-kbd');
          onKey = (e) => {
            if (!sheetEl.isConnected) {
              window.removeEventListener('keydown', onKey, true);
              return;
            }
            if (e.key === 'Escape') {
              e.preventDefault();
              e.stopPropagation();
              close();
              return;
            }
            const accel = typeof eventToAccel === 'function' ? eventToAccel(e) : null;
            if (!accel) return;
            e.preventDefault();
            e.stopPropagation();
            const curMap = Object.assign({}, store?.settings?.shortcuts || {});
            const occ = typeof checkShortcutOccupancy === 'function' ? checkShortcutOccupancy('toggle-ai-agent', accel, curMap) : null;
            if (occ) {
              if (typeof toast === 'function') toast(tr('settings.actions.cannotBindShortcut', { accel: formatAccelDisplay(accel), reason: occ.reason }));
              return;
            }
            curMap['toggle-ai-agent'] = accel;
            store.settings.shortcuts = curMap;
            if (typeof save === 'function') save();
            const disp = formatAccelDisplay(accel);
            if (prevEl) prevEl.textContent = disp;
            if (kbdEl) kbdEl.textContent = disp;
            if (typeof toast === 'function') toast(tr('settings.actions.shortcutUpdated', { accel: disp }));
            close();
          };
          window.addEventListener('keydown', onKey, true);
          sheetEl.querySelector('#sheet-sc-reset')?.addEventListener('click', () => {
            const def = 'Shift+CmdOrCtrl+A';
            store.settings.shortcuts = Object.assign({}, store.settings.shortcuts || {}, { 'toggle-ai-agent': def });
            if (typeof save === 'function') save();
            const disp = formatAccelDisplay(def);
            if (kbdEl) kbdEl.textContent = disp;
            if (typeof toast === 'function') toast(tr('settings.actions.shortcutUpdated', { accel: disp }));
            close();
          });
          sheetEl.querySelector('#sheet-sc-close')?.addEventListener('click', close);
        },
        onClose: () => {
          if (onKey) window.removeEventListener('keydown', onKey, true);
        },
      });
    };

    api.agentGetConfig?.().then(r => {
      if (!main.isConnected || !r?.ok) return;
      agentPresets = Array.isArray(r.presets) ? r.presets : [];
      personaDefaults = r.personaDefaults && typeof r.personaDefaults === 'object' ? r.personaDefaults : {};
      syncAgentCfgUI(r.config);
      if (r.config && (r.config.hasApiKey || r.config.keyRequired === false)) {
        loadLiveModels(r.config);
      }
      refreshMemoryUI();
    }).catch(() => {});

    main.querySelector('#ag-avatar-trigger')?.addEventListener('click', openProfileSheet);
    main.querySelector('#ag-profile-edit-btn')?.addEventListener('click', openProfileSheet);
    main.querySelector('#ag-hero-open')?.addEventListener('click', () => {
      window.panvoAgentSidebar?.open?.();
    });

    const pSel = main.querySelector('#ag-cfg-provider-sel');
    if (pSel) {
      pSel.onchange = async () => {
        const id = pSel.value;
        const preset = agentPresets.find(x => x.id === id);
        const patch = { provider: id };
        if (preset?.baseUrl) patch.baseUrl = preset.baseUrl;
        else if (id === 'custom') patch.baseUrl = '';
        if (preset?.defaultModel) patch.model = preset.defaultModel;
        liveModels = null;
        const saved = await saveAgentPatch(patch, true);
        if (saved?.ok && saved.config && (saved.config.hasApiKey || saved.config.keyRequired === false)) {
          loadLiveModels(saved.config);
        }
      };
    }

    const agBase = main.querySelector('#ag-cfg-baseurl');
    if (agBase) {
      agBase.onchange = async () => {
        liveModels = null;
        const saved = await saveAgentPatch({ baseUrl: agBase.value.trim() });
        if (saved?.ok && saved.config) loadLiveModels(saved.config);
      };
    }
    main.querySelector('#ag-cfg-reseturl')?.addEventListener('click', async () => {
      const preset = agentPresets.find(x => x.id === lastAgentCfg?.provider);
      if (!preset?.baseUrl) return;
      liveModels = null;
      const saved = await saveAgentPatch({ baseUrl: preset.baseUrl });
      if (saved?.ok && saved.config) loadLiveModels(saved.config);
    });

    main.querySelector('#ag-cfg-refresh-models')?.addEventListener('click', () => {
      const keyIn = main.querySelector('#ag-cfg-apikey');
      loadLiveModels(lastAgentCfg, {
        provider: lastAgentCfg?.provider,
        baseUrl: agBase?.value.trim(),
        apiKey: (keyIn?.value || '').trim() || undefined,
      });
    });

    const agModelSel = main.querySelector('#ag-cfg-model-sel');
    const agModel = main.querySelector('#ag-cfg-model');
    if (agModelSel) {
      agModelSel.onchange = () => {
        if (agModelSel.value === '__custom__') {
          if (agModel) { agModel.style.display = ''; agModel.focus(); }
          return;
        }
        if (agModel) { agModel.style.display = 'none'; agModel.value = agModelSel.value; }
        saveAgentPatch({ model: agModelSel.value }, true);
      };
    }
    if (agModel) agModel.onchange = () => saveAgentPatch({ model: agModel.value.trim() }, true);

    main.querySelector('#ag-cfg-savekey')?.addEventListener('click', async () => {
      const keyIn = main.querySelector('#ag-cfg-apikey');
      const rawKey = (keyIn?.value || '').trim();
      if (!rawKey) { if (typeof toast === 'function') toast(tr('agent.apiKeyPlaceholder')); return; }
      const r = await saveAgentPatch({
        provider: lastAgentCfg?.provider,
        baseUrl: agBase?.value.trim() || lastAgentCfg?.baseUrl,
        model: agModel?.value.trim() || lastAgentCfg?.model,
        apiKey: rawKey,
      });
      if (r?.ok) {
        if (keyIn) keyIn.value = '';
        if (r.config) loadLiveModels(r.config);
      }
    });

    main.querySelector('#ag-cfg-editkey')?.addEventListener('click', () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const hintLine = lastAgentCfg?.keyHint ? tr('agent.apiKeySavedHint', { hint: lastAgentCfg.keyHint }) : '';
      window.openSettingsSheet({
        title: tr('agent.apiKeySheetTitle'),
        bodyHtml: `
          ${hintLine ? `<div style="font-size:12px;color:var(--muted);margin-bottom:8px">${escHtml(hintLine)}</div>` : ''}
          <input class="set-in" id="sheet-ag-apikey" type="password" autocomplete="off" placeholder="${escHtml(tr('agent.apiKeyPlaceholder'))}" style="width:100%;box-sizing:border-box">
        `,
        footHtml: `
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
          <button type="button" class="btn pri sm" id="sheet-ag-apikey-save">${escHtml(tr('common.save'))}</button>
        `,
        onMount: (box, close) => {
          const inp = box.querySelector('#sheet-ag-apikey');
          setTimeout(() => inp?.focus(), 30);
          box.querySelector('#sheet-ag-apikey-save')?.addEventListener('click', async () => {
            const rawKey = (inp?.value || '').trim();
            if (!rawKey) { if (typeof toast === 'function') toast(tr('agent.apiKeyPlaceholder')); return; }
            const r = await saveAgentPatch({
              provider: lastAgentCfg?.provider,
              baseUrl: agBase?.value.trim() || lastAgentCfg?.baseUrl,
              model: agModel?.value.trim() || lastAgentCfg?.model,
              apiKey: rawKey,
            });
            if (r?.ok) {
              if (r.config) loadLiveModels(r.config);
              close();
            }
          });
        },
      });
    });

    main.querySelector('#ag-cfg-clearkey')?.addEventListener('click', async () => {
      const r = await api.agentClearKey?.().catch(() => null);
      if (r?.ok && r.config) {
        syncAgentCfgUI(r.config);
        window.panvoAgentSidebar?.refreshConfig?.();
        if (typeof toast === 'function') toast(tr('agent.keyClearedToast'));
      }
    });

    main.querySelector('#ag-cfg-testbtn')?.addEventListener('click', async () => {
      const resEl = main.querySelector('#ag-cfg-testres');
      const keyIn = main.querySelector('#ag-cfg-apikey');
      const testBtn = main.querySelector('#ag-cfg-testbtn');
      if (testBtn) testBtn.disabled = true;
      if (resEl) { resEl.style.color = ''; resEl.textContent = tr('agent.testingConnection'); }
      const override = {
        provider: lastAgentCfg?.provider,
        baseUrl: agBase?.value.trim() || lastAgentCfg?.baseUrl,
        model: agModel?.value.trim() || lastAgentCfg?.model,
      };
      if (keyIn?.value.trim()) override.apiKey = keyIn.value.trim();
      const r = await api.agentTestConnection?.(override).catch(err => ({ ok: false, error: err?.message || 'Network error' }));
      if (testBtn) testBtn.disabled = false;
      if (r?.ok) {
        const msg = tr('agent.testSuccess', { ms: r.latencyMs || 0, model: r.model || '' });
        if (resEl) { resEl.style.color = '#16a34a'; resEl.textContent = msg; }
        if (typeof toast === 'function') toast(msg);
      } else {
        const msg = tr('agent.testFailed', { error: r?.error || 'Unknown error' });
        if (resEl) { resEl.style.color = '#ef4444'; resEl.textContent = msg; }
        if (typeof toast === 'function') toast(msg);
      }
    });

    const personaSel = main.querySelector('#ag-cfg-persona-sel');
    if (personaSel) {
      personaSel.onchange = () => {
        if (personaSel.value === 'custom') {
          openPromptSheet();
          return;
        }
        saveAgentPatch({ personaPreset: personaSel.value, customSystemPrompt: '' }, true);
      };
    }
    main.querySelector('#ag-cfg-edit-prompt')?.addEventListener('click', openPromptSheet);

    main.querySelector('#ag-cfg-memory')?.addEventListener('click', () => {
      saveAgentPatch({ memoryEnabled: !(lastAgentCfg?.memoryEnabled !== false) }, true);
    });
    main.querySelector('#ag-cfg-view-memory')?.addEventListener('click', openMemorySheet);

    const agTemp = main.querySelector('#ag-cfg-temp');
    if (agTemp) {
      agTemp.onchange = () => saveAgentPatch({ temperature: Number(agTemp.value) }, true);
    }

    main.querySelector('#ag-cfg-stream')?.addEventListener('click', () => {
      saveAgentPatch({ streamingEffect: !(lastAgentCfg?.streamingEffect !== false) }, true);
    });
    main.querySelector('#ag-cfg-autoattach')?.addEventListener('click', () => {
      saveAgentPatch({ autoAttachPage: !lastAgentCfg?.autoAttachPage }, true);
    });
    main.querySelector('#ag-cfg-sc-row')?.addEventListener('click', openShortcutSheet);
  }

  window.panvoAgentSettingsState = {
    getView: () => 'main',
    getProvider: () => '',
    setState: () => {},
  };
  window.renderPanvoAgentInline = renderPanvoAgentInline;
  window.renderPanvoAgentSettings = renderPanvoAgentInline;
  window.wirePanvoAgentSettings = wirePanvoAgentSettings;
})();
