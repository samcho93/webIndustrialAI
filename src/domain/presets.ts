export interface MaterialSpec { name: string; unit: string; price: number; lead: number; perUnit: number }
export interface ProductSpec { name: string; price: number; monthly: number; materials: MaterialSpec[]; sub?: { name: string; materials: number[] } }
export interface DeptSpec { code: string; name: string; functions: string; headcount: number; description?: string }
export interface CompanyProfile {
  name: string; industryKey: string; industryLabel: string; description: string; employees: number;
  departments: DeptSpec[]; products: ProductSpec[];
  equipment: { name: string; line: string }[];
  suppliers: string[]; customers: string[]; defects: string[];
  spc: { name: string; target: number; tol: number; unit: string };
  painPoints: string[]; dataMode: 'sample' | 'master';
}
export interface IndustryPreset {
  key: string; label: string; desc: string; process: string;
  products: ProductSpec[]; equipment: string[]; suppliers: string[]; customers: string[]; defects: string[];
  spc: CompanyProfile['spc'];
}

const m = (name: string, unit: string, price: number, lead: number, perUnit: number): MaterialSpec => ({ name, unit, price, lead, perUnit });

export const INDUSTRIES: IndustryPreset[] = [
  { key: 'auto', label: '자동차 부품', desc: '프레스·용접으로 차체 부품을 양산', process: '프레스 → 용접 → 도장 → 검사',
    products: [
      { name: '도어 힌지 브라켓', price: 8500, monthly: 12000, materials: [m('냉연강판 SPCC 2.0t', 'KG', 1150, 14, 1.2), m('볼트 M8', 'EA', 45, 7, 4), m('분체도료 블랙', 'KG', 8200, 10, 0.03)] },
      { name: '시트 레일 어셈블리', price: 24000, monthly: 6000, materials: [m('고장력강 SPFH590', 'KG', 1680, 21, 2.4), m('베어링 볼 6mm', 'EA', 28, 14, 24), m('그리스 NLGI2', 'KG', 12500, 10, 0.02)] },
      { name: '머플러 행거', price: 3800, monthly: 18000, materials: [m('스테인리스 와이어 6Φ', 'KG', 4200, 14, 0.25), m('EPDM 고무 부싱', 'EA', 320, 10, 2)] },
    ],
    equipment: ['프레스 200T', '프레스 400T', '로봇 용접기', '도장 라인', '최종 검사기'],
    suppliers: ['한빛철강', '동우패스너', '세진케미칼', '대영베어링'], customers: ['미래모터스', '현성오토시스템', '글로벌카파츠'],
    defects: ['치수 불량', '용접 불량', '도장 불량', '찍힘', '버(Burr)'], spc: { name: '홀 피치', target: 42.0, tol: 0.15, unit: 'mm' } },
  { key: 'electronics', label: '전자·PCB 조립', desc: 'SMT 실장과 조립으로 전자 모듈 생산', process: 'SMT → 리플로우 → AOI → 조립 → 기능검사',
    products: [
      { name: 'IoT 컨트롤러 보드', price: 42000, monthly: 3000, materials: [m('MCU 32bit', 'EA', 6800, 56, 1), m('PCB 4Layer', 'EA', 3200, 21, 1), m('MLCC 0402', 'EA', 8, 28, 48), m('무연 솔더 페이스트', 'G', 180, 14, 2.5)] },
      { name: '전원 모듈 24V', price: 18500, monthly: 5000, materials: [m('전력 트랜스', 'EA', 3900, 35, 1), m('PCB 2Layer', 'EA', 1100, 14, 1), m('전해 콘덴서', 'EA', 240, 21, 6)] },
      { name: '센서 인터페이스 보드', price: 27500, monthly: 2500, materials: [m('ADC 16bit', 'EA', 4100, 42, 1), m('PCB 2Layer 소형', 'EA', 800, 14, 1), m('커넥터 8P', 'EA', 310, 14, 2)] },
    ],
    equipment: ['SMT 마운터 1호', 'SMT 마운터 2호', '리플로우 오븐', 'AOI 검사기', '기능 검사대'],
    suppliers: ['아이씨월드', '테크PCB', '한솔전자부품', '솔더텍'], customers: ['스마트팩토리솔루션', '넥스트IoT', '그린에너지시스템'],
    defects: ['납땜 불량', '부품 미삽', '쇼트', '기능 불량', '극성 오류'], spc: { name: '솔더 페이스트 두께', target: 120, tol: 15, unit: 'μm' } },
  { key: 'food', label: '식품 가공', desc: '배합·살균·포장 공정의 유통기한 관리 품목', process: '입고검사 → 배합 → 살균 → 포장 → 출하',
    products: [
      { name: '두유 음료 190ml', price: 680, monthly: 240000, materials: [m('국산 대두', 'KG', 4300, 10, 0.03), m('액상과당', 'KG', 980, 7, 0.012), m('무균팩 190ml', 'EA', 95, 14, 1)] },
      { name: '단호박 스프 160g', price: 1450, monthly: 80000, materials: [m('단호박 페이스트', 'KG', 3100, 10, 0.09), m('유크림', 'KG', 6800, 5, 0.012), m('스탠딩 파우치', 'EA', 130, 14, 1)] },
      { name: '현미 그래놀라 300g', price: 4900, monthly: 30000, materials: [m('현미 플레이크', 'KG', 3600, 7, 0.18), m('아몬드 슬라이스', 'KG', 12800, 21, 0.03), m('지퍼 스탠드백', 'EA', 210, 14, 1)] },
    ],
    equipment: ['배합 탱크', 'UHT 살균기', '무균 충전기', '파우치 포장기', '금속 검출기'],
    suppliers: ['청정농산', '대한당류', '그린패키지', '해늘유업'], customers: ['온누리마트', '바른밥상유통', '프레시웨이몰'],
    defects: ['포장 불량', '이물 검출', '중량 미달', '살균 미달', '라벨 오류'], spc: { name: '충전 중량', target: 192, tol: 3, unit: 'g' } },
  { key: 'chemical', label: '화학·도료', desc: '배치 공정 중심의 정밀화학·도료 생산', process: '원료 계량 → 반응 → 여과 → 충전 → 품질 판정',
    products: [
      { name: '수성 우레탄 도료 18L', price: 86000, monthly: 2500, materials: [m('우레탄 수지', 'KG', 5200, 21, 9), m('이산화티타늄', 'KG', 4700, 28, 3), m('첨가제 패키지', 'KG', 15800, 14, 0.4), m('18L 페일', 'EA', 2400, 10, 1)] },
      { name: '산업용 탈지제 20L', price: 48000, monthly: 3500, materials: [m('계면활성제', 'KG', 3300, 14, 3), m('수산화나트륨', 'KG', 760, 7, 2.5), m('20L 말통', 'EA', 1900, 10, 1)] },
      { name: '방청유 4L', price: 19500, monthly: 6000, materials: [m('기유 150N', 'L', 1650, 14, 3.4), m('방청 첨가제', 'KG', 9400, 21, 0.2), m('4L 캔', 'EA', 950, 10, 1)] },
    ],
    equipment: ['반응기 R-101', '반응기 R-102', '여과기', '자동 충전기', '점도 측정기'],
    suppliers: ['대륙케미칼', '티타늄코리아', '우성용기', '정우화학'], customers: ['동방코팅', '한국방청', '금강산업설비'],
    defects: ['점도 이탈', '색차 불량', 'pH 이탈', '충전량 미달', '이물 혼입'], spc: { name: '점도', target: 85, tol: 6, unit: 'KU' } },
  { key: 'cnc', label: '금속 정밀 가공', desc: 'CNC 가공 중심의 다품종 소량 부품 생산', process: '소재 절단 → 선반 → 머시닝 → 표면처리 → 검사',
    products: [
      { name: '유압 밸브 블록', price: 68000, monthly: 900, materials: [m('알루미늄 A6061 블록', 'KG', 7400, 14, 2.6), m('O링 세트', 'SET', 1800, 10, 1), m('아노다이징 외주비', 'EA', 4200, 7, 1)] },
      { name: '정밀 샤프트 Φ20', price: 15500, monthly: 2800, materials: [m('SCM440 환봉', 'KG', 2900, 14, 0.9), m('경질 크롬 도금 외주', 'EA', 1900, 7, 1)] },
      { name: '기어 하우징', price: 39000, monthly: 1200, materials: [m('주철 FC250 소재', 'EA', 11800, 21, 1), m('베어링 6205', 'EA', 2600, 14, 2)] },
    ],
    equipment: ['CNC 선반 1호', 'CNC 선반 2호', '5축 머시닝센터', '연삭기', '3차원 측정기'],
    suppliers: ['서진메탈', '대림특수강', '우진표면처리', '신흥베어링'], customers: ['태광유압', '동양로보틱스', '한양정밀기계'],
    defects: ['치수 초과', '면조도 불량', '공구 파손 흔적', '도금 불량', '이종 혼입'], spc: { name: '외경', target: 20.0, tol: 0.02, unit: 'mm' } },
  { key: 'machine', label: '기계·장비 조립', desc: '서브 조립과 최종 조립 중심의 장비 생산', process: '부품 입고 → 서브 조립 → 최종 조립 → 시운전 → 출하',
    products: [
      { name: '컨베이어 유닛 2M', price: 2850000, monthly: 45, sub: { name: '구동부 서브어셈블리', materials: [0, 1] }, materials: [m('감속 모터 0.75kW', 'EA', 420000, 28, 1), m('구동 롤러', 'EA', 48000, 14, 2), m('알루미늄 프로파일', 'M', 22000, 10, 16), m('PVC 벨트', 'M', 31000, 14, 4.2)] },
      { name: '소형 포장기', price: 7400000, monthly: 12, sub: { name: '제어반 서브어셈블리', materials: [0, 1] }, materials: [m('PLC 유닛', 'EA', 680000, 35, 1), m('터치 HMI', 'EA', 540000, 28, 1), m('서보 모터 세트', 'SET', 890000, 42, 2), m('스테인리스 프레임', 'SET', 760000, 21, 1)] },
    ],
    equipment: ['서브 조립 셀', '최종 조립 라인 A', '최종 조립 라인 B', '시운전 스테이션'],
    suppliers: ['대성모터', '오토닉스코리아상사', '한국프로파일', '코리아벨트'], customers: ['제일물류시스템', '한결식품', '동서패키징'],
    defects: ['조립 누락', '배선 오류', '이음 발생', '치수 간섭', '시운전 실패'], spc: { name: '벨트 장력', target: 55, tol: 5, unit: 'N' } },
  { key: 'plastic', label: '플라스틱 사출', desc: '사출 성형과 후가공 중심의 양산', process: '건조 → 사출 → 트리밍 → 인쇄 → 포장',
    products: [
      { name: '가전 전면 커버', price: 2300, monthly: 40000, materials: [m('ABS 수지 흑색', 'KG', 2350, 14, 0.32), m('마스터배치', 'KG', 7800, 10, 0.006), m('보호 필름', 'EA', 38, 7, 1)] },
      { name: '화장품 캡', price: 310, monthly: 300000, materials: [m('PP 수지', 'KG', 1620, 14, 0.012), m('색상 마스터배치', 'KG', 9100, 10, 0.0003)] },
      { name: '공구함 본체', price: 6200, monthly: 9000, materials: [m('HIPS 수지', 'KG', 2050, 14, 1.1), m('금속 힌지', 'EA', 190, 10, 2)] },
    ],
    equipment: ['사출기 180T', '사출기 350T', '사출기 650T', '패드 인쇄기', '자동 포장기'],
    suppliers: ['한화수지상사', '칼라텍', '대진필름', '성보금속'], customers: ['코웰가전', '뷰티패키지', '하나공구'],
    defects: ['미성형', '플래시', '흑점', '수축(Sink)', '웰드라인'], spc: { name: '제품 중량', target: 118, tol: 1.5, unit: 'g' } },
  { key: 'apparel', label: '섬유·봉제', desc: '재단·봉제 중심의 납기 민감 생산', process: '원단 검사 → 재단 → 봉제 → 마감 → 포장',
    products: [
      { name: '방한 작업복 상의', price: 38000, monthly: 6000, materials: [m('옥스포드 원단', 'YD', 3900, 21, 2.2), m('충전재', 'KG', 8200, 14, 0.25), m('YKK 지퍼', 'EA', 720, 14, 1)] },
      { name: '안전 조끼', price: 12500, monthly: 15000, materials: [m('메쉬 원단', 'YD', 1800, 14, 1.1), m('반사 테이프', 'M', 420, 10, 3), m('벨크로', 'M', 310, 7, 0.4)] },
      { name: '기능성 티셔츠', price: 15800, monthly: 12000, materials: [m('쿨맥스 원단', 'YD', 3200, 21, 1.4), m('봉사', 'CONE', 3800, 7, 0.02)] },
    ],
    equipment: ['자동 재단기', '봉제 라인 1', '봉제 라인 2', '마감·검침기'],
    suppliers: ['대구직물', '동일부자재', '한라테이프', '미성실업'], customers: ['세이프웨어', '코리아유니폼', '에코스포츠'],
    defects: ['봉제 불량', '오염', '치수 불량', '바늘 검출', '색상 차이'], spc: { name: '봉제 땀수', target: 12, tol: 1, unit: '땀/인치' } },
];

