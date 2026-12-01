/**
 * ATOM Studio local server: serves the built app and holds the Gemini key in memory.
 * No third-party packages. Binds to this computer only unless started with --lan.
 */
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { networkInterfaces } from 'node:os';
import { extname, join, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_MODEL, GeminiError, listModels, streamChat, testModel, validModel } from './gemini.mjs';

const [major, minor] = process.versions.node.split('.').map(Number);
if (major < 20 || (major === 20 && minor < 3)) { console.error('ATOM Studio needs Node.js 20.3 or newer.'); process.exit(1); }

const DIST = resolve(fileURLToPath(new URL('../dist', import.meta.url)));
const PORT = Number(process.env.PORT) || 4173;
const LAN = process.argv.includes('--lan');
const PAIR_CODE = String(randomInt(0, 1e8)).padStart(8, '0');

/** In memory only. Never written to disk, never logged, never sent back to a client. */
let apiKey = null;
const sessions = new Set();
let pairFailures = 0;
let activeChats = 0;

const lanAddresses = () => Object.values(networkInterfaces()).flat().filter((i) => i && i.family === 'IPv4' && !i.internal).map((i) => i.address);
const allowedHosts = () => new Set(['localhost', '127.0.0.1', '[::1]', ...(LAN ? lanAddresses() : [])].map((h) => `${h}:${PORT}`));

const isLoopback = (req) => ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req.socket.remoteAddress);
/** The key may only be managed from the computer running the server. */
const isOwner = (req) => isLoopback(req) && /^(localhost|127\.0\.0\.1|\[::1\]):\d+$/.test(req.headers.host ?? '');
const cookie = (req) => /(?:^|;\s*)atom_session=([a-f0-9]{48})/.exec(req.headers.cookie ?? '')?.[1];

const SECURITY = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'x-frame-options': 'DENY',
  'content-security-policy': "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
};

function json(res, status, body, headers = {}) {
  res.writeHead(status, { ...SECURITY, 'content-type': 'application/json', 'cache-control': 'no-store', ...headers });
  res.end(JSON.stringify(body));
}

async function readBody(req, limit) {
  if (!/^application\/json/.test(req.headers['content-type'] ?? '')) throw new GeminiError('Expected JSON.', 415);
  const chunks = [];
  let size = 0;
  for await (const c of req) {
    size += c.length;
    if (size > limit) throw new GeminiError('Request is too large. Try a smaller project.', 413);
    chunks.push(c);
  }
  try { return JSON.parse(Buffer.concat(chunks).toString('utf8')) ?? {}; } catch { throw new GeminiError('Invalid JSON.', 400); }
}

