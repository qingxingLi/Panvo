// Panvo MCP — 网络日志、请求拦截/Mock 与 AI 下载管理
const path = require('path');
const fs = require('fs');
const os = require('os');
const logger = require('./logger');
const { slugifyClient } = require('./mcp-auth');

function wildcardToRegExp(pattern) {
  const escaped = String(pattern || '*').replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*');
  return new RegExp('^' + escaped + '$', 'i');
}

function createMcpNetwork({ appRef, wins, getConfig, ensureDebugger, publishPageEvent, emitToRenderer }) {
  const networkLogs = new Map();    // winId -> [{ requestId, method, url, type, status, ... }]
  const interceptRules = new Map(); // winId -> [{ id, urlPattern, regex, block, mock }]
  const aiDownloads = [];           // ring buffer max 100
  let ruleSeq = 1;

  function defaultAiDownloadBaseDir() {
    try {
      const dl = appRef?.getPath?.('downloads');
      if (dl) return path.join(dl, 'Panvo-AI');
    } catch (err) {
      logger.debug('mcp-network', 'Fallback to os.tmpdir for AI downloads', { error: String(err?.message || err) });
    }
    return path.join(os.tmpdir(), 'Panvo-AI');
  }

  function ensureWindowLog(id) {
    if (!networkLogs.has(id)) networkLogs.set(id, []);
  }

  function clearWindowNetwork(id) {
    networkLogs.delete(id);
    interceptRules.delete(id);
  }

  function wireCdpEvents(id, wc) {
    if (wc._panvoCdpMsgHooked) return;
    wc._panvoCdpMsgHooked = true;
    const byReqId = new Map();
    wc.debugger.on('message', (_e, method, params) => {
      if (method === 'Network.requestWillBeSent') {
        const list = networkLogs.get(id) || [];
        const entry = {
          requestId: params.requestId,
          method: params.request?.method || 'GET',
          url: String(params.request?.url || '').slice(0, 500),
          type: params.type || 'Other',
          requestHeaders: params.request?.headers || {},
          postData: params.request?.postData ? String(params.request.postData).slice(0, 2000) : undefined,
          startTime: Date.now(),
          status: null,
          statusText: '',
          mimeType: '',
          durationMs: null,
          failed: false,
        };
        list.push(entry);
        if (list.length > 200) {
          const dropped = list.shift();
          if (dropped) byReqId.delete(dropped.requestId);
        }
        byReqId.set(params.requestId, entry);
        networkLogs.set(id, list);
      } else if (method === 'Network.responseReceived') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.status = params.response?.status ?? null;
          entry.statusText = params.response?.statusText || '';
          entry.mimeType = params.response?.mimeType || '';
          entry.responseHeaders = params.response?.headers || {};
        }
      } else if (method === 'Network.loadingFinished') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.durationMs = Date.now() - entry.startTime;
          entry.encodedDataLength = params.encodedDataLength || 0;
          publishPageEvent(id, 'network', {
            method: entry.method,
            url: entry.url,
            status: entry.status,
            durationMs: entry.durationMs,
          });
        }
      } else if (method === 'Network.loadingFailed') {
        const entry = byReqId.get(params.requestId);
        if (entry) {
          entry.failed = true;
          entry.errorText = params.errorText || 'Failed';
          entry.durationMs = Date.now() - entry.startTime;
        }
      } else if (method === 'Fetch.requestPaused') {
        const rules = interceptRules.get(id) || [];
        const reqUrl = params.request?.url || '';
        const matched = rules.find(r => r.regex.test(reqUrl));
        if (matched && matched.block) {
          wc.debugger.sendCommand('Fetch.failRequest', {
            requestId: params.requestId,
            errorReason: 'BlockedByClient',
          }).catch(err => logger.debug('mcp-network', 'Fetch.failRequest failed', { winId: id, error: String(err?.message || err) }));
        } else if (matched && matched.mock) {
          const bodyStr = String(matched.mock.body ?? '');
          wc.debugger.sendCommand('Fetch.fulfillRequest', {
            requestId: params.requestId,
            responseCode: Number(matched.mock.status) || 200,
            responseHeaders: [
              { name: 'Content-Type', value: matched.mock.contentType || 'application/json; charset=utf-8' },
              { name: 'X-Panvo-Mocked', value: '1' },
            ],
            body: Buffer.from(bodyStr, 'utf8').toString('base64'),
          }).catch(err => logger.debug('mcp-network', 'Fetch.fulfillRequest failed', { winId: id, error: String(err?.message || err) }));
        } else {
          wc.debugger.sendCommand('Fetch.continueRequest', { requestId: params.requestId })
            .catch(err => logger.debug('mcp-network', 'Fetch.continueRequest failed', { winId: id, error: String(err?.message || err) }));
        }
      }
    });
  }

  async function handleGetNetwork(id, wc, args) {
    try {
      await ensureDebugger(wc, id);
    } catch (err) {
      logger.debug('mcp-network', 'ensureDebugger skipped in get_network', { winId: id, error: String(err?.message || err) });
    }
    let list = (networkLogs.get(id) || []).slice();
    if (args.urlIncludes) {
      const sub = String(args.urlIncludes).toLowerCase();
      list = list.filter(r => r.url.toLowerCase().includes(sub));
    }
    if (args.method) {
      const m = String(args.method).toUpperCase();
      list = list.filter(r => r.method.toUpperCase() === m);
    }
    if (args.statusMin !== undefined) {
      const min = Number(args.statusMin);
      list = list.filter(r => r.status != null && r.status >= min);
    }
    const limit = Math.min(200, Math.max(1, Number(args.limit) || 40));
    const slice = list.slice(-limit).map(r => ({ ...r }));
    if (args.includeBody) {
      try {
        const dbg = await ensureDebugger(wc, id);
        for (const item of slice.slice(-10)) {
          try {
            const bodyRes = await dbg.sendCommand('Network.getResponseBody', { requestId: item.requestId });
            if (bodyRes && typeof bodyRes.body === 'string') {
              item.responseBody = bodyRes.base64Encoded ? '[base64 omitted]' : bodyRes.body.slice(0, 16384);
            }
          } catch (err) {
            logger.debug('mcp-network', 'Network.getResponseBody unavailable', { requestId: item.requestId, error: String(err?.message || err) });
          }
        }
      } catch (err) {
        logger.debug('mcp-network', 'Failed to attach debugger for response bodies', { winId: id, error: String(err?.message || err) });
      }
    }
    if (args.clear) networkLogs.set(id, []);
    return { count: slice.length, requests: slice };
  }

  async function handleInterceptNetwork(id, wc, args) {
    const action = args.action || 'list';
    const rules = interceptRules.get(id) || [];
    if (action === 'list') {
      return { count: rules.length, rules: rules.map(r => ({ id: r.id, urlPattern: r.urlPattern, block: !!r.block, hasMock: !!r.mock })) };
    }
    if (action === 'clear') {
      interceptRules.set(id, []);
      try {
        const dbg = await ensureDebugger(wc, id);
        await dbg.sendCommand('Fetch.disable').catch(err => logger.debug('mcp-network', 'Fetch.disable ignored', { winId: id, error: String(err?.message || err) }));
      } catch (err) {
        logger.debug('mcp-network', 'clear intercept debugger detach/unavailable', { winId: id, error: String(err?.message || err) });
      }
      return { cleared: true, winId: id };
    }
    if (action === 'add') {
      if (!args.urlPattern) throw new Error('urlPattern is required when action is "add".');
      const rule = {
        id: 'rule_' + (ruleSeq++),
        urlPattern: String(args.urlPattern),
        regex: wildcardToRegExp(args.urlPattern),
        block: !!args.block,
        mock: args.mock || null,
      };
      rules.push(rule);
      interceptRules.set(id, rules);
      try {
        const dbg = await ensureDebugger(wc, id);
        await dbg.sendCommand('Fetch.enable', { patterns: [{ urlPattern: '*' }] });
      } catch (err) {
        logger.warn('mcp-network', 'Fetch.enable failed when adding intercept rule', { winId: id, error: String(err?.message || err) });
      }
      return { added: true, ruleId: rule.id, totalRules: rules.length };
    }
    throw new Error(`Unsupported intercept action: ${action}`);
  }

  function handleAiDownload(winObj, item) {
    try {
      const cfg = getConfig();
      const baseDir = (cfg.aiDownloadDir && cfg.aiDownloadDir.trim()) || defaultAiDownloadBaseDir();
      const clientSlug = (!winObj?.aiOwnerClientId || winObj.aiOwnerClientId === 'default') ? 'default' : slugifyClient(winObj?.aiOwnerClientName || 'default');
      const targetDir = path.join(baseDir, clientSlug);
      fs.mkdirSync(targetDir, { recursive: true });
      const rawName = item.getFilename() || ('download-' + Date.now());
      const safeName = path.basename(rawName).replace(/[\\/:*?"<>|]/g, '_');
      const ext = path.extname(safeName);
      const stem = path.basename(safeName, ext);
      let savePath = path.join(targetDir, safeName);
      let n = 1;
      while (fs.existsSync(savePath) && n < 999) {
        savePath = path.join(targetDir, `${stem} (${n++})${ext}`);
      }
      item.setSavePath(savePath);

      let winId = null;
      for (const [id, w] of wins.entries()) {
        if (w === winObj) { winId = id; break; }
      }
      const rec = {
        id: 'aid_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        winId,
        alias: winObj?.aiAlias || null,
        clientId: winObj?.aiOwnerClientId || 'default',
        clientName: winObj?.aiOwnerClientName || '主令牌',
        filename: path.basename(savePath),
        savePath,
        url: item.getURL(),
        mimeType: item.getMimeType?.() || '',
        state: 'progressing',
        receivedBytes: 0,
        totalBytes: item.getTotalBytes?.() || 0,
        startedAt: Date.now(),
        completedAt: null,
      };
      aiDownloads.unshift(rec);
      if (aiDownloads.length > 100) aiDownloads.length = 100;

      item.on('updated', (_ev, state) => {
        rec.receivedBytes = item.getReceivedBytes?.() || rec.receivedBytes;
        rec.totalBytes = item.getTotalBytes?.() || rec.totalBytes;
        rec.state = state === 'interrupted' ? 'interrupted' : 'progressing';
      });
      item.once('done', (_ev, state) => {
        rec.state = state;
        rec.receivedBytes = item.getReceivedBytes?.() || rec.receivedBytes;
        rec.totalBytes = item.getTotalBytes?.() || rec.totalBytes;
        rec.savePath = item.getSavePath?.() || rec.savePath;
        rec.completedAt = Date.now();
        if (winId != null) {
          publishPageEvent(winId, 'download', {
            downloadId: rec.id,
            filename: rec.filename,
            savePath: rec.savePath,
            state: rec.state,
            totalBytes: rec.totalBytes,
          });
        }
        emitToRenderer({ type: 'ai-download-updated', download: rec });
      });
      return rec;
    } catch (err) {
      logger.warn('mcp-network', 'handleAiDownload failed', { error: String(err?.message || err) });
      return null;
    }
  }

  function listDownloads(winIdFilter, limit = 20) {
    const cap = Math.min(100, Math.max(1, Number(limit) || 20));
    let list = aiDownloads.slice();
    if (winIdFilter !== null && winIdFilter !== undefined) list = list.filter(d => d.winId === winIdFilter);
    return { count: Math.min(cap, list.length), downloads: list.slice(0, cap) };
  }

  function getRecentDownloads(limit = 10) {
    return aiDownloads.slice(0, limit);
  }

  return {
    defaultAiDownloadBaseDir,
    ensureWindowLog,
    clearWindowNetwork,
    wireCdpEvents,
    handleGetNetwork,
    handleInterceptNetwork,
    handleAiDownload,
    listDownloads,
    getRecentDownloads,
  };
}

module.exports = { wildcardToRegExp, createMcpNetwork };
