import initSqlJs, { type Database, type SqlJsStatic } from 'sql.js';
import { useMemo, useSyncExternalStore } from 'react';
import { DDL } from './schema';

export interface CompanyMeta {
  id: string; name: string; industry: string; employees: number; createdAt: string;
  remote?: boolean; version?: number;
}

let SQL: SqlJsStatic | null = null;
let db: Database | null = null;
let current: CompanyMeta | null = null;
let dataVersion = 0;
let txDepth = 0;
const listeners = new Set<() => void>();

const isBrowser = typeof window !== 'undefined';

export function uuid() {
  return isBrowser && crypto.randomUUID ? crypto.randomUUID() : 'c' + Date.now().toString(36) + Math.random().toString(36).slice(2, 10);
}

async function sql(): Promise<SqlJsStatic> {
  if (SQL) return SQL;
  if (isBrowser) {
    const wasmUrl = (await import('sql.js/dist/sql-wasm.wasm?url')).default;
    SQL = await initSqlJs({ locateFile: () => wasmUrl });
  } else {
    SQL = await initSqlJs();
  }
  return SQL;
}

function open(bytes?: Uint8Array) {
  if (!SQL) throw new Error('SQL engine not ready');
  const instance = bytes ? new SQL.Database(bytes) : new SQL.Database();
  instance.run('PRAGMA foreign_keys=ON');
  instance.run(DDL);
  return instance;
}

// ---------- reads ----------
function requireDb(): Database {
  if (!db) throw new Error('열린 회사가 없습니다');
  return db;
}
export function all<T = any>(query: string, params: any[] = []): T[] {
  const stmt = requireDb().prepare(query);
  const rows: T[] = [];
  try {
    stmt.bind(params);
    while (stmt.step()) rows.push(stmt.getAsObject() as T);
  } finally {
    stmt.free();
  }
  return rows;
}
export function get<T = any>(query: string, params: any[] = []): T | undefined {
  return all<T>(query, params)[0];
}
export function scalar<T = number>(query: string, params: any[] = []): T {
  const row = get<Record<string, unknown>>(query, params);
  return (row ? Object.values(row)[0] : null) as T;
}
export function run(query: string, params: any[] = []) {
  requireDb().run(query, params);
}
export function lastId(): number {
  return scalar<number>('SELECT last_insert_rowid()');
}

/** Executes LLM- or user-authored SQL strictly read-only. */
export function readOnlyQuery(query: string, limit = 200): { columns: string[]; rows: any[] } {
  const text = query.trim().replace(/;+\s*$/, '');
  if (text.includes(';')) throw new Error('한 번에 하나의 SELECT 문만 실행할 수 있습니다');
  if (!/^(select|with)\b/i.test(text)) throw new Error('읽기 전용 SELECT 문만 실행할 수 있습니다');
  const d = requireDb();
  d.run('PRAGMA query_only=ON');
  try {
    const stmt = d.prepare(text);
    const rows: any[] = [];
    try {
      while (stmt.step() && rows.length < limit) rows.push(stmt.getAsObject());
      return { columns: stmt.getColumnNames(), rows };
    } finally {
      stmt.free();
    }
  } finally {
    d.run('PRAGMA query_only=OFF');
  }
}

// ---------- writes ----------
function bump() {
  dataVersion++;
  listeners.forEach((l) => l());
}

/** Every mutation goes through tx: atomic, persisted, and replayable if the team server reports a conflict. */
export function tx<T>(fn: () => T): T {
  const d = requireDb();
  if (txDepth > 0) return fn();
  txDepth++;
  d.run('BEGIN');
  try {
    const result = fn();
    d.run('COMMIT');
    txDepth--;
    if (current?.remote) pendingOps.push(fn as () => unknown);
    bump();
    scheduleSave();
    return result;
  } catch (err) {
    txDepth--;
    d.run('ROLLBACK');
    throw err;
  }
}

// ---------- React bindings ----------
export function subscribe(l: () => void) {
  listeners.add(l);
  return () => listeners.delete(l);
}
export function useDataVersion() {
  return useSyncExternalStore(subscribe, () => dataVersion);
}
/** Re-runs whenever any write happens to the open company. */
export function useQuery<T = any>(query: string, params: any[] = []): T[] {
  const v = useDataVersion();
  const key = JSON.stringify(params);
  return useMemo(() => (db ? all<T>(query, params) : []), [v, query, key]); // eslint-disable-line
}
export function useComputed<T>(fn: () => T, deps: any[] = []): T {
  const v = useDataVersion();
  return useMemo(fn, [v, ...deps]); // eslint-disable-line
}

// ---------- browser persistence (IndexedDB) ----------
const DB_NAME = 'factorymind';
function idb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const r = indexedDB.open(DB_NAME, 1);
    r.onupgradeneeded = () => {
      r.result.createObjectStore('files');
      r.result.createObjectStore('meta');
    };
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
}
async function idbDo<T>(store: string, mode: IDBTransactionMode, op: (s: IDBObjectStore) => IDBRequest): Promise<T> {
  const conn = await idb();
  return new Promise<T>((resolve, reject) => {
    const t = conn.transaction(store, mode);
    const req = op(t.objectStore(store));
    t.oncomplete = () => { conn.close(); resolve(req.result as T); };
    t.onerror = () => { conn.close(); reject(t.error); };
  });
}

