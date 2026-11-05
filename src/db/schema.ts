// Single SQLite database per company. Stock and money are ledgers (stock_moves, je_lines):
// balances are always derived, so a figure on any screen can be traced to its source rows.
export const DDL = `
CREATE TABLE IF NOT EXISTS company_meta (key TEXT PRIMARY KEY, value TEXT);
CREATE TABLE IF NOT EXISTS departments (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  functions TEXT NOT NULL DEFAULT '', headcount INTEGER DEFAULT 0, description TEXT DEFAULT '');
CREATE TABLE IF NOT EXISTS employees (
  id INTEGER PRIMARY KEY, emp_no TEXT UNIQUE, name TEXT NOT NULL, dept_id INTEGER REFERENCES departments(id),
  position TEXT, shift TEXT DEFAULT '주간', hire_date TEXT, status TEXT DEFAULT '재직');
CREATE TABLE IF NOT EXISTS partners (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('supplier','customer')),
  contact TEXT, terms_days INTEGER DEFAULT 30);
CREATE TABLE IF NOT EXISTS items (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE NOT NULL, name TEXT NOT NULL,
  type TEXT NOT NULL CHECK(type IN ('FG','WIP','RM')), unit TEXT DEFAULT 'EA',
  std_cost REAL DEFAULT 0, price REAL DEFAULT 0, safety_stock REAL DEFAULT 0, lead_time_days INTEGER DEFAULT 7,
  moq REAL DEFAULT 1, supplier_id INTEGER REFERENCES partners(id), location TEXT DEFAULT 'A-01', monthly_demand REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS bom (
  parent_id INTEGER NOT NULL REFERENCES items(id), child_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL, scrap_rate REAL DEFAULT 0, PRIMARY KEY(parent_id, child_id));
CREATE TABLE IF NOT EXISTS stock_moves (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL,
  type TEXT NOT NULL, ref_type TEXT, ref_id INTEGER, note TEXT);
CREATE INDEX IF NOT EXISTS ix_moves_item ON stock_moves(item_id);
CREATE TABLE IF NOT EXISTS purchase_orders (
  id INTEGER PRIMARY KEY, po_no TEXT UNIQUE, supplier_id INTEGER REFERENCES partners(id), order_date TEXT, due_date TEXT,
  status TEXT DEFAULT 'ORDERED', received_at TEXT, note TEXT);
CREATE TABLE IF NOT EXISTS po_lines (
  id INTEGER PRIMARY KEY, po_id INTEGER NOT NULL REFERENCES purchase_orders(id), item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL, unit_price REAL DEFAULT 0, received_qty REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS sales_orders (
  id INTEGER PRIMARY KEY, so_no TEXT UNIQUE, customer_id INTEGER REFERENCES partners(id), order_date TEXT, due_date TEXT,
  status TEXT DEFAULT 'OPEN', note TEXT);
CREATE TABLE IF NOT EXISTS so_lines (
  id INTEGER PRIMARY KEY, so_id INTEGER NOT NULL REFERENCES sales_orders(id), item_id INTEGER NOT NULL REFERENCES items(id),
  qty REAL NOT NULL, unit_price REAL DEFAULT 0, shipped_qty REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS equipment (
  id INTEGER PRIMARY KEY, code TEXT UNIQUE, name TEXT NOT NULL, line TEXT, ideal_cycle_sec REAL DEFAULT 60,
  status TEXT DEFAULT 'RUN', pm_interval_days INTEGER DEFAULT 30, last_pm TEXT);
CREATE TABLE IF NOT EXISTS work_orders (
  id INTEGER PRIMARY KEY, wo_no TEXT UNIQUE, item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL,
  equipment_id INTEGER REFERENCES equipment(id), so_id INTEGER REFERENCES sales_orders(id),
  planned_start TEXT, planned_end TEXT, status TEXT DEFAULT 'PLANNED', good_qty REAL DEFAULT 0, scrap_qty REAL DEFAULT 0, note TEXT);
CREATE TABLE IF NOT EXISTS prod_logs (
  id INTEGER PRIMARY KEY, wo_id INTEGER NOT NULL REFERENCES work_orders(id), date TEXT NOT NULL, shift TEXT DEFAULT '주간',
  good_qty REAL DEFAULT 0, scrap_qty REAL DEFAULT 0, run_min REAL DEFAULT 0, down_min REAL DEFAULT 0,
  equipment_id INTEGER REFERENCES equipment(id), operator_id INTEGER REFERENCES employees(id), defect_code TEXT);
CREATE TABLE IF NOT EXISTS maint_events (
  id INTEGER PRIMARY KEY, equipment_id INTEGER NOT NULL REFERENCES equipment(id), date TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('BM','PM')),
  minutes REAL DEFAULT 0, cause TEXT, action TEXT, cost REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS inspections (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, type TEXT NOT NULL CHECK(type IN ('IQC','PQC','OQC')), item_id INTEGER REFERENCES items(id),
  ref_type TEXT, ref_id INTEGER, sample_qty REAL DEFAULT 0, defect_qty REAL DEFAULT 0, defect_code TEXT, result TEXT DEFAULT 'PASS', inspector_id INTEGER REFERENCES employees(id));
CREATE TABLE IF NOT EXISTS spc_samples (
  id INTEGER PRIMARY KEY, item_id INTEGER REFERENCES items(id), char_name TEXT, date TEXT, subgroup INTEGER, value REAL, usl REAL, lsl REAL);
CREATE TABLE IF NOT EXISTS shipments (
  id INTEGER PRIMARY KEY, ship_no TEXT UNIQUE, so_id INTEGER REFERENCES sales_orders(id), date TEXT, carrier TEXT, vehicle TEXT,
  status TEXT DEFAULT 'IN_TRANSIT', freight_cost REAL DEFAULT 0, delivered_at TEXT);
CREATE TABLE IF NOT EXISTS shipment_lines (
  id INTEGER PRIMARY KEY, shipment_id INTEGER NOT NULL REFERENCES shipments(id), item_id INTEGER NOT NULL REFERENCES items(id), qty REAL NOT NULL);
CREATE TABLE IF NOT EXISTS accounts (code TEXT PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS journal_entries (id INTEGER PRIMARY KEY, date TEXT NOT NULL, memo TEXT, ref_type TEXT, ref_id INTEGER);
CREATE TABLE IF NOT EXISTS je_lines (
  id INTEGER PRIMARY KEY, je_id INTEGER NOT NULL REFERENCES journal_entries(id), account TEXT NOT NULL REFERENCES accounts(code),
  debit REAL DEFAULT 0, credit REAL DEFAULT 0);
CREATE TABLE IF NOT EXISTS invoices (
  id INTEGER PRIMARY KEY, inv_no TEXT UNIQUE, kind TEXT NOT NULL CHECK(kind IN ('AR','AP')), partner_id INTEGER REFERENCES partners(id),
  date TEXT, due_date TEXT, amount REAL DEFAULT 0, paid REAL DEFAULT 0, ref_type TEXT, ref_id INTEGER);
CREATE TABLE IF NOT EXISTS issues (
  id INTEGER PRIMARY KEY, issue_no TEXT UNIQUE, title TEXT NOT NULL, type TEXT NOT NULL, severity TEXT DEFAULT '중', status TEXT DEFAULT 'OPEN',
  dept_id INTEGER REFERENCES departments(id), item_id INTEGER REFERENCES items(id), equipment_id INTEGER REFERENCES equipment(id),
  occurred_at TEXT, resolved_at TEXT, description TEXT, analysis TEXT, analyzed_by TEXT);
CREATE TABLE IF NOT EXISTS tasks (
  id INTEGER PRIMARY KEY, title TEXT NOT NULL, dept_id INTEGER REFERENCES departments(id), due_date TEXT, priority TEXT DEFAULT '보통',
  status TEXT DEFAULT 'TODO', source_type TEXT, source_id INTEGER, note TEXT, created_at TEXT, done_at TEXT);
CREATE TABLE IF NOT EXISTS comments (
  id INTEGER PRIMARY KEY, target_type TEXT NOT NULL, target_id INTEGER NOT NULL, dept_id INTEGER REFERENCES departments(id), body TEXT NOT NULL, created_at TEXT);
CREATE TABLE IF NOT EXISTS documents (
  id INTEGER PRIMARY KEY, doc_no TEXT UNIQUE, title TEXT NOT NULL, doc_type TEXT DEFAULT '일반', dept_id INTEGER REFERENCES departments(id),
  created_at TEXT, file_name TEXT, content TEXT, summary TEXT, analysis TEXT, analyzed_by TEXT);
CREATE TABLE IF NOT EXISTS doc_shares (
  doc_id INTEGER NOT NULL REFERENCES documents(id), dept_id INTEGER NOT NULL REFERENCES departments(id),
  relevance REAL DEFAULT 0.5, reason TEXT, status TEXT DEFAULT 'SHARED', shared_at TEXT, read_at TEXT, PRIMARY KEY(doc_id, dept_id));
CREATE TABLE IF NOT EXISTS doc_links (
  id INTEGER PRIMARY KEY, doc_id INTEGER NOT NULL REFERENCES documents(id), entity_type TEXT NOT NULL, entity_id INTEGER NOT NULL, label TEXT);
CREATE TABLE IF NOT EXISTS activity_log (
  id INTEGER PRIMARY KEY, ts TEXT NOT NULL, dept_id INTEGER, action TEXT, target_type TEXT, target_id INTEGER, message TEXT);
CREATE TABLE IF NOT EXISTS safety_checks (
  id INTEGER PRIMARY KEY, date TEXT NOT NULL, item TEXT NOT NULL, result TEXT NOT NULL, note TEXT, dept_id INTEGER REFERENCES departments(id));
CREATE VIEW IF NOT EXISTS v_stock AS
  SELECT i.id AS item_id, i.code, i.name, i.type, i.unit, i.std_cost, i.safety_stock, i.location,
         COALESCE((SELECT SUM(m.qty) FROM stock_moves m WHERE m.item_id = i.id), 0) AS on_hand
  FROM items i;
`;

