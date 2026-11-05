import { useEffect, useLayoutEffect, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { Bot, Boxes, BookOpen, Building2, ChevronDown, CircleHelp, ClipboardList, CloudOff, Database, Factory, FileText, Gauge, Inbox as InboxIcon, Loader2, Menu, Moon, Network, RefreshCw, Settings, Stethoscope, Sun, TriangleAlert, Wrench, X } from 'lucide-react';
import { all, closeCompany, currentCompany, reopenLast, syncState, useDataVersion, useQuery } from './db/engine';
import { isLlmReady, providerLabel, useLlm } from './ai/llm';
import { AREAS, TOOLS, toolById } from './tools/catalog';
import { Tip, Toaster, go, useRoute } from './ui/kit';
import { applyTheme, getTheme, restoreDept, setDept, useSession, type Theme } from './ui/session';
import { CompaniesPage } from './pages/Companies';
import { Dashboard, Diagnosis, Inbox, ToolsHub } from './pages/Overview';
import { IssuesPage } from './pages/Issues';
import { DocumentsPage } from './pages/Documents';
import { GraphPage } from './pages/Graph';
import { CopilotPage } from './pages/Copilot';
import { ScenarioCoach, TutorialsPage } from './pages/Tutorials';
import { DataPage, SettingsPage } from './pages/Settings';
import { ForecastTool, InventoryTool, MrpTool, PurchaseTool, SalesTool, StockOptTool, SupplierTool } from './tools/supply';
import { InspectionTool, MaintTool, OeeTool, ScheduleTool, ShippingTool, SpcTool, WorkOrdersTool } from './tools/shopfloor';
import { CostingTool, PnlTool, ReceivablesTool, SafetyTool, WorkforceTool } from './tools/backoffice';

const TOOL_PAGES: Record<string, () => ReactNode> = {
  mrp: MrpTool, purchase: PurchaseTool, supplier: SupplierTool, inventory: InventoryTool, stockopt: StockOptTool, sales: SalesTool, forecast: ForecastTool,
  workorders: WorkOrdersTool, schedule: ScheduleTool, oee: OeeTool, inspection: InspectionTool, spc: SpcTool, maint: MaintTool, shipping: ShippingTool,
  costing: CostingTool, receivables: ReceivablesTool, pnl: PnlTool, workforce: WorkforceTool, safety: SafetyTool,
};

const TOUR: { sel: string; title: string; body: string }[] = [
  { sel: '[data-tour=dept]', title: '현재 부서', body: '지금 어느 부서로 일하는지 고릅니다. 협업함과 의견 작성자가 이 부서 기준으로 바뀝니다.' },
  { sel: '[data-tour=overview]', title: '현황 파악', body: '대시보드와 현장 진단으로 공장 상태를 보고, 협업함에서 우리 부서의 할 일을 처리합니다.' },
  { sel: '[data-tour=tools]', title: '업무 도구', body: '자재, 재고, 생산, 품질, 물류, 회계 도구가 영역별로 있습니다. 메뉴에 마우스를 올리면 말풍선으로 설명이 나옵니다.' },
  { sel: '[data-tour=collab]', title: '협업과 AI', body: '이슈를 등록해 AI 분석을 받고, 문서를 부서에 공유하고, 연결 맵으로 관계를 봅니다.' },
  { sel: '[data-tour=learn]', title: '튜토리얼', body: '실제 데이터로 따라 하는 실습과 도구별 문제 해결 사례가 있습니다. 처음이라면 여기부터 시작하세요.' },
  { sel: '[data-tour=ai]', title: 'AI 연결 상태', body: 'Claude API, Claude CLI, 사내 LLM을 연결합니다. 연결 전에도 규칙 기반 분석은 동작합니다.' },
];

function Tour({ onClose }: { onClose: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const step = TOUR[i];
  useLayoutEffect(() => {
    const el = document.querySelector(step.sel);
    el?.scrollIntoView({ block: 'nearest' });
    setRect(el ? el.getBoundingClientRect() : null);
  }, [i, step.sel]);
  const pad = 6;
  const cardTop = rect ? Math.min(innerHeight - 220, Math.max(12, rect.top)) : 120;
  const toRight = rect ? rect.right + 340 < innerWidth : false;
  const cardLeft = rect ? (toRight ? rect.right + 18 : Math.max(12, Math.min(rect.left, innerWidth - 332))) : 120;
  const below = rect && !toRight;
  return createPortal(
    <div className="tour" role="dialog" aria-label="화면 안내">
      {rect && <div className="tour-hole" style={{ top: rect.top - pad, left: rect.left - pad, width: rect.width + pad * 2, height: rect.height + pad * 2 }} />}
      <div className="tour-card" style={{ top: below ? Math.min(rect!.bottom + 14, innerHeight - 200) : cardTop, left: cardLeft }}>
        <small>{i + 1} / {TOUR.length}</small>
        <h4>{step.title}</h4>
        <p>{step.body}</p>
        <footer>
          <button className="btn ghost sm" onClick={onClose}>건너뛰기</button>
          <button className="btn primary sm" onClick={() => (i === TOUR.length - 1 ? onClose() : setI(i + 1))}>{i === TOUR.length - 1 ? '시작하기' : '다음'}</button>
        </footer>
      </div>
    </div>, document.body);
}

function NavItem({ to, icon, label, tip, route, badge, onNavigate }: { to: string; icon?: ReactNode; label: string; tip: string; route: string; badge?: number; onNavigate?: () => void }) {
  const active = route === to || (to !== 'tools' && route.startsWith(to + '/'));
  return (
    <Tip text={tip} side="right" block>
      <a className={active ? 'nav-item on' : 'nav-item'} href={`#/${to}`} aria-current={active ? 'page' : undefined} onClick={onNavigate}>
        {icon}<span>{label}</span>{!!badge && <em>{badge}</em>}
      </a>
    </Tip>
  );
}

function Sidebar({ route, open, onClose }: { route: string; open: boolean; onClose: () => void }) {
  const { deptId } = useSession();
  const counts = useQuery<any>("SELECT (SELECT COUNT(*) FROM tasks WHERE dept_id=? AND status<>'DONE') + (SELECT COUNT(*) FROM doc_shares WHERE dept_id=? AND status<>'ACK') AS inbox, (SELECT COUNT(*) FROM issues WHERE status NOT IN ('RESOLVED','CLOSED')) AS issues", [deptId ?? 0, deptId ?? 0])[0];
  const current = route.startsWith('tools/') ? toolById(route.slice(6))?.area : null;
  const [expanded, setExpanded] = useState<Record<string, boolean>>({});
  useEffect(() => { if (current) setExpanded((e) => ({ ...e, [current]: true })); }, [current]);
  return (
    <>
      {open && <div className="side-scrim" onClick={onClose} />}
      <nav className={open ? 'sidebar open' : 'sidebar'} aria-label="주 메뉴">
        <button className="brand" onClick={() => go('dashboard')}><span className="brand-mark"><Factory size={16} /></span><span>FactoryMind</span></button>
        <div className="nav-scroll">
          <div data-tour="overview" className="nav-group">
            <div className="nav-title">현황</div>
            <NavItem onNavigate={onClose} route={route} to="dashboard" icon={<Gauge size={16} />} label="대시보드" tip="매출, OEE, 납기, 불량, 재고, 이슈를 한눈에 봅니다" />
            <NavItem onNavigate={onClose} route={route} to="diagnosis" icon={<Stethoscope size={16} />} label="현장 진단" tip="실제 수치로 영역별 문제를 찾고 맞춤 도구를 추천합니다" />
            <NavItem onNavigate={onClose} route={route} to="inbox" icon={<InboxIcon size={16} />} label="협업함" tip="현재 부서의 할 일, 공유 문서, 관련 이슈를 모아 봅니다" badge={counts?.inbox} />
          </div>
          <div data-tour="tools" className="nav-group">
            <div className="nav-title">업무 도구</div>
            <NavItem onNavigate={onClose} route={route} to="tools" icon={<Boxes size={16} />} label="전체 도구" tip={`${TOOLS.length}개 도구를 영역별로 봅니다`} />
            {AREAS.map((a) => (
              <div key={a.key}>
                <Tip text={a.tip} side="right" block>
                  <button className={current === a.key ? 'nav-area on' : 'nav-area'} aria-expanded={!!expanded[a.key]} onClick={() => setExpanded((e) => ({ ...e, [a.key]: !e[a.key] }))}>
                    <span>{a.label}</span><ChevronDown size={13} style={{ transform: expanded[a.key] ? 'rotate(180deg)' : undefined }} />
                  </button>
                </Tip>
                {expanded[a.key] && TOOLS.filter((t) => t.area === a.key).map((t) => <NavItem onNavigate={onClose} key={t.id} route={route} to={`tools/${t.id}`} label={t.name} tip={t.tip} />)}
              </div>
            ))}
          </div>
          <div data-tour="collab" className="nav-group">
            <div className="nav-title">협업·AI</div>
            <NavItem onNavigate={onClose} route={route} to="issues" icon={<TriangleAlert size={16} />} label="이슈 센터" tip="현장 문제를 등록하고 AI 분석과 부서별 조치를 관리합니다" badge={counts?.issues} />
            <NavItem onNavigate={onClose} route={route} to="documents" icon={<FileText size={16} />} label="문서 허브" tip="문서를 분석해 관련 부서와 연결하고 공유합니다" />
            <NavItem onNavigate={onClose} route={route} to="graph" icon={<Network size={16} />} label="연결 맵" tip="부서, 업무 흐름, 문서, BOM의 연결을 노드로 봅니다" />
            <NavItem onNavigate={onClose} route={route} to="copilot" icon={<Bot size={16} />} label="AI 코파일럿" tip="회사 데이터에 대해 묻고 조치를 제안받습니다" />
          </div>
          <div data-tour="learn" className="nav-group">
            <div className="nav-title">배우기·관리</div>
            <NavItem onNavigate={onClose} route={route} to="tutorials" icon={<BookOpen size={16} />} label="튜토리얼" tip="실습 시나리오와 도구별 사용법, 문제 해결 사례" />
            <NavItem onNavigate={onClose} route={route} to="data" icon={<Database size={16} />} label="데이터 관리" tip="회사 DB의 표 조회, 기준 정보 수정, CSV 가져오기, SQL 조회" />
            <NavItem onNavigate={onClose} route={route} to="settings" icon={<Settings size={16} />} label="설정" tip="AI 연결, 팀 서버, DB 백업" />
          </div>
        </div>
      </nav>
    </>
  );
}

function Topbar({ onMenu, onTour }: { onMenu: () => void; onTour: () => void }) {
  const company = currentCompany()!;
  const { deptId } = useSession();
  const depts = useQuery<any>('SELECT id, name FROM departments ORDER BY id');
  const llm = useLlm();
  const [theme, setThemeState] = useState<Theme>(getTheme());
  const isDark = theme === 'dark' || (theme === 'system' && matchMedia('(prefers-color-scheme: dark)').matches);
  const toggleTheme = () => { const t: Theme = isDark ? 'light' : 'dark'; applyTheme(t); setThemeState(t); };
  return (
    <header className="topbar">
      <button className="icon-btn menu-btn" aria-label="메뉴" onClick={onMenu}><Menu size={19} /></button>
      <Tip text="다른 회사로 전환하거나 새 회사를 만듭니다" side="bottom">
        <button className="company-switch" onClick={() => { void closeCompany().then(() => go('')); }}><Building2 size={15} /><b>{company.name}</b><span>{company.industry}</span></button>
      </Tip>
      <div className="grow" />
      {company.remote && (
        <Tip text={syncState.status === 'offline' ? '서버에 연결되지 않았습니다. 변경 내용은 다시 연결되면 보냅니다' : syncState.status === 'dropped' ? '다른 사용자의 변경과 충돌한 처리 일부가 반영되지 않았습니다. 데이터를 확인해 주세요' : '팀 서버와 동기화 중입니다'} side="bottom">
          <span className={`sync ${syncState.status}`}>{syncState.status === 'offline' ? <CloudOff size={14} /> : syncState.status === 'syncing' ? <Loader2 size={14} className="spin" /> : <RefreshCw size={14} />}{syncState.status === 'offline' ? '오프라인' : syncState.status === 'dropped' ? '충돌 확인' : '동기화'}</span>
        </Tip>
      )}
      <div data-tour="dept" className="dept-pick">
        <Tip text="지금 일하는 부서를 고릅니다. 협업함과 의견 작성자가 바뀝니다" side="bottom">
          <label><ClipboardList size={14} /><select aria-label="현재 부서" value={deptId ?? ''} onChange={(e) => setDept(company.id, Number(e.target.value))}>{depts.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        </Tip>
      </div>
      <div data-tour="ai">
        <Tip text={isLlmReady(llm) ? `${providerLabel(llm)}에 연결되어 있습니다` : 'AI가 연결되지 않아 규칙 기반으로 분석합니다. 눌러서 연결하세요'} side="bottom">
          <button className={isLlmReady(llm) ? 'ai-chip on' : 'ai-chip'} onClick={() => go('settings')}><Bot size={14} /><span>{isLlmReady(llm) ? providerLabel(llm) : 'AI 미연결'}</span></button>
        </Tip>
      </div>
      <Tip text="화면 안내를 다시 봅니다" side="bottom"><button className="icon-btn" aria-label="화면 안내" onClick={onTour}><CircleHelp size={18} /></button></Tip>
      <Tip text={isDark ? '밝은 화면' : '어두운 화면'} side="bottom"><button className="icon-btn" aria-label="테마 전환" onClick={toggleTheme}>{isDark ? <Sun size={18} /> : <Moon size={18} />}</button></Tip>
    </header>
  );
}

function Content({ route }: { route: string }) {
  const [head, sub] = route.split('?')[0].split('/');
  if (head === 'diagnosis') return <Diagnosis />;
  if (head === 'inbox') return <Inbox />;
  if (head === 'tools') {
    if (!sub) return <ToolsHub />;
    const P = TOOL_PAGES[sub];
    return P ? <P /> : <ToolsHub />;
  }
  if (head === 'issues') return <IssuesPage id={sub ? Number(sub) : undefined} />;
  if (head === 'documents') return <DocumentsPage id={sub ? Number(sub) : undefined} />;
  if (head === 'graph') return <GraphPage />;
  if (head === 'copilot') return <CopilotPage />;
  if (head === 'tutorials') return <TutorialsPage />;
  if (head === 'data') return <DataPage />;
  if (head === 'settings') return <SettingsPage />;
  return <Dashboard />;
}

export default function App() {
  useDataVersion();
  const route = useRoute();
  const company = currentCompany();
  const [menu, setMenu] = useState(false);
  const [tour, setTour] = useState(false);
  const [booting, setBooting] = useState(true);
  useEffect(() => { applyTheme(getTheme()); void reopenLast().finally(() => setBooting(false)); }, []);
  useEffect(() => {
    if (!company) return;
    restoreDept(company.id, all<any>('SELECT id FROM departments ORDER BY id').map((d) => d.id));
  }, [company?.id]);
  useEffect(() => { document.querySelector('.main')?.scrollTo(0, 0); setTour(false); }, [route]);
  const opened = () => {
    go('dashboard');
    let seen = false;
    try { seen = !!localStorage.getItem('fm.toured'); localStorage.setItem('fm.toured', '1'); } catch { /* blocked */ }
    if (!seen) setTimeout(() => setTour(true), 700);
  };
  if (booting) return <div className="wizard center-screen"><Loader2 className="spin" size={26} aria-label="불러오는 중" /></div>;
  return (
    <>
      {!company
        ? <>{route === 'settings' ? <div className="solo"><button className="btn ghost" onClick={() => go('')}><X size={15} />닫기</button><SettingsPage /></div> : <CompaniesPage onOpened={opened} />}</>
        : (
          <div className="app">
            <Sidebar route={route} open={menu} onClose={() => setMenu(false)} />
            <div className="main-wrap">
              <Topbar onMenu={() => setMenu(!menu)} onTour={() => setTour(true)} />
              <main className="main" key={company.id}><Content route={route} /></main>
            </div>
            <ScenarioCoach />
            {tour && <Tour onClose={() => setTour(false)} />}
          </div>
        )}
      <Toaster />
    </>
  );
}
