#!/usr/bin/env node
'use strict';

const os = require('os');
const path = require('path');
const { analyzeTraceFile, formatAnalysisReport, TRACE_FILENAME } = require('../src/main/agent-trace');

function resolveDefaultTracePath() {
  if (process.platform === 'darwin') {
    return path.join(os.homedir(), 'Library', 'Application Support', 'Panvo', 'logs', TRACE_FILENAME);
  }
  if (process.platform === 'win32') {
    const appData = process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming');
    return path.join(appData, 'Panvo', 'logs', TRACE_FILENAME);
  }
  return path.join(os.homedir(), '.config', 'Panvo', 'logs', TRACE_FILENAME);
}

const args = process.argv.slice(2);
let filePath = '';
let limit = 50;
let asJson = false;
for (let i = 0; i < args.length; i++) {
  const a = args[i];
  if (a === '--json') asJson = true;
  else if (a === '--limit' && args[i + 1]) { limit = Math.max(1, Number(args[++i]) || 50); }
  else if (!a.startsWith('-')) filePath = a;
}

const target = filePath || resolveDefaultTracePath();
const res = analyzeTraceFile(target, { limit });
if (asJson) {
  console.log(JSON.stringify(res, null, 2));
} else if (!res.ok) {
  console.log(`未找到日志文件：${target}`);
  console.log('运行几次 Panvo AI 助理任务后会自动生成。');
} else {
  console.log(`日志文件：${res.filePath}`);
  console.log(formatAnalysisReport(res.summary));
}
