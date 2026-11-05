import { all, get, scalar } from '../db/engine';
import { dateAdd, dayDiff, today } from './ops';

const r2 = (n: number) => Math.round(n * 100) / 100;

// ---------- 원가 ----------
/** Rolls material cost up the BOM; conversion cost is whatever the item's standard adds on top. */
export function materialCost(itemId: number, seen: Set<number> = new Set()): number {
  if (seen.has(itemId)) return 0;
  seen.add(itemId);
  const kids = all<any>('SELECT b.child_id, b.qty, b.scrap_rate, i.std_cost FROM bom b JOIN items i ON i.id=b.child_id WHERE b.parent_id=?', [itemId]);
  const total = kids.reduce((s, k) => {
    const sub = scalar<number>('SELECT COUNT(*) FROM bom WHERE parent_id=?', [k.child_id]);
    const unit = sub ? materialCost(k.child_id, new Set(seen)) : k.std_cost;
    return s + k.qty * (1 + k.scrap_rate) * unit;
  }, 0);
  return total;
}
export function costingTable() {
  return all<any>("SELECT * FROM items WHERE type='FG' ORDER BY code").map((i) => {
    const mat = materialCost(i.id);
    const conv = Math.max(0, i.std_cost - mat);
    const margin = i.price - i.std_cost;
    const shipped = scalar<number>('SELECT COALESCE(SUM(qty),0) FROM shipment_lines WHERE item_id=?', [i.id]) ?? 0;
    return { ...i, mat, conv, margin, marginRate: i.price ? margin / i.price : 0, shipped, profit: shipped * margin };
  });
}

