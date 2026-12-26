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
            <button type="button" class="btn danger sm" id="ag-cfg-clearkey" style="display:none">${escHtml(tr('agent.resetApiKeyBtn'))}</button>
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
        <div class="setrow" id="ag-cfg-test-row">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.testConnection'))}</span>
            <span class="set-sub ag-test-res" id="ag-cfg-testres"></span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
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

      <div class="set-sec">${escHtml(tr('agent.skillsSection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.skillsInstalledLabel'))}</span>
            <span class="set-sub" id="ag-skills-stat">${escHtml(tr('agent.skillsEmpty'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl" style="gap:6px">
            <button type="button" class="btn sm" id="ag-skill-new">${escHtml(tr('agent.skillNewBtn'))}</button>
            <button type="button" class="btn pri sm" id="ag-skill-import">${escHtml(tr('agent.skillImportBtn'))}</button>
          </div>
        </div>
        <div id="ag-skills-list"></div>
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
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.voiceAutoSpeakLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="ag-cfg-voice-speak" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.voiceAutoSendLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="ag-cfg-voice-autosend" role="switch" aria-checked="true"><i></i></div></div>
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
    let skillOpBusy = false;
    const expandedSkillGroups = new Set();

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

    const getSkillGroupKey = (sk) => {
      const src = String(sk?.source || '').trim();
      const colonIdx = src.indexOf(':');
      if (colonIdx > 0) {
        const prefix = src.slice(0, colonIdx).trim();
        if (prefix && prefix !== 'http' && prefix !== 'https') return prefix;
      }
      return '';
    };

    const formatSkillSourceLabel = (rawSource) => {
      const src = String(rawSource || '').trim();
      if (!src || src === 'manual') return tr('agent.skillSourceManual');
      if (src === 'chat') return tr('agent.skillSourceChat');
      if (src === 'local') return tr('agent.skillSourceLocal');
      return src;
    };

    const renderSingleSkillRow = (sk, indented = false) => {
      const on = sk.enabled !== false;
      const sub = sk.description || (!indented ? formatSkillSourceLabel(sk.source) : '') || '';
      const rowStyle = indented ? ' style="padding-left:22px"' : '';
      return `<div class="setrow" data-skill-row="${escHtml(sk.id)}"${rowStyle}>
        <div class="set-lbl-col" style="min-width:0;flex:1">
          <span class="set-lbl">${escHtml(sk.name)}</span>
          ${sub ? `<span class="set-sub" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(sub)}</span>` : ''}
        </div>
        <div class="sp"></div>
        <div class="set-ctl" style="gap:8px">
          <div class="gswitch${on ? ' on' : ''}" data-skill-toggle="${escHtml(sk.id)}" role="switch" aria-checked="${String(on)}"><i></i></div>
          <button type="button" class="btn danger sm" data-skill-del="${escHtml(sk.id)}">${escHtml(tr('agent.skillDeleteBtn'))}</button>
        </div>
      </div>`;
    };

    const refreshSkillsUI = async () => {
      const r = await api.agentListSkills?.().catch(() => null);
      if (!main.isConnected || !r?.ok) return;
      const list = Array.isArray(r.skills) ? r.skills : [];
      const stat = main.querySelector('#ag-skills-stat');
      if (stat) {
        const enabledCnt = list.filter(x => x && x.enabled !== false).length;
        stat.textContent = list.length
          ? tr('agent.skillsCount', { total: list.length, enabled: enabledCnt })
          : tr('agent.skillsEmpty');
      }
      const box = main.querySelector('#ag-skills-list');
      if (!box) return;
      if (!list.length) {
        box.innerHTML = '';
        return;
      }

      // Group skills sharing the same repo/archive source prefix (when >= 2 skills)
      const groupMap = new Map();
      const order = [];
      for (const sk of list) {
        const key = getSkillGroupKey(sk);
        if (key) {
          if (!groupMap.has(key)) {
            const grp = { type: 'group', key, items: [] };
            groupMap.set(key, grp);
            order.push(grp);
          }
          groupMap.get(key).items.push(sk);
        } else {
          order.push({ type: 'single', skill: sk });
        }
      }

      box.innerHTML = order.map(entry => {
        if (entry.type === 'single') return renderSingleSkillRow(entry.skill, false);
        if (entry.items.length === 1) return renderSingleSkillRow(entry.items[0], false);
        const grp = entry;
        const isOpen = expandedSkillGroups.has(grp.key);
        const enabledCnt = grp.items.filter(x => x && x.enabled !== false).length;
        const anyOn = enabledCnt > 0;
        const chevStyle = `display:inline-flex;transition:transform .18s ease;transform:rotate(${isOpen ? '90' : '0'}deg)`;
        const childrenHtml = isOpen
          ? `<div class="ag-skill-group-body" style="max-height:320px;overflow-y:auto;border-top:1px solid var(--line);background:var(--fill-subtle,rgba(128,128,128,.04))">${grp.items.map(sk => renderSingleSkillRow(sk, true)).join('')}</div>`
          : '';
        return `<div class="ag-skill-group" data-skill-group="${escHtml(grp.key)}">
          <div class="setrow link" data-skill-group-header="${escHtml(grp.key)}" style="cursor:pointer">
            <div class="set-lbl-col" style="min-width:0;flex:1">
              <span class="set-lbl" style="white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(grp.key)}</span>
              <span class="set-sub">${escHtml(tr('agent.skillGroupSummary', { total: grp.items.length, enabled: enabledCnt }))}</span>
            </div>
            <div class="sp"></div>
            <div class="set-ctl" style="gap:8px">
              <div class="gswitch${anyOn ? ' on' : ''}" data-skill-group-toggle="${escHtml(grp.key)}" role="switch" aria-checked="${String(anyOn)}"><i></i></div>
              <button type="button" class="btn danger sm" data-skill-group-del="${escHtml(grp.key)}">${escHtml(tr('agent.skillDeleteBtn'))}</button>
              <span class="chev" style="${chevStyle}">${svg('chevron-right', 15)}</span>
            </div>
          </div>
          ${childrenHtml}
        </div>`;
      }).join('');

      box.querySelectorAll('[data-skill-group-header]').forEach(hdr => {
        hdr.addEventListener('click', (e) => {
          if (e.target.closest('[data-skill-group-toggle], [data-skill-group-del]')) return;
          const key = hdr.getAttribute('data-skill-group-header');
          if (!key) return;
          if (expandedSkillGroups.has(key)) expandedSkillGroups.delete(key);
          else expandedSkillGroups.add(key);
          refreshSkillsUI();
        });
      });

      box.querySelectorAll('[data-skill-group-toggle]').forEach(sw => {
        sw.addEventListener('click', async (e) => {
          e.stopPropagation();
          if (skillOpBusy) return;
          const key = sw.getAttribute('data-skill-group-toggle');
          const grp = groupMap.get(key);
          if (!grp) return;
          const nextOn = !sw.classList.contains('on');
          skillOpBusy = true;
          try {
            const ids = grp.items.map(sk => sk.id).filter(Boolean);
            await api.agentToggleSkill?.(ids, nextOn).catch(() => null);
            await refreshSkillsUI();
          } finally {
            skillOpBusy = false;
          }
        });
      });

      box.querySelectorAll('[data-skill-group-del]').forEach(btn => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          if (skillOpBusy) return;
          const key = btn.getAttribute('data-skill-group-del');
          const grp = groupMap.get(key);
          if (!grp) return;
          const doDelGroup = async () => {
            if (skillOpBusy) return;
            skillOpBusy = true;
            try {
              const ids = grp.items.map(sk => sk.id).filter(Boolean);
              const res = await api.agentDeleteSkill?.(ids).catch(() => null);
              const deleted = res?.ok ? (Number(res.count) || ids.length) : 0;
              expandedSkillGroups.delete(key);
              await refreshSkillsUI();
              if (deleted > 0 && typeof toast === 'function') {
                toast(tr('agent.skillGroupDeletedToast', { count: deleted }));
              }
            } finally {
              skillOpBusy = false;
            }
          };
          if (typeof window.openSettingsSheet !== 'function') {
            if (window.confirm(tr('agent.skillGroupDeleteConfirmDesc', { name: key, count: grp.items.length }))) doDelGroup();
            return;
          }
          window.openSettingsSheet({
            title: tr('agent.skillGroupDeleteConfirmTitle'),
            bodyHtml: `<div style="font-size:13px;line-height:1.6;color:var(--fg)">${escHtml(tr('agent.skillGroupDeleteConfirmDesc', { name: key, count: grp.items.length }))}</div>`,
            footHtml: `
              <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
              <button type="button" class="btn danger sm" id="sheet-skill-grp-del-confirm">${escHtml(tr('agent.skillDeleteBtn'))}</button>
            `,
            onMount: (sheetEl, close) => {
              sheetEl.querySelector('#sheet-skill-grp-del-confirm')?.addEventListener('click', async () => {
                await doDelGroup();
                close();
              });
            },
          });
        });
      });

      box.querySelectorAll('[data-skill-toggle]').forEach(sw => {
        sw.addEventListener('click', async () => {
          if (skillOpBusy) return;
          const id = sw.getAttribute('data-skill-toggle');
          const nextOn = !sw.classList.contains('on');
          skillOpBusy = true;
          try {
            const res = await api.agentToggleSkill?.(id, nextOn).catch(() => null);
            if (res?.ok) await refreshSkillsUI();
          } finally {
            skillOpBusy = false;
          }
        });
      });
      box.querySelectorAll('[data-skill-del]').forEach(btn => {
        btn.addEventListener('click', () => {
          if (skillOpBusy) return;
          const id = btn.getAttribute('data-skill-del');
          const target = list.find(x => x.id === id);
          const doDel = async () => {
            if (skillOpBusy) return;
            skillOpBusy = true;
            try {
              const res = await api.agentDeleteSkill?.(id).catch(() => null);
              if (res?.ok) {
                await refreshSkillsUI();
                if (typeof toast === 'function') toast(tr('agent.skillDeletedToast'));
              }
            } finally {
              skillOpBusy = false;
            }
          };
          if (typeof window.openSettingsSheet !== 'function') {
            if (window.confirm(tr('agent.skillDeleteConfirmDesc', { name: target?.name || '' }))) doDel();
            return;
          }
          window.openSettingsSheet({
            title: tr('agent.skillDeleteConfirmTitle'),
            bodyHtml: `<div style="font-size:13px;line-height:1.6;color:var(--fg)">${escHtml(tr('agent.skillDeleteConfirmDesc', { name: target?.name || '' }))}</div>`,
            footHtml: `
              <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
              <button type="button" class="btn danger sm" id="sheet-skill-del-confirm">${escHtml(tr('agent.skillDeleteBtn'))}</button>
            `,
            onMount: (sheetEl, close) => {
              sheetEl.querySelector('#sheet-skill-del-confirm')?.addEventListener('click', async () => {
                await doDel();
                close();
              });
            },
          });
        });
      });
    };

    const openNewSkillSheet = () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      window.openSettingsSheet({
        title: tr('agent.skillNewSheetTitle'),
        bodyHtml: `
          <div style="display:flex;flex-direction:column;gap:10px">
            <input class="set-in" id="sheet-skill-name" placeholder="${escHtml(tr('agent.skillNamePlaceholder'))}" style="width:100%;box-sizing:border-box">
            <input class="set-in" id="sheet-skill-desc" placeholder="${escHtml(tr('agent.skillDescPlaceholder'))}" style="width:100%;box-sizing:border-box">
            <textarea id="sheet-skill-body" placeholder="${escHtml(tr('agent.skillBodyPlaceholder'))}" style="min-height:180px"></textarea>
          </div>`,
        footHtml: `
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
          <button type="button" class="btn pri sm" id="sheet-skill-save">${escHtml(tr('agent.skillInstallBtn'))}</button>`,
        onMount: (sheetEl, close) => {
          const nameIn = sheetEl.querySelector('#sheet-skill-name');
          const descIn = sheetEl.querySelector('#sheet-skill-desc');
          const bodyIn = sheetEl.querySelector('#sheet-skill-body');
          sheetEl.querySelector('#sheet-skill-save')?.addEventListener('click', async () => {
            const content = String(bodyIn?.value || '').trim();
            const name = String(nameIn?.value || '').trim();
            const description = String(descIn?.value || '').trim();
            const res = await api.agentInstallSkillText?.({ name, description, content }).catch(() => null);
            if (res?.ok) {
              await refreshSkillsUI();
              if (typeof toast === 'function') toast(tr('agent.skillInstalledToast', { name: res.skill?.name || name }));
              close();
            } else if (typeof toast === 'function') {
              toast(res?.error || tr('settings.actions.saveFailed'));
            }
          });
          setTimeout(() => nameIn?.focus(), 40);
        },
      });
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
      if (heroAv) {
        const nextHeroKey = `${avKind}|${cfg.assistantAvatarPoster || ''}`;
        if (heroAv.dataset.avKey !== nextHeroKey) {
          heroAv.dataset.avKey = nextHeroKey;
          heroAv.innerHTML = window.PanvoAgentUI?.renderConfiguredAvatar?.(avKind, { poster: cfg.assistantAvatarPoster })
            || window.PanvoAgentUI?.avatarSvg?.('robot') || '';
        }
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
      const voiceSpeakSw = main.querySelector('#ag-cfg-voice-speak');
      const voiceAutoSendSw = main.querySelector('#ag-cfg-voice-autosend');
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
      if (voiceSpeakSw) {
        const on = Boolean(cfg.voiceAutoSpeak);
        voiceSpeakSw.classList.toggle('on', on);
        voiceSpeakSw.setAttribute('aria-checked', String(on));
      }
      if (voiceAutoSendSw) {
        const on = cfg.voiceAutoSend !== false;
        voiceAutoSendSw.classList.toggle('on', on);
        voiceAutoSendSw.setAttribute('aria-checked', String(on));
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
          <textarea id="sheet-sysprompt" placeholder="${escHtml(tr('agent.customPromptPlaceholder'))}">${escHtml(curText)}</textarea>`,
        footHtml: `
          <button type="button" class="btn ghost sm" id="sheet-prompt-reset">${escHtml(tr('agent.resetDefault'))}</button>
          <button type="button" class="btn pri sm" id="sheet-prompt-save">${escHtml(tr('common.save'))}</button>`,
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
          <textarea id="sheet-memory-text" placeholder="${escHtml(tr('agent.memoryPlaceholder'))}">${escHtml(lastMemoryText)}</textarea>`,
        footHtml: `
          <button type="button" class="btn danger sm" id="sheet-mem-clear">${escHtml(tr('agent.clearMemoryBtn'))}</button>
          <button type="button" class="btn pri sm" id="sheet-mem-save">${escHtml(tr('agent.saveMemoryBtn'))}</button>`,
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

    const captureCenterSquarePoster = (srcEl, width, height) => {
      try {
        const sz = 128;
        const cv = document.createElement('canvas');
        cv.width = sz;
        cv.height = sz;
        const c2 = cv.getContext('2d');
        const w = Number(width) || 0;
        const h = Number(height) || 0;
        if (!c2 || !w || !h) return '';
        const minSide = Math.min(w, h);
        c2.drawImage(srcEl, (w - minSide) / 2, (h - minSide) / 2, minSide, minSide, 0, 0, sz, sz);
        return cv.toDataURL('image/jpeg', 0.86);
      } catch {
        return '';
      }
    };

    const extractVideoPoster = (blobUrl) => new Promise((resolve) => {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      let done = false;
      const finish = (val) => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        try { vid.pause(); vid.removeAttribute('src'); vid.load(); } catch {}
        resolve(val || '');
      };
      const timer = setTimeout(() => finish(''), 2500);
      vid.addEventListener('loadeddata', () => {
        const poster = captureCenterSquarePoster(vid, vid.videoWidth, vid.videoHeight);
        finish(poster);
      }, { once: true });
      vid.addEventListener('error', () => finish(''), { once: true });
      vid.src = blobUrl;
    });

    const extractImagePoster = (blobUrl) => new Promise((resolve) => {
      const img = new Image();
      img.onload = () => resolve(captureCenterSquarePoster(img, img.naturalWidth || img.width, img.naturalHeight || img.height));
      img.onerror = () => resolve('');
      img.src = blobUrl;
    });

    const openProfileSheet = () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const avKind = lastAgentCfg?.assistantAvatar || 'robot';
      const avPoster = lastAgentCfg?.assistantAvatarPoster || '';
      const isCustomAv = Boolean(window.PanvoAgentUI?.isCustomAvatarUrl?.(avKind));
      const avSvg = (k, opts) => window.PanvoAgentUI?.avatarSvg?.(k, opts) || '';
      const plusSvg = '<svg class="ag-av-plus-svg" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="M8 3.2v9.6M3.2 8h9.6"/></svg>';
      let previewBlobUrl = '';
      const revokePreview = () => {
        if (previewBlobUrl) {
          try { URL.revokeObjectURL(previewBlobUrl); } catch {}
          previewBlobUrl = '';
        }
      };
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
                <button type="button" class="ag-av-choice${!isCustomAv ? ' active' : ''}" id="sheet-av-robot">
                  <span class="ag-av-thumb">${avSvg('robot')}</span>
                  <span>${escHtml(tr('agent.defaultRobotAvatar'))}</span>
                </button>
                <button type="button" class="ag-av-choice${isCustomAv ? ' active' : ''}" id="sheet-av-upload">
                  <span class="ag-av-thumb" id="sheet-av-thumb">${isCustomAv ? avSvg(avKind, { poster: avPoster }) : plusSvg}</span>
                  <span>${escHtml(tr('agent.uploadCustomAvatar'))}</span>
                </button>
                <input type="file" id="sheet-av-file" accept="image/*,video/mp4,video/webm,video/quicktime" style="display:none">
              </div>
            </div>
          </div>`,
        footHtml: `
          <button type="button" class="btn pri sm" id="sheet-prof-save">${escHtml(tr('common.save'))}</button>`,
        onMount: (sheetEl, close) => {
          const nIn = sheetEl.querySelector('#sheet-ag-name');
          const fileIn = sheetEl.querySelector('#sheet-av-file');
          let nextAvatar = avKind;
          let nextPoster = avPoster;
          let pendingMedia = null;
          sheetEl.querySelector('#sheet-av-robot')?.addEventListener('click', () => {
            nextAvatar = 'robot';
            nextPoster = '';
            pendingMedia = null;
            sheetEl.querySelector('#sheet-av-robot')?.classList.add('active');
            sheetEl.querySelector('#sheet-av-upload')?.classList.remove('active');
          });
          sheetEl.querySelector('#sheet-av-upload')?.addEventListener('click', () => fileIn?.click());
          fileIn?.addEventListener('change', async () => {
            const f = fileIn.files?.[0];
            fileIn.value = '';
            if (!f) return;
            const MAX_BYTES = 10 * 1024 * 1024;
            if (f.size > MAX_BYTES) {
              if (typeof toast === 'function') toast(tr('agent.avatarTooLarge'));
              return;
            }
            const nameExt = (String(f.name || '').split('.').pop() || '').toLowerCase();
            const mime = String(f.type || '').toLowerCase();
            const isVideo = mime.startsWith('video/') || ['mp4', 'webm', 'mov'].includes(nameExt);
            const isAnimatedImg = mime === 'image/gif' || mime === 'image/webp' || ['gif', 'webp'].includes(nameExt);
            const isImage = mime.startsWith('image/') || ['png', 'jpg', 'jpeg', 'gif', 'webp'].includes(nameExt);
            if (!isVideo && !isImage) {
              if (typeof toast === 'function') toast(tr('agent.avatarUnsupported'));
              return;
            }
            const thumb = sheetEl.querySelector('#sheet-av-thumb');
            if (isVideo || isAnimatedImg) {
              revokePreview();
              previewBlobUrl = URL.createObjectURL(f);
              const posterDataUrl = isVideo
                ? await extractVideoPoster(previewBlobUrl)
                : await extractImagePoster(previewBlobUrl);
              pendingMedia = { file: f, mimeType: mime, ext: nameExt, posterDataUrl };
              if (thumb) {
                thumb.innerHTML = isVideo
                  ? avSvg(`${previewBlobUrl}#video`, { poster: posterDataUrl })
                  : `<img class="ag-custom-av-img" src="${escHtml(previewBlobUrl)}" alt="avatar">`;
              }
              sheetEl.querySelector('#sheet-av-robot')?.classList.remove('active');
              sheetEl.querySelector('#sheet-av-upload')?.classList.add('active');
              return;
            }
            const reader = new FileReader();
            reader.onload = () => {
              const img = new Image();
              img.onload = () => {
                const dataUrl = captureCenterSquarePoster(img, img.width, img.height);
                if (!dataUrl) return;
                pendingMedia = null;
                nextAvatar = dataUrl;
                nextPoster = '';
                if (thumb) thumb.innerHTML = `<img class="ag-custom-av-img" src="${escHtml(nextAvatar)}" alt="avatar">`;
                sheetEl.querySelector('#sheet-av-robot')?.classList.remove('active');
                sheetEl.querySelector('#sheet-av-upload')?.classList.add('active');
              };
              img.src = String(reader.result || '');
            };
            reader.readAsDataURL(f);
          });
          sheetEl.querySelector('#sheet-prof-save')?.addEventListener('click', async () => {
            const saveBtn = sheetEl.querySelector('#sheet-prof-save');
            const nextName = String(nIn?.value || '').trim() || 'Panvo AI';
            if (pendingMedia) {
              if (saveBtn) saveBtn.disabled = true;
              try {
                const bytes = new Uint8Array(await pendingMedia.file.arrayBuffer());
                const savedMedia = await api.agentSaveAvatarMedia?.({
                  bytes,
                  mimeType: pendingMedia.mimeType,
                  ext: pendingMedia.ext,
                  posterDataUrl: pendingMedia.posterDataUrl,
                });
                if (!savedMedia?.ok || !savedMedia.avatarUrl) {
                  const msg = savedMedia?.errorCode === 'too_large'
                    ? tr('agent.avatarTooLarge')
                    : (savedMedia?.errorCode === 'unsupported' ? tr('agent.avatarUnsupported') : (savedMedia?.error || tr('settings.actions.saveFailed')));
                  if (typeof toast === 'function') toast(msg);
                  if (saveBtn) saveBtn.disabled = false;
                  return;
                }
                nextAvatar = savedMedia.avatarUrl;
                nextPoster = savedMedia.posterDataUrl || '';
              } catch (err) {
                if (typeof toast === 'function') toast(err?.message || tr('settings.actions.saveFailed'));
                if (saveBtn) saveBtn.disabled = false;
                return;
              }
            }
            await saveAgentPatch({ assistantName: nextName, assistantAvatar: nextAvatar, assistantAvatarPoster: nextPoster });
            revokePreview();
            close();
          });
          setTimeout(() => nIn?.focus(), 60);
        },
        onClose: revokePreview,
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
          </div>`,
        footHtml: `
          <button type="button" class="btn ghost sm" id="sheet-sc-reset">${escHtml(tr('agent.resetDefault'))}</button>
          <button type="button" class="btn sm" id="sheet-sc-close">${escHtml(tr('common.close'))}</button>`,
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
      refreshSkillsUI();
    }).catch(() => {});

    if (window._panvoAgSettingsCfgUnsub) {
      try { window._panvoAgSettingsCfgUnsub(); } catch {}
      window._panvoAgSettingsCfgUnsub = null;
    }
    if (typeof api.onAgentConfigUpdated === 'function') {
      const offCfg = api.onAgentConfigUpdated(() => {
        if (!main.isConnected) {
          offCfg?.();
          if (window._panvoAgSettingsCfgUnsub === offCfg) window._panvoAgSettingsCfgUnsub = null;
          return;
        }
        refreshSkillsUI();
      });
      window._panvoAgSettingsCfgUnsub = offCfg;
    }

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

    main.querySelector('#ag-cfg-clearkey')?.addEventListener('click', () => {
      const doClear = async () => {
        const r = await api.agentClearKey?.().catch(() => null);
        if (r?.ok && r.config) {
          syncAgentCfgUI(r.config);
          window.panvoAgentSidebar?.refreshConfig?.();
          if (typeof toast === 'function') toast(tr('agent.keyClearedToast'));
        }
      };
      if (typeof window.openSettingsSheet !== 'function') {
        if (window.confirm(tr('agent.resetApiKeyConfirmDesc'))) doClear();
        return;
      }
      window.openSettingsSheet({
        title: tr('agent.resetApiKeyConfirmTitle'),
        bodyHtml: `<div style="font-size:13px;line-height:1.6;color:var(--fg)">${escHtml(tr('agent.resetApiKeyConfirmDesc'))}</div>`,
        footHtml: `
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
          <button type="button" class="btn danger sm" id="sheet-ag-clearkey-confirm">${escHtml(tr('agent.resetApiKeyConfirmBtn'))}</button>
        `,
        onMount: (box, close) => {
          box.querySelector('#sheet-ag-clearkey-confirm')?.addEventListener('click', async () => {
            await doClear();
            close();
          });
        },
      });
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
    main.querySelector('#ag-skill-new')?.addEventListener('click', openNewSkillSheet);
    main.querySelector('#ag-skill-import')?.addEventListener('click', async () => {
      const res = await api.agentInstallSkillFile?.().catch(() => null);
      if (res?.canceled) return;
      if (res?.ok) {
        await refreshSkillsUI();
        if (typeof toast === 'function') {
          if (res.batch && Number(res.count) > 1) {
            toast(tr('agent.skillInstalledBatchToast', { count: res.count }));
          } else {
            toast(tr('agent.skillInstalledToast', { name: res.skill?.name || '' }));
          }
        }
      } else if (typeof toast === 'function') {
        toast(res?.error || tr('settings.actions.saveFailed'));
      }
    });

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
    main.querySelector('#ag-cfg-voice-speak')?.addEventListener('click', () => {
      saveAgentPatch({ voiceAutoSpeak: !lastAgentCfg?.voiceAutoSpeak }, true);
    });
    main.querySelector('#ag-cfg-voice-autosend')?.addEventListener('click', () => {
      saveAgentPatch({ voiceAutoSend: !(lastAgentCfg?.voiceAutoSend !== false) }, true);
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
