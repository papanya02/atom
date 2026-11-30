/** Scene helpers: component transforms, wire geometry, gizmo geometry, picking. */
import type { ComponentInstance, Project, Vec3, Wire } from '../core/types';
import { endpointWorld, rotateVec, toLocal } from '../core/geometry';
import { Builder, STRIDE, type Mesh } from './mesh';
import { modelFor } from './models';
import { add, dot, rayBox, rayTriangle, sub, type Mat4 } from './math';

export function modelMatrix(position: Vec3, rotation: Vec3, s = 1): Mat4 {
  const x = rotateVec([s, 0, 0], rotation), y = rotateVec([0, s, 0], rotation), z = rotateVec([0, 0, s], rotation);
  return new Float32Array([...x, 0, ...y, 0, ...z, 0, ...position, 1]);
}

export function wirePath(a: Vec3, b: Vec3, index: number): Vec3[] {
  const dist = Math.hypot(b[0] - a[0], b[2] - a[2]);
  const lift = Math.min(24, 5 + dist * 0.2) + (index % 5) * 1.5;
  const top = Math.max(a[1], b[1]) + lift;
  const p0: Vec3 = [a[0], a[1] + 4, a[2]], p3: Vec3 = [b[0], b[1] + 4, b[2]];
  const p1: Vec3 = [a[0], top + 2, a[2]], p2: Vec3 = [b[0], top + 2, b[2]];
  const n = Math.max(14, Math.min(40, Math.round(dist / 2.5)));
  const path: Vec3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n, u = 1 - t;
    path.push([0, 1, 2].map((k) => u * u * u * p0[k] + 3 * u * u * t * p1[k] + 3 * u * t * t * p2[k] + t * t * t * p3[k]) as Vec3);
  }
  return path;
}

const wireCache = new Map<string, { mesh: Mesh; path: Vec3[] }>();
export function wireMesh(project: Project, w: Wire, index: number) {
  const a = endpointWorld(project, w.from), b = endpointWorld(project, w.to);
  return a && b ? wireBetween(a, b, w.color, index) : null;
}

export function wireBetween(a: Vec3, b: Vec3, color: string, index: number) {
  const key = `wire|${color}|${index % 5}|${[...a, ...b].map((v) => v.toFixed(2)).join(',')}`;
  let entry = wireCache.get(key);
  if (!entry) {
    const builder = new Builder();
    const path = wirePath(a, b, index);
    builder.tube(path, 0.62, { color, rough: 0.34 }, 8);
    for (const p of [a, b]) {
      builder.slab(p[0], p[1] - 0.1, p[2], 1.9, 4.2, 1.9, 0.35, { color: '#14161a', rough: 0.45 });
      builder.cylinder(p[0], p[1] + 4.1, p[2], 0.8, 0.5, { color, rough: 0.4 }, 10);
    }
    entry = { mesh: builder.build(), path };
    wireCache.set(key, entry);
    if (wireCache.size > 400) wireCache.delete(wireCache.keys().next().value!);
  }
  return { key, ...entry };
}

export function pickComponent(project: Project, origin: Vec3, dir: Vec3): { id: string; distance: number } | null {
  let best: { id: string; distance: number } | null = null;
  for (const c of project.components) {
    const { mesh } = modelFor(c.type, c.props);
    const o = toLocal(c, origin);
    const d = sub(toLocal(c, add(origin, dir)), o);
    if (!rayBox(o, d, mesh.min, mesh.max)) continue;
    const v = mesh.vertices;
    for (let i = 0; i < v.length; i += STRIDE * 3) {
      const t = rayTriangle(o, d, v, i, i + STRIDE, i + STRIDE * 2);
      if (t < (best?.distance ?? Infinity)) best = { id: c.id, distance: t };
    }
  }
  return best;
}

