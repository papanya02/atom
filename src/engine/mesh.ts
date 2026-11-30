/** Procedural geometry. Each vertex: position(3) normal(3) colour(3) material(rough, metal, emissive) uv(2). */
import type { Vec3 } from '../core/types';
import { cross, normalize, sub, add, scale, len } from './math';

export const STRIDE = 14;

export interface Mat { color: string; rough?: number; metal?: number; emit?: number }

export type DrawText = (ctx: CanvasRenderingContext2D, w: number, h: number) => void;
export interface Decal { key: string; w: number; h: number; draw: DrawText; emissive?: boolean; start: number; count: number }

export interface Mesh {
  vertices: Float32Array;
  /** Vertex count of untextured geometry, followed by decals and then glow parts. */
  solid: number;
  decals: Decal[];
  glow: { channel: string; color: string; start: number; count: number; center: Vec3 }[];
  min: Vec3;
  max: Vec3;
}

export const hexRgb = (hex: string): Vec3 => {
  const n = parseInt(hex.slice(1), 16);
  // sRGB → linear
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => Math.pow(c / 255, 2.2)) as Vec3;
};

type Xf = (p: Vec3) => Vec3;

export class Builder {
  private data: number[] = [];
  private decalParts: { d: Omit<Decal, 'start' | 'count'>; data: number[] }[] = [];
  private glowParts: { channel: string; color: string; data: number[]; center: Vec3 }[] = [];
  private target: number[] = this.data;

  private vert(p: Vec3, n: Vec3, m: Mat, uv: [number, number] = [0, 0]) {
    const c = hexRgb(m.color);
    this.target.push(p[0], p[1], p[2], n[0], n[1], n[2], c[0], c[1], c[2], m.rough ?? 0.6, m.metal ?? 0, m.emit ?? 0, uv[0], uv[1]);
  }

  /** Geometry added inside `fn` can light up in run mode. */
  glowing(channel: string, color: string, center: Vec3, fn: () => void) {
    const part = { channel, color, data: [] as number[], center };
    this.glowParts.push(part);
    const previous = this.target;
    this.target = part.data;
    fn();
    this.target = previous;
  }

  tri(a: Vec3, b: Vec3, c: Vec3, m: Mat, n?: [Vec3, Vec3, Vec3]) {
    const f = n ?? (() => { const v = normalize(cross(sub(b, a), sub(c, a))); return [v, v, v] as [Vec3, Vec3, Vec3]; })();
    this.vert(a, f[0], m); this.vert(b, f[1], m); this.vert(c, f[2], m);
  }

  quad(a: Vec3, b: Vec3, c: Vec3, d: Vec3, m: Mat) { this.tri(a, b, c, m); this.tri(a, c, d, m); }

  /** Axis-aligned box centred at (x,z) with its bottom at y. */
  box(x: number, y: number, z: number, w: number, h: number, d: number, m: Mat) {
    const x0 = x - w / 2, x1 = x + w / 2, y1 = y + h, z0 = z - d / 2, z1 = z + d / 2;
    this.quad([x0, y1, z0], [x0, y1, z1], [x1, y1, z1], [x1, y1, z0], m);
    this.quad([x0, y, z0], [x1, y, z0], [x1, y, z1], [x0, y, z1], m);
    this.quad([x0, y, z1], [x1, y, z1], [x1, y1, z1], [x0, y1, z1], m);
    this.quad([x1, y, z0], [x0, y, z0], [x0, y1, z0], [x1, y1, z0], m);
    this.quad([x1, y, z1], [x1, y, z0], [x1, y1, z0], [x1, y1, z1], m);
    this.quad([x0, y, z0], [x0, y, z1], [x0, y1, z1], [x0, y1, z0], m);
  }

  /** Box with rounded vertical corners and a small top bevel. */
  slab(x: number, y: number, z: number, w: number, h: number, d: number, r: number, m: Mat, bevel = Math.min(0.35, h / 4)) {
    const ring = (inset: number, yy: number): Vec3[] => {
      const out: Vec3[] = [];
      const rr = Math.max(0.01, r - inset);
      const corners: [number, number, number][] = [[1, 1, 0], [-1, 1, 90], [-1, -1, 180], [1, -1, 270]];
      for (const [sx, sz, a0] of corners) {
        for (let i = 0; i <= 4; i++) {
          const a = ((a0 + i * 22.5) * Math.PI) / 180;
          out.push([x + sx * (w / 2 - r) + Math.cos(a) * rr, yy, z + sz * (d / 2 - r) + Math.sin(a) * rr]);
        }
      }
      return out;
    };
    const rings = [ring(0, y), ring(0, y + h - bevel), ring(bevel, y + h)];
    const n = rings[0].length;
    for (let k = 0; k < rings.length - 1; k++) {
      for (let i = 0; i < n; i++) {
        const j = (i + 1) % n;
        const [a, b, c, e] = [rings[k][i], rings[k][j], rings[k + 1][j], rings[k + 1][i]];
        if (len(sub(a, b)) < 1e-5) continue;
        this.quad(a, e, c, b, m);
      }
    }
    const top = rings[2];
    for (let i = 0; i < n; i++) {
      this.tri([x, y + h, z], top[(i + 1) % n], top[i], m, [[0, 1, 0], [0, 1, 0], [0, 1, 0]]);
      this.tri([x, y, z], rings[0][i], rings[0][(i + 1) % n], m, [[0, -1, 0], [0, -1, 0], [0, -1, 0]]);
    }
  }