// ---------- MRP ----------
export interface MrpRow {
  item_id: number; code: string; name: string; type: string; unit: string; gross: number; on_hand: number; on_order: number; safety: number;
  net: number; plan_qty: number; order_by: string; need_by: string; lead: number; moq: number; supplier_id: number | null; supplier: string | null; std_cost: number; urgent: boolean;
}
export function runMRP(horizonDays = 45, includeSafety = true): MrpRow[] {
  const horizon = dateAdd(today(), horizonDays);
  const items = all<any>('SELECT i.*, p.name AS supplier FROM items i LEFT JOIN partners p ON p.id=i.supplier_id');
  const bom = all<any>('SELECT parent_id, child_id, qty, scrap_rate FROM bom');
  const childrenOf = new Map<number, any[]>();
  bom.forEach((b) => childrenOf.set(b.parent_id, [...(childrenOf.get(b.parent_id) || []), b]));
  const stock = new Map(all<any>('SELECT item_id, SUM(qty) AS q FROM stock_moves GROUP BY item_id').map((r) => [r.item_id, r.q]));
  const onOrder = new Map(all<any>("SELECT l.item_id, SUM(l.qty-l.received_qty) AS q FROM po_lines l JOIN purchase_orders p ON p.id=l.po_id WHERE p.status IN ('ORDERED','PARTIAL') GROUP BY l.item_id").map((r) => [r.item_id, r.q]));
  const wip = new Map(all<any>("SELECT item_id, SUM(MAX(qty-good_qty,0)) AS q FROM work_orders WHERE status IN ('PLANNED','RELEASED','RUNNING','HOLD') GROUP BY item_id").map((r) => [r.item_id, r.q]));

  // Low-level coding: process each item only after all parents, so demand is complete.
  const level = new Map<number, number>();
  const visit = (id: number, l: number, path: Set<number>) => {
    if (path.has(id)) return;
    if ((level.get(id) ?? -1) < l) level.set(id, l);
    const next = new Set(path).add(id);
    (childrenOf.get(id) || []).forEach((c) => visit(c.child_id, l + 1, next));
  };
  items.forEach((i) => visit(i.id, 0, new Set()));

  const gross = new Map<number, number>();
  const needBy = new Map<number, string>();
  const add = (id: number, qty: number, by: string) => {
    gross.set(id, (gross.get(id) || 0) + qty);
    if (!needBy.has(id) || by < needBy.get(id)!) needBy.set(id, by);
  };
  all<any>(`SELECT l.item_id, SUM(l.qty-l.shipped_qty) AS q, MIN(s.due_date) AS due FROM so_lines l JOIN sales_orders s ON s.id=l.so_id
            WHERE s.status IN ('OPEN','PARTIAL') AND l.qty>l.shipped_qty AND s.due_date<=? GROUP BY l.item_id`, [horizon])
    .forEach((d) => add(d.item_id, d.q, d.due));
  // Components of released work still have to be consumed (backflushed on report).
  all<any>("SELECT item_id, MAX(qty-good_qty,0) AS q, planned_start FROM work_orders WHERE status IN ('PLANNED','RELEASED','RUNNING','HOLD')")
    .forEach((w) => (childrenOf.get(w.item_id) || []).forEach((c) => add(c.child_id, w.q * c.qty * (1 + c.scrap_rate), w.planned_start || today())));

  const rows: MrpRow[] = [];
  [...items].sort((a, b) => (level.get(a.id) ?? 0) - (level.get(b.id) ?? 0)).forEach((i) => {
    const g = gross.get(i.id) || 0;
    const oh = stock.get(i.id) || 0;
    const oo = i.type === 'RM' ? onOrder.get(i.id) || 0 : wip.get(i.id) || 0;
    const safety = includeSafety ? i.safety_stock : 0;
    const net = Math.max(0, g + safety - oh - oo);
    if (g <= 0 && net <= 0) return;
    const moq = i.moq || 1;
    const plan = net > 0 ? Math.ceil(net / moq) * moq : 0;
    const by = needBy.get(i.id) || horizon;
    const orderBy = dateAdd(by, -i.lead_time_days);
    if (plan > 0) (childrenOf.get(i.id) || []).forEach((c) => add(c.child_id, plan * c.qty * (1 + c.scrap_rate), orderBy));
    rows.push({ item_id: i.id, code: i.code, name: i.name, type: i.type, unit: i.unit, gross: r2(g), on_hand: r2(oh), on_order: r2(oo), safety, net: r2(net), plan_qty: r2(plan), order_by: orderBy, need_by: by, lead: i.lead_time_days, moq, supplier_id: i.supplier_id, supplier: i.supplier, std_cost: i.std_cost, urgent: plan > 0 && orderBy <= today() });
  });
  return rows;
}

// ---------- 재고 ----------
export function abcAnalysis(days = 90) {
  const from = dateAdd(today(), -days);
  const rows = all<any>(`SELECT s.item_id, s.code, s.name, s.type, s.unit, s.on_hand, s.safety_stock, s.std_cost, i.lead_time_days, i.moq,
      COALESCE((SELECT -SUM(m.qty) FROM stock_moves m WHERE m.item_id=s.item_id AND m.qty<0 AND m.date>=? AND m.type IN ('PROD_OUT','SHIP')),0) AS usage_qty
    FROM v_stock s JOIN items i ON i.id=s.item_id WHERE s.type IN ('RM','FG')`, [from]);
  const withVal = rows.map((r) => ({ ...r, usage_value: r.usage_qty * r.std_cost, stock_value: r.on_hand * r.std_cost, daily: r.usage_qty / days }));
  withVal.sort((a, b) => b.usage_value - a.usage_value);
  const total = withVal.reduce((s, r) => s + r.usage_value, 0) || 1;
  let cum = 0;
  return withVal.map((r) => {
    cum += r.usage_value;
    const share = cum / total;
    const cover = r.daily > 0 ? r.on_hand / r.daily : null;
    return { ...r, cum_share: share, abc: share <= 0.8 ? 'A' : share <= 0.95 ? 'B' : 'C', cover_days: cover };
  });
}
export function eoq(annualDemand: number, orderCost: number, unitCost: number, holdingRate: number) {
  const hold = unitCost * holdingRate;
  if (annualDemand <= 0 || hold <= 0 || orderCost <= 0) return 0;
  return Math.sqrt((2 * annualDemand * orderCost) / hold);
}
/** z for the service level, sigma of daily demand, lead time in days. */
export function safetyStock(z: number, sigmaDaily: number, leadDays: number) {
  return z * sigmaDaily * Math.sqrt(Math.max(leadDays, 0));
}
export function reorderPoint(dailyDemand: number, leadDays: number, ss: number) {
  return dailyDemand * leadDays + ss;
}
export function dailyUsageStats(itemId: number, days = 60) {
  const from = dateAdd(today(), -days);
  const rows = all<any>("SELECT date, -SUM(qty) AS q FROM stock_moves WHERE item_id=? AND qty<0 AND date>=? AND type IN ('PROD_OUT','SHIP') GROUP BY date", [itemId, from]);
  const total = rows.reduce((s, r) => s + r.q, 0);
  const mean = total / days;
  const variance = (rows.reduce((s, r) => s + (r.q - mean) ** 2, 0) + (days - rows.length) * mean ** 2) / Math.max(days - 1, 1);
  return { mean, sigma: Math.sqrt(variance) };
}