export function bounds(components: ComponentInstance[]): { min: Vec3; max: Vec3 } {
  const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const c of components) {
    const { mesh } = modelFor(c.type, c.props);
    const m = modelMatrix(c.position, c.rotation);
    for (let i = 0; i < 8; i++) {
      const p = [i & 1 ? mesh.max[0] : mesh.min[0], i & 2 ? mesh.max[1] : Math.max(0, mesh.min[1]), i & 4 ? mesh.max[2] : mesh.min[2]];
      for (let k = 0; k < 3; k++) {
        const v = m[k] * p[0] + m[4 + k] * p[1] + m[8 + k] * p[2] + m[12 + k];
        min[k] = Math.min(min[k], v);
        max[k] = Math.max(max[k], v);
      }
    }
  }
  return components.length ? { min, max } : { min: [-40, 0, -30], max: [40, 10, 30] };
}

/* ── Transform gizmo (unit size, scaled to a constant on-screen size) ── */

export type Handle = 'x' | 'y' | 'z' | 'plane' | 'rx' | 'ry' | 'rz';
export interface GizmoHandle { id: Handle; mesh: Mesh; /** Polyline in gizmo space, used for hit testing. */ line: Vec3[] }

const AXIS_COLORS = { x: '#ff6b7d', y: '#7ee08a', z: '#5aa7ff' };

function arrow(id: 'x' | 'y' | 'z'): GizmoHandle {
  const dir: Vec3 = id === 'x' ? [1, 0, 0] : id === 'y' ? [0, 1, 0] : [0, 0, 1];
  const b = new Builder();
  const m = { color: AXIS_COLORS[id] };
  b.tube([[dir[0] * 0.16, dir[1] * 0.16, dir[2] * 0.16], [dir[0] * 0.82, dir[1] * 0.82, dir[2] * 0.82]], 0.022, m, 8);
  b.lathe([dir[0] * 0.8, dir[1] * 0.8, dir[2] * 0.8], [[0, 0], [0.085, 0], [0, 0.23]], m, 16, id);
  return { id, mesh: b.build(), line: [[dir[0] * 0.2, dir[1] * 0.2, dir[2] * 0.2], dir] };
}

function ring(id: 'rx' | 'ry' | 'rz'): GizmoHandle {
  const b = new Builder();
  const radius = id === 'ry' ? 0.92 : 0.74;
  const line: Vec3[] = [];
  for (let i = 0; i <= 64; i++) {
    const a = (i / 64) * Math.PI * 2, c = Math.cos(a) * radius, s = Math.sin(a) * radius;
    line.push(id === 'rx' ? [0, c, s] : id === 'ry' ? [c, 0, s] : [c, s, 0]);
  }
  b.tube(line, id === 'ry' ? 0.026 : 0.017, { color: AXIS_COLORS[id[1] as 'x'] }, 8);
  return { id, mesh: b.build(), line };
}

function planeHandle(): GizmoHandle {
  const b = new Builder();
  b.slab(0, -0.015, 0, 0.2, 0.03, 0.2, 0.05, { color: '#a794ff' });
  return { id: 'plane', mesh: b.build(), line: [[-0.05, 0, 0], [0.05, 0, 0]] };
}

export const MOVE_GIZMO = [arrow('x'), arrow('y'), arrow('z'), planeHandle()];
export const ROTATE_GIZMO = [ring('rx'), ring('ry'), ring('rz')];

export function segmentDistance(px: number, py: number, ax: number, ay: number, bx: number, by: number) {
  const dx = bx - ax, dy = by - ay;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / (dx * dx + dy * dy || 1)));
  return Math.hypot(px - ax - dx * t, py - ay - dy * t);
}

/** Parameter along the line (p + a·t) closest to the ray. */
export function axisParam(origin: Vec3, dir: Vec3, p: Vec3, a: Vec3): number {
  const w = sub(p, origin);
  const b = dot(a, dir), d = dot(a, w), e = dot(dir, w);
  const den = 1 - b * b;
  return den < 1e-4 ? 0 : (b * e - d) / den;
}

export function rayPlane(origin: Vec3, dir: Vec3, point: Vec3, normal: Vec3): Vec3 | null {
  const den = dot(dir, normal);
  if (Math.abs(den) < 0.05) return null;
  const t = dot(sub(point, origin), normal) / den;
  return t > 0 ? [origin[0] + dir[0] * t, origin[1] + dir[1] * t, origin[2] + dir[2] * t] : null;
}
