import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, FilePlus, FileUp, ListPlus, Loader2, Send, Share2, Sparkles, Trash2 } from 'lucide-react';
import { all, useQuery } from '../db/engine';
import { analyzeDocument } from '../ai/agent';
import { isLlmReady, providerLabel, useLlm } from '../ai/llm';
import { applyDocAnalysis, type DocAnalysis } from '../ai/rules';
import { addComment, createDocument, createTask, dateAdd, deleteDocument, markDocShare, shareDocument, today, unshareDocument } from '../domain/ops';
import { Badge, DataTable, Field, Kpi, Modal, Panel, StatusBadge, Tip, go, pct, toast } from '../ui/kit';
import { Meter } from '../ui/charts';
import { DeptSelect } from '../tools/shell';
import { useSession } from '../ui/session';
import { parseFile } from './fileParse';

export function DocumentsPage({ id }: { id?: number }) {
  return id ? <DocDetail id={id} /> : <DocList />;
}

function DocList() {
  const [creating, setCreating] = useState(false);
  const rows = useQuery<any>(`SELECT d.*, o.name AS owner, (SELECT COUNT(*) FROM doc_shares s WHERE s.doc_id=d.id) AS shares, (SELECT COUNT(*) FROM doc_shares s WHERE s.doc_id=d.id AND s.status='ACK') AS acks
    FROM documents d LEFT JOIN departments o ON o.id=d.dept_id ORDER BY d.created_at DESC, d.id DESC`);
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>문서 허브</h1><p>부서 문서를 한곳에 모아 내용을 분석하고, 관련 부서·품목·거래처와 연결합니다. 같은 문서를 각 부서에 공유하고 확인 여부를 추적합니다.</p></div>
        <div className="head-actions"><button className="btn primary" onClick={() => setCreating(true)}><FilePlus size={15} />문서 등록</button></div>
      </header>
      <div className="kpi-row">
        <Kpi label="전체 문서" value={`${rows.length}건`} />
        <Kpi label="미분석" value={`${rows.filter((r) => !r.analysis).length}건`} />
        <Kpi label="공유 건수" value={`${rows.reduce((s, r) => s + r.shares, 0)}건`} sub={`확인 완료 ${rows.reduce((s, r) => s + r.acks, 0)}건`} />
      </div>
      <Panel flush title="문서 목록">
        <DataTable search rowKey={(r) => r.id} rows={rows} onRow={(r) => go(`documents/${r.id}`)} empty="등록된 문서가 없습니다" cols={[
          { key: 'doc_no', label: '문서번호' }, { key: 'title', label: '제목', render: (r) => <span className="clip">{r.title}</span> }, { key: 'doc_type', label: '유형' }, { key: 'owner', label: '작성 부서' }, { key: 'created_at', label: '등록일' },
          { key: 'shares', label: '공유', num: true, render: (r) => (r.shares ? `${r.acks}/${r.shares} 확인` : '-') },
          { key: 'analysis', label: '분석', value: (r) => (r.analysis ? 1 : 0), render: (r) => (r.analysis ? <Badge tone="good">완료</Badge> : <Badge>대기</Badge>) },
        ]} />
      </Panel>
      {creating && <NewDoc onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewDoc({ onClose }: { onClose: () => void }) {
  const { deptId } = useSession();
  const [title, setTitle] = useState('');
  const [dept, setDept] = useState<number | ''>(deptId ?? '');
  const [content, setContent] = useState('');
  const [fileName, setFileName] = useState<string | undefined>();
  const [parsing, setParsing] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const load = async (f: File) => {
    setParsing(true);
    try {
      setContent(await parseFile(f));
      setFileName(f.name);
      if (!title) setTitle(f.name.replace(/\.[^.]+$/, ''));
    } catch (e) { toast((e as Error).message, 'err'); } finally { setParsing(false); }
  };
  const sample = () => {
    const rm = all<any>("SELECT name FROM items WHERE type='RM' ORDER BY id LIMIT 1")[0];
    const sup = all<any>("SELECT name FROM partners WHERE type='supplier' ORDER BY id LIMIT 1")[0];
    setTitle(`${rm?.name ?? '주요 자재'} 납기 지연 안내`);
    setContent(`발신: ${sup?.name ?? '공급처'}\n수신: 구매 담당자\n\n당사 생산 설비 정기 보수로 ${rm?.name ?? '주요 자재'}의 납기가 약 7일 지연될 예정입니다.\n이미 발주된 잔량은 다음 달 초에 분할 납품하겠습니다. 재고 확인과 생산 계획 조정을 부탁드립니다.\n긴급 물량이 필요하면 항공 운송이 가능하나 운반비가 추가되니 비용 승인 후 회신 바랍니다.`);
  };
  const save = (analyze: boolean) => {
    if (!title.trim() || !content.trim()) return toast('제목과 내용을 입력해 주세요', 'err');
    const r = createDocument({ title: title.trim(), dept_id: dept || null, content, file_name: fileName });
    onClose();
    go(`documents/${r.id}${analyze ? '?analyze=1' : ''}`);
  };
  return (
    <Modal wide title="문서 등록" onClose={onClose} footer={<><button className="btn ghost" onClick={() => save(false)}>저장만</button><button className="btn primary" onClick={() => save(true)}><Sparkles size={15} />저장하고 분석</button></>}>
      <div className="form-grid">
        <Field label="제목"><input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} /></Field>
        <Field label="작성 부서"><DeptSelect value={dept} onChange={setDept} /></Field>
      </div>
      <div className="drop-row">
        <button className="btn ghost" disabled={parsing} onClick={() => fileRef.current?.click()}>{parsing ? <Loader2 className="spin" size={15} /> : <FileUp size={15} />}파일 불러오기</button>
        <button className="btn ghost" onClick={sample}>예시 문서</button>
        <span className="muted small">PDF, Word(.docx), Excel(.xlsx), CSV, 텍스트. 파일은 서버로 보내지 않고 브라우저에서 읽습니다.</span>
        <input ref={fileRef} type="file" hidden accept=".pdf,.docx,.xlsx,.csv,.txt,.md,.log,.json" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ''; }} />
      </div>
      <Field label="내용"><textarea rows={10} value={content} onChange={(e) => setContent(e.target.value)} placeholder="문서 내용을 붙여넣거나 파일을 불러오세요" /></Field>
    </Modal>
  );
}

