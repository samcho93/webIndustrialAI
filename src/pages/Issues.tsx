import { useMemo, useRef, useState } from 'react';
import { ArrowLeft, CheckCircle2, CircleDashed, ListPlus, Loader2, Plus, Send, Sparkles } from 'lucide-react';
import { ReactFlow, Background, Controls, MarkerType, type Edge, type Node } from '@xyflow/react';
import { all, get, useQuery } from '../db/engine';
import { analyzeIssue } from '../ai/agent';
import { isLlmReady, providerLabel, useLlm } from '../ai/llm';
import { functionLabel, resolveDept, saveIssueAnalysis, type IssueAnalysis } from '../ai/rules';
import { ISSUE_TYPES, addComment, createIssue, createTask, dateAdd, setIssueStatus, setTaskStatus, today } from '../domain/ops';
import { Badge, DataTable, Field, Help, Kpi, Modal, Panel, StatusBadge, Tabs, Tip, attempt, go, toast, won } from '../ui/kit';
import { EquipmentSelect, DeptSelect, ItemSelect } from '../tools/shell';
import { useSession } from '../ui/session';

export function IssuesPage({ id }: { id?: number }) {
  if (id) return <IssueDetail id={id} />;
  return <IssueList />;
}

function IssueList() {
  const [creating, setCreating] = useState(false);
  const [filter, setFilter] = useState<'open' | 'all'>('open');
  const rows = useQuery<any>(`SELECT i.*, d.name AS dept, (SELECT COUNT(*) FROM tasks t WHERE t.source_type='issue' AND t.source_id=i.id) AS tasks,
    (SELECT COUNT(*) FROM tasks t WHERE t.source_type='issue' AND t.source_id=i.id AND t.status='DONE') AS done
    FROM issues i LEFT JOIN departments d ON d.id=i.dept_id ORDER BY i.occurred_at DESC, i.id DESC`);
  const open = rows.filter((r) => !['RESOLVED', 'CLOSED'].includes(r.status));
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>이슈 센터</h1><p>현장 문제를 등록하면 회사 DB에서 영향 범위를 찾고, AI가 원인과 부서별 조치를 제안합니다. 조치는 각 부서 협업함으로 전달됩니다.</p></div>
        <div className="head-actions"><button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} />새 이슈</button></div>
      </header>
      <div className="kpi-row">
        <Kpi label="미해결" value={`${open.length}건`} />
        <Kpi label="심각도 상" value={`${open.filter((r) => r.severity === '상').length}건`} />
        <Kpi label="분석 전" value={`${open.filter((r) => !r.analysis).length}건`} help="아직 AI 분석을 실행하지 않은 이슈입니다" />
      </div>
      <Panel flush title="이슈 목록" actions={<Tabs value={filter} onChange={setFilter} items={[{ key: 'open', label: '미해결' }, { key: 'all', label: '전체' }]} />}>
        <DataTable search csvName="이슈" rowKey={(r) => r.id} rows={filter === 'open' ? open : rows} onRow={(r) => go(`issues/${r.id}`)} empty="등록된 이슈가 없습니다" cols={[
          { key: 'issue_no', label: '번호' }, { key: 'title', label: '제목', render: (r) => <span className="clip">{r.title}</span> }, { key: 'type', label: '유형', render: (r) => ISSUE_TYPES[r.type]?.label ?? r.type },
          { key: 'severity', label: '심각도', render: (r) => <Badge tone={r.severity === '상' ? 'bad' : r.severity === '중' ? 'warn' : 'mute'}>{r.severity}</Badge> }, { key: 'dept', label: '등록 부서' }, { key: 'occurred_at', label: '발생일' },
          { key: 'tasks', label: '조치', num: true, render: (r) => (r.tasks ? `${r.done}/${r.tasks}` : '-') }, { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
        ]} />
      </Panel>
      {creating && <NewIssue onClose={() => setCreating(false)} />}
    </div>
  );
}

