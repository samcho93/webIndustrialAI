import { useMemo, useState } from 'react';
import { Plus, ShoppingCart, PackageCheck, Calculator } from 'lucide-react';
import { all, get, run, scalar, tx, useComputed, useQuery } from '../db/engine';
import { abcAnalysis, dailyUsageStats, eoq, holtForecast, reorderPoint, runMRP, safetyStock, supplierScores, weeklyDemand } from '../domain/analytics';
import { adjustStock, createPurchaseOrder, createSalesOrder, dateAdd, onHand, receivePurchaseOrder, today } from '../domain/ops';
import { Badge, Col, DataTable, Empty, Field, Kpi, Modal, Panel, StatusBadge, Tabs, Tip, attempt, go, num, pct, toast, won, wonShort } from '../ui/kit';
import { BarsChart, LinesChart, Meter } from '../ui/charts';
import { EditLine, ItemSelect, LinesEditor, PartnerSelect, ToolShell, cleanLines } from './shell';

// ---------- MRP ----------
export function MrpTool() {
  const [horizon, setHorizon] = useState(45);
  const [safety, setSafety] = useState(true);
  const [sel, setSel] = useState<Set<number>>(new Set());
  const rows = useComputed(() => runMRP(horizon, safety), [horizon, safety]);
  const rm = rows.filter((r) => r.type === 'RM');
  const need = rm.filter((r) => r.plan_qty > 0);
  const urgent = need.filter((r) => r.urgent);
  const fg = rows.filter((r) => r.type !== 'RM' && r.plan_qty > 0);
  const toggle = (id: number) => setSel((s) => { const n = new Set(s); n.has(id) ? n.delete(id) : n.add(id); return n; });
  const orderSelected = () => {
    const picks = need.filter((r) => sel.has(r.item_id));
    const noSupplier = picks.filter((r) => !r.supplier_id);
    if (noSupplier.length) return toast(`공급처가 없는 자재: ${noSupplier.map((r) => r.name).join(', ')}. 데이터 관리 > 품목에서 지정해 주세요.`, 'err');
    const groups = new Map<number, typeof picks>();
    picks.forEach((p) => groups.set(p.supplier_id!, [...(groups.get(p.supplier_id!) || []), p]));
    const made = attempt(() => tx(() => [...groups.entries()].map(([sup, list]) => createPurchaseOrder({
      supplier_id: sup, due_date: list.map((l) => l.need_by).sort()[0] > today() ? list.map((l) => l.need_by).sort()[0] : dateAdd(today(), Math.max(...list.map((l) => l.lead))),
      note: 'MRP 제안', lines: list.map((l) => ({ item_id: l.item_id, qty: l.plan_qty, unit_price: l.std_cost })),
    }))));
    if (made) { toast(`발주서 ${made.length}건을 만들었습니다: ${made.map((m) => m.no).join(', ')}`); setSel(new Set()); }
  };
  const cols: Col<any>[] = [
    { key: '_s', label: '', width: 34, value: () => '', render: (r) => r.plan_qty > 0 ? <input type="checkbox" aria-label={`${r.name} 선택`} checked={sel.has(r.item_id)} onChange={() => toggle(r.item_id)} onClick={(e) => e.stopPropagation()} /> : null },
    { key: 'code', label: '코드' }, { key: 'name', label: '자재' },
    { key: 'gross', label: '총 소요량', num: true, help: '미출하 수주와 진행 중 작업지시에 필요한 수량' },
    { key: 'on_hand', label: '현재고', num: true }, { key: 'on_order', label: '입고 예정', num: true, help: '발주했지만 아직 입고되지 않은 수량' },
    { key: 'safety', label: '안전재고', num: true }, { key: 'net', label: '순소요량', num: true, help: '총 소요량 + 안전재고 - 현재고 - 입고 예정' },
    { key: 'plan_qty', label: '발주 제안', num: true, help: '순소요량을 최소 발주 단위(MOQ)로 올림한 수량', render: (r) => (r.plan_qty > 0 ? <b>{num(r.plan_qty, 2)} {r.unit}</b> : '-') },
    { key: 'order_by', label: '발주 기한', help: '필요일에서 리드타임을 뺀 날짜. 지났다면 일반 납기로는 늦습니다', render: (r) => r.plan_qty > 0 ? (r.order_by < today() ? <Badge tone="bad">즉시 ({r.order_by} 지남)</Badge> : r.urgent ? <Badge tone="bad">오늘까지</Badge> : r.order_by) : '-' },
    { key: 'supplier', label: '공급처', render: (r) => r.supplier ?? <Badge tone="warn">미지정</Badge> },
  ];
  return (
    <ToolShell id="mrp">
      <div className="kpi-row">
        <Kpi label="발주 필요 자재" value={`${need.length}종`} sub={`자재 ${rm.length}종 중`} />
        <Kpi label="오늘까지 발주" value={`${urgent.length}종`} help="발주 기한이 오늘이거나 이미 지난 자재입니다" />
        <Kpi label="제안 발주 금액" value={wonShort(need.reduce((s, r) => s + r.plan_qty * r.std_cost, 0))} sub="표준 단가 기준" />
        <Kpi label="추가 생산 필요 제품" value={`${fg.length}종`} sub={fg.length ? <a className="link" onClick={() => go('tools/workorders')}>작업지시로 이동</a> : '없음'} />
      </div>
      <Panel flush title="자재 소요 계획" help="수주 → BOM 전개 → 현재고·입고 예정 차감 → 발주 제안 순으로 계산합니다" actions={
        <>
          <label className="inline"><span>계획 기간</span>
            <select value={horizon} onChange={(e) => setHorizon(+e.target.value)} aria-label="계획 기간"><option value={14}>14일</option><option value={30}>30일</option><option value={45}>45일</option><option value={90}>90일</option></select></label>
          <Tip text="끄면 안전재고를 고려하지 않고 실소요만 계산합니다"><label className="inline"><input type="checkbox" checked={safety} onChange={(e) => setSafety(e.target.checked)} /><span>안전재고 포함</span></label></Tip>
          <button className="btn primary" disabled={!sel.size} onClick={orderSelected}><ShoppingCart size={15} />선택 항목 발주 ({sel.size})</button>
        </>}>
        <DataTable cols={cols} rows={rm} search csvName="MRP_소요계획" rowKey={(r) => r.item_id} pageSize={15} rowClass={(r) => (r.urgent ? 'row-alert' : '')} empty="계획 기간 안에 필요한 자재가 없습니다. 수주를 등록하면 계산됩니다." />
      </Panel>
      {!!fg.length && (
        <Panel flush title="추가 생산이 필요한 제품·반제품">
          <DataTable pageSize={8} rowKey={(r) => r.item_id} rows={fg} cols={[{ key: 'code', label: '코드' }, { key: 'name', label: '품목' }, { key: 'gross', label: '소요', num: true }, { key: 'on_hand', label: '현재고', num: true }, { key: 'on_order', label: '작업 잔량', num: true }, { key: 'plan_qty', label: '추가 지시', num: true }, { key: 'need_by', label: '필요일' }]} />
        </Panel>
      )}
    </ToolShell>
  );
}

