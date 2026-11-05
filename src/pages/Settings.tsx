import { useEffect, useRef, useState } from 'react';
import { Check, Download, FileUp, KeyRound, Loader2, Play, Plus, Server, Terminal, Trash2, Unplug } from 'lucide-react';
import { all, currentCompany, exportBytes, getServerConfig, readOnlyQuery, remoteList, run, scalar, setServerConfig, shareCurrentToServer, tx, useDataVersion } from '../db/engine';
import { TABLE_INFO } from '../db/schema';
import { CLAUDE_MODELS, complete, isLlmReady, setLlm, useLlm, type Provider } from '../ai/llm';
import { DataTable, Field, Help, Modal, Panel, Tip, attempt, downloadCsv, toast } from '../ui/kit';
import { decodeText, parseCsv } from './fileParse';

const DEFAULT_BRIDGE = typeof location !== 'undefined' && !location.hostname.endsWith('github.io') && location.port === '8787' ? location.origin : 'http://127.0.0.1:8787';

export function LlmForm() {
  const s = useLlm();
  const [testing, setTesting] = useState(false);
  const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
  const test = async () => {
    setTesting(true); setResult(null);
    try {
      const reply = await complete('짧게 답하세요.', [{ role: 'user', content: '연결 확인입니다. "연결 성공"이라고만 답하세요.' }], { maxTokens: 2000 });
      setResult({ ok: true, text: reply.slice(0, 120) });
    } catch (e) { setResult({ ok: false, text: (e as Error).message }); } finally { setTesting(false); }
  };
  const providers: { key: Provider; label: string; desc: string; icon: any }[] = [
    { key: 'none', label: '연결 안 함', desc: '규칙 기반 분석만 사용합니다', icon: Unplug },
    { key: 'anthropic', label: 'Claude API', desc: 'API 키로 브라우저에서 바로 연결합니다', icon: KeyRound },
    { key: 'cli', label: 'Claude CLI', desc: 'PC의 claude 명령을 연결 서버로 사용합니다', icon: Terminal },
    { key: 'openai', label: 'OpenAI 호환 LLM', desc: 'Ollama, LM Studio, vLLM, 사내 LLM 서버', icon: Server },
  ];
  return (
    <div className="llm-form">
      <div className="provider-grid">
        {providers.map((p) => (
          <button key={p.key} className={s.provider === p.key ? 'provider on' : 'provider'} aria-pressed={s.provider === p.key} onClick={() => { setResult(null); setLlm({ provider: p.key, ...(p.key === 'cli' && !s.bridgeUrl ? { bridgeUrl: getServerConfig().url || DEFAULT_BRIDGE } : {}), ...(p.key === 'anthropic' && !s.model.startsWith('claude-') ? { model: 'claude-opus-5-5' } : {}) }); }}>
            <p.icon size={18} /><b>{p.label}</b><span>{p.desc}</span>
          </button>
        ))}
      </div>
      {s.provider === 'anthropic' && (
        <div className="form-grid">
          <Field label="API 키" help="이 브라우저에만 저장되고 Anthropic API로만 전송됩니다. 공용 PC에서는 사용 후 지우세요"><input type="password" autoComplete="off" value={s.apiKey} onChange={(e) => setLlm({ apiKey: e.target.value.trim() })} placeholder="sk-ant-..." /></Field>
          <Field label="모델"><select value={s.model} onChange={(e) => setLlm({ model: e.target.value })}>{CLAUDE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
        </div>
      )}
      {s.provider === 'cli' && (
        <>
          <div className="callout neutral">
            <b>연결 방법</b>: 이 저장소를 받은 PC에서 아래 명령을 실행하면 토큰이 표시됩니다. Claude CLI는 로그인되어 있어야 합니다.
            <pre className="cmd">npm install{'\n'}npm run server</pre>
            AI는 도구 사용이 꺼진 상태로 실행되어 PC의 파일이나 명령에 접근할 수 없습니다.
          </div>
          <div className="form-grid">
            <Field label="연결 서버 주소"><input value={s.bridgeUrl} onChange={(e) => setLlm({ bridgeUrl: e.target.value.trim() })} /></Field>
            <Field label="연결 토큰" help="서버를 시작할 때 터미널에 표시됩니다"><input type="password" autoComplete="off" value={s.bridgeToken} onChange={(e) => setLlm({ bridgeToken: e.target.value.trim() })} /></Field>
            <Field label="모델" help="비워 두면 CLI 기본 모델을 사용합니다"><select value={s.model} onChange={(e) => setLlm({ model: e.target.value })}><option value="">CLI 기본</option>{CLAUDE_MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}</select></Field>
          </div>
        </>
      )}
      {s.provider === 'openai' && (
        <>
          <div className="form-grid">
            <Field label="서버 주소" help="/chat/completions 앞까지의 주소. Ollama 기본값은 http://localhost:11434/v1"><input value={s.baseUrl} onChange={(e) => setLlm({ baseUrl: e.target.value.trim() })} /></Field>
            <Field label="모델 이름" hint="예: llama3.1, qwen2.5"><input value={s.model} onChange={(e) => setLlm({ model: e.target.value.trim() })} /></Field>
            <Field label="API 키(선택)"><input type="password" autoComplete="off" value={s.apiKey} onChange={(e) => setLlm({ apiKey: e.target.value.trim() })} /></Field>
          </div>
          <p className="muted small">배포된 사이트에서 Ollama를 쓰려면 Ollama 실행 전에 환경 변수 OLLAMA_ORIGINS에 이 사이트 주소를 넣어 주세요.</p>
        </>
      )}
      {s.provider !== 'none' && (
        <div className="test-row">
          <button className="btn primary" disabled={testing || !isLlmReady(s)} onClick={() => void test()}>{testing ? <Loader2 className="spin" size={15} /> : <Check size={15} />}연결 테스트</button>
          {result && <span className={result.ok ? 'pos' : 'neg'}>{result.ok ? `응답: ${result.text}` : result.text}</span>}
        </div>
      )}
    </div>
  );
}

export function SettingsPage() {
  const company = currentCompany();
  useDataVersion();
  const [srv, setSrv] = useState(getServerConfig());
  const [srvMsg, setSrvMsg] = useState('');
  const saveSrv = async () => {
    setServerConfig(srv);
    try {
      if (srv.url) { const l = await remoteList(); setSrvMsg(`연결되었습니다. 공유 회사 ${l.length}곳`); toast('팀 서버에 연결했습니다'); } else setSrvMsg('연결을 해제했습니다');
    } catch (e) { setSrvMsg((e as Error).message); }
  };
  const share = async () => {
    try { await shareCurrentToServer(); toast('팀 서버에 공유했습니다. 다른 PC에서도 이 회사를 열 수 있습니다.'); }
    catch (e) { toast((e as Error).message, 'err'); }
  };
  const exportDb = () => {
    const url = URL.createObjectURL(new Blob([exportBytes() as BlobPart], { type: 'application/x-sqlite3' }));
    const a = document.createElement('a');
    a.href = url; a.download = `${company?.name ?? 'company'}.sqlite`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  };
  return (
    <div className="page">
      <header className="page-head"><div><h1>설정</h1><p>AI 연결, 팀 공유, DB 백업을 관리합니다.</p></div></header>
      <Panel title="AI 연결" help="이슈 분석, 문서 분석, 코파일럿, 회사 구성, 심층 진단에 사용합니다. 연결하지 않아도 규칙 기반으로 동작합니다"><LlmForm /></Panel>
      <Panel title="팀 서버" help="여러 PC에서 같은 회사 DB로 협업합니다. npm run server:lan으로 사내 PC에서 실행하세요">
        <div className="form-grid">
          <Field label="서버 주소"><input value={srv.url} onChange={(e) => setSrv({ ...srv, url: e.target.value.trim() })} placeholder="http://192.168.0.10:8787" /></Field>
          <Field label="접속 토큰"><input type="password" autoComplete="off" value={srv.token} onChange={(e) => setSrv({ ...srv, token: e.target.value.trim() })} /></Field>
        </div>
        <div className="test-row">
          <button className="btn ghost" onClick={() => void saveSrv()}><Server size={15} />저장 및 연결 확인</button>
          {company && !company.remote && srv.url && <button className="btn primary" onClick={() => void share()}>이 회사를 팀에 공유</button>}
          {company?.remote && <span className="pos">이 회사는 팀 서버와 동기화 중입니다</span>}
          {srvMsg && <span className="muted small">{srvMsg}</span>}
        </div>
        <p className="muted small">GitHub Pages 주소(https)에서는 브라우저 보안 때문에 사내 http 서버에 연결되지 않을 수 있습니다. 팀 서버 주소로 직접 접속해 사용하세요.</p>
      </Panel>
      {company && (
        <Panel title="DB 백업" help="회사 DB는 표준 SQLite 파일입니다. 브라우저 데이터를 지우면 함께 지워지므로 정기적으로 백업하세요">
          <button className="btn ghost" onClick={exportDb}><Download size={15} />{company.name} DB 내려받기</button>
        </Panel>
      )}
    </div>
  );
}

// ---------- 데이터 관리 ----------
export function DataPage() {
  const version = useDataVersion();
  const tables = Object.keys(TABLE_INFO);
  const [table, setTable] = useState('items');
  const [mode, setMode] = useState<'table' | 'sql'>('table');
  const [editing, setEditing] = useState<any>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const info = TABLE_INFO[table];
  const cols = all<any>(`PRAGMA table_info(${table})`);
  const rows = all<any>(`SELECT rowid AS _rowid, * FROM ${table} ORDER BY rowid DESC LIMIT 2000`);
  const count = (t: string) => scalar<number>(`SELECT COUNT(*) FROM ${t}`) ?? 0;
  const remove = (r: any) => {
    if (!confirm('이 행을 삭제할까요? 연결된 데이터가 있으면 삭제되지 않습니다.')) return;
    attempt(() => tx(() => run(`DELETE FROM ${table} WHERE rowid=?`, [r._rowid])), '삭제했습니다');
  };
  const importCsv = async (f: File) => {
    const parsed = parseCsv(decodeText(await f.arrayBuffer()));
    if (parsed.length < 2) return toast('CSV에 데이터가 없습니다', 'err');
    const known = new Set(cols.map((c) => c.name));
    const head = parsed[0].map((h) => h.trim());
    const use = head.map((h, i) => ({ h, i })).filter((x) => known.has(x.h));
    if (!use.length) return toast(`CSV 첫 줄에 컬럼 이름이 필요합니다: ${cols.map((c) => c.name).join(', ')}`, 'err');
    const n = attempt(() => tx(() => {
      const sql = `INSERT OR REPLACE INTO ${table}(${use.map((u) => u.h).join(',')}) VALUES(${use.map(() => '?').join(',')})`;
      parsed.slice(1).forEach((r) => run(sql, use.map((u) => (r[u.i] === '' ? null : r[u.i]))));
      return parsed.length - 1;
    }));
    if (n != null) toast(`${n}행을 가져왔습니다`);
  };
  const template = () => downloadCsv(`${table}_양식`, cols.filter((c) => !c.pk || table === 'bom').map((c) => ({ key: c.name, label: c.name })), []);
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>데이터 관리</h1><p>회사 DB의 모든 표를 보고, 기준 정보를 직접 고치거나 CSV로 올립니다. 수량과 금액의 원장은 업무 도구에서만 변경됩니다.</p></div>
        <div className="head-actions">
          <button className={mode === 'table' ? 'btn primary' : 'btn ghost'} onClick={() => setMode('table')}>표 보기</button>
          <Tip text="SELECT 문으로 원하는 데이터를 직접 조회합니다. 읽기 전용입니다"><button className={mode === 'sql' ? 'btn primary' : 'btn ghost'} onClick={() => setMode('sql')}>SQL 조회</button></Tip>
        </div>
      </header>
      {mode === 'sql' ? <SqlConsole /> : (
        <div className="data-layout">
          <nav className="table-nav" aria-label="표 목록">
            {tables.map((t) => (
              <Tip key={t} side="right" text={`${TABLE_INFO[t].desc} (${t})`} block>
                <button className={t === table ? 'on' : ''} onClick={() => setTable(t)}><span>{TABLE_INFO[t].label}</span><em>{count(t).toLocaleString()}</em></button>
              </Tip>
            ))}
          </nav>
          <Panel flush title={<>{info.label}<Help text={info.desc} /></>} actions={info.editable ? (
            <>
              <button className="btn ghost sm" onClick={template}>CSV 양식</button>
              <button className="btn ghost sm" onClick={() => fileRef.current?.click()}><FileUp size={14} />CSV 올리기</button>
              <input ref={fileRef} type="file" accept=".csv" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importCsv(f); e.target.value = ''; }} />
              <button className="btn primary sm" onClick={() => setEditing({})}><Plus size={14} />행 추가</button>
            </>) : undefined}>
            <DataTable key={table + version} search csvName={table} pageSize={14} rows={rows} rowKey={(r) => r._rowid} onRow={info.editable ? setEditing : undefined}
              cols={[...cols.map((c) => ({ key: c.name, label: c.name, render: (r: any) => { const v = r[c.name]; const s = v == null ? '-' : typeof v === 'number' ? v.toLocaleString('ko-KR', { maximumFractionDigits: 3 }) : String(v); return <span className="clip">{s.length > 60 ? s.slice(0, 60) + '…' : s}</span>; } })),
                ...(info.editable ? [{ key: '_x', label: '', value: () => '', render: (r: any) => <button className="icon-btn" aria-label="행 삭제" onClick={(e) => { e.stopPropagation(); remove(r); }}><Trash2 size={14} /></button> }] : [])]} />
          </Panel>
        </div>
      )}
      {editing && <RowEditor table={table} cols={cols} row={editing} onClose={() => setEditing(null)} />}
    </div>
  );
}