export const ACCOUNTS: [string, string, string][] = [
  ['1010', '현금및예금', 'ASSET'], ['1100', '매출채권', 'ASSET'], ['1400', '원재료·재공품', 'ASSET'], ['1450', '제품', 'ASSET'],
  ['2100', '매입채무', 'LIAB'], ['3000', '자본금', 'EQUITY'], ['4100', '제품매출', 'REV'], ['5000', '매출원가', 'COGS'],
  ['5100', '노무비', 'EXP'], ['5200', '제조경비', 'EXP'], ['5300', '불량손실', 'EXP'], ['5400', '재고조정손익', 'EXP'],
  ['5500', '운반비', 'EXP'], ['5600', '보전비', 'EXP'], ['5900', '제조원가 대체', 'EXP'],
];

/** Table descriptions shown as tooltips in the data manager and fed to the LLM as schema context. */
export const TABLE_INFO: Record<string, { label: string; desc: string; editable?: boolean }> = {
  departments: { label: '부서', desc: '회사의 부서와 담당 기능(functions)', editable: true },
  employees: { label: '직원', desc: '직원 명부. 소속 부서와 근무조', editable: true },
  partners: { label: '거래처', desc: '공급처(supplier)와 고객사(customer)', editable: true },
  items: { label: '품목', desc: '제품(FG), 반제품(WIP), 자재(RM) 마스터', editable: true },
  bom: { label: 'BOM', desc: '부모 품목 1단위를 만드는 데 드는 자식 품목 수량', editable: true },
  equipment: { label: '설비', desc: '설비 마스터와 표준 사이클타임', editable: true },
  stock_moves: { label: '재고 원장', desc: '모든 입출고 기록. 현재고는 이 표의 합계입니다' },
  purchase_orders: { label: '발주서', desc: '공급처 발주 헤더' },
  po_lines: { label: '발주 품목', desc: '발주서별 품목과 입고 수량' },
  sales_orders: { label: '수주', desc: '고객 주문 헤더' },
  so_lines: { label: '수주 품목', desc: '수주별 품목과 출하 수량' },
  work_orders: { label: '작업지시', desc: '생산 지시와 진행 수량' },
  prod_logs: { label: '생산 실적', desc: '일자·근무조별 양품/불량/가동/비가동' },
  maint_events: { label: '보전 이력', desc: 'BM(고장), PM(예방) 기록' },
  inspections: { label: '품질 검사', desc: 'IQC/PQC/OQC 검사 결과' },
  spc_samples: { label: 'SPC 측정값', desc: '관리도용 측정 데이터', editable: true },
  shipments: { label: '출하', desc: '출하·배송 헤더' },
  shipment_lines: { label: '출하 품목', desc: '출하별 품목과 수량' },
  invoices: { label: '채권·채무', desc: 'AR(매출채권), AP(매입채무)' },
  journal_entries: { label: '전표', desc: '회계 전표 헤더' },
  je_lines: { label: '전표 분개', desc: '계정별 차변·대변' },
  accounts: { label: '계정과목', desc: '계정 코드표' },
  issues: { label: '이슈', desc: '현장 이슈와 AI 분석 결과' },
  tasks: { label: '부서 할 일', desc: '이슈·문서에서 만들어진 부서별 조치' },
  comments: { label: '협업 코멘트', desc: '이슈·문서에 남긴 부서별 의견' },
  documents: { label: '문서', desc: '부서 문서와 분석 결과' },
  doc_shares: { label: '문서 공유', desc: '문서를 공유받은 부서와 확인 상태' },
  doc_links: { label: '문서 연결', desc: '문서에서 찾은 품목·거래처·설비' },
  activity_log: { label: '활동 기록', desc: '부서별 처리 이력' },
  safety_checks: { label: '안전 점검', desc: '일상 안전 점검 결과' },
};
