import { useEffect, useRef, useState } from 'react';
import { ArrowRight, ChevronDown, Database, ListPlus, Loader2, Send, Sparkles, Square, TriangleAlert } from 'lucide-react';
import { copilot, type CopilotAction, type CopilotReply, type CopilotStep } from '../ai/agent';
import { isLlmReady, providerLabel, useLlm, type ChatMessage } from '../ai/llm';
import { resolveDept } from '../ai/rules';
import { ISSUE_TYPES, createIssue, createTask, dateAdd, today } from '../domain/ops';
import { toolById } from '../tools/catalog';
import { Badge, DataTable, Markdown, attempt, go, toast } from '../ui/kit';
import { setPrefill, useSession } from '../ui/session';

type Turn = { role: 'user'; text: string } | { role: 'ai'; reply: CopilotReply; done: Set<number> } | { role: 'err'; text: string };
const SUGGEST = ['지금 납기 위험이 가장 큰 수주는?', '안전재고 미달 자재와 발주 우선순위를 알려줘', '최근 불량이 늘어난 이유를 데이터로 분석해줘', '이번 달 손익에 영향을 준 요인은?', '가동률이 가장 낮은 설비와 개선 방법은?', '연체 채권 현황을 고객별로 정리해줘'];

// Conversation survives page navigation inside the app.
let saved: { turns: Turn[]; history: ChatMessage[] } = { turns: [], history: [] };