// ---------- 발주 ----------
export function PurchaseTool() {
  const [creating, setCreating] = useState(false);
  const [receiving, setReceiving] = useState<any>(null);
  const rows = useQuery<any>(`SELECT p.*, s.name AS supplier, (SELECT SUM(qty*unit_price) FROM po_lines WHERE po_id=p.id) AS amount,
    (SELECT GROUP_CONCAT(i.name, ', ') FROM po_lines l JOIN items i ON i.id=l.item_id WHERE l.po_id=p.id) AS items FROM purchase_orders p LEFT JOIN partners s ON s.id=p.supplier_id ORDER BY (p.status IN ('ORDERED','PARTIAL')) DESC, p.due_date DESC`);
  const open = rows.filter((r) => ['ORDERED', 'PARTIAL'].includes(r.status));
  const late = open.filter((r) => r.due_date < today());
  return (
    <ToolShell id="purchase" actions={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} />새 발주서</button>}>
      <div className="kpi-row">
        <Kpi label="미입고 발주" value={`${open.length}건`} />
        <Kpi label="납기 지남" value={`${late.length}건`} help="입고 예정일이 지났는데 입고되지 않은 발주입니다" />
        <Kpi label="미입고 금액" value={wonShort(open.reduce((s, r) => s + (r.amount || 0), 0))} />
      </div>
      <Panel flush title="발주서 목록">
        <DataTable search csvName="발주서" rowKey={(r) => r.id} rows={rows} rowClass={(r) => (['ORDERED', 'PARTIAL'].includes(r.status) && r.due_date < today() ? 'row-alert' : '')} cols={[
          { key: 'po_no', label: '발주번호' }, { key: 'supplier', label: '공급처' }, { key: 'items', label: '품목', render: (r) => <span className="clip">{r.items}</span> },
          { key: 'order_date', label: '발주일' }, { key: 'due_date', label: '납기' }, { key: 'amount', label: '금액', num: true, render: (r) => won(r.amount) },
          { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
          { key: '_a', label: '', value: () => '', render: (r) => ['ORDERED', 'PARTIAL'].includes(r.status) && <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setReceiving(r); }}><PackageCheck size={14} />입고</button> },
        ]} />
      </Panel>
      {creating && <NewPO onClose={() => setCreating(false)} />}
      {receiving && <ReceiveModal po={receiving} onClose={() => setReceiving(null)} />}
    </ToolShell>
  );
}
function NewPO({ onClose }: { onClose: () => void }) {
  const [supplier, setSupplier] = useState<number | ''>('');
  const [due, setDue] = useState(dateAdd(today(), 14));
  const [lines, setLines] = useState<EditLine[]>([{ item_id: '', qty: '', unit_price: '' }]);
  const save = () => {
    if (!supplier) return toast('공급처를 선택해 주세요', 'err');
    const l = cleanLines(lines);
    if (!l.length) return toast('품목과 수량을 입력해 주세요', 'err');
    const r = attempt(() => createPurchaseOrder({ supplier_id: supplier, due_date: due, lines: l }));
    if (r) { toast(`${r.no} 발주서를 만들었습니다`); onClose(); }
  };
  return (
    <Modal wide title="새 발주서" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>발주 등록</button></>}>
      <div className="form-grid">
        <Field label="공급처"><PartnerSelect type="supplier" value={supplier} onChange={setSupplier} /></Field>
        <Field label="납기" help="입고 예정일. 지나면 목록에 빨갛게 표시됩니다"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      <LinesEditor lines={lines} setLines={setLines} types={['RM']} priceField="std_cost" />
    </Modal>
  );
}
function ReceiveModal({ po, onClose }: { po: any; onClose: () => void }) {
  const lines = useMemo(() => all<any>('SELECT l.*, i.name, i.unit FROM po_lines l JOIN items i ON i.id=l.item_id WHERE po_id=?', [po.id]), [po.id]);
  const [qty, setQty] = useState<Record<number, number>>(() => Object.fromEntries(lines.map((l) => [l.id, l.qty - l.received_qty])));
  const save = () => {
    const r = attempt(() => receivePurchaseOrder(po.id, lines.map((l) => ({ line_id: l.id, qty: qty[l.id] || 0 }))));
    if (r) { toast(`입고 처리했습니다. 매입채무 ${won(r.amount)}이 생성되었습니다.`); onClose(); }
  };
  return (
    <Modal title={`${po.po_no} 입고`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>입고 처리</button></>}>
      <p className="muted small">실제 받은 수량을 입력하세요. 일부만 입고하면 잔량은 발주서에 남습니다.</p>
      {lines.map((l) => (
        <Field key={l.id} label={`${l.name} (미입고 ${num(l.qty - l.received_qty, 2)} ${l.unit})`}>
          <input type="number" min={0} value={qty[l.id] ?? 0} onChange={(e) => setQty({ ...qty, [l.id]: Number(e.target.value) })} />
        </Field>
      ))}
    </Modal>
  );
}

