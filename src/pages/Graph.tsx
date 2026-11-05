import { useMemo, useState } from 'react';
import { ReactFlow, Background, BaseEdge, Controls, EdgeLabelRenderer, MarkerType, Handle, Position, useInternalNode, type Edge, type EdgeProps, type Node } from '@xyflow/react';
import { all, get, scalar, useComputed } from '../db/engine';
import { kpis } from '../domain/analytics';
import { today } from '../domain/ops';
import { DataTable, Empty, Panel, StatusBadge, Tabs, Tip, go, num, wonShort } from '../ui/kit';

// Data flows between business functions; resolved to actual teams so merged small-company teams collapse correctly.
const FLOWS: { from: string; to: string; data: string; table: string; desc: string }[] = [
  { from: 'SALES', to: 'PLAN', data: '수주·납기', table: 'sales_orders', desc: '수주 내용이 생산 계획의 입력이 됩니다' },
  { from: 'PLAN', to: 'MAT', data: '자재 소요', table: 'po_lines', desc: 'MRP 결과가 발주로 이어집니다' },
  { from: 'PLAN', to: 'PROD', data: '작업지시', table: 'work_orders', desc: '계획이 현장 작업지시가 됩니다' },
  { from: 'MAT', to: 'WH', data: '입고 예정', table: 'purchase_orders', desc: '발주 정보로 입고를 준비합니다' },
  { from: 'WH', to: 'PROD', data: '자재 불출', table: 'stock_moves', desc: '생산에 자재를 공급합니다' },
  { from: 'PROD', to: 'QA', data: '검사 요청', table: 'inspections', desc: '공정·출하 검사를 요청합니다' },
  { from: 'PROD', to: 'WH', data: '제품 입고', table: 'prod_logs', desc: '양품이 재고로 들어갑니다' },
  { from: 'QA', to: 'MAT', data: '수입검사 결과', table: 'inspections', desc: '공급처 평가에 반영됩니다' },
  { from: 'QA', to: 'RND', data: '품질 개선', table: 'spc_samples', desc: '공정 표준 개선으로 이어집니다' },
  { from: 'RND', to: 'PROD', data: '공정 표준', table: 'bom', desc: 'BOM과 작업 표준을 제공합니다' },
  { from: 'WH', to: 'LOG', data: '출하 준비', table: 'shipments', desc: '재고를 출하로 넘깁니다' },
  { from: 'LOG', to: 'SALES', data: '납품 결과', table: 'shipments', desc: '납품 완료가 고객 응대에 쓰입니다' },
  { from: 'LOG', to: 'ACC', data: '매출 증빙', table: 'invoices', desc: '출하가 매출과 채권이 됩니다' },
  { from: 'MAT', to: 'ACC', data: '매입 증빙', table: 'invoices', desc: '입고가 매입채무가 됩니다' },
  { from: 'PROD', to: 'MAINT', data: '고장 신고', table: 'maint_events', desc: '설비 문제를 보전에 알립니다' },
  { from: 'MAINT', to: 'PROD', data: '보전 완료', table: 'equipment', desc: '설비 상태를 공유합니다' },
  { from: 'PROD', to: 'ACC', data: '실적 원가', table: 'je_lines', desc: '생산 실적이 원가 전표가 됩니다' },
  { from: 'HR', to: 'PROD', data: '인력 배치', table: 'employees', desc: '근무조와 인원을 지원합니다' },
  { from: 'EHS', to: 'PROD', data: '안전 지침', table: 'safety_checks', desc: '안전 점검 결과를 공유합니다' },
];