const ENTITY_LABEL: Record<string, string> = { item: '품목', partner: '거래처', equipment: '설비' };

function DocDetail({ id }: { id: number }) {
  const { deptId } = useSession();
  const llm = useLlm();
  const doc = useQuery<any>('SELECT d.*, o.name AS owner FROM documents d LEFT JOIN departments o ON o.id=d.dept_id WHERE d.id=?', [id])[0];
  const shares = useQuery<any>('SELECT s.*, dp.name FROM doc_shares s JOIN departments dp ON dp.id=s.dept_id WHERE s.doc_id=? ORDER BY s.relevance DESC', [id]);
  const links = useQuery<any>('SELECT * FROM doc_links WHERE doc_id=?', [id]);
  const comments = useQuery<any>("SELECT c.*, d.name AS dept FROM comments c LEFT JOIN departments d ON d.id=c.dept_id WHERE c.target_type='document' AND c.target_id=? ORDER BY c.id", [id]);
  const tasks = useQuery<any>("SELECT title FROM tasks WHERE source_type='document' AND source_id=?", [id]);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState('');
  const [note, setNote] = useState('');
  const [extra, setExtra] = useState<number | ''>('');
  const analysis: DocAnalysis | null = useMemo(() => { try { return doc?.analysis ? JSON.parse(doc.analysis) : null; } catch { return null; } }, [doc?.analysis]);
  const started = useRef(false);
  const run = async () => {
    setBusy(true); setWarn('');
    try {
      const r = await analyzeDocument(doc.title, doc.content, doc.dept_id);
      applyDocAnalysis(id, r.analysis, r.by, false);
      if (r.warning) setWarn(r.warning);
    } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  if (!doc) return <div className="page"><p>문서를 찾을 수 없습니다.</p></div>;
  if (!started.current && location.hash.includes('analyze=1')) {
    started.current = true;
    setTimeout(() => { void run(); history.replaceState(null, '', `#/documents/${id}`); }, 0);
  }
  const sharedIds = new Set(shares.map((s) => s.dept_id));
  const shareRecommended = () => {
    const todo = (analysis?.departments ?? []).filter((d) => !sharedIds.has(d.dept_id) && d.relevance >= 0.5);
    todo.forEach((d) => shareDocument(id, d.dept_id, d.relevance, d.reason));
    toast(`${todo.length}개 부서에 공유했습니다`);
  };
  const myShare = shares.find((s) => s.dept_id === deptId);
  const send = () => { addComment('document', id, deptId, note); setNote(''); };
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <button className="link-btn back" onClick={() => go('documents')}><ArrowLeft size={14} />문서 목록</button>
          <h1>{doc.title}</h1>
          <div className="owner-row"><span className="chip">{doc.doc_no}</span><span className="chip">{doc.doc_type}</span><span className="chip">{doc.owner ?? '부서 미지정'}</span><span className="chip">{doc.created_at}</span>{doc.file_name && <span className="chip">{doc.file_name}</span>}</div>
        </div>
        <div className="head-actions">
          {myShare && myShare.status !== 'ACK' && <button className="btn primary" onClick={() => { markDocShare(id, deptId!, 'ACK'); toast('확인 처리했습니다'); }}><CheckCircle2 size={15} />확인</button>}
          <Tip text={isLlmReady(llm) ? `${providerLabel(llm)}로 분석합니다` : 'AI 연결 전에는 키워드와 DB 기준 정보로 분석합니다'}>
            <button className={analysis ? 'btn ghost' : 'btn primary'} disabled={busy} onClick={() => void run()}>{busy ? <Loader2 className="spin" size={15} /> : <Sparkles size={15} />}{busy ? '분석 중' : analysis ? '다시 분석' : '분석'}</button>
          </Tip>
          <button className="icon-btn" aria-label="문서 삭제" onClick={() => { if (confirm('문서와 공유 기록을 삭제할까요?')) { deleteDocument(id); go('documents'); } }}><Trash2 size={16} /></button>
        </div>
      </header>
      {warn && <div className="callout warn">{warn}</div>}
      <div className="grid-2 wide-left">
        <Panel title="문서 내용"><pre className="doc-text tall">{doc.content}</pre></Panel>
        <div className="stack">
          {analysis ? (
            <Panel title={<><Sparkles size={15} /> 분석 결과 <span className="source-tag">{doc.analyzed_by}</span></>}>
              <p className="lead">{analysis.summary}</p>
              <div className="owner-row">{analysis.keywords.map((k) => <span className="chip" key={k}>{k}</span>)}</div>
              {!!links.length && <><h4 className="guide-h">연결된 회사 데이터</h4><div className="owner-row">{links.map((l) => <span className="chip link-chip" key={l.id}>{ENTITY_LABEL[l.entity_type]}: {l.label}</span>)}</div></>}
              <h4 className="guide-h">관련 부서</h4>
              <div className="stack-list">
                {analysis.departments.map((d) => (
                  <div key={d.dept_id}><Meter value={d.relevance} label={d.name} right={pct(d.relevance, 0)} /><div className="sub-metrics"><span>{d.reason}</span></div></div>
                ))}
                {!analysis.departments.length && <p className="muted small">관련 부서를 찾지 못했습니다. 아래에서 직접 공유할 수 있습니다.</p>}
              </div>
              <button className="btn primary sm mt-s" disabled={!analysis.departments.some((d) => d.relevance >= 0.5 && !sharedIds.has(d.dept_id))} onClick={shareRecommended}><Share2 size={14} />관련도 50% 이상 부서에 공유</button>
              {!!analysis.actions.length && <>
                <h4 className="guide-h">문서에서 찾은 할 일</h4>
                <ul className="assign-list">
                  {analysis.actions.map((a) => {
                    const done = tasks.some((t) => t.title === a.title);
                    return <li key={a.title}><span className="chip">{a.dept_name}</span><span className="grow">{a.title}</span>
                      {done ? <Badge tone="good">등록됨</Badge> : <button className="btn ghost sm" aria-label="할 일 등록" onClick={() => { createTask({ title: a.title, dept_id: a.dept_id, due_date: dateAdd(today(), 3), source_type: 'document', source_id: id }); toast('할 일을 등록했습니다'); }}><ListPlus size={13} /></button>}</li>;
                  })}
                </ul></>}
            </Panel>
          ) : (
            <Panel><div className="empty"><strong>아직 분석 전입니다</strong><p>분석하면 관련 부서, 품목, 거래처, 할 일을 찾아드립니다.</p></div></Panel>
          )}
          <Panel title="공유 현황" help="같은 문서 하나를 부서별로 공유합니다. 사본을 만들지 않아 내용이 어긋나지 않습니다">
            <ul className="share-list">
              {shares.map((s) => (
                <li key={s.dept_id}><b>{s.name}</b><StatusBadge value={s.status} />{s.read_at && <time>{s.read_at}</time>}
                  <button className="icon-btn" aria-label={`${s.name} 공유 해제`} onClick={() => unshareDocument(id, s.dept_id)}><Trash2 size={13} /></button></li>
              ))}
              {!shares.length && <li className="muted small">공유한 부서가 없습니다.</li>}
            </ul>
            <div className="send-row">
              <DeptSelect value={extra} onChange={setExtra} placeholder="부서를 골라 직접 공유" />
              <button className="btn ghost" disabled={!extra} onClick={() => { shareDocument(id, Number(extra), 0.5, '직접 공유'); setExtra(''); toast('공유했습니다'); }}><Share2 size={15} />공유</button>
            </div>
          </Panel>
          <Panel title="부서 의견">
            <div className="thread">
              {comments.map((c) => <div className="msg" key={c.id}><b>{c.dept ?? '미지정'}</b><time>{c.created_at?.slice(5, 16).replace('T', ' ')}</time><p>{c.body}</p></div>)}
              {!comments.length && <p className="muted small">아직 의견이 없습니다.</p>}
            </div>
            <div className="send-row">
              <input aria-label="의견" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }} placeholder="의견을 입력하세요" />
              <button className="btn primary" aria-label="보내기" disabled={!note.trim()} onClick={send}><Send size={15} /></button>
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