// ---------- 공급처 ----------
export function SupplierTool() {
  const rows = useComputed(() => supplierScores());
  const scored = rows.filter((r) => r.score != null);
  return (
    <ToolShell id="supplier">
      <div className="grid-2">
        <Panel title="공급처 점수" help="납기 준수율 50% + 수입검사 합격률 50%">
          {scored.length ? <BarsChart layout="vertical" height={Math.max(160, scored.length * 46)} data={[...scored].sort((a, b) => b.score - a.score)} x="name" series={[{ key: 'score', name: '점수' }]} fmt={(v) => `${v.toFixed(1)}점`} /> : <Empty title="평가할 기록이 없습니다">입고와 수입검사가 쌓이면 자동으로 계산됩니다.</Empty>}
        </Panel>
        <Panel title="조치 안내">
          {scored.filter((s) => s.score < 80).map((s) => (
            <div className="callout warn" key={s.id}><b>{s.name}</b> 점수 {s.score.toFixed(1)}. 납기 {pct(s.otd)} / 품질 {pct(s.pass)}. {s.otd != null && s.pass != null && s.otd < s.pass ? '납기 개선을 요청하세요.' : '품질 개선을 요청하세요.'}</div>
          ))}
          {!scored.some((s) => s.score < 80) && <p className="muted">80점 미만 공급처가 없습니다.</p>}
        </Panel>
      </div>
      <Panel flush title="공급처별 상세">
        <DataTable csvName="공급처평가" rowKey={(r) => r.id} rows={rows} cols={[
          { key: 'name', label: '공급처' }, { key: 'orders', label: '발주', num: true }, { key: 'received', label: '입고', num: true }, { key: 'overdue', label: '납기 지남', num: true },
          { key: 'otd', label: '납기 준수율', num: true, render: (r) => pct(r.otd) }, { key: 'iqc', label: '수입검사', num: true }, { key: 'pass', label: '합격률', num: true, render: (r) => pct(r.pass) },
          { key: 'spend', label: '매입액', num: true, render: (r) => wonShort(r.spend) }, { key: 'score', label: '점수', num: true, render: (r) => num(r.score, 1) },
          { key: 'grade', label: '등급', render: (r) => <Badge tone={r.grade === 'A' ? 'good' : r.grade === 'B' ? 'info' : r.grade === '-' ? 'mute' : 'warn'}>{r.grade}</Badge> },
        ]} />
      </Panel>
    </ToolShell>
  );
}