export const FUNCTIONS: Record<string, { name: string; desc: string; share: number }> = {
  SALES: { name: '영업', desc: '수주, 납기 협의, 고객 대응', share: 0.06 },
  PLAN: { name: '생산관리', desc: '생산 계획, 일정, 소요량 관리', share: 0.05 },
  PROD: { name: '생산', desc: '작업 수행과 실적 등록', share: 0.5 },
  MAT: { name: '자재·구매', desc: '발주, 공급처, 입고 관리', share: 0.06 },
  WH: { name: '창고·재고', desc: '입출고와 재고 정확도', share: 0.05 },
  LOG: { name: '물류', desc: '출하, 배차, 납품', share: 0.04 },
  QA: { name: '품질', desc: '검사, SPC, 부적합 조치', share: 0.07 },
  MAINT: { name: '설비보전', desc: '고장 수리, 예방 보전', share: 0.04 },
  RND: { name: '기술·개발', desc: 'BOM, 공정 표준, 설계 변경', share: 0.05 },
  ACC: { name: '회계·원가', desc: '채권·채무, 원가, 손익', share: 0.03 },
  HR: { name: '인사·총무', desc: '인력, 근무, 교육', share: 0.03 },
  EHS: { name: '안전·환경', desc: '안전 점검, 사고 예방', share: 0.02 },
};

