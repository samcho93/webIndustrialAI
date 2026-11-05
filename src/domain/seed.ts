import { all, get, lastId, run, scalar, setMeta, tx } from '../db/engine';
import { ACCOUNTS } from '../db/schema';
import { analyzeDocumentByRules, applyDocAnalysis, analyzeIssueByRules, saveIssueAnalysis } from '../ai/rules';
import type { CompanyProfile } from './presets';
import {
  addInspection, createDocument, createIssue, createPurchaseOrder, createSalesOrder, createTask, createWorkOrder, dateAdd, deptFor, journal,
  logMaintenance, onHand, receivePurchaseOrder, reportProduction, requiredMaterials, settleInvoice, shipSalesOrder, today,
} from './ops';

function rngFrom(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const SURNAMES = '김이박최정강조윤장임한오서신권황안송류전'.split('');
const GIVEN = '민준 서연 도윤 하은 시우 지민 주원 수빈 예준 지우 현우 유진 건우 은서 태민 나연 재현 소율 승호 다은 영수 미경 성진 혜진 동현 수정'.split(' ');
const POSITIONS = ['사원', '사원', '사원', '주임', '주임', '대리', '과장'];

function niceRound(n: number) {
  if (n <= 0) return 1;
  const mag = 10 ** Math.floor(Math.log10(n));
  return Math.max(1, Math.round(n / (mag / 2)) * (mag / 2));
}

export interface BuildProgress { (label: string, pct: number): void }

/** Builds master data and, in sample mode, simulates about 120 days of operations through the same
 *  business functions the UI uses, so ledgers, invoices and journals stay consistent by construction. */
export function seedCompany(profile: CompanyProfile, progress: BuildProgress = () => {}) {
  const rand = rngFrom(hash(profile.name) + profile.employees);
  const pick = <T,>(xs: T[]) => xs[Math.floor(rand() * xs.length)];
  const between = (a: number, b: number) => a + rand() * (b - a);
  const start = dateAdd(today(), -120);

  const master = tx(() => {
    progress('부서와 직원 생성', 5);
    for (const [c, n, t] of ACCOUNTS) run('INSERT OR IGNORE INTO accounts(code,name,type) VALUES(?,?,?)', [c, n, t]);
    const deptIds: number[] = [];
    profile.departments.forEach((d) => {
      run('INSERT INTO departments(code,name,functions,headcount,description) VALUES(?,?,?,?,?)', [d.code, d.name, d.functions, d.headcount, d.description ?? '']);
      const id = lastId();
      deptIds.push(id);
      for (let i = 0; i < d.headcount; i++) {
        const isHead = i === 0;
        const isProd = d.functions.split(',').includes('PROD');
        run('INSERT INTO employees(emp_no,name,dept_id,position,shift,hire_date) VALUES(?,?,?,?,?,?)', [
          `E${String(scalar<number>('SELECT COUNT(*)+1 FROM employees')).padStart(4, '0')}`,
          pick(SURNAMES) + pick(GIVEN), id, isHead ? (d.headcount > 5 ? '부서장' : '팀장') : pick(POSITIONS),
          isProd && i % 3 === 2 ? '야간' : '주간', dateAdd(today(), -Math.floor(between(120, 4000))),
        ]);
      }
    });

    progress('거래처 생성', 10);
    const supplierIds = profile.suppliers.map((name, i) => {
      run("INSERT INTO partners(code,name,type,contact,terms_days) VALUES(?,?,'supplier',?,?)", [`S${String(i + 1).padStart(3, '0')}`, name, `02-555-${1000 + i}`, 30 + (i % 2) * 15]);
      return lastId();
    });
    const customerIds = profile.customers.map((name, i) => {
      run("INSERT INTO partners(code,name,type,contact,terms_days) VALUES(?,?,'customer',?,?)", [`C${String(i + 1).padStart(3, '0')}`, name, `031-777-${2000 + i}`, 30 + (i % 3) * 15]);
      return lastId();
    });

    progress('품목과 BOM 생성', 15);
    const monthlyRevenue = profile.products.reduce((s, p) => s + p.price * p.monthly, 0);
    const labor = profile.employees * 3_600_000;
    const matTotal = profile.products.reduce((s, p) => s + p.monthly * p.materials.reduce((x, m) => x + m.perUnit * 1.02 * m.price, 0), 0);
    const overhead = Math.max(monthlyRevenue * 0.05, monthlyRevenue * 0.92 - labor - matTotal);
    const convRate = monthlyRevenue ? (labor + overhead) / monthlyRevenue : 0.3;

    const usage = new Map<string, number>();
    profile.products.forEach((p) => p.materials.forEach((m) => usage.set(m.name, (usage.get(m.name) || 0) + (p.monthly / 25) * m.perUnit)));
    const rmIds = new Map<string, number>();
    let rmNo = 0;
    const fgIds: number[] = [];
    const wipOf = new Map<number, number>();
    profile.products.forEach((p, pi) => {
      p.materials.forEach((mat) => {
        if (rmIds.has(mat.name)) return;
        const daily = usage.get(mat.name)!;
        rmNo++;
        run("INSERT INTO items(code,name,type,unit,std_cost,safety_stock,lead_time_days,moq,supplier_id,location) VALUES(?,?,'RM',?,?,?,?,?,?,?)",
          [`RM-${String(rmNo).padStart(3, '0')}`, mat.name, mat.unit, mat.price, Math.ceil(daily * 5), mat.lead, niceRound(daily * 5),
            supplierIds[rmNo % supplierIds.length] ?? null, `R-${String.fromCharCode(65 + (rmNo % 4))}${1 + (rmNo % 6)}`]);
        rmIds.set(mat.name, lastId());
      });
      const matCost = p.materials.reduce((x, m) => x + m.perUnit * 1.02 * m.price, 0);
      const std = Math.round(matCost + p.price * convRate);
      run("INSERT INTO items(code,name,type,unit,std_cost,price,safety_stock,lead_time_days,moq,location,monthly_demand) VALUES(?,?,'FG','EA',?,?,?,?,1,?,?)",
        [`FG-${String(pi + 1).padStart(3, '0')}`, p.name, std, p.price, Math.ceil((p.monthly / 25) * 3), 3, `F-${pi + 1}`, p.monthly]);
      const fg = lastId();
      fgIds.push(fg);
      const subIdx = new Set(p.sub?.materials ?? []);
      if (p.sub) {
        const subMat = p.sub.materials.reduce((x, i) => x + p.materials[i].perUnit * 1.02 * p.materials[i].price, 0);
        run("INSERT INTO items(code,name,type,unit,std_cost,safety_stock,lead_time_days,moq,location) VALUES(?,?,'WIP','EA',?,?,2,1,?)",
          [`WP-${String(pi + 1).padStart(3, '0')}`, p.sub.name, Math.round(subMat * 1.05), 0, `W-${pi + 1}`]);
        const wip = lastId();
        wipOf.set(fg, wip);
        run('INSERT INTO bom(parent_id,child_id,qty,scrap_rate) VALUES(?,?,1,0)', [fg, wip]);
        p.sub.materials.forEach((i) => run('INSERT OR REPLACE INTO bom(parent_id,child_id,qty,scrap_rate) VALUES(?,?,?,0.02)', [wip, rmIds.get(p.materials[i].name), p.materials[i].perUnit]));
      }
      p.materials.forEach((mat, i) => {
        if (!subIdx.has(i)) run('INSERT OR REPLACE INTO bom(parent_id,child_id,qty,scrap_rate) VALUES(?,?,?,0.02)', [fg, rmIds.get(mat.name), mat.perUnit]);
      });
    });

    progress('설비 생성', 20);
    const eqIds = profile.equipment.map((e, i) => {
      run("INSERT INTO equipment(code,name,line,ideal_cycle_sec,status,pm_interval_days,last_pm) VALUES(?,?,?,60,'RUN',?,?)",
        [`EQ-${String(i + 1).padStart(2, '0')}`, e.name, e.line, 30 + (i % 3) * 15, profile.dataMode === 'sample' ? start : today()]);
      return lastId();
    });
    // Each product runs on its share of equipment; cycle times are set so capacity slightly exceeds demand.
    const eqFor = new Map<number, number[]>();
    fgIds.forEach((f) => eqFor.set(f, []));
    eqIds.forEach((id, i) => eqFor.get(fgIds[i % fgIds.length])!.push(id));
    fgIds.forEach((f, i) => {
      if (!eqFor.get(f)!.length) eqFor.get(f)!.push(eqIds[i % eqIds.length]);
      const list = eqFor.get(f)!;
      // A sub-assembly occupies the same equipment, so each unit needs two operations.
      const ops = profile.products[i].sub ? 2 : 1;
      const perEqDaily = Math.max((profile.products[i].monthly * ops) / 25 / list.length, 0.04);
      const cycle = Math.max(0.5, Math.round(((28800 * 0.82) / (perEqDaily * 1.18)) * 10) / 10);
      list.forEach((id) => run('UPDATE equipment SET ideal_cycle_sec=? WHERE id=?', [cycle, id]));
    });

    setMeta('profile', JSON.stringify(profile));
    return { deptIds, supplierIds, customerIds, fgIds, eqFor, wipOf, eqIds, labor, overhead };
  });

  if (profile.dataMode === 'master') {
    progress('완료', 100);
    return;
  }

  // ---------- simulation ----------
  tx(() => {
    progress('기초 재고와 자본 입력', 25);
    const openBal = (itemId: number, qty: number, cost: number, acc: string) => {
      if (qty <= 0) return;
      run("INSERT INTO stock_moves(date,item_id,qty,type,note) VALUES(?,?,?,'OPEN','기초 재고')", [start, itemId, qty]);
      journal(start, '기초 재고', 'item', itemId, [[acc, qty * cost, 0], ['3000', 0, qty * cost]]);
    };
    const dailyUse = new Map<number, number>();
    profile.products.forEach((p) => p.materials.forEach((m) => {
      const id = scalar<number>('SELECT id FROM items WHERE name=? AND type=?', [m.name, 'RM']);
      dailyUse.set(id, (dailyUse.get(id) || 0) + (p.monthly / 25) * m.perUnit * 1.02);
    }));
    all<any>("SELECT * FROM items WHERE type='RM'").forEach((i) => openBal(i.id, Math.ceil((dailyUse.get(i.id) || 0) * Math.max(22, i.lead_time_days + 10)), i.std_cost, '1400'));
    all<any>("SELECT * FROM items WHERE type='FG'").forEach((i) => openBal(i.id, Math.ceil((i.monthly_demand / 25) * 4), i.std_cost, '1450'));
    const revenue = profile.products.reduce((s, p) => s + p.price * p.monthly, 0);
    journal(start, '자본금 납입', null, null, [['1010', revenue * 2.5, 0], ['3000', 0, revenue * 2.5]]);

    const fgItems = all<any>("SELECT * FROM items WHERE type='FG' ORDER BY id");
    const rmItems = all<any>("SELECT * FROM items WHERE type='RM' ORDER BY id");
    const defects = profile.defects;
    const inspectors = all<any>("SELECT e.id FROM employees e JOIN departments d ON d.id=e.dept_id WHERE ','||d.functions||',' LIKE '%,QA,%'").map((x) => x.id);
    const operators = all<any>("SELECT e.id FROM employees e JOIN departments d ON d.id=e.dept_id WHERE ','||d.functions||',' LIKE '%,PROD,%'").map((x) => x.id);
    const carriers = ['자사 차량', '한길물류', '대한통운 화물', '익일특송'];

    const supplierRisk = new Map(master.supplierIds.map((id, i) => [id, i === 1 ? 'late' : i === 2 ? 'quality' : 'good']));
    const poReceiveAt = new Map<number, string>();
    let subgroup = 0;
    const spcItem = fgItems[0];
    const spc = profile.spc;

    const lastDay = 120;
    for (let n = 0; n <= lastDay; n++) {
      const date = dateAdd(start, n);
      const dow = new Date(date + 'T00:00:00Z').getUTCDay();
      if (n % 12 === 0) progress(`운영 이력 시뮬레이션 ${date}`, 25 + Math.round((n / lastDay) * 65));
      const isFirst = date.endsWith('-01') || n === 0;
      if (isFirst) {
        // The first simulated month is partial, so its fixed costs are prorated.
        const share = n === 0 ? Math.max(1, 31 - Number(date.slice(8))) / 30 : 1;
        journal(date, '월 급여', null, null, [['5100', master.labor * share, 0], ['1010', 0, master.labor * share]]);
        journal(date, '월 제조경비(전력·외주·감가 등)', null, null, [['5200', master.overhead * share, 0], ['1010', 0, master.overhead * share]]);
      }
      if (dow === 0) continue;

      // 수주
      fgItems.forEach((fg) => {
        const expectPerDay = fg.monthly_demand / 25;
        const orderProb = expectPerDay >= 1 ? 0.4 : Math.min(0.5, expectPerDay * 1.2);
        if (rand() < orderProb) {
          const qty = expectPerDay >= 1 ? niceRound((expectPerDay / 0.4) * between(0.7, 1.3)) : Math.max(1, Math.round(between(1, 2)));
          createSalesOrder({ customer_id: pick(master.customerIds), due_date: dateAdd(date, Math.floor(between(9, 21))), lines: [{ item_id: fg.id, qty }], date });
        }
      });

      // 생산 계획 (월요일과 시작일)
      if (dow === 1 || n === 0) {
        fgItems.forEach((fg) => {
          const open = scalar<number>("SELECT COALESCE(SUM(l.qty-l.shipped_qty),0) FROM so_lines l JOIN sales_orders s ON s.id=l.so_id WHERE l.item_id=? AND s.status IN ('OPEN','PARTIAL') AND s.due_date<=?", [fg.id, dateAdd(date, 21)]);
          const wip = scalar<number>("SELECT COALESCE(SUM(MAX(qty-good_qty,0)),0) FROM work_orders WHERE item_id=? AND status IN ('PLANNED','RUNNING')", [fg.id]);
          const need = Math.ceil(open + fg.safety_stock - onHand(fg.id) - wip);
          if (need <= 0) return;
          const eqs = master.eqFor.get(fg.id)!;
          const each = Math.ceil(need / eqs.length);
          const sub = master.wipOf.get(fg.id);
          eqs.forEach((eq) => {
            const cycle = scalar<number>('SELECT ideal_cycle_sec FROM equipment WHERE id=?', [eq]);
            const span = Math.max(1, Math.ceil((each * cycle) / (28800 * 0.8)));
            if (sub) createWorkOrder({ item_id: sub, qty: each, equipment_id: eq, start: date, end: dateAdd(date, span), date });
            createWorkOrder({ item_id: fg.id, qty: each, equipment_id: eq, start: date, end: dateAdd(date, span + 1), date });
          });
        });
      }

      // 생산 실적
      master.eqIds.forEach((eq, idx) => {
        const e = get<any>('SELECT * FROM equipment WHERE id=?', [eq]);
        let breakdownMin = 0;
        const failProb = idx === master.eqIds.length - 2 ? 0.06 : 0.015;
        if (rand() < failProb) {
          breakdownMin = Math.round(between(40, 220));
          const cause = pick(['베어링 마모', '센서 오작동', '유압 누유', '모터 과열', '벨트 파손', '제어반 통신 오류']);
          logMaintenance({ equipment_id: eq, type: 'BM', minutes: breakdownMin, cause, action: '부품 교체 후 시운전', cost: Math.round(between(80000, 900000)), date });
        }
        const pmDue = e.last_pm && dateAdd(e.last_pm, e.pm_interval_days) <= date;
        const skipPm = idx === 0 && n > lastDay - 40;
        if (pmDue && !skipPm) logMaintenance({ equipment_id: eq, type: 'PM', minutes: 60, cause: '정기 점검', action: '윤활·체결 점검', cost: Math.round(between(30000, 150000)), date });
        const wo = get<any>("SELECT * FROM work_orders WHERE equipment_id=? AND status IN ('PLANNED','RUNNING') AND planned_start<=? ORDER BY planned_start, id LIMIT 1", [eq, date]);
        if (!wo) return;
        const down = breakdownMin + Math.round(between(5, 40));
        const perf = between(0.76, 0.94);
        const available = Math.max(0, 480 - down);
        const capacity = (available * 60 * perf) / e.ideal_cycle_sec;
        const remaining = wo.qty - wo.good_qty;
        let total = capacity >= 1 ? Math.min(Math.floor(capacity), Math.ceil(remaining * 1.01)) : rand() < capacity ? 1 : 0;
        if (total <= 0) return;
        const rate = between(0.003, 0.028) + (idx === 1 ? 0.012 : 0);
        const scrap = total >= 20 ? Math.round(total * rate) : rand() < rate * 4 ? 1 : 0;
        const good = Math.max(0, total - scrap);
        if (requiredMaterials(wo.item_id, total).some((m) => m.short > 1e-6)) return; // 결품: 오늘은 생산 불가
        const run_min = Math.min(available, Math.ceil((total * e.ideal_cycle_sec) / 60 / perf));
        reportProduction({ wo_id: wo.id, good_qty: good, scrap_qty: scrap, run_min, down_min: down, defect_code: scrap ? pick(defects) : null, operator_id: operators.length ? pick(operators) : null, shift: pick(['주간', '주간', '야간']), date });
      });

      // 품질: 공정 검사와 SPC
      fgItems.forEach((fg) => {
        if (rand() < 0.5) {
          const defect = rand() < 0.1 ? 1 + Math.floor(rand() * 2) : 0;
          addInspection({ type: 'PQC', item_id: fg.id, sample_qty: 30, defect_qty: defect, defect_code: defect ? pick(defects) : null, inspector_id: inspectors.length ? pick(inspectors) : null, date });
        }
      });
      subgroup++;
      const drift = n > lastDay - 15 ? spc.tol * 0.38 : 0;
      for (let i = 0; i < 5; i++) {
        const noise = (rand() + rand() + rand() + rand() + rand() + rand() - 3) * (spc.tol / 3.6);
        run('INSERT INTO spc_samples(item_id,char_name,date,subgroup,value,usl,lsl) VALUES(?,?,?,?,?,?,?)', [spcItem.id, spc.name, date, subgroup, +(spc.target + drift + noise).toFixed(4), spc.target + spc.tol, spc.target - spc.tol]);
      }

      // 발주 (재주문점)
      if (n % 3 === 0) {
        const bySupplier = new Map<number, any[]>();
        rmItems.forEach((rm) => {
          const daily = dailyUse.get(rm.id) || 0;
          const pos = onHand(rm.id) + (scalar<number>("SELECT COALESCE(SUM(l.qty-l.received_qty),0) FROM po_lines l JOIN purchase_orders p ON p.id=l.po_id WHERE l.item_id=? AND p.status IN ('ORDERED','PARTIAL')", [rm.id]) ?? 0);
          // 일부 자재는 최근 발주를 놓친 상태로 두어 실제 결품 위험을 재현한다.
          const missed = rm.id === rmItems[0].id && n > lastDay - 34;
          if (!missed && pos < daily * (rm.lead_time_days + 4) + rm.safety_stock) {
            const qty = Math.ceil(Math.max(rm.moq, daily * 30) / rm.moq) * rm.moq;
            bySupplier.set(rm.supplier_id, [...(bySupplier.get(rm.supplier_id) || []), { rm, qty }]);
          }
        });
        bySupplier.forEach((list, supplier) => {
          const lead = Math.max(...list.map((x) => x.rm.lead_time_days));
          const due = dateAdd(date, lead);
          const po = createPurchaseOrder({ supplier_id: supplier, due_date: due, date, lines: list.map((x) => ({ item_id: x.rm.id, qty: x.qty })) });
          const risk = supplierRisk.get(supplier);
          const delay = risk === 'late' ? Math.floor(between(0, 7)) : Math.floor(between(-1, 2));
          poReceiveAt.set(po.id, dateAdd(due, delay));
        });
      }

      // 입고
      all<any>("SELECT id, supplier_id FROM purchase_orders WHERE status='ORDERED'").forEach((po) => {
        if ((poReceiveAt.get(po.id) ?? '9999') > date) return;
        receivePurchaseOrder(po.id, undefined, date);
        const risk = supplierRisk.get(po.supplier_id);
        all<any>('SELECT item_id FROM po_lines WHERE po_id=?', [po.id]).forEach((l) => {
          const fail = rand() < (risk === 'quality' ? 0.22 : 0.03);
          addInspection({ type: 'IQC', item_id: l.item_id, sample_qty: 20, defect_qty: fail ? 2 : 0, defect_code: fail ? pick(defects) : null, ref_type: 'purchase_order', ref_id: po.id, inspector_id: inspectors.length ? pick(inspectors) : null, date });
        });
      });

      // 출하
      all<any>("SELECT * FROM sales_orders WHERE status='OPEN' AND due_date<=? ORDER BY due_date", [dateAdd(date, 4)]).forEach((so) => {
        const lines = all<any>('SELECT * FROM so_lines WHERE so_id=?', [so.id]);
        if (!lines.every((l) => onHand(l.item_id) >= l.qty - l.shipped_qty)) return;
        const value = lines.reduce((s, l) => s + (l.qty - l.shipped_qty) * l.unit_price, 0);
        const sh = shipSalesOrder({ so_id: so.id, carrier: pick(carriers), vehicle: `${80 + Math.floor(rand() * 19)}바 ${1000 + Math.floor(rand() * 8999)}`, freight: Math.round(value * 0.008), date, delivered: n < lastDay - 2 });
        addInspection({ type: 'OQC', item_id: lines[0].item_id, sample_qty: 13, defect_qty: 0, result: 'PASS', ref_type: 'shipment', ref_id: sh.id, inspector_id: inspectors.length ? pick(inspectors) : null, date });
      });

      // 수금 / 지급
      all<any>('SELECT * FROM invoices WHERE amount-paid>0.5 AND due_date<=?', [date]).forEach((inv) => {
        const prob = inv.kind === 'AP' ? 0.5 : inv.partner_id === master.customerIds[0] ? 0.05 : 0.25;
        if (rand() < prob) settleInvoice(inv.id, inv.amount - inv.paid, date);
      });
    }
    run('DELETE FROM activity_log WHERE ts < ?', [dateAdd(today(), -21)]);
  });

  progress('이슈와 문서 샘플 작성', 92);
  seedCollaboration(profile);
  progress('완료', 100);
}

function hash(s: string) {
  let h = 5381;
  for (let i = 0; i < s.length; i++) h = (h * 33) ^ s.charCodeAt(i);
  return h >>> 0;
}

function seedCollaboration(profile: CompanyProfile) {
  tx(() => {
    const t = today();
    const riskRm = get<any>("SELECT s.*, i.supplier_id, p.name AS supplier, i.lead_time_days FROM v_stock s JOIN items i ON i.id=s.item_id LEFT JOIN partners p ON p.id=i.supplier_id WHERE s.type='RM' ORDER BY (s.on_hand/MAX(s.safety_stock,1)) LIMIT 1");
    const badEq = get<any>("SELECT e.*, COUNT(m.id) AS n FROM equipment e LEFT JOIN maint_events m ON m.equipment_id=e.id AND m.type='BM' GROUP BY e.id ORDER BY n DESC LIMIT 1");
    const topDefect = get<any>("SELECT defect_code AS code, SUM(scrap_qty) AS q FROM prod_logs WHERE defect_code IS NOT NULL GROUP BY defect_code ORDER BY q DESC LIMIT 1");
    const fg = get<any>("SELECT * FROM items WHERE type='FG' ORDER BY id LIMIT 1");
    const lateSo = get<any>("SELECT s.*, c.name AS customer FROM sales_orders s JOIN partners c ON c.id=s.customer_id WHERE s.status='OPEN' ORDER BY s.due_date LIMIT 1");

    const issues = [
      riskRm && createIssue({
        title: `${riskRm.name} 재고 부족으로 생산 차질 우려`, type: 'MATERIAL_SHORTAGE', severity: '상', dept_id: deptFor('MAT'), item_id: riskRm.item_id, date: dateAdd(t, -1),
        description: `${riskRm.name} 현재고는 ${Math.round(riskRm.on_hand).toLocaleString()}${riskRm.unit}, 안전재고는 ${Math.round(riskRm.safety_stock).toLocaleString()}${riskRm.unit}입니다. 공급처 ${riskRm.supplier ?? '미지정'}의 리드타임이 ${riskRm.lead_time_days}일이라 지금 발주해도 생산 차질이 생길 수 있습니다.`,
      }),
      badEq && createIssue({
        title: `${badEq.name} 반복 고장`, type: 'EQUIPMENT_DOWN', severity: '중', dept_id: deptFor('MAINT'), equipment_id: badEq.id, date: dateAdd(t, -3),
        description: `최근 ${badEq.name}에서 비가동이 반복되어 생산 계획 준수가 어렵습니다. 원인 분석과 예비 부품 확보가 필요합니다.`,
      }),
      topDefect && fg && createIssue({
        title: `${fg.name} ${topDefect.code} 증가`, type: 'QUALITY_DEFECT', severity: '중', dept_id: deptFor('QA'), item_id: fg.id, date: dateAdd(t, -2),
        description: `공정에서 ${topDefect.code}가 가장 많이 발생하고 있으며 최근 관리도에서도 평균이 상승하는 추세가 보입니다.`,
      }),
    ].filter(Boolean) as { id: number }[];
    if (issues[0]) saveIssueAnalysis(issues[0].id, analyzeIssueByRules(issues[0].id), '규칙 기반');

    const name = profile.name;
    const docs = [
      lateSo && { title: `${lateSo.customer} 납기 조정 요청 공문`, doc_type: '공문', dept: 'SALES', content: `수신: ${name} 영업팀\n발신: ${lateSo.customer} 구매팀\n\n귀사에 발주한 ${lateSo.so_no} 건과 관련하여 납기를 ${lateSo.due_date}에서 3일 앞당겨 주시기 바랍니다.\n당사 라인 계획 변경에 따른 요청이며, 납품 가능 여부와 출하 일정을 회신 바랍니다. 품질 성적서를 함께 제출해 주십시오.` },
      riskRm && { title: `${riskRm.name} 공급 단가 인상 통보`, doc_type: '공문', dept: 'MAT', content: `발신: ${riskRm.supplier ?? '공급처'}\n\n원자재 시세 상승으로 ${riskRm.name} 공급 단가를 다음 달부터 6% 인상합니다. 발주 잔량은 기존 단가를 적용하며, 리드타임은 ${riskRm.lead_time_days}일에서 ${riskRm.lead_time_days + 5}일로 늘어날 수 있습니다. 재고 확보와 원가 영향 검토를 부탁드립니다.` },
      topDefect && fg && { title: `${fg.name} 부적합 처리 보고서`, doc_type: '품질 보고서', dept: 'QA', content: `대상 제품: ${fg.name}\n부적합 유형: ${topDefect.code}\n\n공정 검사에서 ${topDefect.code}가 기준을 초과해 해당 로트를 격리했습니다. 설비 조건 변경 이력과 금형·치공구 마모를 확인 중입니다.\n재작업 비용과 납기 영향을 생산팀, 영업팀이 함께 검토해야 합니다. 작업 표준서 개정을 기술팀에 요청합니다.` },
      badEq && { title: `${badEq.name} 정기 보전 계획서`, doc_type: '보전 계획', dept: 'MAINT', content: `설비: ${badEq.name} (${badEq.code})\n\n고장 이력을 분석한 결과 베어링과 센서 교체가 필요합니다. 라인 정지 8시간이 예상되므로 생산 일정 조정이 필요하며, 교체 부품 구매 요청과 예산 승인을 진행합니다. 작업 중 잠금 표지(LOTO) 안전 절차를 준수합니다.` },
      fg && { title: `${fg.name} 월간 원가 분석`, doc_type: '원가 보고서', dept: 'ACC', content: `제품: ${fg.name}\n표준원가 ${Math.round(fg.std_cost).toLocaleString()}원, 판매가 ${Math.round(fg.price).toLocaleString()}원.\n\n자재비와 불량 손실로 원가 차이가 발생했습니다. 구매 단가 재협상과 공정 불량 감소 계획을 자재·구매, 품질, 생산 부서에 요청합니다. 매출채권 회수 현황도 함께 공유합니다.` },
    ].filter(Boolean) as any[];
    docs.forEach((d, i) => {
      const doc = createDocument({ title: d.title, doc_type: d.doc_type, dept_id: deptFor(d.dept), content: d.content, date: dateAdd(t, -(docs.length - i)) });
      applyDocAnalysis(doc.id, analyzeDocumentByRules(d.title, d.content, deptFor(d.dept)), '규칙 기반', true);
    });
    if (riskRm) createTask({ title: `${riskRm.name} 긴급 발주 검토`, dept_id: deptFor('MAT'), due_date: dateAdd(t, 1), priority: '높음', source_type: 'issue', source_id: issues[0]?.id });
    createTask({ title: '주간 재고 실사 결과 공유', dept_id: deptFor('WH'), due_date: dateAdd(t, 2) });
  });
}
