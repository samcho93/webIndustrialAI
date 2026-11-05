import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ArrowRight, Building2, Check, Factory, FileUp, Loader2, Plus, Server, Sparkles, Trash2, Users, X } from 'lucide-react';
import { ReactFlow, Background, type Edge, type Node } from '@xyflow/react';
import { createEmpty, deleteCompany, importCompanyFile, listLocalCompanies, openCompany, persistCompany, remoteList, uuid, getServerConfig, type CompanyMeta } from '../db/engine';
import { FUNCTIONS, INDUSTRIES, PAIN_POINTS, profileFromPreset, suggestDepartments, type CompanyProfile, type DeptSpec, type ProductSpec } from '../domain/presets';
import { seedCompany } from '../domain/seed';
import { designCompany } from '../ai/agent';
import { isLlmReady, providerLabel, useLlm } from '../ai/llm';
import { Badge, Field, Help, Modal, Tip, num, toast, won } from '../ui/kit';
import { LlmForm } from './Settings';

export function CompaniesPage({ onOpened }: { onOpened: () => void }) {
  const [list, setList] = useState<CompanyMeta[]>([]);
  const [wizard, setWizard] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [remoteErr, setRemoteErr] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const refresh = async () => {
    const local = await listLocalCompanies();
    let merged = local.filter((c) => !c.remote);
    if (getServerConfig().url) {
      try {
        const remote = await remoteList();
        merged = [...remote, ...merged.filter((c) => !remote.some((r) => r.id === c.id))];
        setRemoteErr('');
      } catch (e) { setRemoteErr((e as Error).message); }
    }
    setList(merged);
  };
  useEffect(() => { void refresh(); }, []);
  const open = async (c: CompanyMeta) => {
    setBusy(c.id);
    try { await openCompany(c); onOpened(); }
    catch (e) { toast((e as Error).message, 'err'); }
    finally { setBusy(null); }
  };
  const remove = async (c: CompanyMeta) => {
    if (!confirm(`‘${c.name}’의 모든 데이터를 이 브라우저에서 삭제할까요? 되돌릴 수 없습니다.`)) return;
    await deleteCompany(c.id);
    await refresh();
    toast('삭제했습니다');
  };
  const importFile = async (f: File) => {
    try {
      const meta = await importCompanyFile(f.name.replace(/\.[^.]+$/, ''), new Uint8Array(await f.arrayBuffer()));
      await refresh();
      toast(`‘${meta.name}’을 가져왔습니다`);
    } catch (e) { toast((e as Error).message, 'err'); }
  };
  if (wizard) return <Wizard onCancel={() => setWizard(false)} onDone={onOpened} />;
  return (
    <div className="landing">
      <header className="landing-head">
        <div className="brand big"><span className="brand-mark"><Factory size={22} /></span><span>FactoryMind</span></div>
        <h1>우리 공장에 맞는 제조 AI 환경을 만드세요</h1>
        <p>업종, 품목, 직원 수, 부서를 입력하면 회사 전용 DB와 업무 도구가 구성됩니다. 자재부터 회계까지 모든 부서가 같은 데이터로 일하고, 현장 이슈는 AI와 함께 처리합니다.</p>
      </header>
      <div className="landing-actions">
        <button className="btn primary lg" onClick={() => setWizard(true)}><Plus size={18} />새 회사 구축</button>
        <Tip text="다른 PC에서 내보낸 .sqlite 파일을 불러옵니다"><button className="btn ghost lg" onClick={() => fileRef.current?.click()}><FileUp size={18} />DB 파일 가져오기</button></Tip>
        <input ref={fileRef} type="file" accept=".sqlite,.db" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) void importFile(f); e.target.value = ''; }} />
      </div>
      {remoteErr && <div className="callout warn narrow">팀 서버에 연결하지 못했습니다: {remoteErr}</div>}
      {list.length > 0 && (
        <section className="company-grid">
          {list.map((c) => (
            <article key={c.id} className="company-card">
              <button className="company-open" onClick={() => void open(c)} disabled={!!busy}>
                <Building2 size={20} />
                <div>
                  <b>{c.name}</b>
                  <span>{c.industry} · {c.employees ? `${c.employees}명` : '직원 수 미상'}</span>
                </div>
                {busy === c.id ? <Loader2 className="spin" size={16} /> : <ArrowRight size={16} />}
              </button>
              <div className="company-foot">
                {c.remote ? <Badge tone="info"><Server size={11} />팀 공유</Badge> : <Badge>이 브라우저</Badge>}
                {!c.remote && <button className="icon-btn" aria-label={`${c.name} 삭제`} onClick={() => void remove(c)}><Trash2 size={15} /></button>}
              </div>
            </article>
          ))}
        </section>
      )}
      <section className="feature-strip">
        <div><b>회사별 전용 DB</b><span>재고와 회계는 원장 기반이라 모든 수치를 근거 기록까지 추적합니다.</span></div>
        <div><b>도구 19종과 실습 튜토리얼</b><span>자재, 생산, 품질, 물류, 회계까지 실제 처리되는 업무 도구입니다.</span></div>
        <div><b>AI 이슈 처리</b><span>Claude API, Claude CLI, 사내 LLM을 연결해 원인 분석과 부서별 조치를 받습니다.</span></div>
        <div><b>문서 연관 분석과 공유</b><span>문서를 관련 부서와 품목에 연결하고 노드 맵으로 보여줍니다.</span></div>
      </section>
    </div>
  );
}

