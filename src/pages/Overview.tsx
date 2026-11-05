import { useState } from 'react';
import { AlertTriangle, ArrowRight, CheckCircle2, Loader2, Sparkles, MessageSquare, FileText, ListTodo } from 'lucide-react';
import { all, getMeta, useComputed, useQuery } from '../db/engine';
import { deepDiagnosis } from '../ai/agent';
import { isLlmReady, providerLabel, useLlm } from '../ai/llm';
import { diagnose, kpis, oeeTrend, pnlByMonth, defectPareto } from '../domain/analytics';
import { PAIN_POINTS } from '../domain/presets';
import { addComment, dateAdd, markDocShare, setTaskStatus, today } from '../domain/ops';
import { AREAS, TOOLS, toolById } from '../tools/catalog';
import { Badge, DataTable, Empty, Kpi, Markdown, Modal, Panel, StatusBadge, Tabs, Tip, go, num, pct, toast, wonShort } from '../ui/kit';
import { AreaTrend, BarsChart, Meter, RadarView } from '../ui/charts';
import { useSession } from '../ui/session';

// ---------- 대시보드 ----------
export function Dashboard() {
  const k = useComputed(() => kpis());
  const pnl = useComputed(() => pnlByMonth(6));
  const oee = useComputed(() => oeeTrend(30).map((t) => ({ date: t.date.slice(5), OEE: +(t.oee * 100).toFixed(1) })));
  const pareto = useComputed(() => defectPareto(30).slice(0, 5));
  const issues = useQuery<any>("SELECT i.*, d.name AS dept FROM issues i LEFT JOIN departments d ON d.id=i.dept_id WHERE status NOT IN ('RESOLVED','CLOSED') ORDER BY CASE severity WHEN '상' THEN 0 WHEN '중' THEN 1 ELSE 2 END, occurred_at DESC LIMIT 5");
  const activity = useQuery<any>('SELECT a.*, d.name AS dept FROM activity_log a LEFT JOIN departments d ON d.id=a.dept_id ORDER BY a.ts DESC, a.id DESC LIMIT 8');
  const hasData = pnl.length > 0;
  const revDelta = k.revPrev ? (k.rev30 - k.revPrev) / k.revPrev : null;
  return (
    <div className="page">
      <header className="page-head"><div><h1>대시보드</h1><p>오늘 공장 상태를 한눈에 봅니다. 카드를 누르면 해당 도구로 이동합니다.</p></div></header>
      {!hasData && (
        <div className="callout info"><b>기준 정보만 있는 회사입니다.</b> 수주를 등록하면 MRP, 생산, 출하, 회계로 데이터가 이어집니다.
          <button className="btn primary sm" onClick={() => go('tools/sales')}>수주 등록하기</button> <button className="btn ghost sm" onClick={() => go('tutorials')}>튜토리얼</button></div>
      )}
      <div className="kpi-row six">
        <Kpi label="최근 30일 매출" value={wonShort(k.rev30)} delta={revDelta} sub="직전 30일 대비" onClick={() => go('tools/pnl')} help="출하 시 생성된 매출 전표 합계" />
        <Kpi label="OEE" value={pct(k.oee)} sub="목표 85%" onClick={() => go('tools/oee')} help="설비 종합 효율 = 가용성 × 성능 × 품질" />
        <Kpi label="납기 준수율" value={pct(k.otd)} sub={`지연 ${k.lateOrders}건`} onClick={() => go('tools/shipping')} help="최근 60일 출하 중 납기 내 출하 비율" />
        <Kpi label="공정 불량률" value={pct(k.defectRate, 2)} sub="최근 30일" onClick={() => go('tools/inspection')} />
        <Kpi label="재고 금액" value={wonShort(k.stockValue)} sub={`안전재고 미달 ${k.belowSafety}종`} onClick={() => go('tools/inventory')} />
        <Kpi label="미해결 이슈" value={`${k.openIssues}건`} sub={`연체 채권 ${wonShort(k.arOverdue)}`} onClick={() => go('issues')} />
      </div>
      <div className="grid-2">
        <Panel title="월별 매출과 영업이익">
          {hasData ? <BarsChart data={pnl} x="month" series={[{ key: 'revenue', name: '매출' }, { key: 'profit', name: '영업이익' }]} fmt={(v) => `${Math.round(v).toLocaleString()}원`} yFmt={wonShort} height={250} /> : <Empty title="매출 데이터가 없습니다" />}
        </Panel>
        <Panel title="일별 OEE (30일)">
          {oee.length ? <AreaTrend data={oee} x="date" y="OEE" name="OEE" fmt={(v) => `${v}%`} yFmt={(v) => `${v}%`} height={250} /> : <Empty title="생산 실적이 없습니다" />}
        </Panel>
      </div>
      <div className="grid-3">
        <Panel flush title="주의가 필요한 이슈" actions={<button className="btn ghost sm" onClick={() => go('issues')}>전체<ArrowRight size={13} /></button>}>
          {issues.length ? <ul className="row-list">{issues.map((i) => (
            <li key={i.id}><button onClick={() => go(`issues/${i.id}`)}><Badge tone={i.severity === '상' ? 'bad' : i.severity === '중' ? 'warn' : 'mute'}>{i.severity}</Badge><span className="clip">{i.title}</span><StatusBadge value={i.status} /></button></li>
          ))}</ul> : <Empty title="미해결 이슈가 없습니다" />}
        </Panel>
        <Panel title="주요 불량 (30일)">
          {pareto.length ? <BarsChart layout="vertical" height={220} data={pareto} x="code" series={[{ key: 'qty', name: '수량' }]} fmt={(v) => num(v)} /> : <Empty title="불량 기록이 없습니다" />}
        </Panel>
        <Panel flush title="부서 활동">
          {activity.length ? <ul className="feed">{activity.map((a) => <li key={a.id}><span className="feed-dept">{a.dept ?? '시스템'}</span><span className="clip">{a.message}</span><time>{a.ts.slice(5, 10)}</time></li>)}</ul> : <Empty title="활동 기록이 없습니다" />}
        </Panel>
      </div>
    </div>
  );
}