  /** Surface of revolution around an axis through `o`. profile: [radius, height] pairs from bottom to top. */
  lathe(o: Vec3, profile: [number, number][], m: Mat | ((i: number) => Mat), seg = 24, axis: 'x' | 'y' | 'z' = 'y', arc = Math.PI * 2) {
    const xf: Xf = (p) => axis === 'y' ? add(o, p) : axis === 'x' ? [o[0] + p[1], o[1] - p[0], o[2] + p[2]] : [o[0] + p[0], o[1] - p[2], o[2] + p[1]];
    const dir: Xf = (p) => axis === 'y' ? p : axis === 'x' ? [p[1], -p[0], p[2]] : [p[0], -p[2], p[1]];
    for (let i = 0; i < profile.length - 1; i++) {
      const [r0, h0] = profile[i];
      const [r1, h1] = profile[i + 1];
      const dr = r1 - r0, dh = h1 - h0;
      const l = Math.hypot(dr, dh) || 1;
      const mat = typeof m === 'function' ? m(i) : m;
      for (let s = 0; s < seg; s++) {
        const a0 = (s / seg) * arc, a1 = ((s + 1) / seg) * arc;
        const p = (r: number, h: number, a: number) => xf([r * Math.cos(a), h, r * Math.sin(a)]);
        const nn = (a: number) => dir(normalize([Math.cos(a) * dh / l, -dr / l, Math.sin(a) * dh / l]));
        const A = p(r0, h0, a0), B = p(r0, h0, a1), C = p(r1, h1, a1), D = p(r1, h1, a0);
        if (r0 > 1e-4) this.tri(A, C, B, mat, [nn(a0), nn(a1), nn(a1)]);
        if (r1 > 1e-4) this.tri(A, D, C, mat, [nn(a0), nn(a0), nn(a1)]);
      }
    }
  }

  cylinder(x: number, y: number, z: number, r: number, h: number, m: Mat, seg = 24) {
    this.lathe([x, y, z], [[0, 0], [r, 0]], m, seg);
    this.lathe([x, y, z], [[r, 0], [r, h]], m, seg);
    this.lathe([x, y, z], [[r, h], [0, h]], m, seg);
  }

  /** Round tube along a polyline. */
  tube(path: Vec3[], r: number, m: Mat, seg = 8) {
    let normal: Vec3 | null = null;
    const rings: { p: Vec3; n: Vec3 }[][] = path.map((p, i) => {
      const t = normalize(sub(path[Math.min(path.length - 1, i + 1)], path[Math.max(0, i - 1)]));
      // Parallel transport keeps the ring from twisting.
      let u: Vec3 = normal ?? (Math.abs(t[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0]);
      u = normalize(sub(u, scale(t, u[0] * t[0] + u[1] * t[1] + u[2] * t[2])));
      normal = u;
      const v = cross(t, u);
      return Array.from({ length: seg }, (_, s) => {
        const a = (s / seg) * Math.PI * 2;
        const n = add(scale(u, Math.cos(a)), scale(v, Math.sin(a)));
        return { p: add(p, scale(n, r)), n };
      });
    });
    for (let i = 0; i < rings.length - 1; i++) {
      for (let s = 0; s < seg; s++) {
        const t = (s + 1) % seg;
        const a = rings[i][s], b = rings[i][t], c = rings[i + 1][t], d = rings[i + 1][s];
        this.tri(a.p, b.p, c.p, m, [a.n, b.n, c.n]);
        this.tri(a.p, c.p, d.p, m, [a.n, c.n, d.n]);
      }
    }
    for (const [ring, centre, flip] of [[rings[0], path[0], true], [rings[rings.length - 1], path[path.length - 1], false]] as const) {
      for (let s = 0; s < seg; s++) {
        const a = ring[s].p, b = ring[(s + 1) % seg].p;
        if (flip) this.tri(centre, b, a, m); else this.tri(centre, a, b, m);
      }
    }
  }

  /** Horizontal textured plane (printed silkscreen or a screen). Texture top faces −Z. */
  decal(key: string, x: number, y: number, z: number, w: number, d: number, draw: DrawText, emissive = false) {
    const data: number[] = [];
    this.decalParts.push({ d: { key, w, h: d, draw, emissive }, data });
    const previous = this.target;
    this.target = data;
    const m: Mat = { color: '#ffffff', rough: 0.7 };
    const n: Vec3 = [0, 1, 0];
    const x0 = x - w / 2, x1 = x + w / 2, z0 = z - d / 2, z1 = z + d / 2;
    this.vert([x0, y, z0], n, m, [0, 0]); this.vert([x0, y, z1], n, m, [0, 1]); this.vert([x1, y, z1], n, m, [1, 1]);
    this.vert([x0, y, z0], n, m, [0, 0]); this.vert([x1, y, z1], n, m, [1, 1]); this.vert([x1, y, z0], n, m, [1, 0]);
    this.target = previous;
  }

  build(): Mesh {
    const all = this.data.slice();
    const solid = all.length / STRIDE;
    const decals: Decal[] = this.decalParts.map(({ d, data }) => {
      const start = all.length / STRIDE;
      for (const v of data) all.push(v);
      return { ...d, start, count: data.length / STRIDE };
    });
    const glow = this.glowParts.map((g) => {
      const start = all.length / STRIDE;
      for (const v of g.data) all.push(v);
      return { channel: g.channel, color: g.color, center: g.center, start, count: g.data.length / STRIDE };
    });
    const vertices = new Float32Array(all);
    const min: Vec3 = [Infinity, Infinity, Infinity], max: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (let i = 0; i < vertices.length; i += STRIDE) {
      for (let k = 0; k < 3; k++) { min[k] = Math.min(min[k], vertices[i + k]); max[k] = Math.max(max[k], vertices[i + k]); }
    }
    return { vertices, solid, decals, glow, min, max };
  }
}