const STEPS = ['회사 정보', '조직', '품목', '현장 과제', '확인'];

function Wizard({ onCancel, onDone }: { onCancel: () => void; onDone: () => void }) {
  const [step, setStep] = useState(0);
  const [name, setName] = useState('');
  const [industry, setIndustry] = useState(INDUSTRIES[0].key);
  const [employees, setEmployees] = useState(80);
  const [brief, setBrief] = useState('');
  const [profile, setProfile] = useState<CompanyProfile | null>(null);
  const [aiBusy, setAiBusy] = useState(false);
  const [aiMsg, setAiMsg] = useState('');
  const [llmOpen, setLlmOpen] = useState(false);
  const [progress, setProgress] = useState<{ label: string; pct: number } | null>(null);
  const llm = useLlm();
  const abort = useRef<AbortController | null>(null);

  const ensureProfile = () => {
    const preset = INDUSTRIES.find((i) => i.key === industry)!;
    const fresh = profileFromPreset(preset, name.trim() || '우리 회사', employees);
    setProfile((p) => (p && p.industryKey === industry && p.employees === employees ? { ...p, name: name.trim() || p.name } : fresh));
  };
  const aiDesign = async () => {
    if (!brief.trim()) return toast('회사를 설명해 주세요', 'err');
    const preset = INDUSTRIES.find((i) => i.key === industry)!;
    setAiBusy(true); setAiMsg('');
    abort.current = new AbortController();
    try {
      const p = await designCompany(brief, profileFromPreset(preset, name.trim() || '우리 회사', employees), abort.current.signal);
      setProfile(p);
      setName(p.name);
      setEmployees(p.employees);
      setAiMsg(`AI가 부서 ${p.departments.length}개, 제품 ${p.products.length}종, 설비 ${p.equipment.length}대로 구성했습니다. 다음 단계에서 고칠 수 있습니다.`);
    } catch (e) {
      if ((e as Error).name !== 'AbortError') toast((e as Error).message, 'err');
    } finally { setAiBusy(false); }
  };
  const next = () => {
    if (step === 0) {
      if (!name.trim()) return toast('회사명을 입력해 주세요', 'err');
      if (!(employees >= 1)) return toast('직원 수를 입력해 주세요', 'err');
      ensureProfile();
    }
    if (step === 1 && profile) {
      const covered = new Set(profile.departments.flatMap((d) => d.functions.split(',').filter(Boolean)));
      const missing = Object.keys(FUNCTIONS).filter((f) => !covered.has(f));
      if (missing.length) return toast(`담당 부서가 없는 기능: ${missing.map((m) => FUNCTIONS[m].name).join(', ')}`, 'err');
    }
    if (step === 2 && profile && !profile.products.length) return toast('제품을 하나 이상 입력해 주세요', 'err');
    setStep(step + 1);
  };
  const build = async () => {
    if (!profile) return;
    const meta: CompanyMeta = { id: uuid(), name: profile.name, industry: profile.industryLabel, employees: profile.departments.reduce((s, d) => s + d.headcount, 0), createdAt: new Date().toISOString() };
    setProgress({ label: 'DB 생성', pct: 2 });
    await new Promise((r) => setTimeout(r, 30));
    try {
      await createEmpty(meta);
      seedCompany(profile, (label, pct) => setProgress({ label, pct }));
      await persistCompany();
      onDone();
    } catch (e) {
      toast(`구축 실패: ${(e as Error).message}`, 'err');
      setProgress(null);
    }
  };
  const patch = (p: Partial<CompanyProfile>) => setProfile((c) => (c ? { ...c, ...p } : c));

  if (progress) {
    return (
      <div className="wizard center-screen">
        <div className="build-card">
          <Loader2 className="spin" size={28} />
          <h2>{profile?.name} 구축 중</h2>
          <p>{progress.label}</p>
          <div className="meter-track"><div className="meter-fill" style={{ width: `${progress.pct}%` }} /></div>
        </div>
      </div>
    );
  }
  return (
    <div className="wizard">
      <header className="wizard-head">
        <button className="btn ghost" onClick={onCancel}><X size={15} />닫기</button>
        <ol className="stepper">{STEPS.map((s, i) => <li key={s} className={i === step ? 'on' : i < step ? 'done' : ''}><span>{i < step ? <Check size={13} /> : i + 1}</span>{s}</li>)}</ol>
      </header>
      <main className="wizard-body">
        {step === 0 && (
          <>
            <h2>어떤 회사인가요?</h2>
            <div className="form-grid">
              <Field label="회사명"><input autoFocus value={name} onChange={(e) => setName(e.target.value)} placeholder="예: 한빛정밀" /></Field>
              <Field label="직원 수" help="직원 수에 맞춰 부서 구성과 데이터 규모를 제안합니다. 30명 미만이면 기능을 묶은 통합 부서로 시작합니다"><input type="number" min={1} value={employees} onChange={(e) => setEmployees(+e.target.value)} /></Field>
            </div>
            <div className="field-label">제조 업종</div>
            <div className="industry-grid">
              {INDUSTRIES.map((i) => (
                <button key={i.key} className={industry === i.key ? 'industry on' : 'industry'} onClick={() => setIndustry(i.key)} aria-pressed={industry === i.key}>
                  <b>{i.label}</b><span>{i.process}</span>
                </button>
              ))}
            </div>
            <section className="ai-box">
              <h3><Sparkles size={16} />AI로 회사 구성하기 <Help text="회사를 글로 설명하면 AI가 부서, 제품, BOM, 설비, 불량 유형까지 구성합니다. 연결하지 않아도 위 업종 프리셋으로 구축할 수 있습니다" /></h3>
              <textarea rows={3} value={brief} onChange={(e) => setBrief(e.target.value)} placeholder="예: 경기도 시흥의 직원 45명 금형 사출 회사입니다. 자동차 내장재 3종을 만들고, 사출기 8대와 후가공 라인이 있습니다. 결품과 불량이 가장 큰 문제입니다." />
              <div className="ai-box-foot">
                {isLlmReady(llm)
                  ? <button className="btn primary" disabled={aiBusy} onClick={() => void aiDesign()}>{aiBusy ? <Loader2 className="spin" size={15} /> : <Sparkles size={15} />}{aiBusy ? '구성 중' : `${providerLabel(llm)}로 구성`}</button>
                  : <button className="btn ghost" onClick={() => setLlmOpen(true)}><Sparkles size={15} />AI 연결하기</button>}
                {aiBusy && <button className="btn ghost" onClick={() => abort.current?.abort()}>중단</button>}
                {aiMsg && <span className="ai-note"><Check size={14} />{aiMsg}</span>}
              </div>
            </section>
          </>
        )}
        {step === 1 && profile && <DeptStep profile={profile} patch={patch} />}
        {step === 2 && profile && <ProductStep profile={profile} patch={patch} />}
        {step === 3 && profile && (
          <>
            <h2>지금 가장 큰 현장 과제는 무엇인가요?</h2>
            <p className="muted">선택한 과제에 맞는 도구를 먼저 추천합니다. 없으면 건너뛰어도 됩니다.</p>
            <div className="pain-grid">
              {PAIN_POINTS.map((p) => {
                const on = profile.painPoints.includes(p.key);
                return <button key={p.key} className={on ? 'pain on' : 'pain'} aria-pressed={on} onClick={() => patch({ painPoints: on ? profile.painPoints.filter((x) => x !== p.key) : [...profile.painPoints, p.key] })}>{on && <Check size={14} />}{p.label}</button>;
              })}
            </div>
            <h3 className="mt">시작 데이터</h3>
            <div className="mode-grid">
              <button className={profile.dataMode === 'sample' ? 'mode on' : 'mode'} aria-pressed={profile.dataMode === 'sample'} onClick={() => patch({ dataMode: 'sample' })}>
                <b>120일 운영 이력 포함</b><span>수주, 생산, 품질, 회계까지 가상 이력을 만듭니다. 도구를 익히고 AI 분석을 시험하기 좋습니다.</span>
              </button>
              <button className={profile.dataMode === 'master' ? 'mode on' : 'mode'} aria-pressed={profile.dataMode === 'master'} onClick={() => patch({ dataMode: 'master' })}>
                <b>기준 정보만</b><span>부서, 품목, BOM, 거래처, 설비만 만듭니다. 실제 업무 데이터를 바로 입력할 때 선택하세요.</span>
              </button>
            </div>
          </>
        )}
        {step === 4 && profile && (
          <>
            <h2>이렇게 구축합니다</h2>
            <div className="review-grid">
              <div className="review-card"><Users size={18} /><b>{profile.departments.length}개 부서</b><span>{num(profile.departments.reduce((s, d) => s + d.headcount, 0))}명</span></div>
              <div className="review-card"><Factory size={18} /><b>{profile.products.length}개 제품</b><span>자재 {new Set(profile.products.flatMap((p) => p.materials.map((m) => m.name))).size}종</span></div>
              <div className="review-card"><Building2 size={18} /><b>{profile.equipment.length}대 설비</b><span>거래처 {profile.suppliers.length + profile.customers.length}곳</span></div>
            </div>
            <h3 className="mt">부서 연결 미리보기</h3>
            <OrgPreview profile={profile} />
            {profile.dataMode === 'sample' && <div className="callout info">거래처, 직원, 운영 이력은 시뮬레이션한 <b>가상 데이터</b>입니다. 실제 데이터는 데이터 관리에서 CSV로 올리거나 도구에서 입력하세요.</div>}
          </>
        )}
      </main>
      <footer className="wizard-foot">
        <button className="btn ghost" disabled={step === 0} onClick={() => setStep(step - 1)}><ArrowLeft size={15} />이전</button>
        {step < STEPS.length - 1
          ? <button className="btn primary" onClick={next}>다음<ArrowRight size={15} /></button>
          : <button className="btn primary" onClick={() => void build()}><Check size={15} />회사 구축</button>}
      </footer>
      {llmOpen && <Modal title="AI 연결" onClose={() => setLlmOpen(false)} wide><LlmForm /></Modal>}
    </div>
  );
}

