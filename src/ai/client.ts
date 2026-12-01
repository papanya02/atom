/** Browser side of the AI feature. Talks only to the local ATOM server; the key is never stored here. */
import { useSyncExternalStore } from 'react';
import * as store from '../core/store';
import { db, type ChatMessage } from '../core/db';
import { dryRun, librarySummary, parseProposal, snapshot, type DryRun, type Proposal } from '../core/actions';
import { uid } from '../core/project';

export interface Model { id: string; name: string }
export interface AiState {
  enabled: boolean;
  server: 'unknown' | 'online' | 'offline';
  paired: boolean;
  owner: boolean;
  lan: boolean;
  configured: boolean;
  model: string;
  models: Model[];
  messages: ChatMessage[];
  busy: boolean;
  /** id of the message whose proposal is being previewed in 3D */
  previewing: string | null;
}

const pref = (k: string) => { try { return localStorage.getItem(k); } catch { return null; } };
const savePref = (k: string, v: string) => { try { localStorage.setItem(k, v); } catch { /* private mode */ } };

let state: AiState = {
  enabled: pref('atom.ai.enabled') !== 'false', server: 'unknown', paired: false, owner: false, lan: false, configured: false,
  model: pref('atom.ai.model') ?? 'gemini-3.8-flash', models: [], messages: [], busy: false, previewing: null,
};
const listeners = new Set<() => void>();
export const useAi = () => useSyncExternalStore((f) => { listeners.add(f); return () => { listeners.delete(f); }; }, () => state);
const set = (patch: Partial<AiState>) => { state = { ...state, ...patch }; listeners.forEach((f) => f()); };

async function request(path: string, method = 'GET', body?: unknown, signal?: AbortSignal): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(path.replace(/^\//, ''), { method, signal, credentials: 'same-origin', headers: { 'x-atom-request': '1', ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined });
  } catch (e) {
    if ((e as Error).name === 'AbortError') throw e;
    set({ server: 'offline' });
    throw new Error('The local ATOM server is not reachable. Start it with “node server/index.mjs”.');
  }
  if (!res.ok) {
    const data = await res.json().catch(() => ({}));
    if (res.status === 409) set({ configured: false });
    if (res.status === 401 && path !== '/api/pair') set({ paired: false, configured: false });
    throw new Error(data.error ?? `Server error ${res.status}.`);
  }
  return res;
}

export async function refreshStatus() {
  try {
    const res = await request('/api/status');
    const s = await res.json();
    set({ server: 'online', paired: s.paired, owner: s.owner, lan: s.lan, configured: s.configured });
    if (s.configured && !state.models.length) await loadModels();
  } catch { set({ server: 'offline', configured: false }); }
}

function adoptModels(models: Model[]) {
  const model = models.some((m) => m.id === state.model) ? state.model : models.find((m) => /flash(?!-lite)/.test(m.id))?.id ?? models[0]?.id ?? state.model;
  set({ models, model });
}
async function loadModels() { try { adoptModels((await (await request('/api/gemini/models')).json()).models); } catch { /* shown on use */ } }

export function setEnabled(enabled: boolean) { savePref('atom.ai.enabled', String(enabled)); if (!enabled) stop(); set({ enabled }); }
export function setModel(model: string) { savePref('atom.ai.model', model); set({ model }); }

export async function connect(key: string) {
  const data = await (await request('/api/gemini/key', 'POST', { key })).json();
  set({ configured: true });
  adoptModels(data.models);
  store.log('Gemini key accepted. It stays in the server’s memory until the server stops.', 'ai');
}
export async function forget() {
  await request('/api/gemini/key', 'DELETE');
  set({ configured: false, models: [] });
  store.log('Gemini key removed.', 'ai');
}
export async function test(): Promise<number> {
  const data = await (await request('/api/gemini/test', 'POST', { model: state.model })).json();
  store.log(`Gemini connection OK (${state.model}, ${data.ms} ms).`, 'ai');
  return data.ms;
}
export async function pair(code: string) { await request('/api/pair', 'POST', { code }); await refreshStatus(); }

/* ── conversation (stored per project, never exported) ── */

let chatProject = '';
let controller: AbortController | null = null;

const persist = () => { if (chatProject) void db.saveChat(chatProject, state.messages.slice(-60)).catch(() => {}); };

export async function useProjectChat(id: string) {
  if (id === chatProject) return;
  stop();
  cancelPreview();
  chatProject = id;
  set({ messages: [], previewing: null });
  const messages = await db.loadChat(id).catch(() => []);
  // Undo history does not survive a reload.
  if (chatProject === id) set({ messages: messages.map((m) => (m.status === 'applied' ? { ...m, status: undefined } : m)) });
}

const patch = (id: string, p: Partial<ChatMessage>) => set({ messages: state.messages.map((m) => (m.id === id ? { ...m, ...p } : m)) });

export function clearChat() { stop(); cancelPreview(); set({ messages: [] }); persist(); }
export function stop() { controller?.abort(); }