// ---------- 재고 ----------
const TYPE_LABEL: Record<string, string> = { FG: '제품', WIP: '반제품', RM: '자재' };
const MOVE_LABEL: Record<string, string> = { OPEN: '기초', RECEIPT: '입고', PROD_OUT: '생산 투입', PROD_IN: '생산 입고', SHIP: '출하', ADJUST: '조정' };
export function InventoryTool() {
  const [type, setType] = useState('ALL');
  const [detail, setDetail] = useState<any>(null);
  const [adjust, setAdjust] = useState<any>(null);
  const rows = useQuery<any>('SELECT *, on_hand*std_cost AS value FROM v_stock ORDER BY code');
  const list = type === 'ALL' ? rows : rows.filter((r) => r.type === type);
  const moves = useQuery<any>('SELECT * FROM stock_moves WHERE item_id=? ORDER BY date DESC, id DESC LIMIT 200', [detail?.item_id ?? 0]);
  const value = (t: string) => rows.filter((r) => r.type === t).reduce((s, r) => s + r.value, 0);
  return (
    <ToolShell id="inventory">
      <div className="kpi-row">
        <Kpi label="총 재고 금액" value={wonShort(rows.reduce((s, r) => s + r.value, 0))} />
        <Kpi label="자재" value={wonShort(value('RM'))} />
        <Kpi label="제품" value={wonShort(value('FG'))} />
        <Kpi label="안전재고 미달" value={`${rows.filter((r) => r.on_hand < r.safety_stock).length}종`} />
      </div>
      <Panel flush title="재고 현황" help="행을 누르면 입출고 원장을 볼 수 있습니다" actions={<Tabs value={type} onChange={setType} items={[{ key: 'ALL', label: '전체' }, { key: 'RM', label: '자재' }, { key: 'WIP', label: '반제품' }, { key: 'FG', label: '제품' }]} />}>
        <DataTable search csvName="재고현황" rowKey={(r) => r.item_id} rows={list} onRow={setDetail} rowClass={(r) => (r.on_hand < r.safety_stock ? 'row-alert' : '')} pageSize={15} cols={[
          { key: 'code', label: '코드' }, { key: 'name', label: '품목' }, { key: 'type', label: '구분', render: (r) => TYPE_LABEL[r.type] }, { key: 'location', label: '위치' },
          { key: 'on_hand', label: '현재고', num: true, render: (r) => `${num(r.on_hand, 1)} ${r.unit}` }, { key: 'safety_stock', label: '안전재고', num: true, render: (r) => num(r.safety_stock, 1) },
          { key: 'value', label: '재고 금액', num: true, render: (r) => won(r.value) },
          { key: 'state', label: '상태', value: (r) => (r.on_hand < r.safety_stock ? 0 : 1), render: (r) => (r.on_hand < r.safety_stock ? <Badge tone="warn">미달</Badge> : <Badge tone="good">정상</Badge>) },
          { key: '_a', label: '', value: () => '', render: (r) => <button className="btn ghost sm" onClick={(e) => { e.stopPropagation(); setAdjust(r); }}>재고 조정</button> },
        ]} />
      </Panel>
      {detail && (
        <Modal wide title={`${detail.name} 입출고 원장`} onClose={() => setDetail(null)}>
          <p className="muted small">현재고 {num(onHand(detail.item_id), 2)} {detail.unit}. 현재고는 아래 기록의 합계입니다.</p>
          <DataTable pageSize={10} csvName={`원장_${detail.code}`} rowKey={(r) => r.id} rows={moves} cols={[{ key: 'date', label: '일자' }, { key: 'type', label: '구분', render: (r) => MOVE_LABEL[r.type] ?? r.type }, { key: 'qty', label: '수량', num: true, render: (r) => <span className={r.qty < 0 ? 'neg' : 'pos'}>{r.qty > 0 ? '+' : ''}{num(r.qty, 2)}</span> }, { key: 'note', label: '참조' }]} />
        </Modal>
      )}
      {adjust && <AdjustModal item={adjust} onClose={() => setAdjust(null)} />}
    </ToolShell>
  );
}
function AdjustModal({ item, onClose }: { item: any; onClose: () => void }) {
  const [counted, setCounted] = useState<number | ''>(Math.round(item.on_hand * 100) / 100);
  const [reason, setReason] = useState('실사 차이');
  const diff = counted === '' ? 0 : Number(counted) - item.on_hand;
  const save = () => {
    if (attempt(() => { adjustStock(item.item_id, diff, reason); return true; })) { toast('재고를 조정했습니다'); onClose(); }
  };
  return (
    <Modal title={`${item.name} 재고 조정`} onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" disabled={!diff} onClick={save}>조정 반영</button></>}>
      <Field label="실사 수량" hint={`전산 ${num(item.on_hand, 2)} ${item.unit} → 차이 ${diff > 0 ? '+' : ''}${num(diff, 2)} (${won(Math.abs(diff) * item.std_cost)})`}><input type="number" value={counted} onChange={(e) => setCounted(e.target.value === '' ? '' : Number(e.target.value))} /></Field>
      <Field label="사유"><input value={reason} onChange={(e) => setReason(e.target.value)} /></Field>
    </Modal>
  );
}