function NewIssue({ onClose }: { onClose: () => void }) {
  const { deptId } = useSession();
  const [title, setTitle] = useState('');
  const [type, setType] = useState('MATERIAL_SHORTAGE');
  const [severity, setSeverity] = useState('중');
  const [dept, setDept] = useState<number | ''>(deptId ?? '');
  const [item, setItem] = useState<number | ''>('');
  const [eq, setEq] = useState<number | ''>('');
  const [desc, setDesc] = useState('');
  const save = () => {
    const r = attempt(() => createIssue({ title, type, severity, dept_id: dept || null, item_id: item || null, equipment_id: eq || null, description: desc }));
    if (r) { toast(`${r.no} 이슈를 등록했습니다`); onClose(); go(`issues/${r.id}`); }
  };
  return (
    <Modal wide title="새 이슈" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>등록</button></>}>
      <Field label="제목"><input autoFocus value={title} onChange={(e) => setTitle(e.target.value)} placeholder="예: 강판 입고 지연으로 프레스 라인 정지 우려" /></Field>
      <div className="form-grid">
        <Field label="유형" hint={ISSUE_TYPES[type].desc}><select value={type} onChange={(e) => setType(e.target.value)}>{Object.entries(ISSUE_TYPES).map(([k, v]) => <option key={k} value={k}>{v.label}</option>)}</select></Field>
        <Field label="심각도" help="상: 생산이나 납기에 바로 영향, 중: 조치가 필요, 하: 관찰"><select value={severity} onChange={(e) => setSeverity(e.target.value)}><option>상</option><option>중</option><option>하</option></select></Field>
        <Field label="등록 부서"><DeptSelect value={dept} onChange={setDept} /></Field>
        <Field label="관련 품목" help="지정하면 사용 제품, 수주, 작업지시, 공급처 이력까지 자동으로 추적합니다"><ItemSelect value={item} onChange={setItem} /></Field>
        <Field label="관련 설비" help="지정하면 고장 이력과 영향 작업을 자동으로 추적합니다"><EquipmentSelect value={eq} onChange={setEq} /></Field>
      </div>
      <Field label="상황 설명"><textarea rows={4} value={desc} onChange={(e) => setDesc(e.target.value)} placeholder="언제, 어디서, 무엇이 일어났는지 적어주세요" /></Field>
    </Modal>
  );
}

const LK: Record<string, any> = { 높음: 'bad', 중간: 'warn', 낮음: 'mute', 보통: 'info' };

