import { useEffect, useState } from 'react';
import { ArrowRight, Check, ChevronLeft, ChevronRight, Clock, GraduationCap, Play, X } from 'lucide-react';
import { scalar, useComputed } from '../db/engine';
import { AREAS, SCENARIOS, TOOLS, type Scenario } from '../tools/catalog';
import { Panel, Tip, go } from '../ui/kit';
import { getSession, setScenario, useSession } from '../ui/session';

function startScenario(s: Scenario) {
  const baselines: Record<number, number> = {};
  s.steps.forEach((st, i) => { if (st.check) baselines[i] = scalar<number>(st.check.sql) ?? 0; });
  setScenario({ id: s.id, step: 0, baselines });
  go(s.steps[0].route);
}

export function TutorialsPage() {
  const [q, setQ] = useState('');
  const needle = q.trim();
  const filtered = TOOLS.filter((t) => !needle || [t.name, t.tip, t.purpose, ...t.issues.map((i) => i.q + i.a)].join(' ').includes(needle));
  return (
    <div className="page">
      <header className="page-head"><div><h1>사용법·튜토리얼</h1><p>실제 회사 데이터로 업무를 따라 하는 실습과, 도구별 사용법, 현장 문제 해결 사례를 제공합니다.</p></div></header>
      <h2 className="sec">실습 시나리오</h2>
      <p className="muted small">시작하면 화면 아래에 코치가 나타나 단계별로 안내합니다. 실제로 처리하면 DB에서 자동으로 확인합니다. 실습 데이터도 회사 DB에 그대로 기록되니 연습용 회사에서 진행하세요.</p>
      <div className="scenario-grid">
        {SCENARIOS.map((s) => (
          <article key={s.id} className="scenario-card">
            <h3>{s.title}</h3>
            <p>{s.desc}</p>
            <div className="scenario-meta"><span><Clock size={13} />{s.minutes}분</span><span>{s.steps.length}단계</span><span className="clip">{s.depts}</span></div>
            <button className="btn primary sm" onClick={() => startScenario(s)}><Play size={13} />시작</button>
          </article>
        ))}
      </div>
      <h2 className="sec">도구별 사용법과 문제 해결</h2>
      <div className="search wide"><input value={q} onChange={(e) => setQ(e.target.value)} placeholder="찾을 내용을 입력하세요 (예: 결품, 불일치, 납기)" aria-label="사용법 검색" /></div>
      {AREAS.map((a) => {
        const list = filtered.filter((t) => t.area === a.key);
        if (!list.length) return null;
        return (
          <Panel key={a.key} title={a.label}>
            {list.map((t) => (
              <details className="tool-doc" key={t.id} open={!!needle}>
                <summary><b>{t.name}</b><span>{t.tip}</span></summary>
                <div className="tool-doc-body">
                  <div><h4 className="guide-h">사용 순서</h4><ol className="guide-steps">{t.steps.map((s) => <li key={s}>{s}</li>)}</ol></div>
                  <div><h4 className="guide-h">현장에서 자주 겪는 문제</h4>{t.issues.map((i) => <div className="faq-item" key={i.q}><b>{i.q}</b><p>{i.a}</p></div>)}</div>
                </div>
                <button className="btn ghost sm" onClick={() => go(`tools/${t.id}`)}>도구 열기<ArrowRight size={13} /></button>
              </details>
            ))}
          </Panel>
        );
      })}
    </div>
  );
}

/** Floating coach: follows the learner across pages and auto-verifies steps from the live DB. */
export function ScenarioCoach() {
  const { scenario } = useSession();
  const def = SCENARIOS.find((s) => s.id === scenario?.id);
  const step = def?.steps[scenario?.step ?? 0];
  const passed = useComputed(() => {
    if (!step?.check || !scenario) return null;
    const now = scalar<number>(step.check.sql) ?? 0;
    return now >= (scenario.baselines[scenario.step] ?? 0) + step.check.min;
  }, [scenario?.id, scenario?.step]);
  useEffect(() => { /* re-render handled by useComputed */ }, [passed]);
  if (!scenario || !def || !step) return null;
  const move = (d: number) => {
    const n = scenario.step + d;
    if (n >= def.steps.length) { setScenario(null); go('tutorials'); return; }
    const cur = getSession().scenario!;
    const baselines = { ...cur.baselines };
    // Re-baseline the next check so earlier practice steps cannot satisfy it.
    const st = def.steps[n];
    if (st.check && d > 0) baselines[n] = scalar<number>(st.check.sql) ?? 0;
    setScenario({ ...cur, step: n, baselines });
    go(st.route);
  };
  return (
    <aside className="coach" aria-label="튜토리얼 코치">
      <header><GraduationCap size={16} /><b>{def.title}</b><span>{scenario.step + 1} / {def.steps.length}</span>
        <Tip text="튜토리얼 종료"><button className="icon-btn" aria-label="튜토리얼 종료" onClick={() => setScenario(null)}><X size={15} /></button></Tip></header>
      <div className="coach-track"><i style={{ width: `${((scenario.step + 1) / def.steps.length) * 100}%` }} /></div>
      <h4>{step.title}</h4>
      <p>{step.body}</p>
      {passed === true && <div className="coach-ok"><Check size={14} />확인되었습니다. 다음 단계로 넘어가세요.</div>}
      {passed === false && <div className="coach-wait">이 단계를 처리하면 자동으로 확인됩니다.</div>}
      <footer>
        <button className="btn ghost sm" disabled={scenario.step === 0} onClick={() => move(-1)}><ChevronLeft size={14} />이전</button>
        <button className="btn ghost sm" onClick={() => go(step.route)}>화면으로 이동</button>
        <button className={passed === false ? 'btn ghost sm' : 'btn primary sm'} onClick={() => move(1)}>{scenario.step === def.steps.length - 1 ? '완료' : passed === false ? '건너뛰기' : '다음'}<ChevronRight size={14} /></button>
      </footer>
    </aside>
  );
}
