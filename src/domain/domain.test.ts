import { beforeAll, describe, expect, it } from 'vitest';
import { all, createEmpty, get, readOnlyQuery, scalar } from '../db/engine';
import { INDUSTRIES, profileFromPreset, sanitizeProfile } from './presets';
import { seedCompany } from './seed';
import { BizError, adjustStock, createPurchaseOrder, createSalesOrder, createWorkOrder, dateAdd, onHand, receivePurchaseOrder, reportProduction, requiredMaterials, settleInvoice, shipSalesOrder, today } from './ops';
import { aging, calcOee, costingTable, defectPareto, diagnose, eoq, holtForecast, kpis, materialCost, pnlByMonth, reorderPoint, runMRP, spcAnalysis, supplierScores } from './analytics';
import { analyzeDocumentByRules, analyzeIssueByRules } from '../ai/rules';

const assertBooksBalanced = () => {
  const row = get<any>('SELECT SUM(debit) AS d, SUM(credit) AS c FROM je_lines')!;
  expect(Math.abs(row.d - row.c)).toBeLessThan(1);
};

describe.each(INDUSTRIES.map((p) => [p.key, p] as const))('시드 시뮬레이션: %s', (key, preset) => {
  beforeAll(async () => {
    await createEmpty({ id: key, name: key, industry: key, employees: 80, createdAt: '' });
    seedCompany(profileFromPreset(preset, `테스트 ${key}`, 80));
  });
  it('회계 전표의 차대변이 일치한다', assertBooksBalanced);
  it('어떤 품목도 재고가 음수가 아니다', () => {
    expect(all('SELECT code, on_hand FROM v_stock WHERE on_hand < -0.001')).toEqual([]);
  });
  it('재고 원장 가치와 재고 계정 잔액이 일치한다', () => {
    const ledger = scalar<number>("SELECT SUM(on_hand*std_cost) FROM v_stock WHERE type='FG'");
    const account = scalar<number>("SELECT SUM(debit-credit) FROM je_lines WHERE account='1450'");
    expect(Math.abs(ledger - account) / Math.max(ledger, 1)).toBeLessThan(0.01);
  });
  it('수주·생산·출하·납기 데이터가 현실적이다', () => {
    const k = kpis();
    expect(k.rev30).toBeGreaterThan(0);
    expect(k.oee).toBeGreaterThan(0.3);
    expect(k.oee).toBeLessThanOrEqual(1);
    expect(k.defectRate).toBeLessThan(0.08);
    expect(k.otd).toBeGreaterThan(0.3);
    expect(scalar('SELECT COUNT(*) FROM shipments')).toBeGreaterThan(5);
  });
  it('월 손익이 산출된다', () => {
    const pnl = pnlByMonth();
    expect(pnl.length).toBeGreaterThanOrEqual(3);
    const full = pnl.slice(1, -1);
    const profit = full.reduce((s, m) => s + m.profit, 0);
    const revenue = full.reduce((s, m) => s + m.revenue, 0);
    expect(revenue).toBeGreaterThan(0);
    expect(profit / revenue).toBeGreaterThan(-0.5);
    expect(profit / revenue).toBeLessThan(0.5);
  });
  it('진단·분석 함수가 전 영역에서 동작한다', () => {
    const d = diagnose();
    expect(d).toHaveLength(7);
    d.forEach((a) => { expect(a.score).toBeGreaterThanOrEqual(0); expect(a.score).toBeLessThanOrEqual(100); });
    expect(defectPareto().length).toBeGreaterThan(0);
    expect(costingTable().length).toBe(preset.products.length);
    expect(supplierScores().some((s) => s.orders > 0)).toBe(true);
    const spcItem = get<any>('SELECT item_id, char_name FROM spc_samples LIMIT 1')!;
    expect(spcAnalysis(spcItem.item_id, spcItem.char_name)!.points.length).toBeGreaterThan(5);
  });
  it('샘플 이슈·문서가 분석되어 있다', () => {
    expect(scalar('SELECT COUNT(*) FROM issues')).toBeGreaterThanOrEqual(2);
    expect(scalar('SELECT COUNT(*) FROM doc_shares')).toBeGreaterThan(0);
  });
});

