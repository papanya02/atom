import type { CameraState, Endpoint, Project, Selection, Tool, Vec3 } from './types';
import { WIRE_COLORS } from './types';
import { getDef } from './catalog';
import { createComponent, createWire, duplicateComponent, removeComponent, uid, type AddOptions } from './project';
import { norm, settle, transformComponent } from './geometry';
import { key } from './nets';
import { db } from './db';
import { sampleProject } from './sample';

export interface LogEntry { id: string; time: string; level: 'info' | 'warning' | 'error' | 'ai'; text: string }

export interface State {
  ready: boolean;
  project: Project;
  past: { project: Project; label: string }[];
  future: { project: Project; label: string }[];
  selection: Selection;
  tool: Tool;
  saveStatus: 'saved' | 'dirty' | 'saving' | 'error';
  grid: boolean;
  snap: boolean;
  wireStart: Endpoint | null;
  wireColor: string;
  autoColor: boolean;
  running: boolean;
  gpio: Record<string, boolean>;
  pressed: string[];
  /** Proposed project shown as a preview in the 3D view. */
  preview: { project: Project; touched: string[]; wires: string[] } | null;
  logs: LogEntry[];
}

const initial: State = {
  ready: false, project: sampleProject(), past: [], future: [], selection: null, tool: 'select', saveStatus: 'saved',
  grid: true, snap: true, wireStart: null, wireColor: WIRE_COLORS[2].hex, autoColor: true, running: false, gpio: {}, pressed: [], preview: null, logs: [],
};

let state = initial;
const listeners = new Set<() => void>();

export const getState = () => state;
export const subscribe = (fn: () => void) => { listeners.add(fn); return () => { listeners.delete(fn); }; };
export function set(patch: Partial<State>) {
  state = { ...state, ...patch };
  listeners.forEach((f) => f());
}

export function log(text: string, level: LogEntry['level'] = 'info') {
  set({ logs: [...state.logs.slice(-199), { id: uid(), time: new Date().toTimeString().slice(0, 8), level, text }] });
}

/* ── history ── */

const LIMIT = 100;
let txStart: Project | null = null;

/** Keep selection and transient state consistent with the project. */
function reconcile(project: Project): Partial<State> {
  const ids = new Set([...project.components.map((c) => c.id), ...project.wires.map((w) => w.id)]);
  return {
    selection: state.selection && ids.has(state.selection.id) ? state.selection : null,
    wireStart: state.wireStart && ids.has(state.wireStart.component) ? state.wireStart : null,
    pressed: state.pressed.filter((id) => ids.has(id)),
  };
}

function put(project: Project, extra: Partial<State> = {}) {
  set({ project, saveStatus: 'dirty', ...reconcile(project), ...extra });
  scheduleSave();
}

const stamp = (p: Project): Project => ({ ...p, updatedAt: new Date().toISOString() });

export function commit(label: string, next: Project) {
  if (next === state.project) return;
  finish();
  put(stamp(next), { past: [...state.past, { project: state.project, label }].slice(-LIMIT), future: [], preview: null });
}

/** Live updates while dragging; produces a single history entry on finish(). */
export function liveUpdate(next: Project) {
  txStart ??= state.project;
  set({ project: next });
}

export function finish(label = 'Transform') {
  if (!txStart) return;
  const before = txStart;
  txStart = null;
  if (JSON.stringify(before.components) === JSON.stringify(state.project.components)) { set({ project: before }); return; }
  put(stamp(state.project), { past: [...state.past, { project: before, label }].slice(-LIMIT), future: [] });
}

export function undo() {
  finish();
  const step = state.past[state.past.length - 1];
  if (!step) return;
  put(stamp({ ...step.project, camera: state.project.camera }), {
    past: state.past.slice(0, -1), future: [{ project: state.project, label: step.label }, ...state.future], preview: null,
  });
  log(`Undo: ${step.label}`);
}

export function redo() {
  const step = state.future[0];
  if (!step) return;
  put(stamp({ ...step.project, camera: state.project.camera }), {
    future: state.future.slice(1), past: [...state.past, { project: state.project, label: step.label }], preview: null,
  });
  log(`Redo: ${step.label}`);
}

/* ── editing commands ── */

export const selectedComponent = () => state.selection?.kind === 'component' ? state.project.components.find((c) => c.id === state.selection!.id) : undefined;

export function addComponent(type: string, options: AddOptions = {}) {
  const c = createComponent(state.project, type, { snap: state.snap, ...options });
  commit(`Add ${c.label}`, { ...state.project, components: [...state.project.components, c] });
  set({ selection: { kind: 'component', id: c.id }, tool: state.tool === 'wire' ? 'select' : state.tool, wireStart: null });
  log(`Added ${getDef(type)!.name} (${c.label}).`);
  return c;
}

export function deleteSelection() {
  const s = state.selection;
  if (!s) return;
  if (s.kind === 'wire') {
    commit('Delete wire', { ...state.project, wires: state.project.wires.filter((w) => w.id !== s.id) });
    log('Wire deleted.');
  } else {
    const c = selectedComponent()!;
    commit(`Delete ${c.label}`, removeComponent(state.project, s.id));
    log(`Deleted ${c.label}.`);
  }
}

export function duplicateSelection() {
  const c = selectedComponent();
  const r = c && duplicateComponent(state.project, c.id);
  if (!r) return;
  commit(`Duplicate ${c!.label}`, r.project);
  set({ selection: { kind: 'component', id: r.id } });
  log(`Duplicated ${c!.label}.`);
}

