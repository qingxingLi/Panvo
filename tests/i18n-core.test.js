'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const i18nCore = require('../src/shared/i18n-core');

const LOCALES_DIR = path.join(__dirname, '..', 'src', 'locales');
const catalogs = {
  'zh-CN': JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'zh-CN.json'), 'utf8')),
  'zh-TW': JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'zh-TW.json'), 'utf8')),
  'en-US': JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'en-US.json'), 'utf8')),
};

test('i18n-core: resolveLocale auto-matches OS language in system mode', () => {
  const supported = ['zh-CN', 'zh-TW', 'en-US'];
  assert.equal(i18nCore.resolveLocale('system', ['en-GB', 'fr-FR'], supported), 'en-US');
  assert.equal(i18nCore.resolveLocale('system', ['zh-Hant-TW'], supported), 'zh-TW');
  assert.equal(i18nCore.resolveLocale('system', ['zh-HK'], supported), 'zh-TW');
  assert.equal(i18nCore.resolveLocale('system', ['zh-Hans-CN'], supported), 'zh-CN');
  assert.equal(i18nCore.resolveLocale('system', ['de-DE'], supported), 'zh-CN');
  assert.equal(i18nCore.resolveLocale('zh-TW', ['en-US'], supported), 'zh-TW');
});

test('i18n-core: key lookup, interpolation, and live locale switching without restart', () => {
  const events = [];
  const rt = i18nCore.createI18n({
    catalogs,
    preference: 'system',
    systemLocales: ['zh-CN'],
  });
  rt.onChange((ev) => events.push(ev.locale));

  assert.equal(rt.getLocale(), 'zh-CN');
  assert.equal(rt.t('settings.tabs.network'), '网络与连接');
  assert.equal(rt.t('settings.network.proxyManualPrefix', { proxy: '127.0.0.1:7897' }), '手动代理 · 127.0.0.1:7897');

  rt.setPreference('en-US');
  assert.equal(rt.getLocale(), 'en-US');
  assert.equal(rt.t('settings.tabs.network'), 'Network & Connection');
  assert.equal(rt.t('settings.network.proxyManualPrefix', { proxy: '127.0.0.1:7897' }), 'Manual Proxy · 127.0.0.1:7897');

  rt.setPreference('zh-TW');
  assert.equal(rt.getLocale(), 'zh-TW');
  assert.equal(rt.t('settings.tabs.network'), '網路與連線');
  assert.deepEqual(events, ['en-US', 'zh-TW']);
});

test('i18n-core: CLDR Intl.PluralRules handles English singular/plural vs Chinese', () => {
  const rt = i18nCore.createI18n({ catalogs, preference: 'en-US' });
  assert.equal(rt.t('plural.files', { count: 1 }), '1 file');
  assert.equal(rt.t('plural.files', { count: 2 }), '2 files');
  assert.equal(rt.t('plural.items', { count: 0 }), '0 items');
  assert.equal(rt.t('plural.items', { count: 1 }), '1 item');

  rt.setPreference('zh-CN');
  assert.equal(rt.t('plural.files', { count: 1 }), '1 个文件');
  assert.equal(rt.t('plural.files', { count: 2 }), '2 个文件');
});

test('i18n-core: Intl date, number, currency, relative time & bytes formatting', () => {
  const rt = i18nCore.createI18n({ catalogs, preference: 'en-US' });
  const sampleDate = new Date('2026-05-15T10:30:00Z');

  assert.match(rt.formatNumber(1234567.89), /1,234,567/);
  assert.match(rt.formatCurrency(99.5, 'USD'), /\$99\.50|US\$99\.50/);
  assert.ok(rt.formatDate(sampleDate).length > 3);
  assert.ok(rt.formatRelativeTime(-2, 'day').toLowerCase().includes('2'));
  assert.equal(rt.formatBytes(1536), '1.5 KB');

  rt.setPreference('zh-CN');
  assert.match(rt.formatCurrency(99.5, 'CNY'), /¥99\.50|CN¥99\.50/);
  assert.ok(rt.formatRelativeTime(-1, 'day').length > 0);
});

test('i18n-core: RTL locale detection for Arabic/Hebrew/Persian/Urdu', () => {
  assert.equal(i18nCore.isRtlLocale('ar'), true);
  assert.equal(i18nCore.isRtlLocale('ar-SA'), true);
  assert.equal(i18nCore.isRtlLocale('he-IL'), true);
  assert.equal(i18nCore.isRtlLocale('fa-IR'), true);
  assert.equal(i18nCore.isRtlLocale('ur-PK'), true);
  assert.equal(i18nCore.getLocaleDir('ar-EG'), 'rtl');

  assert.equal(i18nCore.isRtlLocale('zh-CN'), false);
  assert.equal(i18nCore.isRtlLocale('en-US'), false);
  assert.equal(i18nCore.isRtlLocale('de-DE'), false);
  assert.equal(i18nCore.getLocaleDir('de-DE'), 'ltr');
});