function DeptNode({ data }: any) {
  return (
    <Tip text={data.tip} block>
      <div className={`gnode ${data.cls ?? ''} ${data.active ? 'on' : ''}`}>
        <Handle type="target" position={Position.Top} isConnectable={false} className="ghandle" />
        <b>{data.label}</b>
        {data.sub && <span>{data.sub}</span>}
        {data.badge != null && <em>{data.badge}</em>}
        <Handle type="source" position={Position.Bottom} isConnectable={false} className="ghandle" />
      </div>
    </Tip>
  );
}
function FlowNode({ data }: any) {
  return (
    <Tip text={data.tip} block>
      <div className={`gnode step ${data.alert ? 'alert' : ''}`}>
        <Handle type="target" position={Position.Left} isConnectable={false} className="ghandle" />
        <small>{data.dept}</small><b>{data.label}</b><span>{data.sub}</span>
        <Handle type="source" position={Position.Right} isConnectable={false} className="ghandle" />
      </div>
    </Tip>
  );
}
/** Draws a straight line clipped to node borders, offset sideways so A→B and B→A stay readable. */
function FloatEdge({ id, source, target, markerEnd, style, label, data }: EdgeProps) {
  const a = useInternalNode(source), b = useInternalNode(target);
  if (!a?.measured?.width || !b?.measured?.width) return null;
  const center = (n: any) => ({ x: n.internals.positionAbsolute.x + n.measured.width / 2, y: n.internals.positionAbsolute.y + n.measured.height / 2, w: n.measured.width / 2 + 5, h: n.measured.height / 2 + 5 });
  const A = center(a), B = center(b);
  const dx = B.x - A.x, dy = B.y - A.y;
  const len = Math.hypot(dx, dy) || 1;
  const off = (data as any)?.both ? 7 : 0;
  const ox = (-dy / len) * off, oy = (dx / len) * off;
  const clip = (n: typeof A, sx: number, sy: number) => { const t = Math.min(n.w / Math.abs(sx || 1e-6), n.h / Math.abs(sy || 1e-6)); return { x: n.x + sx * t + ox, y: n.y + sy * t + oy }; };
  const p1 = clip(A, dx, dy), p2 = clip(B, -dx, -dy);
  const path = `M${p1.x},${p1.y} L${p2.x},${p2.y}`;
  return (
    <>
      <BaseEdge id={id} path={path} markerEnd={markerEnd} style={style} />
      {label && <EdgeLabelRenderer><div className="edge-label" style={{ transform: `translate(-50%,-50%) translate(${(p1.x + p2.x) / 2}px,${(p1.y + p2.y) / 2}px)` }}>{label}</div></EdgeLabelRenderer>}
    </>
  );
}
const nodeTypes = { dept: DeptNode, step: FlowNode };
const edgeTypes = { float: FloatEdge };

function FlowCanvas({ nodes, edges, onNode, tall = true }: { nodes: Node[]; edges: Edge[]; onNode?: (id: string) => void; tall?: boolean }) {
  return (
    <div className={tall ? 'flow-box' : 'flow-box short'}>
      <ReactFlow nodes={nodes} edges={edges} nodeTypes={nodeTypes} edgeTypes={edgeTypes} fitView fitViewOptions={{ padding: 0.1 }} minZoom={0.2} proOptions={{ hideAttribution: true }} nodesConnectable={false} onNodeClick={(_, n) => onNode?.(n.id)}>
        <Background gap={24} color="var(--grid)" />
        <Controls showInteractive={false} />
      </ReactFlow>
    </div>
  );
}

export function GraphPage() {
  const [tab, setTab] = useState<'dept' | 'process' | 'docs' | 'bom'>('dept');
  return (
    <div className="page">
      <header className="page-head"><div><h1>연결 맵</h1><p>부서, 업무 흐름, 문서, BOM의 연결을 노드로 봅니다. 모든 숫자는 회사 DB의 현재 값입니다. 노드를 끌어 옮기거나 눌러서 상세를 볼 수 있습니다.</p></div></header>
      <Tabs value={tab} onChange={setTab} items={[
        { key: 'dept', label: '부서 협업 네트워크', tip: '부서 사이에 오가는 데이터, 문서, 이슈 조치를 선 굵기로 보여줍니다' },
        { key: 'process', label: '업무·데이터 흐름', tip: '수주부터 수금까지 진행 상황을 단계별로 보여줍니다' },
        { key: 'docs', label: '문서 연관 맵', tip: '문서가 어떤 부서, 품목, 거래처와 연결되는지 보여줍니다' },
        { key: 'bom', label: 'BOM 트리', tip: '제품이 어떤 반제품과 자재로 구성되는지 재고와 함께 보여줍니다' },
      ]} />
      {tab === 'dept' && <DeptNetwork />}
      {tab === 'process' && <ProcessFlow />}
      {tab === 'docs' && <DocMap />}
      {tab === 'bom' && <BomTree />}
    </div>
  );
}

