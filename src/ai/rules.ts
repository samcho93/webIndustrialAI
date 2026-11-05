// Deterministic analysis used when no LLM is connected and as the evidence pack sent to one when it is.
import { all, get, run, scalar, tx } from '../db/engine';
import { FUNCTIONS } from '../domain/presets';
import { dateAdd, deptFor, ISSUE_TYPES, logActivity, onHand, shareDocument, today } from '../domain/ops';

export interface DocAnalysis {
  doc_type: string; summary: string; keywords: string[];
  departments: { dept_id: number; name: string; relevance: number; reason: string }[];
  entities: { type: 'item' | 'partner' | 'equipment'; id: number; label: string }[];
  actions: { dept_id: number | null; dept_name: string; title: string }[];
}

const FUNC_KEYWORDS: Record<string, string[]> = {
  SALES: ['수주', '고객', '납기', '견적', '주문', '클레임', '거래처', '판매', '계약'],
  PLAN: ['생산 계획', '일정', '소요량', '납기', 'MRP', '캐파', '능력', '라인 계획', '계획 변경'],
  PROD: ['생산', '공정', '라인', '작업', '실적', '재작업', '수율', '작업자'],
  MAT: ['자재', '구매', '발주', '단가', '공급', '입고', '리드타임', '원자재', '결품', '부품'],
  WH: ['재고', '창고', '입고', '출고', '실사', '보관', '로트', '격리', '재고 확보'],
  LOG: ['출하', '배송', '물류', '운송', '차량', '납품', '배차', '운반'],
  QA: ['품질', '불량', '검사', '부적합', '성적서', 'SPC', '클레임', '시정', '측정', '기준 초과'],
  MAINT: ['설비', '고장', '보전', '정비', '수리', '점검', '베어링', '센서', '금형', '비가동'],
  RND: ['설계', '도면', '기술', '표준', 'BOM', '개발', '사양', '변경', '개정', '치공구'],
  ACC: ['원가', '비용', '매출', '세금', '정산', '회계', '채권', '예산', '단가', '손익', '대금'],
  HR: ['인력', '교육', '근무', '채용', '인사', '근태', '급여', '교대'],
  EHS: ['안전', '사고', '환경', '화재', '보호구', 'LOTO', '유해', '위험', '잠금 표지'],
};
const DOC_TYPES: [string, string[]][] = [
  ['공문', ['수신', '발신', '귀사', '통보', '회신']], ['발주서', ['발주서', '발주 품목', 'PO-']], ['품질 보고서', ['부적합', '품질', '시정조치', '성적서']],
  ['작업 표준', ['표준서', '작업 절차', 'SOP']], ['보전 계획', ['보전', '정비 계획', '점검 계획']], ['원가 보고서', ['원가', '손익']],
  ['회의록', ['회의', '참석자', '안건']], ['계약서', ['계약', '갑', '을']], ['안전 보고', ['안전', '사고', '아차']],
];