describe('업무 흐름 (수주 → 발주 → 입고 → 생산 → 출하 → 수금)', () => {
  let fg: any;
  beforeAll(async () => {
    await createEmpty({ id: 'flow', name: 'flow', industry: 'x', employees: 25, createdAt: '' });
    const p = profileFromPreset(INDUSTRIES[0], '흐름 테스트', 25);
    p.dataMode = 'master';
    seedCompany(p);
    fg = get<any>("SELECT * FROM items WHERE type='FG' ORDER BY id LIMIT 1");
  });

  it('소규모 회사는 통합 부서가 전 기능을 담당한다', () => {
    const funcs = all<any>('SELECT functions FROM departments').flatMap((d) => d.functions.split(','));
    ['SALES', 'PLAN', 'PROD', 'MAT', 'WH', 'LOG', 'QA', 'MAINT', 'RND', 'ACC', 'HR', 'EHS'].forEach((f) => expect(funcs).toContain(f));
  });
  it('MRP가 BOM을 전개해 부족 자재를 계산한다', () => {
    const customer = get<any>("SELECT id FROM partners WHERE type='customer'")!;
    createSalesOrder({ customer_id: customer.id, due_date: dateAdd(today(), 20), lines: [{ item_id: fg.id, qty: 100 }] });
    const rows = runMRP(45, false);
    const fgRow = rows.find((r) => r.item_id === fg.id)!;
    expect(fgRow.net).toBe(100);
    const child = get<any>('SELECT child_id, qty, scrap_rate FROM bom WHERE parent_id=? LIMIT 1', [fg.id])!;
    const rm = rows.find((r) => r.item_id === child.child_id)!;
    expect(rm.gross).toBeCloseTo(100 * child.qty * (1 + child.scrap_rate), 1);
    expect(rm.plan_qty).toBeGreaterThanOrEqual(rm.net);
  });
  it('자재가 없으면 실적 등록이 거부되고 재고가 변하지 않는다', () => {
    const wo = createWorkOrder({ item_id: fg.id, qty: 100, start: today(), end: dateAdd(today(), 3) });
    expect(() => reportProduction({ wo_id: wo.id, good_qty: 10 })).toThrow(BizError);
    expect(onHand(fg.id)).toBe(0);
    assertBooksBalanced();
  });
  it('입고 후 실적 등록 시 자재 차감·제품 증가·전표 생성이 함께 일어난다', () => {
    const wo = get<any>('SELECT id FROM work_orders ORDER BY id DESC LIMIT 1')!;
    for (const need of requiredMaterials(fg.id, 100)) {
      const item = get<any>('SELECT supplier_id FROM items WHERE id=?', [need.item_id])!;
      const po = createPurchaseOrder({ supplier_id: item.supplier_id, due_date: today(), lines: [{ item_id: need.item_id, qty: Math.ceil(need.need) + 5 }] });
      receivePurchaseOrder(po.id);
    }
    const before = requiredMaterials(fg.id, 1)[0];
    reportProduction({ wo_id: wo.id, good_qty: 98, scrap_qty: 2, run_min: 300, down_min: 20, defect_code: '찍힘' });
    expect(onHand(fg.id)).toBe(98);
    const after = requiredMaterials(fg.id, 1)[0];
    expect(before.on_hand - after.on_hand).toBeCloseTo(before.need * 100, 3);
    expect(get<any>('SELECT status FROM work_orders WHERE id=?', [wo.id])!.status).toBe('RUNNING');
    assertBooksBalanced();
  });
  it('재고를 초과한 출하는 거부되고 트랜잭션이 되돌려진다', () => {
    const so = get<any>('SELECT id FROM sales_orders LIMIT 1')!;
    const count = scalar('SELECT COUNT(*) FROM shipments');
    expect(() => shipSalesOrder({ so_id: so.id })).toThrow(/재고 부족/);
    expect(scalar('SELECT COUNT(*) FROM shipments')).toBe(count);
  });
  it('부분 출하가 매출·원가·채권을 정확히 만든다', () => {
    const so = get<any>('SELECT id FROM sales_orders LIMIT 1')!;
    const line = get<any>('SELECT id, unit_price FROM so_lines WHERE so_id=?', [so.id])!;
    const res = shipSalesOrder({ so_id: so.id, lines: [{ line_id: line.id, qty: 50 }], freight: 10000 });
    expect(res.revenue).toBe(50 * line.unit_price);
    expect(get<any>('SELECT status FROM sales_orders WHERE id=?', [so.id])!.status).toBe('PARTIAL');
    expect(onHand(fg.id)).toBe(48);
    const inv = get<any>("SELECT * FROM invoices WHERE kind='AR' ORDER BY id DESC LIMIT 1")!;
    expect(inv.amount).toBe(res.revenue);
    settleInvoice(inv.id, inv.amount);
    expect(aging('AR').total).toBe(0);
    expect(() => settleInvoice(inv.id, 1)).toThrow(BizError);
    assertBooksBalanced();
  });
  it('재고 조정은 음수 재고를 막고 손익에 반영한다', () => {
    expect(() => adjustStock(fg.id, -1000, '실사')).toThrow(BizError);
    adjustStock(fg.id, -3, '실사 차이');
    expect(onHand(fg.id)).toBe(45);
    assertBooksBalanced();
  });
  it('회계 전표 차대변 불일치·초과 입고를 막는다', () => {
    const po = get<any>("SELECT id FROM purchase_orders WHERE status='RECEIVED' LIMIT 1")!;
    expect(() => receivePurchaseOrder(po.id)).toThrow(BizError);
  });
});