let saveTimer: any = null;
function scheduleSave() {
  if (!isBrowser) return;
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => { saveTimer = null; void saveNow(); }, 400);
}
export function exportBytes(): Uint8Array {
  const bytes = requireDb().export();
  // export() resets connection pragmas
  requireDb().run('PRAGMA foreign_keys=ON');
  return bytes;
}
async function saveNow() {
  if (!current || !db) return;
  const { id, remote } = current;
  const bytes = exportBytes();
  await idbDo('files', 'readwrite', (s) => s.put(bytes, id));
  if (remote) void pushRemote();
}
// A debounced save must not be lost when the tab is closed or put in the background on a tablet.
if (isBrowser) {
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && saveTimer) { clearTimeout(saveTimer); saveTimer = null; void saveNow(); }
  });
}

export async function listLocalCompanies(): Promise<CompanyMeta[]> {
  const rows = await idbDo<CompanyMeta[]>('meta', 'readonly', (s) => s.getAll());
  return rows.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}
export function currentCompany() { return current; }

/** Creates an in-memory database for a new company; call persistCompany afterwards. */
export async function createEmpty(meta: CompanyMeta) {
  await sql();
  db = open();
  current = meta;
  return db;
}
export async function persistCompany() {
  if (!current) return;
  await idbDo('meta', 'readwrite', (s) => s.put(current!, current!.id));
  await idbDo('files', 'readwrite', (s) => s.put(exportBytes(), current!.id));
  rememberLast(current);
  bump();
}
export async function openCompany(meta: CompanyMeta) {
  await sql();
  stopRemoteWatch();
  if (meta.remote) {
    const { bytes, version } = await remoteFetch(meta.id);
    db = open(bytes);
    current = { ...meta, version };
    await idbDo('meta', 'readwrite', (s) => s.put(current!, current!.id));
    startRemoteWatch();
  } else {
    const bytes = await idbDo<Uint8Array>('files', 'readonly', (s) => s.get(meta.id));
    if (!bytes) throw new Error('회사 데이터 파일을 찾을 수 없습니다');
    db = open(bytes);
    current = meta;
  }
  rememberLast(current);
  bump();
}
export async function closeCompany() {
  clearTimeout(saveTimer);
  saveTimer = null;
  await saveNow();
  if (current?.remote) await pushRemote(); // unsent team changes must reach the server first
  stopRemoteWatch();
  rememberLast(null);
  db?.close();
  db = null; current = null;
  bump();
}
function rememberLast(meta: CompanyMeta | null) {
  try { if (meta) localStorage.setItem('fm.last', JSON.stringify(meta)); else localStorage.removeItem('fm.last'); } catch { /* blocked */ }
}
/** Reopens the company in use before a page refresh, so F5 on the shop floor does not lose the place. */
export async function reopenLast(): Promise<boolean> {
  let meta: CompanyMeta | null = null;
  try { meta = JSON.parse(localStorage.getItem('fm.last') ?? 'null'); } catch { /* blocked */ }
  if (!meta) return false;
  try { await openCompany(meta); return true; }
  catch { rememberLast(null); return false; }
}
export async function deleteCompany(id: string) {
  await idbDo('files', 'readwrite', (s) => s.delete(id));
  await idbDo('meta', 'readwrite', (s) => s.delete(id));
  bump();
}
export async function importCompanyFile(name: string, bytes: Uint8Array): Promise<CompanyMeta> {
  await sql();
  const probe = new SQL!.Database(bytes);
  let probeOk = false;
  try { probe.exec('SELECT 1 FROM departments LIMIT 1'); probeOk = true; } catch { /* not ours */ } finally { probe.close(); }
  if (!probeOk) throw new Error('FactoryMind 회사 DB 파일이 아닙니다');
  const meta: CompanyMeta = { id: uuid(), name, industry: '가져온 회사', employees: 0, createdAt: new Date().toISOString() };
  await idbDo('files', 'readwrite', (s) => s.put(bytes, meta.id));
  await idbDo('meta', 'readwrite', (s) => s.put(meta, meta.id));
  return meta;
}