// ---------- 현장 진단 ----------
export function Diagnosis() {
  const areas = useComputed(() => diagnose());
  const llm = useLlm();
  const [ai, setAi] = useState('');
  const [busy, setBusy] = useState(false);
  const pains: string[] = useComputed(() => { try { return JSON.parse(getMeta('profile') ?? '{}').painPoints ?? []; } catch { return []; } });
  const hasData = areas.some((a) => a.hasData);
  const recommended = useComputed(() => {
    const score = new Map<string, { n: number; reasons: string[] }>();
    const add = (t: string, n: number, r: string) => { const c = score.get(t) ?? { n: 0, reasons: [] }; c.n += n; if (!c.reasons.includes(r)) c.reasons.push(r); score.set(t, c); };
    pains.forEach((p) => { const pp = PAIN_POINTS.find((x) => x.key === p); pp?.tools.forEach((t) => add(t, 2, pp.label)); });
    areas.forEach((a) => a.findings.forEach((f) => add(f.tool, f.level === '심각' ? 3 : 2, f.text)));
    return [...score.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 8).map(([id, v]) => ({ tool: toolById(id)!, ...v })).filter((x) => x.tool);
  }, [pains.join()]);
  const run = async () => {
    setBusy(true);
    try { setAi(await deepDiagnosis()); } catch (e) { toast((e as Error).message, 'err'); } finally { setBusy(false); }
  };
  const tone = (s: number) => (s >= 80 ? 'good' : s >= 60 ? 'warn' : 'bad') as any;
  return (
    <div className="page">
      <header className="page-head">
        <div><h1>현장 진단</h1><p>회사 DB의 실제 수치로 영역별 상태를 점수화하고, 문제를 해결할 도구를 연결합니다.</p></div>
        <div className="head-actions">
          {isLlmReady(llm)
            ? <button className="btn primary" disabled={busy || !hasData} onClick={() => void run()}>{busy ? <Loader2 className="spin" size={15} /> : <Sparkles size={15} />}{providerLabel(llm)} 심층 진단</button>
            : <Tip text="AI를 연결하면 수치를 종합해 개선 과제와 우선순위를 제안합니다"><button className="btn ghost" onClick={() => go('settings')}><Sparkles size={15} />AI 연결하기</button></Tip>}
        </div>
      </header>
      {!hasData && <div className="callout info">운영 데이터가 쌓이면 진단 점수의 신뢰도가 높아집니다. 지금은 기준 정보만 있어 점수가 참고용입니다.</div>}
      <div className="grid-2">
        <Panel title="영역별 점수" help="각 영역의 측정값을 100점으로 환산했습니다. 점수는 우선순위를 정하기 위한 상대 지표입니다">
          <RadarView data={areas.map((a) => ({ label: a.label, score: a.score }))} />
        </Panel>
        <Panel title="점수와 확인 사항">
          <div className="stack-list">
            {areas.map((a) => <Meter key={a.key} value={a.score / 100} label={a.label} right={`${a.score}점`} tone={tone(a.score)} />)}
          </div>
        </Panel>
      </div>
      {ai && <Panel title={<><Sparkles size={15} /> AI 심층 진단</>}><Markdown text={ai} /></Panel>}
      <Panel title="발견 사항">
        <div className="finding-list">
          {areas.flatMap((a) => a.findings.map((f) => ({ ...f, area: a.label }))).sort((x, y) => (x.level === '심각' ? 0 : 1) - (y.level === '심각' ? 0 : 1)).map((f, i) => (
            <button key={i} className="finding" onClick={() => go(`tools/${f.tool}`)}>
              <Badge tone={f.level === '심각' ? 'bad' : 'warn'}>{f.level}</Badge><span className="finding-area">{f.area}</span><span className="finding-text">{f.text}</span><span className="finding-tool">{toolById(f.tool)?.name}<ArrowRight size={13} /></span>
            </button>
          ))}
          {!areas.some((a) => a.findings.length) && <Empty title="눈에 띄는 문제가 없습니다" />}
        </div>
      </Panel>
      {!!recommended.length && (
        <Panel title="우리 회사 맞춤 도구" help="선택한 현장 과제와 진단 결과를 합쳐 우선순위를 정했습니다">
          <div className="tool-grid">{recommended.map((r) => <button key={r.tool.id} className="tool-card" onClick={() => go(`tools/${r.tool.id}`)}><b>{r.tool.name}</b><span className="clip2">{r.reasons[0]}</span></button>)}</div>
        </Panel>
      )}
    </div>
  );
}