// ---------- 재고 최적화 ----------
const Z: Record<string, number> = { '90': 1.28, '95': 1.65, '98': 2.05, '99': 2.33 };
export function StockOptTool() {
  const rows = useComputed(() => abcAnalysis());
  const [itemId, setItemId] = useState<number | ''>('');
  const [sl, setSl] = useState('95');
  const [orderCost, setOrderCost] = useState(50000);
  const [holding, setHolding] = useState(20);
  const item = rows.find((r) => r.item_id === itemId) ?? rows.find((r) => r.type === 'RM');
  const stats = useComputed(() => (item ? dailyUsageStats(item.item_id) : { mean: 0, sigma: 0 }), [item?.item_id]);
  const lead = item?.lead_time_days ?? 0;
  const ss = safetyStock(Z[sl], stats.sigma, lead);
  const rop = reorderPoint(stats.mean, lead, ss);
  const q = item ? eoq(stats.mean * 365, orderCost, item.std_cost, holding / 100) : 0;
  const counts = ['A', 'B', 'C'].map((g) => ({ grade: `${g}등급`, 사용금액: rows.filter((r) => r.abc === g).reduce((s, r) => s + r.usage_value, 0), 재고금액: rows.filter((r) => r.abc === g).reduce((s, r) => s + r.stock_value, 0), n: rows.filter((r) => r.abc === g).length }));
  const apply = () => {
    if (!item) return;
    attempt(() => tx(() => run('UPDATE items SET safety_stock=? WHERE id=?', [Math.ceil(ss), item.item_id])), `${item.name}의 안전재고를 ${num(Math.ceil(ss))} ${item.unit}로 저장했습니다`);
  };
  return (
    <ToolShell id="stockopt">
      <div className="grid-2">
        <Panel title="ABC 분석" help="최근 90일 사용 금액 누적 80%까지 A, 95%까지 B, 나머지 C. 재고 금액이 사용 금액에 비해 큰 등급을 줄이세요">
          <BarsChart data={counts} x="grade" series={[{ key: '사용금액', name: '90일 사용 금액' }, { key: '재고금액', name: '현재 재고 금액' }]} fmt={(v) => won(v)} yFmt={wonShort} />
        </Panel>
        <Panel title="품목별 적정 재고 계산" help="최근 60일 실제 일일 사용량의 평균과 변동으로 계산합니다">
          <div className="form-grid">
            <Field label="품목"><ItemSelect types={['RM', 'FG']} value={item?.item_id ?? ''} onChange={setItemId} /></Field>
            <Field label="서비스 수준" help="결품 없이 공급할 확률 목표. 높일수록 안전재고가 늘어납니다"><select value={sl} onChange={(e) => setSl(e.target.value)}>{Object.keys(Z).map((k) => <option key={k} value={k}>{k}%</option>)}</select></Field>
            <Field label="1회 주문 비용(원)" help="발주 1건에 드는 행정·운송 비용"><input type="number" value={orderCost} onChange={(e) => setOrderCost(+e.target.value)} /></Field>
            <Field label="연 재고 유지비율(%)" help="재고 금액 대비 연간 보관·금융·폐기 비용. 보통 15~30%"><input type="number" value={holding} onChange={(e) => setHolding(+e.target.value)} /></Field>
          </div>
          {item && (
            <div className="calc-result">
              <div><span>일 평균 사용</span><b>{num(stats.mean, 2)} {item.unit}</b></div>
              <div><span>안전재고</span><b>{num(ss, 1)}</b><small>현재 설정 {num(item.safety_stock, 1)}</small></div>
              <div><span>재주문점</span><b>{num(rop, 1)}</b><small>리드타임 {lead}일</small></div>
              <div><span>경제적 주문량</span><b>{num(q, 0)}</b><small>EOQ</small></div>
            </div>
          )}
          <button className="btn primary" disabled={!item || !stats.mean} onClick={apply}><Calculator size={15} />안전재고 적용</button>
        </Panel>
      </div>
      <Panel flush title="품목별 등급과 재고 일수">
        <DataTable search csvName="ABC분석" rowKey={(r) => r.item_id} rows={rows} cols={[
          { key: 'abc', label: '등급', render: (r) => <Badge tone={r.abc === 'A' ? 'info' : 'mute'}>{r.abc}</Badge> }, { key: 'name', label: '품목' },
          { key: 'usage_value', label: '90일 사용 금액', num: true, render: (r) => won(r.usage_value) }, { key: 'cum_share', label: '누적 비중', num: true, render: (r) => pct(r.cum_share) },
          { key: 'on_hand', label: '현재고', num: true, render: (r) => num(r.on_hand, 1) }, { key: 'stock_value', label: '재고 금액', num: true, render: (r) => won(r.stock_value) },
          { key: 'cover_days', label: '재고 일수', num: true, help: '현재고로 며칠을 쓸 수 있는지', render: (r) => (r.cover_days == null ? <Badge tone="warn">사용 없음</Badge> : r.cover_days > 60 ? <Badge tone="warn">{num(r.cover_days)}일</Badge> : r.cover_days < 7 ? <Badge tone="bad">{num(r.cover_days)}일</Badge> : `${num(r.cover_days)}일`) },
        ]} />
      </Panel>
    </ToolShell>
  );
}