/** Small firms combine functions in one team; tools and data flows follow functions, not team names. */
export function suggestDepartments(employees: number): DeptSpec[] {
  const headcount = (share: number) => Math.max(1, Math.round(employees * share));
  if (employees < 30) {
    const groups: [string, string, string[]][] = [
      ['D_OFFICE', '경영관리팀', ['ACC', 'HR', 'EHS']],
      ['D_SALES', '영업팀', ['SALES']],
      ['D_SCM', '자재물류팀', ['MAT', 'WH', 'LOG']],
      ['D_PROD', '생산팀', ['PROD', 'PLAN', 'MAINT']],
      ['D_QA', '품질기술팀', ['QA', 'RND']],
    ];
    const list = groups.map(([code, name, funcs]) => ({
      code, name, functions: funcs.join(','),
      headcount: headcount(funcs.reduce((s, f) => s + FUNCTIONS[f].share, 0)),
      description: funcs.map((f) => FUNCTIONS[f].name).join(', ') + ' 담당',
    }));
    fitHeadcount(list, employees, 'D_PROD');
    return list;
  }
  const list = Object.entries(FUNCTIONS).map(([code, f]) => ({
    code, name: f.name + (employees >= 100 ? '부' : '팀'), functions: code, headcount: headcount(f.share), description: f.desc,
  }));
  fitHeadcount(list, employees, 'PROD');
  return list;
}
function fitHeadcount(list: DeptSpec[], total: number, main: string) {
  const others = list.filter((d) => d.code !== main).reduce((s, d) => s + d.headcount, 0);
  const target = list.find((d) => d.code === main);
  if (target) target.headcount = Math.max(1, total - others);
}