// ---------- 생산 ----------
export interface OeeRow { id: number; code: string; name: string; line: string; status: string; run: number; down: number; good: number; scrap: number; availability: number; performance: number; quality: number; oee: number; cycle: number }
export function oeeByEquipment(days = 30): OeeRow[] {
  const from = dateAdd(today(), -days);
  return all<any>(`SELECT e.id, e.code, e.name, e.line, e.status, e.ideal_cycle_sec AS cycle,
      COALESCE(SUM(p.run_min),0) AS run, COALESCE(SUM(p.down_min),0) AS down, COALESCE(SUM(p.good_qty),0) AS good, COALESCE(SUM(p.scrap_qty),0) AS scrap
    FROM equipment e LEFT JOIN prod_logs p ON p.equipment_id=e.id AND p.date>=? GROUP BY e.id ORDER BY e.code`, [from]).map((r) => calcOee(r));
}
export function calcOee(r: any): OeeRow {
  const planned = r.run + r.down;
  const total = r.good + r.scrap;
  const availability = planned ? r.run / planned : 0;
  const performance = r.run ? Math.min(1, (total * r.cycle) / (r.run * 60)) : 0;
  const quality = total ? r.good / total : 0;
  return { ...r, availability, performance, quality, oee: availability * performance * quality };
}
export function oeeTrend(days = 30, equipmentId?: number) {
  const from = dateAdd(today(), -days);
  const rows = all<any>(`SELECT p.date, SUM(p.run_min) AS run, SUM(p.down_min) AS down, SUM(p.good_qty) AS good, SUM(p.scrap_qty) AS scrap,
      SUM((p.good_qty+p.scrap_qty)*e.ideal_cycle_sec) AS ideal_sec
    FROM prod_logs p JOIN equipment e ON e.id=p.equipment_id WHERE p.date>=? ${equipmentId ? 'AND p.equipment_id=' + Number(equipmentId) : ''} GROUP BY p.date ORDER BY p.date`, [from]);
  return rows.map((r) => {
    const a = r.run + r.down ? r.run / (r.run + r.down) : 0;
    const p = r.run ? Math.min(1, r.ideal_sec / (r.run * 60)) : 0;
    const q = r.good + r.scrap ? r.good / (r.good + r.scrap) : 0;
    return { date: r.date, oee: a * p * q };
  });
}
export function maintStats(days = 90) {
  const from = dateAdd(today(), -days);
  return all<any>(`SELECT e.id, e.code, e.name, e.status, e.pm_interval_days, e.last_pm,
      (SELECT COUNT(*) FROM maint_events m WHERE m.equipment_id=e.id AND m.type='BM' AND m.date>=?) AS failures,
      (SELECT COALESCE(SUM(minutes),0) FROM maint_events m WHERE m.equipment_id=e.id AND m.type='BM' AND m.date>=?) AS down_min,
      (SELECT COALESCE(SUM(run_min),0) FROM prod_logs p WHERE p.equipment_id=e.id AND p.date>=?) AS run_min
    FROM equipment e ORDER BY e.code`, [from, from, from]).map((e) => {
    const nextPm = e.last_pm ? dateAdd(e.last_pm, e.pm_interval_days) : today();
    return { ...e, mtbf: e.failures ? e.run_min / 60 / e.failures : null, mttr: e.failures ? e.down_min / 60 / e.failures : null, next_pm: nextPm, pm_overdue: nextPm < today() };
  });
}

