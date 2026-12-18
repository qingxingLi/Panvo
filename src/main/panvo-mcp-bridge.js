#!/usr/bin/env node
// Panvo MCP Stdio Bridge (零外部依赖)
// 将 Cursor / Claude Desktop / Gemini CLI 的 stdio JSON-RPC 消息转发到本机 Panvo MCP 服务
// 用法：node panvo-mcp-bridge.js --port 19527 --token panvo_xxx
// 或通过环境变量 PANVO_MCP_PORT / PANVO_MCP_TOKEN（兼容 CAYO_MCP_*）传入

const http = require('http');
const readline = require('readline');
const crypto = require('crypto');

function parseArgs(argv) {
  const out = {};
  for (let i = 2; i < argv.length; i++) {
    const k = argv[i];
    if ((k === '--port' || k === '-p') && argv[i + 1]) { out.port = Number(argv[++i]); }
    else if ((k === '--token' || k === '-t') && argv[i + 1]) { out.token = argv[++i]; }
    else if ((k === '--client' || k === '-c') && argv[i + 1]) { out.client = argv[++i]; }
    else if (k === '--host' && argv[i + 1]) { out.host = argv[++i]; }
  }
  return out;
}

const args = parseArgs(process.argv);
const HOST = args.host || process.env.PANVO_MCP_HOST || process.env.CAYO_MCP_HOST || '127.0.0.1';
const PORT = Number(args.port || process.env.PANVO_MCP_PORT || process.env.CAYO_MCP_PORT || 19527);
const TOKEN = String(args.token || process.env.PANVO_MCP_TOKEN || process.env.CAYO_MCP_TOKEN || '').trim();
const CLIENT_NAME = String(args.client || process.env.PANVO_MCP_CLIENT || '').trim();
const BRIDGE_INSTANCE_ID = 'bridge_' + crypto.randomBytes(6).toString('hex');
let mcpSessionId = '';

if (!TOKEN) {
  process.stderr.write('[panvo-mcp-bridge] Missing token. Pass --token <token> or set PANVO_MCP_TOKEN.\n');
}

function postJsonRpc(payloadStr) {
  return new Promise((resolve, reject) => {
    const body = Buffer.from(payloadStr, 'utf8');
    const req = http.request({
      hostname: HOST,
      port: PORT,
      path: '/mcp',
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Content-Length': body.length,
        'X-Panvo-Bridge-Id': BRIDGE_INSTANCE_ID,
        ...(CLIENT_NAME ? { 'X-Panvo-Client': CLIENT_NAME } : {}),
        ...(mcpSessionId ? { 'Mcp-Session-Id': mcpSessionId } : {}),
        ...(TOKEN ? { Authorization: `Bearer ${TOKEN}` } : {}),
      },
    }, res => {
      const sid = res.headers['mcp-session-id'];
      if (sid && typeof sid === 'string') mcpSessionId = sid;
      res.on('error', reject);
      const chunks = [];
      res.on('data', c => chunks.push(c));
      res.on('end', () => {
        const text = Buffer.concat(chunks).toString('utf8').trim();
        resolve({ status: res.statusCode || 500, text });
      });
    });
    req.on('error', reject);
    req.write(body);
    req.end();
  });
}

function writeRpcError(parsed, code, message) {
  if (Array.isArray(parsed)) {
    const errs = parsed
      .filter(m => m && m.id !== undefined)
      .map(m => ({ jsonrpc: '2.0', id: m.id, error: { code, message } }));
    if (errs.length) process.stdout.write(JSON.stringify(errs) + '\n');
  } else if (parsed && parsed.id !== undefined) {
    process.stdout.write(JSON.stringify({ jsonrpc: '2.0', id: parsed.id, error: { code, message } }) + '\n');
  }
}

process.stdout.on('error', err => {
  if (err && err.code === 'EPIPE') process.exit(0);
});

const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
let lineQueue = Promise.resolve();

async function handleLine(line) {
  const trimmed = line.trim();
  if (!trimmed) return;
  let parsed = null;
  try {
    parsed = JSON.parse(trimmed);
  } catch {
    return;
  }
  try {
    const { status, text } = await postJsonRpc(trimmed);
    if (status === 202) return;
    if (status === 401) {
      writeRpcError(parsed, -32001, 'Unauthorized: please check Panvo MCP token in Settings -> AI 协同.');
      return;
    }
    if (status < 200 || status >= 300) {
      writeRpcError(parsed, -32000, `Panvo MCP HTTP ${status}: ${text.slice(0, 240)}`);
      return;
    }
    if (!text) return;
    try {
      JSON.parse(text);
    } catch {
      writeRpcError(parsed, -32603, 'Invalid JSON-RPC response from Panvo MCP.');
      return;
    }
    process.stdout.write(text + '\n');
  } catch (err) {
    writeRpcError(
      parsed,
      -32000,
      `Cannot connect to Panvo MCP at http://${HOST}:${PORT}/mcp (${err.message}). Make sure Panvo is running and AI 协同 is enabled.`
    );
  }
}

rl.on('line', line => {
  lineQueue = lineQueue.then(() => handleLine(line)).catch(() => {});
});