function IssueDetail({ id }: { id: number }) {
  const { deptId } = useSession();
  const llm = useLlm();
  const issue = useQuery<any>(`SELECT i.*, d.name AS dept, it.name AS item, e.name AS equipment FROM issues i LEFT JOIN departments d ON d.id=i.dept_id LEFT JOIN items it ON it.id=i.item_id LEFT JOIN equipment e ON e.id=i.equipment_id WHERE i.id=?`, [id])[0];
  const tasks = useQuery<any>("SELECT t.*, d.name AS dept FROM tasks t LEFT JOIN departments d ON d.id=t.dept_id WHERE t.source_type='issue' AND t.source_id=? ORDER BY t.id", [id]);
  const comments = useQuery<any>("SELECT c.*, d.name AS dept FROM comments c LEFT JOIN departments d ON d.id=c.dept_id WHERE c.target_type='issue' AND c.target_id=? ORDER BY c.id", [id]);
  const [busy, setBusy] = useState(false);
  const [warn, setWarn] = useState('');
  const [note, setNote] = useState('');
  const abort = useRef<AbortController | null>(null);
  const analysis: IssueAnalysis | null = useMemo(() => { try { return issue?.analysis ? JSON.parse(issue.analysis) : null; } catch { return null; } }, [issue?.analysis]);
  if (!issue) return <div className="page"><p>이슈를 찾을 수 없습니다.</p></div>;

  const run = async () => {
    setBusy(true); setWarn('');
    abort.current = new AbortController();
    try {
      const r = await analyzeIssue(id, abort.current.signal);
      saveIssueAnalysis(id, r.analysis, r.by);
      if (r.warning) setWarn(r.warning);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'err');
    } finally { setBusy(false); }
  };
  const assign = (t: IssueAnalysis['tasks'][0]) => {
    const dept = resolveDept(t.dept_code);
    createTask({ title: t.title, dept_id: dept, due_date: dateAdd(today(), t.due_days), priority: t.priority, source_type: 'issue', source_id: id });
    if (issue.status !== 'ACTION') setIssueStatus(id, 'ACTION', deptId);
  };
  const isAssigned = (title: string) => tasks.some((x) => x.title === title);
  const assignAll = () => {
    const todo = analysis?.tasks.filter((t) => !isAssigned(t.title)) ?? [];
    todo.forEach(assign);
    toast(`${todo.length}개 부서 할 일을 등록했습니다`);
  };
  const send = () => { addComment('issue', id, deptId, note); setNote(''); };
  const allDone = tasks.length > 0 && tasks.every((t) => t.status === 'DONE');
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <button className="link-btn back" onClick={() => go('issues')}><ArrowLeft size={14} />이슈 목록</button>
          <h1>{issue.title}</h1>
          <div className="owner-row"><span className="chip">{issue.issue_no}</span><span className="chip">{ISSUE_TYPES[issue.type]?.label}</span><Badge tone={issue.severity === '상' ? 'bad' : issue.severity === '중' ? 'warn' : 'mute'}>심각도 {issue.severity}</Badge><StatusBadge value={issue.status} />{issue.item && <span className="chip">품목: {issue.item}</span>}{issue.equipment && <span className="chip">설비: {issue.equipment}</span>}</div>
        </div>
        <div className="head-actions">
          <Tip text={isLlmReady(llm) ? `${providerLabel(llm)}로 회사 DB 근거를 분석합니다` : 'AI 연결 전에는 DB 근거와 표준 대응 절차로 분석합니다. 설정에서 AI를 연결할 수 있습니다'}>
            <button className="btn primary" disabled={busy} onClick={() => void run()}>{busy ? <Loader2 className="spin" size={15} /> : <Sparkles size={15} />}{busy ? '분석 중' : analysis ? '다시 분석' : 'AI 분석'}</button>
          </Tip>
          {busy && <button className="btn ghost" onClick={() => abort.current?.abort()}>중단</button>}
          {!['RESOLVED', 'CLOSED'].includes(issue.status)
            ? <button className="btn ghost" onClick={() => { setIssueStatus(id, 'RESOLVED', deptId); toast('해결 처리했습니다'); }}><CheckCircle2 size={15} />해결</button>
            : <button className="btn ghost" onClick={() => setIssueStatus(id, 'ACTION', deptId)}>다시 열기</button>}
        </div>
      </header>
      {issue.description && <div className="callout neutral">{issue.description}</div>}
      {warn && <div className="callout warn">{warn}</div>}
      {allDone && !['RESOLVED', 'CLOSED'].includes(issue.status) && <div className="callout good">배정한 조치가 모두 끝났습니다. 효과를 확인한 뒤 해결 처리하세요.</div>}
      {busy && !analysis && <Panel><div className="empty"><Loader2 className="spin" size={22} /><strong>회사 데이터를 근거로 분석하고 있습니다</strong><p>수주, 작업지시, 재고, 보전 이력을 함께 살펴봅니다. AI 연결 방식에 따라 1~2분 걸릴 수 있습니다.</p></div></Panel>}
      {!analysis && !busy && <Panel><div className="empty"><strong>아직 분석 전입니다</strong><p>‘AI 분석’을 누르면 회사 DB에서 영향받는 수주와 작업을 찾고, 원인 후보와 부서별 조치를 제안합니다.</p></div></Panel>}
      {analysis && (
        <>
          <Panel title={<><Sparkles size={15} /> 분석 요약 <span className="source-tag">{issue.analyzed_by}</span></>}>
            <p className="lead">{analysis.summary}</p>
            {analysis.impact.note && <p className="muted small">{analysis.impact.note}</p>}
          </Panel>
          <div className="grid-2">
            <Panel title="원인 후보" help="데이터로 확인된 근거와 함께 표시합니다. 실제 원인은 현장에서 확인해 주세요">
              <ul className="cause-list">{analysis.rootCauses.map((c, i) => <li key={i}><Badge tone={LK[c.likelihood] ?? 'mute'}>{c.likelihood}</Badge><div><b>{c.cause}</b><span>{c.evidence}</span></div></li>)}</ul>
              {!!analysis.questions?.length && <><h4 className="guide-h">현장 확인 사항</h4><ul className="plain-list">{analysis.questions.map((q) => <li key={q}>{q}</li>)}</ul></>}
            </Panel>
            <Panel title="영향 범위" help="회사 DB에서 직접 계산한 값입니다">
              <div className="calc-result"><div><span>위험 매출</span><b>{won(analysis.impact.revenueAtRisk)}</b></div><div><span>수주</span><b>{analysis.impact.orders.length}건</b></div><div><span>작업지시</span><b>{analysis.impact.workOrders.length}건</b></div></div>
              <ul className="plain-list scroll-list">{analysis.impact.orders.map((o) => <li key={o}>{o}</li>)}{analysis.impact.workOrders.map((o) => <li key={o}>{o}</li>)}</ul>
            </Panel>
          </div>
          <Panel title="영향 연결 맵" help="이슈에서 시작해 관련 품목, 수주, 담당 부서로 이어지는 흐름입니다"><ImpactGraph issue={issue} analysis={analysis} /></Panel>
          <div className="grid-2">
            <Panel title="즉시 조치"><ol className="guide-steps">{analysis.immediate.map((s) => <li key={s}>{s}</li>)}</ol></Panel>
            <Panel title="재발 방지"><ul className="plain-list">{analysis.prevention.map((s) => <li key={s}>{s}</li>)}</ul></Panel>
          </div>
          <Panel title="부서별 조치 제안" help="등록하면 해당 부서 협업함에 할 일로 들어갑니다" actions={<button className="btn primary sm" disabled={analysis.tasks.every((t) => isAssigned(t.title))} onClick={assignAll}><ListPlus size={14} />전체 할 일 등록</button>}>
            <ul className="assign-list">
              {analysis.tasks.map((t) => {
                const dept = resolveDept(t.dept_code);
                const name = dept ? get<any>('SELECT name FROM departments WHERE id=?', [dept])?.name : functionLabel(t.dept_code);
                const done = isAssigned(t.title);
                return (
                  <li key={t.title}>
                    <span className="chip">{name}</span><span className="grow">{t.title}</span><Badge tone={LK[t.priority] ?? 'mute'}>{t.priority}</Badge><span className="muted small">{t.due_days === 0 ? '오늘' : `${t.due_days}일 내`}</span>
                    {done ? <Badge tone="good">등록됨</Badge> : <button className="btn ghost sm" onClick={() => { assign(t); toast(`${name}에 할 일을 등록했습니다`); }}>등록</button>}
                  </li>
                );
              })}
            </ul>
          </Panel>
        </>
      )}
      <div className="grid-2">
        <Panel flush title="조치 진행">
          <DataTable pageSize={8} rowKey={(r) => r.id} rows={tasks} empty="등록된 조치가 없습니다" rowClass={(r) => (r.status === 'DONE' ? 'row-dim' : '')} cols={[
            { key: 'dept', label: '부서' }, { key: 'title', label: '할 일', render: (r) => <span className="clip">{r.title}</span> }, { key: 'due_date', label: '기한' },
            { key: 'status', label: '상태', render: (r) => <button className="status-btn" aria-label="상태 변경" onClick={() => setTaskStatus(r.id, r.status === 'DONE' ? 'TODO' : 'DONE', deptId)}>{r.status === 'DONE' ? <CheckCircle2 size={15} /> : <CircleDashed size={15} />}<StatusBadge value={r.status} /></button> },
          ]} />
        </Panel>
        <Panel title="부서 협의">
          <div className="thread">
            {comments.map((c) => <div className="msg" key={c.id}><b>{c.dept ?? '미지정'}</b><time>{c.created_at?.slice(5, 16).replace('T', ' ')}</time><p>{c.body}</p></div>)}
            {!comments.length && <p className="muted small">아직 의견이 없습니다. 현재 부서 이름으로 의견을 남길 수 있습니다.</p>}
          </div>
          <div className="send-row">
            <input aria-label="코멘트" value={note} onChange={(e) => setNote(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing) send(); }} placeholder="의견을 입력하세요" />
            <button className="btn primary" aria-label="보내기" onClick={send} disabled={!note.trim()}><Send size={15} /></button>
          </div>
        </Panel>
      </div>
    </div>
  );
}