// ---------- 수주 ----------
export function SalesTool() {
  const [creating, setCreating] = useState(false);
  const rows = useQuery<any>(`SELECT s.*, c.name AS customer, (SELECT SUM(qty*unit_price) FROM so_lines WHERE so_id=s.id) AS amount,
    (SELECT GROUP_CONCAT(i.name||' '||CAST(ROUND(l.qty) AS INTEGER), ', ') FROM so_lines l JOIN items i ON i.id=l.item_id WHERE l.so_id=s.id) AS items
    FROM sales_orders s LEFT JOIN partners c ON c.id=s.customer_id ORDER BY (s.status IN ('OPEN','PARTIAL')) DESC, s.due_date`);
  const open = rows.filter((r) => ['OPEN', 'PARTIAL'].includes(r.status));
  const late = open.filter((r) => r.due_date < today());
  const soon = open.filter((r) => r.due_date >= today() && r.due_date <= dateAdd(today(), 7));
  return (
    <ToolShell id="sales" actions={<button className="btn primary" onClick={() => setCreating(true)}><Plus size={15} />새 수주</button>}>
      <div className="kpi-row">
        <Kpi label="미출하 수주" value={`${open.length}건`} sub={wonShort(open.reduce((s, r) => s + r.amount, 0))} />
        <Kpi label="납기 지남" value={`${late.length}건`} />
        <Kpi label="7일 내 납기" value={`${soon.length}건`} />
      </div>
      <Panel flush title="수주 목록">
        <DataTable search csvName="수주" rowKey={(r) => r.id} rows={rows} rowClass={(r) => (['OPEN', 'PARTIAL'].includes(r.status) && r.due_date < today() ? 'row-alert' : '')} cols={[
          { key: 'so_no', label: '수주번호' }, { key: 'customer', label: '고객' }, { key: 'items', label: '품목', render: (r) => <span className="clip">{r.items}</span> }, { key: 'order_date', label: '수주일' }, { key: 'due_date', label: '납기' },
          { key: 'amount', label: '금액', num: true, render: (r) => won(r.amount) }, { key: 'status', label: '상태', render: (r) => <StatusBadge value={r.status} /> },
        ]} />
      </Panel>
      {creating && <NewSO onClose={() => setCreating(false)} />}
    </ToolShell>
  );
}
function NewSO({ onClose }: { onClose: () => void }) {
  const [customer, setCustomer] = useState<number | ''>('');
  const [due, setDue] = useState(dateAdd(today(), 14));
  const [lines, setLines] = useState<EditLine[]>([{ item_id: '', qty: '', unit_price: '' }]);
  const atp = cleanLines(lines).map((l) => {
    const it = get<any>('SELECT name, unit FROM items WHERE id=?', [l.item_id])!;
    const stock = onHand(l.item_id);
    const committed = scalar<number>("SELECT COALESCE(SUM(l.qty-l.shipped_qty),0) FROM so_lines l JOIN sales_orders s ON s.id=l.so_id WHERE l.item_id=? AND s.status IN ('OPEN','PARTIAL')", [l.item_id]) ?? 0;
    const wip = scalar<number>("SELECT COALESCE(SUM(MAX(qty-good_qty,0)),0) FROM work_orders WHERE item_id=? AND status<>'DONE'", [l.item_id]) ?? 0;
    const avail = stock + wip - committed;
    return { ...it, qty: l.qty, stock, committed, wip, avail, ok: avail >= l.qty };
  });
  const save = () => {
    if (!customer) return toast('고객사를 선택해 주세요', 'err');
    const l = cleanLines(lines);
    if (!l.length) return toast('품목과 수량을 입력해 주세요', 'err');
    const r = attempt(() => createSalesOrder({ customer_id: customer, due_date: due, lines: l }));
    if (r) { toast(`${r.no} 수주를 등록했습니다`); onClose(); }
  };
  return (
    <Modal wide title="새 수주" onClose={onClose} footer={<><button className="btn ghost" onClick={onClose}>취소</button><button className="btn primary" onClick={save}>수주 등록</button></>}>
      <div className="form-grid">
        <Field label="고객사"><PartnerSelect type="customer" value={customer} onChange={setCustomer} /></Field>
        <Field label="납기"><input type="date" value={due} onChange={(e) => setDue(e.target.value)} /></Field>
      </div>
      <LinesEditor lines={lines} setLines={setLines} types={['FG']} priceField="price" />
      {atp.map((a) => (
        <div key={a.name} className={a.ok ? 'callout good' : 'callout warn'}>
          <b>{a.name}</b>: 현재고 {num(a.stock)} + 작업 잔량 {num(a.wip)} − 기존 수주 {num(a.committed)} = 납기 가능 {num(a.avail)} {a.unit}.
          {a.ok ? ' 추가 생산 없이 대응할 수 있습니다.' : ` ${num(a.qty - a.avail)} ${a.unit} 추가 생산이 필요합니다.`}
        </div>
      ))}
    </Modal>
  );
}

