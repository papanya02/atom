/**
 * DC electrical solver (modified nodal analysis with piecewise-linear diodes) and failure model.
 * Ideas and parameters (LED forward voltages, 15 Ω LED slope, ~35 mA LED burn-out, resistor power
 * rating, supply short-circuit detection) follow designElectronics by Nesara Hippla (MIT licence),
 * see NOTICE.md. Results are an engineering approximation, not SPICE.
 */
import type { ComponentInstance, Project } from './types';
import { getDef } from './catalog';
import { checkStatic, connectivity, type Connectivity, type Issue } from './nets';

export type PinMode = 'out' | 'in' | 'pullup';
export interface PinDrive { mode: PinMode; /** 0..1; fractions mean PWM duty */ level: number }

export const BOARD_SPEC: Record<string, { vio: number; rout: number; adc: number; pinLimit: number }> = {
  'arduino-uno': { vio: 5, rout: 25, adc: 1023, pinLimit: 0.04 },
  'esp32-devkit': { vio: 3.3, rout: 35, adc: 4095, pinLimit: 0.04 },
  'pi-pico': { vio: 3.3, rout: 40, adc: 4095, pinLimit: 0.04 },
};

const LED_VF: Record<string, number> = { red: 1.8, green: 2.2, blue: 3.0, yellow: 2.1, white: 3.0 };
const RGB_VF: Record<string, number> = { R: 1.9, G: 3.0, B: 3.0 };
export const LED_MAX = 0.035; // amperes

/** Modules that are powered through VCC/GND pins. */
const MODULES: Record<string, { min: number; burn: number; load: number }> = {
  'oled-096': { min: 2.8, burn: 6, load: 330 },
  'lcd-1602': { min: 4.0, burn: 6, load: 250 },
  dht22: { min: 3.3, burn: 6.5, load: 2000 },
  'hc-sr04': { min: 4.5, burn: 6, load: 330 },
  sg90: { min: 3.8, burn: 7.5, load: 60 },
};

export interface Stress { id: string; ratio: number; burnAt: number; reason: string }
export interface SolveInput { drives: Record<string, PinDrive>; pressed: string[]; dead: ReadonlySet<string> }
export interface SolveResult {
  volt: Record<string, number>;
  /** component id → channel → 0..2 (1 = nominal brightness) */
  brightness: Record<string, Record<string, number>>;
  powered: Record<string, boolean>;
  stress: Stress[];
  /** input pins: voltage by pin key */
  pinVolt: Record<string, number>;
}

interface Raw { v: Float64Array; cur: Record<string, number>; idx: Map<string, number>; ground: Set<string> }

const mA = (a: number) => `${Math.round(Math.abs(a) * 1000)} mA`;

function solveLinear(A: Float64Array[], b: Float64Array, n: number): Float64Array {
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(A[r][c]) > Math.abs(A[p][c])) p = r;
    if (Math.abs(A[p][c]) < 1e-18) continue;
    [A[c], A[p]] = [A[p], A[c]];
    [b[c], b[p]] = [b[p], b[c]];
    for (let r = c + 1; r < n; r++) {
      const f = A[r][c] / A[c][c];
      if (!f) continue;
      for (let k = c; k < n; k++) A[r][k] -= f * A[c][k];
      b[r] -= f * b[c];
    }
  }
  const x = new Float64Array(n);
  for (let r = n - 1; r >= 0; r--) {
    let s = b[r];
    for (let k = r + 1; k < n; k++) s -= A[r][k] * x[k];
    x[r] = Math.abs(A[r][r]) < 1e-18 ? 0 : s / A[r][r];
  }
  return x;
}