export function analyzeDocumentByRules(title: string, content: string, ownerDept: number | null): DocAnalysis {
  const text = `${title}\n${content}`;
  const depts = all<any>('SELECT * FROM departments');
  const hits = new Map<number, { score: number; words: Set<string> }>();
  for (const [func, words] of Object.entries(FUNC_KEYWORDS)) {
    const matched = words.filter((w) => text.includes(w));
    if (!matched.length) continue;
    const dept = depts.find((d) => d.functions.split(',').includes(func));
    if (!dept) continue;
    const h = hits.get(dept.id) ?? { score: 0, words: new Set() };
    h.score += matched.reduce((s, w) => s + Math.min(3, text.split(w).length - 1), 0);
    matched.forEach((w) => h.words.add(w));
    hits.set(dept.id, h);
  }
  // Custom departments: match their own name or description words.
  depts.filter((d) => !d.functions).forEach((d) => {
    if (text.includes(d.name)) hits.set(d.id, { score: 4, words: new Set([d.name]) });
  });
  const max = Math.max(1, ...[...hits.values()].map((h) => h.score));
  const departments = [...hits.entries()]
    .filter(([id]) => id !== ownerDept)
    .map(([id, h]) => ({
      dept_id: id, name: depts.find((d) => d.id === id)!.name,
      relevance: Math.round(Math.min(0.98, 0.35 + (h.score / max) * 0.6) * 100) / 100,
      reason: `문서에 ‘${[...h.words].slice(0, 4).join(', ')}’ 언급`,
    }))
    .sort((a, b) => b.relevance - a.relevance);

  const entities: DocAnalysis['entities'] = [];
  all<any>('SELECT id, name, code FROM items').forEach((i) => { if (text.includes(i.name) || text.includes(i.code)) entities.push({ type: 'item', id: i.id, label: i.name }); });
  all<any>('SELECT id, name FROM partners').forEach((p) => { if (text.includes(p.name)) entities.push({ type: 'partner', id: p.id, label: p.name }); });
  all<any>('SELECT id, name, code FROM equipment').forEach((e) => { if (text.includes(e.name) || text.includes(e.code)) entities.push({ type: 'equipment', id: e.id, label: e.name }); });

  const doc_type = DOC_TYPES.map(([t, ws]) => [t, ws.filter((w) => text.includes(w)).length] as const).sort((a, b) => b[1] - a[1])[0];
  const sentences = content.split(/(?<=[.!?。])\s+|\n+/).map((s) => s.trim()).filter((s) => s.length > 8 && !/^(수신|발신)\s*:/.test(s));
  const summary = sentences.slice(0, 2).join(' ').slice(0, 200) || title;
  const requestRe = /(요청|부탁|필요|검토|회신|제출|확인|조정|승인|준수)/;
  const actions = sentences.filter((s) => requestRe.test(s)).slice(0, 4).map((s) => {
    const owner = departments.find((d) => [...(hits.get(d.dept_id)?.words ?? [])].some((w) => s.includes(w))) ?? departments[0];
    return { dept_id: owner?.dept_id ?? null, dept_name: owner?.name ?? '미지정', title: s.length > 70 ? s.slice(0, 68) + '…' : s };
  });
  const keywords = [...new Set([...hits.values()].flatMap((h) => [...h.words]))].slice(0, 8);
  return { doc_type: doc_type && doc_type[1] > 0 ? doc_type[0] : '일반', summary, keywords, departments, entities, actions };
}

export function applyDocAnalysis(docId: number, a: DocAnalysis, by: string, autoShare: boolean) {
  tx(() => {
    run('UPDATE documents SET summary=?, analysis=?, analyzed_by=?, doc_type=? WHERE id=?', [a.summary, JSON.stringify(a), by, a.doc_type, docId]);
    run('DELETE FROM doc_links WHERE doc_id=?', [docId]);
    a.entities.forEach((e) => run('INSERT INTO doc_links(doc_id,entity_type,entity_id,label) VALUES(?,?,?,?)', [docId, e.type, e.id, e.label]));
    if (autoShare) a.departments.filter((d) => d.relevance >= 0.5).forEach((d) => shareDocument(docId, d.dept_id, d.relevance, d.reason));
  });
}

// ---------- 이슈 ----------
export interface IssueAnalysis {
  summary: string;
  rootCauses: { cause: string; likelihood: '높음' | '중간' | '낮음'; evidence: string }[];
  impact: { orders: string[]; workOrders: string[]; revenueAtRisk: number; note: string };
  immediate: string[];
  tasks: { dept_code: string; title: string; due_days: number; priority: '높음' | '보통' | '낮음' }[];
  prevention: string[];
  questions?: string[];
}