function RowEditor({ table, cols, row, onClose }: { table: string; cols: any[]; row: any; onClose: () => void }) {
  const isNew = row._rowid == null;
  const editable = cols.filter((c) => !(c.pk && c.name === 'id'));
  const [vals, setVals] = useState<Record<string, any>>(() => Object.fromEntries(editable.map((c) => [c.name, row[c.name] ?? c.dflt_value?.replace(/^'|'$/g, '') ?? ''])));
  const save = () => {
    const toVal = (c: any) => {
      const v = vals[c.name];
      if (v === '' || v == null) return null;
      return /INT|REAL/i.test(c.type) ? Number(v) : v;
    };
    const ok = attempt(() => tx(() => {
      if (isNew) run(`INSERT INTO ${table}(${editable.map((c) => c.name).join(',')}) VALUES(${editable.map(() => '?').join(',')})`, editable.map(toVal));
      else run(`UPDATE ${table} SET ${editable.map((c) => `${c.name}=?`).join(',')} WHERE rowid=?`, [...editable.map(toVal), row._rowid]);
      return true;
    }));
    if (ok) { toast('저장했습니다'); onClose(); }
  };
  return (
    <Modal wide title={`${TABLE_INFO[table].label} ${isNew ? '추가' : '수정'}`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>저장</button></>}>
      <div className="form-grid">
        {editable.map((c) => (
          <Field key={c.name} label={c.name} hint={c.notnull ? '필수' : undefined}>
            <input type={/INT|REAL/i.test(c.type) ? 'number' : 'text'} step="any" value={vals[c.name] ?? ''} onChange={(e) => setVals({ ...vals, [c.name]: e.target.value })} />
          </Field>
        ))}
      </div>
    </Modal>
  );
}