// ---------- 품질 ----------
export function defectPareto(days = 60) {
  const from = dateAdd(today(), -days);
  const rows = all<any>(`SELECT code, SUM(q) AS qty FROM (
      SELECT defect_code AS code, scrap_qty AS q FROM prod_logs WHERE date>=? AND defect_code IS NOT NULL AND scrap_qty>0
      UNION ALL SELECT defect_code AS code, defect_qty AS q FROM inspections WHERE date>=? AND defect_code IS NOT NULL AND defect_qty>0
    ) GROUP BY code ORDER BY qty DESC`, [from, from]);
  const total = rows.reduce((s, r) => s + r.qty, 0) || 1;
  let c = 0;
  return rows.map((r) => { c += r.qty; return { ...r, cum: c / total }; });
}
const A2 = 0.577, D4 = 2.114, D2 = 2.326;
export function spcAnalysis(itemId: number, charName: string, last = 30) {
  const rows = all<any>('SELECT date, subgroup, value, usl, lsl FROM spc_samples WHERE item_id=? AND char_name=? ORDER BY subgroup', [itemId, charName]);
  const groups = new Map<number, any[]>();
  rows.forEach((r) => groups.set(r.subgroup, [...(groups.get(r.subgroup) || []), r]));
  const sg = [...groups.entries()].slice(-last).map(([k, v]) => {
    const vals = v.map((x) => x.value);
    return { subgroup: k, date: v[0].date, mean: vals.reduce((s, x) => s + x, 0) / vals.length, range: Math.max(...vals) - Math.min(...vals), usl: v[0].usl, lsl: v[0].lsl };
  });
  if (!sg.length) return null;
  const xbar = sg.reduce((s, g) => s + g.mean, 0) / sg.length;
  const rbar = sg.reduce((s, g) => s + g.range, 0) / sg.length;
  const ucl = xbar + A2 * rbar, lcl = xbar - A2 * rbar;
  const sigma = rbar / D2;
  const usl = sg[0].usl, lsl = sg[0].lsl;
  const cp = sigma ? (usl - lsl) / (6 * sigma) : null;
  const cpk = sigma ? Math.min(usl - xbar, xbar - lsl) / (3 * sigma) : null;
  // Western Electric rules 1 (beyond limits) and 4 (8 in a row on one side)
  let run = 0, side = 0;
  const points = sg.map((g) => {
    const s = g.mean >= xbar ? 1 : -1;
    run = s === side ? run + 1 : 1;
    side = s;
    return { ...g, ooc: g.mean > ucl || g.mean < lcl, trend: run >= 8 };
  });
  return { points, xbar, rbar, ucl, lcl, uclR: D4 * rbar, cp, cpk, sigma, usl, lsl, oocCount: points.filter((p) => p.ooc).length, trendCount: points.filter((p) => p.trend).length };
}
export function supplierScores(days = 180) {
  const from = dateAdd(today(), -days);
  return all<any>("SELECT * FROM partners WHERE type='supplier' ORDER BY code").map((s) => {
    const pos = all<any>("SELECT due_date, received_at, status FROM purchase_orders WHERE supplier_id=? AND order_date>=?", [s.id, from]);
    const done = pos.filter((p) => p.received_at);
    const onTime = done.filter((p) => p.received_at <= p.due_date).length;
    const overdueOpen = pos.filter((p) => !p.received_at && p.due_date < today() && p.status !== 'CANCELLED').length;
    const base = done.length + overdueOpen;
    const q = get<any>(`SELECT COUNT(*) AS n, SUM(CASE WHEN ins.result='PASS' THEN 1 ELSE 0 END) AS pass
      FROM inspections ins JOIN items i ON i.id=ins.item_id WHERE ins.type='IQC' AND i.supplier_id=? AND ins.date>=?`, [s.id, from]);
    const spend = scalar<number>("SELECT COALESCE(SUM(amount),0) FROM invoices WHERE kind='AP' AND partner_id=? AND date>=?", [s.id, from]) ?? 0;
    const otd = base ? onTime / base : null;
    const pass = q?.n ? q.pass / q.n : null;
    const score = otd != null || pass != null ? ((otd ?? pass ?? 0) * 0.5 + (pass ?? otd ?? 0) * 0.5) * 100 : null;
    return { ...s, orders: pos.length, received: done.length, overdue: overdueOpen, otd, iqc: q?.n ?? 0, pass, spend, score, grade: score == null ? '-' : score >= 90 ? 'A' : score >= 80 ? 'B' : score >= 70 ? 'C' : 'D' };
  });
}