// ---------- 도구 모음 ----------
export function ToolsHub() {
  return (
    <div className="page">
      <header className="page-head"><div><h1>업무 도구</h1><p>모든 도구가 같은 회사 DB를 씁니다. 한 도구에서 처리한 내용은 관련 부서의 도구에 바로 반영됩니다.</p></div></header>
      {AREAS.map((a) => (
        <section key={a.key} className="tool-area">
          <h2>{a.label}</h2>
          <div className="tool-grid">
            {TOOLS.filter((t) => t.area === a.key).map((t) => (
              <button key={t.id} className="tool-card" onClick={() => go(`tools/${t.id}`)}><b>{t.name}</b><span>{t.tip}</span></button>
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ---------- 협업함 ----------
export function Inbox() {
  const { deptId } = useSession();
  const [tab, setTab] = useState<'tasks' | 'docs' | 'issues' | 'feed'>('tasks');
  const [reading, setReading] = useState<any>(null);
  const dept = useQuery<any>('SELECT * FROM departments WHERE id=?', [deptId ?? 0])[0];
  const tasks = useQuery<any>(`SELECT t.*, i.issue_no FROM tasks t LEFT JOIN issues i ON t.source_type='issue' AND i.id=t.source_id WHERE t.dept_id=? ORDER BY t.status='DONE', CASE t.priority WHEN '높음' THEN 0 WHEN '보통' THEN 1 ELSE 2 END, t.due_date`, [deptId ?? 0]);
  const docs = useQuery<any>(`SELECT s.*, d.doc_no, d.title, d.summary, d.doc_type, d.content, o.name AS owner FROM doc_shares s JOIN documents d ON d.id=s.doc_id LEFT JOIN departments o ON o.id=d.dept_id WHERE s.dept_id=? ORDER BY s.status='ACK', s.relevance DESC`, [deptId ?? 0]);
  const issues = useQuery<any>(`SELECT DISTINCT i.* FROM issues i LEFT JOIN tasks t ON t.source_type='issue' AND t.source_id=i.id WHERE (i.dept_id=? OR t.dept_id=?) AND i.status NOT IN ('RESOLVED','CLOSED') ORDER BY i.occurred_at DESC`, [deptId ?? 0, deptId ?? 0]);
  const feed = useQuery<any>('SELECT * FROM activity_log WHERE dept_id=? ORDER BY ts DESC, id DESC LIMIT 60', [deptId ?? 0]);
  const open = tasks.filter((t) => t.status !== 'DONE');
  const unread = docs.filter((d) => d.status !== 'ACK');
  if (!dept) return <div className="page"><Empty title="부서를 선택해 주세요">상단에서 현재 부서를 선택하세요.</Empty></div>;
  return (
    <div className="page">
      <header className="page-head"><div><h1>{dept.name} 협업함</h1><p>이 부서에 배정된 할 일, 공유받은 문서, 관련 이슈를 모았습니다. 상단에서 현재 부서를 바꾸면 다른 부서의 시점으로 볼 수 있습니다.</p></div></header>
      <div className="kpi-row">
        <Kpi label="할 일" value={`${open.length}건`} sub={`기한 지남 ${open.filter((t) => t.due_date && t.due_date < today()).length}건`} />
        <Kpi label="미확인 문서" value={`${unread.length}건`} />
        <Kpi label="관련 이슈" value={`${issues.length}건`} />
      </div>
      <Panel flush title={<Tabs value={tab} onChange={setTab} items={[{ key: 'tasks', label: <><ListTodo size={14} />할 일</> }, { key: 'docs', label: <><FileText size={14} />문서</> }, { key: 'issues', label: <><AlertTriangle size={14} />이슈</> }, { key: 'feed', label: <><MessageSquare size={14} />활동</> }]} />}>
        {tab === 'tasks' && (
          <DataTable rowKey={(r) => r.id} rows={tasks} empty="배정된 할 일이 없습니다" rowClass={(r) => (r.status !== 'DONE' && r.due_date && r.due_date < today() ? 'row-alert' : r.status === 'DONE' ? 'row-dim' : '')} cols={[
            { key: 'title', label: '할 일', render: (r) => <span>{r.title}{r.issue_no && <button className="link-btn" onClick={() => go(`issues/${r.source_id}`)}> {r.issue_no}</button>}</span> },
            { key: 'priority', label: '우선순위', render: (r) => <Badge tone={r.priority === '높음' ? 'bad' : r.priority === '보통' ? 'info' : 'mute'}>{r.priority}</Badge> }, { key: 'due_date', label: '기한' },
            { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
            { key: '_a', label: '', value: () => '', render: (r) => (r.status === 'DONE' ? <button className="btn ghost sm" onClick={() => setTaskStatus(r.id, 'TODO', deptId)}>되돌리기</button> : (
              <span className="row-btns">{r.status === 'TODO' && <button className="btn ghost sm" onClick={() => setTaskStatus(r.id, 'DOING', deptId)}>시작</button>}<button className="btn primary sm" onClick={() => setTaskStatus(r.id, 'DONE', deptId)}><CheckCircle2 size={13} />완료</button></span>
            )) },
          ]} />
        )}
        {tab === 'docs' && (
          <DataTable rowKey={(r) => r.doc_id} rows={docs} empty="공유받은 문서가 없습니다" rowClass={(r) => (r.status === 'ACK' ? 'row-dim' : '')} onRow={(r) => { setReading(r); if (r.status === 'SHARED') markDocShare(r.doc_id, deptId!, 'READ'); }} cols={[
            { key: 'title', label: '문서' }, { key: 'doc_type', label: '유형' }, { key: 'owner', label: '보낸 부서' }, { key: 'relevance', label: '관련도', num: true, render: (r) => pct(r.relevance, 0) }, { key: 'reason', label: '공유 이유', render: (r) => <span className="clip">{r.reason}</span> }, { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
          ]} />
        )}
        {tab === 'issues' && (
          <DataTable rowKey={(r) => r.id} rows={issues} onRow={(r) => go(`issues/${r.id}`)} empty="관련 이슈가 없습니다" cols={[{ key: 'issue_no', label: '번호' }, { key: 'title', label: '제목' }, { key: 'severity', label: '심각도' }, { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> }]} />
        )}
        {tab === 'feed' && (feed.length ? <ul className="feed roomy">{feed.map((a) => <li key={a.id}><span className="feed-dept">{a.action}</span><span>{a.message}</span><time>{a.ts.slice(0, 10)}</time></li>)}</ul> : <Empty title="활동 기록이 없습니다" />)}
      </Panel>
      {reading && (
        <Modal wide title={reading.title} onClose={() => setReading(null)} footer={<><button className="btn ghost" onClick={() => { setReading(null); go(`documents/${reading.doc_id}`); }}>문서 허브에서 보기</button>
          {reading.status !== 'ACK' && <button className="btn primary" onClick={() => { markDocShare(reading.doc_id, deptId!, 'ACK'); toast('확인 처리했습니다'); setReading(null); }}><CheckCircle2 size={15} />확인</button>}</>}>
          <p className="muted small">{reading.doc_no} · 보낸 부서 {reading.owner} · {reading.reason}</p>
          {reading.summary && <div className="callout info"><b>요약</b> {reading.summary}</div>}
          <pre className="doc-text">{reading.content}</pre>
        </Modal>
      )}
    </div>
  );
}
