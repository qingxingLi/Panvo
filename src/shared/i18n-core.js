'use strict';
// Shared i18n core (UMD: works in Node/Main via require() and in Renderer via <script>)
// Covers:
// 1. Key-based catalog lookup with dotted keys & {param} interpolation
// 2. System locale auto-detection ('system' -> OS preferred language) + BCP-47 fallback
// 3. ICU/Intl localization: PluralRules, DateTimeFormat, NumberFormat, Currency, RelativeTimeFormat
// 4. Layout direction detection (LTR / RTL) for mirrored UI & long-word readiness

(function initPanvoI18n(root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.PanvoI18n = api;
  }
})(typeof globalThis !== 'undefined' ? globalThis : (typeof window !== 'undefined' ? window : this), function createPanvoI18n() {
  const SUPPORTED_LOCALES = Object.freeze([
    { code: 'zh-CN', nativeName: '简体中文', dir: 'ltr' },
    { code: 'zh-TW', nativeName: '繁體中文', dir: 'ltr' },
    { code: 'en-US', nativeName: 'English (US)', dir: 'ltr' },
  ]);

  const RTL_LANG_PREFIXES = new Set([
    'ar', 'he', 'iw', 'fa', 'ur', 'ps', 'sd', 'ug', 'yi', 'ckb', 'dv',
  ]);

  const DEFAULT_LOCALE = 'zh-CN';
  const FALLBACK_LOCALE = 'en-US';

  function isRtlLocale(locale) {
    const base = String(locale || '').trim().toLowerCase().split(/[-_]/)[0];
    return RTL_LANG_PREFIXES.has(base);
  }

  function getLocaleDir(locale) {
    return isRtlLocale(locale) ? 'rtl' : 'ltr';
  }

  function normalizeTag(raw) {
    return String(raw || '').trim().replace(/_/g, '-').toLowerCase();
  }

  function matchSupportedLocale(raw, supportedCodes) {
    const list = Array.isArray(supportedCodes) && supportedCodes.length
      ? supportedCodes
      : SUPPORTED_LOCALES.map(x => x.code);
    const norm = normalizeTag(raw);
    if (!norm) return '';

    // Exact match (case-insensitive)
    for (const code of list) {
      if (normalizeTag(code) === norm) return code;
    }

    // Traditional Chinese variants -> zh-TW
    if (norm === 'zh-hant' || norm.startsWith('zh-hant-') || norm.startsWith('zh-tw') || norm.startsWith('zh-hk') || norm.startsWith('zh-mo')) {
      if (list.includes('zh-TW')) return 'zh-TW';
    }
    // Simplified Chinese variants -> zh-CN
    if (norm === 'zh' || norm === 'zh-hans' || norm.startsWith('zh-hans-') || norm.startsWith('zh-cn') || norm.startsWith('zh-sg')) {
      if (list.includes('zh-CN')) return 'zh-CN';
    }
    // Base language prefix match (e.g. en-GB -> en-US, de-AT -> de-DE)
    const base = norm.split('-')[0];
    for (const code of list) {
      if (normalizeTag(code).split('-')[0] === base) return code;
    }
    return '';
  }

  function resolveLocale(preference, systemLocales, supportedCodes) {
    const pref = String(preference || '').trim();
    const list = Array.isArray(supportedCodes) && supportedCodes.length
      ? supportedCodes
      : SUPPORTED_LOCALES.map(x => x.code);

    if (pref && pref.toLowerCase() !== 'system') {
      const matched = matchSupportedLocale(pref, list);
      if (matched) return matched;
    }

    const sysList = Array.isArray(systemLocales)
      ? systemLocales
      : (systemLocales ? [systemLocales] : []);
    for (const candidate of sysList) {
      const matched = matchSupportedLocale(candidate, list);
      if (matched) return matched;
    }

    return list.includes(DEFAULT_LOCALE) ? DEFAULT_LOCALE : (list[0] || DEFAULT_LOCALE);
  }

  function flattenCatalog(obj, prefix = '', out = {}) {
    if (!obj || typeof obj !== 'object') return out;
    for (const [k, v] of Object.entries(obj)) {
      const key = prefix ? `${prefix}.${k}` : k;
      if (v && typeof v === 'object' && !Array.isArray(v)) {
        flattenCatalog(v, key, out);
      } else if (typeof v === 'string') {
        out[key] = v;
      }
    }
    return out;
  }

  function interpolate(template, params, locale) {
    if (typeof template !== 'string' || !params || typeof params !== 'object') return template;
    return template.replace(/\{([a-zA-Z0-9_]+)\}/g, (match, name) => {
      if (!Object.prototype.hasOwnProperty.call(params, name) || params[name] === undefined || params[name] === null) {
        return match;
      }
      const val = params[name];
      if (typeof val === 'number' && params.__formatNumbers !== false) {
        try {
          return new Intl.NumberFormat(locale).format(val);
        } catch {}
      }
      return String(val);
    });
  }

  function createI18n(options = {}) {
    const catalogs = new Map();
    let currentPreference = options.preference || 'system';
    let systemLocales = Array.isArray(options.systemLocales)
      ? options.systemLocales.slice()
      : (options.systemLocales ? [options.systemLocales] : []);
    let activeLocale = DEFAULT_LOCALE;
    const listeners = new Set();

    function loadCatalog(locale, messages) {
      if (!locale || !messages || typeof messages !== 'object') return;
      catalogs.set(locale, flattenCatalog(messages));
    }

    function loadCatalogs(map) {
      if (!map || typeof map !== 'object') return;
      for (const [locale, messages] of Object.entries(map)) {
        loadCatalog(locale, messages);
      }
      activeLocale = resolveLocale(currentPreference, systemLocales, getLoadedLocales());
    }

    function getLoadedLocales() {
      const loaded = [...catalogs.keys()];
      return loaded.length ? loaded : SUPPORTED_LOCALES.map(x => x.code);
    }

    function setSystemLocales(locales) {
      systemLocales = Array.isArray(locales) ? locales.slice() : (locales ? [locales] : []);
      const prev = activeLocale;
      activeLocale = resolveLocale(currentPreference, systemLocales, getLoadedLocales());
      if (activeLocale !== prev) emitChange();
      return activeLocale;
    }

    function setPreference(pref) {
      currentPreference = String(pref || 'system').trim() || 'system';
      const prev = activeLocale;
      activeLocale = resolveLocale(currentPreference, systemLocales, getLoadedLocales());
      if (activeLocale !== prev) emitChange();
      return activeLocale;
    }

    function getPreference() {
      return currentPreference;
    }

    function getLocale() {
      return activeLocale;
    }

    function getDir(locale) {
      return getLocaleDir(locale || activeLocale);
    }

    function onChange(fn) {
      if (typeof fn !== 'function') return () => {};
      listeners.add(fn);
      return () => listeners.delete(fn);
    }

    function emitChange() {
      for (const fn of listeners) {
        try { fn({ locale: activeLocale, preference: currentPreference, dir: getDir(activeLocale) }); } catch {}
      }
    }

    function lookupKey(key, locale) {
      const cat = catalogs.get(locale);
      if (cat && Object.prototype.hasOwnProperty.call(cat, key)) return cat[key];
      return undefined;
    }

    function lookupWithPlural(key, params, locale) {
      if (params && typeof params.count === 'number' && Number.isFinite(params.count)) {
        if (params.count === 0) {
          const exactZero = lookupKey(`${key}_zero`, locale);
          if (exactZero !== undefined) return exactZero;
        }
        try {
          const pr = new Intl.PluralRules(locale);
          const category = pr.select(params.count);
          const pluralHit = lookupKey(`${key}_${category}`, locale);
          if (pluralHit !== undefined) return pluralHit;
        } catch {}
        const otherHit = lookupKey(`${key}_other`, locale);
        if (otherHit !== undefined) return otherHit;
      }
      return lookupKey(key, locale);
    }

    function hasKey(key, locale) {
      const loc = locale || activeLocale;
      if (lookupKey(key, loc) !== undefined) return true;
      if (lookupKey(`${key}_other`, loc) !== undefined) return true;
      return false;
    }

    function t(key, params, localeOverride) {
      if (!key || typeof key !== 'string') return '';
      const loc = localeOverride ? resolveLocale(localeOverride, systemLocales, getLoadedLocales()) : activeLocale;
      const chain = [loc, FALLBACK_LOCALE, DEFAULT_LOCALE];
      let raw;
      for (const candidate of chain) {
        raw = lookupWithPlural(key, params, candidate);
        if (raw !== undefined) break;
      }
      if (raw === undefined) return key;
      return interpolate(raw, params, loc);
    }

    function formatDate(value, opts = { dateStyle: 'medium' }, localeOverride) {
      const loc = localeOverride || activeLocale;
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat(loc, opts).format(d);
    }

    function formatTime(value, opts = { hour: '2-digit', minute: '2-digit' }, localeOverride) {
      const loc = localeOverride || activeLocale;
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat(loc, opts).format(d);
    }

    function formatDateTime(value, opts = { dateStyle: 'medium', timeStyle: 'short' }, localeOverride) {
      const loc = localeOverride || activeLocale;
      const d = value instanceof Date ? value : new Date(value);
      if (Number.isNaN(d.getTime())) return '';
      return new Intl.DateTimeFormat(loc, opts).format(d);
    }

    function formatNumber(value, opts = {}, localeOverride) {
      const loc = localeOverride || activeLocale;
      const num = Number(value);
      if (!Number.isFinite(num)) return '';
      return new Intl.NumberFormat(loc, opts).format(num);
    }

    function formatCurrency(amount, currency = 'USD', opts = {}, localeOverride) {
      const loc = localeOverride || activeLocale;
      const num = Number(amount);
      if (!Number.isFinite(num)) return '';
      return new Intl.NumberFormat(loc, { style: 'currency', currency, ...opts }).format(num);
    }

    function formatRelativeTime(value, unit = 'day', opts = { numeric: 'auto' }, localeOverride) {
      const loc = localeOverride || activeLocale;
      const num = Number(value);
      if (!Number.isFinite(num)) return '';
      return new Intl.RelativeTimeFormat(loc, opts).format(num, unit);
    }

    function formatBytes(bytes, localeOverride) {
      const loc = localeOverride || activeLocale;
      const b = Math.max(0, Number(bytes) || 0);
      if (b >= 1073741824) return `${new Intl.NumberFormat(loc, { maximumFractionDigits: 2 }).format(b / 1073741824)} GB`;
      if (b >= 1048576) return `${new Intl.NumberFormat(loc, { maximumFractionDigits: 1 }).format(b / 1048576)} MB`;
      if (b >= 1024) return `${new Intl.NumberFormat(loc, { maximumFractionDigits: 1 }).format(b / 1024)} KB`;
      return `${new Intl.NumberFormat(loc, { maximumFractionDigits: 0 }).format(b)} B`;
    }

    if (options.catalogs) loadCatalogs(options.catalogs);
    activeLocale = resolveLocale(currentPreference, systemLocales, getLoadedLocales());

    return {
      loadCatalog,
      loadCatalogs,
      getLoadedLocales,
      setSystemLocales,
      setPreference,
      getPreference,
      getLocale,
      getDir,
      isRtl: (loc) => isRtlLocale(loc || activeLocale),
      onChange,
      hasKey,
      t,
      formatDate,
      formatTime,
      formatDateTime,
      formatNumber,
      formatCurrency,
      formatRelativeTime,
      formatBytes,
    };
  }

  return {
    SUPPORTED_LOCALES,
    DEFAULT_LOCALE,
    FALLBACK_LOCALE,
    isRtlLocale,
    getLocaleDir,
    matchSupportedLocale,
    resolveLocale,
    flattenCatalog,
    createI18n,
  };
});
