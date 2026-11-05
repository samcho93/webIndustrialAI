import { all, get, lastId, run, scalar, tx } from '../db/engine';

export class BizError extends Error {}

/** Local calendar date: a morning shift in KST must not be booked on yesterday's UTC date. */
export const today = () => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
export function dateAdd(date: string, days: number) {
  const d = new Date(date + 'T00:00:00Z');
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
export function dayDiff(a: string, b: string) {
  return Math.round((new Date(a + 'T00:00:00Z').getTime() - new Date(b + 'T00:00:00Z').getTime()) / 86400000);
}

function nextNo(prefix: string, table: string, col: string, date: string) {
  const ym = date.slice(2, 4) + date.slice(5, 7);
  const pfx = `${prefix}-${ym}-`;
  const maxNo = scalar<string | null>(`SELECT MAX(${col}) FROM ${table} WHERE ${col} LIKE ?`, [pfx + '%']);
  const n = maxNo ? parseInt(maxNo.slice(pfx.length), 10) + 1 : 1;
  return pfx + String(n).padStart(4, '0');
}

export function logActivity(deptId: number | null, action: string, targetType: string, targetId: number | null, message: string, date?: string) {
  run('INSERT INTO activity_log(ts,dept_id,action,target_type,target_id,message) VALUES(?,?,?,?,?,?)',
    [date ?? new Date().toISOString(), deptId, action, targetType, targetId, message]);
}
/** Finds the team responsible for a business function, which may be a merged team in small firms. */
export function deptFor(func: string): number | null {
  return get<{ id: number }>("SELECT id FROM departments WHERE ','||functions||',' LIKE ? ORDER BY id LIMIT 1", [`%,${func},%`])?.id ?? null;
}

export function onHand(itemId: number): number {
  return scalar<number>('SELECT COALESCE(SUM(qty),0) FROM stock_moves WHERE item_id=?', [itemId]) ?? 0;
}
function move(date: string, itemId: number, qty: number, type: string, refType: string | null, refId: number | null, note?: string) {
  run('INSERT INTO stock_moves(date,item_id,qty,type,ref_type,ref_id,note) VALUES(?,?,?,?,?,?,?)', [date, itemId, qty, type, refType, refId, note ?? null]);
}
export function journal(date: string, memo: string, refType: string | null, refId: number | null, lines: [string, number, number][]) {
  const clean = lines.filter(([, d, c]) => Math.abs(d) > 0.004 || Math.abs(c) > 0.004);
  if (!clean.length) return;
  const debit = clean.reduce((s, l) => s + l[1], 0);
  const credit = clean.reduce((s, l) => s + l[2], 0);
  if (Math.abs(debit - credit) > 0.01) throw new BizError(`전표 차대변 불일치: ${memo}`);
  run('INSERT INTO journal_entries(date,memo,ref_type,ref_id) VALUES(?,?,?,?)', [date, memo, refType, refId]);
  const id = lastId();
  for (const [acc, d, c] of clean) run('INSERT INTO je_lines(je_id,account,debit,credit) VALUES(?,?,?,?)', [id, acc, d, c]);
}

// ---------- 수주 ----------
export interface Line { item_id: number; qty: number; unit_price?: number }
export function createSalesOrder(p: { customer_id: number; due_date: string; lines: Line[]; note?: string; date?: string }) {
  if (!p.lines.length || p.lines.some((l) => !(l.qty > 0))) throw new BizError('수주 수량을 확인해 주세요');
  return tx(() => {
    const date = p.date ?? today();
    const no = nextNo('SO', 'sales_orders', 'so_no', date);
    run('INSERT INTO sales_orders(so_no,customer_id,order_date,due_date,status,note) VALUES(?,?,?,?,?,?)', [no, p.customer_id, date, p.due_date, 'OPEN', p.note ?? null]);
    const id = lastId();
    for (const l of p.lines) {
      const price = l.unit_price ?? scalar<number>('SELECT price FROM items WHERE id=?', [l.item_id]);
      run('INSERT INTO so_lines(so_id,item_id,qty,unit_price) VALUES(?,?,?,?)', [id, l.item_id, l.qty, price]);
    }
    logActivity(deptFor('SALES'), '수주 등록', 'sales_order', id, `${no} 수주 등록`, p.date);
    return { id, no };
  });
}

// ---------- 발주 / 입고 ----------
export function createPurchaseOrder(p: { supplier_id: number; due_date: string; lines: Line[]; note?: string; date?: string }) {
  if (!p.lines.length || p.lines.some((l) => !(l.qty > 0))) throw new BizError('발주 수량을 확인해 주세요');
  return tx(() => {
    const date = p.date ?? today();
    const no = nextNo('PO', 'purchase_orders', 'po_no', date);
    run('INSERT INTO purchase_orders(po_no,supplier_id,order_date,due_date,status,note) VALUES(?,?,?,?,?,?)', [no, p.supplier_id, date, p.due_date, 'ORDERED', p.note ?? null]);
    const id = lastId();
    for (const l of p.lines) {
      const price = l.unit_price ?? scalar<number>('SELECT std_cost FROM items WHERE id=?', [l.item_id]);
      run('INSERT INTO po_lines(po_id,item_id,qty,unit_price) VALUES(?,?,?,?)', [id, l.item_id, l.qty, price]);
    }
    logActivity(deptFor('MAT'), '발주', 'purchase_order', id, `${no} 발주 등록`, p.date);
    return { id, no };
  });
}
export function receivePurchaseOrder(poId: number, receipts?: { line_id: number; qty: number }[], date?: string) {
  return tx(() => {
    const d = date ?? today();
    const po = get<any>('SELECT po.*, p.terms_days FROM purchase_orders po LEFT JOIN partners p ON p.id=po.supplier_id WHERE po.id=?', [poId]);
    if (!po) throw new BizError('발주서를 찾을 수 없습니다');
    if (po.status === 'RECEIVED' || po.status === 'CANCELLED') throw new BizError('이미 종료된 발주서입니다');
    const lines = all<any>('SELECT * FROM po_lines WHERE po_id=?', [poId]);
    let amount = 0;
    for (const l of lines) {
      const want = receipts ? (receipts.find((r) => r.line_id === l.id)?.qty ?? 0) : l.qty - l.received_qty;
      if (want <= 0) continue;
      if (want > l.qty - l.received_qty + 1e-9) throw new BizError('미입고 수량을 초과해 입고할 수 없습니다');
      move(d, l.item_id, want, 'RECEIPT', 'purchase_order', poId, po.po_no);
      run('UPDATE po_lines SET received_qty=received_qty+? WHERE id=?', [want, l.id]);
      amount += want * l.unit_price;
    }
    if (amount <= 0) throw new BizError('입고 수량을 입력해 주세요');
    const open = scalar<number>('SELECT COUNT(*) FROM po_lines WHERE po_id=? AND received_qty < qty - 1e-9', [poId]);
    run('UPDATE purchase_orders SET status=?, received_at=? WHERE id=?', [open ? 'PARTIAL' : 'RECEIVED', d, poId]);
    const invNo = nextNo('AP', 'invoices', 'inv_no', d);
    const due = dateAdd(d, po.terms_days ?? 30);
    run("INSERT INTO invoices(inv_no,kind,partner_id,date,due_date,amount,ref_type,ref_id) VALUES(?, 'AP',?,?,?,?, 'purchase_order',?)", [invNo, po.supplier_id, d, due, amount, poId]);
    journal(d, `${po.po_no} 자재 입고`, 'purchase_order', poId, [['1400', amount, 0], ['2100', 0, amount]]);
    logActivity(deptFor('WH'), '입고', 'purchase_order', poId, `${po.po_no} 입고 처리 (${Math.round(amount).toLocaleString()}원)`, date);
    return { amount };
  });
}

// ---------- 생산 ----------
export function createWorkOrder(p: { item_id: number; qty: number; equipment_id?: number | null; so_id?: number | null; start: string; end: string; note?: string; date?: string }) {
  if (!(p.qty > 0)) throw new BizError('지시 수량을 확인해 주세요');
  return tx(() => {
    const no = nextNo('WO', 'work_orders', 'wo_no', p.date ?? today());
    run("INSERT INTO work_orders(wo_no,item_id,qty,equipment_id,so_id,planned_start,planned_end,status,note) VALUES(?,?,?,?,?,?,?,'PLANNED',?)",
      [no, p.item_id, p.qty, p.equipment_id ?? null, p.so_id ?? null, p.start, p.end, p.note ?? null]);
    const id = lastId();
    logActivity(deptFor('PLAN'), '작업지시', 'work_order', id, `${no} 작업지시 생성`, p.date);
    return { id, no };
  });
}
export function setWorkOrderStatus(id: number, status: string) {
  tx(() => {
    run('UPDATE work_orders SET status=? WHERE id=?', [status, id]);
    const no = scalar<string>('SELECT wo_no FROM work_orders WHERE id=?', [id]);
    logActivity(deptFor('PROD'), '작업 상태 변경', 'work_order', id, `${no} → ${status}`);
  });
}
/** Components needed for qty of an item, including BOM scrap allowance. */
export function requiredMaterials(itemId: number, qty: number) {
  return all<any>('SELECT b.child_id AS item_id, i.code, i.name, i.unit, b.qty * (1+b.scrap_rate) * ? AS need FROM bom b JOIN items i ON i.id=b.child_id WHERE b.parent_id=?', [qty, itemId])
    .map((r) => ({ ...r, on_hand: onHand(r.item_id), short: Math.max(0, r.need - onHand(r.item_id)) }));
}
export function reportProduction(p: {
  wo_id: number; good_qty: number; scrap_qty?: number; run_min?: number; down_min?: number; shift?: string; defect_code?: string | null;
  operator_id?: number | null; date?: string;
}) {
  const good = p.good_qty || 0, scrap = p.scrap_qty || 0;
  if (good < 0 || scrap < 0 || good + scrap <= 0) throw new BizError('양품 또는 불량 수량을 입력해 주세요');
  return tx(() => {
    const date = p.date ?? today();
    const wo = get<any>('SELECT w.*, i.std_cost, i.name AS item_name, i.type AS item_type FROM work_orders w JOIN items i ON i.id=w.item_id WHERE w.id=?', [p.wo_id]);
    if (!wo) throw new BizError('작업지시를 찾을 수 없습니다');
    if (wo.status === 'DONE') throw new BizError('이미 완료된 작업지시입니다');
    const needs = requiredMaterials(wo.item_id, good + scrap);
    const shorts = needs.filter((n) => n.short > 1e-6);
    if (shorts.length) throw new BizError(`자재 부족: ${shorts.map((s) => `${s.name} ${fmt(s.short)}${s.unit}`).join(', ')}`);
    let matCost = 0;
    for (const n of needs) {
      move(date, n.item_id, -n.need, 'PROD_OUT', 'work_order', wo.id, wo.wo_no);
      matCost += n.need * (scalar<number>('SELECT std_cost FROM items WHERE id=?', [n.item_id]) ?? 0);
    }
    if (good > 0) move(date, wo.item_id, good, 'PROD_IN', 'work_order', wo.id, wo.wo_no);
    run('INSERT INTO prod_logs(wo_id,date,shift,good_qty,scrap_qty,run_min,down_min,equipment_id,operator_id,defect_code) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [wo.id, date, p.shift ?? '주간', good, scrap, p.run_min ?? 0, p.down_min ?? 0, wo.equipment_id, p.operator_id ?? null, p.defect_code ?? null]);
    const newGood = wo.good_qty + good;
    const done = newGood >= wo.qty - 1e-9;
    run('UPDATE work_orders SET good_qty=?, scrap_qty=scrap_qty+?, status=? WHERE id=?', [newGood, scrap, done ? 'DONE' : 'RUNNING', wo.id]);
    // Absorption costing: finished goods at standard, scrap material expensed, balance is absorbed conversion cost.
    const fgValue = good * wo.std_cost;
    const scrapMat = good + scrap > 0 ? matCost * (scrap / (good + scrap)) : 0;
    const absorbed = fgValue + scrapMat - matCost;
    const output = wo.item_type === 'FG' ? '1450' : '1400';
    const lines: [string, number, number][] = [[output, fgValue, 0], ['5300', scrapMat, 0], ['1400', 0, matCost]];
    lines.push(absorbed >= 0 ? ['5900', 0, absorbed] : ['5900', -absorbed, 0]);
    journal(date, `${wo.wo_no} 생산 실적`, 'work_order', wo.id, lines);
    logActivity(deptFor('PROD'), '실적 등록', 'work_order', wo.id, `${wo.wo_no} ${wo.item_name} 양품 ${fmt(good)} / 불량 ${fmt(scrap)}`, p.date);
    return { done };
  });
}
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString();

// ---------- 출하 ----------
export function shipSalesOrder(p: { so_id: number; lines?: { line_id: number; qty: number }[]; carrier?: string; vehicle?: string; freight?: number; date?: string; delivered?: boolean }) {
  return tx(() => {
    const date = p.date ?? today();
    const so = get<any>('SELECT s.*, c.terms_days FROM sales_orders s LEFT JOIN partners c ON c.id=s.customer_id WHERE s.id=?', [p.so_id]);
    if (!so) throw new BizError('수주를 찾을 수 없습니다');
    if (so.status === 'SHIPPED' || so.status === 'CANCELLED') throw new BizError('이미 종료된 수주입니다');
    const lines = all<any>('SELECT l.*, i.name, i.std_cost, i.unit FROM so_lines l JOIN items i ON i.id=l.item_id WHERE so_id=?', [p.so_id]);
    const no = nextNo('SH', 'shipments', 'ship_no', date);
    run('INSERT INTO shipments(ship_no,so_id,date,carrier,vehicle,status,freight_cost,delivered_at) VALUES(?,?,?,?,?,?,?,?)',
      [no, p.so_id, date, p.carrier ?? '자사 차량', p.vehicle ?? null, p.delivered ? 'DELIVERED' : 'IN_TRANSIT', p.freight ?? 0, p.delivered ? date : null]);
    const shipId = lastId();
    let revenue = 0, cogs = 0;
    for (const l of lines) {
      const remain = l.qty - l.shipped_qty;
      const qty = p.lines ? (p.lines.find((x) => x.line_id === l.id)?.qty ?? 0) : remain;
      if (qty <= 0) continue;
      if (qty > remain + 1e-9) throw new BizError(`${l.name}: 미출하 수량을 초과했습니다`);
      const stock = onHand(l.item_id);
      if (stock < qty - 1e-9) throw new BizError(`${l.name} 재고 부족 (현재고 ${fmt(stock)}${l.unit}, 출하 요청 ${fmt(qty)}${l.unit})`);
      move(date, l.item_id, -qty, 'SHIP', 'shipment', shipId, no);
      run('INSERT INTO shipment_lines(shipment_id,item_id,qty) VALUES(?,?,?)', [shipId, l.item_id, qty]);
      run('UPDATE so_lines SET shipped_qty=shipped_qty+? WHERE id=?', [qty, l.id]);
      revenue += qty * l.unit_price;
      cogs += qty * l.std_cost;
    }
    if (revenue <= 0) throw new BizError('출하 수량을 입력해 주세요');
    const open = scalar<number>('SELECT COUNT(*) FROM so_lines WHERE so_id=? AND shipped_qty < qty - 1e-9', [p.so_id]);
    run('UPDATE sales_orders SET status=? WHERE id=?', [open ? 'PARTIAL' : 'SHIPPED', p.so_id]);
    const invNo = nextNo('AR', 'invoices', 'inv_no', date);
    run("INSERT INTO invoices(inv_no,kind,partner_id,date,due_date,amount,ref_type,ref_id) VALUES(?, 'AR',?,?,?,?, 'shipment',?)",
      [invNo, so.customer_id, date, dateAdd(date, so.terms_days ?? 30), revenue, shipId]);
    journal(date, `${no} 매출`, 'shipment', shipId, [['1100', revenue, 0], ['4100', 0, revenue]]);
    journal(date, `${no} 매출원가`, 'shipment', shipId, [['5000', cogs, 0], ['1450', 0, cogs]]);
    if (p.freight) journal(date, `${no} 운반비`, 'shipment', shipId, [['5500', p.freight, 0], ['1010', 0, p.freight]]);
    logActivity(deptFor('LOG'), '출하', 'shipment', shipId, `${no} 출하 (매출 ${Math.round(revenue).toLocaleString()}원)`, p.date);
    return { id: shipId, no, revenue };
  });
}
export function markDelivered(shipId: number, date?: string) {
  tx(() => {
    run("UPDATE shipments SET status='DELIVERED', delivered_at=? WHERE id=?", [date ?? today(), shipId]);
    logActivity(deptFor('LOG'), '납품 완료', 'shipment', shipId, `${scalar<string>('SELECT ship_no FROM shipments WHERE id=?', [shipId])} 납품 완료`);
  });
}

// ---------- 재고 조정 ----------
export function adjustStock(itemId: number, qty: number, reason: string, date?: string) {
  if (!qty) throw new BizError('조정 수량을 입력해 주세요');
  return tx(() => {
    const d = date ?? today();
    const item = get<any>('SELECT * FROM items WHERE id=?', [itemId]);
    if (onHand(itemId) + qty < -1e-9) throw new BizError('조정 후 재고가 음수가 됩니다');
    move(d, itemId, qty, 'ADJUST', null, null, reason);
    const amount = Math.abs(qty) * item.std_cost;
    const acc = item.type === 'FG' ? '1450' : '1400';
    journal(d, `재고 조정: ${item.name} (${reason})`, 'item', itemId, qty > 0 ? [[acc, amount, 0], ['5400', 0, amount]] : [['5400', amount, 0], [acc, 0, amount]]);
    logActivity(deptFor('WH'), '재고 조정', 'item', itemId, `${item.name} ${qty > 0 ? '+' : ''}${fmt(qty)}${item.unit}: ${reason}`, date);
  });
}

// ---------- 보전 / 품질 ----------
export function logMaintenance(p: { equipment_id: number; type: 'BM' | 'PM'; minutes: number; cause?: string; action?: string; cost?: number; date?: string }) {
  return tx(() => {
    const d = p.date ?? today();
    run('INSERT INTO maint_events(equipment_id,date,type,minutes,cause,action,cost) VALUES(?,?,?,?,?,?,?)',
      [p.equipment_id, d, p.type, p.minutes, p.cause ?? '', p.action ?? '', p.cost ?? 0]);
    if (p.type === 'PM') run('UPDATE equipment SET last_pm=? WHERE id=?', [d, p.equipment_id]);
    if (p.cost) journal(d, `설비 보전비 (${p.type})`, 'equipment', p.equipment_id, [['5600', p.cost, 0], ['1010', 0, p.cost]]);
    const name = scalar<string>('SELECT name FROM equipment WHERE id=?', [p.equipment_id]);
    logActivity(deptFor('MAINT'), p.type === 'BM' ? '고장 수리' : '예방 보전', 'equipment', p.equipment_id, `${name} ${p.type} ${p.minutes}분`, p.date);
  });
}
export function setEquipmentStatus(id: number, status: string) {
  tx(() => run('UPDATE equipment SET status=? WHERE id=?', [status, id]));
}
export function addInspection(p: { type: 'IQC' | 'PQC' | 'OQC'; item_id: number; sample_qty: number; defect_qty: number; defect_code?: string | null; result?: string; inspector_id?: number | null; ref_type?: string; ref_id?: number; date?: string }) {
  if (p.defect_qty > p.sample_qty) throw new BizError('불량 수량이 샘플 수량보다 많습니다');
  return tx(() => {
    const result = p.result ?? (p.defect_qty > 0 ? 'FAIL' : 'PASS');
    run('INSERT INTO inspections(date,type,item_id,ref_type,ref_id,sample_qty,defect_qty,defect_code,result,inspector_id) VALUES(?,?,?,?,?,?,?,?,?,?)',
      [p.date ?? today(), p.type, p.item_id, p.ref_type ?? null, p.ref_id ?? null, p.sample_qty, p.defect_qty, p.defect_code ?? null, result, p.inspector_id ?? null]);
    const id = lastId();
    if (!p.date) logActivity(deptFor('QA'), '검사 등록', 'inspection', id, `${p.type} ${result} (샘플 ${p.sample_qty}, 불량 ${p.defect_qty})`);
    return id;
  });
}

// ---------- 회계 ----------
export function settleInvoice(id: number, amount: number, date?: string) {
  return tx(() => {
    const d = date ?? today();
    const inv = get<any>('SELECT * FROM invoices WHERE id=?', [id]);
    if (!inv) throw new BizError('채권·채무를 찾을 수 없습니다');
    const open = inv.amount - inv.paid;
    if (!(amount > 0) || amount > open + 0.01) throw new BizError(`처리 금액은 잔액 ${Math.round(open).toLocaleString()}원 이하여야 합니다`);
    run('UPDATE invoices SET paid=paid+? WHERE id=?', [amount, id]);
    journal(d, `${inv.inv_no} ${inv.kind === 'AR' ? '수금' : '지급'}`, 'invoice', id,
      inv.kind === 'AR' ? [['1010', amount, 0], ['1100', 0, amount]] : [['2100', amount, 0], ['1010', 0, amount]]);
    logActivity(deptFor('ACC'), inv.kind === 'AR' ? '수금' : '지급', 'invoice', id, `${inv.inv_no} ${Math.round(amount).toLocaleString()}원`, date);
  });
}

// ---------- 이슈 / 협업 ----------
export const ISSUE_TYPES: Record<string, { label: string; desc: string }> = {
  MATERIAL_SHORTAGE: { label: '자재 결품', desc: '필요한 자재가 부족해 생산이 멈추거나 멈출 위험' },
  QUALITY_DEFECT: { label: '품질 불량', desc: '공정·수입·출하 단계 불량이나 고객 클레임' },
  EQUIPMENT_DOWN: { label: '설비 고장', desc: '설비 정지, 성능 저하' },
  DELIVERY_DELAY: { label: '납기 지연', desc: '고객 납기를 맞추지 못하거나 못할 위험' },
  COST_VARIANCE: { label: '원가 이상', desc: '자재 단가 상승, 원가 초과' },
  INVENTORY_MISMATCH: { label: '재고 불일치', desc: '실사 재고와 전산 재고의 차이' },
  SAFETY: { label: '안전·환경', desc: '안전사고, 아차사고, 환경 문제' },
  OTHER: { label: '기타', desc: '위 분류에 없는 이슈' },
};
export function createIssue(p: { title: string; type: string; severity: string; dept_id: number | null; item_id?: number | null; equipment_id?: number | null; description: string; date?: string }) {
  if (!p.title.trim()) throw new BizError('이슈 제목을 입력해 주세요');
  return tx(() => {
    const date = p.date ?? today();
    const no = nextNo('IS', 'issues', 'issue_no', date);
    run("INSERT INTO issues(issue_no,title,type,severity,status,dept_id,item_id,equipment_id,occurred_at,description) VALUES(?,?,?,?,'OPEN',?,?,?,?,?)",
      [no, p.title.trim(), p.type, p.severity, p.dept_id, p.item_id ?? null, p.equipment_id ?? null, date, p.description]);
    const id = lastId();
    logActivity(p.dept_id, '이슈 등록', 'issue', id, `${no} ${p.title}`, p.date);
    return { id, no };
  });
}
export function createTask(p: { title: string; dept_id: number | null; due_date?: string | null; priority?: string; source_type?: string; source_id?: number; note?: string; date?: string }) {
  return tx(() => {
    run("INSERT INTO tasks(title,dept_id,due_date,priority,status,source_type,source_id,note,created_at) VALUES(?,?,?,?,'TODO',?,?,?,?)",
      [p.title, p.dept_id, p.due_date ?? null, p.priority ?? '보통', p.source_type ?? null, p.source_id ?? null, p.note ?? null, p.date ?? today()]);
    return lastId();
  });
}
export function setTaskStatus(id: number, status: string, actorDept?: number | null) {
  tx(() => {
    run('UPDATE tasks SET status=?, done_at=? WHERE id=?', [status, status === 'DONE' ? today() : null, id]);
    const title = scalar<string>('SELECT title FROM tasks WHERE id=?', [id]);
    logActivity(actorDept ?? null, status === 'DONE' ? '할 일 완료' : '할 일 변경', 'task', id, title);
  });
}
export function addComment(targetType: string, targetId: number, deptId: number | null, body: string) {
  if (!body.trim()) return;
  tx(() => {
    run('INSERT INTO comments(target_type,target_id,dept_id,body,created_at) VALUES(?,?,?,?,?)', [targetType, targetId, deptId, body.trim(), new Date().toISOString()]);
    logActivity(deptId, '코멘트', targetType, targetId, body.trim().slice(0, 60));
  });
}
export function setIssueStatus(id: number, status: string, deptId?: number | null) {
  tx(() => {
    run('UPDATE issues SET status=?, resolved_at=? WHERE id=?', [status, status === 'RESOLVED' ? today() : null, id]);
    const no = scalar<string>('SELECT issue_no FROM issues WHERE id=?', [id]);
    logActivity(deptId ?? null, '이슈 상태 변경', 'issue', id, `${no} → ${status}`);
  });
}

// ---------- 문서 ----------
export function createDocument(p: { title: string; doc_type?: string; dept_id: number | null; content: string; file_name?: string; date?: string }) {
  return tx(() => {
    const date = p.date ?? today();
    const no = nextNo('DOC', 'documents', 'doc_no', date);
    run('INSERT INTO documents(doc_no,title,doc_type,dept_id,created_at,file_name,content) VALUES(?,?,?,?,?,?,?)',
      [no, p.title, p.doc_type ?? '일반', p.dept_id, date, p.file_name ?? null, p.content]);
    const id = lastId();
    logActivity(p.dept_id, '문서 등록', 'document', id, `${no} ${p.title}`, p.date);
    return { id, no };
  });
}
export function shareDocument(docId: number, deptId: number, relevance: number, reason: string, date?: string) {
  tx(() => {
    run(`INSERT INTO doc_shares(doc_id,dept_id,relevance,reason,status,shared_at) VALUES(?,?,?,?, 'SHARED', ?)
         ON CONFLICT(doc_id,dept_id) DO UPDATE SET relevance=excluded.relevance, reason=excluded.reason`,
      [docId, deptId, relevance, reason, date ?? today()]);
  });
}
export function unshareDocument(docId: number, deptId: number) {
  tx(() => run('DELETE FROM doc_shares WHERE doc_id=? AND dept_id=?', [docId, deptId]));
}
export function markDocShare(docId: number, deptId: number, status: 'READ' | 'ACK') {
  tx(() => {
    run('UPDATE doc_shares SET status=?, read_at=? WHERE doc_id=? AND dept_id=?', [status, today(), docId, deptId]);
    if (status === 'ACK') logActivity(deptId, '문서 확인', 'document', docId, `${scalar<string>('SELECT doc_no FROM documents WHERE id=?', [docId])} 확인 완료`);
  });
}
export function deleteDocument(docId: number) {
  tx(() => {
    run('DELETE FROM doc_shares WHERE doc_id=?', [docId]);
    run('DELETE FROM doc_links WHERE doc_id=?', [docId]);
    run("DELETE FROM comments WHERE target_type='document' AND target_id=?", [docId]);
    run('DELETE FROM documents WHERE id=?', [docId]);
  });
}