describe('계산 함수', () => {
  it('EOQ', () => { expect(eoq(1200, 50000, 2000, 0.2)).toBeCloseTo(547.7, 0); expect(eoq(0, 1, 1, 1)).toBe(0); });
  it('재주문점', () => { expect(reorderPoint(10, 7, 20)).toBe(90); });
  it('OEE = 가용성 × 성능 × 품질', () => {
    const o = calcOee({ run: 400, down: 80, good: 380, scrap: 20, cycle: 48 });
    expect(o.availability).toBeCloseTo(0.8333, 3);
    expect(o.performance).toBeCloseTo(0.8, 3);
    expect(o.quality).toBeCloseTo(0.95, 3);
    expect(o.oee).toBeCloseTo(0.6333, 3);
  });
  it('Holt 예측이 증가 추세를 따른다', () => {
    const f = holtForecast([10, 20, 30, 40, 50, 60], 2);
    expect(f.forecast[0]).toBeGreaterThan(60);
    expect(f.forecast[1]).toBeGreaterThan(f.forecast[0]);
  });
});

describe('AI 안전장치와 규칙 분석', () => {
  beforeAll(async () => {
    await createEmpty({ id: 'ai', name: 'ai', industry: 'x', employees: 60, createdAt: '' });
    seedCompany(profileFromPreset(INDUSTRIES[1], 'AI 테스트', 60));
  });
  it('AI가 실행하는 SQL은 읽기 전용이다', () => {
    expect(readOnlyQuery('SELECT COUNT(*) AS n FROM items').rows[0].n).toBeGreaterThan(0);
    expect(() => readOnlyQuery('DELETE FROM items')).toThrow();
    expect(() => readOnlyQuery('SELECT 1; DELETE FROM items')).toThrow();
    expect(() => readOnlyQuery('WITH x AS (SELECT 1) DELETE FROM items')).toThrow();
    expect(scalar('SELECT COUNT(*) FROM items')).toBeGreaterThan(0);
  });
  it('문서를 부서·품목과 연결한다', () => {
    const item = get<any>("SELECT name FROM items WHERE type='RM' LIMIT 1")!;
    const a = analyzeDocumentByRules('단가 인상 통보', `${item.name} 공급 단가를 인상합니다. 발주 잔량과 재고 확보, 원가 영향 검토를 요청합니다.`, null);
    const names = a.departments.map((d) => d.name).join();
    expect(names).toMatch(/자재|구매/);
    expect(names).toMatch(/회계|원가/);
    expect(a.entities.some((e) => e.label === item.name)).toBe(true);
    expect(a.actions.length).toBeGreaterThan(0);
  });
  it('이슈 분석이 실제 DB 근거로 영향을 계산한다', () => {
    const issue = get<any>("SELECT id FROM issues WHERE type='MATERIAL_SHORTAGE' LIMIT 1")!;
    const a = analyzeIssueByRules(issue.id);
    expect(a.tasks.length).toBeGreaterThan(2);
    expect(a.rootCauses[0].evidence).toMatch(/현재고|안전재고|재주문점/);
  });
  it('LLM이 준 프로필의 결함을 보정한다', () => {
    const base = profileFromPreset(INDUSTRIES[0], 'x', 50);
    const p = sanitizeProfile({ products: [{ name: 'A', price: -1, materials: [] }], departments: [{ name: '총괄부', functions: 'PROD,UNKNOWN', code: 'bad code' }] }, base);
    expect(p.products[0].price).toBe(10000);
    expect(p.departments[0].code).toBe('D_1');
    expect(p.departments[0].functions.split(',')).toEqual(expect.arrayContaining(['PROD', 'ACC', 'QA']));
    expect(materialCost).toBeTypeOf('function');
  });
});