/** Collects the facts about an issue from the company DB. Shared by the rule engine and the LLM prompt. */
export function issueEvidence(issueId: number) {
  const issue = get<any>(`SELECT i.*, d.name AS dept, it.name AS item_name, it.code AS item_code, it.type AS item_type, it.unit, it.safety_stock, it.lead_time_days, it.supplier_id,
      p.name AS supplier, e.name AS equipment, e.status AS eq_status
    FROM issues i LEFT JOIN departments d ON d.id=i.dept_id LEFT JOIN items it ON it.id=i.item_id LEFT JOIN partners p ON p.id=it.supplier_id LEFT JOIN equipment e ON e.id=i.equipment_id WHERE i.id=?`, [issueId]);
  if (!issue) throw new Error('이슈를 찾을 수 없습니다');
  const ev: any = { issue, today: today() };

  if (issue.item_id) {
    ev.onHand = onHand(issue.item_id);
    // Trace every finished good that uses this item, walking up multi-level BOMs.
    const parents = new Map<number, number>();
    const walk = (id: number, mult: number, depth: number) => {
      if (depth > 6) return;
      all<any>('SELECT parent_id, qty FROM bom WHERE child_id=?', [id]).forEach((b) => { parents.set(b.parent_id, mult * b.qty); walk(b.parent_id, mult * b.qty, depth + 1); });
    };
    walk(issue.item_id, 1, 0);
    ev.usedBy = [...parents.entries()].map(([id, perUnit]) => ({ ...get<any>('SELECT id, code, name, type FROM items WHERE id=?', [id]), perUnit }));
    const scope = [issue.item_id, ...parents.keys()];
    const ph = scope.map(() => '?').join(',');
    ev.openWorkOrders = all<any>(`SELECT w.wo_no, w.status, w.qty, w.good_qty, w.planned_end, i.name AS item FROM work_orders w JOIN items i ON i.id=w.item_id WHERE w.item_id IN (${ph}) AND w.status<>'DONE' ORDER BY w.planned_start LIMIT 12`, scope);
    ev.openOrders = all<any>(`SELECT s.so_no, c.name AS customer, s.due_date, l.qty-l.shipped_qty AS open_qty, i.name AS item, (l.qty-l.shipped_qty)*l.unit_price AS amount
      FROM so_lines l JOIN sales_orders s ON s.id=l.so_id JOIN items i ON i.id=l.item_id LEFT JOIN partners c ON c.id=s.customer_id
      WHERE l.item_id IN (${ph}) AND s.status IN ('OPEN','PARTIAL') AND l.qty>l.shipped_qty ORDER BY s.due_date LIMIT 12`, scope);
    ev.incomingPO = all<any>(`SELECT p.po_no, p.due_date, p.status, l.qty-l.received_qty AS open_qty, s.name AS supplier FROM po_lines l JOIN purchase_orders p ON p.id=l.po_id LEFT JOIN partners s ON s.id=p.supplier_id
      WHERE l.item_id=? AND p.status IN ('ORDERED','PARTIAL') ORDER BY p.due_date`, [issue.item_id]);
    ev.recentDefects = all<any>(`SELECT date, type, defect_code, defect_qty, sample_qty, result FROM inspections WHERE item_id=? AND result='FAIL' ORDER BY date DESC LIMIT 8`, [issue.item_id]);
    ev.prodDefects = all<any>(`SELECT p.defect_code, SUM(p.scrap_qty) AS qty FROM prod_logs p JOIN work_orders w ON w.id=p.wo_id WHERE w.item_id=? AND p.date>=? AND p.defect_code IS NOT NULL GROUP BY p.defect_code ORDER BY qty DESC LIMIT 5`, [issue.item_id, dateAdd(today(), -60)]);
    if (issue.supplier_id) {
      const late = get<any>(`SELECT COUNT(*) AS n, SUM(CASE WHEN received_at>due_date THEN 1 ELSE 0 END) AS late FROM purchase_orders WHERE supplier_id=? AND received_at IS NOT NULL AND order_date>=?`, [issue.supplier_id, dateAdd(today(), -120)]);
      ev.supplierHistory = { supplier: issue.supplier, received: late?.n ?? 0, late: late?.late ?? 0 };
    }
  }
  if (issue.equipment_id) {
    ev.maintHistory = all<any>('SELECT date, type, minutes, cause, action FROM maint_events WHERE equipment_id=? ORDER BY date DESC LIMIT 10', [issue.equipment_id]);
    ev.openWorkOrders = all<any>(`SELECT w.wo_no, w.status, w.qty, w.good_qty, w.planned_end, i.name AS item FROM work_orders w JOIN items i ON i.id=w.item_id WHERE w.equipment_id=? AND w.status<>'DONE' ORDER BY w.planned_start LIMIT 12`, [issue.equipment_id]);
    const itemIds = all<any>("SELECT DISTINCT item_id FROM work_orders WHERE equipment_id=? AND status<>'DONE'", [issue.equipment_id]).map((r) => r.item_id);
    if (itemIds.length) {
      ev.openOrders = all<any>(`SELECT s.so_no, c.name AS customer, s.due_date, l.qty-l.shipped_qty AS open_qty, i.name AS item, (l.qty-l.shipped_qty)*l.unit_price AS amount
        FROM so_lines l JOIN sales_orders s ON s.id=l.so_id JOIN items i ON i.id=l.item_id LEFT JOIN partners c ON c.id=s.customer_id
        WHERE l.item_id IN (${itemIds.map(() => '?').join(',')}) AND s.status IN ('OPEN','PARTIAL') AND l.qty>l.shipped_qty ORDER BY s.due_date LIMIT 12`, itemIds);
    }
    const stats = get<any>('SELECT COALESCE(SUM(run_min),0) AS run, COALESCE(SUM(down_min),0) AS down FROM prod_logs WHERE equipment_id=? AND date>=?', [issue.equipment_id, dateAdd(today(), -30)]);
    ev.availability30 = stats && stats.run + stats.down ? stats.run / (stats.run + stats.down) : null;
  }
  if (!issue.item_id && !issue.equipment_id && issue.type === 'DELIVERY_DELAY') {
    ev.openOrders = all<any>(`SELECT s.so_no, c.name AS customer, s.due_date, l.qty-l.shipped_qty AS open_qty, i.name AS item, (l.qty-l.shipped_qty)*l.unit_price AS amount
      FROM so_lines l JOIN sales_orders s ON s.id=l.so_id JOIN items i ON i.id=l.item_id LEFT JOIN partners c ON c.id=s.customer_id
      WHERE s.status IN ('OPEN','PARTIAL') AND s.due_date<=? ORDER BY s.due_date LIMIT 12`, [dateAdd(today(), 3)]);
  }
  // Finished-goods cover for everything the open orders touch: the first thing a planner asks.
  const orderItems = [...new Set(((ev.openOrders ?? []) as any[]).map((o) => o.item))];
  if (orderItems.length) ev.stockOfAffectedItems = all<any>(`SELECT name, ROUND(on_hand,1) AS on_hand, unit, safety_stock FROM v_stock WHERE name IN (${orderItems.map(() => '?').join(',')})`, orderItems);
  ev.departments = all<any>('SELECT code, name, functions FROM departments');
  return ev;
}