export function rotateSelection(delta: number) {
  const c = selectedComponent();
  if (!c) return;
  const rot: Vec3 = [c.rotation[0], norm(c.rotation[1] + delta), c.rotation[2]];
  let next = transformComponent(state.project, c.id, c.position, rot);
  const moved = next.components.find((k) => k.id === c.id)!;
  if (state.snap && getDef(c.type)!.seats) next = transformComponent(next, c.id, settle(next, moved, moved.position[0], moved.position[2], true));
  commit(`Rotate ${c.label}`, next);
}

export function nudgeSelection(dx: number, dz: number) {
  const c = selectedComponent();
  if (!c) return;
  const pos = settle(state.project, c, c.position[0] + dx, c.position[2] + dz, state.snap);
  commit(`Move ${c.label}`, transformComponent(state.project, c.id, pos));
}

export function updateComponent(id: string, patch: { label?: string; position?: Vec3; rotation?: Vec3; props?: Record<string, string | number> }) {
  const c = state.project.components.find((k) => k.id === id);
  if (!c) return;
  let next = state.project;
  if (patch.position || patch.rotation) next = transformComponent(next, id, patch.position ?? c.position, patch.rotation);
  next = { ...next, components: next.components.map((k) => (k.id === id ? { ...k, label: patch.label ?? k.label, props: { ...k.props, ...patch.props } } : k)) };
  commit(`Edit ${c.label}`, next);
}

export function setTool(tool: Tool) {
  set({ tool, wireStart: null });
}

/** Handle a pin click in wire mode. */
export function pickPin(e: Endpoint) {
  const start = state.wireStart;
  if (!start) { set({ wireStart: e, tool: 'wire', selection: null }); return; }
  if (key(start) === key(e)) { set({ wireStart: null }); return; }
  const exists = state.project.wires.some((w) => (key(w.from) === key(start) && key(w.to) === key(e)) || (key(w.to) === key(start) && key(w.from) === key(e)));
  if (exists) { log('Those two pins are already wired.', 'warning'); set({ wireStart: null }); return; }
  const kinds = [start, e].map((x) => getDef(state.project.components.find((c) => c.id === x.component)!.type)!.pins.find((p) => p.id === x.pin)!.kind);
  const color = !state.autoColor ? state.wireColor : kinds.includes('ground') ? WIRE_COLORS[1].hex : kinds.includes('power') ? WIRE_COLORS[0].hex
    : WIRE_COLORS[[2, 3, 4, 5, 6, 7][state.project.wires.length % 6]].hex;
  const w = createWire(start, e, color);
  commit('Add wire', { ...state.project, wires: [...state.project.wires, w] });
  set({ wireStart: null, selection: { kind: 'wire', id: w.id } });
  log(`Wired ${pinLabel(start)} → ${pinLabel(e)}.`);
}

export function pinLabel(e: Endpoint, project = state.project) {
  const c = project.components.find((k) => k.id === e.component);
  const p = c && getDef(c.type)?.pins.find((k) => k.id === e.pin);
  return c && p ? `${c.label} ${p.name}` : 'unknown pin';
}

/** Code edits are saved with the project but are not part of undo history. */
export function setCode(code: string) {
  state = { ...state, project: { ...state.project, code, updatedAt: new Date().toISOString() }, saveStatus: 'dirty' };
  listeners.forEach((f) => f());
  scheduleSave();
}

export function setCamera(camera: CameraState) {
  state = { ...state, project: { ...state.project, camera } };
  if (txStart) return;
  scheduleSave(true);
}

/* ── persistence ── */

let timer: ReturnType<typeof setTimeout> | undefined;
let storageOk = true;
let queue: Promise<unknown> = Promise.resolve();

function scheduleSave(quiet = false) {
  if (!state.ready) return;
  clearTimeout(timer);
  timer = setTimeout(() => { void saveNow(quiet); }, quiet ? 900 : 400);
}

export function saveNow(quiet = false): Promise<unknown> {
  clearTimeout(timer);
  timer = undefined;
  if (!state.ready) return queue;
  const project = txStart ?? state.project;
  if (!quiet) set({ saveStatus: 'saving' });
  queue = queue.then(async () => {
    try {
      await db.save(project);
      await db.setLast(project.id);
      if (state.project.id === project.id && state.project.updatedAt === project.updatedAt) set({ saveStatus: 'saved' });
    } catch (err) {
      set({ saveStatus: 'error' });
      if (storageOk) log(`Could not save in this browser (${(err as Error)?.message ?? err}). Export the project to keep it.`, 'error');
      storageOk = false;
    }
  });
  return queue;
}

export async function openProject(project: Project, persist = true) {
  if (timer !== undefined) await saveNow();
  txStart = null;
  set({ project, past: [], future: [], selection: null, wireStart: null, running: false, gpio: {}, pressed: [], preview: null, saveStatus: 'saved' });
  if (persist) await saveNow();
}

export async function boot() {
  try {
    const last = await db.getLast();
    let project = last ? await db.load(last).catch((e) => { log(String(e.message), 'error'); return null; }) : null;
    if (!project) {
      const all = await db.list();
      project = all.length ? await db.load(all[0].id) : null;
    }
    const fresh = !project;
    set({ ready: true, project: project ?? sampleProject() });
    if (fresh) await saveNow();
    log(fresh ? 'Welcome to ATOM. The sample project is loaded.' : `Restored “${state.project.name}”.`);
  } catch (err) {
    storageOk = false;
    set({ ready: true, saveStatus: 'error' });
    log(`Local storage is unavailable (${(err as Error).message}). Changes will not persist.`, 'error');
  }
}