function solveState(project: Project, conn: Connectivity, input: SolveInput, fractional: 'hi' | 'lo' | null): Raw {
  const netIdx = new Map<string, number>();
  const ground = new Set<string>();
  // Every ground pin of a board or power module is the 0 V reference.
  for (const c of project.components) {
    const def = getDef(c.type)!;
    if (!def.isBoard && c.type !== 'power-module') continue;
    for (const p of def.pins) if (p.kind === 'ground') { const n = conn.netOf.get(`${c.id}:${p.id}`); if (n) ground.add(n); }
  }
  const node = (c: ComponentInstance, pin: string): number => {
    const n = conn.netOf.get(`${c.id}:${pin}`);
    if (!n) return -1;
    if (ground.has(n)) return 0;
    let i = netIdx.get(n);
    if (i === undefined) { i = netIdx.size + 1; netIdx.set(n, i); }
    return i;
  };

  type Cond = [number, number, number];
  const conds: Cond[] = [];
  const injections: [number, number][] = []; // node, current into node
  const diodes: { a: number; k: number; vf: number; ron: number; key: string }[] = [];
  const cur: Record<string, number> = {};
  const sources: { key: string; node: number; v: number; r: number; board?: boolean }[] = [];

  const g = (a: number, b: number, ohms: number) => { if (a >= 0 && b >= 0 && a !== b) conds.push([a, b, 1 / Math.max(ohms, 1e-3)]); };
  const src = (key: string, n: number, v: number, r: number, board = false) => {
    if (n < 0) return;
    sources.push({ key, node: n, v, r, board });
    conds.push([n, 0, 1 / r]);
    injections.push([n, v / r]);
  };

  for (const c of project.components) {
    const def = getDef(c.type)!;
    const dead = input.dead.has(c.id);
    const spec = BOARD_SPEC[c.type];
    if (def.isBoard && spec && !dead) {
      for (const p of def.pins) {
        const n = node(c, p.id);
        if (p.kind === 'power' && p.volts) src(`pwr:${c.id}:${p.id}`, n, p.volts, p.volts > 4 ? 0.5 : 1.2, true);
        if (p.kind !== 'gpio' && p.kind !== 'analog') continue;
        if (p.id === 'VP' || p.id === 'VN' || p.id === 'D34' || p.id === 'D35') continue; // input-only pads
        const d = input.drives[`${c.id}:${p.id}`];
        if (!d || n < 0) continue;
        if (d.mode === 'pullup') { src(`pull:${c.id}:${p.id}`, n, spec.vio, 35000); continue; }
        if (d.mode !== 'out') continue;
        const level = d.level > 0 && d.level < 1 ? (fractional === 'hi' ? 1 : 0) : d.level;
        src(`gpio:${c.id}:${p.id}`, n, level >= 0.5 ? spec.vio : 0, spec.rout, true);
      }
    }
    if (c.type === 'power-module' && !dead) {
      src(`pwr:${c.id}:TP`, node(c, 'TP'), Number(c.props.topVolts), 0.4);
      src(`pwr:${c.id}:BP`, node(c, 'BP'), Number(c.props.bottomVolts), 0.4);
    }
    if (dead && (c.type.startsWith('led-') || c.type.startsWith('resistor-') || c.type === 'potentiometer')) continue;
    if (c.type.startsWith('resistor-')) g(node(c, '1'), node(c, '2'), Number(c.props.resistance));
    else if (c.type === 'potentiometer') {
      const r = Number(c.props.resistance), t = Number(c.props.position) / 100;
      g(node(c, '1'), node(c, 'W'), Math.max(1, r * t));
      g(node(c, 'W'), node(c, '3'), Math.max(1, r * (1 - t)));
    } else if (c.type === 'button' && input.pressed.includes(c.id)) g(node(c, 'A1'), node(c, 'B1'), 0.02);
    else if (c.type === 'led-rgb') {
      for (const ch of ['R', 'G', 'B']) diodes.push({ a: node(c, ch), k: node(c, 'K'), vf: RGB_VF[ch], ron: 15, key: `led|${c.id}|${ch}` });
    } else if (c.type.startsWith('led-')) diodes.push({ a: node(c, 'A'), k: node(c, 'K'), vf: LED_VF[c.type.slice(4)] ?? 2, ron: 15, key: `led|${c.id}|on` });
    else if (c.type === 'buzzer') diodes.push({ a: node(c, 'P'), k: node(c, 'N'), vf: 0.4, ron: 110, key: `led|${c.id}|on` });
    else if (MODULES[c.type] && !dead) g(node(c, c.type === 'sg90' ? 'VCC' : 'VCC'), node(c, 'GND'), MODULES[c.type].load);
  }

  const n = netIdx.size;
  const idx = netIdx;
  const base = Array.from({ length: n }, () => new Float64Array(n));
  const baseB = new Float64Array(n);
  const stamp = (A: Float64Array[], a: number, b: number, gv: number) => {
    if (a > 0) A[a - 1][a - 1] += gv;
    if (b > 0) A[b - 1][b - 1] += gv;
    if (a > 0 && b > 0) { A[a - 1][b - 1] -= gv; A[b - 1][a - 1] -= gv; }
  };
  for (const [a, b, gv] of conds) stamp(base, a, b, gv);
  for (let i = 0; i < n; i++) base[i][i] += 1e-9;
  for (const [nd, i] of injections) if (nd > 0) baseB[nd - 1] += i;

  const live = diodes.filter((d) => d.a >= 0 && d.k >= 0 && d.a !== d.k);
  const on = live.map(() => false);
  let v: Float64Array = new Float64Array(n);
  const volt = (i: number) => (i > 0 ? v[i - 1] : 0);
  for (let iter = 0; iter < 80; iter++) {
    const A = base.map((r) => Float64Array.from(r));
    const b = Float64Array.from(baseB);
    live.forEach((d, i) => {
      if (!on[i]) return;
      const gd = 1 / d.ron;
      stamp(A, d.a, d.k, gd);
      if (d.a > 0) b[d.a - 1] += gd * d.vf;
      if (d.k > 0) b[d.k - 1] -= gd * d.vf;
    });
    v = n ? solveLinear(A, b, n) : v;
    let worst = -1, amount = 1e-6;
    live.forEach((d, i) => {
      const drop = volt(d.a) - volt(d.k) - d.vf;
      const wrong = on[i] ? (drop < -1e-6 ? -drop : 0) : drop > 1e-6 ? drop : 0;
      if (wrong > amount) { amount = wrong; worst = i; }
    });
    if (worst < 0) break;
    on[worst] = !on[worst];
  }

  live.forEach((d, i) => {
    const drop = volt(d.a) - volt(d.k);
    cur[d.key] = on[i] ? (drop - d.vf) / d.ron : 0;
    cur[`rev|${d.key}`] = Math.max(0, -drop);
  });
  for (const s of sources) cur[s.key] = (s.v - volt(s.node)) / s.r;
  for (const c of project.components) {
    if (c.type.startsWith('resistor-')) {
      const a = node(c, '1'), b = node(c, '2');
      if (a >= 0 && b >= 0) { const dv = volt(a) - volt(b); cur[`res|${c.id}`] = (dv * dv) / Number(c.props.resistance); }
    }
    const m = MODULES[c.type];
    if (m) {
      const a = node(c, 'VCC'), b = node(c, 'GND');
      if (a >= 0 && b >= 0) cur[`mod|${c.id}`] = volt(a) - volt(b);
    }
  }
  return { v: Float64Array.from([0, ...v]), cur, idx, ground };
}