async function api(req, res, path) {
  // Cross-site protection: a custom header forces a CORS preflight (never granted), and Origin must match.
  if (req.headers['x-atom-request'] !== '1') return json(res, 403, { error: 'Request refused.' });
  const origin = req.headers.origin;
  if (origin && origin !== `http://${req.headers.host}`) return json(res, 403, { error: 'Cross-origin request refused.' });

  let token = cookie(req);
  let paired = !!token && sessions.has(token);

  if (path === '/api/pair' && req.method === 'POST') {
    if (pairFailures >= 10) return json(res, 429, { error: 'Too many wrong codes. Restart the server to get a new one.' });
    const { code } = await readBody(req, 1000);
    const given = Buffer.from(String(code ?? '').replace(/\D/g, '').padEnd(8).slice(0, 8));
    if (!LAN || !timingSafeEqual(given, Buffer.from(PAIR_CODE))) { pairFailures++; return json(res, 401, { error: 'That pairing code is not correct.' }); }
    token = randomBytes(24).toString('hex');
    sessions.add(token);
    return json(res, 200, { ok: true }, { 'set-cookie': `atom_session=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=86400` });
  }

  if (path === '/api/status' && req.method === 'GET') {
    const headers = {};
    if (!paired && isOwner(req)) {
      token = randomBytes(24).toString('hex');
      sessions.add(token);
      if (sessions.size > 200) sessions.delete(sessions.values().next().value);
      headers['set-cookie'] = `atom_session=${token}; HttpOnly; SameSite=Strict; Path=/api; Max-Age=86400`;
      paired = true;
    }
    return json(res, 200, { paired, owner: isOwner(req), lan: LAN, configured: paired && !!apiKey, defaultModel: DEFAULT_MODEL }, headers);
  }

  if (!paired) return json(res, 401, { error: 'This device is not paired with the ATOM server.' });

  if (path === '/api/gemini/key') {
    if (!isOwner(req)) return json(res, 403, { error: 'The API key can only be changed on the computer running ATOM.' });
    if (req.method === 'DELETE') { apiKey = null; return json(res, 200, { configured: false }); }
    if (req.method === 'POST') {
      const { key } = await readBody(req, 2000);
      const k = typeof key === 'string' ? key.trim() : '';
      if (!/^[\x21-\x7e]{20,400}$/.test(k)) return json(res, 400, { error: 'That does not look like an API key.' });
      const models = await listModels(k); // verifies the key before keeping it
      apiKey = k;
      return json(res, 200, { configured: true, models });
    }
  }

  if (!apiKey) return json(res, 409, { error: 'Gemini is not connected. Add your API key in Settings.' });

  if (path === '/api/gemini/models' && req.method === 'GET') return json(res, 200, { models: await listModels(apiKey) });

  if (path === '/api/gemini/test' && req.method === 'POST') {
    const { model } = await readBody(req, 1000);
    if (!validModel(model)) return json(res, 400, { error: 'Invalid model name.' });
    const t = Date.now();
    await testModel(apiKey, model);
    return json(res, 200, { ok: true, ms: Date.now() - t });
  }

  if (path === '/api/gemini/chat' && req.method === 'POST') {
    const { model, message, history, snapshot, library } = await readBody(req, 600_000);
    if (!validModel(model) || typeof message !== 'string' || !message.trim() || message.length > 8000 || !Array.isArray(history)
      || history.length > 30 || history.some((m) => typeof m?.text !== 'string') || typeof snapshot !== 'object' || !Array.isArray(library)) {
      return json(res, 400, { error: 'Invalid chat request.' });
    }
    if (activeChats >= 4) return json(res, 429, { error: 'Too many requests at once.' });
    activeChats++;
    const abort = new AbortController();
    res.on('close', () => abort.abort());
    const emit = (event) => {
      if (!res.headersSent) res.writeHead(200, { ...SECURITY, 'content-type': 'text/event-stream', 'cache-control': 'no-store' });
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    };
    try {
      await streamChat({ key: apiKey, model, message, history, snapshot, library, signal: abort.signal, emit });
      emit({ type: 'done' });
      res.end();
    } catch (e) {
      if (abort.signal.aborted) return;
      const error = e instanceof GeminiError ? e.message : 'The reply was interrupted.';
      if (res.headersSent) { emit({ type: 'error', message: error }); res.end(); } else json(res, e.status ?? 502, { error });
    } finally { activeChats--; }
    return;
  }

  return json(res, 404, { error: 'Not found.' });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.json': 'application/json', '.webmanifest': 'application/manifest+json', '.png': 'image/png', '.svg': 'image/svg+xml', '.ttf': 'font/ttf', '.txt': 'text/plain; charset=utf-8' };

async function files(req, res, path) {
  if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405, SECURITY); return res.end(); }
  const file = join(DIST, path === '/' ? 'index.html' : path);
  if (file !== DIST && !file.startsWith(DIST + sep)) { res.writeHead(403, SECURITY); return res.end(); }
  try {
    if (!(await stat(file)).isFile()) throw new Error('not a file');
    const body = await readFile(file);
    // The sketch runner needs eval to run user code. It is isolated: no network, no DOM, own origin-less context.
    const csp = path === '/sketch-worker.js' ? { 'content-security-policy': "default-src 'none'; script-src 'self' 'unsafe-eval'; connect-src 'none'" } : {};
    res.writeHead(200, { ...SECURITY, ...csp, 'content-type': TYPES[extname(file)] ?? 'application/octet-stream', 'cache-control': 'no-cache' });
    res.end(req.method === 'HEAD' ? undefined : body);
  } catch {
    res.writeHead(404, { ...SECURITY, 'content-type': 'text/plain' });
    res.end(path === '/' ? 'The app has not been built. Run: npm run build' : 'Not found');
  }
}

const server = createServer(async (req, res) => {
  try {
    // Rejecting unknown Host headers blocks DNS-rebinding attacks.
    if (!allowedHosts().has(req.headers.host)) { res.writeHead(421, SECURITY); return res.end('Unknown host.'); }
    const path = decodeURIComponent(new URL(req.url, 'http://x').pathname);
    if (path.startsWith('/api/')) await api(req, res, path);
    else await files(req, res, path);
  } catch (e) {
    const status = e instanceof GeminiError ? e.status : 500;
    if (!res.headersSent) json(res, status, { error: e instanceof GeminiError ? e.message : 'Server error.' });
    else res.end();
  }
});

server.on('error', (e) => { console.error(e.code === 'EADDRINUSE' ? `Port ${PORT} is busy. Start with: PORT=4200 node server/index.mjs` : e.message); process.exit(1); });
server.listen(PORT, LAN ? '0.0.0.0' : '127.0.0.1', () => {
  console.log(`\n  ATOM Studio\n  This computer:  http://localhost:${PORT}`);
  if (LAN) {
    for (const a of lanAddresses()) console.log(`  Same network:   http://${a}:${PORT}`);
    console.log(`  Pairing code:   ${PAIR_CODE.slice(0, 4)} ${PAIR_CODE.slice(4)}  (for AI access from other devices)`);
    console.log('  Network traffic is plain HTTP. Use --lan only on a network you trust.');
  }
  console.log('');
});
