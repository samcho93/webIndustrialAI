import { createPortal } from 'react-dom';
import { useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react';
import { ArrowDown, ArrowUp, ChevronLeft, ChevronRight, CircleCheck, CircleHelp, Download, Search, TriangleAlert, X, CircleX, Info, ArrowUpRight, ArrowDownRight } from 'lucide-react';

// ---------- format ----------
export const num = (n: number | null | undefined, digits = 0) => (n == null || Number.isNaN(n) ? '-' : n.toLocaleString('ko-KR', { maximumFractionDigits: digits }));
export const won = (n: number | null | undefined) => (n == null ? '-' : `${Math.round(n).toLocaleString('ko-KR')}원`);
export const wonShort = (n: number | null | undefined) => {
  if (n == null) return '-';
  const a = Math.abs(n);
  if (a >= 1e8) return `${(n / 1e8).toFixed(a >= 1e10 ? 0 : 1)}억`;
  if (a >= 1e4) return `${Math.round(n / 1e4).toLocaleString('ko-KR')}만`;
  return Math.round(n).toLocaleString('ko-KR');
};
export const pct = (n: number | null | undefined, d = 1) => (n == null || Number.isNaN(n) ? '-' : `${(n * 100).toFixed(d)}%`);

// ---------- routing (hash based: works on GitHub Pages sub-paths) ----------
const routeSubs = new Set<() => void>();
if (typeof window !== 'undefined') window.addEventListener('hashchange', () => routeSubs.forEach((s) => s()));
export function useRoute() {
  return useSyncExternalStore((l) => { routeSubs.add(l); return () => routeSubs.delete(l); }, () => (typeof location !== 'undefined' ? location.hash.replace(/^#\/?/, '') : ''));
}
export function go(path: string) { location.hash = '/' + path; }

// ---------- tooltip bubble ----------
export function Tip({ text, children, side = 'top', block }: { text: ReactNode; children: ReactNode; side?: 'top' | 'right' | 'bottom'; block?: boolean }) {
  const ref = useRef<HTMLSpanElement>(null);
  const bubble = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const id = useId();
  const timer = useRef<any>(null);
  useLayoutEffect(() => {
    if (!open || !ref.current || !bubble.current) return;
    const r = ref.current.getBoundingClientRect();
    const b = bubble.current.getBoundingClientRect();
    let s = side;
    if (s === 'top' && r.top - b.height < 8) s = 'bottom';
    if (s === 'right' && r.right + b.width > innerWidth - 8) s = 'top';
    let top = s === 'top' ? r.top - b.height - 8 : s === 'bottom' ? r.bottom + 8 : r.top + r.height / 2 - b.height / 2;
    let left = s === 'right' ? r.right + 10 : r.left + r.width / 2 - b.width / 2;
    left = Math.max(8, Math.min(left, innerWidth - b.width - 8));
    top = Math.max(8, Math.min(top, innerHeight - b.height - 8));
    bubble.current.style.top = `${top}px`;
    bubble.current.style.left = `${left}px`;
    bubble.current.dataset.side = s;
    const arrowX = Math.max(10, Math.min(r.left + r.width / 2 - left, b.width - 10));
    bubble.current.style.setProperty('--arrow-x', `${arrowX}px`);
    bubble.current.style.opacity = '1';
  }, [open, side, text]);
  const show = () => { clearTimeout(timer.current); timer.current = setTimeout(() => setOpen(true), 180); };
  const hide = () => { clearTimeout(timer.current); setOpen(false); };
  useEffect(() => () => clearTimeout(timer.current), []);
  return (
    <span ref={ref} className={block ? 'tip-wrap block' : 'tip-wrap'} onMouseEnter={show} onMouseLeave={hide} onFocus={show} onBlur={hide} aria-describedby={open ? id : undefined}>
      {children}
      {open && createPortal(<div ref={bubble} id={id} role="tooltip" className="bubble" style={{ opacity: 0 }}>{text}</div>, document.body)}
    </span>
  );
}
/** Inline help: tap or hover, so it also works on shop-floor tablets. */
export function Help({ text }: { text: ReactNode }) {
  return <Tip text={text}><button type="button" className="help-dot" aria-label="도움말"><CircleHelp size={14} /></button></Tip>;
}

// ---------- toast ----------
type ToastItem = { id: number; kind: 'ok' | 'err' | 'info'; text: string };
let toasts: ToastItem[] = [];
const toastSubs = new Set<() => void>();
export function toast(text: string, kind: ToastItem['kind'] = 'ok') {
  const id = Date.now() + Math.random();
  toasts = [...toasts, { id, kind, text }];
  toastSubs.forEach((s) => s());
  setTimeout(() => { toasts = toasts.filter((t) => t.id !== id); toastSubs.forEach((s) => s()); }, kind === 'err' ? 7000 : 3500);
}
export function Toaster() {
  const list = useSyncExternalStore((l) => { toastSubs.add(l); return () => toastSubs.delete(l); }, () => toasts);
  return (
    <div className="toaster" role="status" aria-live="polite">
      {list.map((t) => (
        <div key={t.id} className={`toast ${t.kind}`}>
          {t.kind === 'ok' ? <CircleCheck size={16} /> : t.kind === 'err' ? <CircleX size={16} /> : <Info size={16} />}<span>{t.text}</span>
        </div>
      ))}
    </div>
  );
}
/** Runs a user action, surfacing business-rule errors as a toast instead of a crash. */
export function attempt<T>(fn: () => T, okMsg?: string): T | undefined {
  try {
    const r = fn();
    if (okMsg) toast(okMsg);
    return r;
  } catch (e) {
    toast((e as Error).message, 'err');
    return undefined;
  }
}

// ---------- modal / drawer ----------
export function Modal({ title, onClose, children, footer, wide }: { title: ReactNode; onClose: () => void; children: ReactNode; footer?: ReactNode; wide?: boolean }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className={wide ? 'modal wide' : 'modal'} role="dialog" aria-modal="true">
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="닫기"><X size={18} /></button></div>
        <div className="modal-body">{children}</div>
        {footer && <div className="modal-foot">{footer}</div>}
      </div>
    </div>, document.body);
}
export function Drawer({ title, onClose, children, width = 460 }: { title: ReactNode; onClose: () => void; children: ReactNode; width?: number }) {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return createPortal(
    <div className="overlay drawer-overlay" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <aside className="drawer" style={{ width: `min(${width}px, 100vw)` }} role="dialog" aria-modal="true">
        <div className="modal-head"><h3>{title}</h3><button className="icon-btn" onClick={onClose} aria-label="닫기"><X size={18} /></button></div>
        <div className="drawer-body">{children}</div>
      </aside>
    </div>, document.body);
}

// ---------- form ----------
export function Field({ label, help, children, hint }: { label: string; help?: ReactNode; children: ReactNode; hint?: ReactNode }) {
  return (
    <label className="field">
      <span className="field-label">{label}{help && <Help text={help} />}</span>
      {children}
      {hint && <span className="field-hint">{hint}</span>}
    </label>
  );
}

// ---------- status ----------
export type Tone = 'good' | 'warn' | 'bad' | 'info' | 'mute';
const toneIcon: Record<Tone, ReactNode> = { good: <CircleCheck size={12} />, warn: <TriangleAlert size={12} />, bad: <CircleX size={12} />, info: <Info size={12} />, mute: null };
export function Badge({ tone = 'mute', children }: { tone?: Tone; children: ReactNode }) {
  return <span className={`badge ${tone}`}>{toneIcon[tone]}{children}</span>;
}
const STATUS: Record<string, [string, Tone]> = {
  OPEN: ['진행', 'info'], PARTIAL: ['일부 완료', 'warn'], SHIPPED: ['출하 완료', 'good'], CANCELLED: ['취소', 'mute'],
  ORDERED: ['발주', 'info'], RECEIVED: ['입고 완료', 'good'], PLANNED: ['계획', 'mute'], RELEASED: ['지시', 'info'], RUNNING: ['진행 중', 'info'], HOLD: ['보류', 'warn'], DONE: ['완료', 'good'],
  IN_TRANSIT: ['배송 중', 'info'], DELIVERED: ['납품 완료', 'good'], PASS: ['합격', 'good'], FAIL: ['불합격', 'bad'],
  ANALYZED: ['분석 완료', 'info'], ACTION: ['조치 중', 'warn'], RESOLVED: ['해결', 'good'], CLOSED: ['종료', 'mute'],
  TODO: ['할 일', 'info'], DOING: ['진행 중', 'warn'], SHARED: ['미확인', 'warn'], READ: ['읽음', 'info'], ACK: ['확인 완료', 'good'],
  RUN: ['가동', 'good'], IDLE: ['대기', 'mute'], DOWN: ['고장', 'bad'], PM: ['보전 중', 'warn'], BM: ['고장 수리', 'bad'],
};
export function StatusBadge({ value }: { value: string }) {
  const s = STATUS[value];
  return <Badge tone={s?.[1] ?? 'mute'}>{s?.[0] ?? value}</Badge>;
}
export const statusLabel = (v: string) => STATUS[v]?.[0] ?? v;

// ---------- KPI ----------
export function Kpi({ label, value, sub, help, delta, deltaGoodWhenUp = true, onClick }: { label: string; value: ReactNode; sub?: ReactNode; help?: ReactNode; delta?: number | null; deltaGoodWhenUp?: boolean; onClick?: () => void }) {
  const good = delta != null && (delta >= 0) === deltaGoodWhenUp;
  const body = (
    <>
      <div className="kpi-label">{label}{help && <Help text={help} />}</div>
      <div className="kpi-value">{value}</div>
      <div className="kpi-sub">
        {delta != null && <span className={good ? 'delta good' : 'delta bad'}>{delta >= 0 ? <ArrowUpRight size={13} /> : <ArrowDownRight size={13} />}{Math.abs(delta * 100).toFixed(1)}%</span>}
        {sub}
      </div>
    </>
  );
  return onClick ? <button className="kpi clickable" onClick={onClick}>{body}</button> : <div className="kpi">{body}</div>;
}

export function Empty({ title, children, action }: { title: string; children?: ReactNode; action?: ReactNode }) {
  return <div className="empty"><strong>{title}</strong>{children && <p>{children}</p>}{action}</div>;
}
export function Tabs<T extends string>({ value, onChange, items }: { value: T; onChange: (v: T) => void; items: { key: T; label: ReactNode; tip?: string }[] }) {
  return (
    <div className="tabs" role="tablist">
      {items.map((it) => {
        const btn = <button key={it.key} role="tab" aria-selected={value === it.key} className={value === it.key ? 'tab active' : 'tab'} onClick={() => onChange(it.key)}>{it.label}</button>;
        return it.tip ? <Tip key={it.key} text={it.tip}>{btn}</Tip> : btn;
      })}
    </div>
  );
}
export function Panel({ title, help, actions, children, flush, className }: { title?: ReactNode; help?: ReactNode; actions?: ReactNode; children: ReactNode; flush?: boolean; className?: string }) {
  return (
    <section className={`panel ${className ?? ''}`}>
      {(title || actions) && <header className="panel-head"><h3>{title}{help && <Help text={help} />}</h3><div className="panel-actions">{actions}</div></header>}
      <div className={flush ? 'panel-body flush' : 'panel-body'}>{children}</div>
    </section>
  );
}

// ---------- data table ----------
export interface Col<T> { key: string; label: string; help?: string; render?: (r: T) => ReactNode; num?: boolean; value?: (r: T) => any; width?: number | string }
export function downloadCsv(name: string, cols: { key: string; label: string; value?: (r: any) => any }[], rows: any[]) {
  const esc = (v: any) => {
    const s = v == null ? '' : String(v);
    return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const text = [cols.map((c) => esc(c.label)).join(','), ...rows.map((r) => cols.map((c) => esc(c.value ? c.value(r) : r[c.key])).join(','))].join('\r\n');
  const url = URL.createObjectURL(new Blob(['﻿' + text], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url; a.download = name + '.csv'; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
export function DataTable<T extends Record<string, any>>({ cols, rows, pageSize = 12, search, onRow, csvName, empty = '데이터가 없습니다', rowKey, toolbar, rowClass }: {
  cols: Col<T>[]; rows: T[]; pageSize?: number; search?: boolean; onRow?: (r: T) => void; csvName?: string; empty?: string; rowKey?: (r: T) => any; toolbar?: ReactNode; rowClass?: (r: T) => string;
}) {
  const [q, setQ] = useState('');
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const [page, setPage] = useState(0);
  const val = (c: Col<T>, r: T) => (c.value ? c.value(r) : r[c.key]);
  const filtered = useMemo(() => {
    let out = rows;
    if (q.trim()) {
      const needle = q.trim().toLowerCase();
      out = rows.filter((r) => cols.some((c) => String(val(c, r) ?? '').toLowerCase().includes(needle)));
    }
    if (sort) {
      const c = cols.find((x) => x.key === sort.key);
      if (c) out = [...out].sort((a, b) => {
        const av = val(c, a), bv = val(c, b);
        if (av == null) return 1;
        if (bv == null) return -1;
        return (typeof av === 'number' && typeof bv === 'number' ? av - bv : String(av).localeCompare(String(bv), 'ko')) * sort.dir;
      });
    }
    return out;
  }, [rows, q, sort, cols]);
  const pages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const p = Math.min(page, pages - 1);
  const shown = filtered.slice(p * pageSize, (p + 1) * pageSize);
  return (
    <div className="dt">
      {(search || csvName || toolbar) && (
        <div className="dt-toolbar">
          {search && <div className="search"><Search size={15} /><input value={q} onChange={(e) => { setQ(e.target.value); setPage(0); }} placeholder="검색" aria-label="표 검색" /></div>}
          <div className="grow">{toolbar}</div>
          {csvName && <Tip text="현재 표를 CSV 파일로 내려받아 엑셀에서 열 수 있습니다"><button className="btn ghost sm" onClick={() => downloadCsv(csvName, cols, filtered)}><Download size={14} />CSV</button></Tip>}
        </div>
      )}
      <div className="table-scroll">
        <table>
          <thead>
            <tr>{cols.map((c) => (
              <th key={c.key} className={c.num ? 'r' : ''} style={c.width ? { width: c.width } : undefined}>
                <button className="th-btn" onClick={() => setSort((s) => (s?.key === c.key ? (s.dir === 1 ? { key: c.key, dir: -1 } : null) : { key: c.key, dir: 1 }))}>
                  {c.label}{sort?.key === c.key && (sort.dir === 1 ? <ArrowUp size={12} /> : <ArrowDown size={12} />)}
                </button>
                {c.help && <Help text={c.help} />}
              </th>
            ))}</tr>
          </thead>
          <tbody>
            {shown.map((r, i) => (
              <tr key={rowKey ? rowKey(r) : i} className={`${onRow ? 'clickable' : ''} ${rowClass?.(r) ?? ''}`} onClick={onRow ? () => onRow(r) : undefined}>
                {cols.map((c) => <td key={c.key} className={c.num ? 'r num' : ''}>{c.render ? c.render(r) : (c.num ? num(r[c.key], 2) : r[c.key] ?? '-')}</td>)}
              </tr>
            ))}
            {!shown.length && <tr><td colSpan={cols.length} className="dt-empty">{empty}</td></tr>}
          </tbody>
        </table>
      </div>
      {pages > 1 && (
        <div className="dt-pager">
          <span>{filtered.length.toLocaleString()}건</span>
          <button className="icon-btn" disabled={p === 0} onClick={() => setPage(p - 1)} aria-label="이전"><ChevronLeft size={16} /></button>
          <span>{p + 1} / {pages}</span>
          <button className="icon-btn" disabled={p >= pages - 1} onClick={() => setPage(p + 1)} aria-label="다음"><ChevronRight size={16} /></button>
        </div>
      )}
    </div>
  );
}

// ---------- small markdown renderer: escapes by construction (React text nodes only) ----------
function inline(text: string): ReactNode[] {
  const out: ReactNode[] = [];
  const re = /\*\*(.+?)\*\*|`([^`]+)`/g;
  let last = 0, m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    if (m.index > last) out.push(text.slice(last, m.index));
    out.push(m[1] ? <strong key={m.index}>{m[1]}</strong> : <code key={m.index}>{m[2]}</code>);
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push(text.slice(last));
  return out;
}
export function Markdown({ text }: { text: string }) {
  const lines = text.split('\n');
  const nodes: ReactNode[] = [];
  let list: { ordered: boolean; items: ReactNode[] } | null = null;
  let table: string[][] | null = null;
  const flushList = () => { if (list) { const L = list; nodes.push(L.ordered ? <ol key={nodes.length}>{L.items.map((x, i) => <li key={i}>{x}</li>)}</ol> : <ul key={nodes.length}>{L.items.map((x, i) => <li key={i}>{x}</li>)}</ul>); list = null; } };
  const flushTable = () => {
    if (table) {
      const [head, ...body] = table;
      nodes.push(<div className="table-scroll" key={nodes.length}><table><thead><tr>{head.map((h, i) => <th key={i}>{inline(h)}</th>)}</tr></thead><tbody>{body.map((r, i) => <tr key={i}>{r.map((c, j) => <td key={j}>{inline(c)}</td>)}</tr>)}</tbody></table></div>);
      table = null;
    }
  };
  lines.forEach((raw) => {
    const line = raw.trimEnd();
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushList();
      if (/^\s*\|[\s:|-]+\|\s*$/.test(line)) return;
      (table ??= []).push(line.trim().slice(1, -1).split('|').map((c) => c.trim()));
      return;
    }
    flushTable();
    const h = /^(#{1,4})\s+(.*)/.exec(line);
    const li = /^\s*[-*]\s+(?:\[( |x)\]\s+)?(.*)/.exec(line);
    const ol = /^\s*\d+[.)]\s+(.*)/.exec(line);
    if (h) { flushList(); nodes.push(<div key={nodes.length} className={`md-h md-h${h[1].length}`}>{inline(h[2])}</div>); }
    else if (li) { if (!list || list.ordered) { flushList(); list = { ordered: false, items: [] }; } list.items.push(<>{li[1] != null && <input type="checkbox" readOnly checked={li[1] === 'x'} />} {inline(li[2])}</>); }
    else if (ol) { if (!list || !list.ordered) { flushList(); list = { ordered: true, items: [] }; } list.items.push(inline(ol[1])); }
    else if (!line.trim()) flushList();
    else { flushList(); nodes.push(<p key={nodes.length}>{inline(line)}</p>); }
  });
  flushList(); flushTable();
  return <div className="md">{nodes}</div>;
}
