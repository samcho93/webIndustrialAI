import { useState, type ReactNode } from 'react';
import { BookOpen, Sparkles, Plus, Trash2 } from 'lucide-react';
import { all } from '../db/engine';
import { FUNCTIONS } from '../domain/presets';
import { Drawer, Tip, go, num } from '../ui/kit';
import { setPrefill } from '../ui/session';
import { useLlm, isLlmReady } from '../ai/llm';
import { toolById } from './catalog';

export function askCopilot(prompt: string) {
  setPrefill(prompt);
  go('copilot');
}

export function ToolShell({ id, children, actions }: { id: string; children: ReactNode; actions?: ReactNode }) {
  const t = toolById(id)!;
  const [guide, setGuide] = useState(false);
  const llm = useLlm();
  return (
    <div className="page">
      <header className="page-head">
        <div>
          <h1>{t.name}</h1>
          <p>{t.purpose}</p>
          <div className="owner-row">{t.owners.map((o) => <span className="chip" key={o}>{FUNCTIONS[o]?.name ?? o}</span>)}</div>
        </div>
        <div className="head-actions">
          <Tip text="이 도구의 사용 순서와 자주 겪는 문제의 해결법을 봅니다"><button className="btn ghost" onClick={() => setGuide(true)}><BookOpen size={15} />사용법</button></Tip>
          {actions}
        </div>
      </header>
      {children}
      {guide && (
        <Drawer title={`${t.name} 사용법`} onClose={() => setGuide(false)}>
          <h4 className="guide-h">사용 순서</h4>
          <ol className="guide-steps">{t.steps.map((s) => <li key={s}>{s}</li>)}</ol>
          <h4 className="guide-h">현장에서 자주 겪는 문제</h4>
          {t.issues.map((i) => <details key={i.q} className="faq" open={t.issues.length === 1}><summary>{i.q}</summary><p>{i.a}</p></details>)}
          <h4 className="guide-h">AI에게 물어보기</h4>
          {!isLlmReady(llm) && <p className="muted small">AI를 연결하기 전에는 재고, 납기, 불량, 설비, 미수금, 손익 주제의 조회만 답합니다.</p>}
          <div className="ask-list">{t.ask.map((a) => <button key={a} className="btn ghost ask" onClick={() => askCopilot(a)}><Sparkles size={14} />{a}</button>)}</div>
        </Drawer>
      )}
    </div>
  );
}

// ---------- shared selects ----------
export function ItemSelect({ value, onChange, types, autoFocus }: { value: number | ''; onChange: (id: number) => void; types?: string[]; autoFocus?: boolean }) {
  const items = all<any>('SELECT id, code, name, type FROM items ORDER BY type DESC, code').filter((i) => !types || types.includes(i.type));
  return (
    <select value={value} autoFocus={autoFocus} onChange={(e) => onChange(Number(e.target.value))}>
      <option value="">품목 선택</option>
      {items.map((i) => <option key={i.id} value={i.id}>{i.code} {i.name}</option>)}
    </select>
  );
}
export function PartnerSelect({ value, onChange, type }: { value: number | ''; onChange: (id: number) => void; type: 'supplier' | 'customer' }) {
  const rows = all<any>('SELECT id, name FROM partners WHERE type=? ORDER BY name', [type]);
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      <option value="">{type === 'supplier' ? '공급처 선택' : '고객사 선택'}</option>
      {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select>
  );
}
export function EquipmentSelect({ value, onChange }: { value: number | ''; onChange: (id: number) => void }) {
  const rows = all<any>('SELECT id, code, name FROM equipment ORDER BY code');
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      <option value="">설비 선택</option>
      {rows.map((r) => <option key={r.id} value={r.id}>{r.code} {r.name}</option>)}
    </select>
  );
}
export function DeptSelect({ value, onChange, placeholder = '부서 선택' }: { value: number | ''; onChange: (id: number) => void; placeholder?: string }) {
  const rows = all<any>('SELECT id, name FROM departments ORDER BY id');
  return (
    <select value={value} onChange={(e) => onChange(Number(e.target.value))}>
      <option value="">{placeholder}</option>
      {rows.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
    </select>
  );
}

export interface EditLine { item_id: number | ''; qty: number | ''; unit_price: number | '' }
/** Multi-line order editor shared by sales and purchase orders. */
export function LinesEditor({ lines, setLines, types, priceField }: { lines: EditLine[]; setLines: (l: EditLine[]) => void; types: string[]; priceField: 'price' | 'std_cost' }) {
  const items = all<any>('SELECT id, code, name, unit, price, std_cost, type FROM items').filter((i) => types.includes(i.type));
  const update = (i: number, patch: Partial<EditLine>) => setLines(lines.map((l, j) => (j === i ? { ...l, ...patch } : l)));
  const total = lines.reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unit_price) || 0), 0);
  return (
    <div className="lines">
      {lines.map((l, i) => (
        <div className="line-row" key={i}>
          <select aria-label="품목" value={l.item_id} onChange={(e) => {
            const it = items.find((x) => x.id === Number(e.target.value));
            update(i, { item_id: Number(e.target.value), unit_price: it ? it[priceField] : '' });
          }}>
            <option value="">품목 선택</option>
            {items.map((x) => <option key={x.id} value={x.id}>{x.code} {x.name} ({x.unit})</option>)}
          </select>
          <input aria-label="수량" type="number" min={0} placeholder="수량" value={l.qty} onChange={(e) => update(i, { qty: e.target.value === '' ? '' : Number(e.target.value) })} />
          <input aria-label="단가" type="number" min={0} placeholder="단가" value={l.unit_price} onChange={(e) => update(i, { unit_price: e.target.value === '' ? '' : Number(e.target.value) })} />
          <button type="button" className="icon-btn" aria-label="행 삭제" disabled={lines.length === 1} onClick={() => setLines(lines.filter((_, j) => j !== i))}><Trash2 size={15} /></button>
        </div>
      ))}
      <div className="line-foot">
        <button type="button" className="btn ghost sm" onClick={() => setLines([...lines, { item_id: '', qty: '', unit_price: '' }])}><Plus size={14} />행 추가</button>
        <span>합계 <b className="num">{num(total)}원</b></span>
      </div>
    </div>
  );
}
export const cleanLines = (lines: EditLine[]) => lines.filter((l) => l.item_id && Number(l.qty) > 0).map((l) => ({ item_id: Number(l.item_id), qty: Number(l.qty), unit_price: Number(l.unit_price) || undefined }));
