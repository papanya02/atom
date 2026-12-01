/** Strict, validated commands that the AI assistant may propose. Nothing here executes code. */
import { z } from 'zod';
import type { ComponentInstance, Project, Vec3 } from './types';
import { WIRE_COLORS } from './types';
import { CATALOG, getDef } from './catalog';
import { BB_HEIGHT, PITCH } from './breadboard';
import { cleanProps, createComponent, createWire, removeComponent } from './project';
import { endpointWorld, isBreadboard, norm, pinWorld, round, transformComponent } from './geometry';
import { connectivity, type Issue } from './nets';
import { checkCircuit } from './electrical';

const ref = z.string().min(1).max(64);
const coord = z.number().finite().min(-1000).max(1000);
const placement = {
  x: coord.optional(), z: coord.optional(),
  breadboard: ref.optional(), hole: z.string().regex(/^[a-j]\d{1,2}$/i).optional(),
};
const endpoint = z.object({ component: ref, pin: z.string().min(1).max(16) }).strict();
const propsSchema = z.object({
  resistance: z.number().optional(), capacitance: z.number().optional(), position: z.number().optional(), angle: z.number().optional(),
  text: z.string().max(32).optional(), topVolts: z.number().optional(), bottomVolts: z.number().optional(),
}).strict();

export const actionSchema = z.discriminatedUnion('type', [
  z.object({ type: z.literal('add_component'), componentType: z.string(), ref: ref.optional(), label: z.string().max(40).optional(), rotationY: coord.optional(), props: propsSchema.optional(), ...placement }).strict(),
  z.object({ type: z.literal('remove_component'), id: ref }).strict(),
  z.object({ type: z.literal('move_component'), id: ref, ...placement }).strict(),
  z.object({ type: z.literal('rotate_component'), id: ref, rotationY: coord }).strict(),
  z.object({ type: z.literal('add_wire'), from: endpoint, to: endpoint, color: z.string().max(16).optional() }).strict(),
  z.object({ type: z.literal('remove_wire'), id: ref }).strict(),
  z.object({ type: z.literal('update_component_properties'), id: ref, label: z.string().min(1).max(40).optional(), props: propsSchema.optional() }).strict(),
]);
export type Action = z.infer<typeof actionSchema>;

export const proposalSchema = z.object({
  summary: z.string().max(600),
  actions: z.array(actionSchema).min(1).max(60),
}).strict();
export type Proposal = z.infer<typeof proposalSchema>;

export interface DryRun {
  ok: boolean;
  project: Project;
  steps: { text: string; error?: string }[];
  /** Components added or changed, used to draw the preview. */
  touched: string[];
  newWires: string[];
  /** Rule-check findings that the change would introduce. */
  issues: Issue[];
}

/** Drop null values, which models often send for unused optional fields. */
function stripNulls(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(stripNulls);
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).filter(([, x]) => x !== null).map(([k, x]) => [k, stripNulls(x)]));
  return v;
}

export function parseProposal(raw: unknown): Proposal {
  const r = proposalSchema.safeParse(stripNulls(raw));
  if (!r.success) {
    const i = r.error.issues[0];
    throw new Error(`The AI sent an invalid change request (${i.path.join('.')}: ${i.message}). Nothing was changed.`);
  }
  return r.data;
}