function DeptStep({ profile, patch }: { profile: CompanyProfile; patch: (p: Partial<CompanyProfile>) => void }) {
  const update = (i: number, d: Partial<DeptSpec>) => patch({ departments: profile.departments.map((x, j) => (j === i ? { ...x, ...d } : x)) });
  const remove = (i: number) => patch({ departments: profile.departments.filter((_, j) => j !== i) });
  const add = () => patch({ departments: [...profile.departments, { code: `D_${Date.now().toString(36).toUpperCase()}`, name: '새 부서', functions: '', headcount: 1, description: '' }] });
  const toggleFunc = (i: number, f: string) => {
    const list = profile.departments[i].functions.split(',').filter(Boolean);
    update(i, { functions: (list.includes(f) ? list.filter((x) => x !== f) : [...list, f]).join(',') });
  };
  const total = profile.departments.reduce((s, d) => s + d.headcount, 0);
  return (
    <>
      <h2>조직을 확인해 주세요</h2>
      <p className="muted">부서 이름과 인원을 고칠 수 있습니다. 칩은 그 부서가 맡는 업무 기능입니다. 도구와 데이터 흐름이 기능을 기준으로 연결되므로, 모든 기능에 담당 부서가 있어야 합니다.</p>
      <div className="dept-table">
        {profile.departments.map((d, i) => (
          <div className="dept-row" key={d.code}>
            <input aria-label="부서명" value={d.name} onChange={(e) => update(i, { name: e.target.value })} />
            <input aria-label="인원" type="number" min={0} value={d.headcount} onChange={(e) => update(i, { headcount: Math.max(0, +e.target.value) })} />
            <div className="func-chips">
              {Object.entries(FUNCTIONS).map(([f, info]) => (
                <Tip key={f} text={info.desc}><button type="button" aria-pressed={d.functions.split(',').includes(f)} className={d.functions.split(',').includes(f) ? 'fchip on' : 'fchip'} onClick={() => toggleFunc(i, f)}>{info.name}</button></Tip>
              ))}
            </div>
            <button className="icon-btn" aria-label={`${d.name} 삭제`} onClick={() => remove(i)}><Trash2 size={15} /></button>
          </div>
        ))}
      </div>
      <div className="line-foot">
        <button className="btn ghost sm" onClick={add}><Plus size={14} />부서 추가</button>
        <button className="btn ghost sm" onClick={() => patch({ departments: suggestDepartments(profile.employees) })}>추천 구성으로 되돌리기</button>
        <span>합계 <b>{total}명</b>{total !== profile.employees && <small className="muted"> (입력한 직원 수 {profile.employees}명)</small>}</span>
      </div>
    </>
  );
}

