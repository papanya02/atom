/** Run mode: executes the sketch in a worker, solves the circuit continuously and tracks damage. */
import { useSyncExternalStore } from 'react';
import * as store from './store';
import { getDef } from './catalog';
import { connectivity, type Connectivity } from './nets';
import { ANALOG_PINS, BOARD_SPEC, BUILTIN_LED, sketchPin, solve, type PinDrive, type SolveResult } from './electrical';
import type { ComponentInstance, Project } from './types';

export interface SimState {
  running: boolean;
  code: 'none' | 'starting' | 'running' | 'error';
  error: string | null;
  serial: string[];
  result: SolveResult | null;
  /** accumulated overload per part, in "seconds at nominal overload" */
  stress: Record<string, number>;
  burnAt: Record<string, number>;
  damaged: Record<string, { reason: string; at: number }>;
  servo: Record<string, number>;
  text: Record<string, string>;
  time: number;
  boardId: string | null;
  warnings: string[];
}

const fresh = (): SimState => ({ running: false, code: 'none', error: null, serial: [], result: null, stress: {}, burnAt: {}, damaged: {}, servo: {}, text: {}, time: 0, boardId: null, warnings: [] });
let sim = fresh();
const listeners = new Set<() => void>();
export const getSim = () => sim;
export const subscribeSim = (f: () => void) => { listeners.add(f); return () => { listeners.delete(f); }; };
export const useSim = () => useSyncExternalStore(subscribeSim, getSim);
const setSim = (p: Partial<SimState>) => { sim = { ...sim, ...p }; listeners.forEach((f) => f()); };

export const SMOKE_SECONDS = 14;

let worker: Worker | null = null;
let timer: ReturnType<typeof setInterval> | undefined;
let last = 0;
let codeDrives: Record<string, PinDrive> = {};
const digital = new Map<string, number>();
let connCache: { c: unknown; w: unknown; conn: Connectivity } | null = null;

const connFor = (p: Project) => {
  if (!connCache || connCache.c !== p.components || connCache.w !== p.wires) connCache = { c: p.components, w: p.wires, conn: connectivity(p) };
  return connCache.conn;
};
const firstBoard = (p: Project): ComponentInstance | undefined => p.components.find((c) => BOARD_SPEC[c.type]);

export function start() {
  stop(false);
  const s = store.getState();
  const board = firstBoard(s.project);
  sim = { ...fresh(), running: true, boardId: board?.id ?? null };
  codeDrives = {};
  digital.clear();
  store.finish();
  store.set({ running: true, selection: null, wireStart: null, pressed: [], gpio: {}, preview: null });
  const code = s.project.code?.trim();
  if (code && !board) setSim({ code: 'error', error: 'The sketch needs a board (Arduino Uno, ESP32 or Pico) in the project.' });
  else if (code && board) launch(board, code);
  last = performance.now();
  timer = setInterval(tick, 50);
  tick();
  listeners.forEach((f) => f());
  store.log(code && board ? `Running sketch on ${board.label}.` : 'Run started. No sketch, so only power and wiring are simulated.');
}

function launch(board: ComponentInstance, code: string) {
  try {
    worker = new Worker('./sketch-worker.js');
  } catch (e) {
    setSim({ code: 'error', error: `Cannot start the sketch runner: ${(e as Error).message}` });
    return;
  }
  setSim({ code: 'starting' });
  worker.onerror = (e) => fail(e.message || 'The sketch runner crashed.');
  worker.onmessage = (e: MessageEvent) => {
    const m = e.data;
    if (m.t === 'started') setSim({ code: 'running' });
    else if (m.t === 'pin') {
      const id = sketchPin(board.type, m.pin);
      if (id) codeDrives[`${board.id}:${id}`] = { mode: m.mode, level: m.level };
    } else if (m.t === 'serial') setSim({ serial: [...sim.serial, String(m.text)].slice(-300) });
    else if (m.t === 'servo') servo(board, m.pin, m.angle);
    else if (m.t === 'text') setSim({ text: { ...sim.text, [m.who]: String(m.text).slice(-96) } });
    else if (m.t === 'error') fail(m.message);
  };
  worker.postMessage({ t: 'start', code, analog: ANALOG_PINS[board.type], builtin: BUILTIN_LED[board.type], adcMax: BOARD_SPEC[board.type].adc });
}

function fail(message: string) {
  setSim({ code: 'error', error: message });
  store.log(`Sketch error: ${message}`, 'error');
  worker?.terminate();
  worker = null;
}

