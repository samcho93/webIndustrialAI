#!/usr/bin/env node
// FactoryMind team server: serves the built app, shares company DBs between PCs, and bridges the Claude CLI.
// No dependencies beyond Node 20+.  Usage: node server/server.mjs [--lan] [--port 8787]
import { createServer } from 'node:http';
import { spawnClaude } from './samstudy-claude.mjs';
import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir, networkInterfaces } from 'node:os';
import { dirname, extname, join, normalize, resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const DATA = process.env.FM_DATA_DIR || join(ROOT, '.data');
const DIST = join(ROOT, 'dist');
const args = process.argv.slice(2);
const LAN = args.includes('--lan');
const PORT = Number(args[args.indexOf('--port') + 1]) > 0 && args.includes('--port') ? Number(args[args.indexOf('--port') + 1]) : Number(process.env.PORT) || 8787;
const HOST = LAN ? '0.0.0.0' : '127.0.0.1';
const MAX_DB = 64 * 1024 * 1024;
const MAX_JSON = 4 * 1024 * 1024;
const CLI_TIMEOUT = 5 * 60 * 1000;
const ALLOWED_ORIGINS = new Set(['https://samcho93.github.io', 'http://localhost:5173', 'http://127.0.0.1:5173', 'http://localhost:4173', 'http://127.0.0.1:4173', ...(process.env.FM_ORIGINS?.split(',') ?? [])]);

mkdirSync(DATA, { recursive: true });
const tokenFile = join(DATA, 'token');
const TOKEN = process.env.FM_TOKEN || (existsSync(tokenFile) ? readFileSync(tokenFile, 'utf8').trim() : (() => {
  const t = randomBytes(18).toString('base64url');
  writeFileSync(tokenFile, t, { mode: 0o600 });
  return t;
})());

const metaFile = join(DATA, 'companies.json');
const companies = existsSync(metaFile) ? JSON.parse(readFileSync(metaFile, 'utf8')) : {};
const saveMeta = () => { writeFileSync(metaFile + '.tmp', JSON.stringify(companies, null, 1)); renameSync(metaFile + '.tmp', metaFile); };
const idOk = (id) => /^[A-Za-z0-9-]{1,64}$/.test(id);
const dbPath = (id) => join(DATA, `${id}.sqlite`);

function authed(req) {
  const given = Buffer.from((req.headers.authorization || '').replace(/^Bearer\s+/i, ''));
  const want = Buffer.from(TOKEN);
  return given.length === want.length && timingSafeEqual(given, want);
}
function send(res, status, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  res.writeHead(status, { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json; charset=utf-8', ...headers });
  res.end(isBuf ? body : JSON.stringify(body));
}
function readBody(req, limit) {
  return new Promise((ok, fail) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { fail(Object.assign(new Error('요청이 너무 큽니다'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => ok(Buffer.concat(chunks)));
    req.on('error', fail);
  });
}

// ---------- Claude CLI bridge ----------
// The prompt travels over stdin and never through the shell. Tools are disabled and the run happens in an empty
// directory, so text inside a company document cannot make the CLI read files or run commands on this PC.
let cliRunning = 0;
async function runClaude({ system, prompt, model }) {
  if (typeof prompt !== 'string' || !prompt.trim()) throw Object.assign(new Error('prompt가 비어 있습니다'), { status: 400 });
  if (model && !/^[a-z0-9.-]{3,60}$/.test(model)) throw Object.assign(new Error('모델 이름이 올바르지 않습니다'), { status: 400 });
  if (cliRunning >= 4) throw Object.assign(new Error('AI 요청이 많습니다. 잠시 후 다시 시도해 주세요.'), { status: 429 });
  cliRunning++;
  const cwd = await mkdtemp(join(tmpdir(), 'fm-claude-'));
  const fullPrompt = system ? `<instructions>\n${system}\n</instructions>\n\n${prompt}` : prompt;
  const cliArgs = ['-p', '--output-format', 'json', '--tools', '', '--no-session-persistence', '--strict-mcp-config', '--setting-sources', 'user', '--disable-slash-commands', ...(model ? ['--model', model] : [])];
  try {
    return await new Promise((ok, fail) => {
      // Claude CLI 연결: SamStudy 공통 모듈 samstudy-claude (SamStudy 앱에서 켜면 앱의 Claude 게이트웨이, 혼자 켜면 이 PC 의 claude 를 직접 — 셸 없이)
      const proc = spawnClaude(cliArgs, { cwd });
      let out = '', err = '';
      const timer = setTimeout(() => { proc.kill(); fail(Object.assign(new Error('Claude CLI 응답 시간이 초과되었습니다'), { status: 504 })); }, CLI_TIMEOUT);
      proc.stdout.on('data', (d) => { out += d; });
      proc.stderr.on('data', (d) => { err += d; });
      proc.on('error', () => { clearTimeout(timer); fail(Object.assign(new Error('claude 명령을 찾지 못했습니다. Claude CLI 설치를 확인해 주세요.'), { status: 500 })); });
      proc.on('close', (code) => {
        clearTimeout(timer);
        let data = null;
        try { data = JSON.parse(out); } catch { /* not JSON: handled below */ }
        if (data?.is_error) return fail(Object.assign(new Error(`Claude CLI 오류: ${String(data.result ?? '').slice(0, 300)}`), { status: 502 }));
        if (data && typeof data.result === 'string') return ok(data.result);
        if (code === 9009 || /not recognized|not found/i.test(err)) return fail(Object.assign(new Error('claude 명령을 찾지 못했습니다. Claude CLI 설치를 확인해 주세요.'), { status: 500 }));
        fail(Object.assign(new Error(`Claude CLI 실행 실패 (${code}): ${(err || out).slice(0, 300)}`), { status: 502 }));
      });
      proc.stdin.on('error', () => {});
      proc.stdin.end(fullPrompt);
    });
  } finally {
    cliRunning--;
    rm(cwd, { recursive: true, force: true }).catch(() => {});
  }
}

// ---------- static files ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.wasm': 'application/wasm', '.json': 'application/json', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.map': 'application/json', '.png': 'image/png' };
function serveStatic(pathname, res) {
  if (!existsSync(DIST)) return send(res, 503, { error: '빌드 파일이 없습니다. 먼저 npm run build를 실행해 주세요.' });
  let rel;
  try { rel = normalize(decodeURIComponent(pathname)).replace(/^[/\\]+/, ''); } catch { return send(res, 400, { error: 'bad path' }); }
  let file = join(DIST, rel);
  if (!file.startsWith(DIST + sep) && file !== DIST) return send(res, 403, { error: 'forbidden' });
  if (!existsSync(file) || statSync(file).isDirectory()) file = join(DIST, 'index.html');
  res.writeHead(200, { 'Content-Type': MIME[extname(file)] || 'application/octet-stream', 'Cache-Control': file.includes(`${sep}assets${sep}`) ? 'public, max-age=31536000, immutable' : 'no-cache' });
  createReadStream(file).pipe(res);
}

// ---------- routes ----------
const server = createServer(async (req, res) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_ORIGINS.has(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, If-Match');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, OPTIONS');
    res.setHeader('Access-Control-Expose-Headers', 'X-Version');
    res.setHeader('Access-Control-Allow-Private-Network', 'true');
  }
  if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  const url = new URL(req.url, 'http://x');
  const path = url.pathname;
  try {
    if (!path.startsWith('/api/')) {
      if (req.method !== 'GET' && req.method !== 'HEAD') return send(res, 405, { error: 'method not allowed' });
      return serveStatic(path, res);
    }
    if (path === '/api/health') return send(res, 200, { ok: true });
    if (!authed(req)) return send(res, 401, { error: '토큰이 올바르지 않습니다' });

    if (path === '/api/llm/claude' && req.method === 'POST') {
      const body = JSON.parse((await readBody(req, MAX_JSON)).toString('utf8'));
      return send(res, 200, { text: await runClaude(body) });
    }
    if (path === '/api/companies' && req.method === 'GET') return send(res, 200, Object.values(companies));

    const m = /^\/api\/companies\/([^/]+)\/(db|version)$/.exec(path);
    if (m) {
      const id = decodeURIComponent(m[1]);
      if (!idOk(id)) return send(res, 400, { error: 'bad id' });
      const meta = companies[id];
      if (m[2] === 'version' && req.method === 'GET') return meta ? send(res, 200, { version: meta.version }) : send(res, 404, { error: 'not found' });
      if (m[2] === 'db' && req.method === 'GET') {
        if (!meta || !existsSync(dbPath(id))) return send(res, 404, { error: 'not found' });
        return send(res, 200, readFileSync(dbPath(id)), { 'X-Version': String(meta.version) });
      }
      if (m[2] === 'db' && req.method === 'PUT') {
        const base = Number(req.headers['if-match'] ?? -1);
        const body = await readBody(req, MAX_DB);
        // Checked after the body has arrived so the version test and the file swap happen with no await in between.
        const cur = companies[id];
        if ((cur?.version ?? 0) !== base) return send(res, 409, { error: 'conflict', version: cur?.version ?? 0 });
        if (body.subarray(0, 15).toString('latin1') !== 'SQLite format 3') return send(res, 400, { error: 'SQLite 파일이 아닙니다' });
        const tmp = `${dbPath(id)}.tmp`;
        writeFileSync(tmp, body);
        renameSync(tmp, dbPath(id));
        let incoming = {};
        try { incoming = JSON.parse(url.searchParams.get('meta') || '{}'); } catch { /* optional */ }
        companies[id] = { ...(cur ?? { id, name: String(incoming.name ?? id), industry: String(incoming.industry ?? ''), employees: Number(incoming.employees) || 0, createdAt: String(incoming.createdAt ?? new Date().toISOString()) }), version: base + 1, updatedAt: new Date().toISOString() };
        saveMeta();
        return send(res, 200, { version: base + 1 });
      }
    }
    send(res, 404, { error: 'not found' });
  } catch (err) {
    const status = err.status || (err instanceof SyntaxError ? 400 : 500);
    if (status >= 500) console.error(err);
    if (!res.headersSent) send(res, status, { error: err.message });
  }
});

server.listen(PORT, HOST, () => {
  console.log('\n  FactoryMind 서버가 시작되었습니다\n');
  console.log(`  주소      http://${LAN ? 'localhost' : '127.0.0.1'}:${PORT}`);
  if (LAN) Object.values(networkInterfaces()).flat().filter((n) => n && n.family === 'IPv4' && !n.internal).forEach((n) => console.log(`  사내 접속 http://${n.address}:${PORT}`));
  console.log(`  토큰      ${TOKEN}`);
  console.log(`\n  앱의 설정 화면에 주소와 토큰을 입력하세요. ${LAN ? '토큰은 사내 사용자에게만 공유하세요. 통신은 암호화되지 않습니다.' : '사내 공유는 npm run server:lan 으로 실행하세요.'}\n`);
});
