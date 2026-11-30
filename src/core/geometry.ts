import type { ComponentInstance, PinDef, Project, Vec3, Wire } from './types';
import { getDef } from './catalog';
import { BB_HEIGHT, PITCH } from './breadboard';

const RAD = Math.PI / 180;

/** Rotate a local vector by the component's Euler angles (Ry * Rx * Rz). */
export function rotateVec(v: Vec3, rot: Vec3): Vec3 {
  let [x, y, z] = v;
  const [rx, ry, rz] = [rot[0] * RAD, rot[1] * RAD, rot[2] * RAD];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  return [x, y, z];
}

export function toWorld(c: ComponentInstance, local: Vec3): Vec3 {
  const r = rotateVec(local, c.rotation);
  return [r[0] + c.position[0], r[1] + c.position[1], r[2] + c.position[2]];
}

export function toLocal(c: ComponentInstance, world: Vec3): Vec3 {
  let x = world[0] - c.position[0];
  let y = world[1] - c.position[1];
  let z = world[2] - c.position[2];
  const [rx, ry, rz] = [-c.rotation[0] * RAD, -c.rotation[1] * RAD, -c.rotation[2] * RAD];
  [x, z] = [x * Math.cos(ry) + z * Math.sin(ry), -x * Math.sin(ry) + z * Math.cos(ry)];
  [y, z] = [y * Math.cos(rx) - z * Math.sin(rx), y * Math.sin(rx) + z * Math.cos(rx)];
  [x, y] = [x * Math.cos(rz) - y * Math.sin(rz), x * Math.sin(rz) + y * Math.cos(rz)];
  return [x, y, z];
}

export const pinWorld = (c: ComponentInstance, p: PinDef): Vec3 => toWorld(c, [p.x, p.y, p.z]);

export const isBreadboard = (c: ComponentInstance) => !!getDef(c.type)?.breadboardColumns;
const isFlat = (rot: Vec3) => Math.abs(rot[0] % 360) < 0.5 && Math.abs(rot[2] % 360) < 0.5;

/** Nearest breadboard hole to a world XZ point. */
export function nearestHole(bb: ComponentInstance, x: number, z: number): { pin: PinDef; distance: number } | null {
  const def = getDef(bb.type)!;
  const local = toLocal(bb, [x, bb.position[1] + BB_HEIGHT, z]);
  let best: PinDef | null = null;
  let bd = Infinity;
  for (const p of def.pins) {
    const d = (p.x - local[0]) ** 2 + (p.z - local[2]) ** 2;
    if (d < bd) { bd = d; best = p; }
  }
  return best ? { pin: best, distance: Math.sqrt(bd) } : null;
}

export function overBreadboard(bb: ComponentInstance, x: number, z: number): boolean {
  const def = getDef(bb.type)!;
  const l = toLocal(bb, [x, bb.position[1], z]);
  return Math.abs(l[0]) <= def.size.w / 2 && Math.abs(l[2]) <= def.size.d / 2;
}

/** Which hole each pin of a component is pushed into, if it is seated on a breadboard. */
export function seatedHoles(project: Project, c: ComponentInstance): { pin: string; bb: string; hole: string }[] {
  const def = getDef(c.type);
  if (!def?.seats || !isFlat(c.rotation)) return [];
  const out: { pin: string; bb: string; hole: string }[] = [];
  for (const bb of project.components) {
    if (bb.id === c.id || !isBreadboard(bb) || !isFlat(bb.rotation)) continue;
    if (Math.abs(c.position[1] - (bb.position[1] + BB_HEIGHT)) > 0.6) continue;
    for (const p of def.pins) {
      const w = pinWorld(c, p);
      if (!overBreadboard(bb, w[0], w[2])) continue;
      const h = nearestHole(bb, w[0], w[2]);
      if (h && h.distance < 0.7) out.push({ pin: p.id, bb: bb.id, hole: h.pin.id });
    }
  }
  return out;
}

/**
 * Place a component at a desired XZ position. With snapping on, parts over a
 * breadboard are pushed into its holes and parts on the table align to the grid.
 */