export const PAIN_POINTS = [
  { key: 'stockout', label: '자재 결품으로 라인이 자주 멈춤', tools: ['mrp', 'purchase', 'stockopt'] },
  { key: 'excess', label: '재고가 많아 자금이 묶임', tools: ['stockopt', 'inventory', 'forecast'] },
  { key: 'late', label: '납기 지연이 잦음', tools: ['schedule', 'sales', 'shipping'] },
  { key: 'quality', label: '불량률이 높거나 원인을 모름', tools: ['inspection', 'spc', 'supplier'] },
  { key: 'downtime', label: '설비 고장이 잦음', tools: ['maint', 'oee'] },
  { key: 'cost', label: '제품별 원가·손익을 모름', tools: ['costing', 'pnl', 'receivables'] },
  { key: 'silo', label: '부서 간 정보 공유가 안 됨', tools: ['workorders', 'workforce', 'safety'] },
  { key: 'manual', label: '엑셀·수기 문서가 흩어져 있음', tools: ['inventory', 'workorders', 'inspection'] },
];

export function profileFromPreset(preset: IndustryPreset, name: string, employees: number): CompanyProfile {
  // Sized so monthly revenue per employee lands near the typical Korean manufacturer (about 22M KRW).
  const rawRevenue = preset.products.reduce((s, p) => s + p.price * p.monthly, 0);
  const scale = (employees * 22_000_000) / rawRevenue;
  return {
    name, industryKey: preset.key, industryLabel: preset.label, description: preset.desc, employees,
    departments: suggestDepartments(employees),
    products: preset.products.map((p) => ({ ...p, monthly: Math.max(1, Math.round(p.monthly * scale)) })),
    equipment: preset.equipment.map((n, i) => ({ name: n, line: `L${Math.floor(i / 2) + 1}` })),
    suppliers: preset.suppliers, customers: preset.customers, defects: preset.defects, spc: preset.spc,
    painPoints: [], dataMode: 'sample',
  };
}

