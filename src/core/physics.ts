import type { ComponentInstance, Project } from './types';
import { getDef } from './catalog';
import { connectivity, simulate, supplyVolts, type Connectivity, type Issue, type SimInput } from './nets';

type Edge = { a: string; b: string; ohms: number };
type Source = { node: string; volts: number; resistance: number };

export interface CircuitResult {
  lit: Record<string, string[]>;
  warnings: Issue[];
  burnt: Record<string, string>;
  currents: Record<string, number>;
  brightness: Record<string, number>;
}

function shortestPath(start: string, goals: Set<string>, edges: Edge[]): number {
  if (goals.has(start)) return 0;
  const distance = new Map<string, number>([[start, 0]]);
  const visited = new Set<string>();
  while (true) {
    let current: string | null = null;
    let best = Infinity;
    for (const [node, value] of distance) {
      if (!visited.has(node) && value < best) { current = node; best = value; }
    }
    if (current === null) return Infinity;
    if (goals.has(current)) return best;
    visited.add(current);
    for (const edge of edges) {
      const next = edge.a === current ? edge.b : edge.b === current ? edge.a : null;
      if (next === null || visited.has(next)) continue;
      const value = best + edge.ohms;
      if (value < (distance.get(next) ?? Infinity)) distance.set(next, value);
    }
  }
}

function closestSource(start: string, sources: Source[], edges: Edge[]): { volts: number; resistance: number } | null {
  if (!sources.length) return null;
  const byNode = new Map<string, Source>();
  for (const source of sources) {
    const previous = byNode.get(source.node);
    if (!previous || source.volts > previous.volts) byNode.set(source.node, source);
  }
  const resistance = shortestPath(start, new Set(byNode.keys()), edges);
  if (!Number.isFinite(resistance)) return null;
  let selected: Source | null = null;
  for (const source of byNode.values()) {
    if (shortestPath(start, new Set([source.node]), edges) <= resistance + 1e-9 &&
        (!selected || source.volts > selected.volts)) selected = source;
  }
  return selected ? { volts: selected.volts, resistance: resistance + selected.resistance } : null;
}

const nodeOf = (conn: Connectivity, c: ComponentInstance, pin: string) =>
  conn.netOf.get(c.id + ':' + pin) ?? c.id + ':' + pin;

function forwardVoltage(type: string): number {
  if (type === 'led-red') return 2.0;
  if (type === 'led-green') return 2.2;
  if (type === 'led-blue') return 3.0;
  return 2.0;
}

function circuitEdges(project: Project, conn: Connectivity, pressed: string[]): Edge[] {
  const node = (c: ComponentInstance, p: string) => nodeOf(conn, c, p);
  const edges: Edge[] = [];
  for (const c of project.components) {
    if (c.type.startsWith('resistor-')) {
      const resistance = Math.max(0.1, Number(c.props.resistance) || 220);
      edges.push({ a: node(c, '1'), b: node(c, '2'), ohms: resistance });
    } else if (c.type === 'potentiometer') {
      const resistance = Math.max(1, Number(c.props.resistance) || 10000);
      const position = Math.max(0, Math.min(100, Number(c.props.position) || 0)) / 100;
      edges.push(
        { a: node(c, '1'), b: node(c, 'W'), ohms: Math.max(0.1, resistance * position) },
        { a: node(c, 'W'), b: node(c, '3'), ohms: Math.max(0.1, resistance * (1 - position)) },
      );
    } else if (c.type === 'button' && pressed.includes(c.id)) {
      edges.push({ a: node(c, 'A1'), b: node(c, 'B1'), ohms: 0.1 });
    }
  }
  return edges;
}

