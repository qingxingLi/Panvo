// Panvo Built-in AI Personal Assistant — Ant Design X (RICH Paradigm) UI Components
(() => {
  'use strict';

  function uiIcon(name) {
    const map = {
      menu: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><path d="M4 6h12M4 10h12M4 14h12"/></svg>',
      upload: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4.5v11M4.5 10h11"/></svg>',
      file: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h5.5L15 7v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><path d="M11.5 3.5V7H15"/></svg>',
      image: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="13" height="11" rx="2"/><circle cx="7.5" cy="8.5" r="1.2"/><path d="M4.5 13.5l3.5-3.2 2.8 2.5 2.2-1.8 2.5 2.5"/></svg>',
      new: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M10 4.5v11M4.5 10h11"/></svg>',
      history: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M10 6.8V10l2.2 1.4"/></svg>',
      settings: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="2.6"/><path d="M10 3.4v1.7M10 14.9v1.7M3.4 10h1.7M14.9 10h1.7M5.3 5.3l1.2 1.2M13.5 13.5l1.2 1.2M14.7 5.3l-1.2 1.2M6.5 13.5l-1.2 1.2"/></svg>',
      close: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><path d="M5.5 5.5l9 9M14.5 5.5l-9 9"/></svg>',
      page: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M6 3.5h5.5L15 7v9.5a1 1 0 0 1-1 1H6a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><path d="M11.5 3.5V7H15"/></svg>',
      folder: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 6.2a1.6 1.6 0 0 1 1.6-1.6h3.5l1.6 1.8h5.3a1.6 1.6 0 0 1 1.6 1.6v6.2a1.6 1.6 0 0 1-1.6 1.6H4.8a1.6 1.6 0 0 1-1.6-1.6V6.2z"/></svg>',
      slash: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M11.2 2.8L4.8 11h4.8l-.8 6.2L15.2 9h-4.8l.8-6.2z"/></svg>',
      send: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 15.5V5M5.5 9.2L10 4.7l4.5 4.5"/></svg>',
      stop: '<svg viewBox="0 0 20 20" width="13" height="13" fill="currentColor"><rect x="5.5" y="5.5" width="9" height="9" rx="2"/></svg>',
      copy: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><rect x="7" y="7" width="9" height="9" rx="2"/><path d="M13 7V5.5A1.5 1.5 0 0 0 11.5 4h-6A1.5 1.5 0 0 0 4 5.5v6A1.5 1.5 0 0 0 5.5 13H7"/></svg>',
      check: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10.5l3.5 3.5 7.5-8"/></svg>',
      retry: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 10a5.5 5.5 0 1 1 1.4 3.7"/><path d="M4.5 6.5V10H8"/></svg>',
      thumbUp: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 9V16.5H4.5A1 1 0 0 1 3.5 15.5V10a1 1 0 0 1 1-1h3zm0 0l2.4-5.2a1.4 1.4 0 0 1 2.6.6V8h3.3a1.2 1.2 0 0 1 1.2 1.4l-.9 5.5a1.5 1.5 0 0 1-1.5 1.3H7.5"/></svg>',
      thumbDown: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 11V3.5h3a1 1 0 0 1 1 1v5.5a1 1 0 0 1-1 1h-3zm0 0l-2.4 5.2a1.4 1.4 0 0 1-2.6-.6V12H4.2a1.2 1.2 0 0 1-1.2-1.4l.9-5.5a1.5 1.5 0 0 1 1.5-1.3h7.1"/></svg>',
      edit: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M13.5 3.8l2.7 2.7-8.7 8.7H4.8v-2.7l8.7-8.7z"/></svg>',
      trash: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 6h11M8 6V4.2h4V6M6.5 6l.7 9.5h5.6L13.5 6"/></svg>',
      search: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><circle cx="9" cy="9" r="5"/><path d="M13 13l3.5 3.5"/></svg>',
      down: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M10 4.5v10M5.5 10.5L10 15l4.5-4.5"/></svg>',
      doc: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M5.5 3.5h6L15 7v9.5a1 1 0 0 1-1 1h-8.5a1 1 0 0 1-1-1v-12a1 1 0 0 1 1-1z"/><path d="M7.5 10.5h5M7.5 13.5h3.5"/></svg>',
      translate: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M3.5 5.5h7M7 3.8v1.7M4.5 5.5c.6 2.8 2.2 4.8 4.8 6.2M9.5 5.5c-.6 2.6-2.4 4.8-5.3 6.2"/><path d="M11.2 16l2.6-6.8L16.5 16M12.1 13.8h3.5"/></svg>',
      compare: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.2" y="4.2" width="5.6" height="11.6" rx="1.5"/><rect x="11.2" y="4.2" width="5.6" height="11.6" rx="1.5"/></svg>',
      globe: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><circle cx="10" cy="10" r="6.5"/><path d="M3.8 10h12.4M10 3.5c1.8 2 2.7 4.2 2.7 6.5S11.8 14.5 10 16.5M10 3.5C8.2 5.5 7.3 7.7 7.3 10s.9 4.5 2.7 6.5"/></svg>',
      list: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round"><path d="M7.5 6h8M7.5 10h8M7.5 14h8M4.5 6h.01M4.5 10h.01M4.5 14h.01"/></svg>',
      form: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.5" width="13" height="11" rx="2.5"/><path d="M6.8 8.5h6.4M6.8 12h4"/></svg>',
      brain: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M8 4.5a2.5 2.5 0 0 0-4.2 1.8A2.5 2.5 0 0 0 3.5 11a2.5 2.5 0 0 0 2 4.3A2.3 2.3 0 0 0 10 15.5V4.5a2 2 0 0 0-2 0zm4 0a2.5 2.5 0 0 1 4.2 1.8A2.5 2.5 0 0 1 16.5 11a2.5 2.5 0 0 1-2 4.3A2.3 2.3 0 0 1 10 15.5V4.5a2 2 0 0 1 2 0z"/></svg>',
      err: '<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round"><path d="M6 6l8 8M14 6l-8 8"/></svg>',
      shield: '<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3l6 2.5v4.3c0 3.6-2.5 6.4-6 7.4-3.5-1-6-3.8-6-7.4V5.5L10 3z"/></svg>',
      back: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 4.5L7 10l5.5 5.5"/></svg>',
      chevronRight: '<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M7.5 4.8L12.7 10l-5.2 5.2"/></svg>',
      chevronDown: '<svg viewBox="0 0 20 20" width="12" height="12" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round" stroke-linejoin="round"><path d="M5.2 7.8L10 12.6l4.8-4.8"/></svg>',
      externalLink: '<svg viewBox="0 0 20 20" width="11" height="11" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M11.5 4.5h4v4M15.5 4.5l-6.5 6.5M14.5 11.5v3a1 1 0 0 1-1 1h-8a1 1 0 0 1-1-1v-8a1 1 0 0 1 1-1h3"/></svg>',
      export: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M10 3.5v8.5M6.8 6.8L10 3.5l3.2 3.3"/><path d="M4.5 12.5v2.8a1.2 1.2 0 0 0 1.2 1.2h8.6a1.2 1.2 0 0 0 1.2-1.2v-2.8"/></svg>',
      quote: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linecap="round" stroke-linejoin="round"><path d="M4.5 9.5h4v4.5h-4zM4.5 9.5c0-2.5 1.4-4 3.5-4.5M11.5 9.5h4v4.5h-4zM11.5 9.5c0-2.5 1.4-4 3.5-4.5"/></svg>',
      mic: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="7.5" y="3.2" width="5" height="8.6" rx="2.5"/><path d="M4.8 9.8a5.2 5.2 0 0 0 10.4 0M10 15v2.2M7.6 17.2h4.8"/></svg>',
      micOff: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 9.2V5.7a2.5 2.5 0 0 0-4.4-1.6M7.5 7.5v1.8a2.5 2.5 0 0 0 4 2M4.8 9.8a5.2 5.2 0 0 0 8.5 4M15.2 9.8a5.1 5.1 0 0 1-.4 2M10 15v2.2M7.6 17.2h4.8M3.5 3.5l13 13"/></svg>',
      phoneOff: '<svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round"><path d="M3.2 12.2c2.1-2.1 5-3.2 6.8-3.2s4.7 1.1 6.8 3.2c.5.5.5 1.3 0 1.8l-1.1 1.1c-.4.4-1.1.5-1.6.2l-1.8-1a1 1 0 0 1-.5-.9v-1.2c-.6-.2-1.2-.2-1.8-.2s-1.2 0-1.8.2v1.2a1 1 0 0 1-.5.9l-1.8 1c-.5.3-1.2.2-1.6-.2l-1.1-1.1a1.25 1.25 0 0 1 0-1.8z"/></svg>',
      minimize: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3.5v4h4M16.5 3.5l-4.5 4.5M7.5 16.5v-4h-4M3.5 16.5l4.5-4.5"/></svg>',
      chat: '<svg viewBox="0 0 20 20" width="15" height="15" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M4.2 5.2h11.6a1.4 1.4 0 0 1 1.4 1.4v7a1.4 1.4 0 0 1-1.4 1.4H8.6l-3.4 2.4V15H4.2a1.4 1.4 0 0 1-1.4-1.4v-7a1.4 1.4 0 0 1 1.4-1.4z"/><path d="M6.8 8.8h6.4M6.8 11.4h4.2"/></svg>',
      voiceCall: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.85" stroke-linecap="round"><path d="M4 8.5v3M7 6v8M10 4v12M13 6.5v7M16 8.5v3"/></svg>',
      volume: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><path d="M3.8 8h2.8l3.6-3.2v10.4L6.6 12H3.8a.8.8 0 0 1-.8-.8V8.8a.8.8 0 0 1 .8-.8z"/><path d="M13 7.5a3.5 3.5 0 0 1 0 5M15.2 5.6a6.2 6.2 0 0 1 0 8.8"/></svg>',
      volumeStop: '<svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" stroke-width="1.75" stroke-linecap="round" stroke-linejoin="round"><rect x="5.5" y="5.5" width="9" height="9" rx="2" fill="currentColor"/></svg>',
      pin: '<svg viewBox="0 0 20 20" width="13" height="13" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><path d="M12.5 3.5l4 4-2.2 2.2-1.8-.6-3.3 3.3.6 2.1-1.3 1.3-2.6-2.6-2.9 2.9-.5-.5 2.9-2.9-2.6-2.6 1.3-1.3 2.1.6 3.3-3.3-.6-1.8 2.2-2.2z"/></svg>',
      multiSelect: '<svg viewBox="0 0 20 20" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round"><rect x="3.5" y="4.2" width="10.5" height="10.5" rx="2.2"/><path d="M6.5 9.5l2 2 3.5-3.8"/><path d="M7 16.8h8a2 2 0 0 0 2-2V7"/></svg>',
    };
    return map[name] || '';
  }

  let robotSvgSeq = 0;

  function robotHeroSvg() {
    const uid = `agRh${++robotSvgSeq}`;
    return `<svg class="ag-robot-svg" xmlns="http://www.w3.org/2000/svg" viewBox="0 0 420 420" role="img" aria-label="Panvo Robot Head Animated Avatar">
      <defs>
        <linearGradient id="${uid}Frame" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#3F4754"/>
          <stop offset="32%" stop-color="#1E242D"/>
          <stop offset="70%" stop-color="#13171D"/>
          <stop offset="100%" stop-color="#2E3540"/>
        </linearGradient>
        <linearGradient id="${uid}Shell" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#F8FAFC"/>
          <stop offset="55%" stop-color="#E2E8F0"/>
          <stop offset="100%" stop-color="#CBD5E1"/>
        </linearGradient>
        <linearGradient id="${uid}Eye" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stop-color="#334155"/>
          <stop offset="100%" stop-color="#0F172A"/>
        </linearGradient>
        <linearGradient id="${uid}Sheen" x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stop-color="#FFFFFF" stop-opacity="0"/>
          <stop offset="45%" stop-color="#FFFFFF" stop-opacity="0.34"/>
          <stop offset="55%" stop-color="#FFFFFF" stop-opacity="0.48"/>
          <stop offset="100%" stop-color="#FFFFFF" stop-opacity="0"/>
        </linearGradient>
        <radialGradient id="${uid}Shadow" cx="50%" cy="50%" r="50%">
          <stop offset="0%" stop-color="#0F172A" stop-opacity="0.22"/>
          <stop offset="100%" stop-color="#0F172A" stop-opacity="0"/>
        </radialGradient>
        <filter id="${uid}Drop" x="-20%" y="-20%" width="140%" height="150%">
          <feDropShadow dx="0" dy="10" stdDeviation="9" flood-color="#0F172A" flood-opacity="0.16"/>
        </filter>
        <clipPath id="${uid}Clip">
          <rect x="81" y="131" width="258" height="138" rx="31"/>
        </clipPath>
      </defs>
      <ellipse class="ag-rh-shadow" cx="210" cy="332" rx="92" ry="12" fill="url(#${uid}Shadow)"/>
      <g class="ag-rh-float">
        <g class="ag-rh-tilt" filter="url(#${uid}Drop)">
          <rect x="72" y="122" width="276" height="156" rx="38" fill="url(#${uid}Shell)" stroke="url(#${uid}Frame)" stroke-width="11"/>
          <rect x="82" y="132" width="256" height="136" rx="30" fill="none" stroke="#FFFFFF" stroke-width="2.5" opacity="0.78"/>
          <g clip-path="url(#${uid}Clip)">
            <g class="ag-rh-look">
              <g class="ag-rh-blink">
                <rect x="143" y="164" width="28" height="44" rx="14" fill="url(#${uid}Eye)"/>
                <circle cx="152" cy="177" r="4.4" fill="#FFFFFF" opacity="0.94"/>
                <rect x="249" y="164" width="28" height="44" rx="14" fill="url(#${uid}Eye)"/>
                <circle cx="258" cy="177" r="4.4" fill="#FFFFFF" opacity="0.94"/>
              </g>
            </g>
            <path class="ag-rh-smile" d="M 181 226 Q 210 245 239 226" fill="none" stroke="#334155" stroke-width="8" stroke-linecap="round"/>
            <rect class="ag-rh-sheen" x="72" y="112" width="90" height="176" fill="url(#${uid}Sheen)"/>
          </g>
        </g>
      </g>
    </svg>`;
  }

  function isVideoAvatarUrl(kind) {
    if (typeof kind !== 'string') return false;
    return /^(file|blob):\/\/[^\s"'<>]+\.(mp4|webm|mov)(\?|$)/i.test(kind) || /^blob:[^\s"'<>]+#video$/i.test(kind);
  }

  function isCustomAvatarUrl(kind) {
    if (typeof kind !== 'string') return false;
    return /^data:image\/(png|jpeg|jpg|webp|gif);base64,/i.test(kind)
      || /^file:\/\/[^\s"'<>]+\.(mp4|webm|mov|gif|webp|png|jpe?g)(\?|$)/i.test(kind)
      || /^blob:/i.test(kind);
  }

  function renderConfiguredAvatar(kind, opts = {}) {
    const poster = typeof opts?.poster === 'string' && /^data:image\//i.test(opts.poster) ? opts.poster : '';
    const reduceMotion = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches;
    if (isVideoAvatarUrl(kind)) {
      if ((opts?.staticOnly || reduceMotion) && poster) {
        return `<img class="ag-custom-av-img" src="${poster.replace(/"/g, '&quot;')}" alt="avatar">`;
      }
      const cleanSrc = kind.replace(/#video$/i, '').replace(/"/g, '&quot;');
      const posterAttr = poster ? ` poster="${poster.replace(/"/g, '&quot;')}"` : '';
      return `<video class="ag-custom-av-img ag-custom-av-video" src="${cleanSrc}"${posterAttr} autoplay loop muted playsinline disablepictureinpicture></video>`;
    }
    if (isCustomAvatarUrl(kind)) {
      if (opts?.staticOnly && poster && /\.gif(\?|$)/i.test(kind)) {
        return `<img class="ag-custom-av-img" src="${poster.replace(/"/g, '&quot;')}" alt="avatar">`;
      }
      const safeSrc = kind.replace(/"/g, '&quot;');
      return `<img class="ag-custom-av-img" src="${safeSrc}" alt="avatar">`;
    }
    return robotHeroSvg();
  }

  function avatarSvg(kind, opts) {
    return renderConfiguredAvatar(kind, opts);
  }

  function renderWelcome(cfg, tr, escHtml) {
    const name = cfg?.assistantName || tr('agent.title');
    const model = cfg?.model || '';
    return `<div class="ag-welcome">
      <div class="ag-welcome-glow"></div>
      <div class="ag-welcome-top">
        <div class="ag-welcome-icon">${avatarSvg(cfg?.assistantAvatar, { poster: cfg?.assistantAvatarPoster })}</div>
        <div class="ag-welcome-copy">
          <div class="ag-welcome-title-row">
            <h4>${escHtml(tr('agent.welcomeTitle'))}</h4>
            <span class="ag-welcome-badge">${uiIcon('shield')}<span>${escHtml(tr('agent.isolatedBadge'))}</span></span>
          </div>
          <p>${escHtml(tr('agent.welcomeDesc'))}</p>
        </div>
      </div>
      ${model ? `<div class="ag-welcome-meta"><span class="ag-meta-pill">${escHtml(name)}</span><span class="ag-meta-pill mono">${escHtml(model)}</span></div>` : ''}
    </div>`;
  }

  function renderPrompts(tr, escHtml) {
    const promptCards = [
      { icon: 'doc', title: tr('agent.prompt1Title'), desc: tr('agent.prompt1Desc') },
      { icon: 'globe', title: tr('agent.prompt2Title'), desc: tr('agent.prompt2Desc') },
      { icon: 'list', title: tr('agent.prompt3Title'), desc: tr('agent.prompt3Desc') },
      { icon: 'form', title: tr('agent.prompt4Title'), desc: tr('agent.prompt4Desc') },
    ];
    return `<div class="ag-prompts-wrap">
      <div class="ag-prompts-grid">
        ${promptCards.map((p, idx) => `
          <button type="button" class="ag-prompt-card" data-ag-prompt="${idx}" style="--ag-stagger:${idx}">
            <span class="ag-prompt-ico">${uiIcon(p.icon)}</span>
            <span class="ag-prompt-title">${escHtml(p.title)}</span>
            <span class="ag-prompt-desc">${escHtml(p.desc)}</span>
          </button>`).join('')}
      </div>
    </div>`;
  }

  function renderEmptyState(cfg, tr, escHtml) {
    return `<div class="ag-awakening">
      <div class="ag-empty-hero">
        <div class="ag-empty-av">${avatarSvg(cfg?.assistantAvatar, { poster: cfg?.assistantAvatarPoster })}</div>
        <div class="ag-empty-greeting">${escHtml(tr('agent.emptyGreeting'))}</div>
      </div>
      ${renderPrompts(tr, escHtml)}
    </div>`;
  }

  function groupSessionsByDate(sessions, tr) {
    const now = new Date();
    const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
    const startYesterday = startToday - 86400000;
    const groups = { today: [], yesterday: [], earlier: [] };
    for (const s of sessions) {
      const ts = Number(s.updatedAt || s.createdAt || 0);
      if (ts >= startToday) groups.today.push(s);
      else if (ts >= startYesterday) groups.yesterday.push(s);
      else groups.earlier.push(s);
    }
    return [
      { label: tr('agent.groupToday'), items: groups.today },
      { label: tr('agent.groupYesterday'), items: groups.yesterday },
      { label: tr('agent.groupEarlier'), items: groups.earlier },
    ].filter(g => g.items.length > 0);
  }

  function fmtSessionTime(ts, tr) {
    const n = Number(ts) || 0;
    if (!n) return '';
    const diff = Math.max(0, Date.now() - n);
    if (diff < 60000) return tr('agent.timeJustNow');
    if (diff < 3600000) return tr('agent.timeMinsAgo', { n: Math.floor(diff / 60000) });
    if (diff < 86400000) return tr('agent.timeHoursAgo', { n: Math.floor(diff / 3600000) });
    return tr('agent.timeDaysAgo', { n: Math.floor(diff / 86400000) });
  }

  function renderConversations(sessions, currentSessionId, searchQuery, tr, escHtml, opts) {
    const o = opts && typeof opts === 'object' ? opts : {};
    const selectMode = Boolean(o.selectMode);
    const selectedIds = o.selectedIds instanceof Set ? o.selectedIds : new Set();
    const pinnedIds = o.pinnedIds instanceof Set ? o.pinnedIds : new Set();
    const q = String(searchQuery || '').trim().toLowerCase();
    const filtered = q
      ? sessions.filter(s => String(s.title || '').toLowerCase().includes(q))
      : sessions;
    const pinnedItems = filtered.filter(s => pinnedIds.has(s.id));
    const regularItems = filtered.filter(s => !pinnedIds.has(s.id));
    const groups = [];
    if (pinnedItems.length) {
      groups.push({ label: tr('agent.groupPinned'), items: pinnedItems, pinned: true });
    }
    groups.push(...groupSessionsByDate(regularItems, tr));
    if (!groups.length) {
      return `<div class="ag-sessions-empty">${escHtml(tr('agent.sessionsEmpty'))}</div>`;
    }
    return groups.map(g => `
      <div class="ag-sess-group${g.pinned ? ' is-pinned' : ''}">
        <div class="ag-sess-group-lbl">${g.pinned ? `<span class="ag-sess-group-ico">${uiIcon('pin')}</span>` : ''}<span>${escHtml(g.label)}</span></div>
        ${g.items.map(s => {
          const tm = fmtSessionTime(s.updatedAt || s.createdAt, tr);
          const titleText = s.title || tr('agent.sessionUntitled');
          const isActive = s.id === currentSessionId;
          const isSelected = selectedIds.has(s.id);
          const isPinned = pinnedIds.has(s.id);
          return `
          <div class="ag-sess-item${isActive ? ' active' : ''}${selectMode ? ' selecting' : ''}${isSelected ? ' selected' : ''}${isPinned ? ' pinned' : ''}" data-ag-sess="${escHtml(s.id)}"${selectMode ? ` role="checkbox" aria-checked="${isSelected ? 'true' : 'false'}"` : ''}>
            ${selectMode ? `<span class="ag-sess-check${isSelected ? ' checked' : ''}">${isSelected ? uiIcon('check') : ''}</span>` : ''}
            ${!selectMode && isPinned ? `<span class="ag-sess-pin-ico" title="${escHtml(tr('agent.groupPinned'))}">${uiIcon('pin')}</span>` : ''}
            <span class="ag-sess-title" title="${escHtml(titleText)}">${escHtml(titleText)}</span>
            ${!selectMode && tm ? `<span class="ag-sess-time">${escHtml(tm)}</span>` : ''}
            ${!selectMode ? `<span class="ag-sess-ops">
              <button type="button" class="ag-sess-op" data-ag-rename="${escHtml(s.id)}" title="${escHtml(tr('agent.sessionRename'))}">${uiIcon('edit')}</button>
              <button type="button" class="ag-sess-op del" data-ag-del="${escHtml(s.id)}" title="${escHtml(tr('agent.sessionDelete'))}">${uiIcon('close')}</button>
            </span>` : ''}
          </div>`;
        }).join('')}
      </div>`).join('');
  }

  function renderThinkBlock(thinkText, isStreaming, tr, escHtml, openByDefault = false) {
    if (!thinkText) return '';
    const title = isStreaming ? tr('agent.thinkingLabel') : tr('agent.thoughtLabel');
    return `<details class="ag-think${isStreaming ? ' live' : ''}"${(isStreaming || openByDefault) ? ' open' : ''}>
      <summary>
        <span class="ag-think-ico">${uiIcon('brain')}</span>
        <span>${escHtml(title)}</span>
      </summary>
      <div class="ag-think-body">${escHtml(thinkText)}</div>
    </details>`;
  }

  function formatStepSummaryLine(steps, isRunning, tr) {
    const toolSteps = steps.filter(s => s && s.kind !== 'thought');
    const latest = [...toolSteps].reverse().find(s => s.running) || toolSteps[toolSteps.length - 1] || steps[steps.length - 1];
    const stepCount = toolSteps.length || steps.length;
    const name = String(latest?.name || '').toLowerCase();
    const rawBrief = String(latest?.brief || '');
    const urlMatch = rawBrief.match(/https?:\/\/[^\s)]+/);
    let target = '';
    if (urlMatch) {
      try { target = new URL(urlMatch[0]).hostname; } catch { target = urlMatch[0]; }
    }
    let label = '';
    if (name.includes('open') || name.includes('navigate')) {
      label = target ? tr('agent.toolOpened', { target }) : tr('agent.toolRan', { name: latest?.name || 'tool' });
    } else if (name.includes('snapshot') || name.includes('screenshot')) {
      label = target ? tr('agent.toolOpened', { target }) : tr('agent.toolReadPage');
    } else if (name.includes('click')) {
      label = tr('agent.toolClicked');
    } else if (name.includes('type') || name.includes('paste')) {
      label = tr('agent.toolTyped');
    } else if (name === 'agent_install_skill') {
      label = tr('agent.toolInstalledSkill');
    } else if (name.includes('skill')) {
      label = tr('agent.toolManagedSkills');
    } else if (name.includes('download')) {
      label = tr('agent.toolCheckedDownloads');
    } else if (name.includes('conversation')) {
      label = tr('agent.toolSearchedConversations');
    } else if (name.includes('memory')) {
      label = tr('agent.toolUpdatedMemory');
    } else if (name === 'agent_run_shell') {
      label = tr('agent.toolRanShell');
    } else if (name === 'agent_run_code') {
      label = tr('agent.toolRanCode');
    } else if (name === 'agent_workspace_file') {
      label = tr('agent.toolAccessedFile');
    } else if (target) {
      label = tr('agent.toolOpened', { target });
    } else if (latest?.name) {
      label = tr('agent.toolRan', { name: latest.name });
    } else {
      label = isRunning ? tr('agent.thoughtRunning') : tr('agent.thoughtDone', { count: steps.length });
    }
    if (stepCount > 1) {
      label += ` · ${tr('agent.toolStepsMore', { count: stepCount })}`;
    }
    return label;
  }

  function normalizeModelGroups(options, tr) {
    const list = Array.isArray(options) ? options : [];
    const groupMap = new Map();
    const fallbackGroup = tr('agent.modelLabel');
    const pushItem = (groupName, raw) => {
      const item = typeof raw === 'string'
        ? { id: raw, label: raw }
        : {
            id: String(raw?.id ?? raw?.value ?? raw?.model ?? '').trim(),
            label: String(raw?.label ?? raw?.name ?? raw?.id ?? raw?.value ?? '').trim(),
            badge: raw?.badge ? String(raw.badge) : '',
          };
      if (!item.id) return;
      const gKey = String(groupName || fallbackGroup).trim() || fallbackGroup;
      if (!groupMap.has(gKey)) groupMap.set(gKey, []);
      groupMap.get(gKey).push(item);
    };
    for (const entry of list) {
      if (entry && Array.isArray(entry.items)) {
        const gLabel = entry.label || entry.group || entry.provider || fallbackGroup;
        for (const sub of entry.items) pushItem(gLabel, sub);
      } else if (entry && typeof entry === 'object') {
        pushItem(entry.group || entry.provider || fallbackGroup, entry);
      } else if (typeof entry === 'string') {
        pushItem(fallbackGroup, entry);
      }
    }
    return [...groupMap.entries()].map(([label, items]) => ({ label, items }));
  }

  function renderModelPickerList(groups, currentValue, query, tr, escHtml) {
    const normalized = normalizeModelGroups(groups, tr);
    const q = String(query || '').trim().toLowerCase();
    const cur = String(currentValue || '');
    const filtered = normalized
      .map(g => ({
        label: g.label,
        items: q
          ? g.items.filter(it =>
              it.label.toLowerCase().includes(q) ||
              it.id.toLowerCase().includes(q) ||
              g.label.toLowerCase().includes(q) ||
              (it.badge && it.badge.toLowerCase().includes(q))
            )
          : g.items,
      }))
      .filter(g => g.items.length > 0);
    if (!filtered.length) {
      const emptyText = q
        ? tr('agent.modelNoMatch', { query: String(query || '').trim() })
        : tr('agent.statusUnconfiguredShort');
      return `<div class="ag-model-empty">${escHtml(emptyText)}</div>`;
    }
    return filtered.map(g => `
      <div class="ag-model-group" data-ag-model-group="${escHtml(g.label)}">
        <div class="ag-model-group-hd">${escHtml(g.label)}</div>
        <div class="ag-model-group-items">
          ${g.items.map(it => {
            const active = it.id === cur;
            return `<button type="button" class="ag-model-opt${active ? ' active' : ''}" role="option" aria-selected="${active ? 'true' : 'false'}" data-ag-model-value="${escHtml(it.id)}" data-ag-model-group="${escHtml(g.label)}">
              <span class="ag-model-opt-main">
                <span class="ag-model-opt-name" title="${escHtml(it.label)}">${escHtml(it.label)}</span>
                ${it.badge ? `<span class="ag-model-opt-badge">${escHtml(it.badge)}</span>` : ''}
              </span>
              <span class="ag-model-opt-check">${uiIcon('check')}</span>
            </button>`;
          }).join('')}
        </div>
      </div>`).join('');
  }

  function renderModelPicker(opts, tr, escHtml) {
    const cfg = opts && typeof opts === 'object' ? opts : {};
    const currentValue = String(cfg.value || '');
    const query = String(cfg.query || '');
    const isOpen = Boolean(cfg.open);
    const isDisabled = Boolean(cfg.disabled);
    const groups = normalizeModelGroups(cfg.groups || cfg.options || [], tr);
    let selectedLabel = String(cfg.label || '');
    if (!selectedLabel && currentValue) {
      for (const g of groups) {
        const hit = g.items.find(it => it.id === currentValue);
        if (hit) { selectedLabel = hit.label; break; }
      }
    }
    const displayLabel = selectedLabel || currentValue || tr('agent.statusUnconfiguredShort');
    const pickerTitle = tr('agent.sidebarModelTitle');
    return `<div class="ag-model-picker${isOpen ? ' open' : ''}${isDisabled ? ' is-disabled' : ''}" data-ag-model-picker="1" data-ag-model-current="${escHtml(currentValue)}">
      <button type="button" class="ag-model-trigger" data-ag-model-trigger="1" aria-haspopup="listbox" aria-expanded="${isOpen ? 'true' : 'false'}" title="${escHtml(pickerTitle)}"${isDisabled ? ' disabled' : ''}>
        <span class="ag-model-trigger-dot"></span>
        <span class="ag-model-trigger-label">${escHtml(displayLabel)}</span>
        <span class="ag-model-trigger-chev">${uiIcon('chevronDown')}</span>
      </button>
      <div class="ag-model-pop" data-ag-model-pop="1" role="dialog" aria-label="${escHtml(pickerTitle)}">
        <div class="ag-model-search">
          ${uiIcon('search')}
          <input type="search" class="ag-model-search-in" data-ag-model-search="1" value="${escHtml(query)}" placeholder="${escHtml(tr('agent.modelSearchPlaceholder'))}" autocomplete="off" spellcheck="false">
          <button type="button" class="ag-model-search-clr${query ? '' : ' is-hidden'}" data-ag-model-search-clear="1" title="${escHtml(tr('common.clear'))}">${uiIcon('close')}</button>
        </div>
        <div class="ag-model-list" data-ag-model-list="1" role="listbox">${renderModelPickerList(groups, currentValue, query, tr, escHtml)}</div>
      </div>
    </div>`;
  }

  function renderApprovalBadge(decision, tr, escHtml) {
    if (!decision) return '';
    const map = {
      allow_once: { key: 'agent.execApprovedOnce', bg: 'rgba(16,185,129,0.12)', fg: '#059669' },
      allow_session: { key: 'agent.execApprovedSession', bg: 'rgba(16,185,129,0.14)', fg: '#047857' },
      auto_session: { key: 'agent.execApprovedAuto', bg: 'rgba(99,102,241,0.12)', fg: '#4f46e5' },
      deny: { key: 'agent.execDecisionDenied', bg: 'rgba(239,68,68,0.12)', fg: '#dc2626' },
      cancelled: { key: 'agent.execDecisionCancelled', bg: 'rgba(128,128,128,0.14)', fg: 'inherit' },
      blocked: { key: 'agent.execDecisionBlocked', bg: 'rgba(245,158,11,0.16)', fg: '#d97706' },
    };
    const item = map[decision];
    if (!item) return '';
    return `<span class="ag-tc-approval" style="font-size:10px;font-weight:600;padding:1px 6px;border-radius:999px;background:${item.bg};color:${item.fg};white-space:nowrap;flex-shrink:0;">${escHtml(tr(item.key))}</span>`;
  }

  function renderThoughtChain(steps, openByDefault, isRunning, tr, escHtml) {
    if (!Array.isArray(steps) || !steps.length) return '';
    const hasErr = steps.some(s => s && s.kind !== 'thought' && s.ok === false);
    const hasRun = isRunning || steps.some(s => s && s.kind !== 'thought' && s.running);
    const title = formatStepSummaryLine(steps, hasRun, tr);
    const headState = hasRun ? 'run' : (hasErr ? 'err' : 'ok');
    const nodes = steps.map(st => {
      if (st && st.kind === 'thought') {
        const noteText = String(st.text || '').trim();
        if (!noteText) return '';
        return `<div class="ag-tc-node thought">
        <div class="ag-tc-rail"><span class="ag-tc-dot">${uiIcon('brain')}</span><span class="ag-tc-line"></span></div>
        <div class="ag-tc-content">
          <div class="ag-tc-thought-text">${escHtml(noteText)}</div>
        </div>
      </div>`;
      }
      const cls = st.running ? 'run' : (st.ok === false ? 'err' : 'ok');
      const nodeIcon = st.running
        ? '<span class="ag-tc-spinner"></span>'
        : (st.ok === false ? uiIcon('err') : uiIcon('check'));
      const winBadge = st.winId != null
        ? `<button type="button" class="ag-tc-win" data-ag-focus-win="${escHtml(String(st.winId))}" title="${escHtml(tr('agent.focusWinTitle', { winId: st.winId }))}"><span>${escHtml(tr('agent.stepWindow', { winId: st.winId }))}</span>${uiIcon('externalLink')}</button>`
        : '';
      const approvalBadge = renderApprovalBadge(st.approvalDecision, tr, escHtml);
      const brief = st.running
        ? tr('agent.stepRunning')
        : (st.ok === false
          ? (st.brief && st.error ? `${st.brief} · ${st.error}` : (st.error || st.brief || tr('agent.stepFailed')))
          : (st.brief || tr('agent.stepDone')));
      const dur = typeof st.durationMs === 'number' ? `<span class="ag-tc-dur">${st.durationMs}ms</span>` : '';
      return `<div class="ag-tc-node ${cls}">
        <div class="ag-tc-rail"><span class="ag-tc-dot">${nodeIcon}</span><span class="ag-tc-line"></span></div>
        <div class="ag-tc-content">
          <div class="ag-tc-row">
            <span class="ag-tc-name">${escHtml(st.name || 'tool')}</span>
            ${winBadge}
            ${approvalBadge}
            ${dur}
          </div>
          <div class="ag-tc-desc" title="${escHtml(brief)}">${escHtml(brief)}</div>
        </div>
      </div>`;
    }).join('');
    return `<details class="ag-thought-chain ${headState}"${openByDefault ? ' open' : ''}>
      <summary>
        ${hasRun ? '<span class="ag-tc-spinner"></span>' : '<span class="ag-tc-status-dot"></span>'}
        <span class="ag-tc-title">${escHtml(title)}</span>
        <span class="ag-tc-chev">${uiIcon('chevronRight')}</span>
      </summary>
      <div class="ag-tc-list">${nodes}</div>
    </details>`;
  }

  function renderMessageEditor(idx, draftContent, tr, escHtml) {
    return `<div class="ag-msg-edit-box" data-ag-edit-box="${idx}">
      <textarea class="ag-msg-edit-input ag-edit-ta" data-ag-edit-ta="${idx}" rows="3">${escHtml(draftContent || '')}</textarea>
      <div class="ag-msg-edit-acts">
        <button type="button" class="ag-edit-btn" data-ag-edit-cancel="1">${escHtml(tr('common.cancel'))}</button>
        <button type="button" class="ag-edit-btn primary" data-ag-edit-submit="${idx}">${escHtml(tr('agent.editResendBtn'))}</button>
      </div>
    </div>`;
  }

  function renderTakeoverCard(takeover, tr, escHtml) {
    if (!takeover) return '';
    const winId = takeover.winId;
    const reason = String(takeover.reason || tr('agent.takeoverDefaultReason'));
    const disabled = takeover.resolving ? ' disabled' : '';
    const winPill = winId != null
      ? `<button type="button" class="ag-tc-win" data-ag-focus-win="${escHtml(String(winId))}" title="${escHtml(tr('agent.focusWinTitle', { winId }))}"><span>${escHtml(tr('agent.stepWindow', { winId }))}</span>${uiIcon('externalLink')}</button>`
      : '';
    return `<div class="ag-takeover-card" style="margin:6px 0 8px;padding:10px 12px;border-radius:12px;border:1px solid rgba(245,158,11,.38);background:rgba(245,158,11,.08);font-size:12px;line-height:1.45;">
      <div style="display:flex;align-items:center;gap:6px;font-weight:600;margin-bottom:4px;">
        <span>${escHtml(tr('agent.takeoverTitle'))}</span>
        ${winPill}
      </div>
      <div style="opacity:.85;margin-bottom:8px;word-break:break-word;">${escHtml(reason)}</div>
      <div style="display:flex;flex-wrap:wrap;gap:6px;">
        ${winId != null ? `<button type="button" data-ag-focus-win="${escHtml(String(winId))}" style="border:1px solid rgba(128,128,128,.28);background:rgba(255,255,255,.7);color:inherit;border-radius:8px;padding:4px 9px;font-size:11.5px;font-weight:500;cursor:pointer;">${escHtml(tr('agent.takeoverGoBtn'))}</button>` : ''}
        <button type="button" data-ag-takeover-act="completed"${disabled} style="border:none;background:var(--accent,#6366f1);color:#fff;border-radius:8px;padding:4px 10px;font-size:11.5px;font-weight:600;cursor:pointer;">${escHtml(tr('agent.takeoverContinueBtn'))}</button>
        <button type="button" data-ag-takeover-act="cancelled"${disabled} style="border:1px solid rgba(239,68,68,.35);background:transparent;color:#ef4444;border-radius:8px;padding:4px 9px;font-size:11.5px;cursor:pointer;">${escHtml(tr('agent.takeoverCancelBtn'))}</button>
      </div>
    </div>`;
  }

  function renderExecApprovalCard(approval, tr, escHtml) {
    if (!approval) return '';
    const isHigh = approval.risk === 'high';
    const disabled = approval.resolving ? ' disabled' : '';
    const isMcp = approval.source === 'mcp';

    if (isMcp) {
      const mcpType = String(approval.mcpType || '');
      const titleText = mcpType === 'eval-permission-requested'
        ? tr('app.ai.evalTitle')
        : (mcpType === 'tool-permission-requested'
          ? tr('app.ai.toolTitle', { label: approval.label || approval.toolName || tr('app.ai.toolFallback') })
          : (approval.label || tr('app.ai.dangerTitleFallback')));
      const badgeText = mcpType === 'eval-permission-requested'
        ? 'eval'
        : (approval.winId != null ? `#${approval.winId}` : (approval.toolName || 'mcp'));
      const bodyText = String(approval.reason || (mcpType === 'dangerous-action-requested'
        ? tr('app.ai.dangerBodyFallback')
        : tr('app.ai.toolBodyFallback')));
      const riskBadge = isHigh
        ? `<span class="ag-ap-risk">${escHtml(tr('agent.execRiskHigh'))}</span>`
        : '';
      let actionBtns = '';
      if (mcpType === 'dangerous-action-requested') {
        const host = String(approval.host || '').trim();
        actionBtns = `
          <button type="button" class="ag-ap-btn" data-ag-exec-act="deny"${disabled}>${escHtml(tr('app.ai.btnDeny'))}</button>
          ${host ? `<button type="button" class="ag-ap-btn is-soft" data-ag-exec-act="allow_always"${disabled}>${escHtml(tr('app.ai.btnAllowSite'))}</button>` : ''}
          <button type="button" class="ag-ap-btn is-danger" data-ag-exec-act="allow"${disabled}>${escHtml(tr('app.ai.btnConfirmExec'))}</button>`;
      } else if (mcpType === 'eval-permission-requested') {
        const ttlMin = Math.max(1, Math.round((approval.ttlMs || 300000) / 60000));
        actionBtns = `
          <button type="button" class="ag-ap-btn" data-ag-exec-act="deny"${disabled}>${escHtml(tr('app.ai.btnDeny'))}</button>
          <button type="button" class="ag-ap-btn is-soft" data-ag-exec-act="allow_timed"${disabled}>${escHtml(tr('app.ai.btnAllowTtl', { min: ttlMin }))}</button>
          <button type="button" class="ag-ap-btn is-pri" data-ag-exec-act="allow_once"${disabled}>${escHtml(tr('app.ai.btnAllowOnce'))}</button>`;
      } else {
        actionBtns = `
          <button type="button" class="ag-ap-btn" data-ag-exec-act="deny"${disabled}>${escHtml(tr('app.ai.btnDeny'))}</button>
          <button type="button" class="ag-ap-btn is-soft" data-ag-exec-act="allow_always"${disabled}>${escHtml(tr('app.ai.btnAllowAlways'))}</button>
          <button type="button" class="ag-ap-btn is-pri" data-ag-exec-act="allow_once"${disabled}>${escHtml(tr('app.ai.btnAllowOnce'))}</button>`;
      }
      return `<div class="ag-ap-card${isHigh ? ' is-danger' : ''}">
        <div class="ag-ap-top">
          <span class="ag-ap-ico">${uiIcon('shield')}</span>
          <div class="ag-ap-head">
            <div class="ag-ap-head-row">
              <span class="ag-ap-title" title="${escHtml(titleText)}">${escHtml(titleText)}</span>
              <span class="ag-ap-badges">${riskBadge}<span class="ag-ap-pill">${escHtml(badgeText)}</span></span>
            </div>
            <div class="ag-ap-body">${escHtml(bodyText)}</div>
          </div>
        </div>
        <div class="ag-ap-acts">${actionBtns}</div>
      </div>`;
    }

    const toolName = String(approval.toolName || '');
    const kindLabel = toolName === 'agent_run_shell'
      ? tr('agent.execKindShell')
      : (toolName === 'agent_run_code'
        ? tr('agent.execKindCode', { lang: approval.language || 'code' })
        : tr('agent.execKindFile', { action: approval.fileAction || 'file' }));
    const previewRaw = toolName === 'agent_run_shell'
      ? String(approval.command || '')
      : (toolName === 'agent_run_code'
        ? String(approval.code || '')
        : `${String(approval.fileAction || '').toUpperCase()} ${String(approval.filePath || '')}`);
    const preview = previewRaw.length > 600 ? previewRaw.slice(0, 600) + '…' : previewRaw;
    const locationLine = toolName === 'agent_workspace_file'
      ? String(approval.filePath || '')
      : String(approval.cwd || '');
    const riskBadge = isHigh
      ? `<span class="ag-ap-risk">${escHtml(tr('agent.execRiskHigh'))}</span>`
      : '';
    const riskHint = isHigh && approval.riskReason
      ? `<div class="ag-ap-risk-note">${escHtml(approval.riskReason)}</div>`
      : '';
    const allowSessionBtn = approval.allowSession !== false
      ? `<button type="button" class="ag-ap-btn is-soft" data-ag-exec-act="allow_session"${disabled}>${escHtml(tr('agent.execAllowSessionBtn'))}</button>`
      : '';
    return `<div class="ag-ap-card${isHigh ? ' is-danger' : ''}">
      <div class="ag-ap-top">
        <span class="ag-ap-ico">${uiIcon('shield')}</span>
        <div class="ag-ap-head">
          <div class="ag-ap-head-row">
            <span class="ag-ap-title">${escHtml(tr('agent.execApprovalTitle'))}</span>
            <span class="ag-ap-badges">${riskBadge}<span class="ag-ap-pill">${escHtml(kindLabel)}</span></span>
          </div>
          ${locationLine ? `<div class="ag-ap-loc" title="${escHtml(locationLine)}">${escHtml(locationLine)}</div>` : ''}
        </div>
      </div>
      <pre class="ag-ap-code">${escHtml(preview)}</pre>
      ${riskHint}
      <div class="ag-ap-acts">
        <button type="button" class="ag-ap-btn" data-ag-exec-act="deny"${disabled}>${escHtml(tr('agent.execDenyBtn'))}</button>
        ${allowSessionBtn}
        <button type="button" class="ag-ap-btn ${isHigh ? 'is-danger' : 'is-pri'}" data-ag-exec-act="allow_once"${disabled}>${escHtml(tr('agent.execAllowOnceBtn'))}</button>
      </div>
    </div>`;
  }

  function renderPageFavicon(page, escHtml) {
    const rawFav = typeof page?.favicon === 'string' ? page.favicon.trim() : '';
    let src = '';
    if (/^(https?:\/\/|data:image\/)/i.test(rawFav)) {
      src = rawFav;
    } else if (typeof page?.url === 'string' && page.url) {
      try {
        const u = new URL(page.url);
        if (u.protocol === 'http:' || u.protocol === 'https:') {
          src = `https://www.google.com/s2/favicons?domain=${encodeURIComponent(u.hostname)}&sz=64`;
        }
      } catch {}
    }
    if (!src) return `<span class="ag-page-fav-fb">${uiIcon('page')}</span>`;
    return `<img class="ag-page-fav" src="${escHtml(src)}" alt="" onerror="this.style.display='none';if(this.nextElementSibling)this.nextElementSibling.style.display='inline-flex';"><span class="ag-page-fav-fb" style="display:none">${uiIcon('page')}</span>`;
  }

  function renderMessageBubble(m, idx, cfg, state, tr, escHtml) {
    const md = window.PanvoAgentMarkdown;
    if (m.role === 'user') {
      const attParts = [];
      const pages = Array.isArray(m.attachedPages) && m.attachedPages.length
        ? m.attachedPages
        : (m.attachedPage?.title || m.attachedPage?.url ? [m.attachedPage] : []);
      for (const p of pages) {
        const lbl = p?.title || p?.url;
        if (lbl) attParts.push(`<div class="ag-msg-att" title="${escHtml(lbl)}">${renderPageFavicon(p, escHtml)}<span>${escHtml(lbl)}</span></div>`);
      }
      const imgParts = [];
      if (Array.isArray(m.attachedFiles) && m.attachedFiles.length) {
        for (const f of m.attachedFiles) {
          const previewSrc = f.kind === 'image' ? (f.dataUrl || f.thumbUrl || '') : '';
          if (previewSrc && /^data:image\//i.test(previewSrc)) {
            imgParts.push(
              `<button type="button" class="ag-msg-img-btn" data-ag-img-preview="${escHtml(previewSrc)}" data-ag-img-name="${escHtml(f.name || '')}" title="${escHtml(f.name || '')}">` +
                `<img class="ag-msg-img-thumb" src="${escHtml(previewSrc)}" alt="${escHtml(f.name || '')}">` +
              `</button>`
            );
          } else {
            attParts.push(`<div class="ag-msg-att" title="${escHtml(f.name)}">${uiIcon(f.kind === 'image' ? 'image' : 'file')}<span>${escHtml(truncateMiddleFilename(f.name, 26))}</span></div>`);
          }
        }
      }
      const imgGrid = imgParts.length ? `<div class="ag-msg-img-grid">${imgParts.join('')}</div>` : '';
      const att = `${imgGrid}${attParts.length ? `<div class="ag-msg-att-row">${attParts.join('')}</div>` : ''}`;
      if (state?.editingMsgIdx === idx) {
        const draft = state.editingDraft != null ? state.editingDraft : (state.editingText !== undefined ? state.editingText : (m.content || ''));
        return `<div class="ag-msg user is-editing" data-ag-msg-idx="${idx}">${att}${renderMessageEditor(idx, draft, tr, escHtml)}</div>`;
      }
      const userActions = !state?.running
        ? `<div class="ag-user-actions"><button type="button" class="ag-act-btn" data-ag-edit-msg="${idx}" title="${escHtml(tr('agent.actionEditResend'))}">${uiIcon('edit')}</button></div>`
        : '';
      const rawContent = String(m.content || '');
      const qMatch = rawContent.match(/^>\s*“([\s\S]+?)”(?:\n\n([\s\S]*))?$/);
      const bubbleInner = qMatch
        ? `<div class="ag-msg-quote">“${escHtml(qMatch[1])}”</div>${qMatch[2] ? `<div>${escHtml(qMatch[2])}</div>` : ''}`
        : escHtml(rawContent);
      return `<div class="ag-msg user" data-ag-msg-idx="${idx}">${att}<div class="ag-bubble">${bubbleInner}</div>${userActions}</div>`;
    }
    const split = md ? md.splitThinkBlocks(m.content || '') : { thinkText: '', thinkingOpen: false, bodyText: m.content || '' };
    const thinkHtml = renderThinkBlock(split.thinkText, false, tr, escHtml, Boolean(state?.openThinkMap?.[idx]));
    const chainHtml = renderThoughtChain(m.steps, Boolean(state?.openStepsMap?.[idx]), false, tr, escHtml);
    const copyCodeLbl = tr('agent.actionCopyCode');
    const localPathHint = tr('agent.localPathOpenHint');
    const bodyHtml = split.bodyText
      ? `<div class="ag-bubble">${md ? md.renderMarkdown(split.bodyText, copyCodeLbl, { localPathHint }) : escHtml(split.bodyText)}</div>`
      : '';
    const sources = [];
    if (Array.isArray(m.steps)) {
      for (const st of m.steps) {
        const match = String(st?.brief || '').match(/https?:\/\/[^\s)]+/);
        if (match) sources.push(match[0]);
      }
    }
    const uniqueSources = [...new Set(sources)].slice(0, 4);
    const sourcesHtml = uniqueSources.length
      ? `<div class="ag-sources-bar">${uniqueSources.map(u => {
          let host = u;
          try { host = new URL(u).hostname; } catch {}
          return `<a class="ag-source-pill" href="${escHtml(u)}" target="_blank" rel="noopener noreferrer">${uiIcon('globe')}<span>${escHtml(host)}</span></a>`;
        }).join('')}</div>`
      : '';
    const errHtml = m.error ? `<div class="ag-err-box">${escHtml(tr('agent.errorPrefix', { error: m.error }))}</div>` : '';
    const stopHtml = m.stopped ? `<div class="ag-stopped-tag">${escHtml(tr('agent.stoppedNote'))}</div>` : '';
    const isCopied = state.copiedMsgIdx === idx;
    const isSpeaking = state.speakingMsgIdx === idx;
    const fb = state.feedbackMap?.[idx] || '';
    const actionsHtml = (m.content || m.error) ? `
      <div class="ag-bubble-actions">
        ${m.content ? `<button type="button" class="ag-act-btn${isCopied ? ' done' : ''}" data-ag-copy="${idx}" title="${escHtml(tr(isCopied ? 'agent.actionCopied' : 'agent.actionCopy'))}">${uiIcon(isCopied ? 'check' : 'copy')}</button>` : ''}
        ${m.content ? `<button type="button" class="ag-act-btn${isSpeaking ? ' speaking' : ''}" data-ag-speak="${idx}" title="${escHtml(tr(isSpeaking ? 'agent.voiceStopSpeak' : 'agent.voiceSpeak'))}">${uiIcon(isSpeaking ? 'volumeStop' : 'volume')}</button>` : ''}
        <button type="button" class="ag-act-btn" data-ag-retry="${idx}" title="${escHtml(tr('agent.actionRetry'))}">${uiIcon('retry')}</button>
        <button type="button" class="ag-act-btn${fb === 'up' ? ' liked' : ''}" data-ag-fb="up:${idx}" title="${escHtml(tr('agent.actionLike'))}">${uiIcon('thumbUp')}</button>
        <button type="button" class="ag-act-btn${fb === 'down' ? ' disliked' : ''}" data-ag-fb="down:${idx}" title="${escHtml(tr('agent.actionDislike'))}">${uiIcon('thumbDown')}</button>
      </div>` : '';
    return `<div class="ag-msg assistant" data-ag-msg-idx="${idx}">
      <div class="ag-msg-av">${avatarSvg(cfg?.assistantAvatar, { staticOnly: true, poster: cfg?.assistantAvatarPoster })}</div>
      <div class="ag-msg-col">${chainHtml}${thinkHtml}${bodyHtml}${sourcesHtml}${errHtml}${stopHtml}${actionsHtml}</div>
    </div>`;
  }

  function renderStreamingParts(state, tr, escHtml) {
    const md = window.PanvoAgentMarkdown;
    const chainHtml = renderThoughtChain(state.liveSteps, Boolean(state.liveStepsOpen), true, tr, escHtml);
    const takeoverHtml = state.liveTakeover ? renderTakeoverCard(state.liveTakeover, tr, escHtml) : '';
    const approvalHtml = state.liveApproval ? renderExecApprovalCard(state.liveApproval, tr, escHtml) : '';
    const split = md ? md.splitThinkBlocks(state.liveText || '') : { thinkText: '', thinkingOpen: false, bodyText: state.liveText || '' };
    const thinkOpen = state.liveThinkOpen !== undefined ? Boolean(state.liveThinkOpen) : split.thinkingOpen;
    const thinkHtml = split.thinkText
      ? `<details class="ag-think${split.thinkingOpen ? ' live' : ''}"${thinkOpen ? ' open' : ''}>
      <summary>
        <span class="ag-think-ico">${uiIcon('brain')}</span>
        <span>${escHtml(split.thinkingOpen ? tr('agent.thinkingLabel') : tr('agent.thoughtLabel'))}</span>
      </summary>
      <div class="ag-think-body">${escHtml(split.thinkText)}</div>
    </details>`
      : '';
    const cursorHtml = state.config?.streamingEffect !== false ? '<span class="ag-stream-cursor"></span>' : '';
    const liveBubble = split.bodyText
      ? `<div class="ag-bubble streaming">${md ? md.renderMarkdown(split.bodyText, tr('agent.actionCopyCode'), { localPathHint: tr('agent.localPathOpenHint') }) : escHtml(split.bodyText)}${cursorHtml}</div>`
      : (!thinkHtml && !takeoverHtml && !approvalHtml ? `<div class="ag-bubble ag-thinking"><span></span><span></span><span></span></div>` : '');
    return { chainHtml, takeoverHtml, approvalHtml, thinkHtml, liveBubble };
  }

  function renderStreamingBubble(state, cfg, tr, escHtml) {
    const { chainHtml, takeoverHtml, approvalHtml, thinkHtml, liveBubble } = renderStreamingParts(state, tr, escHtml);
    return `<div class="ag-msg assistant live">
      <div class="ag-msg-av pulse">${avatarSvg(cfg?.assistantAvatar, { poster: cfg?.assistantAvatarPoster })}</div>
      <div class="ag-msg-col"><div class="ag-live-chain-slot">${chainHtml}</div><div class="ag-live-takeover-slot">${takeoverHtml}</div><div class="ag-live-approval-slot">${approvalHtml}</div><div class="ag-live-think-slot">${thinkHtml}</div><div class="ag-live-body-slot">${liveBubble}</div></div>
    </div>`;
  }

  function formatBytes(bytes) {
    const n = Number(bytes) || 0;
    if (n < 1024) return `${n}B`;
    if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)}KB`;
    return `${(n / (1024 * 1024)).toFixed(1)}MB`;
  }

  function truncateMiddleFilename(name, maxLen = 26) {
    const raw = String(name || '');
    if (raw.length <= maxLen || maxLen < 8) return raw;
    const dot = raw.lastIndexOf('.');
    const hasExt = dot > 0 && dot < raw.length - 1 && (raw.length - dot) <= 9;
    const ext = hasExt ? raw.slice(dot) : '';
    const stem = hasExt ? raw.slice(0, dot) : raw;
    const budget = maxLen - ext.length - 1;
    if (budget <= 4) return raw.slice(0, Math.max(3, maxLen - 1)) + '…';
    const head = Math.ceil(budget * 0.62);
    const tail = Math.max(2, budget - head);
    return `${stem.slice(0, head)}…${stem.slice(-tail)}${ext}`;
  }

  function renderAttachmentsList(attachedPageOrPages, attachedFiles, tr, escHtml, quotedText = '') {
    const parts = [];
    const q = String(quotedText || '').trim();
    if (q) {
      parts.push(`<div class="ag-quote-chip" id="ag-quote-chip" title="${escHtml(q)}"><span class="ag-quote-txt">“${escHtml(q)}”</span><button type="button" class="ag-quote-rm" id="ag-rm-quote" title="${escHtml(tr('agent.quoteRemove'))}">${uiIcon('close')}</button></div>`);
    }
    const chips = [];
    const pages = Array.isArray(attachedPageOrPages)
      ? attachedPageOrPages
      : (attachedPageOrPages ? [attachedPageOrPages] : []);
    pages.forEach((p, idx) => {
      if (!p) return;
      const pageLabel = p.title || p.url;
      chips.push(`<div class="ag-att-chip" title="${escHtml(pageLabel)}">
        <span class="ag-att-chip-ico">${renderPageFavicon(p, escHtml)}</span>
        <span class="ag-att-chip-txt">${escHtml(pageLabel)}</span>
        <button type="button" class="ag-att-rm"${idx === 0 ? ' id="ag-rm-att"' : ''} data-ag-rm-page="${idx}" title="${escHtml(tr('agent.feedPageRemove'))}">${uiIcon('close')}</button>
      </div>`);
    });
    if (Array.isArray(attachedFiles) && attachedFiles.length) {
      attachedFiles.forEach((f, idx) => {
        const preview = f.kind === 'image' && f.dataUrl
          ? `<img class="ag-file-thumb" src="${escHtml(f.dataUrl)}" alt="">`
          : `<span class="ag-att-chip-ico">${uiIcon('file')}</span>`;
        chips.push(`<div class="ag-att-chip ag-file-chip" title="${escHtml(f.name)} (${escHtml(formatBytes(f.size))})">
          ${preview}
          <span class="ag-att-chip-txt">${escHtml(truncateMiddleFilename(f.name, 26))}</span>
          <button type="button" class="ag-att-rm" data-ag-rm-file="${idx}" title="${escHtml(tr('agent.feedPageRemove'))}">${uiIcon('close')}</button>
        </div>`);
      });
    }
    if (chips.length) {
      parts.push(`<div class="ag-att-chips" data-att-count="${chips.length > 1 ? 'multi' : 'single'}">${chips.join('')}</div>`);
    }
    return parts.join('');
  }

  function renderSlashMenu(items, activeIdx, tr, escHtml) {
    if (!items.length) return '';
    return `<div class="ag-sug-hd">${escHtml(tr('agent.slashHeader'))}</div>` +
      items.map((it, idx) => `
        <button type="button" class="ag-sug-item${idx === activeIdx ? ' active' : ''}" data-sug-idx="${idx}">
          <span class="ag-sug-ico">${uiIcon(it.icon || 'slash')}</span>
          <span class="ag-sug-meta">
            <span class="ag-sug-title">${escHtml(it.title)}</span>
            <span class="ag-sug-desc">${escHtml(it.desc)}</span>
          </span>
        </button>`).join('');
  }

  window.PanvoAgentUI = {
    uiIcon,
    renderPageFavicon,
    avatarSvg,
    renderConfiguredAvatar,
    isVideoAvatarUrl,
    isCustomAvatarUrl,
    robotHeroSvg,
    renderWelcome,
    renderPrompts,
    renderEmptyState,
    renderConversations,
    renderModelPicker,
    renderModelPickerList,
    renderThinkBlock,
    renderThoughtChain,
    renderMessageEditor,
    renderTakeoverCard,
    renderExecApprovalCard,
    renderMessageBubble,
    renderStreamingParts,
    renderStreamingBubble,
    truncateMiddleFilename,
    renderAttachmentsList,
    renderSlashMenu,
  };
})();
