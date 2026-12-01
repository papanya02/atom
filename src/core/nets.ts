import type { ComponentInstance, Endpoint, PinDef, Project } from './types';
import { formatOhms, getDef } from './catalog';
import { seatedHoles } from './geometry';

export const key = (e: Endpoint) => `${e.component}:${e.pin}`;

export interface Net {
  id: string;
  members: { component: ComponentInstance; pin: PinDef }[];
}

export interface Connectivity {
  /** pin key → net id, only for pins connected to something else by a wire, hole or internal link. */
  netOf: Map<string, string>;
  nets: Net[];
  /** Pin keys that are used by a wire or pushed into a breadboard hole. */
  used: Set<string>;
  conflicts: string[];
}

export function connectivity(project: Project): Connectivity {
  const parent = new Map<string, string>();
  const find = (k: string): string => {
    if (!parent.has(k)) parent.set(k, k);
    let r = k;
    while (parent.get(r) !== r) r = parent.get(r)!;
    while (parent.get(k) !== r) { const n = parent.get(k)!; parent.set(k, r); k = n; }
    return r;
  };
  const union = (a: string, b: string) => { parent.set(find(a), find(b)); };

  const byId = new Map(project.components.map((c) => [c.id, c]));
  const used = new Set<string>();
  const holeOwner = new Map<string, string>();
  const conflicts: string[] = [];

  for (const w of project.wires) {
    union(key(w.from), key(w.to));
    used.add(key(w.from));
    used.add(key(w.to));
  }
  for (const c of project.components) {
    for (const s of seatedHoles(project, c)) {
      const a = `${c.id}:${s.pin}`;
      const h = `${s.bb}:${s.hole}`;
      if (holeOwner.has(h)) conflicts.push(`Two parts share hole ${s.hole.toUpperCase()}: ${holeOwner.get(h)} and ${c.label}.`);
      holeOwner.set(h, c.label);
      union(a, h);
      used.add(a);
      used.add(h);
    }
  }
  // Internal links only matter once at least one member is in use.
  for (const c of project.components) {
    for (const group of getDef(c.type)?.internal ?? []) {
      for (let i = 1; i < group.length; i++) union(`${c.id}:${group[0]}`, `${c.id}:${group[i]}`);
    }
  }

  const groups = new Map<string, string[]>();
  for (const k of parent.keys()) {
    const r = find(k);
    if (!groups.has(r)) groups.set(r, []);
    groups.get(r)!.push(k);
  }

  const netOf = new Map<string, string>();
  const nets: Net[] = [];
  for (const keys of groups.values()) {
    if (!keys.some((k) => used.has(k))) continue;
    const id = `N${nets.length + 1}`;
    const members: Net['members'] = [];
    for (const k of keys) {
      netOf.set(k, id);
      const i = k.indexOf(':');
      const c = byId.get(k.slice(0, i));
      const p = c && getDef(c.type)?.pins.find((q) => q.id === k.slice(i + 1));
      if (c && p) members.push({ component: c, pin: p });
    }
    nets.push({ id, members });
  }
  return { netOf, nets, used, conflicts };
}

export const supplyVolts = (c: ComponentInstance, p: PinDef): number | undefined => {
  if (c.type === 'power-module' && p.id === 'TP') return Number(c.props.topVolts);
  if (c.type === 'power-module' && p.id === 'BP') return Number(c.props.bottomVolts);
  return p.kind === 'power' ? p.volts : undefined;
};

/** Human-readable list of the meaningful members of a net (breadboard holes are summarised). */
export function netSummary(net: Net): string[] {
  return net.members.filter((m) => !getDef(m.component.type)?.breadboardColumns).map((m) => `${m.component.label} ${m.pin.name}`);
}

export interface Issue { level: 'error' | 'warning'; message: string; component?: string }

/** Pins whose electrical connections matter for the "unused pins" report. */
export function unusedPins(project: Project, conn = connectivity(project)) {
  return project.components
    .filter((c) => !getDef(c.type)?.breadboardColumns)
    .map((c) => {
      const pins = getDef(c.type)!.pins.filter((p) => {
        const id = conn.netOf.get(`${c.id}:${p.id}`);
        if (!id) return true;
        const net = conn.nets.find((n) => n.id === id)!;
        // A pin alone in a breadboard strip is not connected to any other part.
        return !net.members.some((m) => (m.component.id !== c.id) && !getDef(m.component.type)?.breadboardColumns);
      });
      return { component: c, pins };
    });
}

/** Basic rule checks. Passing them does not prove a circuit is correct. */
export function checkStatic(project: Project, conn = connectivity(project)): Issue[] {
  const issues: Issue[] = conn.conflicts.map((message) => ({ level: 'warning' as const, message }));
  for (const net of conn.nets) {
    const supplies = net.members.map((m) => ({ m, v: supplyVolts(m.component, m.pin) })).filter((s) => s.v);
    const gnd = net.members.find((m) => m.pin.kind === 'ground' && (getDef(m.component.type)!.isBoard || m.component.type === 'power-module'));
    if (supplies.length && gnd) {
      issues.push({ level: 'error', component: gnd.component.id, message: `Short circuit: ${supplies[0].m.component.label} ${supplies[0].m.pin.name} is connected to ground.` });
    }
    const volts = [...new Set(supplies.map((s) => s.v))];
    if (volts.length > 1) issues.push({ level: 'error', message: `Different supplies are tied together (${volts.join(' V and ')} V).` });
    if (volts.some((v) => v! > 3.6)) {
      const victim = net.members.find((m) => getDef(m.component.type)!.logic === 3.3 && (m.pin.kind === 'gpio' || m.pin.kind === 'analog'));
      if (victim) issues.push({ level: 'error', component: victim.component.id, message: `5 V reaches ${victim.component.label} ${victim.pin.name}, a 3.3 V pin.` });
    }
  }
  for (const c of project.components) {
    if (!c.type.startsWith('led-')) continue;
    const a = conn.netOf.get(`${c.id}:${c.type === 'led-rgb' ? 'R' : 'A'}`);
    if (a && a === conn.netOf.get(`${c.id}:K`)) issues.push({ level: 'warning', component: c.id, message: `${c.label} has both leads on the same net.` });
  }
  return issues;
}

export function describeValue(c: ComponentInstance): string {
  if (c.props.resistance !== undefined) return formatOhms(Number(c.props.resistance));
  if (c.props.capacitance !== undefined) return `${c.props.capacitance} µF`;
  return '';
}