function ProductStep({ profile, patch }: { profile: CompanyProfile; patch: (p: Partial<CompanyProfile>) => void }) {
  const [open, setOpen] = useState(0);
  const update = (i: number, d: Partial<ProductSpec>) => patch({ products: profile.products.map((x, j) => (j === i ? { ...x, ...d } : x)) });
  const updateMat = (pi: number, mi: number, d: any) => update(pi, { materials: profile.products[pi].materials.map((m, j) => (j === mi ? { ...m, ...d } : m)) });
  const addProduct = () => {
    patch({ products: [...profile.products, { name: '새 제품', price: 10000, monthly: 1000, materials: [{ name: '새 자재', unit: 'EA', price: 1000, lead: 14, perUnit: 1 }] }] });
    setOpen(profile.products.length);
  };
  return (
    <>
      <h2>어떤 품목을 만드나요?</h2>
      <p className="muted">제품과 자재(BOM)를 입력하세요. 업종 예시를 바탕으로 고치면 빠릅니다. 구축한 뒤에도 데이터 관리에서 바꿀 수 있습니다.</p>
      {profile.products.map((p, i) => (
        <section className="product-card" key={i}>
          <div className="product-head">
            <Field label="제품명"><input value={p.name} onChange={(e) => update(i, { name: e.target.value })} /></Field>
            <Field label="판매가(원)"><input type="number" value={p.price} onChange={(e) => update(i, { price: +e.target.value })} /></Field>
            <Field label="월 수요량" help="시뮬레이션과 안전재고 초기값에 쓰입니다"><input type="number" value={p.monthly} onChange={(e) => update(i, { monthly: +e.target.value })} /></Field>
            <button className="btn ghost sm" onClick={() => setOpen(open === i ? -1 : i)}>자재 {p.materials.length}종</button>
            <button className="icon-btn" aria-label={`${p.name} 삭제`} onClick={() => patch({ products: profile.products.filter((_, j) => j !== i) })}><Trash2 size={15} /></button>
          </div>
          {open === i && (
            <div className="mat-table">
              <div className="mat-row head"><span>자재명</span><span>단위</span><span>단가(원)</span><span>리드타임(일)</span><span>제품 1개당</span><span /></div>
              {p.materials.map((m, mi) => (
                <div className="mat-row" key={mi}>
                  <input aria-label="자재명" value={m.name} onChange={(e) => updateMat(i, mi, { name: e.target.value })} />
                  <input aria-label="단위" value={m.unit} onChange={(e) => updateMat(i, mi, { unit: e.target.value })} />
                  <input aria-label="단가" type="number" value={m.price} onChange={(e) => updateMat(i, mi, { price: +e.target.value })} />
                  <input aria-label="리드타임" type="number" value={m.lead} onChange={(e) => updateMat(i, mi, { lead: +e.target.value })} />
                  <input aria-label="소요량" type="number" step="any" value={m.perUnit} onChange={(e) => updateMat(i, mi, { perUnit: +e.target.value })} />
                  <button className="icon-btn" aria-label="자재 삭제" disabled={p.materials.length === 1} onClick={() => update(i, { materials: p.materials.filter((_, j) => j !== mi), sub: undefined })}><Trash2 size={14} /></button>
                </div>
              ))}
              <button className="btn ghost sm" onClick={() => update(i, { materials: [...p.materials, { name: '새 자재', unit: 'EA', price: 1000, lead: 14, perUnit: 1 }] })}><Plus size={14} />자재 추가</button>
              <div className="muted small">재료비 약 {won(p.materials.reduce((s, m) => s + m.price * m.perUnit, 0))} / 판매가 {won(p.price)}</div>
            </div>
          )}
        </section>
      ))}
      <button className="btn ghost" onClick={addProduct}><Plus size={15} />제품 추가</button>
    </>
  );
}