// ---------- 수요 예측 ----------
export function ForecastTool() {
  const fgs = useQuery<any>("SELECT id, name, unit FROM items WHERE type='FG' ORDER BY code");
  const [item, setItem] = useState<number | ''>('');
  const [alpha, setAlpha] = useState(0.4);
  const [beta, setBeta] = useState(0.2);
  const id = item || fgs[0]?.id;
  const data = useComputed(() => {
    if (!id) return null;
    const w = weeklyDemand(id);
    const f = holtForecast(w.map((x) => x.qty), 6, alpha, beta);
    const hist = w.map((x, i) => ({ week: x.week.slice(5), 실제: x.qty, 적합: f.fitted[i] != null ? Math.round(f.fitted[i]) : null, 예측: null as number | null }));
    const last = w.at(-1)!;
    const future = f.forecast.map((v, i) => ({ week: dateAdd(last.week, (i + 1) * 7).slice(5), 실제: null, 적합: null, 예측: Math.round(v) }));
    if (hist.length) hist[hist.length - 1].예측 = hist[hist.length - 1].실제;
    return { series: [...hist, ...future], f, total: f.forecast.reduce((s, v) => s + v, 0) };
  }, [id, alpha, beta]);
  if (!id) return <ToolShell id="forecast"><Empty title="제품이 없습니다" /></ToolShell>;
  return (
    <ToolShell id="forecast">
      <Panel title="주별 수요와 6주 예측" help="최근 16주 수주량에 Holt 선형 지수평활을 적용했습니다" actions={<select aria-label="제품" value={id} onChange={(e) => setItem(+e.target.value)}>{fgs.map((f) => <option key={f.id} value={f.id}>{f.name}</option>)}</select>}>
        {data && <LinesChart data={data.series} x="week" height={300} series={[{ key: '실제', name: '실제 수주', color: 'var(--s1)' }, { key: '적합', name: '모델 적합', color: 'var(--s3)' }, { key: '예측', name: '예측', color: 'var(--s2)' }]} fmt={(v) => num(v)} />}
      </Panel>
      <div className="grid-3">
        <Kpi label="향후 6주 예상 수요" value={num(data?.total)} />
        <Kpi label="평균 오차(MAPE)" value={pct(data?.f.mape)} help="과거 데이터를 한 단계씩 예측해 측정한 오차. 낮을수록 믿을 만합니다" sub={data?.f.mape == null ? '' : data.f.mape > 0.3 ? '불규칙: 참고용으로 사용' : '계획에 활용 가능'} />
        <Panel title="평활 계수">
          <Field label={`수준 α = ${alpha}`} help="클수록 최근 수주를 더 많이 반영합니다"><input type="range" min={0.05} max={0.95} step={0.05} value={alpha} onChange={(e) => setAlpha(+e.target.value)} /></Field>
          <Field label={`추세 β = ${beta}`} help="클수록 추세 변화를 빠르게 따라갑니다"><input type="range" min={0.05} max={0.95} step={0.05} value={beta} onChange={(e) => setBeta(+e.target.value)} /></Field>
        </Panel>
      </div>
    </ToolShell>
  );
}
