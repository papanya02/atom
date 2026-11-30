import type { CameraState, Vec3 } from '../core/types';
import { add, cross, dot, lookAt, multiply, normalize, perspective, scale, sub, transformPoint, type Mat4 } from './math';

export const FOV = (32 * Math.PI) / 180;
export const MIN_PITCH = 0.04;
export const MAX_PITCH = 1.5607;

export const VIEWS = {
  home: { yaw: -0.3, pitch: 0.78 },
  top: { yaw: 0, pitch: MAX_PITCH },
  front: { yaw: 0, pitch: 0.12 },
  iso: { yaw: Math.PI / 4, pitch: 0.6155 },
};

export function basis(c: CameraState) {
  const back: Vec3 = [Math.cos(c.pitch) * Math.sin(c.yaw), Math.sin(c.pitch), Math.cos(c.pitch) * Math.cos(c.yaw)];
  const right: Vec3 = [Math.cos(c.yaw), 0, -Math.sin(c.yaw)];
  const up = normalize(cross(back, right));
  return { back, right, up, eye: add(c.target, scale(back, c.distance)) };
}

export function matrices(c: CameraState, aspect: number) {
  const { eye, up } = basis(c);
  const near = Math.max(0.5, c.distance * 0.02);
  const viewProj: Mat4 = multiply(perspective(FOV, aspect, near, c.distance * 6 + 2000), lookAt(eye, c.target, up));
  return { viewProj, eye };
}

/** World-space ray through a point given in normalised device coordinates. */
export function ray(c: CameraState, aspect: number, nx: number, ny: number): { origin: Vec3; dir: Vec3 } {
  const { back, right, up, eye } = basis(c);
  const t = Math.tan(FOV / 2);
  const dir = normalize(add(add(scale(back, -1), scale(right, nx * t * aspect)), scale(up, ny * t)));
  return { origin: eye, dir };
}

export function project(viewProj: Mat4, p: Vec3, w: number, h: number): { x: number; y: number; depth: number } | null {
  const [x, y, , cw] = transformPoint(viewProj, p);
  if (cw <= 0) return null;
  return { x: ((x / cw + 1) / 2) * w, y: ((1 - y / cw) / 2) * h, depth: cw };
}

/** Camera that frames the box [min,max] from the given direction. */
export function fit(min: Vec3, max: Vec3, yaw: number, pitch: number, aspect: number, margin = 0.86): CameraState {
  const target = scale(add(min, max), 0.5);
  const probe: CameraState = { target, yaw, pitch, distance: 1 };
  const { back, right, up } = basis(probe);
  const t = Math.tan(FOV / 2);
  let distance = 25;
  for (let i = 0; i < 8; i++) {
    const rel = sub([i & 1 ? max[0] : min[0], i & 2 ? max[1] : min[1], i & 4 ? max[2] : min[2]], target);
    const z = dot(rel, back);
    distance = Math.max(distance, z + Math.abs(dot(rel, right)) / (t * aspect * margin), z + Math.abs(dot(rel, up)) / (t * margin));
  }
  return { ...probe, distance };
}