function ImpactGraph({ issue, analysis }: { issue: any; analysis: IssueAnalysis }) {
  const { nodes, edges } = useMemo(() => {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const edge = (s: string, t: string) => edges.push({ id: `${s}-${t}`, source: s, target: t, markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: 'var(--axis)' } });
    const col = (x: number, list: { id: string; label: string; cls: string }[]) => list.forEach((n, i) => nodes.push({ id: n.id, position: { x, y: (i - (list.length - 1) / 2) * 64 + 170 }, data: { label: n.label }, className: `fnode ${n.cls}`, connectable: false, sourcePosition: 'right' as any, targetPosition: 'left' as any }));
    col(0, [{ id: 'issue', label: issue.issue_no, cls: 'n-issue' }]);
    const mid = [
      ...(issue.item ? [{ id: 'item', label: issue.item, cls: 'n-item' }] : []),
      ...(issue.equipment ? [{ id: 'eq', label: issue.equipment, cls: 'n-eq' }] : []),
    ];
    col(220, mid);
    mid.forEach((m) => edge('issue', m.id));
    const orders = analysis.impact.orders.slice(0, 4).map((o, i) => ({ id: `so${i}`, label: o.split(' (')[0].slice(0, 26), cls: 'n-order' }));
    const wos = analysis.impact.workOrders.slice(0, 3).map((o, i) => ({ id: `wo${i}`, label: o.split(' (')[0].slice(0, 26), cls: 'n-wo' }));
    col(460, [...wos, ...orders]);
    [...wos, ...orders].forEach((n) => edge(mid[0]?.id ?? 'issue', n.id));
    const depts = [...new Set(analysis.tasks.map((t) => resolveDept(t.dept_code)).filter(Boolean))].map((id) => ({ id: `d${id}`, label: get<any>('SELECT name FROM departments WHERE id=?', [id])?.name ?? '', cls: 'n-dept' }));
    col(740, depts);
    depts.forEach((d) => edge('issue', d.id));
    return { nodes, edges };
  }, [issue, analysis]);
  return (
    <div className="flow-box short">
      <ReactFlow nodes={nodes} edges={edges} fitView proOptions={{ hideAttribution: true }} nodesConnectable={false} minZoom={0.3}>
        <Background gap={24} color="var(--grid)" /><Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}