const PLAYBOOK: Record<string, { causes: [string, string][]; immediate: string[]; tasks: [string, string, number, IssueAnalysis['tasks'][0]['priority']][]; prevention: string[] }> = {
  MATERIAL_SHORTAGE: {
    causes: [['안전재고·재주문점이 실제 소요에 비해 낮음', '안전재고 대비 현재고 비교'], ['공급처 납기 지연', '공급처 납기 이력'], ['BOM 소요량 또는 재고 정확도 오차', '실사 필요']],
    immediate: ['현재고를 실사해 전산 수량과 일치하는지 확인합니다', '공급처에 긴급 납품 가능 수량과 일자를 확인합니다', '영향 수주를 납기 순으로 정렬해 자재를 우선 배정합니다'],
    tasks: [['MAT', '공급처 긴급 납품 협의 및 대체 공급처 확인', 1, '높음'], ['WH', '해당 자재 실사 및 불출 수량 확인', 1, '높음'], ['PLAN', '영향 작업지시 일정 재조정', 1, '높음'], ['SALES', '납기 영향 고객 사전 안내', 2, '보통'], ['ACC', '긴급 운송·단가 인상에 따른 원가 영향 검토', 5, '낮음']],
    prevention: ['재고 최적화 도구로 안전재고와 재주문점을 재계산합니다', 'MRP를 주 1회 이상 실행하고 긴급 항목을 점검합니다', '핵심 자재에 복수 공급처를 지정합니다'],
  },
  QUALITY_DEFECT: {
    causes: [['공정 조건 변동(설비 설정, 공구 마모)', '최근 불량 코드와 SPC 추세'], ['입고 자재 품질 편차', '수입검사 결과'], ['작업 표준 미준수 또는 신규 작업자', '작업자·근무조별 실적']],
    immediate: ['의심 로트를 격리하고 출하를 보류합니다', '불량 발생 시점 전후의 설비 조건을 기록합니다', '고객 납품분 영향 여부를 확인합니다'],
    tasks: [['QA', '의심 로트 전수 검사 및 판정', 1, '높음'], ['PROD', '공정 조건 점검 및 작업자 확인', 1, '높음'], ['RND', '작업 표준서·공정 조건 검토', 5, '보통'], ['MAT', '관련 입고 로트 공급처 확인', 3, '보통'], ['SALES', '고객 영향 범위 공유', 2, '보통']],
    prevention: ['SPC 관리도로 추세 신호를 조기에 감지합니다', '파레토 상위 불량에 8D 시정조치를 적용합니다', '작업 표준 개정 후 교육 이력을 남깁니다'],
  },
  EQUIPMENT_DOWN: {
    causes: [['예방 보전 미실시 또는 주기 부적절', '보전 이력과 PM 기한'], ['소모 부품 수명 도래', '고장 원인 이력'], ['운전 조건 초과', '가동 시간 대비 고장 빈도']],
    immediate: ['설비를 안전하게 정지하고 잠금 표지(LOTO)를 적용합니다', '대체 설비나 외주 전환 가능 여부를 판단합니다', '복구 예상 시간을 생산관리에 공유합니다'],
    tasks: [['MAINT', '고장 원인 진단 및 복구', 0, '높음'], ['PLAN', '대체 설비로 작업 전환 또는 일정 재편성', 1, '높음'], ['MAT', '교체 부품 긴급 구매', 1, '보통'], ['EHS', '수리 작업 안전 절차 확인', 0, '보통'], ['SALES', '납기 영향 시 고객 안내', 2, '보통']],
    prevention: ['MTBF에 맞춰 예방 보전 주기를 조정합니다', '반복 고장 부품을 예비품으로 확보합니다', '설비 상태를 일상 점검표에 기록합니다'],
  },
  DELIVERY_DELAY: {
    causes: [['자재 결품으로 생산 지연', '작업지시·자재 상태'], ['생산 능력 부족 또는 일정 충돌', '작업지시 일정'], ['출하·배차 지연', '출하 이력']],
    immediate: ['지연 수주를 납기·금액 기준으로 우선순위를 정합니다', '분할 출하 가능 여부를 확인합니다', '고객에게 변경 일정을 먼저 안내합니다'],
    tasks: [['SALES', '고객 납기 재협의 및 우선순위 확정', 1, '높음'], ['PLAN', '우선 수주 기준 생산 일정 재편성', 1, '높음'], ['PROD', '잔업·특근 가능 여부 확인', 1, '보통'], ['LOG', '분할 출하 및 긴급 배차 준비', 2, '보통']],
    prevention: ['수주 시 가능 납기(ATP)를 확인합니다', '일정 도구로 병목 설비를 주기적으로 점검합니다'],
  },
  COST_VARIANCE: {
    causes: [['자재 단가 인상', '입고 단가와 표준원가 비교'], ['불량·재작업 증가', '불량 손실 계정'], ['표준원가 갱신 지연', '원가 기준일']],
    immediate: ['표준원가 대비 실제 단가 차이를 품목별로 집계합니다', '영향 제품의 마진을 재계산합니다'],
    tasks: [['ACC', '원가 차이 분석 및 보고', 3, '높음'], ['MAT', '공급 단가 재협상 또는 대체 자재 검토', 7, '보통'], ['SALES', '판매가 조정 필요성 검토', 7, '보통'], ['RND', '원가 절감 설계 검토', 14, '낮음']],
    prevention: ['분기마다 표준원가를 갱신합니다', '마진율 하한선을 정해 경보로 관리합니다'],
  },
  INVENTORY_MISMATCH: {
    causes: [['입출고 등록 누락·지연', '재고 원장'], ['BOM 소요량과 실제 사용량 차이', '생산 실적 차감'], ['로케이션 오적재', '현장 실사']],
    immediate: ['해당 품목 입출고를 일시 중지하고 실사합니다', '최근 재고 원장과 전표를 대조합니다'],
    tasks: [['WH', '품목 실사 및 재고 조정 처리', 1, '높음'], ['PROD', '자재 실사용량과 BOM 비교', 3, '보통'], ['ACC', '재고 조정 손익 반영 확인', 5, '보통'], ['RND', 'BOM 소요량 수정 검토', 7, '낮음']],
    prevention: ['A등급 품목은 순환 실사를 주 단위로 합니다', '바코드 입출고를 도입합니다'],
  },
  SAFETY: {
    causes: [['안전 절차 미준수', '현장 확인'], ['보호구·방호 장치 미비', '안전 점검 기록'], ['교육 부족', '교육 이력']],
    immediate: ['작업을 중지하고 부상자를 먼저 조치합니다', '현장을 보존하고 관련 법규상 신고 대상인지 확인합니다'],
    tasks: [['EHS', '사고 조사 및 위험성 평가', 1, '높음'], ['PROD', '해당 공정 작업 중지 및 임시 조치', 0, '높음'], ['MAINT', '방호 장치 점검·보완', 2, '높음'], ['HR', '재발 방지 교육 실시', 7, '보통']],
    prevention: ['정기 위험성 평가를 합니다', '아차사고를 등록해 공유합니다'],
  },
  OTHER: {
    causes: [['원인 조사 필요', '이슈 내용 기준']],
    immediate: ['사실관계와 영향 범위를 정리합니다', '담당 부서를 지정합니다'],
    tasks: [['PLAN', '이슈 영향 범위 조사', 2, '보통']],
    prevention: ['처리 결과를 문서로 남겨 부서에 공유합니다'],
  },
};

