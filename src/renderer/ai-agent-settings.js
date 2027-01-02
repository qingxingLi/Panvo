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
            <button type="button" class="btn sm" id="ag-cfg-manage-providers">${escHtml(tr('agent.manageProvidersBtn'))}</button>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-baseurl-row" style="display:none">
          <span class="set-lbl">${escHtml(tr('agent.customBaseUrlLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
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
          <div class="set-ctl">
            <input class="set-in" id="ag-cfg-apikey" type="password" autocomplete="off" placeholder="${escHtml(tr('agent.apiKeyPlaceholder'))}" style="width:186px">
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.modelLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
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
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.orbEnabledLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="ag-cfg-orb-enabled" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow" id="ag-cfg-voice-quick-row" style="display:none">
          <div class="set-lbl-col">
            <span class="set-lbl" id="ag-cfg-voice-quick-title"></span>
            <span class="set-sub" id="ag-cfg-voice-quick-sub">${escHtml(tr('agent.voiceQuickEnableSub'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
            <button type="button" class="btn pri sm" id="ag-cfg-voice-quick-btn">${escHtml(tr('agent.voiceQuickEnableBtn'))}</button>
          </div>
        </div>
      </div>

      <div class="set-sec">${escHtml(tr('agent.personaSection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.personaLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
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
          <div class="set-ctl">
            <span class="set-val" id="ag-memory-stat">${escHtml(tr('agent.memoryEmpty'))}</span>
            <button type="button" class="btn sm" id="ag-cfg-view-memory">${escHtml(tr('agent.memoryViewEdit'))}</button>
          </div>
        </div>
      </div>

      <div class="set-sec">${escHtml(tr('agent.skillsSection'))}</div>
      <div class="setgroup">
        <div class="setrow link" id="ag-skills-manage-row" style="cursor:pointer">
          <div class="set-lbl-col" style="min-width:0;flex:1">
            <span class="set-lbl">${escHtml(tr('agent.skillsInstalledLabel'))}</span>
            <span class="set-sub" id="ag-skills-stat">${escHtml(tr('agent.skillsEmpty'))}</span>
          </div>
          <div class="set-ctl">
            <button type="button" class="btn sm" id="ag-skill-new">${escHtml(tr('agent.skillNewBtn'))}</button>
            <button type="button" class="btn pri sm" id="ag-skill-import">${escHtml(tr('agent.skillImportBtn'))}</button>
            <span class="chev">${svg('chevron-right', 15)}</span>
          </div>
        </div>
        <div class="setrow link" id="ag-playbooks-manage-row" style="cursor:pointer">
          <div class="set-lbl-col" style="min-width:0;flex:1">
            <span class="set-lbl">${escHtml(tr('agent.playbooksLabel'))}</span>
            <span class="set-sub" id="ag-playbooks-stat">${escHtml(tr('agent.playbooksEmpty'))}</span>
          </div>
          <div class="set-ctl">
            <span class="chev">${svg('chevron-right', 15)}</span>
          </div>
        </div>
      </div>

      <div class="set-sec">${escHtml(tr('agent.voiceSection'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.voiceAutoSpeakLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch" id="ag-cfg-voice-speak" role="switch" aria-checked="false"><i></i></div></div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.voiceAutoSendLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><div class="gswitch on" id="ag-cfg-voice-autosend" role="switch" aria-checked="true"><i></i></div></div>
        </div>
        <div class="setrow">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.voiceModeLabel'))}</span>
            <span class="set-sub" id="ag-cfg-voice-mode-sub">${escHtml(tr('agent.voiceModeSystemSub'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-voice-mode">
              <option value="system">${escHtml(tr('agent.voiceModeSystem'))}</option>
              <option value="local">${escHtml(tr('agent.voiceModeLocal'))}</option>
              <option value="cloud">${escHtml(tr('agent.voiceModeCloud'))}</option>
            </select>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-system-row">
          <span class="set-lbl">${escHtml(tr('agent.voiceNameLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-voice-name"></select>
            <button type="button" class="btn sm" id="ag-cfg-voice-preview">${escHtml(tr('agent.voicePreviewBtn'))}</button>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-local-row" style="display:none">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.voiceLocalModelLabel'))}</span>
            <span class="set-sub" id="ag-cfg-voice-local-sub">${escHtml(tr('agent.voiceLocalNotInstalled'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-voice-local-model"></select>
            <button type="button" class="btn pri sm" id="ag-cfg-voice-local-install">${escHtml(tr('agent.voiceLocalInstallBtn'))}</button>
            <button type="button" class="btn sm" id="ag-cfg-voice-local-preview" style="display:none">${escHtml(tr('agent.voicePreviewBtn'))}</button>
            <button type="button" class="btn danger sm" id="ag-cfg-voice-local-del" style="display:none">${escHtml(tr('agent.voiceLocalDeleteBtn'))}</button>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-cloud-provider-row" style="display:none">
          <span class="set-lbl">${escHtml(tr('agent.voiceCloudProviderLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-voice-cloud-provider"></select>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-cloud-key-row" style="display:none">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.voiceCloudKeyLabel'))}</span>
            <span class="set-sub" id="ag-cfg-voice-cloud-keyhint">${escHtml(tr('agent.apiKeyStatusUnset'))}</span>
          </div>
          <div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="ag-cfg-voice-cloud-key" type="password" autocomplete="off" placeholder="${escHtml(tr('agent.apiKeyPlaceholder'))}" style="width:176px">
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-cloud-model-row" style="display:none">
          <span class="set-lbl">${escHtml(tr('agent.voiceCloudModelLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <button type="button" class="ag-refresh-btn" id="ag-cfg-voice-cloud-refresh" title="${escHtml(tr('agent.voiceCloudRefreshTitle'))}">↻</button>
            <select class="set-sel" id="ag-cfg-voice-cloud-model-sel"></select>
            <input class="set-in" id="ag-cfg-voice-cloud-model" placeholder="${escHtml(tr('agent.modelPlaceholder'))}" style="display:none;width:160px">
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-cloud-voice-row" style="display:none">
          <div class="set-lbl-col" style="min-width:0;flex:1">
            <span class="set-lbl">${escHtml(tr('agent.voiceCloudVoiceLabel'))}</span>
            <span class="set-sub" id="ag-cfg-voice-cloud-err" style="display:none;color:var(--err);white-space:normal;word-break:break-word"></span>
          </div>
          <div class="set-ctl">
            <select class="set-sel" id="ag-cfg-voice-cloud-voice-sel"></select>
            <input class="set-in" id="ag-cfg-voice-cloud-voice-id" placeholder="${escHtml(tr('agent.voiceCloudVoicePlaceholder'))}" style="display:none;width:168px">
            <button type="button" class="btn sm" id="ag-cfg-voice-cloud-preview">${escHtml(tr('agent.voicePreviewBtn'))}</button>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-cloud-url-row" style="display:none">
          <span class="set-lbl">${escHtml(tr('agent.customBaseUrlLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input class="set-in" id="ag-cfg-voice-cloud-baseurl" placeholder="${escHtml(tr('agent.baseUrlPlaceholder'))}" style="width:210px">
            <button type="button" class="btn sm" id="ag-cfg-voice-cloud-reseturl">${escHtml(tr('agent.resetDefault'))}</button>
          </div>
        </div>
        <div class="setrow">
          <span class="set-lbl">${escHtml(tr('agent.voiceRateLabel'))}</span><div class="sp"></div>
          <div class="set-ctl">
            <input type="range" id="ag-cfg-voice-rate" min="0.7" max="1.6" step="0.05" value="1.05" style="width:136px">
            <span class="set-val" id="ag-cfg-voice-rate-val" style="min-width:38px;text-align:right">1.05×</span>
          </div>
        </div>
        <div class="setrow" id="ag-cfg-voice-local-stt-row">
          <div class="set-lbl-col" style="min-width:0;flex:1">
            <span class="set-lbl">${escHtml(tr('agent.voiceLocalSttLabel'))}</span>
            <span class="set-sub" id="ag-cfg-voice-local-stt-sub">${escHtml(tr('agent.voiceLocalSttPromptSub', { size: 265 }))}</span>
          </div>
          <div class="set-ctl">
            <button type="button" class="btn pri sm" id="ag-cfg-voice-local-stt-install">${escHtml(tr('agent.voiceLocalInstallBtn'))}</button>
            <button type="button" class="btn danger sm" id="ag-cfg-voice-local-stt-del" style="display:none">${escHtml(tr('agent.voiceLocalDeleteBtn'))}</button>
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
        <div class="setrow link" id="ag-cfg-local-perms-row">
          <div class="set-lbl-col">
            <span class="set-lbl">${escHtml(tr('agent.localExecPermsLabel'))}</span>
            <span class="set-sub">${escHtml(tr('agent.localExecPermsDesc'))}</span>
          </div><div class="sp"></div>
          <div class="set-ctl"><span class="set-val" id="ag-cfg-local-perms-val">${escHtml(tr('agent.localExecPermsManage'))}</span><span class="chev">${svg('chevron-right', 15)}</span></div>
        </div>
        <div class="setrow link" id="ag-cfg-sc-row">
          <span class="set-lbl">${escHtml(tr('agent.wakeShortcutLabel'))}</span><div class="sp"></div>
          <div class="set-ctl"><kbd id="ag-cfg-sc-kbd">${escHtml(formatAccelDisplay(scVal))}</kbd><span class="chev">${svg('chevron-right', 15)}</span></div>
        </div>
      </div>

      <div class="set-sec" style="color:var(--danger,#e5484d)">${escHtml(tr('agent.resetOptionsTitle'))}</div>
      <div class="setgroup">
        <div class="setrow">
          <span class="set-lbl" style="color:var(--danger,#e5484d)">${escHtml(tr('agent.resetOptionsTitle'))}</span><div class="sp"></div>
          <div class="set-ctl"><button type="button" class="btn danger sm" id="ag-cfg-reset-options">${escHtml(tr('agent.resetOptionsBtn'))}</button></div>
        </div>
      </div>
    </div>`;
  }

  function wirePanvoAgentSettings(main, body) {
    if (!main || !main.querySelector('#ag-settings-root')) return;
    let agentPresets = [];
    let voiceCloudPresets = [];
    const liveVoiceCloudOverlay = {};
    let localVoiceStatus = null;
    let localDownloadProgress = null;
    let localSttStatus = null;
    let localSttProgress = null;
    let personaDefaults = {};
    let liveModels = null;
    let lastAgentCfg = null;
    let lastMemoryText = '';
    let skillOpBusy = false;
    let voicePreviewing = false;
    let voicePreviewAudio = null;
    let voicePreviewBlobUrl = '';
    const expandedSkillGroups = new Set();

    const formatVoiceRate = (r) => {
      const n = Number(r);
      const clamped = Number.isFinite(n) ? Math.max(0.7, Math.min(1.6, n)) : 1.05;
      return `${clamped.toFixed(2).replace(/0$/, '')}×`;
    };

    const stopAllVoicePreviews = () => {
      voicePreviewing = false;
      try { window.speechSynthesis?.cancel?.(); } catch {}
      if (voicePreviewAudio) {
        try {
          voicePreviewAudio.onended = null;
          voicePreviewAudio.onerror = null;
          voicePreviewAudio.pause?.();
          voicePreviewAudio.src = '';
        } catch {}
        voicePreviewAudio = null;
      }
      if (voicePreviewBlobUrl) {
        try { URL.revokeObjectURL(voicePreviewBlobUrl); } catch {}
        voicePreviewBlobUrl = '';
      }
      ['#ag-cfg-voice-preview', '#ag-cfg-voice-local-preview', '#ag-cfg-voice-cloud-preview'].forEach((id) => {
        const btn = main.querySelector(id);
        if (btn && main.isConnected) {
          btn.disabled = false;
          btn.textContent = tr('agent.voicePreviewBtn');
        }
      });
    };

    const syncVoiceSelect = (selectedVoice = '') => {
      const vSel = main.querySelector('#ag-cfg-voice-name');
      if (!vSel) return;
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
      const appLang = String(store?.settings?.language || (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN');
      const curated = window.PanvoAgentVoice?.getCuratedSystemVoices?.(synth, appLang, 8)
        || (synth && typeof synth.getVoices === 'function' ? (synth.getVoices() || []).slice(0, 8) : []);
      const pref = String(selectedVoice || '').trim();
      let html = `<option value="">${escHtml(tr('agent.voiceAutoOption'))}</option>`;
      let matchedVal = '';
      for (const v of curated) {
        if (!v || !v.name) continue;
        const val = String(v.voiceURI || v.name || '');
        if (!val) continue;
        if (pref && (val === pref || v.name === pref)) matchedVal = val;
        const lbl = v.lang ? `${v.name} (${v.lang})` : v.name;
        html += `<option value="${escHtml(val)}">${escHtml(lbl)}</option>`;
      }
      if (pref && !matchedVal) {
        html += `<option value="${escHtml(pref)}">${escHtml(pref)}</option>`;
        matchedVal = pref;
      }
      vSel.innerHTML = html;
      vSel.value = matchedVal;
      vSel._gsSync?.();
    };

    const syncLocalVoiceUI = (cfg) => {
      const sel = main.querySelector('#ag-cfg-voice-local-model');
      const sub = main.querySelector('#ag-cfg-voice-local-sub');
      const installBtn = main.querySelector('#ag-cfg-voice-local-install');
      const prevBtn = main.querySelector('#ag-cfg-voice-local-preview');
      const delBtn = main.querySelector('#ag-cfg-voice-local-del');
      if (!sel) return;
      const voices = Array.isArray(localVoiceStatus?.voices) ? localVoiceStatus.voices : [];
      const curId = cfg?.voiceLocalModel || voices[0]?.id || 'zh_CN-huayan-medium';
      if (voices.length) {
        sel.innerHTML = voices.map((v) => {
          const suffix = v.ready ? tr('agent.voiceLocalInstalledTag') : `${v.sizeMB} MB`;
          return `<option value="${escHtml(v.id)}">${escHtml(`${v.name} · ${suffix}`)}</option>`;
        }).join('');
        sel.value = voices.some(v => v.id === curId) ? curId : voices[0].id;
        sel._gsSync?.();
      }
      const activeVoice = voices.find(v => v.id === (sel.value || curId)) || null;
      const isInstalling = Boolean(localDownloadProgress && localDownloadProgress.voiceId === (sel.value || curId) && ['runtime', 'model', 'extracting'].includes(localDownloadProgress.stage));
      const needRuntimeMB = localVoiceStatus && !localVoiceStatus.runtimeInstalled ? Number(localVoiceStatus.runtimeSizeMB || 19) : 0;
      const totalMB = Number(activeVoice?.sizeMB || 63) + needRuntimeMB;
      if (sub) {
        if (isInstalling) {
          const pct = Number(localDownloadProgress.percent || 0);
          const stageKey = localDownloadProgress.stage === 'extracting'
            ? 'agent.voiceLocalExtracting'
            : (localDownloadProgress.stage === 'runtime' ? 'agent.voiceLocalDownloadingRuntime' : 'agent.voiceLocalDownloadingModel');
          sub.textContent = tr(stageKey, { percent: pct });
        } else if (activeVoice?.ready) {
          sub.textContent = tr('agent.voiceLocalReadySub');
        } else if (localVoiceStatus && localVoiceStatus.supported === false) {
          sub.textContent = tr('agent.voiceLocalUnsupported');
        } else {
          sub.textContent = tr('agent.voiceLocalPromptSub', { size: totalMB });
        }
      }
      if (installBtn) {
        installBtn.style.display = activeVoice?.ready ? 'none' : '';
        installBtn.disabled = isInstalling || (localVoiceStatus?.supported === false);
        installBtn.textContent = isInstalling
          ? tr('agent.voiceLocalInstallingBtn', { percent: Number(localDownloadProgress?.percent || 0) })
          : tr('agent.voiceLocalInstallBtn');
      }
      if (prevBtn) prevBtn.style.display = activeVoice?.ready ? '' : 'none';
      if (delBtn) delBtn.style.display = activeVoice?.installed && !isInstalling ? '' : 'none';
    };

    const refreshLocalVoiceStatus = async () => {
      const res = await api.agentVoiceLocalStatus?.().catch(() => null);
      if (!main.isConnected || !res?.ok) return;
      localVoiceStatus = res;
      syncLocalVoiceUI(lastAgentCfg || {});
    };

    const syncLocalSttUI = () => {
      const sub = main.querySelector('#ag-cfg-voice-local-stt-sub');
      const installBtn = main.querySelector('#ag-cfg-voice-local-stt-install');
      const delBtn = main.querySelector('#ag-cfg-voice-local-stt-del');
      if (!sub || !installBtn) return;
      const models = Array.isArray(localSttStatus?.models) ? localSttStatus.models : [];
      const activeModel = models[0] || null;
      const isInstalling = Boolean(localSttProgress && ['runtime', 'model', 'extracting'].includes(localSttProgress.stage));
      const needRuntimeMB = localSttStatus && !localSttStatus.runtimeInstalled ? Number(localSttStatus.runtimeSizeMB || 35) : 0;
      const totalMB = Number(activeModel?.sizeMB || 230) + needRuntimeMB;
      if (isInstalling) {
        const pct = Number(localSttProgress.percent || 0);
        const stageKey = localSttProgress.stage === 'extracting'
          ? 'agent.voiceLocalSttExtracting'
          : (localSttProgress.stage === 'runtime' ? 'agent.voiceLocalSttDownloadingRuntime' : 'agent.voiceLocalSttDownloadingModel');
        sub.textContent = tr(stageKey, { percent: pct });
      } else if (localSttStatus?.ready || activeModel?.ready) {
        sub.textContent = tr('agent.voiceLocalSttReadySub');
      } else if (localSttStatus && localSttStatus.supported === false) {
        sub.textContent = tr('agent.voiceLocalSttUnsupported');
      } else {
        sub.textContent = tr('agent.voiceLocalSttPromptSub', { size: totalMB });
      }
      installBtn.style.display = (localSttStatus?.ready || activeModel?.ready) ? 'none' : '';
      installBtn.disabled = isInstalling || (localSttStatus?.supported === false);
      installBtn.textContent = isInstalling
        ? tr('agent.voiceLocalInstallingBtn', { percent: Number(localSttProgress?.percent || 0) })
        : tr('agent.voiceLocalInstallBtn');
      if (delBtn) delBtn.style.display = activeModel?.installed && !isInstalling ? '' : 'none';
    };

    const refreshLocalSttStatus = async () => {
      const res = await api.agentVoiceLocalSttStatus?.().catch(() => null);
      if (!main.isConnected || !res?.ok) return;
      localSttStatus = res;
      syncLocalSttUI();
    };

    const isDoubaoV3Model = (m) => /3\.0|v3|tts-3/i.test(String(m || ''));

    const syncVoiceCloudUI = (cfg) => {
      const pSel = main.querySelector('#ag-cfg-voice-cloud-provider');
      const activePid = cfg?.voiceCloudProvider || 'fish';
      const preset = voiceCloudPresets.find(x => x.id === activePid) || voiceCloudPresets[0] || null;
      const overlay = liveVoiceCloudOverlay[activePid] || null;
      if (pSel && voiceCloudPresets.length) {
        pSel.innerHTML = voiceCloudPresets.map((p) => `<option value="${escHtml(p.id)}">${escHtml(p.label)}</option>`).join('');
        pSel.value = activePid;
        pSel._gsSync?.();
      }
      const hasKey = Boolean(cfg?.hasVoiceCloudKey);
      const kh = main.querySelector('#ag-cfg-voice-cloud-keyhint');
      const kIn = main.querySelector('#ag-cfg-voice-cloud-key');
      if (kh) kh.textContent = hasKey ? tr('agent.apiKeySavedHint', { hint: cfg.voiceCloudKeyHint || '***' }) : tr('agent.apiKeyStatusUnset');
      if (kIn) {
        kIn.style.display = '';
        kIn.placeholder = hasKey ? tr('agent.clickToEditApiKey') : tr('agent.apiKeyPlaceholder');
      }

      const mSel = main.querySelector('#ag-cfg-voice-cloud-model-sel');
      const mIn = main.querySelector('#ag-cfg-voice-cloud-model');
      const baseModels = Array.isArray(preset?.models) ? preset.models : [];
      const models = (Array.isArray(overlay?.models) && overlay.models.length)
        ? [...new Set([...overlay.models, ...baseModels])]
        : baseModels;
      const curModel = cfg?.voiceCloudModel || preset?.defaultModel || '';
      if (mSel && mIn) {
        const gsWrap = mSel.closest('.gselect');
        if (models.length) {
          mSel.style.display = '';
          if (gsWrap) gsWrap.style.display = '';
          mSel.innerHTML = models.map(m => `<option value="${escHtml(m)}">${escHtml(m)}</option>`).join('')
            + `<option value="__custom__">${escHtml(tr('agent.modelCustomOption'))}</option>`;
          if (models.includes(curModel)) {
            mSel.value = curModel;
            mIn.style.display = 'none';
          } else {
            mSel.value = '__custom__';
            mIn.style.display = '';
          }
          mSel._gsSync?.();
        } else {
          mSel.style.display = 'none';
          if (gsWrap) gsWrap.style.display = 'none';
          mIn.style.display = '';
        }
        if (document.activeElement !== mIn) mIn.value = curModel;
      }

      const vSel = main.querySelector('#ag-cfg-voice-cloud-voice-sel');
      const vIn = main.querySelector('#ag-cfg-voice-cloud-voice-id');
      const rawPresetVoices = Array.isArray(preset?.voices) ? preset.voices : [];
      const liveVoices = Array.isArray(overlay?.voices) ? overlay.voices : [];
      const mergedVoices = [];
      const seenVoiceIds = new Set();
      for (const v of [...liveVoices, ...rawPresetVoices]) {
        if (!v || !v.id || seenVoiceIds.has(v.id)) continue;
        seenVoiceIds.add(v.id);
        mergedVoices.push(v);
      }
      let displayVoices = mergedVoices;
      if (activePid === 'doubao') {
        const wantGroup = isDoubaoV3Model(curModel) ? '3.0' : '2.0';
        const grouped = mergedVoices.filter((v) => !v.modelGroup || v.modelGroup === wantGroup);
        if (grouped.length) displayVoices = grouped;
      }
      const curVoice = cfg?.voiceCloudVoiceId ?? preset?.defaultVoiceId ?? '';
      if (vSel && vIn) {
        const gsWrap = vSel.closest('.gselect');
        if (displayVoices.length) {
          vSel.style.display = '';
          if (gsWrap) gsWrap.style.display = '';
          vSel.innerHTML = displayVoices.map(v => `<option value="${escHtml(v.id)}">${escHtml(v.label)}</option>`).join('')
            + `<option value="__custom__">${escHtml(tr('agent.voiceCloudCustomVoiceOption'))}</option>`;
          if (displayVoices.some(v => v.id === curVoice)) {
            vSel.value = curVoice;
            vIn.style.display = 'none';
          } else {
            vSel.value = '__custom__';
            vIn.style.display = '';
          }
          vSel._gsSync?.();
        } else {
          vSel.style.display = 'none';
          if (gsWrap) gsWrap.style.display = 'none';
          vIn.style.display = '';
        }
        if (document.activeElement !== vIn) vIn.value = curVoice;
      }

      const uIn = main.querySelector('#ag-cfg-voice-cloud-baseurl');
      if (uIn && document.activeElement !== uIn) uIn.value = cfg?.voiceCloudBaseUrl || preset?.baseUrl || '';
    };

    const refreshVoiceCloudCatalog = async ({ silent = false, override = null } = {}) => {
      const refBtn = main.querySelector('#ag-cfg-voice-cloud-refresh');
      if (refBtn) refBtn.classList.add('spin');
      try {
        const activePid = override?.voiceCloudProvider || lastAgentCfg?.voiceCloudProvider || 'fish';
        const r = await api.agentVoiceCloudRefresh?.(override).catch(() => null);
        if (!main.isConnected || !r?.ok) {
          if (!silent && typeof toast === 'function') {
            toast(tr('agent.voiceCloudRefreshFailed', { error: r?.error || 'Network error' }));
          }
          return;
        }
        if (Array.isArray(r.presets) && r.presets.length) {
          voiceCloudPresets = r.presets;
        }
        if (r.live?.ok && r.live.source === 'live') {
          const curOv = liveVoiceCloudOverlay[activePid] || {};
          if (Array.isArray(r.live.voices) && r.live.voices.length) curOv.voices = r.live.voices;
          if (Array.isArray(r.live.models) && r.live.models.length) curOv.models = r.live.models;
          liveVoiceCloudOverlay[activePid] = curOv;
        }
        syncVoiceCloudUI(lastAgentCfg || {});
        if (!silent && typeof toast === 'function') {
          if (r.live?.ok && r.live.source === 'live') {
            const cnt = (Array.isArray(r.live.voices) ? r.live.voices.length : 0) || (Array.isArray(r.live.models) ? r.live.models.length : 0);
            toast(cnt > 0 ? tr('agent.voiceCloudRefreshedLive', { count: cnt }) : tr('agent.voiceCloudRefreshedCatalog'));
          } else if (r.live && !r.live.ok && r.live.error) {
            toast(tr('agent.voiceCloudRefreshFailed', { error: r.live.error }));
          } else {
            toast(tr('agent.voiceCloudRefreshedCatalog'));
          }
        }
      } finally {
        if (refBtn) refBtn.classList.remove('spin');
      }
    };

    const syncVoiceSchemeVisibility = (cfg) => {
      const mode = cfg?.voiceMode || 'system';
      const modeSel = main.querySelector('#ag-cfg-voice-mode');
      const modeSub = main.querySelector('#ag-cfg-voice-mode-sub');
      if (modeSel) {
        modeSel.value = mode;
        modeSel._gsSync?.();
      }
      if (modeSub) {
        const subKey = mode === 'local'
          ? 'agent.voiceModeLocalSub'
          : (mode === 'cloud' ? 'agent.voiceModeCloudSub' : 'agent.voiceModeSystemSub');
        modeSub.textContent = tr(subKey);
      }
      const show = (id, vis) => {
        const el = main.querySelector(id);
        if (el) el.style.display = vis ? '' : 'none';
      };
      show('#ag-cfg-voice-system-row', mode === 'system');
      show('#ag-cfg-voice-local-row', mode === 'local');
      show('#ag-cfg-voice-cloud-provider-row', mode === 'cloud');
      show('#ag-cfg-voice-cloud-key-row', mode === 'cloud');
      show('#ag-cfg-voice-cloud-model-row', mode === 'cloud');
      show('#ag-cfg-voice-cloud-voice-row', mode === 'cloud');
      show('#ag-cfg-voice-cloud-url-row', mode === 'cloud');
      if (mode === 'system') syncVoiceSelect(cfg?.voiceName || '');
      if (mode === 'local') syncLocalVoiceUI(cfg || {});
      if (mode === 'cloud') syncVoiceCloudUI(cfg || {});
    };

    const syncProviderSelect = (cfg) => {
      const pSel = main.querySelector('#ag-cfg-provider-sel');
      if (!pSel || !agentPresets.length) return;
      const activeId = cfg.provider || 'deepseek';
      const customList = Array.isArray(cfg.customProviders) ? cfg.customProviders : [];
      const shortLabels = {
        deepseek: 'DeepSeek',
        minimax: 'MiniMax',
        openai: 'OpenAI',
        anthropic: 'Claude',
        gemini: 'Gemini',
        ollama: 'Ollama',
        custom: tr('agent.providerCustomShort'),
      };
      const builtInOpts = agentPresets.map(p => {
        const lbl = shortLabels[p.id] || p.label;
        return `<option value="${escHtml(p.id)}"${p.id === activeId ? ' selected' : ''}>${escHtml(lbl)}</option>`;
      });
      const customOpts = customList.map(cp => (
        `<option value="${escHtml(cp.id)}"${cp.id === activeId ? ' selected' : ''}>${escHtml(cp.name || cp.id)}</option>`
      ));
      const groups = [
        `<optgroup label="${escHtml(tr('agent.providerGroupBuiltIn'))}">${builtInOpts.join('')}</optgroup>`,
      ];
      if (customOpts.length) {
        groups.push(`<optgroup label="${escHtml(tr('agent.providerGroupCustom'))}">${customOpts.join('')}</optgroup>`);
      }
      groups.push(`<option value="__add_custom__">${escHtml(tr('agent.addCustomProviderOption'))}</option>`);
      pSel.innerHTML = groups.join('');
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

    let latestSkillsList = [];
    let activeSkillsSheetRender = null;
    let latestPlaybooksList = [];
    let latestDomainStats = [];
    let activePlaybooksSheetRender = null;

    const refreshPlaybooksUI = async () => {
      const r = await api.agentListPlaybooks?.().catch(() => null);
      if (!main.isConnected || !r?.ok) return [];
      const list = Array.isArray(r.playbooks) ? r.playbooks : [];
      const stats = Array.isArray(r.domainStats) ? r.domainStats : [];
      latestPlaybooksList = list;
      latestDomainStats = stats;
      const stat = main.querySelector('#ag-playbooks-stat');
      if (stat) {
        const healthyCnt = list.filter(x => x && !x.degraded).length;
        stat.textContent = list.length
          ? tr('agent.playbooksCount', { total: list.length, healthy: healthyCnt })
          : tr('agent.playbooksEmpty');
      }
      if (typeof activePlaybooksSheetRender === 'function') {
        activePlaybooksSheetRender(list, stats);
      }
      return list;
    };

    const formatRouteChannelLabel = (ch) => {
      if (ch === 'playbook') return tr('agent.pdcaChannelPlaybook');
      if (ch === 'mcp') return tr('agent.pdcaChannelMcp');
      if (ch === 'cli') return tr('agent.pdcaChannelCli');
      return tr('agent.pdcaChannelWeb');
    };

    const openPlaybooksManageSheet = async () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      await refreshPlaybooksUI();
      const fmtDuration = (ms) => {
        const n = Math.round(Number(ms) || 0);
        if (n >= 60000) return `${(n / 60000).toFixed(1)}m`;
        if (n >= 1000) return `${(n / 1000).toFixed(1)}s`;
        return `${n}ms`;
      };
      const cleanPbTitle = (pb) => {
        const raw = String(pb.name || pb.id || '').trim();
        if (raw.startsWith('auto:')) {
          const stripped = raw.slice(5).replace(/#[0-9a-f]{4,}$/i, '').replace(/\/+$/, '');
          return stripped || raw;
        }
        return raw;
      };
      window.openSettingsSheet({
        title: tr('agent.playbooksManageTitle'),
        bodyHtml: `
          <div class="ag-sk-list" id="ag-pb-sheet-list" style="display:flex;flex-direction:column;gap:8px;max-height:300px;overflow-y:auto;padding-right:2px"></div>
          <details id="ag-pb-stats-wrap" style="display:none;margin-top:14px;padding-top:12px;border-top:1px solid var(--border)">
            <summary style="font-size:12.5px;font-weight:600;cursor:pointer;list-style:none;display:flex;align-items:center;justify-content:space-between;user-select:none">
              <span>${escHtml(tr('agent.routeStatsTitle'))}</span>
              <span class="set-sub" id="ag-pb-stats-cnt" style="font-size:11.5px;font-weight:400"></span>
            </summary>
            <div id="ag-pb-stats-list" style="display:flex;flex-direction:column;gap:6px;max-height:160px;overflow-y:auto;margin-top:8px;padding-right:2px"></div>
          </details>`,
        footHtml: `
          <span class="set-sub" id="ag-pb-sheet-stat" style="margin-right:auto"></span>
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.close'))}</button>`,
        onClose: () => {
          activePlaybooksSheetRender = null;
        },
        onMount: (sheetEl) => {
          const listBox = sheetEl.querySelector('#ag-pb-sheet-list');
          const statEl = sheetEl.querySelector('#ag-pb-sheet-stat');
          const statsWrap = sheetEl.querySelector('#ag-pb-stats-wrap');
          const statsCnt = sheetEl.querySelector('#ag-pb-stats-cnt');
          const statsBox = sheetEl.querySelector('#ag-pb-stats-list');
          const renderList = (items = [], stats = []) => {
            if (!listBox) return;
            const healthyCnt = items.filter(x => x && !x.degraded).length;
            if (statEl) {
              statEl.textContent = items.length
                ? tr('agent.playbooksCount', { total: items.length, healthy: healthyCnt })
                : tr('agent.playbooksEmpty');
            }
            if (!items.length) {
              listBox.innerHTML = `<div class="set-sub" style="padding:24px 8px;text-align:center">${escHtml(tr('agent.playbooksEmpty'))}</div>`;
            } else {
              listBox.innerHTML = items.map((pb) => {
                const title = cleanPbTitle(pb);
                const badgeTxt = pb.degraded ? tr('agent.playbookDegraded') : tr('agent.playbookHealthy');
                const dotColor = pb.degraded ? '#f59e0b' : '#10b981';
                const badgeStyle = pb.degraded
                  ? 'background:rgba(245,158,11,0.14);color:var(--warn);'
                  : 'background:rgba(16,185,129,0.12);color:var(--ok);';
                const autoBadge = pb.autoDistilled
                  ? `<span style="font-size:10.5px;padding:1px 6px;border-radius:999px;background:rgba(99,102,241,0.1);color:#6366f1;flex-shrink:0">${escHtml(tr('agent.playbookAutoTag'))}</span>`
                  : '';
                const failReason = pb.lastFailureReason
                  ? `<div style="font-size:11px;color:var(--warn);overflow:hidden;text-overflow:ellipsis;white-space:nowrap" title="${escHtml(pb.lastFailureReason)}">${escHtml(pb.lastFailureReason)}</div>`
                  : '';
                return `<div style="display:flex;align-items:center;justify-content:space-between;gap:12px;padding:10px 12px;border:1px solid var(--border);border-radius:12px;background:var(--surface-card,transparent)">
                  <div style="min-width:0;flex:1;display:flex;flex-direction:column;gap:4px">
                    <div style="display:flex;align-items:center;gap:6px;min-width:0">
                      <span style="width:6px;height:6px;border-radius:50%;background:${dotColor};flex-shrink:0"></span>
                      <span style="font-weight:600;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0" title="${escHtml(pb.name || pb.id)}">${escHtml(title)}</span>
                      <span style="font-size:10.5px;padding:1px 6px;border-radius:999px;flex-shrink:0;${badgeStyle}">${escHtml(badgeTxt)}</span>
                      ${autoBadge}
                    </div>
                    <div class="set-sub" style="font-size:11.5px;opacity:.76;overflow:hidden;text-overflow:ellipsis;white-space:nowrap">${escHtml(tr('agent.playbookStats', { ok: pb.successCount || 0, fail: pb.failCount || 0, steps: pb.stepCount || 0 }))}</div>
                    ${failReason}
                  </div>
                  <button type="button" class="btn sm ghost" data-pb-del="${escHtml(pb.id)}" style="flex-shrink:0;padding:4px 10px;font-size:12px;color:var(--err);border-color:rgba(239,68,68,0.22);background:rgba(239,68,68,0.06)">${escHtml(tr('agent.skillDeleteBtn'))}</button>
                </div>`;
              }).join('');
              listBox.querySelectorAll('[data-pb-del]').forEach((btn) => {
                btn.addEventListener('click', async () => {
                  const pbId = btn.getAttribute('data-pb-del');
                  if (!pbId) return;
                  const res = await api.agentDeletePlaybook?.(pbId).catch(() => null);
                  if (res?.ok) {
                    await refreshPlaybooksUI();
                    if (typeof toast === 'function') toast(tr('agent.playbookDeletedToast', { name: res.name || pbId }));
                  }
                });
              });
            }
            if (statsWrap && statsBox) {
              const validStats = Array.isArray(stats) ? stats.filter(s => s && s.runs > 0) : [];
              statsWrap.style.display = validStats.length ? '' : 'none';
              if (statsCnt) statsCnt.textContent = validStats.length ? `${validStats.length}` : '';
              statsBox.innerHTML = validStats.slice(0, 12).map((s) => {
                const rate = Math.round((Number(s.successRate) || 0) * 100);
                const domainLabel = String(s.domain || '*').trim() || '*';
                return `<div style="display:flex;flex-direction:column;gap:4px;padding:8px 10px;border:1px solid var(--border);border-radius:10px">
                  <div style="display:flex;align-items:center;justify-content:space-between;gap:8px;min-width:0">
                    <span style="font-weight:600;font-size:12px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;min-width:0" title="${escHtml(domainLabel)}">${escHtml(domainLabel)}</span>
                    <span style="font-size:10.5px;padding:1px 7px;border-radius:999px;background:rgba(99,102,241,0.12);color:#6366f1;flex-shrink:0">${escHtml(formatRouteChannelLabel(s.channel))}</span>
                  </div>
                  <div class="set-sub" style="display:flex;align-items:center;gap:10px;font-size:11px;opacity:.78;flex-wrap:wrap">
                    <span>${escHtml(`${s.runs || 0}× · ${rate}%`)}</span>
                    <span>${escHtml(`${Math.round(Number(s.avgSteps) || 0)} steps`)}</span>
                    <span>${escHtml(`P50 ${fmtDuration(s.p50Ms)}`)}</span>
                  </div>
                </div>`;
              }).join('');
            }
          };
          activePlaybooksSheetRender = renderList;
          renderList(latestPlaybooksList, latestDomainStats);
        },
      });
    };

    const refreshSkillsUI = async () => {
      const r = await api.agentListSkills?.().catch(() => null);
      if (!main.isConnected || !r?.ok) return [];
      const list = Array.isArray(r.skills) ? r.skills : [];
      latestSkillsList = list;
      const stat = main.querySelector('#ag-skills-stat');
      if (stat) {
        const enabledCnt = list.filter(x => x && x.enabled !== false).length;
        stat.textContent = list.length
          ? tr('agent.skillsCount', { total: list.length, enabled: enabledCnt })
          : tr('agent.skillsEmpty');
      }
      if (typeof activeSkillsSheetRender === 'function') {
        activeSkillsSheetRender(list);
      }
      return list;
    };

    const importSkillFileAndRefresh = async () => {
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
    };

    const openSkillsManageSheet = async () => {
      if (typeof window.openSettingsSheet !== 'function') return;
      await refreshSkillsUI();
      let searchQuery = '';
      let confirmingKey = ''; // 'skill:<id>' | 'group:<key>'
      let mode = 'list'; // 'list' | 'new'

      window.openSettingsSheet({
        title: tr('agent.skillsInstalledLabel'),
        bodyHtml: `
          <div id="ag-sk-list-view">
            <div class="ag-sk-toolbar">
              <input class="ag-sk-search" id="ag-sk-search" type="search" placeholder="${escHtml(tr('agent.skillsSearchPlaceholder'))}">
              <button type="button" class="btn sm" id="ag-sk-sheet-new">${escHtml(tr('agent.skillNewBtn'))}</button>
              <button type="button" class="btn pri sm" id="ag-sk-sheet-import">${escHtml(tr('agent.skillImportBtn'))}</button>
            </div>
            <div class="ag-sk-list" id="ag-sk-sheet-list"></div>
          </div>
          <div id="ag-sk-new-view" style="display:none;flex-direction:column;gap:10px">
            <input class="set-in" id="sheet-skill-name" placeholder="${escHtml(tr('agent.skillNamePlaceholder'))}" style="width:100%;box-sizing:border-box">
            <input class="set-in" id="sheet-skill-desc" placeholder="${escHtml(tr('agent.skillDescPlaceholder'))}" style="width:100%;box-sizing:border-box">
            <textarea id="sheet-skill-body" placeholder="${escHtml(tr('agent.skillBodyPlaceholder'))}" style="min-height:200px"></textarea>
            <div style="display:flex;justify-content:flex-end;gap:8px;margin-top:4px">
              <button type="button" class="btn sm" id="ag-sk-new-cancel">${escHtml(tr('common.cancel'))}</button>
              <button type="button" class="btn pri sm" id="ag-sk-new-save">${escHtml(tr('agent.skillInstallBtn'))}</button>
            </div>
          </div>`,
        footHtml: `
          <span class="set-sub" id="ag-sk-sheet-stat" style="margin-right:auto"></span>
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.close'))}</button>`,
        onClose: () => {
          activeSkillsSheetRender = null;
        },
        onMount: (sheetEl) => {
          sheetEl.classList.add('ag-skills-sheet');
          const listView = sheetEl.querySelector('#ag-sk-list-view');
          const newView = sheetEl.querySelector('#ag-sk-new-view');
          const listBox = sheetEl.querySelector('#ag-sk-sheet-list');
          const statEl = sheetEl.querySelector('#ag-sk-sheet-stat');
          const searchIn = sheetEl.querySelector('#ag-sk-search');
          const nameIn = sheetEl.querySelector('#sheet-skill-name');
          const descIn = sheetEl.querySelector('#sheet-skill-desc');
          const bodyIn = sheetEl.querySelector('#sheet-skill-body');

          const setMode = (nextMode) => {
            mode = nextMode;
            if (listView) listView.style.display = mode === 'list' ? '' : 'none';
            if (newView) newView.style.display = mode === 'new' ? 'flex' : 'none';
            if (mode === 'new') setTimeout(() => nameIn?.focus(), 30);
          };

          const renderSingleRow = (sk, indented = false) => {
            const on = sk.enabled !== false;
            const sub = sk.description || (!indented ? formatSkillSourceLabel(sk.source) : '') || '';
            const cKey = `skill:${sk.id}`;
            const isConfirming = confirmingKey === cKey;
            const delHtml = isConfirming
              ? `<button type="button" class="btn sm" data-skill-del-cancel>${escHtml(tr('common.cancel'))}</button>
                 <button type="button" class="btn danger sm" data-skill-del-ok="${escHtml(sk.id)}">${escHtml(tr('agent.skillConfirmDeleteBtn'))}</button>`
              : `<button type="button" class="btn danger sm" data-skill-del="${escHtml(sk.id)}">${escHtml(tr('agent.skillDeleteBtn'))}</button>`;
            return `<div class="ag-sk-row${indented ? ' is-child' : ''}" data-skill-row="${escHtml(sk.id)}">
              <div class="ag-sk-info">
                <span class="ag-sk-name" title="${escHtml(sk.name)}">${escHtml(sk.name)}</span>
                ${sub ? `<span class="ag-sk-sub" title="${escHtml(sub)}">${escHtml(sub)}</span>` : ''}
              </div>
              <div class="ag-sk-acts">
                <div class="gswitch${on ? ' on' : ''}" data-skill-toggle="${escHtml(sk.id)}" role="switch" aria-checked="${String(on)}"><i></i></div>
                ${delHtml}
                <span class="ag-sk-chev" aria-hidden="true"></span>
              </div>
            </div>`;
          };

          const renderSheetList = (allList = latestSkillsList) => {
            if (!listBox || !sheetEl.isConnected) return;
            const enabledTotal = allList.filter(x => x && x.enabled !== false).length;
            if (statEl) {
              statEl.textContent = allList.length
                ? tr('agent.skillsCount', { total: allList.length, enabled: enabledTotal })
                : tr('agent.skillsEmpty');
            }
            const q = searchQuery.trim().toLowerCase();
            const filtered = q
              ? allList.filter(sk => {
                  const hay = `${sk.name || ''} ${sk.description || ''} ${sk.source || ''}`.toLowerCase();
                  return hay.includes(q);
                })
              : allList;

            if (!allList.length) {
              listBox.innerHTML = `<div class="ag-sk-empty">${escHtml(tr('agent.skillsEmpty'))}</div>`;
              return;
            }
            if (!filtered.length) {
              listBox.innerHTML = `<div class="ag-sk-empty">${escHtml(tr('agent.skillsNoMatch'))}</div>`;
              return;
            }

            const groupMap = new Map();
            const order = [];
            for (const sk of filtered) {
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

            listBox.innerHTML = order.map(entry => {
              if (entry.type === 'single') return renderSingleRow(entry.skill, false);
              if (entry.items.length === 1) return renderSingleRow(entry.items[0], false);
              const grp = entry;
              const isOpen = !!q || expandedSkillGroups.has(grp.key);
              const enabledCnt = grp.items.filter(x => x && x.enabled !== false).length;
              const anyOn = enabledCnt > 0;
              const cKey = `group:${grp.key}`;
              const isConfirming = confirmingKey === cKey;
              const delHtml = isConfirming
                ? `<button type="button" class="btn sm" data-skill-del-cancel>${escHtml(tr('common.cancel'))}</button>
                   <button type="button" class="btn danger sm" data-skill-group-del-ok="${escHtml(grp.key)}">${escHtml(tr('agent.skillConfirmDeleteBtn'))}</button>`
                : `<button type="button" class="btn danger sm" data-skill-group-del="${escHtml(grp.key)}">${escHtml(tr('agent.skillDeleteBtn'))}</button>`;
              const childrenHtml = isOpen
                ? `<div class="ag-sk-group-body">${grp.items.map(sk => renderSingleRow(sk, true)).join('')}</div>`
                : '';
              return `<div class="ag-sk-group" data-skill-group="${escHtml(grp.key)}">
                <div class="ag-sk-row is-group" data-skill-group-header="${escHtml(grp.key)}">
                  <div class="ag-sk-info">
                    <span class="ag-sk-name" title="${escHtml(grp.key)}">${escHtml(grp.key)}</span>
                    <span class="ag-sk-sub">${escHtml(tr('agent.skillGroupSummary', { total: grp.items.length, enabled: enabledCnt }))}</span>
                  </div>
                  <div class="ag-sk-acts">
                    <div class="gswitch${anyOn ? ' on' : ''}" data-skill-group-toggle="${escHtml(grp.key)}" role="switch" aria-checked="${String(anyOn)}"><i></i></div>
                    ${delHtml}
                    <span class="ag-sk-chev${isOpen ? ' open' : ''}">${svg('chevron-right', 14)}</span>
                  </div>
                </div>
                ${childrenHtml}
              </div>`;
            }).join('');

            listBox.querySelectorAll('[data-skill-group-header]').forEach(hdr => {
              hdr.addEventListener('click', (e) => {
                if (e.target.closest('[data-skill-group-toggle], [data-skill-group-del], [data-skill-group-del-ok], [data-skill-del-cancel]')) return;
                const key = hdr.getAttribute('data-skill-group-header');
                if (!key) return;
                if (expandedSkillGroups.has(key)) expandedSkillGroups.delete(key);
                else expandedSkillGroups.add(key);
                renderSheetList();
              });
            });

            listBox.querySelectorAll('[data-skill-group-toggle]').forEach(sw => {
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

            listBox.querySelectorAll('[data-skill-toggle]').forEach(sw => {
              sw.addEventListener('click', async (e) => {
                e.stopPropagation();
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

            listBox.querySelectorAll('[data-skill-del]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                confirmingKey = `skill:${btn.getAttribute('data-skill-del')}`;
                renderSheetList();
              });
            });

            listBox.querySelectorAll('[data-skill-group-del]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                confirmingKey = `group:${btn.getAttribute('data-skill-group-del')}`;
                renderSheetList();
              });
            });

            listBox.querySelectorAll('[data-skill-del-cancel]').forEach(btn => {
              btn.addEventListener('click', (e) => {
                e.stopPropagation();
                confirmingKey = '';
                renderSheetList();
              });
            });

            listBox.querySelectorAll('[data-skill-del-ok]').forEach(btn => {
              btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (skillOpBusy) return;
                const id = btn.getAttribute('data-skill-del-ok');
                confirmingKey = '';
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
              });
            });

            listBox.querySelectorAll('[data-skill-group-del-ok]').forEach(btn => {
              btn.addEventListener('click', async (e) => {
                e.stopPropagation();
                if (skillOpBusy) return;
                const key = btn.getAttribute('data-skill-group-del-ok');
                const grp = groupMap.get(key);
                if (!grp) return;
                confirmingKey = '';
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
              });
            });
          };

          activeSkillsSheetRender = renderSheetList;
          renderSheetList(latestSkillsList);

          searchIn?.addEventListener('input', () => {
            searchQuery = searchIn.value || '';
            confirmingKey = '';
            renderSheetList();
          });
          sheetEl.querySelector('#ag-sk-sheet-new')?.addEventListener('click', () => {
            if (nameIn) nameIn.value = '';
            if (descIn) descIn.value = '';
            if (bodyIn) bodyIn.value = '';
            setMode('new');
          });
          sheetEl.querySelector('#ag-sk-new-cancel')?.addEventListener('click', () => setMode('list'));
          sheetEl.querySelector('#ag-sk-new-save')?.addEventListener('click', async () => {
            const content = String(bodyIn?.value || '').trim();
            const name = String(nameIn?.value || '').trim();
            const description = String(descIn?.value || '').trim();
            const res = await api.agentInstallSkillText?.({ name, description, content }).catch(() => null);
            if (res?.ok) {
              await refreshSkillsUI();
              if (typeof toast === 'function') toast(tr('agent.skillInstalledToast', { name: res.skill?.name || name }));
              setMode('list');
            } else if (typeof toast === 'function') {
              toast(res?.error || tr('settings.actions.saveFailed'));
            }
          });
          sheetEl.querySelector('#ag-sk-sheet-import')?.addEventListener('click', importSkillFileAndRefresh);
        },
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
      const isCustomProv = cfg.provider === 'custom' || String(cfg.provider || '').startsWith('custom_');
      const showUrlRow = isCustomProv || cfg.provider === 'ollama' || (preset?.baseUrl && cfg.baseUrl && cfg.baseUrl !== preset.baseUrl);
      if (urlRow) urlRow.style.display = showUrlRow ? '' : 'none';
      if (uIn && document.activeElement !== uIn) uIn.value = cfg.baseUrl || '';
      if (resetUrlBtn) resetUrlBtn.style.display = preset?.baseUrl ? '' : 'none';

      const keyRow = main.querySelector('#ag-cfg-apikey-row');
      const kh = main.querySelector('#ag-cfg-keyhint');
      const keyIn = main.querySelector('#ag-cfg-apikey');
      const hasKey = Boolean(cfg.hasApiKey);
      if (keyRow) keyRow.style.display = cfg.keyRequired === false ? 'none' : '';
      if (kh) kh.textContent = hasKey ? tr('agent.apiKeySavedHint', { hint: cfg.keyHint || '***' }) : tr('agent.apiKeyStatusUnset');
      if (keyIn) {
        keyIn.style.display = '';
        keyIn.placeholder = hasKey ? tr('agent.clickToEditApiKey') : tr('agent.apiKeyPlaceholder');
      }

      const voiceQuickRow = main.querySelector('#ag-cfg-voice-quick-row');
      const voiceQuickTitle = main.querySelector('#ag-cfg-voice-quick-title');
      const voiceTarget = preset?.voiceCloudProvider || '';
      const voiceAlreadyEnabled = Boolean(
        voiceTarget
        && cfg.voiceMode === 'cloud'
        && cfg.voiceCloudProvider === voiceTarget
        && cfg.hasVoiceCloudKey
        && cfg.voiceAutoSpeak
      );
      if (voiceQuickRow) {
        voiceQuickRow.style.display = (voiceTarget && hasKey && !voiceAlreadyEnabled) ? '' : 'none';
      }
      if (voiceQuickTitle && voiceTarget) {
        voiceQuickTitle.textContent = tr('agent.voiceQuickEnableTitle', { provider: preset?.label || voiceTarget });
      }

      const personaSel = main.querySelector('#ag-cfg-persona-sel');
      if (personaSel) {
        const hasCustomPrompt = Boolean((cfg.customSystemPrompt || '').trim());
        personaSel.value = hasCustomPrompt ? 'custom' : (cfg.personaPreset || 'balanced');
        personaSel._gsSync?.();
      }

      const memSw = main.querySelector('#ag-cfg-memory');
      const streamSw = main.querySelector('#ag-cfg-stream');
      const autoSw = main.querySelector('#ag-cfg-autoattach');
      const localPermsVal = main.querySelector('#ag-cfg-local-perms-val');
      const orbEnabledSw = main.querySelector('#ag-cfg-orb-enabled');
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
      if (localPermsVal) {
        const perms = cfg.localToolPermissions && typeof cfg.localToolPermissions === 'object' ? cfg.localToolPermissions : null;
        if (perms) {
          const vals = Object.values(perms);
          const activeCnt = vals.filter((v) => v === 'allow' || v === 'ask').length;
          localPermsVal.textContent = activeCnt > 0
            ? tr('agent.localExecPermsEnabledCount', { count: activeCnt, total: vals.length || 3 })
            : tr('agent.localExecPermsOff');
        } else {
          localPermsVal.textContent = tr('agent.localExecPermsManage');
        }
      }
      if (orbEnabledSw) {
        const on = cfg.orbEnabled !== false;
        orbEnabledSw.classList.toggle('on', on);
        orbEnabledSw.setAttribute('aria-checked', String(on));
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
      syncVoiceSchemeVisibility(cfg);
      const vRate = main.querySelector('#ag-cfg-voice-rate');
      const vRateVal = main.querySelector('#ag-cfg-voice-rate-val');
      const curRate = Number.isFinite(Number(cfg.voiceRate)) ? Math.max(0.7, Math.min(1.6, Number(cfg.voiceRate))) : 1.05;
      if (vRate && document.activeElement !== vRate) vRate.value = String(curRate);
      if (vRateVal) vRateVal.textContent = formatVoiceRate(curRate);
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
      voiceCloudPresets = Array.isArray(r.voiceCloudPresets) ? r.voiceCloudPresets : [];
      personaDefaults = r.personaDefaults && typeof r.personaDefaults === 'object' ? r.personaDefaults : {};
      syncAgentCfgUI(r.config);
      if (r.config && (r.config.hasApiKey || r.config.keyRequired === false)) {
        loadLiveModels(r.config);
      }
      if (r.config?.voiceMode === 'cloud' && r.config?.hasVoiceCloudKey && ['minimax', 'fish', 'openai'].includes(r.config.voiceCloudProvider)) {
        refreshVoiceCloudCatalog({ silent: true });
      }
      refreshLocalVoiceStatus();
      refreshLocalSttStatus();
      refreshMemoryUI();
      refreshSkillsUI();
      refreshPlaybooksUI();
    }).catch(() => {});

    if (window._panvoAgVoiceProgUnsub) {
      try { window._panvoAgVoiceProgUnsub(); } catch {}
      window._panvoAgVoiceProgUnsub = null;
    }
    if (typeof api.onAgentVoiceDownloadProgress === 'function') {
      const offProg = api.onAgentVoiceDownloadProgress((prog) => {
        if (!main.isConnected) {
          offProg?.();
          if (window._panvoAgVoiceProgUnsub === offProg) window._panvoAgVoiceProgUnsub = null;
          return;
        }
        localDownloadProgress = prog || null;
        syncLocalVoiceUI(lastAgentCfg || {});
        if (prog?.stage === 'done') {
          refreshLocalVoiceStatus();
        }
      });
      window._panvoAgVoiceProgUnsub = offProg;
    }

    if (window._panvoAgVoiceSttProgUnsub) {
      try { window._panvoAgVoiceSttProgUnsub(); } catch {}
      window._panvoAgVoiceSttProgUnsub = null;
    }
    if (typeof api.onAgentVoiceSttDownloadProgress === 'function') {
      const offSttProg = api.onAgentVoiceSttDownloadProgress((prog) => {
        if (!main.isConnected) {
          offSttProg?.();
          if (window._panvoAgVoiceSttProgUnsub === offSttProg) window._panvoAgVoiceSttProgUnsub = null;
          return;
        }
        localSttProgress = prog || null;
        syncLocalSttUI();
        if (prog?.stage === 'done') {
          refreshLocalSttStatus();
        }
      });
      window._panvoAgVoiceSttProgUnsub = offSttProg;
    }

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

    let baseUrlSaveTimer = null;
    let modelSaveTimer = null;
    const cancelFieldSaveTimers = () => {
      if (baseUrlSaveTimer) { clearTimeout(baseUrlSaveTimer); baseUrlSaveTimer = null; }
      if (modelSaveTimer) { clearTimeout(modelSaveTimer); modelSaveTimer = null; }
    };
    const readLiveModelVal = () => {
      const mIn = main.querySelector('#ag-cfg-model');
      const mSel = main.querySelector('#ag-cfg-model-sel');
      if (mIn && mIn.style.display !== 'none') return mIn.value.trim();
      if (mSel && mSel.value && mSel.value !== '__custom__') return mSel.value.trim();
      return (mIn?.value || lastAgentCfg?.model || '').trim();
    };
    const pSel = main.querySelector('#ag-cfg-provider-sel');
    const openProvidersSheet = (opts = {}) => {
      if (typeof window.openSettingsSheet !== 'function') return;
      const renderListHtml = () => {
        const list = Array.isArray(lastAgentCfg?.customProviders) ? lastAgentCfg.customProviders : [];
        const activeId = lastAgentCfg?.provider || '';
        if (!list.length) {
          return `<div style="font-size:12px;color:var(--muted);padding:10px 2px">${escHtml(tr('agent.customProviderEmpty'))}</div>`;
        }
        return list.map(cp => {
          const isAct = cp.id === activeId;
          const sub = [cp.baseUrl, cp.model].filter(Boolean).join(' · ') || tr('agent.providerCustomShort');
          return `<div data-cp-row="${escHtml(cp.id)}" style="display:flex;align-items:center;gap:10px;padding:9px 10px;border:1px solid var(--line);border-radius:10px;margin-top:8px">
            <div style="min-width:0;flex:1">
              <div style="font-size:13px;font-weight:600;color:var(--ink);white-space:nowrap;overflow:hidden;text-overflow:ellipsis">${escHtml(cp.name || cp.id)}</div>
              <div style="font-size:11.5px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;margin-top:2px">${escHtml(sub)}</div>
            </div>
            ${isAct
              ? `<span style="font-size:11.5px;color:var(--acc,#007aff);font-weight:600;flex:none">${escHtml(tr('agent.customProviderActiveTag'))}</span>`
              : `<button type="button" class="btn sm" data-cp-use="${escHtml(cp.id)}" style="flex:none">${escHtml(tr('agent.customProviderSwitchBtn'))}</button>`}
            <button type="button" class="btn sm danger" data-cp-del="${escHtml(cp.id)}" style="flex:none">${escHtml(tr('common.delete'))}</button>
          </div>`;
        }).join('');
      };
      window.openSettingsSheet({
        title: tr('agent.manageProvidersTitle'),
        bodyHtml: `
          <div style="display:flex;flex-direction:column;gap:12px">
            <div style="display:flex;flex-direction:column;gap:9px;padding-bottom:12px;border-bottom:1px solid var(--line)">
              <div>
                <div style="font-size:12px;color:var(--muted);margin-bottom:5px">${escHtml(tr('agent.customProviderNameLabel'))}</div>
                <input class="set-in" id="sheet-cp-name" maxlength="32" placeholder="${escHtml(tr('agent.addCustomProviderPlaceholder'))}" style="width:100%">
              </div>
              <div>
                <div style="font-size:12px;color:var(--muted);margin-bottom:5px">${escHtml(tr('agent.customBaseUrlLabel'))}</div>
                <input class="set-in" id="sheet-cp-url" placeholder="${escHtml(tr('agent.baseUrlPlaceholder'))}" style="width:100%">
              </div>
              <div style="display:grid;grid-template-columns:1fr 1fr;gap:8px">
                <div>
                  <div style="font-size:12px;color:var(--muted);margin-bottom:5px">${escHtml(tr('agent.modelLabel'))}</div>
                  <input class="set-in" id="sheet-cp-model" placeholder="${escHtml(tr('agent.customProviderModelPlaceholder'))}" style="width:100%">
                </div>
                <div>
                  <div style="font-size:12px;color:var(--muted);margin-bottom:5px">API Key</div>
                  <input class="set-in" id="sheet-cp-key" type="password" placeholder="${escHtml(tr('agent.customProviderApiKeyPlaceholder'))}" style="width:100%">
                </div>
              </div>
              <div style="display:flex;justify-content:flex-end;margin-top:2px">
                <button type="button" class="btn pri sm" id="sheet-cp-add">${escHtml(tr('agent.customProviderAddBtn'))}</button>
              </div>
            </div>
            <div>
              <div style="font-size:12px;color:var(--muted);font-weight:600">${escHtml(tr('agent.customProviderListTitle'))}</div>
              <div id="sheet-cp-list">${renderListHtml()}</div>
            </div>
          </div>`,
        onMount: (sheetEl, close) => {
          const nameIn = sheetEl.querySelector('#sheet-cp-name');
          const urlIn = sheetEl.querySelector('#sheet-cp-url');
          const modelIn = sheetEl.querySelector('#sheet-cp-model');
          const keyIn = sheetEl.querySelector('#sheet-cp-key');
          const listEl = sheetEl.querySelector('#sheet-cp-list');
          const wireList = () => {
            listEl.querySelectorAll('[data-cp-use]').forEach(btn => {
              btn.onclick = async () => {
                const targetId = btn.getAttribute('data-cp-use');
                if (!targetId) return;
                cancelFieldSaveTimers();
                liveModels = null;
                const curBase = main.querySelector('#ag-cfg-baseurl')?.value.trim();
                const curModel = readLiveModelVal();
                const saved = await saveAgentPatch({
                  provider: targetId,
                  ...(curBase !== undefined ? { prevBaseUrl: curBase } : {}),
                  ...(curModel ? { prevModel: curModel } : {}),
                }, true);
                if (saved?.ok && saved.config && (saved.config.hasApiKey || saved.config.keyRequired === false)) {
                  loadLiveModels(saved.config);
                }
                close();
              };
            });
            listEl.querySelectorAll('[data-cp-del]').forEach(btn => {
              btn.onclick = () => {
                const delId = btn.getAttribute('data-cp-del');
                const cp = (lastAgentCfg?.customProviders || []).find(x => x.id === delId);
                const label = cp?.name || delId;
                const doDelete = async () => {
                  cancelFieldSaveTimers();
                  liveModels = null;
                  await saveAgentPatch({ deleteCustomProvider: delId }, true);
                  listEl.innerHTML = renderListHtml();
                  wireList();
                };
                if (typeof confirmDlg === 'function') {
                  confirmDlg(tr('agent.delCustomProviderTitle'), tr('agent.delCustomProviderConfirm', { name: label }), doDelete);
                } else {
                  doDelete();
                }
              };
            });
          };
          wireList();
          sheetEl.querySelector('#sheet-cp-add')?.addEventListener('click', async () => {
            const name = (nameIn?.value || '').trim();
            if (!name) {
              if (typeof toast === 'function') toast(tr('agent.customProviderNameRequired'));
              nameIn?.focus?.();
              return;
            }
            const baseUrl = (urlIn?.value || '').trim();
            const model = (modelIn?.value || '').trim();
            const apiKey = (keyIn?.value || '').trim();
            cancelFieldSaveTimers();
            liveModels = null;
            const curBase = main.querySelector('#ag-cfg-baseurl')?.value.trim();
            const curModel = readLiveModelVal();
            const saved = await saveAgentPatch({
              addCustomProvider: { name, baseUrl, model },
              ...(apiKey ? { apiKey } : {}),
              ...(curBase !== undefined ? { prevBaseUrl: curBase } : {}),
              ...(curModel ? { prevModel: curModel } : {}),
            }, true);
            if (saved?.ok) {
              if (typeof toast === 'function') toast(tr('agent.customProviderAddedToast', { name }));
              if (saved.config && (saved.config.hasApiKey || saved.config.keyRequired === false)) {
                loadLiveModels(saved.config);
              }
              close();
            }
          });
          if (opts.focusName !== false) setTimeout(() => nameIn?.focus?.(), 30);
        },
      });
    };

    if (pSel) {
      pSel.onchange = async () => {
        const id = pSel.value;
        if (id === '__add_custom__') {
          pSel.value = lastAgentCfg?.provider || 'deepseek';
          pSel._gsSync?.();
          openProvidersSheet({ focusName: true });
          return;
        }
        cancelFieldSaveTimers();
        liveModels = null;
        const resEl = main.querySelector('#ag-cfg-testres');
        if (resEl) { resEl.style.color = ''; resEl.textContent = ''; }
        const curBase = main.querySelector('#ag-cfg-baseurl')?.value.trim();
        const curModel = readLiveModelVal();
        const saved = await saveAgentPatch({
          provider: id,
          ...(curBase !== undefined ? { prevBaseUrl: curBase } : {}),
          ...(curModel ? { prevModel: curModel } : {}),
        }, true);
        if (saved?.ok && saved.config && (saved.config.hasApiKey || saved.config.keyRequired === false)) {
          loadLiveModels(saved.config);
        }
      };
    }

    main.querySelector('#ag-cfg-manage-providers')?.addEventListener('click', () => {
      openProvidersSheet({ focusName: false });
    });

    const agBase = main.querySelector('#ag-cfg-baseurl');
    if (agBase) {
      agBase.oninput = () => {
        if (baseUrlSaveTimer) clearTimeout(baseUrlSaveTimer);
        baseUrlSaveTimer = setTimeout(() => {
          baseUrlSaveTimer = null;
          saveAgentPatch({ baseUrl: agBase.value.trim() }, true);
        }, 400);
      };
      agBase.onchange = async () => {
        if (baseUrlSaveTimer) { clearTimeout(baseUrlSaveTimer); baseUrlSaveTimer = null; }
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
    if (agModel) {
      agModel.oninput = () => {
        if (modelSaveTimer) clearTimeout(modelSaveTimer);
        modelSaveTimer = setTimeout(() => {
          modelSaveTimer = null;
          const v = agModel.value.trim();
          if (v) saveAgentPatch({ model: v }, true);
        }, 400);
      };
      agModel.onchange = () => {
        if (modelSaveTimer) { clearTimeout(modelSaveTimer); modelSaveTimer = null; }
        saveAgentPatch({ model: agModel.value.trim() }, true);
      };
    }

    const agKeyIn = main.querySelector('#ag-cfg-apikey');
    if (agKeyIn) {
      agKeyIn.onchange = async () => {
        const rawKey = (agKeyIn.value || '').trim();
        agKeyIn.value = '';
        if (!rawKey) {
          if (!lastAgentCfg?.hasApiKey) return;
          const r = await api.agentClearKey?.().catch(() => null);
          if (r?.ok && r.config) {
            syncAgentCfgUI(r.config);
            window.panvoAgentSidebar?.refreshConfig?.();
            if (typeof toast === 'function') toast(tr('agent.keyClearedToast'));
          }
          return;
        }
        const r = await saveAgentPatch({
          provider: lastAgentCfg?.provider,
          baseUrl: agBase?.value.trim() || lastAgentCfg?.baseUrl,
          model: agModel?.value.trim() || lastAgentCfg?.model,
          apiKey: rawKey,
        });
        if (r?.ok && r.config) {
          loadLiveModels(r.config);
        }
      };
    }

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
        if (resEl) { resEl.style.color = 'var(--ok)'; resEl.textContent = msg; }
        if (typeof toast === 'function') toast(msg);
      } else {
        const msg = tr('agent.testFailed', { error: r?.error || 'Unknown error' });
        if (resEl) { resEl.style.color = 'var(--err)'; resEl.textContent = msg; }
        if (typeof toast === 'function') toast(msg);
      }
    });

    main.querySelector('#ag-cfg-voice-quick-btn')?.addEventListener('click', async () => {
      const btn = main.querySelector('#ag-cfg-voice-quick-btn');
      if (btn) btn.disabled = true;
      try {
        const r = await api.agentVoiceEnableFromLlm?.().catch(err => ({ ok: false, error: err?.message || 'Error' }));
        if (!main.isConnected) return;
        if (r?.ok && r.config) {
          syncAgentCfgUI(r.config);
          window.panvoAgentSidebar?.refreshConfig?.();
          refreshVoiceCloudCatalog({ silent: true });
          const preset = agentPresets.find(x => x.id === r.config.provider);
          if (typeof toast === 'function') {
            toast(tr('agent.voiceQuickEnabledToast', { provider: r.providerLabel || preset?.label || '' }));
          }
        } else if (typeof toast === 'function') {
          toast(r?.error || tr('settings.actions.saveFailed'));
        }
      } finally {
        if (btn && main.isConnected) btn.disabled = false;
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
    main.querySelector('#ag-skills-manage-row')?.addEventListener('click', (e) => {
      if (e.target.closest('#ag-skill-new, #ag-skill-import')) return;
      openSkillsManageSheet();
    });
    main.querySelector('#ag-playbooks-manage-row')?.addEventListener('click', () => {
      openPlaybooksManageSheet();
    });
    main.querySelector('#ag-skill-new')?.addEventListener('click', (e) => {
      e.stopPropagation();
      openNewSkillSheet();
    });
    main.querySelector('#ag-skill-import')?.addEventListener('click', (e) => {
      e.stopPropagation();
      importSkillFileAndRefresh();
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
    main.querySelector('#ag-cfg-local-perms-row')?.addEventListener('click', () => {
      if (typeof aiPermProfileId !== 'undefined') aiPermProfileId = 'ai_default';
      setSubPage = 'privacy-ai-perms';
      if (typeof switchSettingsTab === 'function') switchSettingsTab(body, 'privacy', true);
    });
    main.querySelector('#ag-cfg-orb-enabled')?.addEventListener('click', () => {
      saveAgentPatch({ orbEnabled: !(lastAgentCfg?.orbEnabled !== false) }, true);
    });
    main.querySelector('#ag-cfg-reset-options')?.addEventListener('click', () => {
      const mkRow = (id, label, danger = false) => `
        <label style="display:flex;align-items:center;gap:10px;padding:7px 2px;cursor:pointer;font-size:13px;color:${danger ? 'var(--danger,#e5484d)' : 'var(--fg)'}">
          <input type="checkbox" id="${id}" style="width:15px;height:15px;accent-color:var(--danger,#e5484d);cursor:pointer">
          <span>${escHtml(label)}</span>
        </label>`;
      window.openSettingsSheet?.({
        title: tr('agent.resetOptionsTitle'),
        bodyHtml: `<div style="display:flex;flex-direction:column;gap:2px">
          ${mkRow('sheet-rst-disable', tr('agent.resetOptDisableAndClearApi'), true)}
          ${mkRow('sheet-rst-memory', tr('agent.resetOptMemory'))}
          ${mkRow('sheet-rst-skills', tr('agent.resetOptSkills'))}
          ${mkRow('sheet-rst-persona', tr('agent.resetOptPersona'))}
          ${mkRow('sheet-rst-history', tr('agent.resetOptHistoryAndUserData'))}
        </div>`,
        footHtml: `
          <button type="button" class="btn sm" data-sheet-close>${escHtml(tr('common.cancel'))}</button>
          <button type="button" class="btn danger sm" id="sheet-ag-reset-confirm" disabled>${escHtml(tr('agent.resetConfirmBtn'))}</button>`,
        onMount: (sheetEl, close) => {
          const confirmBtn = sheetEl.querySelector('#sheet-ag-reset-confirm');
          const boxes = ['#sheet-rst-disable', '#sheet-rst-memory', '#sheet-rst-skills', '#sheet-rst-persona', '#sheet-rst-history']
            .map(sel => sheetEl.querySelector(sel))
            .filter(Boolean);
          const syncBtn = () => {
            if (confirmBtn) confirmBtn.disabled = !boxes.some(cb => cb.checked);
          };
          boxes.forEach(cb => cb.addEventListener('change', syncBtn));
          confirmBtn?.addEventListener('click', async () => {
            const opts = {
              disableAndClearApi: Boolean(sheetEl.querySelector('#sheet-rst-disable')?.checked),
              memory: Boolean(sheetEl.querySelector('#sheet-rst-memory')?.checked),
              skills: Boolean(sheetEl.querySelector('#sheet-rst-skills')?.checked),
              persona: Boolean(sheetEl.querySelector('#sheet-rst-persona')?.checked),
              historyAndUserData: Boolean(sheetEl.querySelector('#sheet-rst-history')?.checked),
            };
            const r = await api.agentResetDefaults?.(opts).catch(() => null);
            if (r?.ok && r.config) {
              syncAgentCfgUI(r.config);
              if (opts.disableAndClearApi) {
                liveModels = null;
                Object.keys(liveVoiceCloudOverlay).forEach(k => delete liveVoiceCloudOverlay[k]);
                const resEl = main.querySelector('#ag-cfg-testres');
                if (resEl) { resEl.style.color = ''; resEl.textContent = ''; }
              }
              if (opts.memory) await refreshMemoryUI();
              if (opts.skills) await refreshSkillsUI();
              window.panvoAgentSidebar?.refreshConfig?.();
              if (typeof toast === 'function') toast(tr('agent.resetDoneToast'));
            } else if (typeof toast === 'function') {
              toast(r?.error || tr('settings.actions.saveFailed'));
            }
            close();
          });
        },
      });
    });
    main.querySelector('#ag-cfg-voice-speak')?.addEventListener('click', () => {
      saveAgentPatch({ voiceAutoSpeak: !lastAgentCfg?.voiceAutoSpeak }, true);
    });
    main.querySelector('#ag-cfg-voice-autosend')?.addEventListener('click', () => {
      saveAgentPatch({ voiceAutoSend: !(lastAgentCfg?.voiceAutoSend !== false) }, true);
    });
    const vModeSel = main.querySelector('#ag-cfg-voice-mode');
    if (vModeSel) {
      vModeSel.onchange = async () => {
        stopAllVoicePreviews();
        await saveAgentPatch({ voiceMode: vModeSel.value || 'system' }, true);
        if (vModeSel.value === 'local') refreshLocalVoiceStatus();
      };
    }
    const vNameSel = main.querySelector('#ag-cfg-voice-name');
    if (vNameSel) {
      vNameSel.onchange = () => saveAgentPatch({ voiceName: vNameSel.value || '' }, true);
    }
    const vLocalSel = main.querySelector('#ag-cfg-voice-local-model');
    if (vLocalSel) {
      vLocalSel.onchange = async () => {
        stopAllVoicePreviews();
        await saveAgentPatch({ voiceLocalModel: vLocalSel.value || 'zh_CN-huayan-medium' }, true);
        syncLocalVoiceUI(lastAgentCfg || {});
      };
    }
    main.querySelector('#ag-cfg-voice-local-install')?.addEventListener('click', async () => {
      const targetId = vLocalSel?.value || lastAgentCfg?.voiceLocalModel || 'zh_CN-huayan-medium';
      localDownloadProgress = { voiceId: targetId, stage: 'runtime', percent: 0 };
      syncLocalVoiceUI(lastAgentCfg || {});
      const res = await api.agentVoiceLocalInstall?.(targetId).catch(err => ({ ok: false, error: err?.message || String(err) }));
      localDownloadProgress = null;
      if (res?.ok) {
        if (res.status) localVoiceStatus = res.status;
        else await refreshLocalVoiceStatus();
        syncLocalVoiceUI(lastAgentCfg || {});
        if (typeof toast === 'function') toast(tr('agent.voiceLocalInstalledToast'));
      } else {
        syncLocalVoiceUI(lastAgentCfg || {});
        if (typeof toast === 'function') toast(tr('agent.voiceLocalInstallFailed', { error: res?.error || 'Network error' }));
      }
    });
    main.querySelector('#ag-cfg-voice-local-del')?.addEventListener('click', async () => {
      const targetId = vLocalSel?.value || lastAgentCfg?.voiceLocalModel || 'zh_CN-huayan-medium';
      stopAllVoicePreviews();
      const res = await api.agentVoiceLocalDelete?.(targetId).catch(() => null);
      if (res?.ok) {
        if (res.status) localVoiceStatus = res.status;
        else await refreshLocalVoiceStatus();
        syncLocalVoiceUI(lastAgentCfg || {});
        if (typeof toast === 'function') toast(tr('agent.voiceLocalDeletedToast'));
      }
    });
    main.querySelector('#ag-cfg-voice-local-stt-install')?.addEventListener('click', async () => {
      localSttProgress = { modelId: 'sense-voice-int8', stage: 'runtime', percent: 0 };
      syncLocalSttUI();
      const res = await api.agentVoiceLocalSttInstall?.('sense-voice-int8').catch(err => ({ ok: false, error: err?.message || String(err) }));
      localSttProgress = null;
      if (res?.ok) {
        if (res.status) localSttStatus = res.status;
        else await refreshLocalSttStatus();
        syncLocalSttUI();
        if (typeof toast === 'function') toast(tr('agent.voiceLocalSttInstalledToast'));
      } else {
        syncLocalSttUI();
        if (typeof toast === 'function') toast(tr('agent.voiceLocalSttInstallFailed', { error: res?.error || 'Network error' }));
      }
    });
    main.querySelector('#ag-cfg-voice-local-stt-del')?.addEventListener('click', async () => {
      const res = await api.agentVoiceLocalSttDelete?.('sense-voice-int8').catch(() => null);
      if (res?.ok) {
        if (res.status) localSttStatus = res.status;
        else await refreshLocalSttStatus();
        syncLocalSttUI();
        if (typeof toast === 'function') toast(tr('agent.voiceLocalSttDeletedToast'));
      }
    });
    const buildDoubaoModelChangePatch = (nextModel) => {
      const patch = { voiceCloudModel: nextModel };
      if ((lastAgentCfg?.voiceCloudProvider || '') !== 'doubao') return patch;
      const preset = voiceCloudPresets.find(x => x.id === 'doubao');
      const wantGroup = isDoubaoV3Model(nextModel) ? '3.0' : '2.0';
      const curVoice = String(lastAgentCfg?.voiceCloudVoiceId || '').trim();
      const allVoices = Array.isArray(preset?.voices) ? preset.voices : [];
      const matchedCur = allVoices.find(v => v.id === curVoice);
      if (!curVoice || (matchedCur && matchedCur.modelGroup && matchedCur.modelGroup !== wantGroup)) {
        const nextVoice = allVoices.find(v => v.modelGroup === wantGroup);
        if (nextVoice?.id) patch.voiceCloudVoiceId = nextVoice.id;
      }
      const curBase = String(lastAgentCfg?.voiceCloudBaseUrl || '').trim().replace(/\/+$/, '');
      const v3Base = preset?.baseUrl || 'https://' + ['voice', 'cn-beijing', 'volces', 'com'].join('.');
      const legacyBase = preset?.legacyBaseUrl || 'https://' + ['openspeech', 'bytedance', 'com'].join('.');
      if (!curBase || curBase === v3Base || curBase === legacyBase) {
        patch.voiceCloudBaseUrl = wantGroup === '3.0' ? v3Base : legacyBase;
      }
      return patch;
    };

    const vCloudProvSel = main.querySelector('#ag-cfg-voice-cloud-provider');
    if (vCloudProvSel) {
      vCloudProvSel.onchange = async () => {
        stopAllVoicePreviews();
        const nextPid = vCloudProvSel.value || 'fish';
        const r = await saveAgentPatch({ voiceCloudProvider: nextPid }, true);
        if (r?.ok && r.config?.hasVoiceCloudKey && ['minimax', 'fish', 'openai'].includes(nextPid)) {
          refreshVoiceCloudCatalog({ silent: true });
        }
      };
    }
    const vcKeyIn = main.querySelector('#ag-cfg-voice-cloud-key');
    if (vcKeyIn) {
      vcKeyIn.onchange = async () => {
        const rawKey = (vcKeyIn.value || '').trim();
        vcKeyIn.value = '';
        if (!rawKey) {
          if (!lastAgentCfg?.hasVoiceCloudKey) return;
          const r = await api.agentVoiceClearCloudKey?.().catch(() => null);
          if (r?.ok && r.config) {
            delete liveVoiceCloudOverlay[r.config.voiceCloudProvider];
            syncAgentCfgUI(r.config);
            window.panvoAgentSidebar?.refreshConfig?.();
            if (typeof toast === 'function') toast(tr('agent.keyClearedToast'));
          }
          return;
        }
        const r = await saveAgentPatch({ voiceCloudApiKey: rawKey });
        if (r?.ok && ['minimax', 'fish', 'openai'].includes(r.config?.voiceCloudProvider)) {
          refreshVoiceCloudCatalog({ silent: true });
        }
      };
    }
    main.querySelector('#ag-cfg-voice-cloud-refresh')?.addEventListener('click', () => {
      const kIn = main.querySelector('#ag-cfg-voice-cloud-key');
      const baseIn = main.querySelector('#ag-cfg-voice-cloud-baseurl');
      refreshVoiceCloudCatalog({
        silent: false,
        override: {
          voiceCloudProvider: vCloudProvSel?.value || lastAgentCfg?.voiceCloudProvider,
          voiceCloudBaseUrl: baseIn?.value.trim() || lastAgentCfg?.voiceCloudBaseUrl,
          voiceCloudApiKey: (kIn?.value || '').trim() || undefined,
        },
      });
    });
    const vcModelSel = main.querySelector('#ag-cfg-voice-cloud-model-sel');
    const vcModelIn = main.querySelector('#ag-cfg-voice-cloud-model');
    if (vcModelSel) {
      vcModelSel.onchange = () => {
        if (vcModelSel.value === '__custom__') {
          if (vcModelIn) { vcModelIn.style.display = ''; vcModelIn.focus(); }
          return;
        }
        if (vcModelIn) { vcModelIn.style.display = 'none'; vcModelIn.value = vcModelSel.value; }
        saveAgentPatch(buildDoubaoModelChangePatch(vcModelSel.value), true);
      };
    }
    if (vcModelIn) vcModelIn.onchange = () => saveAgentPatch(buildDoubaoModelChangePatch(vcModelIn.value.trim()), true);
    const vcVoiceSel = main.querySelector('#ag-cfg-voice-cloud-voice-sel');
    const vcVoiceIn = main.querySelector('#ag-cfg-voice-cloud-voice-id');
    if (vcVoiceSel) {
      vcVoiceSel.onchange = () => {
        if (vcVoiceSel.value === '__custom__') {
          if (vcVoiceIn) { vcVoiceIn.style.display = ''; vcVoiceIn.focus(); }
          return;
        }
        if (vcVoiceIn) { vcVoiceIn.style.display = 'none'; vcVoiceIn.value = vcVoiceSel.value; }
        saveAgentPatch({ voiceCloudVoiceId: vcVoiceSel.value }, true);
      };
    }
    if (vcVoiceIn) vcVoiceIn.onchange = () => saveAgentPatch({ voiceCloudVoiceId: vcVoiceIn.value.trim() }, true);
    const vcBaseIn = main.querySelector('#ag-cfg-voice-cloud-baseurl');
    if (vcBaseIn) vcBaseIn.onchange = () => saveAgentPatch({ voiceCloudBaseUrl: vcBaseIn.value.trim() }, true);
    main.querySelector('#ag-cfg-voice-cloud-reseturl')?.addEventListener('click', () => {
      const preset = voiceCloudPresets.find(x => x.id === (lastAgentCfg?.voiceCloudProvider || 'fish'));
      if (preset?.baseUrl) saveAgentPatch({ voiceCloudBaseUrl: preset.baseUrl });
    });
    const vRateEl = main.querySelector('#ag-cfg-voice-rate');
    const vRateValEl = main.querySelector('#ag-cfg-voice-rate-val');
    if (vRateEl) {
      vRateEl.oninput = () => {
        if (vRateValEl) vRateValEl.textContent = formatVoiceRate(vRateEl.value);
      };
      vRateEl.onchange = () => saveAgentPatch({ voiceRate: Number(vRateEl.value) }, true);
    }
    const runExternalPreview = async (mode, btnEl) => {
      if (voicePreviewing) {
        stopAllVoicePreviews();
        return;
      }
      stopAllVoicePreviews();
      const rVal = Number(vRateEl?.value ?? lastAgentCfg?.voiceRate ?? 1.05);
      const rate = Number.isFinite(rVal) ? Math.max(0.7, Math.min(1.6, rVal)) : 1.05;
      const payload = { mode, text: tr('agent.voicePreviewSample'), rate };
      if (mode === 'local') {
        payload.voiceLocalModel = vLocalSel?.value || lastAgentCfg?.voiceLocalModel;
      } else if (mode === 'cloud') {
        const kIn = main.querySelector('#ag-cfg-voice-cloud-key');
        payload.voiceCloudProvider = vCloudProvSel?.value || lastAgentCfg?.voiceCloudProvider;
        payload.voiceCloudBaseUrl = vcBaseIn?.value.trim() || lastAgentCfg?.voiceCloudBaseUrl;
        payload.voiceCloudModel = vcModelIn?.value.trim() || lastAgentCfg?.voiceCloudModel;
        payload.voiceCloudVoiceId = vcVoiceIn?.value.trim() ?? lastAgentCfg?.voiceCloudVoiceId;
        if (kIn?.value.trim()) payload.voiceCloudApiKey = kIn.value.trim();
      }
      const cloudErrEl = main.querySelector('#ag-cfg-voice-cloud-err');
      if (mode === 'cloud' && cloudErrEl) {
        cloudErrEl.style.display = 'none';
        cloudErrEl.textContent = '';
      }
      voicePreviewing = true;
      if (btnEl) { btnEl.disabled = true; btnEl.textContent = tr('agent.voicePreviewLoadingBtn'); }
      const res = await api.agentVoiceSynthesize?.(payload).catch(err => ({ ok: false, error: err?.message || String(err) }));
      if (!voicePreviewing || !main.isConnected) return;
      if (!res?.ok || !res.audioBase64) {
        stopAllVoicePreviews();
        const errMsg = tr('agent.voicePreviewFailed', { error: res?.error || 'Synthesis failed' });
        if (mode === 'cloud' && cloudErrEl) {
          cloudErrEl.textContent = errMsg;
          cloudErrEl.style.display = '';
        }
        if (typeof toast === 'function') toast(errMsg);
        return;
      }
      let url = window.PanvoAgentVoice?.base64ToAudioBlobUrl?.(res.audioBase64, res.mimeType || 'audio/mpeg') || '';
      if (!url && typeof atob === 'function' && typeof Blob === 'function' && typeof URL?.createObjectURL === 'function') {
        try {
          const bin = atob(res.audioBase64);
          const bytes = new Uint8Array(bin.length);
          for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
          url = URL.createObjectURL(new Blob([bytes], { type: res.mimeType || 'audio/mpeg' }));
        } catch {}
      }
      if (!url) {
        stopAllVoicePreviews();
        const errMsg = tr('agent.voicePreviewFailed', { error: 'Audio decode failed' });
        if (mode === 'cloud' && cloudErrEl) { cloudErrEl.textContent = errMsg; cloudErrEl.style.display = ''; }
        if (typeof toast === 'function') toast(errMsg);
        return;
      }
      voicePreviewBlobUrl = url;
      const audio = new Audio(url);
      if (Number.isFinite(Number(res.playbackRate)) && Number(res.playbackRate) > 0) {
        audio.playbackRate = Math.max(0.5, Math.min(2.0, Number(res.playbackRate)));
      }
      voicePreviewAudio = audio;
      if (btnEl) { btnEl.disabled = false; btnEl.textContent = tr('agent.voicePreviewStopBtn'); }
      audio.onended = stopAllVoicePreviews;
      audio.onerror = () => {
        stopAllVoicePreviews();
        const errMsg = tr('agent.voicePreviewFailed', { error: 'Audio playback error' });
        if (mode === 'cloud' && cloudErrEl) { cloudErrEl.textContent = errMsg; cloudErrEl.style.display = ''; }
        if (typeof toast === 'function') toast(errMsg);
      };
      audio.play().catch((err) => {
        stopAllVoicePreviews();
        const errMsg = tr('agent.voicePreviewFailed', { error: err?.message || 'Playback blocked' });
        if (mode === 'cloud' && cloudErrEl) { cloudErrEl.textContent = errMsg; cloudErrEl.style.display = ''; }
        if (typeof toast === 'function') toast(errMsg);
      });
    };
    const vPreviewBtn = main.querySelector('#ag-cfg-voice-preview');
    vPreviewBtn?.addEventListener('click', () => {
      const synth = typeof window !== 'undefined' ? window.speechSynthesis : null;
      if (!synth || typeof SpeechSynthesisUtterance !== 'function') return;
      if (voicePreviewing) {
        stopAllVoicePreviews();
        return;
      }
      stopAllVoicePreviews();
      const rawLang = store?.settings?.language || (typeof navigator !== 'undefined' && navigator.language) || 'zh-CN';
      const lang = window.PanvoAgentVoice?.normalizeTtsLang?.(rawLang) || rawLang;
      const utt = new SpeechSynthesisUtterance(tr('agent.voicePreviewSample'));
      utt.lang = lang;
      const rVal = Number(vRateEl?.value ?? lastAgentCfg?.voiceRate ?? 1.05);
      utt.rate = Number.isFinite(rVal) ? Math.max(0.7, Math.min(1.6, rVal)) : 1.05;
      const chosen = vNameSel?.value || lastAgentCfg?.voiceName || '';
      let picked = window.PanvoAgentVoice?.pickSystemVoice?.(synth, lang, chosen) || null;
      if (!picked && chosen && typeof synth.getVoices === 'function') {
        picked = (synth.getVoices() || []).find(v => v && (v.voiceURI === chosen || v.name === chosen)) || null;
      }
      if (picked) utt.voice = picked;
      voicePreviewing = true;
      vPreviewBtn.textContent = tr('agent.voicePreviewStopBtn');
      utt.onend = stopAllVoicePreviews;
      utt.onerror = stopAllVoicePreviews;
      try { synth.speak(utt); } catch { stopAllVoicePreviews(); }
    });
    const vLocalPrevBtn = main.querySelector('#ag-cfg-voice-local-preview');
    vLocalPrevBtn?.addEventListener('click', () => runExternalPreview('local', vLocalPrevBtn));
    const vCloudPrevBtn = main.querySelector('#ag-cfg-voice-cloud-preview');
    vCloudPrevBtn?.addEventListener('click', () => runExternalPreview('cloud', vCloudPrevBtn));
    if (typeof window !== 'undefined' && window.speechSynthesis) {
      if (window._panvoAgVoicesChangedHandler) {
        try { window.speechSynthesis.removeEventListener('voiceschanged', window._panvoAgVoicesChangedHandler); } catch {}
        window._panvoAgVoicesChangedHandler = null;
      }
      const onVoicesChanged = () => {
        if (!main.isConnected) {
          try { window.speechSynthesis.removeEventListener('voiceschanged', onVoicesChanged); } catch {}
          if (window._panvoAgVoicesChangedHandler === onVoicesChanged) window._panvoAgVoicesChangedHandler = null;
          return;
        }
        syncVoiceSelect(lastAgentCfg?.voiceName || '');
      };
      window._panvoAgVoicesChangedHandler = onVoicesChanged;
      try { window.speechSynthesis.addEventListener('voiceschanged', onVoicesChanged); } catch {}
    }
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