export function settle(project: Project, c: ComponentInstance, x: number, z: number, snap: boolean): Vec3 {
  const def = getDef(c.type)!;
  if (def.seats && isFlat(c.rotation)) {
    for (const bb of project.components) {
      if (bb.id === c.id || !isBreadboard(bb) || !overBreadboard(bb, x, z)) continue;
      const y = bb.position[1] + BB_HEIGHT;
      if (!snap) return [x, y, z];
      const probe = { ...c, position: [x, y, z] as Vec3 };
      const w = pinWorld(probe, def.pins[0]);
      const h = nearestHole(bb, w[0], w[2]);
      if (!h) return [x, y, z];
      const hw = pinWorld(bb, h.pin);
      return [round(x + hw[0] - w[0]), y, round(z + hw[2] - w[2])];
    }
  }
  const s = (v: number) => (snap ? round(Math.round(v / PITCH) * PITCH) : round(v));
  return [s(x), def.restY, s(z)];
}

export const round = (v: number) => Math.round(v * 1000) / 1000;

/** Components standing on the given breadboard, which move together with it. */
export function ridersOf(project: Project, bbId: string): string[] {
  return project.components.filter((c) => c.id !== bbId && seatedHoles(project, c).some((s) => s.bb === bbId)).map((c) => c.id);
}

/** Move/rotate a component. A breadboard carries its seated parts with it. */
export function transformComponent(project: Project, id: string, position: Vec3, rotation?: Vec3): Project {
  const target = project.components.find((c) => c.id === id);
  if (!target) return project;
  const nextRot = rotation ?? target.rotation;
  const riders = isBreadboard(target) ? new Set(ridersOf(project, id)) : new Set<string>();
  const dy = nextRot[1] - target.rotation[1];
  return {
    ...project,
    components: project.components.map((c) => {
      if (c.id === id) return { ...c, position, rotation: nextRot };
      if (!riders.has(c.id)) return c;
      const rel: Vec3 = [c.position[0] - target.position[0], c.position[1] - target.position[1], c.position[2] - target.position[2]];
      const r = rotateVec(rel, [0, dy, 0]);
      return {
        ...c,
        position: [round(position[0] + r[0]), round(position[1] + r[1]), round(position[2] + r[2])] as Vec3,
        rotation: [c.rotation[0], norm(c.rotation[1] + dy), c.rotation[2]] as Vec3,
      };
    }),
  };
}

export const norm = (deg: number) => { const v = ((deg % 360) + 360) % 360; return round(v > 180 ? v - 360 : v); };

export function endpointWorld(project: Project, e: Wire['from']): Vec3 | null {
  const c = project.components.find((k) => k.id === e.component);
  const p = c && getDef(c.type)?.pins.find((k) => k.id === e.pin);
  return c && p ? pinWorld(c, p) : null;
}

/** Axis-aligned XZ footprint of a component in world space. */
export function footprint(c: ComponentInstance) {
  const { w, d } = getDef(c.type)!.size;
  const pts = [[-w / 2, -d / 2], [w / 2, -d / 2], [w / 2, d / 2], [-w / 2, d / 2]].map(([x, z]) => toWorld(c, [x, 0, z]));
  const xs = pts.map((p) => p[0]);
  const zs = pts.map((p) => p[2]);
  return { minX: Math.min(...xs), maxX: Math.max(...xs), minZ: Math.min(...zs), maxZ: Math.max(...zs) };
}

/** A free spot on the table for a new part, searching outward from the origin. */
export function freeSpot(project: Project, type: string, near: [number, number] = [0, 0]): [number, number] {
  const { w, d } = getDef(type)!.size;
  const boxes = project.components.map(footprint);
  const clear = (x: number, z: number) =>
    boxes.every((b) => x + w / 2 + 2 < b.minX || x - w / 2 - 2 > b.maxX || z + d / 2 + 2 < b.minZ || z - d / 2 - 2 > b.maxZ);
  for (let r = 0; r < 60; r++) {
    for (let a = 0; a < Math.max(1, r * 8); a++) {
      const t = Math.PI / 2 + (a / Math.max(1, r * 8)) * Math.PI * 2;
      const x = near[0] + Math.cos(t) * r * 7;
      const z = near[1] + Math.sin(t) * r * 7;
      if (clear(x, z)) return [x, z];
    }
  }
  return near;
}