/** Apply actions to a copy of the project. Any failing step makes the whole proposal invalid. */
export function dryRun(project: Project, proposal: Proposal): DryRun {
  let p = project;
  const refs = new Map<string, string>();
  const steps: DryRun['steps'] = [];
  const touched = new Set<string>();
  const newWires: string[] = [];

  const find = (r: string): ComponentInstance => {
    const id = refs.get(r) ?? r;
    const c = p.components.find((k) => k.id === id);
    if (!c) throw new Error(`No component “${r}” in this project.`);
    return c;
  };
  const resolvePin = (e: { component: string; pin: string }) => {
    const c = find(e.component);
    const def = getDef(c.type)!;
    const pin = def.pins.find((q) => q.id.toLowerCase() === e.pin.toLowerCase());
    if (!pin) throw new Error(`${c.label} has no pin “${e.pin}”.`);
    return { c, pin };
  };
  const place = (c: ComponentInstance, a: { x?: number; z?: number; breadboard?: string; hole?: string }): Vec3 | null => {
    if (a.breadboard || a.hole) {
      if (!a.breadboard || !a.hole) throw new Error('Breadboard placement needs both a breadboard id and a hole.');
      const bb = find(a.breadboard);
      if (!isBreadboard(bb)) throw new Error(`${bb.label} is not a breadboard.`);
      const def = getDef(c.type)!;
      if (!def.seats) throw new Error(`${def.name} cannot be pushed into a breadboard.`);
      const hole = getDef(bb.type)!.pins.find((q) => q.id === a.hole!.toLowerCase());
      if (!hole) throw new Error(`${bb.label} has no hole ${a.hole}.`);
      const hw = pinWorld(bb, hole);
      const probe = { ...c, position: [0, 0, 0] as Vec3 };
      const w = pinWorld(probe, def.pins[0]);
      return [round(hw[0] - w[0]), round(bb.position[1] + BB_HEIGHT), round(hw[2] - w[2])];
    }
    if (a.x === undefined && a.z === undefined) return null;
    const x = a.x ?? c.position[0];
    const z = a.z ?? c.position[2];
    const moved = createComponent(p, c.type, { at: [x, z], rotationY: c.rotation[1] });
    return moved.position;
  };

  for (const a of proposal.actions) {
    let text = a.type.replace(/_/g, ' ');
    try {
      switch (a.type) {
        case 'add_component': {
          if (!getDef(a.componentType)) throw new Error(`“${a.componentType}” is not in the component library.`);
          if (a.ref && (refs.has(a.ref) || p.components.some((c) => c.id === a.ref))) throw new Error(`Reference “${a.ref}” is already taken.`);
          const c = createComponent(p, a.componentType, { label: a.label, rotationY: a.rotationY, props: a.props as Record<string, string | number> });
          const pos = place(c, a);
          if (pos) c.position = pos;
          p = { ...p, components: [...p.components, c] };
          if (a.ref) refs.set(a.ref, c.id);
          touched.add(c.id);
          text = `Add ${getDef(c.type)!.name} as ${c.label}${a.hole ? ` at hole ${a.hole.toUpperCase()}` : ''}`;
          break;
        }
        case 'remove_component': {
          const c = find(a.id);
          const n = p.wires.filter((w) => w.from.component === c.id || w.to.component === c.id).length;
          p = removeComponent(p, c.id);
          touched.delete(c.id);
          text = `Remove ${c.label}${n ? ` and ${n} connected wire${n > 1 ? 's' : ''}` : ''}`;
          break;
        }
        case 'move_component': {
          const c = find(a.id);
          const pos = place(c, a);
          if (!pos) throw new Error('Move needs a target position.');
          p = transformComponent(p, c.id, pos);
          touched.add(c.id);
          text = `Move ${c.label} to ${a.hole ? `hole ${a.hole.toUpperCase()}` : `X ${pos[0].toFixed(1)}, Z ${pos[2].toFixed(1)} mm`}`;
          break;
        }
        case 'rotate_component': {
          const c = find(a.id);
          p = transformComponent(p, c.id, c.position, [c.rotation[0], norm(a.rotationY), c.rotation[2]]);
          touched.add(c.id);
          text = `Rotate ${c.label} to ${norm(a.rotationY)}°`;
          break;
        }
        case 'add_wire': {
          const from = resolvePin(a.from);
          const to = resolvePin(a.to);
          if (from.c.id === to.c.id && from.pin.id === to.pin.id) throw new Error('A wire needs two different pins.');
          const same = (x: { component: string; pin: string }, y: typeof from) => x.component === y.c.id && x.pin === y.pin.id;
          if (p.wires.some((w) => (same(w.from, from) && same(w.to, to)) || (same(w.from, to) && same(w.to, from)))) throw new Error('These pins are already wired.');
          const color = WIRE_COLORS.find((c) => c.name.toLowerCase() === a.color?.toLowerCase())?.hex
            ?? (/^#[0-9a-f]{6}$/i.test(a.color ?? '') ? a.color! : autoColor(from.pin.kind, to.pin.kind, newWires.length));
          const w = createWire({ component: from.c.id, pin: from.pin.id }, { component: to.c.id, pin: to.pin.id }, color);
          if (!endpointWorld(p, w.from) || !endpointWorld(p, w.to)) throw new Error('Wire endpoint not found.');
          p = { ...p, wires: [...p.wires, w] };
          newWires.push(w.id);
          text = `Wire ${from.c.label} ${from.pin.name} → ${to.c.label} ${to.pin.name}`;
          break;
        }
        case 'remove_wire': {
          const w = p.wires.find((k) => k.id === a.id);
          if (!w) throw new Error(`No wire “${a.id}”.`);
          p = { ...p, wires: p.wires.filter((k) => k !== w) };
          text = `Remove wire ${find(w.from.component).label} ${w.from.pin} → ${find(w.to.component).label} ${w.to.pin}`;
          break;
        }
        case 'update_component_properties': {
          const c = find(a.id);
          const def = getDef(c.type)!;
          for (const [k, v] of Object.entries(a.props ?? {})) {
            const prop = def.props?.find((q) => q.key === k);
            if (!prop) throw new Error(`${c.label} has no property “${k}”.`);
            if (cleanProps(c.type, { ...c.props, [k]: v })[k] !== v) throw new Error(`${v} is not a supported ${prop.label.toLowerCase()} for ${c.label}.`);
          }
          const next = { ...c, label: a.label ?? c.label, props: { ...c.props, ...(a.props as Record<string, string | number>) } };
          p = { ...p, components: p.components.map((k) => (k.id === c.id ? next : k)) };
          touched.add(c.id);
          text = `Update ${c.label}: ${[a.label ? `name → ${a.label}` : '', ...Object.entries(a.props ?? {}).map(([k, v]) => `${k} → ${v}`)].filter(Boolean).join(', ')}`;
          break;
        }
      }
      steps.push({ text });
    } catch (e) {
      steps.push({ text, error: (e as Error).message });
    }
  }
  const before = new Set(checkCircuit(project).map((i) => i.message));
  return {
    ok: steps.every((s) => !s.error), project: p, steps, touched: [...touched].filter((id) => p.components.some((c) => c.id === id)),
    newWires, issues: checkCircuit(p).filter((i) => !before.has(i.message)),
  };
}

function autoColor(a: string, b: string, i: number) {
  if (a === 'ground' || b === 'ground') return WIRE_COLORS[1].hex;
  if (a === 'power' || b === 'power') return WIRE_COLORS[0].hex;
  return WIRE_COLORS[[2, 3, 4, 5, 6, 7][i % 6]].hex;
}

/** Compact structured description of the project that is sent to the model. */
export function snapshot(project: Project, selectedId?: string) {
  const conn = connectivity(project);
  const f = (n: number) => Math.round(n * 100) / 100;
  return {
    units: 'millimetres; X right, Y up, Z toward the viewer',
    gridPitch: PITCH,
    name: project.name,
    selected: selectedId ?? null,
    components: project.components.map((c) => {
      const def = getDef(c.type)!;
      const base = { id: c.id, type: c.type, label: c.label, position: c.position.map(f), rotation: c.rotation.map(f), size: def.size, props: c.props };
      if (def.breadboardColumns) {
        const occupied = def.pins.filter((p) => conn.used.has(`${c.id}:${p.id}`)).map((p) => p.id);
        return { ...base, columns: def.breadboardColumns, occupiedHoles: occupied };
      }
      return { ...base, pins: def.pins.map((p) => ({ id: p.id, name: p.name, kind: p.kind, net: conn.netOf.get(`${c.id}:${p.id}`) ?? null })) };
    }),
    wires: project.wires.map((w) => ({ id: w.id, from: w.from, to: w.to, color: w.color })),
    nets: conn.nets.map((n) => ({ id: n.id, pins: n.members.map((m) => `${m.component.id}:${m.pin.id}`) })),
    checks: checkCircuit(project, conn).map((i) => i.message),
  };
}

export const librarySummary = () => CATALOG.map((d) => ({
  type: d.type, name: d.name, size: d.size, fitsBreadboard: !!d.seats,
  pins: d.breadboardColumns ? `holes a1..j${d.breadboardColumns}; rails tp/tn/bp/bn 1..N` : d.pins.map((p) => ({ id: p.id, dx: Math.round(p.x * 100) / 100, dz: Math.round(p.z * 100) / 100 })),
  props: d.props?.map((p) => ({ key: p.key, allowed: p.options?.map((o) => o.value) ?? p.type })),
}));