function servo(board: ComponentInstance, pin: number, angle: number) {
  const s = store.getState().project;
  const id = sketchPin(board.type, pin);
  const net = id && connFor(s).netOf.get(`${board.id}:${id}`);
  if (!net) return;
  const next = { ...sim.servo };
  for (const c of s.components) if (c.type === 'sg90' && connFor(s).netOf.get(`${c.id}:SIG`) === net) next[c.id] = angle;
  setSim({ servo: next });
}

export function stop(announce = true) {
  clearInterval(timer);
  timer = undefined;
  worker?.terminate();
  worker = null;
  const was = sim.running;
  sim = fresh();
  if (store.getState().running) store.set({ running: false, pressed: [], gpio: {} });
  listeners.forEach((f) => f());
  if (announce && was) store.log('Run stopped. Damaged parts are restored.');
}

export const toggle = () => (store.getState().running ? stop() : start());

function tick() {
  const s = store.getState();
  if (!s.running) return;
  const now = performance.now();
  const dt = Math.min(0.25, (now - last) / 1000);
  last = now;
  const project = s.project;
  const conn = connFor(project);
  const drives: Record<string, PinDrive> = { ...codeDrives };
  for (const [k, on] of Object.entries(s.gpio)) if (!drives[k]) drives[k] = { mode: 'out', level: on ? 1 : 0 };
  const dead = new Set(Object.keys(sim.damaged));
  const res = solve(project, { drives, pressed: s.pressed, dead }, conn);

  const stress = { ...sim.stress }, burnAt = { ...sim.burnAt }, damaged = { ...sim.damaged };
  const worst = new Map<string, (typeof res.stress)[number]>();
  for (const st of res.stress) if (!dead.has(st.id) && st.ratio > (worst.get(st.id)?.ratio ?? 0)) worst.set(st.id, st);
  const time = sim.time + dt;
  for (const id of Object.keys(stress)) if (!worst.has(id)) stress[id] = Math.max(0, stress[id] - dt * 0.6);
  for (const [id, st] of worst) {
    if (st.ratio > 1) { stress[id] = (stress[id] ?? 0) + dt * Math.min(4, st.ratio); burnAt[id] = st.burnAt; }
    else stress[id] = Math.max(0, (stress[id] ?? 0) - dt * 0.6);
    if (stress[id] >= st.burnAt && !damaged[id]) {
      damaged[id] = { reason: st.reason, at: time };
      const c = project.components.find((k) => k.id === id);
      store.log(`${c?.label ?? 'A part'} burned out. ${st.reason}`, 'error');
    }
  }
  const warnings = res.stress.filter((x) => x.ratio > 1 && !dead.has(x.id)).map((x) => x.reason);
  for (const [id, d] of Object.entries(damaged)) {
    const c = project.components.find((k) => k.id === id);
    if (c && !warnings.includes(d.reason)) warnings.push(`${c.label} is burnt: ${d.reason}`);
  }
  setSim({ result: res, stress, burnAt, damaged, time, warnings });

  if (worker && sim.boardId) {
    const board = project.components.find((c) => c.id === sim.boardId);
    if (board) feedInputs(board, drives, res);
  }
}

function feedInputs(board: ComponentInstance, drives: Record<string, PinDrive>, res: SolveResult) {
  const spec = BOARD_SPEC[board.type];
  const d: Record<number, number> = {}, a: Record<number, number> = {};
  for (let n = 0; n <= 40; n++) {
    const id = sketchPin(board.type, n);
    if (!id || !getDef(board.type)!.pins.some((p) => p.id === id)) continue;
    const key = `${board.id}:${id}`;
    const drive = drives[key];
    const v = res.volt[key];
    if (drive?.mode === 'out' && v === undefined) { d[n] = drive.level >= 0.5 ? 1 : 0; continue; }
    const volts = v ?? (drive?.mode === 'pullup' ? spec.vio : 0);
    const prev = digital.get(key) ?? 0;
    const bit = volts > spec.vio * 0.6 ? 1 : volts < spec.vio * 0.3 ? 0 : prev;
    digital.set(key, bit);
    d[n] = bit;
    a[n] = Math.max(0, Math.min(spec.adc, Math.round((volts / spec.vio) * spec.adc)));
  }
  worker!.postMessage({ t: 'inputs', d, a });
}

export function clearSerial() { setSim({ serial: [] }); }

/** Smoke intensity 0..1 for a part: building up while overloaded, fading after it burns. */
export function smokeLevel(id: string, s: SimState = sim): number {
  const d = s.damaged[id];
  if (d) return Math.max(0, 1 - (s.time - d.at) / SMOKE_SECONDS);
  const burn = s.burnAt[id];
  const st = s.stress[id] ?? 0;
  return burn && st > burn * 0.25 ? Math.min(0.85, st / burn) : 0;
}