function SqlConsole() {
  const [sql, setSql] = useState("SELECT code, name, on_hand, safety_stock\nFROM v_stock\nWHERE type='RM' AND on_hand < safety_stock");
  const [res, setRes] = useState<{ columns: string[]; rows: any[] } | null>(null);
  const [err, setErr] = useState('');
  const exec = () => {
    setErr('');
    try { setRes(readOnlyQuery(sql, 1000)); } catch (e) { setRes(null); setErr((e as Error).message); }
  };
  useEffect(exec, []); // eslint-disable-line
  return (
    <Panel flush title="SQL 조회" help="읽기 전용입니다. SELECT와 WITH만 실행할 수 있습니다" actions={<button className="btn primary sm" onClick={exec}><Play size={14} />실행</button>}>
      <textarea className="sql-box" rows={5} spellCheck={false} aria-label="SQL" value={sql} onChange={(e) => setSql(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) exec(); }} />
      {err && <div className="callout warn">{err}</div>}
      {res && <DataTable csvName="조회결과" pageSize={12} rows={res.rows} cols={res.columns.map((c) => ({ key: c, label: c, render: (r: any) => (typeof r[c] === 'number' ? r[c].toLocaleString('ko-KR', { maximumFractionDigits: 3 }) : String(r[c] ?? '-')) }))} empty="결과가 없습니다" />}
    </Panel>
  );
}