function OrgPreview({ profile }: { profile: CompanyProfile }) {
  const ds = profile.departments;
  const R = Math.max(150, ds.length * 30);
  const nodes: Node[] = ds.map((d, i) => {
    const a = (i / ds.length) * Math.PI * 2 - Math.PI / 2;
    return { id: d.code, position: { x: R * 1.25 * Math.cos(a) + R * 1.25, y: R * Math.sin(a) + R }, data: { label: `${d.name} (${d.headcount})` }, draggable: false, connectable: false };
  });
  const FLOWS = [['SALES', 'PLAN'], ['PLAN', 'PROD'], ['PLAN', 'MAT'], ['MAT', 'WH'], ['WH', 'PROD'], ['PROD', 'QA'], ['PROD', 'WH'], ['WH', 'LOG'], ['LOG', 'ACC'], ['MAT', 'ACC'], ['MAINT', 'PROD'], ['QA', 'MAT'], ['RND', 'PROD'], ['HR', 'PROD'], ['EHS', 'PROD']];
  const owner = (f: string) => ds.find((d) => d.functions.split(',').includes(f))?.code;
  const seen = new Set<string>();
  const edges: Edge[] = [];
  FLOWS.forEach(([a, b]) => {
    const s = owner(a), t = owner(b);
    if (!s || !t || s === t || seen.has(s + t)) return;
    seen.add(s + t);
    edges.push({ id: s + t, source: s, target: t, type: 'straight', style: { stroke: 'var(--axis)' } });
  });
  return (
    <div className="org-preview">
      <ReactFlow nodes={nodes} edges={edges} fitView fitViewOptions={{ padding: 0.12 }} proOptions={{ hideAttribution: true }} panOnDrag={false} zoomOnScroll={false} zoomOnPinch={false} zoomOnDoubleClick={false} nodesDraggable={false} nodesConnectable={false} elementsSelectable={false}>
        <Background gap={24} color="var(--grid)" />
      </ReactFlow>
    </div>
  );
}