export function simulateCircuit(
  project: Project,
  input: SimInput,
  conn: Connectivity = connectivity(project),
): CircuitResult {
  const legacy = simulate(project, input, conn);
  const lit = { ...legacy.lit };
  const warnings = legacy.warnings.filter((w) => !w.message.includes('series resistor'));
  const burnt: Record<string, string> = {};
  const currents: Record<string, number> = {};
  const brightness: Record<string, number> = {};
  const edges = circuitEdges(project, conn, input.pressed);

  const sources: Source[] = [];
  const sinks = new Set<string>();
  for (const c of project.components) {
    const def = getDef(c.type)!;
    for (const pin of def.pins) {
      const node = nodeOf(conn, c, pin.id);
      const volts = supplyVolts(c, pin);
      if (volts !== undefined) sources.push({ node, volts, resistance: def.isBoard ? 2 : 1 });
      if (pin.kind === 'ground' && (def.isBoard || c.type === 'power-module')) sinks.add(node);
      if (def.isBoard && (pin.kind === 'gpio' || pin.kind === 'analog')) {
        const state = input.gpio[c.id + ':' + pin.id];
        if (state === true) sources.push({ node, volts: def.logic ?? 3.3, resistance: 40 });
        if (state === false) sinks.add(node);
      }
    }
  }

  // Simple board-level fault checks: hard shorts and 5 V applied to 3.3 V inputs.
  for (const net of conn.nets) {
    const powered = net.members.filter((m) => supplyVolts(m.component, m.pin) !== undefined);
    const ground = net.members.find((m) => m.pin.kind === 'ground' && (getDef(m.component.type)!.isBoard || m.component.type === 'power-module'));
    if (powered.length && ground) {
      for (const source of powered) {
        const victim = source.component;
        if (getDef(victim.type)!.isBoard || victim.type === 'power-module') {
          burnt[victim.id] = victim.label + ' has a direct supply-to-ground short. Switch off and inspect the wiring.';
          warnings.push({ level: 'error', component: victim.id, message: burnt[victim.id] });
        }
      }
    }
    const voltages = powered.map((m) => supplyVolts(m.component, m.pin)!).filter((v) => Number.isFinite(v));
    if (Math.max(0, ...voltages) > 3.6) {
      for (const member of net.members) {
        const def = getDef(member.component.type)!;
        if (def.isBoard && def.logic === 3.3 && (member.pin.kind === 'gpio' || member.pin.kind === 'analog')) {
          burnt[member.component.id] = member.component.label + ' received 5 V on ' + member.pin.name + '. The 3.3 V input is modeled as damaged.';
          warnings.push({ level: 'error', component: member.component.id, message: burnt[member.component.id] });
        }
      }
    }
  }

  for (const c of project.components) {
    if (!c.type.startsWith('led-')) continue;
    delete lit[c.id];
    const channels: [string, string][] = c.type === 'led-rgb'
      ? [['R', 'R'], ['G', 'G'], ['B', 'B']]
      : [['on', 'A']];
    let totalCurrent = 0;
    let maxBrightness = 0;
    for (const [channel, positive] of channels) {
      const anode = nodeOf(conn, c, positive);
      const cathode = nodeOf(conn, c, 'K');
      const source = closestSource(anode, sources, edges);
      const returnResistance = shortestPath(cathode, sinks, edges);
      if (!source || !Number.isFinite(returnResistance)) continue;
      const vf = forwardVoltage(c.type);
      const current = Math.max(0, (source.volts - vf) / (source.resistance + returnResistance + 28));
      if (current < 0.0005) continue;
      totalCurrent = Math.max(totalCurrent, current);
      maxBrightness = Math.max(maxBrightness, Math.min(1, current / 0.02));
      if (current > 0.032) {
        burnt[c.id] = c.label + ' overheated: ' + (current * 1000).toFixed(0) + ' mA. Disconnect power and add a series resistor.';
      } else {
        (lit[c.id] ??= []).push(channel);
      }
      if (current > 0.025) warnings.push({
        level: current > 0.032 ? 'error' : 'warning',
        component: c.id,
        message: c.label + ' draws about ' + (current * 1000).toFixed(0) + ' mA. The LED is over its 25 mA safe-use target; add a series resistor.',
      });
    }
    if (totalCurrent > 0) {
      currents[c.id] = totalCurrent * 1000;
      brightness[c.id] = maxBrightness;
    }
  }
  return { lit, warnings, burnt, currents, brightness };
}