function DeptNetwork() {
  const [sel, setSel] = useState<string | null>(null);
  const g = useComputed(() => {
    const depts = all<any>('SELECT * FROM departments ORDER BY id');
    const owner = (f: string) => depts.find((d) => d.functions.split(',').includes(f));
    type Link = { s: number; t: number; flows: typeof FLOWS; docs: number; tasks: number };
    const links = new Map<string, Link>();
    const link = (s: number, t: number) => {
      const k = `${s}-${t}`;
      if (!links.has(k)) links.set(k, { s, t, flows: [], docs: 0, tasks: 0 });
      return links.get(k)!;
    };
    FLOWS.forEach((f) => {
      const a = owner(f.from), b = owner(f.to);
      if (a && b && a.id !== b.id) link(a.id, b.id).flows.push(f);
    });
    all<any>('SELECT d.dept_id AS s, sh.dept_id AS t, COUNT(*) AS n FROM doc_shares sh JOIN documents d ON d.id=sh.doc_id WHERE d.dept_id IS NOT NULL AND d.dept_id<>sh.dept_id GROUP BY 1,2').forEach((r) => { link(r.s, r.t).docs += r.n; });
    all<any>("SELECT i.dept_id AS s, t.dept_id AS t, COUNT(*) AS n FROM tasks t JOIN issues i ON t.source_type='issue' AND i.id=t.source_id WHERE i.dept_id IS NOT NULL AND t.dept_id IS NOT NULL AND i.dept_id<>t.dept_id GROUP BY 1,2").forEach((r) => { link(r.s, r.t).tasks += r.n; });
    return { depts, links: [...links.values()] };
  });
  const { nodes, edges } = useMemo(() => {
    const n = g.depts.length;
    const rx = Math.max(240, n * 38), ry = Math.max(190, n * 29);
    const nodes: Node[] = g.depts.map((d, i) => {
      const a = (i / n) * Math.PI * 2 - Math.PI / 2;
      const open = scalar<number>("SELECT COUNT(*) FROM tasks WHERE dept_id=? AND status<>'DONE'", [d.id]) ?? 0;
      const docs = scalar<number>("SELECT COUNT(*) FROM doc_shares WHERE dept_id=? AND status<>'ACK'", [d.id]) ?? 0;
      return {
        id: String(d.id), type: 'dept', position: { x: rx * Math.cos(a) + rx, y: ry * Math.sin(a) + ry },
        data: { label: d.name, sub: `${d.headcount}명`, badge: open + docs || null, active: sel === String(d.id), tip: `${d.description || d.name}. 처리 대기: 할 일 ${open}건, 문서 ${docs}건. 눌러서 연결 상세 보기` },
      };
    });
    const edges: Edge[] = g.links.map((l) => {
      const collab = l.docs + l.tasks;
      const active = !sel || String(l.s) === sel || String(l.t) === sel;
      return {
        id: `${l.s}-${l.t}`, source: String(l.s), target: String(l.t), type: 'float', animated: collab > 0 && active, data: { both: g.links.some((x) => x.s === l.t && x.t === l.s) },
        markerEnd: { type: MarkerType.ArrowClosed, color: collab ? 'var(--s2)' : 'var(--axis)' },
        label: sel && active ? [l.flows.map((f) => f.data).join(', '), collab ? `협업 ${collab}건` : ''].filter(Boolean).join(' · ') : undefined,
        style: { stroke: collab ? 'var(--s2)' : 'var(--axis)', strokeWidth: 1 + Math.min(4, collab * 0.7 + l.flows.length * 0.3), opacity: active ? 1 : 0.15 },
      };
    });
    return { nodes, edges };
  }, [g, sel]);
  const detail = sel ? g.links.filter((l) => String(l.s) === sel || String(l.t) === sel) : [];
  const name = (id: number) => g.depts.find((d) => d.id === id)?.name ?? '';
  return (
    <div className="graph-layout">
      <FlowCanvas nodes={nodes} edges={edges} onNode={(id) => setSel(sel === id ? null : id)} />
      <aside className="graph-side">
        {sel ? (
          <Panel flush title={`${name(Number(sel))} 연결`} actions={<button className="btn ghost sm" onClick={() => setSel(null)}>전체 보기</button>}>
            <ul className="link-list">
              {detail.map((l) => (
                <li key={`${l.s}-${l.t}`}>
                  <b>{name(l.s)} → {name(l.t)}</b>
                  {l.flows.map((f) => <span key={f.data}>{f.data}: {f.desc}</span>)}
                  {(l.docs > 0 || l.tasks > 0) && <span className="accent">문서 공유 {l.docs}건, 이슈 조치 {l.tasks}건</span>}
                </li>
              ))}
              {!detail.length && <li className="muted small">연결이 없습니다.</li>}
            </ul>
          </Panel>
        ) : (
          <Panel title="보는 법">
            <ul className="plain-list">
              <li>회색 선: 업무상 정해진 데이터 흐름</li>
              <li>주황 선: 실제 문서 공유와 이슈 조치. 많을수록 굵어집니다</li>
              <li>숫자 배지: 처리 대기 중인 할 일과 문서</li>
              <li>노드를 누르면 그 부서의 연결만 강조하고 주고받는 데이터를 표시합니다</li>
              <li>통합 부서는 내부 흐름이 하나의 노드로 합쳐집니다</li>
            </ul>
          </Panel>
        )}
      </aside>
    </div>
  );
}