// ---------- 예측 ----------
export function weeklyDemand(itemId: number, weeks = 16) {
  const end = today();
  const start = dateAdd(end, -weeks * 7);
  const rows = all<any>('SELECT s.order_date AS d, SUM(l.qty) AS q FROM so_lines l JOIN sales_orders s ON s.id=l.so_id WHERE l.item_id=? AND s.order_date>? GROUP BY s.order_date', [itemId, start]);
  const buckets = Array.from({ length: weeks }, (_, i) => ({ week: dateAdd(start, (i + 1) * 7), qty: 0 }));
  rows.forEach((r) => {
    const idx = Math.min(weeks - 1, Math.max(0, Math.floor(dayDiff(r.d, start) / 7 - 1e-9)));
    buckets[idx].qty += r.q;
  });
  return buckets;
}
/** Holt's linear exponential smoothing with a one-step-ahead backtest (MAPE). */
export function holtForecast(series: number[], horizon = 6, alpha = 0.4, beta = 0.2) {
  if (series.length < 3) return { fitted: [], forecast: Array(horizon).fill(series.at(-1) ?? 0), mape: null as number | null };
  let level = series[0];
  let trend = series[1] - series[0];
  const fitted: number[] = [series[0]];
  let errSum = 0, errN = 0;
  for (let i = 1; i < series.length; i++) {
    const pred = level + trend;
    fitted.push(Math.max(0, pred));
    if (series[i] > 0) { errSum += Math.abs(series[i] - pred) / series[i]; errN++; }
    const prev = level;
    level = alpha * series[i] + (1 - alpha) * (level + trend);
    trend = beta * (level - prev) + (1 - beta) * trend;
  }
  const forecast = Array.from({ length: horizon }, (_, h) => Math.max(0, level + (h + 1) * trend));
  return { fitted, forecast, mape: errN ? errSum / errN : null };
}

