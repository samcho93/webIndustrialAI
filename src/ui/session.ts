import { useSyncExternalStore } from 'react';

// Per-browser UI session: which department is acting, the tutorial coach, and the copilot prefill.
type State = { deptId: number | null; scenario: { id: string; step: number; baselines: Record<number, number> } | null; copilotPrefill: string | null };
let state: State = { deptId: null, scenario: null, copilotPrefill: null };
const subs = new Set<() => void>();
const emit = () => subs.forEach((s) => s());
const read = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const write = (k: string, v: string | null) => { try { if (v == null) localStorage.removeItem(k); else localStorage.setItem(k, v); } catch { /* blocked */ } };

export function useSession() {
  return useSyncExternalStore((l) => { subs.add(l); return () => subs.delete(l); }, () => state);
}
export const getSession = () => state;
export function setDept(companyId: string, deptId: number | null) {
  state = { ...state, deptId };
  write(`fm.dept.${companyId}`, deptId == null ? null : String(deptId));
  emit();
}
export function restoreDept(companyId: string, valid: number[]) {
  const saved = Number(read(`fm.dept.${companyId}`));
  state = { ...state, deptId: valid.includes(saved) ? saved : valid[0] ?? null };
  emit();
}
export function setScenario(s: State['scenario']) { state = { ...state, scenario: s }; emit(); }
export function setPrefill(p: string | null) { state = { ...state, copilotPrefill: p }; emit(); }

export type Theme = 'system' | 'light' | 'dark';
export function getTheme(): Theme { return (read('fm.theme') as Theme) || 'system'; }
export function applyTheme(t: Theme) {
  write('fm.theme', t === 'system' ? null : t);
  if (t === 'system') document.documentElement.removeAttribute('data-theme');
  else document.documentElement.setAttribute('data-theme', t);
}