// ---------- Team server sync: optimistic concurrency, replaying local ops on conflict ----------
export interface ServerConfig { url: string; token: string }
export function getServerConfig(): ServerConfig {
  try {
    const raw = localStorage.getItem('fm.server');
    if (raw) return JSON.parse(raw);
  } catch { /* storage may be blocked */ }
  return { url: '', token: '' };
}
export function setServerConfig(c: ServerConfig) {
  try { localStorage.setItem('fm.server', JSON.stringify(c)); } catch { /* ignore */ }
}
function api(path: string, init: RequestInit = {}) {
  const c = getServerConfig();
  if (!c.url) throw new Error('팀 서버가 설정되지 않았습니다');
  return fetch(c.url.replace(/\/$/, '') + path, {
    ...init,
    headers: { ...(init.headers || {}), Authorization: `Bearer ${c.token}` },
  });
}
export async function remoteList(): Promise<CompanyMeta[]> {
  const r = await api('/api/companies');
  if (!r.ok) throw new Error(`팀 서버 오류 (${r.status})`);
  const list: CompanyMeta[] = await r.json();
  return list.map((m) => ({ ...m, remote: true }));
}
async function remoteFetch(id: string) {
  const r = await api(`/api/companies/${encodeURIComponent(id)}/db`);
  if (!r.ok) throw new Error(`회사 DB를 받지 못했습니다 (${r.status})`);
  return { bytes: new Uint8Array(await r.arrayBuffer()), version: Number(r.headers.get('X-Version') || 0) };
}
/** Publishes the open local company to the team server, turning it into a shared company. */
export async function shareCurrentToServer() {
  if (!current || !db) throw new Error('열린 회사가 없습니다');
  const meta = { id: current.id, name: current.name, industry: current.industry, employees: current.employees, createdAt: current.createdAt };
  const r = await api(`/api/companies/${encodeURIComponent(current.id)}/db?meta=${encodeURIComponent(JSON.stringify(meta))}`, {
    method: 'PUT', headers: { 'If-Match': '0', 'Content-Type': 'application/octet-stream' }, body: exportBytes() as BodyInit,
  });
  if (!r.ok) throw new Error(`공유 실패 (${r.status})`);
  const { version } = await r.json();
  current = { ...current, remote: true, version };
  await idbDo('meta', 'readwrite', (s) => s.put(current!, current!.id));
  rememberLast(current);
  startRemoteWatch();
  bump();
}

let pendingOps: (() => unknown)[] = [];
let pushing = false;
let pollTimer: any = null;
export const syncState = { status: 'idle' as 'idle' | 'syncing' | 'offline' | 'dropped', dropped: 0 };

async function pushRemote() {
  if (pushing || !current?.remote || pendingOps.length === 0) return;
  pushing = true;
  syncState.status = 'syncing';
  try {
    for (let attempt = 0; attempt < 5 && pendingOps.length; attempt++) {
      const sent = pendingOps.length;
      const r = await api(`/api/companies/${encodeURIComponent(current.id)}/db`, {
        method: 'PUT',
        headers: { 'If-Match': String(current.version ?? 0), 'Content-Type': 'application/octet-stream' },
        body: exportBytes() as BodyInit,
      });
      if (r.ok) {
        const { version } = await r.json();
        current = { ...current, version };
        pendingOps = pendingOps.slice(sent);
        continue;
      }
      if (r.status !== 409) throw new Error(`sync ${r.status}`);
      // Someone else saved first: take their state and re-apply our operations on top.
      const latest = await remoteFetch(current.id);
      const ops = pendingOps;
      pendingOps = [];
      db?.close();
      db = open(latest.bytes);
      current = { ...current, version: latest.version };
      for (const op of ops) {
        try {
          const d = requireDb();
          d.run('BEGIN'); txDepth++;
          try { op(); d.run('COMMIT'); pendingOps.push(op); }
          catch { d.run('ROLLBACK'); syncState.dropped++; }
          finally { txDepth--; }
        } catch { syncState.dropped++; }
      }
      bump();
    }
    syncState.status = syncState.dropped ? 'dropped' : 'idle';
  } catch {
    syncState.status = 'offline';
  } finally {
    pushing = false;
    bump();
  }
}
function startRemoteWatch() {
  stopRemoteWatch();
  pollTimer = setInterval(async () => {
    if (!current?.remote) return;
    if (pendingOps.length) { void pushRemote(); return; }
    if (pushing || txDepth) return;
    try {
      const r = await api(`/api/companies/${encodeURIComponent(current.id)}/version`);
      if (!r.ok) throw new Error();
      const { version } = await r.json();
      if (version > (current.version ?? 0) && !pendingOps.length) {
        const latest = await remoteFetch(current.id);
        db?.close();
        db = open(latest.bytes);
        current = { ...current, version: latest.version };
        bump();
      }
      if (syncState.status === 'offline') { syncState.status = 'idle'; bump(); }
    } catch {
      if (syncState.status !== 'offline') { syncState.status = 'offline'; bump(); }
    }
  }, 4000);
}
function stopRemoteWatch() {
  clearInterval(pollTimer);
  pollTimer = null;
  pendingOps = [];
  syncState.dropped = 0;
  syncState.status = 'idle';
}

// ---------- company meta helpers ----------
export function getMeta(key: string): string | null {
  return get<{ value: string }>('SELECT value FROM company_meta WHERE key=?', [key])?.value ?? null;
}
export function setMeta(key: string, value: string) {
  tx(() => run('INSERT INTO company_meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', [key, value]));
}
