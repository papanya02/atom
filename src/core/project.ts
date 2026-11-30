import { z } from 'zod';
import type { ComponentInstance, Project, Vec3, Wire } from './types';
import { defaultProps, getDef } from './catalog';
import { freeSpot, norm, settle } from './geometry';

export const uid = (prefix = '') => {
  const bytes = new Uint8Array(6);
  globalThis.crypto.getRandomValues(bytes);
  return prefix + Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
};

const num = z.number().finite().min(-100000).max(100000);
const vec = z.tuple([num, num, num]);
const id = z.string().min(1).max(64).regex(/^[A-Za-z0-9_-]+$/);
const endpoint = z.object({ component: id, pin: z.string().min(1).max(16) }).strict();
export const colorSchema = z.string().regex(/^#[0-9a-fA-F]{6}$/);

export const projectSchema = z.object({
  format: z.literal('atom-project'),
  version: z.literal(1),
  id,
  name: z.string().min(1).max(120),
  createdAt: z.string().max(40),
  updatedAt: z.string().max(40),
  components: z.array(z.object({
    id, type: z.string().max(64), label: z.string().max(80), position: vec, rotation: vec,
    props: z.record(z.union([z.string().max(200), num])),
  }).strict()).max(500),
  wires: z.array(z.object({ id, from: endpoint, to: endpoint, color: colorSchema }).strict()).max(2000),
  programs: z.record(z.string().max(80000)).optional(),
  camera: z.object({ target: vec, yaw: num, pitch: num, distance: num }).optional(),
});

/** Keep only known, valid property values. */
export function cleanProps(type: string, input: Record<string, string | number>): Record<string, string | number> {
  const def = getDef(type)!;
  const out = defaultProps(def) as Record<string, string | number>;
  for (const p of def.props ?? []) {
    const v = input[p.key];
    if (v === undefined) continue;
    if (p.type === 'select' && p.options!.some((o) => o.value === v)) out[p.key] = v;
    if (p.type === 'range' && typeof v === 'number') out[p.key] = Math.min(p.max!, Math.max(p.min!, v));
    if (p.type === 'text' && typeof v === 'string') out[p.key] = v.slice(0, 32);
  }
  return out;
}

export function parseProject(raw: unknown): Project {
  const result = projectSchema.safeParse(raw);
  if (!result.success) {
    const first = result.error.issues[0];
    throw new Error(`Not a valid ATOM project (${first.path.join('.') || 'file'}: ${first.message}).`);
  }
  const p = result.data as Project;
  const seen = new Set<string>();
  for (const c of p.components) {
    if (!getDef(c.type)) throw new Error(`Unknown component type “${c.type}”. It may come from a newer version of ATOM.`);
    if (seen.has(c.id)) throw new Error(`Duplicate component id “${c.id}”.`);
    seen.add(c.id);
    c.props = cleanProps(c.type, c.props);
  }
  for (const w of p.wires) {
    if (seen.has(w.id)) throw new Error(`Duplicate id “${w.id}”.`);
    seen.add(w.id);
    for (const e of [w.from, w.to]) {
      const c = p.components.find((k) => k.id === e.component);
      if (!c || !getDef(c.type)!.pins.some((q) => q.id === e.pin)) throw new Error(`Wire ${w.id} points to a missing pin (${e.component}.${e.pin}).`);
    }
  }
  return p;
}

export function emptyProject(name = 'Untitled project'): Project {
  const now = new Date().toISOString();
  return { format: 'atom-project', version: 1, id: uid('p_'), name, createdAt: now, updatedAt: now, components: [], wires: [], programs: {} };
}

export function nextLabel(project: Project, type: string): string {
  const def = getDef(type)!;
  const base = def.isBoard ? def.name.replace(/ (R3|DevKit V1)$/, '') :
    type.startsWith('resistor') ? 'R' : type.startsWith('led') ? 'LED' : type.startsWith('breadboard') ? 'Breadboard' :
      ({ capacitor: 'C', button: 'Button', potentiometer: 'Pot', 'oled-096': 'OLED', 'lcd-1602': 'LCD', dht22: 'DHT22', 'hc-sr04': 'Sonar', sg90: 'Servo', buzzer: 'Buzzer', 'power-module': 'Power', 'pin-header': 'J', 'screw-terminal': 'T' } as Record<string, string>)[type] ?? def.name;
  const labels = new Set(project.components.map((c) => c.label));
  if (def.isBoard && !labels.has(base)) return base;
  for (let i = def.isBoard ? 2 : 1; ; i++) {
    const label = `${base}${def.isBoard ? ' ' : ''}${i}`;
    if (!labels.has(label)) return label;
  }
}

export interface AddOptions { at?: [number, number]; rotationY?: number; label?: string; snap?: boolean; id?: string; props?: Record<string, string | number> }

export function createComponent(project: Project, type: string, o: AddOptions = {}): ComponentInstance {
  const def = getDef(type);
  if (!def) throw new Error(`Unknown component type: ${type}`);
  const c: ComponentInstance = {
    id: o.id ?? uid('c_'), type, label: o.label || nextLabel(project, type), position: [0, def.restY, 0],
    rotation: [0, norm(o.rotationY ?? 0), 0], props: cleanProps(type, o.props ?? {}),
  };
  const [x, z] = o.at ?? freeSpot(project, type);
  c.position = settle(project, c, x, z, o.snap ?? true) as Vec3;
  return c;
}

export function createWire(from: Wire['from'], to: Wire['to'], color: string): Wire {
  return { id: uid('w_'), from, to, color };
}

export function removeComponent(project: Project, cid: string): Project {
  return {
    ...project,
    components: project.components.filter((c) => c.id !== cid),
    wires: project.wires.filter((w) => w.from.component !== cid && w.to.component !== cid),
  };
}

export function duplicateComponent(project: Project, cid: string): { project: Project; id: string } | null {
  const src = project.components.find((c) => c.id === cid);
  if (!src) return null;
  const def = getDef(src.type)!;
  const [x, z] = freeSpot(project, src.type, [src.position[0], src.position[2]]);
  const copy: ComponentInstance = { ...src, id: uid('c_'), label: nextLabel(project, src.type), props: { ...src.props } };
  copy.position = settle(project, copy, x, z, true);
  if (!def.seats) copy.position[1] = src.position[1];
  return { project: { ...project, components: [...project.components, copy] }, id: copy.id };
}

export const exportFileName = (p: Project) => `${p.name.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '').toLowerCase() || 'project'}.atom`;
export const serialize = (p: Project) => JSON.stringify(p, null, 2) + '\n';