export function analyzeIssueByRules(issueId: number): IssueAnalysis {
  const ev = issueEvidence(issueId);
  const pb = PLAYBOOK[ev.issue.type] ?? PLAYBOOK.OTHER;
  const orders: any[] = ev.openOrders ?? [];
  const wos: any[] = ev.openWorkOrders ?? [];
  const revenueAtRisk = orders.reduce((s, o) => s + (o.amount || 0), 0);

  const rootCauses: IssueAnalysis['rootCauses'] = pb.causes.map(([cause, evidence], i) => {
    let likelihood: '높음' | '중간' | '낮음' = i === 0 ? '중간' : '낮음';
    let ev2 = evidence;
    if (ev.issue.type === 'MATERIAL_SHORTAGE' && i === 0 && ev.onHand < ev.issue.safety_stock) {
      likelihood = '높음'; ev2 = `현재고 ${fmt(ev.onHand)} < 안전재고 ${fmt(ev.issue.safety_stock)} ${ev.issue.unit ?? ''}, 입고 예정 ${ev.incomingPO?.length ?? 0}건`;
    }
    if (ev.issue.type === 'MATERIAL_SHORTAGE' && i === 1 && ev.supplierHistory?.received) {
      const rate = ev.supplierHistory.late / ev.supplierHistory.received;
      likelihood = rate > 0.3 ? '높음' : rate > 0.1 ? '중간' : '낮음';
      ev2 = `${ev.supplierHistory.supplier} 최근 입고 ${ev.supplierHistory.received}건 중 지연 ${ev.supplierHistory.late}건`;
    }
    if (ev.issue.type === 'EQUIPMENT_DOWN' && i === 1 && ev.maintHistory?.length) {
      const bm = ev.maintHistory.filter((m: any) => m.type === 'BM');
      if (bm.length) { likelihood = bm.length >= 3 ? '높음' : '중간'; ev2 = `최근 고장 ${bm.length}건: ${[...new Set(bm.map((m: any) => m.cause))].slice(0, 3).join(', ')}`; }
    }
    if (ev.issue.type === 'QUALITY_DEFECT' && i === 0 && ev.prodDefects?.length) {
      likelihood = '높음'; ev2 = `최근 60일 공정 불량 상위: ${ev.prodDefects.slice(0, 3).map((d: any) => `${d.defect_code} ${fmt(d.qty)}`).join(', ')}`;
    }
    if (ev.issue.type === 'QUALITY_DEFECT' && i === 1 && ev.recentDefects?.some((d: any) => d.type === 'IQC')) {
      likelihood = '중간'; ev2 = '최근 수입검사 불합격 이력 있음';
    }
    return { cause, likelihood, evidence: ev2 };
  });

  const noteParts: string[] = [];
  if (ev.usedBy?.length) noteParts.push(`사용 제품: ${ev.usedBy.map((u: any) => u.name).join(', ')}`);
  if (ev.incomingPO?.length) noteParts.push(`입고 예정: ${ev.incomingPO.map((p: any) => `${p.po_no}(${p.due_date})`).join(', ')}`);
  if (ev.availability30 != null) noteParts.push(`최근 30일 시간 가동률 ${(ev.availability30 * 100).toFixed(1)}%`);

  return {
    summary: `${ISSUE_TYPES[ev.issue.type]?.label ?? '이슈'}: ${ev.issue.title}. 진행 중인 작업지시 ${wos.length}건과 미출하 수주 ${orders.length}건(약 ${Math.round(revenueAtRisk).toLocaleString()}원)이 영향권에 있습니다.`,
    rootCauses,
    impact: { orders: orders.map((o) => `${o.so_no} ${o.customer ?? ''} ${o.item} (납기 ${o.due_date})`), workOrders: wos.map((w) => `${w.wo_no} ${w.item} (${w.status})`), revenueAtRisk, note: noteParts.join(' / ') },
    immediate: pb.immediate,
    tasks: pb.tasks.map(([dept_code, title, due_days, priority]) => ({ dept_code, title, due_days, priority })),
    prevention: pb.prevention,
  };
}
const fmt = (n: number) => (Math.round(n * 100) / 100).toLocaleString();

export function saveIssueAnalysis(issueId: number, a: IssueAnalysis, by: string) {
  tx(() => {
    run("UPDATE issues SET analysis=?, analyzed_by=?, status=CASE WHEN status='OPEN' THEN 'ANALYZED' ELSE status END WHERE id=?", [JSON.stringify(a), by, issueId]);
    logActivity(null, 'AI 분석', 'issue', issueId, `${by} 분석 완료`);
  });
}
/** Function codes (or a matching department code) resolve to the responsible team. */
export function resolveDept(code: string): number | null {
  return deptFor(code) ?? (get<any>('SELECT id FROM departments WHERE code=? OR name=?', [code, code])?.id ?? null);
}
export function functionLabel(code: string) {
  return FUNCTIONS[code]?.name ?? code;
}
export function countOpenFor(deptId: number) {
  return {
    tasks: scalar<number>("SELECT COUNT(*) FROM tasks WHERE dept_id=? AND status<>'DONE'", [deptId]) ?? 0,
    docs: scalar<number>("SELECT COUNT(*) FROM doc_shares WHERE dept_id=? AND status<>'ACK'", [deptId]) ?? 0,
  };
}