function ProcessFlow() {
  const d = useComputed(() => {
    const k = kpis();
    const c = (q: string, p: any[] = []) => scalar<number>(q, p) ?? 0;
    const t = today();
    return {
      k,
      so: c("SELECT COUNT(*) FROM sales_orders WHERE status IN ('OPEN','PARTIAL')"),
      soLate: c("SELECT COUNT(*) FROM sales_orders WHERE status IN ('OPEN','PARTIAL') AND due_date<?", [t]),
      po: c("SELECT COUNT(*) FROM purchase_orders WHERE status IN ('ORDERED','PARTIAL')"),
      poLate: c("SELECT COUNT(*) FROM purchase_orders WHERE status IN ('ORDERED','PARTIAL') AND due_date<?", [t]),
      wo: c("SELECT COUNT(*) FROM work_orders WHERE status<>'DONE'"),
      woLate: c("SELECT COUNT(*) FROM work_orders WHERE status<>'DONE' AND planned_end<?", [t]),
      insFail: c("SELECT COUNT(*) FROM inspections WHERE result='FAIL' AND date>=date('now','-30 day')"),
      transit: c("SELECT COUNT(*) FROM shipments WHERE status='IN_TRANSIT'"),
      apOpen: c("SELECT COALESCE(SUM(amount-paid),0) FROM invoices WHERE kind='AP'"),
      arOpen: c("SELECT COALESCE(SUM(amount-paid),0) FROM invoices WHERE kind='AR'"),
    };
  });
  const deptOf = (f: string) => get<any>("SELECT name FROM departments WHERE ','||functions||',' LIKE ? LIMIT 1", [`%,${f},%`])?.name ?? '';
  const steps = [
    { id: 'sales', f: 'SALES', label: '수주', sub: `미출하 ${d.so}건`, alert: d.soLate > 0, tool: 'sales', tip: `납기 지남 ${d.soLate}건` },
    { id: 'mrp', f: 'PLAN', label: 'MRP', sub: `미달 자재 ${d.k.belowSafety}종`, alert: d.k.belowSafety > 0, tool: 'mrp', tip: '수주를 자재 소요로 전개합니다' },
    { id: 'purchase', f: 'MAT', label: '발주', sub: `미입고 ${d.po}건`, alert: d.poLate > 0, tool: 'purchase', tip: `납기 지남 ${d.poLate}건` },
    { id: 'inventory', f: 'WH', label: '입고·재고', sub: wonShort(d.k.stockValue), tool: 'inventory', tip: '재고 금액 합계입니다' },
    { id: 'workorders', f: 'PROD', label: '생산', sub: `진행 ${d.wo}건`, alert: d.woLate > 0, tool: 'workorders', tip: `계획 대비 지연 ${d.woLate}건` },
    { id: 'inspection', f: 'QA', label: '품질 검사', sub: `불합격 ${d.insFail}건`, alert: d.insFail > 3, tool: 'inspection', tip: '최근 30일 불합격 건수' },
    { id: 'shipping', f: 'LOG', label: '출하', sub: `배송 중 ${d.transit}건`, tool: 'shipping', tip: '재고 차감과 매출·채권을 만듭니다' },
    { id: 'receivables', f: 'ACC', label: '채권·채무', sub: `채권 ${wonShort(d.arOpen)}`, alert: d.k.arOverdue > 0, tool: 'receivables', tip: `연체 ${wonShort(d.k.arOverdue)} / 채무 ${wonShort(d.apOpen)}` },
    { id: 'pnl', f: 'ACC', label: '손익', sub: `30일 매출 ${wonShort(d.k.rev30)}`, tool: 'pnl', tip: '모든 업무에서 자동 생성된 전표를 집계합니다' },
  ];
  const nodes: Node[] = steps.map((s, i) => ({ id: s.id, type: 'step', position: { x: (i % 5) * 240 + (Math.floor(i / 5) % 2 ? 120 : 0), y: Math.floor(i / 5) * 170 }, data: { ...s, dept: deptOf(s.f) } }));
  const edges: Edge[] = steps.slice(1).map((s, i) => ({ id: `e${i}`, source: steps[i].id, target: s.id, animated: true, type: 'smoothstep', markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: 'var(--s1)', strokeWidth: 1.5 } }));
  return (
    <>
      <p className="muted small">빨간 테두리는 지연이나 부족이 있는 단계입니다. 단계를 누르면 해당 도구로 이동합니다.</p>
      <FlowCanvas nodes={nodes} edges={edges} onNode={(id) => go(`tools/${steps.find((s) => s.id === id)!.tool}`)} />
    </>
  );
}