/** Normalises an LLM-proposed profile so bad or missing fields cannot break seeding. */
export function sanitizeProfile(raw: any, base: CompanyProfile): CompanyProfile {
  const num = (v: any, d: number) => (Number.isFinite(+v) && +v > 0 ? +v : d);
  const strs = (v: any, d: string[]) => (Array.isArray(v) && v.length ? v.map(String).slice(0, 12) : d);
  const products: ProductSpec[] = Array.isArray(raw?.products) && raw.products.length
    ? raw.products.slice(0, 10).map((p: any, i: number) => ({
        name: String(p.name || `제품 ${i + 1}`), price: num(p.price, 10000), monthly: num(p.monthly, 1000),
        materials: Array.isArray(p.materials) && p.materials.length
          ? p.materials.slice(0, 8).map((x: any) => m(String(x.name || '자재'), String(x.unit || 'EA'), num(x.price, 1000), Math.round(num(x.lead, 14)), num(x.perUnit, 1)))
          : base.products[0].materials,
      }))
    : base.products;
  const departments: DeptSpec[] = Array.isArray(raw?.departments) && raw.departments.length
    ? raw.departments.slice(0, 20).map((d: any, i: number) => ({
        code: /^[A-Z0-9_]{2,16}$/.test(String(d.code)) ? String(d.code) : `D_${i + 1}`,
        name: String(d.name || `부서 ${i + 1}`),
        functions: String(d.functions || '').split(',').map((s) => s.trim()).filter((f) => FUNCTIONS[f]).join(','),
        headcount: Math.round(num(d.headcount, 1)), description: String(d.description || ''),
      }))
    : base.departments;
  // Every business function must have an owner, otherwise tool routing and flows lose a node.
  const covered = new Set(departments.flatMap((d) => d.functions.split(',').filter(Boolean)));
  const missing = Object.keys(FUNCTIONS).filter((f) => !covered.has(f));
  if (missing.length) {
    const target = departments.find((d) => d.functions.split(',').includes('PROD')) ?? departments[0];
    target.functions = [target.functions, ...missing].filter(Boolean).join(',');
  }
  const eq = Array.isArray(raw?.equipment) && raw.equipment.length
    ? raw.equipment.slice(0, 12).map((e: any, i: number) => (typeof e === 'string' ? { name: e, line: `L${Math.floor(i / 2) + 1}` } : { name: String(e.name || `설비 ${i + 1}`), line: String(e.line || `L${Math.floor(i / 2) + 1}`) }))
    : base.equipment;
  const spc = raw?.spc && raw.spc.name ? { name: String(raw.spc.name), target: num(raw.spc.target, 100), tol: num(raw.spc.tol, 5), unit: String(raw.spc.unit || '') } : base.spc;
  return {
    ...base, name: String(raw?.name || base.name), description: String(raw?.description || base.description),
    industryLabel: String(raw?.industryLabel || base.industryLabel), employees: Math.round(num(raw?.employees, base.employees)),
    departments, products, equipment: eq, spc,
    suppliers: strs(raw?.suppliers, base.suppliers), customers: strs(raw?.customers, base.customers), defects: strs(raw?.defects, base.defects),
  };
}
