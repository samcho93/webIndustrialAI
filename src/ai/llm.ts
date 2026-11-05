import { useSyncExternalStore } from 'react';

export type Provider = 'none' | 'anthropic' | 'openai' | 'cli';
export interface LlmSettings { provider: Provider; apiKey: string; model: string; baseUrl: string; bridgeUrl: string; bridgeToken: string }
export interface ChatMessage { role: 'user' | 'assistant'; content: string }

export const CLAUDE_MODELS = [
  { id: 'claude-opus-5-5', label: 'Claude Opus 5.5 (권장)' },
  { id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5' },
  { id: 'claude-haiku-5-5', label: 'Claude Haiku 5.5' },
  { id: 'claude-fable-5-1', label: 'Claude Fable 5.1' },
];
const FALLBACK_MODELS = new Set(['claude-opus-5-5', 'claude-sonnet-5-5', 'claude-fable-5-1', 'claude-opus-5']);

const KEY = 'fm.llm';
const DEFAULTS: LlmSettings = { provider: 'none', apiKey: '', model: 'claude-opus-5-5', baseUrl: 'http://localhost:11434/v1', bridgeUrl: '', bridgeToken: '' };
let cached: LlmSettings | null = null;
const subs = new Set<() => void>();

export function getLlm(): LlmSettings {
  if (cached) return cached;
  try {
    const raw = localStorage.getItem(KEY);
    cached = raw ? { ...DEFAULTS, ...JSON.parse(raw) } : { ...DEFAULTS };
  } catch {
    cached = { ...DEFAULTS };
  }
  return cached!;
}
export function setLlm(next: Partial<LlmSettings>) {
  cached = { ...getLlm(), ...next };
  try { localStorage.setItem(KEY, JSON.stringify(cached)); } catch { /* storage blocked */ }
  subs.forEach((s) => s());
}
export function useLlm() {
  return useSyncExternalStore((l) => { subs.add(l); return () => subs.delete(l); }, getLlm);
}
export function isLlmReady(s = getLlm()) {
  if (s.provider === 'anthropic') return !!s.apiKey;
  if (s.provider === 'openai') return !!s.baseUrl && !!s.model;
  if (s.provider === 'cli') return !!s.bridgeUrl;
  return false;
}
export function providerLabel(s = getLlm()) {
  return { none: 'AI 미연결', anthropic: 'Claude API', openai: 'OpenAI 호환 LLM', cli: 'Claude CLI' }[s.provider];
}

export class LlmError extends Error {}

async function callAnthropic(s: LlmSettings, system: string, messages: ChatMessage[], maxTokens: number, signal?: AbortSignal) {
  const { default: Anthropic } = await import('@anthropic-ai/sdk');
  const client = new Anthropic({ apiKey: s.apiKey, dangerouslyAllowBrowser: true });
  const body: any = { model: s.model || 'claude-opus-5-5', max_tokens: maxTokens, system, messages, output_config: { effort: 'medium' } };
  if (FALLBACK_MODELS.has(body.model)) {
    body.betas = ['server-side-fallback-2026-07-01'];
    body.fallbacks = 'default';
  }
  try {
    const msg: any = await client.beta.messages.stream(body, { signal }).finalMessage();
    if (msg.stop_reason === 'refusal') throw new LlmError('AI가 이 요청의 처리를 거절했습니다. 내용을 바꿔 다시 시도해 주세요.');
    if (msg.stop_reason === 'max_tokens') throw new LlmError('응답이 너무 길어 중간에 끊겼습니다. 범위를 좁혀 다시 시도해 주세요.');
    return msg.content.filter((b: any) => b.type === 'text').map((b: any) => b.text).join('\n');
  } catch (err) {
    if (err instanceof Anthropic.AuthenticationError) throw new LlmError('API 키가 올바르지 않습니다. 설정에서 확인해 주세요.');
    if (err instanceof Anthropic.PermissionDeniedError) throw new LlmError('이 API 키로는 해당 모델을 사용할 수 없습니다.');
    if (err instanceof Anthropic.NotFoundError) throw new LlmError(`모델을 찾을 수 없습니다: ${body.model}`);
    if (err instanceof Anthropic.RateLimitError) throw new LlmError('요청 한도를 초과했습니다. 잠시 후 다시 시도해 주세요.');
    if (err instanceof Anthropic.APIConnectionError) throw new LlmError('Claude API에 연결하지 못했습니다. 네트워크를 확인해 주세요.');
    if (err instanceof Anthropic.APIError) throw new LlmError(`Claude API 오류 (${err.status}): ${err.message}`);
    throw err;
  }
}

async function callOpenAi(s: LlmSettings, system: string, messages: ChatMessage[], maxTokens: number, signal?: AbortSignal) {
  let res: Response;
  try {
    res = await fetch(s.baseUrl.replace(/\/$/, '') + '/chat/completions', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', ...(s.apiKey ? { Authorization: `Bearer ${s.apiKey}` } : {}) },
      body: JSON.stringify({ model: s.model, max_tokens: maxTokens, messages: [{ role: 'system', content: system }, ...messages] }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new LlmError(`${s.baseUrl}에 연결하지 못했습니다. 서버 실행 여부와 CORS 설정(Ollama는 OLLAMA_ORIGINS)을 확인해 주세요.`);
  }
  if (!res.ok) throw new LlmError(`LLM 서버 오류 (${res.status}): ${(await res.text()).slice(0, 200)}`);
  const data = await res.json();
  const text = data?.choices?.[0]?.message?.content;
  if (typeof text !== 'string') throw new LlmError('LLM 응답 형식을 해석하지 못했습니다');
  return text;
}

async function callCli(s: LlmSettings, system: string, messages: ChatMessage[], signal?: AbortSignal) {
  const prompt = messages.length === 1 ? messages[0].content : messages.map((m) => `[${m.role === 'user' ? '사용자' : 'AI'}]\n${m.content}`).join('\n\n');
  let res: Response;
  try {
    res = await fetch(s.bridgeUrl.replace(/\/$/, '') + '/api/llm/claude', {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${s.bridgeToken}` },
      body: JSON.stringify({ system, prompt, model: s.model?.startsWith('claude-') ? s.model : undefined }),
    });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    throw new LlmError(`연결 서버(${s.bridgeUrl})에 연결하지 못했습니다. PC에서 npm run server를 실행했는지 확인해 주세요.`);
  }
  const data = await res.json().catch(() => ({}));
  if (res.status === 401) throw new LlmError('연결 토큰이 올바르지 않습니다. 서버를 시작할 때 표시된 토큰을 입력해 주세요.');
  if (!res.ok) throw new LlmError(data.error || `서버 오류 (${res.status})`);
  return String(data.text ?? '');
}

export async function complete(system: string, messages: ChatMessage[], opts: { maxTokens?: number; signal?: AbortSignal } = {}): Promise<string> {
  const s = getLlm();
  const maxTokens = opts.maxTokens ?? 8000;
  if (!isLlmReady(s)) throw new LlmError('AI가 연결되어 있지 않습니다');
  if (s.provider === 'anthropic') return callAnthropic(s, system, messages, maxTokens, opts.signal);
  if (s.provider === 'openai') return callOpenAi(s, system, messages, maxTokens, opts.signal);
  return callCli(s, system, messages, opts.signal);
}

export function parseJsonLoose(text: string): any {
  const stripped = text.replace(/```(?:json)?/gi, '').trim();
  try { return JSON.parse(stripped); } catch { /* look for the outermost object */ }
  const start = stripped.indexOf('{');
  const end = stripped.lastIndexOf('}');
  if (start >= 0 && end > start) {
    try { return JSON.parse(stripped.slice(start, end + 1)); } catch { /* handled below */ }
  }
  throw new LlmError('AI 응답을 JSON으로 해석하지 못했습니다');
}
/** Asks for JSON; one repair retry covers the occasional prose-wrapped reply from local models. */
export async function completeJson(system: string, user: string, opts: { maxTokens?: number; signal?: AbortSignal } = {}) {
  const sys = `${system}\n\n반드시 유효한 JSON 객체 하나만 출력하세요. 설명 문장이나 코드 블록 표시는 쓰지 마세요.`;
  const first = await complete(sys, [{ role: 'user', content: user }], opts);
  try {
    return parseJsonLoose(first);
  } catch {
    const retry = await complete(sys, [{ role: 'user', content: user }, { role: 'assistant', content: first }, { role: 'user', content: '응답이 JSON이 아닙니다. 같은 내용을 JSON 객체 하나로만 다시 출력하세요.' }], opts);
    return parseJsonLoose(retry);
  }
}