export async function send(text: string) {
  const message = text.trim();
  if (!message || state.busy || !state.configured || !state.enabled) return;
  cancelPreview();
  const history = state.messages.filter((m) => !m.error && m.text).slice(-12).map((m) => ({
    role: m.role, text: m.text + (m.status ? `\n[Proposal ${m.status} by the user.]` : ''),
  }));
  const reply: ChatMessage = { id: uid('m_'), role: 'model', text: '' };
  set({ messages: [...state.messages, { id: uid('m_'), role: 'user', text: message }, reply], busy: true });
  const projectId = chatProject;
  controller = new AbortController();
  store.log(`AI request sent to ${state.model}.`, 'ai');
  let proposal: unknown;
  try {
    const s = store.getState();
    const res = await request('/api/gemini/chat', 'POST', {
      model: state.model, message, history, library: librarySummary(),
      snapshot: snapshot(s.project, s.selection?.id),
    }, controller.signal);
    const reader = res.body!.getReader();
    const decoder = new TextDecoder();
    let buffer = '', done = false, answer = '';
    for (;;) {
      const chunk = await reader.read();
      if (chunk.done) break;
      buffer += decoder.decode(chunk.value, { stream: true });
      const events = buffer.split('\n\n');
      buffer = events.pop()!;
      for (const raw of events) {
        const event = JSON.parse(raw.replace(/^data: /, ''));
        if (event.type === 'text') { answer += event.text; patch(reply.id, { text: answer }); }
        if (event.type === 'proposal') proposal = event.proposal;
        if (event.type === 'error') throw new Error(event.message);
        if (event.type === 'done') done = true;
      }
    }
    if (!done) throw new Error('The connection closed before the reply finished.');
    if (proposal && projectId === chatProject) {
      const parsed = parseProposal(proposal);
      patch(reply.id, { proposal: parsed, status: 'pending', text: answer.trim() || parsed.summary });
      showPreview(reply.id);
      store.log(`AI proposed ${parsed.actions.length} change${parsed.actions.length > 1 ? 's' : ''}. Waiting for approval.`, 'ai');
    } else store.log('AI reply received.', 'ai');
  } catch (e) {
    if ((e as Error).name === 'AbortError') patch(reply.id, { text: (state.messages.find((m) => m.id === reply.id)?.text ?? '') + ' [stopped]' });
    else { patch(reply.id, { text: (e as Error).message, error: true, proposal: undefined, status: undefined }); store.log(`AI: ${(e as Error).message}`, 'error'); }
  } finally {
    controller = null;
    set({ busy: false });
    persist();
  }
}

export function evaluate(proposal: unknown): DryRun | { ok: false; error: string } {
  try { return dryRun(store.getState().project, proposal as Proposal); } catch (e) { return { ok: false, error: (e as Error).message }; }
}

export function showPreview(id: string) {
  const m = state.messages.find((k) => k.id === id);
  if (!m?.proposal) return;
  const run = dryRun(store.getState().project, m.proposal as Proposal);
  store.finish();
  store.set({ preview: run.ok ? { project: run.project, touched: run.touched, wires: run.newWires } : null, wireStart: null, running: false });
  set({ previewing: run.ok ? id : null });
}

export function cancelPreview() { if (store.getState().preview) store.set({ preview: null }); set({ previewing: null }); }

let appliedMarker: { id: string; depth: number } | null = null;

export function apply(id: string) {
  const m = state.messages.find((k) => k.id === id);
  if (!m?.proposal) return;
  // Re-validate against the project as it is now.
  const run = dryRun(store.getState().project, parseProposal(m.proposal));
  if (!run.ok) { store.log('The project changed and this proposal no longer fits.', 'warning'); return; }
  store.commit('AI changes', run.project);
  appliedMarker = { id, depth: store.getState().past.length };
  store.set({ preview: null, selection: run.touched.length === 1 ? { kind: 'component', id: run.touched[0] } : null });
  set({ previewing: null });
  patch(id, { status: 'applied' });
  persist();
  store.log(`Applied AI changes (${run.steps.length}).`, 'ai');
}

export function cancel(id: string) { cancelPreview(); patch(id, { status: 'cancelled' }); persist(); store.log('AI proposal cancelled.', 'ai'); }

/** True while the AI change is the most recent edit, so Undo removes exactly it. */
export const canUndo = (id: string) => {
  const s = store.getState();
  return appliedMarker?.id === id && s.past.length === appliedMarker.depth && s.past[s.past.length - 1]?.label === 'AI changes';
};
export function undoApplied(id: string) { if (!canUndo(id)) return; store.undo(); patch(id, { status: 'undone' }); persist(); }

// A manual undo/redo or edit invalidates the on-screen preview.
let lastProject = store.getState().project;
store.subscribe(() => {
  const s = store.getState();
  if (s.project !== lastProject) {
    const edited = s.project.components !== lastProject.components || s.project.wires !== lastProject.wires;
    lastProject = s.project;
    if (edited && s.preview) { store.set({ preview: null }); set({ previewing: null }); }
  }
});