function DocMap() {
  const [sel, setSel] = useState<string | null>(null);
  const g = useComputed(() => ({
    docs: all<any>('SELECT id, doc_no, title, doc_type, dept_id FROM documents ORDER BY id DESC LIMIT 30'),
    shares: all<any>('SELECT doc_id, dept_id, relevance, status FROM doc_shares'),
    links: all<any>('SELECT doc_id, entity_type, entity_id, label FROM doc_links'),
    depts: all<any>('SELECT id, name FROM departments'),
  }));
  const { nodes, edges } = useMemo(() => {
    const docIds = new Set(g.docs.map((d) => d.id));
    const usedDepts = g.depts.filter((d) => g.shares.some((s) => s.dept_id === d.id && docIds.has(s.doc_id)) || g.docs.some((x) => x.dept_id === d.id));
    const entities = [...new Map(g.links.filter((l) => docIds.has(l.doc_id)).map((l) => [`${l.entity_type}${l.entity_id}`, l])).values()];
    const col = (list: any[], x: number, spacing: number) => list.map((v, i) => ({ v, x, y: (i - (list.length - 1) / 2) * spacing }));
    const nodes: Node[] = [
      ...col(usedDepts, 0, 84).map(({ v, x, y }) => ({ id: `d${v.id}`, type: 'dept', position: { x, y }, data: { label: v.name, cls: 'kind-dept', tip: `${v.name} 부서`, active: sel === `d${v.id}` }, sourcePosition: Position.Right, targetPosition: Position.Left })),
      ...col(g.docs, 340, 92).map(({ v, x, y }) => ({ id: `doc${v.id}`, type: 'dept', position: { x, y }, data: { label: v.title.length > 22 ? v.title.slice(0, 21) + '…' : v.title, sub: v.doc_type, cls: 'kind-doc', tip: `${v.doc_no} ${v.title}. 눌러서 문서 열기`, active: sel === `doc${v.id}` } })),
      ...col(entities, 700, 76).map(({ v, x, y }) => ({ id: `e${v.entity_type}${v.entity_id}`, type: 'dept', position: { x, y }, data: { label: v.label, sub: { item: '품목', partner: '거래처', equipment: '설비' }[v.entity_type as string], cls: `kind-${v.entity_type}`, tip: `${v.label}을(를) 언급한 문서와 연결됩니다` } })),
    ];
    const edges: Edge[] = [];
    g.shares.filter((s) => docIds.has(s.doc_id)).forEach((s) => edges.push({ id: `s${s.doc_id}-${s.dept_id}`, source: `doc${s.doc_id}`, target: `d${s.dept_id}`, style: { stroke: s.status === 'ACK' ? 'var(--s3)' : 'var(--s2)', strokeWidth: 1 + s.relevance * 2.5 }, label: `${Math.round(s.relevance * 100)}%`, labelStyle: { fill: 'var(--muted)', fontSize: 10 }, labelBgStyle: { fill: 'var(--surface)' } }));
    g.docs.filter((d) => d.dept_id).forEach((d) => edges.push({ id: `o${d.id}`, source: `d${d.dept_id}`, target: `doc${d.id}`, markerEnd: { type: MarkerType.ArrowClosed }, style: { stroke: 'var(--axis)', strokeDasharray: '4 3' } }));
    g.links.filter((l) => docIds.has(l.doc_id)).forEach((l) => edges.push({ id: `l${l.doc_id}-${l.entity_type}${l.entity_id}`, source: `doc${l.doc_id}`, target: `e${l.entity_type}${l.entity_id}`, style: { stroke: 'var(--s1)', opacity: 0.6 } }));
    return { nodes, edges };
  }, [g, sel]);
  if (!g.docs.length) return <Empty title="문서가 없습니다" action={<button className="btn primary" onClick={() => go('documents')}>문서 등록</button>}>문서를 등록하고 분석하면 연관 맵이 그려집니다.</Empty>;
  return (
    <>
      <div className="legend-row"><span><i className="sw line-orange" />공유됨(미확인)</span><span><i className="sw line-aqua" />확인 완료</span><span><i className="sw line-dash" />작성 부서</span><span><i className="sw line-blue" />언급된 회사 데이터</span></div>
      <FlowCanvas nodes={nodes} edges={edges} onNode={(id) => { setSel(id); if (id.startsWith('doc')) go(`documents/${id.slice(3)}`); }} />
    </>
  );
}