// ---------- 회계 ----------
export function pnlByMonth(months = 6) {
  const rows = all<any>(`SELECT substr(j.date,1,7) AS month, a.type, l.account, SUM(l.credit-l.debit) AS amt
    FROM je_lines l JOIN journal_entries j ON j.id=l.je_id JOIN accounts a ON a.code=l.account
    WHERE a.type IN ('REV','COGS','EXP') GROUP BY month, l.account ORDER BY month`);
  const map = new Map<string, any>();
  rows.forEach((r) => {
    const m = map.get(r.month) || { month: r.month, revenue: 0, cogs: 0, opex: 0 };
    if (r.type === 'REV') m.revenue += r.amt;
    else if (r.type === 'COGS') m.cogs += -r.amt;
    else m.opex += -r.amt;
    map.set(r.month, m);
  });
  return [...map.values()].slice(-months).map((m) => ({ ...m, gross: m.revenue - m.cogs, profit: m.revenue - m.cogs - m.opex }));
}
export function accountBalances() {
  return all<any>(`SELECT a.code, a.name, a.type, COALESCE(SUM(l.debit),0) AS debit, COALESCE(SUM(l.credit),0) AS credit
    FROM accounts a LEFT JOIN je_lines l ON l.account=a.code GROUP BY a.code ORDER BY a.code`);
}
export function aging(kind: 'AR' | 'AP') {
  const t = today();
  const rows = all<any>('SELECT i.*, p.name AS partner FROM invoices i LEFT JOIN partners p ON p.id=i.partner_id WHERE kind=? AND amount-paid>0.5 ORDER BY due_date', [kind]);
  const buckets = [{ label: '미도래', amount: 0 }, { label: '1~30일', amount: 0 }, { label: '31~60일', amount: 0 }, { label: '61일+', amount: 0 }];
  rows.forEach((r) => {
    const late = dayDiff(t, r.due_date);
    r.late = late;
    r.open = r.amount - r.paid;
    buckets[late <= 0 ? 0 : late <= 30 ? 1 : late <= 60 ? 2 : 3].amount += r.open;
  });
  return { rows, buckets, total: buckets.reduce((s, b) => s + b.amount, 0) };
}

// ---------- 경영 KPI ----------
export function kpis() {
  const t = today();
  const from30 = dateAdd(t, -30);
  const from60 = dateAdd(t, -60);
  const revenue = (a: string, b: string) => scalar<number>("SELECT COALESCE(SUM(l.credit-l.debit),0) FROM je_lines l JOIN journal_entries j ON j.id=l.je_id WHERE l.account='4100' AND j.date>? AND j.date<=?", [a, b]) ?? 0;
  const rev30 = revenue(from30, t), revPrev = revenue(from60, from30);
  const prod = get<any>('SELECT COALESCE(SUM(good_qty),0) AS good, COALESCE(SUM(scrap_qty),0) AS scrap, COALESCE(SUM(run_min),0) AS run, COALESCE(SUM(down_min),0) AS down FROM prod_logs WHERE date>?', [from30])!;
  const defectRate = prod.good + prod.scrap ? prod.scrap / (prod.good + prod.scrap) : 0;
  const stockValue = scalar<number>('SELECT COALESCE(SUM(on_hand*std_cost),0) FROM v_stock') ?? 0;
  const belowSafety = scalar<number>("SELECT COUNT(*) FROM v_stock WHERE type='RM' AND on_hand < safety_stock") ?? 0;
  const lateOrders = scalar<number>("SELECT COUNT(*) FROM sales_orders WHERE status IN ('OPEN','PARTIAL') AND due_date<?", [t]) ?? 0;
  const openOrders = scalar<number>("SELECT COUNT(*) FROM sales_orders WHERE status IN ('OPEN','PARTIAL')") ?? 0;
  const openIssues = scalar<number>("SELECT COUNT(*) FROM issues WHERE status NOT IN ('RESOLVED','CLOSED')") ?? 0;
  const ship = get<any>(`SELECT COUNT(*) AS n, SUM(CASE WHEN sh.date<=so.due_date THEN 1 ELSE 0 END) AS ok FROM shipments sh JOIN sales_orders so ON so.id=sh.so_id WHERE sh.date>?`, [from60])!;
  const otd = ship.n ? ship.ok / ship.n : null;
  const eq = oeeByEquipment(30).filter((e) => e.run + e.down > 0);
  const oee = eq.length ? eq.reduce((s, e) => s + e.oee, 0) / eq.length : null;
  const arOverdue = aging('AR').rows.filter((r) => r.late > 0).reduce((s, r) => s + r.open, 0);
  return { rev30, revPrev, defectRate, stockValue, belowSafety, lateOrders, openOrders, openIssues, otd, oee, arOverdue, good30: prod.good, availability: prod.run + prod.down ? prod.run / (prod.run + prod.down) : null };
}