export function CopilotPage() {
  const llm = useLlm();
  const { copilotPrefill } = useSession();
  const [turns, setTurns] = useState<Turn[]>(saved.turns);
  const [history, setHistory] = useState<ChatMessage[]>(saved.history);
  const [input, setInput] = useState('');
  const [busy, setBusy] = useState(false);
  const [live, setLive] = useState<CopilotStep[]>([]);
  const abort = useRef<AbortController | null>(null);
  const end = useRef<HTMLDivElement>(null);
  useEffect(() => { saved = { turns, history }; end.current?.scrollIntoView({ behavior: 'smooth', block: 'end' }); }, [turns, history, live]);
  useEffect(() => { if (copilotPrefill) { setPrefill(null); void ask(copilotPrefill); } }, [copilotPrefill]); // eslint-disable-line

  const ask = async (q: string) => {
    const text = q.trim();
    if (!text || busy) return;
    setInput('');
    setBusy(true);
    setLive([]);
    setTurns((t) => [...t, { role: 'user', text }]);
    const next: ChatMessage[] = [...history, { role: 'user', content: text }];
    abort.current = new AbortController();
    try {
      const reply = await copilot(next, '', (s) => setLive((l) => [...l, s]), abort.current.signal);
      setTurns((t) => [...t, { role: 'ai', reply, done: new Set() }]);
      setHistory([...next, { role: 'assistant', content: reply.markdown }]);
    } catch (e) {
      if ((e as Error).name === 'AbortError') setTurns((t) => [...t, { role: 'err', text: '요청을 중단했습니다.' }]);
      else setTurns((t) => [...t, { role: 'err', text: (e as Error).message }]);
    } finally {
      setBusy(false);
      setLive([]);
    }
  };
  const act = (turnIdx: number, i: number, a: CopilotAction) => {
    if (a.kind === 'tool' && a.tool) return go(`tools/${a.tool}`);
    const ok = attempt(() => {
      if (a.kind === 'task') createTask({ title: String(a.title), dept_id: resolveDept(String(a.dept_code)), due_date: dateAdd(today(), Number(a.due_days) || 3), priority: a.priority ?? '보통', source_type: 'copilot' });
      if (a.kind === 'issue') createIssue({ title: String(a.title), type: ISSUE_TYPES[String(a.issue_type)] ? String(a.issue_type) : 'OTHER', severity: a.severity ?? '중', dept_id: null, description: a.description ?? '' });
      return true;
    });
    if (ok) {
      toast(a.kind === 'task' ? '부서 할 일을 등록했습니다' : '이슈를 등록했습니다');
      setTurns((ts) => ts.map((t, j) => (j === turnIdx && t.role === 'ai' ? { ...t, done: new Set(t.done).add(i) } : t)));
    }
  };
  return (
    <div className="page copilot">
      <header className="page-head">
        <div><h1>AI 코파일럿</h1><p>회사 DB를 직접 조회해 답합니다. AI는 데이터를 읽기만 하고, 할 일이나 이슈 등록은 버튼을 눌러야 실행됩니다.</p></div>
        <div className="head-actions">
          <Badge tone={isLlmReady(llm) ? 'good' : 'warn'}>{isLlmReady(llm) ? providerLabel(llm) : 'AI 미연결: 규칙 기반'}</Badge>
          {!isLlmReady(llm) && <button className="btn ghost" onClick={() => go('settings')}>AI 연결</button>}
          {!!turns.length && <button className="btn ghost" onClick={() => { setTurns([]); setHistory([]); }}>새 대화</button>}
        </div>
      </header>
      <div className="chat">
        {!turns.length && (
          <div className="suggest">
            <Sparkles size={22} />
            <h2>무엇을 도와드릴까요?</h2>
            <div className="suggest-grid">{SUGGEST.map((s) => <button key={s} className="suggest-btn" onClick={() => void ask(s)}>{s}</button>)}</div>
          </div>
        )}
        {turns.map((t, i) => (
          t.role === 'user' ? <div className="bubble-user" key={i}>{t.text}</div>
            : t.role === 'err' ? <div className="callout warn" key={i}><TriangleAlert size={15} /> {t.text}</div>
              : (
                <div className="bubble-ai" key={i}>
                  {t.reply.steps.map((s, j) => <StepView key={j} step={s} />)}
                  <Markdown text={t.reply.markdown} />
                  {!!t.reply.actions.length && (
                    <div className="action-row">
                      {t.reply.actions.map((a, j) => (
                        <button key={j} className="btn ghost sm" disabled={t.done.has(j)} onClick={() => act(i, j, a)}>
                          {a.kind === 'tool' ? <><ArrowRight size={13} />{a.label ?? toolById(a.tool ?? '')?.name ?? '도구 열기'}</> : <><ListPlus size={13} />{t.done.has(j) ? '등록됨: ' : a.kind === 'task' ? '할 일 등록: ' : '이슈 등록: '}{a.title}</>}
                        </button>
                      ))}
                    </div>
                  )}
                  <div className="source-tag">{t.reply.by}</div>
                </div>
              )
        ))}
        {busy && (
          <div className="bubble-ai">
            {live.map((s, j) => <StepView key={j} step={s} />)}
            <div className="thinking"><Loader2 className="spin" size={15} />{live.length ? '조회 결과를 분석하고 있습니다' : '질문을 분석하고 있습니다'}</div>
          </div>
        )}
        <div ref={end} />
      </div>
      <form className="chat-input" onSubmit={(e) => { e.preventDefault(); void ask(input); }}>
        <textarea aria-label="질문" rows={2} value={input} onChange={(e) => setInput(e.target.value)} placeholder="현장 문제나 궁금한 점을 입력하세요" onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void ask(input); } }} />
        {busy
          ? <button type="button" className="btn ghost" aria-label="중단" onClick={() => abort.current?.abort()}><Square size={15} /></button>
          : <button className="btn primary" aria-label="보내기" disabled={!input.trim()}><Send size={15} /></button>}
      </form>
    </div>
  );
}

function StepView({ step }: { step: CopilotStep }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="step-view">
      <button className="step-head" onClick={() => setOpen(!open)} aria-expanded={open}>
        <Database size={13} /><span>{step.why || 'DB 조회'}</span>
        {step.error ? <Badge tone="bad">오류</Badge> : <Badge>{step.rowCount}건</Badge>}
        <ChevronDown size={13} style={{ transform: open ? 'rotate(180deg)' : undefined }} />
      </button>
      {open && (
        <div className="step-body">
          <code>{step.sql}</code>
          {step.error && <p className="neg small">{step.error}</p>}
          {!!step.rows?.length && <DataTable pageSize={6} rows={step.rows} cols={step.columns!.map((c) => ({ key: c, label: c, render: (r: any) => (typeof r[c] === 'number' ? r[c].toLocaleString('ko-KR', { maximumFractionDigits: 2 }) : String(r[c] ?? '-')) }))} />}
        </div>
      )}
    </div>
  );
}
