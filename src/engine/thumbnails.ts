/** Renders catalogue thumbnails from the same 3D models used in the workspace. */
import { CATALOG, defaultProps } from '../core/catalog';
import { fit, matrices } from './camera';
import { Renderer, IDENTITY } from './renderer';
import { modelFor } from './models';

const cache = new Map<string, string>();
const listeners = new Set<() => void>();
let started = false;

export const thumbnail = (type: string) => cache.get(type);
export function onThumbnails(fn: () => void) { listeners.add(fn); return () => { listeners.delete(fn); }; }

export async function renderThumbnails() {
  if (started) return;
  started = true;
  await document.fonts?.ready;
  const canvas = document.createElement('canvas');
  canvas.width = 192;
  canvas.height = 144;
  let renderer: Renderer;
  try { renderer = new Renderer(canvas, 512); } catch { return; }
  let n = 0;
  for (const def of CATALOG) {
    const { key, mesh } = modelFor(def.type, defaultProps(def));
    const min = [mesh.min[0], Math.max(mesh.min[1], def.seats ? -2 : 0), mesh.min[2]] as [number, number, number];
    const cam = fit(min, mesh.max, def.type === 'hc-sr04' ? 0.35 : -0.55, def.breadboardColumns ? 0.95 : 0.68, 4 / 3, 0.9);
    const { viewProj, eye } = matrices(cam, 4 / 3);
    renderer.render({ viewProj, eye, items: [{ key, mesh, model: IDENTITY }], overlay: [], markers: [], grid: false, shadows: false, focus: [0, 0, 0], radius: 80 });
    cache.set(def.type, canvas.toDataURL('image/png'));
    if (++n % 4 === 0) {
      listeners.forEach((f) => f());
      await new Promise((r) => setTimeout(r, 16));
    }
  }
  listeners.forEach((f) => f());
  renderer.dispose();
  renderer.gl.getExtension('WEBGL_lose_context')?.loseContext();
}