// ---------- 현장 진단 ----------
export interface Finding { level: '심각' | '주의' | '양호'; text: string; tool: string }
export interface AreaDiag { key: string; label: string; score: number; findings: Finding[]; hasData: boolean }
const clamp = (n: number) => Math.max(0, Math.min(100, Math.round(n)));
/** Scores each area from live data; every finding states the measured number and links the tool that addresses it. */
export function diagnose(): AreaDiag[] {
  const k = kpis();
  const rm = all<any>("SELECT s.*, i.supplier_id FROM v_stock s JOIN items i ON i.id=s.item_id WHERE s.type='RM'");
  const hasTx = (scalar<number>('SELECT COUNT(*) FROM prod_logs') ?? 0) > 0;
  const out: AreaDiag[] = [];

  const matFind: Finding[] = [];
  const belowRate = rm.length ? k.belowSafety / rm.length : 0;
  const urgent = runMRP(30).filter((r) => r.urgent && r.type === 'RM');
  if (k.belowSafety) matFind.push({ level: belowRate > 0.3 ? '심각' : '주의', text: `자재 ${rm.length}종 중 ${k.belowSafety}종이 안전재고 미달입니다`, tool: 'stockopt' });
  if (urgent.length) matFind.push({ level: urgent.length > 3 ? '심각' : '주의', text: `MRP 기준 오늘까지 발주해야 할 자재가 ${urgent.length}종입니다`, tool: 'mrp' });
  const sup = supplierScores();
  const badSup = sup.filter((s) => s.score != null && s.score < 80);
  if (badSup.length) matFind.push({ level: '주의', text: `평가 80점 미만 공급처: ${badSup.map((s) => s.name).join(', ')}`, tool: 'supplier' });
  out.push({ key: 'material', label: '자재·구매', score: clamp(100 - belowRate * 100 - urgent.length * 6 - badSup.length * 6), findings: matFind, hasData: hasTx });

  const prodFind: Finding[] = [];
  if (k.oee != null && k.oee < 0.65) prodFind.push({ level: k.oee < 0.5 ? '심각' : '주의', text: `평균 OEE가 ${(k.oee * 100).toFixed(1)}%입니다 (참고: 세계적 수준 85%)`, tool: 'oee' });
  const lateWo = scalar<number>("SELECT COUNT(*) FROM work_orders WHERE status NOT IN ('DONE') AND planned_end<?", [today()]) ?? 0;
  if (lateWo) prodFind.push({ level: lateWo > 3 ? '심각' : '주의', text: `계획 완료일이 지난 작업지시가 ${lateWo}건입니다`, tool: 'schedule' });
  out.push({ key: 'production', label: '생산', score: clamp((k.oee ?? 0.7) * 120 - lateWo * 4), findings: prodFind, hasData: hasTx });

  const invFind: Finding[] = [];
  const abc = abcAnalysis();
  const dead = abc.filter((a) => a.on_hand > 0 && a.usage_qty === 0);
  const over = abc.filter((a) => a.cover_days != null && a.cover_days > 60);
  if (dead.length) invFind.push({ level: '주의', text: `최근 90일 사용이 없는 재고가 ${dead.length}종입니다`, tool: 'inventory' });
  if (over.length) invFind.push({ level: '주의', text: `60일 넘게 쓸 수 있는 과잉 재고가 ${over.length}종입니다`, tool: 'stockopt' });
  out.push({ key: 'inventory', label: '재고', score: clamp(100 - dead.length * 7 - over.length * 5), findings: invFind, hasData: hasTx });

  const logFind: Finding[] = [];
  if (k.lateOrders) logFind.push({ level: k.lateOrders > 3 ? '심각' : '주의', text: `납기가 지난 미출하 수주가 ${k.lateOrders}건입니다`, tool: 'shipping' });
  if (k.otd != null && k.otd < 0.9) logFind.push({ level: k.otd < 0.75 ? '심각' : '주의', text: `최근 60일 납기 준수율이 ${(k.otd * 100).toFixed(1)}%입니다`, tool: 'sales' });
  out.push({ key: 'logistics', label: '물류·납기', score: clamp((k.otd ?? 0.9) * 100 - k.lateOrders * 4), findings: logFind, hasData: hasTx });

  const qaFind: Finding[] = [];
  if (k.defectRate > 0.02) qaFind.push({ level: k.defectRate > 0.05 ? '심각' : '주의', text: `최근 30일 공정 불량률이 ${(k.defectRate * 100).toFixed(2)}%입니다`, tool: 'inspection' });
  const spcSet = get<any>('SELECT item_id, char_name FROM spc_samples LIMIT 1');
  if (spcSet) {
    const s = spcAnalysis(spcSet.item_id, spcSet.char_name);
    if (s?.cpk != null && s.cpk < 1.33) qaFind.push({ level: s.cpk < 1 ? '심각' : '주의', text: `${spcSet.char_name} 공정능력 Cpk가 ${s.cpk.toFixed(2)}로 기준 1.33에 미달합니다`, tool: 'spc' });
  }
  out.push({ key: 'quality', label: '품질', score: clamp(100 - k.defectRate * 800 - qaFind.length * 5), findings: qaFind, hasData: hasTx });

  const mtFind: Finding[] = [];
  const ms = maintStats();
  const pmLate = ms.filter((m) => m.pm_overdue);
  if (pmLate.length) mtFind.push({ level: pmLate.length > 2 ? '심각' : '주의', text: `예방 보전 기한이 지난 설비: ${pmLate.map((m) => m.name).join(', ')}`, tool: 'maint' });
  const topFail = [...ms].sort((a, b) => b.failures - a.failures)[0];
  if (topFail?.failures >= 3) mtFind.push({ level: '주의', text: `${topFail.name}: 최근 90일 고장 ${topFail.failures}회`, tool: 'maint' });
  out.push({ key: 'maintenance', label: '설비', score: clamp(100 - pmLate.length * 12 - (topFail?.failures ?? 0) * 4), findings: mtFind, hasData: hasTx });

  const acFind: Finding[] = [];
  const pnl = pnlByMonth(3);
  const last = pnl.at(-2) ?? pnl.at(-1);
  if (k.arOverdue > 0) acFind.push({ level: k.arOverdue > k.rev30 * 0.3 ? '심각' : '주의', text: `연체 매출채권이 ${Math.round(k.arOverdue).toLocaleString()}원입니다`, tool: 'receivables' });
  if (last && last.profit < 0) acFind.push({ level: '심각', text: `${last.month} 영업손실 ${Math.round(-last.profit).toLocaleString()}원`, tool: 'pnl' });
  const lowMargin = costingTable().filter((c) => c.marginRate < 0.1);
  if (lowMargin.length) acFind.push({ level: '주의', text: `마진율 10% 미만 제품: ${lowMargin.map((c) => c.name).join(', ')}`, tool: 'costing' });
  out.push({ key: 'finance', label: '회계·원가', score: clamp(100 - (k.rev30 ? (k.arOverdue / k.rev30) * 40 : 0) - lowMargin.length * 8 - (last && last.profit < 0 ? 25 : 0)), findings: acFind, hasData: hasTx });

  return out;
}