function BomTree() {
  const fgs = useComputed(() => all<any>("SELECT id, code, name FROM items WHERE type='FG' ORDER BY code"));
  const [root, setRoot] = useState<number | ''>('');
  const id = root || fgs[0]?.id;
  const { nodes, edges, rows } = useComputed(() => {
    const nodes: Node[] = [];
    const edges: Edge[] = [];
    const rows: any[] = [];
    if (!id) return { nodes, edges, rows };
    let leaf = 0;
    const visit = (itemId: number, level: number, path: string, qty: number, chain: Set<number>): number => {
      const it = get<any>('SELECT * FROM v_stock WHERE item_id=?', [itemId]);
      const kids = chain.has(itemId) ? [] : all<any>('SELECT child_id, qty, scrap_rate FROM bom WHERE parent_id=?', [itemId]);
      const nodeId = path;
      let y: number;
      if (kids.length) {
        const ys = kids.map((k, i) => {
          const childY = visit(k.child_id, level + 1, `${path}-${i}`, qty * k.qty, new Set(chain).add(itemId));
          edges.push({ id: `${path}-${i}`, source: nodeId, target: `${path}-${i}`, label: `×${k.qty}`, labelStyle: { fill: 'var(--muted)', fontSize: 10 }, labelBgStyle: { fill: 'var(--surface)' }, style: { stroke: 'var(--axis)' }, type: 'smoothstep' });
          return childY;
        });
        y = (ys[0] + ys[ys.length - 1]) / 2;
      } else y = leaf++ * 86;
      const short = it && level > 0 && it.on_hand < it.safety_stock;
      nodes.push({ id: nodeId, type: 'step', position: { x: level * 300, y }, data: { label: it?.name, dept: it?.code, sub: `재고 ${num(it?.on_hand, 1)} ${it?.unit ?? ''}`, alert: short, tip: `제품 1개당 ${num(qty, 3)} ${it?.unit ?? ''} · 안전재고 ${num(it?.safety_stock, 1)} · 표준단가 ${num(it?.std_cost)}원` } });
      rows.push({ key: path, level, code: it?.code, name: it?.name, qty, unit: it?.unit, on_hand: it?.on_hand, cost: qty * (it?.std_cost ?? 0), leaf: !kids.length });
      return y;
    };
    visit(id, 0, 'n', 1, new Set());
    return { nodes, edges, rows };
  }, [id]);
  if (!fgs.length) return <Empty title="제품이 없습니다" />;
  return (
    <>
      <div className="inline-bar"><label className="inline"><span>제품</span><select value={id} onChange={(e) => setRoot(+e.target.value)}>{fgs.map((f) => <option key={f.id} value={f.id}>{f.code} {f.name}</option>)}</select></label><span className="muted small">빨간 테두리는 안전재고 미달 자재입니다.</span></div>
      <FlowCanvas tall={false} nodes={nodes} edges={edges} />
      <Panel flush title="전개 표">
        <DataTable pageSize={10} rowKey={(r) => r.key} rows={[...rows].reverse()} cols={[{ key: 'level', label: '레벨', num: true }, { key: 'code', label: '코드' }, { key: 'name', label: '품목' }, { key: 'qty', label: '제품 1개당', num: true, render: (r) => `${num(r.qty, 3)} ${r.unit}` }, { key: 'on_hand', label: '현재고', num: true, render: (r) => num(r.on_hand, 1) }, { key: 'cost', label: '금액', num: true, render: (r) => (r.level ? num(r.cost) : '-') }]} />
      </Panel>
    </>
  );
}