/** Solve the circuit for the given pin drives and return brightness, voltages and part stress. */
export function solve(project: Project, input: SolveInput, conn: Connectivity = connectivity(project)): SolveResult {
  const fractions = Object.values(input.drives).filter((d) => d.mode === 'out' && d.level > 0 && d.level < 1);
  const duty = fractions.length ? fractions.reduce((s, d) => s + d.level, 0) / fractions.length : 1;
  const hi = solveState(project, conn, input, fractions.length ? 'hi' : null);
  const lo = fractions.length ? solveState(project, conn, input, 'lo') : hi;
  const w = fractions.length ? duty : 1;
  const mix = (a: number | undefined, b: number | undefined) => w * (a ?? 0) + (1 - w) * (b ?? 0);
  const cur: Record<string, number> = {};
  for (const k of new Set([...Object.keys(hi.cur), ...Object.keys(lo.cur)])) cur[k] = mix(hi.cur[k], lo.cur[k]);

  const volt: Record<string, number> = {};
  const pinVolt: Record<string, number> = {};
  for (const [key, net] of conn.netOf) {
    const idx = hi.ground.has(net) ? 0 : hi.idx.get(net);
    if (idx === undefined) continue;
    volt[key] = mix(hi.v[idx], lo.v[lo.idx.get(net) ?? 0]);
  }
  for (const key of Object.keys(input.drives)) if (volt[key] !== undefined) pinVolt[key] = volt[key];

  const brightness: SolveResult['brightness'] = {};
  const powered: Record<string, boolean> = {};
  const stress: Stress[] = [];
  const add = (s: Stress) => { if (s.ratio > 0.01) stress.push(s); };

  for (const c of project.components) {
    const def = getDef(c.type)!;
    for (const ch of ['on', 'R', 'G', 'B']) {
      const i = cur[`led|${c.id}|${ch}`];
      if (i === undefined) continue;
      const isBuzzer = c.type === 'buzzer';
      (brightness[c.id] ??= {})[ch] = isBuzzer ? (i > 0.005 ? 1 : 0) : i < 1e-4 ? 0 : Math.min(2, i / 0.015);
      if (!isBuzzer) {
        add({ id: c.id, ratio: i / LED_MAX, burnAt: 0.5, reason: `${mA(i)} through ${c.label} (an LED handles about 20 mA, 35 mA kills it). It needs a series resistor.` });
        const rev = cur[`rev|led|${c.id}|${ch}`] ?? 0;
        if (rev > 5) add({ id: c.id, ratio: rev / 5, burnAt: 0.5, reason: `${c.label} has ${rev.toFixed(1)} V in reverse.` });
      }
    }
    const p = cur[`res|${c.id}`];
    if (p !== undefined) add({ id: c.id, ratio: p / (0.25 * 1.05), burnAt: 1.5, reason: `${c.label} dissipates ${p.toFixed(2)} W, over its ¼ W rating.` });
    const m = MODULES[c.type];
    const sv = cur[`mod|${c.id}`];
    if (m && sv !== undefined) {
      powered[c.id] = !input.dead.has(c.id) && sv >= m.min;
      if (sv > m.burn) add({ id: c.id, ratio: sv / m.burn, burnAt: 0.8, reason: `${c.label} is supplied with ${sv.toFixed(1)} V (max ${m.burn} V).` });
      if (sv < -1) add({ id: c.id, ratio: 4, burnAt: 0.8, reason: `${c.label} is connected with reversed polarity (VCC and GND swapped).` });
    }
    const spec = BOARD_SPEC[c.type];
    if (def.isBoard && spec && !input.dead.has(c.id)) {
      let worst: Stress | null = null;
      const consider = (s: Stress) => { if (!worst || s.ratio > worst.ratio) worst = s; };
      for (const [k, v] of Object.entries(cur)) {
        if (k.startsWith(`gpio:${c.id}:`)) consider({ id: c.id, ratio: Math.abs(v) / spec.pinLimit, burnAt: 1.5, reason: `Pin ${k.split(':')[2]} of ${c.label} carries ${mA(v)} (limit about ${mA(spec.pinLimit)}).` });
        if (k.startsWith(`pwr:${c.id}:`) && v > 0.7) consider({ id: c.id, ratio: v / 0.7, burnAt: 1.5, reason: `Short circuit: ${mA(v)} is drawn from ${k.split(':')[2]} of ${c.label}.` });
      }
      if (spec.vio < 4) {
        for (const pin of def.pins) {
          if (pin.kind !== 'gpio' && pin.kind !== 'analog') continue;
          const vv = volt[`${c.id}:${pin.id}`];
          if (vv !== undefined && vv > 3.9) consider({ id: c.id, ratio: vv / 3.6 * 1.5, burnAt: 1.5, reason: `${vv.toFixed(1)} V on 3.3 V pin ${pin.id} of ${c.label}.` });
        }
      }
      if (worst) add(worst);
    }
    if (c.type === 'power-module') {
      for (const [k, v] of Object.entries(cur)) if (k.startsWith(`pwr:${c.id}:`) && v > 0.8) add({ id: c.id, ratio: v / 0.8, burnAt: 1.5, reason: `Short circuit: ${mA(v)} drawn from ${c.label}.` });
    }
  }
  return { volt, brightness, powered, stress, pinVolt };
}

/** Pin number as used in sketches → board pin id. */
export function sketchPin(boardType: string, n: number): string | null {
  if (boardType === 'arduino-uno') return n >= 14 && n <= 19 ? `A${n - 14}` : n >= 0 && n <= 13 ? `D${n}` : null;
  if (boardType === 'pi-pico') return `GP${n}`;
  if (n === 36) return 'VP';
  if (n === 39) return 'VN';
  if (n === 1) return 'TX0';
  if (n === 3) return 'RX0';
  return `D${n}`;
}

export const ANALOG_PINS: Record<string, number[]> = { 'arduino-uno': [14, 15, 16, 17, 18, 19], 'esp32-devkit': [36, 39, 34, 35, 32, 33], 'pi-pico': [26, 27, 28] };
export const BUILTIN_LED: Record<string, number> = { 'arduino-uno': 13, 'esp32-devkit': 2, 'pi-pico': 25 };

/** Static rules plus a worst-case solve with every GPIO driven high and every button pressed. */
export function checkCircuit(project: Project, conn: Connectivity = connectivity(project)): Issue[] {
  const issues = checkStatic(project, conn);
  const drives: Record<string, PinDrive> = {};
  for (const c of project.components) {
    const d = getDef(c.type)!;
    if (d.isBoard) for (const p of d.pins) if (p.kind === 'gpio') drives[`${c.id}:${p.id}`] = { mode: 'out', level: 1 };
  }
  const r = solve(project, { drives, pressed: project.components.filter((c) => c.type === 'button').map((c) => c.id), dead: new Set() }, conn);
  const seen = new Set(issues.map((i) => i.message));
  for (const s of r.stress) {
    if (s.ratio < 1) continue;
    const message = `${s.reason}`;
    if (!seen.has(message)) { seen.add(message); issues.push({ level: 'warning', component: s.id, message }); }
  }
  return issues;
}
