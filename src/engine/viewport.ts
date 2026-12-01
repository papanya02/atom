/** The interactive 3D workspace: rendering loop, camera, pointer/touch input and direct manipulation. */
import type { CameraState, ComponentInstance, Endpoint, Project, Vec3 } from '../core/types';
import { getDef, LED_COLORS } from '../core/catalog';
import { endpointWorld, isBreadboard, nearestHole, norm, pinWorld, rotateVec, settle, toLocal, toWorld, transformComponent } from '../core/geometry';
import { connectivity, type Connectivity } from '../core/nets';
import { getSim, smokeLevel, subscribeSim } from '../core/runtime';
import * as store from '../core/store';
import { BB_HEIGHT } from '../core/breadboard';
import { basis, fit, matrices, MAX_PITCH, MIN_PITCH, project as toScreen, ray, VIEWS, FOV } from './camera';
import { add, cross, dot, len, lerp, normalize, scale, sub, type Mat4 } from './math';
import { Renderer, type DrawItem, type Marker, IDENTITY } from './renderer';
import { hexRgb } from './mesh';
import { modelFor } from './models';
import { axisParam, bounds, modelMatrix, MOVE_GIZMO, pickComponent, rayPlane, ROTATE_GIZMO, segmentDistance, wireBetween, wireMesh, type Handle } from './scene';

export type Quality = 'auto' | 'high' | 'low';
export interface ViewportEvents {
  onMenu(componentId: string, clientX: number, clientY: number): void;
}

type Drag =
  | { kind: 'orbit' }
  | { kind: 'pan' }
  | { kind: 'move'; id: string; start: Project; from: Vec3; planeY: number }
  | { kind: 'axis'; id: string; start: Project; axis: Vec3; origin: Vec3; t0: number }
  | { kind: 'rotate'; id: string; start: Project; axisIndex: 0 | 1 | 2; axis: Vec3; center: Vec3; ref: Vec3 | null; screen: [number, number]; a0: number }
  | { kind: 'press'; id: string };

const PIN_COLORS: Record<string, string> = { power: '#ff6b6b', ground: '#aab2c5', gpio: '#48d5d0', analog: '#f5c518', signal: '#a794ff', passive: '#dfe4f0', nc: '#6b7280' };

export class Viewport {
  private renderer: Renderer;
  private camera: CameraState = { target: [0, 0, 0], ...VIEWS.home, distance: 300 };
  private goal: CameraState | null = null;
  private dirty = true;
  private raf = 0;
  private viewProj: Mat4 = IDENTITY;
  private size = { w: 1, h: 1 };
  private pointers = new Map<number, { x: number; y: number }>();
  private drag: Drag | null = null;
  private down: { x: number; y: number; button: number; touch: boolean; moved: boolean } | null = null;
  private multi = false;
  private longPress: number | undefined;
  private hover: string | null = null;
  private hoverPin: Endpoint | null = null;
  private hoverHandle: Handle | null = null;
  private cursorWorld: Vec3 | null = null;
  private projectId = '';
  private conn: Connectivity | null = null;
  private connFor: Project | null = null;
  private smoking = false;
  private cleanups: (() => void)[] = [];
  private quality: Quality = 'auto';
  private slow = 0;
  private reduced = false;
  private tooltip: HTMLDivElement;
  private dimension: HTMLDivElement;
  private status: HTMLElement | null = null;

  constructor(private canvas: HTMLCanvasElement, host: HTMLElement, private events: ViewportEvents, quality: Quality) {
    this.quality = quality;
    const small = Math.min(screen.width, screen.height) < 800;
    this.renderer = new Renderer(canvas, quality === 'low' ? 1024 : small ? 1536 : 3072);
    this.tooltip = Object.assign(document.createElement('div'), { className: 'pin-tip' });
    this.dimension = Object.assign(document.createElement('div'), { className: 'dim-tag' });
    this.tooltip.hidden = this.dimension.hidden = true;
    host.append(this.tooltip, this.dimension);

    const on = <K extends keyof HTMLElementEventMap>(type: K, fn: (e: HTMLElementEventMap[K]) => void, opts?: AddEventListenerOptions) => {
      canvas.addEventListener(type, fn, opts);
      this.cleanups.push(() => canvas.removeEventListener(type, fn, opts));
    };
    on('pointerdown', (e) => this.pointerDown(e));
    on('pointermove', (e) => this.pointerMove(e));
    on('pointerup', (e) => this.pointerUp(e));
    on('pointercancel', (e) => this.pointerUp(e, true));
    on('pointerleave', () => { if (!this.pointers.size) { this.hover = this.hoverPin = null; this.hoverHandle = null; this.invalidate(); } });
    on('wheel', (e) => this.wheel(e), { passive: false });
    on('contextmenu', (e) => e.preventDefault());
    on('dblclick', (e) => this.doubleClick(e));
    on('webglcontextlost' as keyof HTMLElementEventMap, (e) => { e.preventDefault(); store.log('3D context lost. Waiting for the browser to restore it.', 'warning'); });
    on('webglcontextrestored' as keyof HTMLElementEventMap, () => { this.renderer.init(); this.invalidate(); });
    // iOS Safari: keep pinch gestures on the canvas from zooming the page.
    const stop = (e: Event) => e.preventDefault();
    document.addEventListener('gesturestart', stop);
    this.cleanups.push(() => document.removeEventListener('gesturestart', stop));

    const ro = new ResizeObserver(() => this.resize());
    ro.observe(canvas);
    this.cleanups.push(() => ro.disconnect(), store.subscribe(() => this.stateChanged()), subscribeSim(() => this.invalidate()), () => { this.tooltip.remove(); this.dimension.remove(); });
    void document.fonts?.load('700 20px "Geist Mono"').then(() => { this.renderer.resetTextures(); this.invalidate(); });
    this.resize();
    this.stateChanged();
  }

  dispose() {
    cancelAnimationFrame(this.raf);
    clearTimeout(this.longPress);
    this.cleanups.forEach((f) => f());
    this.renderer.dispose();
  }

  setQuality(q: Quality) { this.quality = q; this.reduced = false; this.resize(); }
  setStatusElement(el: HTMLElement | null) { this.status = el; }

  private resize() {
    const r = this.canvas.getBoundingClientRect();
    const mobile = matchMedia('(pointer: coarse)').matches;
    const cap = this.quality === 'low' || this.reduced ? 1 : mobile ? 1.6 : 2;
    const dpr = Math.min(window.devicePixelRatio || 1, cap);
    const firstLayout = this.size.w <= 1 && r.width > 1;
    const oldAspect = this.size.w / this.size.h;
    this.size = { w: Math.max(1, r.width), h: Math.max(1, r.height) };
    this.canvas.width = Math.round(this.size.w * dpr);
    this.canvas.height = Math.round(this.size.h * dpr);
    this.renderer.dpr = dpr;
    // Re-frame after the first layout and after large orientation changes.
    if (firstLayout && !store.getState().project.camera) this.fitAll(VIEWS.home, false);
    else if (!firstLayout && (oldAspect > 1) !== (this.size.w / this.size.h > 1)) this.fitAll(this.camera);
    this.invalidate();
  }

  private stateChanged() {
    const s = store.getState();
    if (s.ready && s.project.id !== this.projectId) {
      this.projectId = s.project.id;
      this.goal = null;
      if (s.project.camera) {
        const saved = s.project.camera;
        // A camera saved on a wide screen would crop the model on a narrow one.
        const needed = this.framing(s.project, saved).distance;
        this.camera = this.size.w < this.size.h && saved.distance < needed * 0.75 ? this.framing(s.project, saved) : { ...saved, target: [...saved.target] as Vec3 };
      } else this.camera = this.framing(s.project, VIEWS.home);
    }
    this.invalidate();
  }

  invalidate() {
    this.dirty = true;
    if (!this.raf) this.raf = requestAnimationFrame(() => this.frame());
  }

  /* ───────── camera commands ───────── */

  private framing(p: Project, view: { yaw: number; pitch: number }): CameraState {
    const b = bounds(p.components);
    return fit(b.min, b.max, view.yaw, view.pitch, this.size.w / this.size.h, 0.84);
  }

  private flyTo(c: CameraState, animate = true) {
    if (!animate || matchMedia('(prefers-reduced-motion: reduce)').matches) { this.camera = c; this.goal = null; store.setCamera(c); }
    else {
      // Take the shortest way round.
      while (c.yaw - this.camera.yaw > Math.PI) c.yaw -= Math.PI * 2;
      while (c.yaw - this.camera.yaw < -Math.PI) c.yaw += Math.PI * 2;
      this.goal = c;
    }
    this.invalidate();
  }

  fitAll(view: { yaw: number; pitch: number } = this.camera, animate = true) { this.flyTo(this.framing(store.getState().project, view), animate); }
  view(name: keyof typeof VIEWS) { this.fitAll(VIEWS[name]); }
  zoomBy(factor: number) { this.flyTo({ ...this.camera, distance: Math.min(3000, Math.max(18, this.camera.distance * factor)) }); }

  focus(id: string) {
    const c = store.getState().project.components.find((k) => k.id === id);
    if (!c) return;
    const b = bounds([c]);
    const f = fit(b.min, b.max, this.camera.yaw, Math.max(0.45, this.camera.pitch), this.size.w / this.size.h, 0.55);
    this.flyTo({ ...f, distance: Math.max(55, f.distance) });
  }

  /** Point on the table or breadboard surface under a screen position. */
  surfacePoint(clientX: number, clientY: number): Vec3 | null {
    const { origin, dir } = this.rayAt(clientX, clientY);
    const p = store.getState().project;
    for (const bb of p.components.filter(isBreadboard)) {
      const hit = rayPlane(origin, dir, [0, bb.position[1] + BB_HEIGHT, 0], [0, 1, 0]);
      if (!hit) continue;
      const l = toLocal(bb, hit), s = getDef(bb.type)!.size;
      if (Math.abs(l[0]) <= s.w / 2 && Math.abs(l[2]) <= s.d / 2) return hit;
    }
    return rayPlane(origin, dir, [0, 0, 0], [0, 1, 0]);
  }

  get target(): [number, number] { return [this.camera.target[0], this.camera.target[2]]; }

  /** Screen position (client coordinates) of a pin or component; used by tests and menus. */
  screenOf(componentId: string, pinId?: string): { x: number; y: number } | null {
    const c = store.getState().project.components.find((k) => k.id === componentId);
    if (!c) return null;
    const pin = pinId ? getDef(c.type)!.pins.find((p) => p.id === pinId) : null;
    const world = pin ? pinWorld(c, pin) : toWorld(c, [0, getDef(c.type)!.size.h * 0.7, 0]);
    const s = toScreen(matrices(this.camera, this.size.w / this.size.h).viewProj, world, this.size.w, this.size.h);
    const r = this.canvas.getBoundingClientRect();
    return s ? { x: s.x + r.left, y: s.y + r.top } : null;
  }

  get cameraState(): CameraState { return this.camera; }

  /* ───────── picking ───────── */

  private local(e: { clientX: number; clientY: number }) {
    const r = this.canvas.getBoundingClientRect();
    return { x: e.clientX - r.left, y: e.clientY - r.top };
  }

  private rayAt(clientX: number, clientY: number) {
    const p = this.local({ clientX, clientY });
    return ray(this.camera, this.size.w / this.size.h, (p.x / this.size.w) * 2 - 1, 1 - (p.y / this.size.h) * 2);
  }

  private screen(p: Vec3) { return toScreen(this.viewProj, p, this.size.w, this.size.h); }

  private pickPin(clientX: number, clientY: number, touch: boolean): Endpoint | null {
    const project = store.getState().project;
    const at = this.local({ clientX, clientY });
    let best: Endpoint | null = null;
    let score = touch ? 22 : 12;
    for (const c of project.components) {
      if (isBreadboard(c)) continue;
      for (const p of getDef(c.type)!.pins) {
        const s = this.screen(pinWorld(c, p));
        if (!s) continue;
        const d = Math.hypot(s.x - at.x, s.y - at.y);
        if (d < score) { score = d; best = { component: c.id, pin: p.id }; }
      }
    }
    if (best) return best;
    const { origin, dir } = this.rayAt(clientX, clientY);
    for (const bb of project.components.filter(isBreadboard)) {
      const hit = rayPlane(origin, dir, [0, bb.position[1] + BB_HEIGHT, 0], [0, 1, 0]);
      const h = hit && nearestHole(bb, hit[0], hit[2]);
      if (h && h.distance < (touch ? 2.4 : 1.7)) return { component: bb.id, pin: h.pin.id };
    }
    return null;
  }

  private pickObject(clientX: number, clientY: number, touch: boolean): { kind: 'component' | 'wire'; id: string } | null {
    const project = store.getState().project;
    const { origin, dir } = this.rayAt(clientX, clientY);
    const hit = pickComponent(project, origin, dir);
    const at = this.local({ clientX, clientY });
    let wire: { id: string; d: number; depth: number } | null = null;
    project.wires.forEach((w, i) => {
      const m = wireMesh(project, w, i);
      if (!m) return;
      for (let k = 1; k < m.path.length; k++) {
        const a = this.screen(m.path[k - 1]), b = this.screen(m.path[k]);
        if (!a || !b) continue;
        const d = segmentDistance(at.x, at.y, a.x, a.y, b.x, b.y);
        if (d < (touch ? 14 : 7) && (!wire || d < wire.d)) wire = { id: w.id, d, depth: len(sub(m.path[k], origin)) };
      }
    });
    const found = wire as { id: string; d: number; depth: number } | null;
    if (found && (!hit || found.depth < hit.distance + 4)) return { kind: 'wire', id: found.id };
    return hit ? { kind: 'component', id: hit.id } : null;
  }

  private gizmoState() {
    const s = store.getState();
    const c = store.selectedComponent();
    if (!c || s.running || s.preview || (s.tool !== 'move' && s.tool !== 'rotate')) return null;
    const center = toWorld(c, [0, getDef(c.type)!.size.h * 0.6 + 2, 0]);
    const distance = len(sub(center, basis(this.camera).eye));
    const px = Math.min(this.size.w, this.size.h) < 500 ? 74 : 92;
    const size = (px / this.size.h) * 2 * distance * Math.tan(FOV / 2);
    return { c, center, size, handles: s.tool === 'move' ? MOVE_GIZMO : ROTATE_GIZMO };
  }

  private handleRotation(id: Handle, c: ComponentInstance): Vec3 {
    return id === 'rx' ? [0, c.rotation[1], 0] : id === 'rz' ? [c.rotation[0], c.rotation[1], 0] : [0, 0, 0];
  }

  private pickHandle(clientX: number, clientY: number, touch: boolean): Handle | null {
    const g = this.gizmoState();
    if (!g) return null;
    const at = this.local({ clientX, clientY });
    let best: Handle | null = null;
    let score = touch ? 22 : 11;
    for (const h of g.handles) {
      const rot = this.handleRotation(h.id, g.c);
      for (let i = 1; i < h.line.length; i++) {
        const a = this.screen(add(g.center, scale(rotateVec(h.line[i - 1], rot), g.size)));
        const b = this.screen(add(g.center, scale(rotateVec(h.line[i], rot), g.size)));
        if (!a || !b) continue;
        const d = segmentDistance(at.x, at.y, a.x, a.y, b.x, b.y) - (h.id === 'plane' ? 4 : 0);
        if (d < score) { score = d; best = h.id; }
      }
    }
    return best;
  }

  /* ───────── input ───────── */

  private pointerDown(e: PointerEvent) {
    this.canvas.setPointerCapture(e.pointerId);
    this.canvas.focus({ preventScroll: true });
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    this.goal = null;
    clearTimeout(this.longPress);
    if (this.pointers.size > 1) {
      this.cancelDrag();
      this.multi = true;
      return;
    }
    const touch = e.pointerType !== 'mouse';
    this.down = { x: e.clientX, y: e.clientY, button: e.button, touch, moved: false };
    const s = store.getState();
    if (e.button === 1 || e.button === 2 || (e.button === 0 && e.shiftKey && s.tool !== 'wire')) { this.drag = { kind: 'pan' }; return; }

    if (s.running) {
      const hit = this.pickObject(e.clientX, e.clientY, touch);
      const c = hit && s.project.components.find((k) => k.id === hit.id);
      if (c?.type === 'button') { this.drag = { kind: 'press', id: c.id }; store.set({ pressed: [...s.pressed, c.id] }); return; }
      this.drag = { kind: 'orbit' };
      return;
    }

    const handle = this.pickHandle(e.clientX, e.clientY, touch);
    const g = this.gizmoState();
    const { origin, dir } = this.rayAt(e.clientX, e.clientY);
    if (handle && g) {
      const start = s.project;
      if (handle === 'x' || handle === 'y' || handle === 'z') {
        const axis: Vec3 = handle === 'x' ? [1, 0, 0] : handle === 'y' ? [0, 1, 0] : [0, 0, 1];
        this.drag = { kind: 'axis', id: g.c.id, start, axis, origin: g.center, t0: axisParam(origin, dir, g.center, axis) };
      } else if (handle === 'plane') {
        const from = rayPlane(origin, dir, g.center, [0, 1, 0]);
        if (from) this.drag = { kind: 'move', id: g.c.id, start, from, planeY: g.center[1] };
      } else {
        const axisIndex = handle === 'rx' ? 0 : handle === 'ry' ? 1 : 2;
        const base: Vec3 = handle === 'rx' ? [1, 0, 0] : handle === 'ry' ? [0, 1, 0] : [0, 0, 1];
        const axis = rotateVec(base, this.handleRotation(handle, g.c));
        const hit = Math.abs(dot(dir, axis)) > 0.2 ? rayPlane(origin, dir, g.center, axis) : null;
        const cs = this.screen(g.center)!;
        const at = this.local(e);
        this.drag = { kind: 'rotate', id: g.c.id, start, axisIndex, axis, center: g.center, ref: hit && normalize(sub(hit, g.center)), screen: [cs.x, cs.y], a0: Math.atan2(at.y - cs.y, at.x - cs.x) };
      }
      this.hoverHandle = handle;
      this.invalidate();
      return;
    }

    // In the Move tool, dragging the selected part moves it. Everything else orbits.
    if (s.tool === 'move' && s.selection?.kind === 'component' && !s.preview) {
      const hit = this.pickObject(e.clientX, e.clientY, touch);
      if (hit?.id === s.selection.id) {
        const c = store.selectedComponent()!;
        const planeY = c.position[1];
        const from = rayPlane(origin, dir, [0, planeY, 0], [0, 1, 0]);
        if (from) { this.drag = { kind: 'move', id: c.id, start: s.project, from, planeY }; return; }
      }
    }
    this.drag = { kind: 'orbit' };
    if (touch) {
      const { clientX, clientY } = e;
      this.longPress = window.setTimeout(() => {
        const hit = this.pickObject(clientX, clientY, true);
        if (hit?.kind === 'component' && this.down && !this.down.moved) {
          store.set({ selection: hit });
          this.down.moved = true; // suppress the tap
          this.drag = null;
          navigator.vibrate?.(12);
          this.events.onMenu(hit.id, clientX, clientY);
        }
      }, 520);
    }
  }

  private pointerMove(e: PointerEvent) {
    const prev = this.pointers.get(e.pointerId);
    if (!prev) { if (e.pointerType === 'mouse') this.updateHover(e.clientX, e.clientY); return; }
    if (this.pointers.size >= 2) {
      const before = [...this.pointers.values()].slice(0, 2);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      const after = [...this.pointers.values()].slice(0, 2);
      const mid = (p: typeof before) => ({ x: (p[0].x + p[1].x) / 2, y: (p[0].y + p[1].y) / 2 });
      const span = (p: typeof before) => Math.max(10, Math.hypot(p[0].x - p[1].x, p[0].y - p[1].y));
      const m0 = mid(before), m1 = mid(after);
      this.pan(m1.x - m0.x, m1.y - m0.y);
      this.zoomAt(span(before) / span(after), m1.x, m1.y);
      return;
    }
    this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (this.multi || !this.down) return;
    const dx = e.clientX - prev.x, dy = e.clientY - prev.y;
    if (!this.down.moved) {
      if (Math.hypot(e.clientX - this.down.x, e.clientY - this.down.y) < (this.down.touch ? 9 : 4)) return;
      this.down.moved = true;
      clearTimeout(this.longPress);
    }
    const d = this.drag;
    if (!d) return;
    const s = store.getState();
    if (d.kind === 'orbit') {
      this.camera = { ...this.camera, yaw: this.camera.yaw - dx * 0.0062, pitch: Math.min(MAX_PITCH, Math.max(MIN_PITCH, this.camera.pitch + dy * 0.0058)) };
    } else if (d.kind === 'pan') this.pan(dx, dy);
    else if (d.kind !== 'press') {
      const c = d.start.components.find((k) => k.id === d.id)!;
      const { origin, dir } = this.rayAt(e.clientX, e.clientY);
      let next: Project | null = null;
      if (d.kind === 'move') {
        const hit = rayPlane(origin, dir, [0, d.planeY, 0], [0, 1, 0]);
        if (hit) {
          const x = c.position[0] + hit[0] - d.from[0], z = c.position[2] + hit[2] - d.from[2];
          const pos = settle(d.start, c, x, z, s.snap);
          const def = getDef(c.type)!;
          if (!def.seats) pos[1] = c.position[1];
          next = transformComponent(d.start, d.id, pos);
        }
      } else if (d.kind === 'axis') {
        let delta = axisParam(origin, dir, d.origin, d.axis) - d.t0;
        if (s.snap) delta = Math.round(delta / 1.27) * 1.27;
        const pos = add(c.position, scale(d.axis, delta));
        if (d.axis[1]) pos[1] = Math.max(0, pos[1]);
        const snapped = !d.axis[1] && s.snap && getDef(c.type)!.seats ? settle(d.start, c, pos[0], pos[2], true) : pos;
        next = transformComponent(d.start, d.id, snapped.map((v) => Math.round(v * 1000) / 1000) as Vec3);
      } else {
        const hit = d.ref ? rayPlane(origin, dir, d.center, d.axis) : null;
        let angle: number;
        if (d.ref && hit) {
          const v = normalize(sub(hit, d.center));
          angle = Math.atan2(dot(cross(d.ref, v), d.axis), dot(d.ref, v));
        } else {
          const at = this.local(e);
          angle = -(Math.atan2(at.y - d.screen[1], at.x - d.screen[0]) - d.a0);
        }
        let deg = (angle * 180) / Math.PI;
        if (s.snap) deg = Math.round(deg / 15) * 15;
        const rot = [...c.rotation] as Vec3;
        rot[d.axisIndex] = norm(rot[d.axisIndex] + deg);
        next = transformComponent(d.start, d.id, c.position, rot);
      }
      if (next) store.liveUpdate(next);
    }
    this.invalidate();
  }

  private pointerUp(e: PointerEvent, cancelled = false) {
    if (!this.pointers.delete(e.pointerId)) return;
    clearTimeout(this.longPress);
    if (this.multi) {
      if (!this.pointers.size) { this.multi = false; this.down = null; store.setCamera(this.camera); }
      return;
    }
    const d = this.drag, down = this.down;
    this.drag = this.down = null;
    if (d?.kind === 'press') { store.set({ pressed: store.getState().pressed.filter((id) => id !== d.id) }); return; }
    if (cancelled) { this.drag = d; this.cancelDrag(); return; }
    if (d && (d.kind === 'move' || d.kind === 'axis' || d.kind === 'rotate')) {
      store.finish(d.kind === 'rotate' ? 'Rotate' : 'Move');
      store.setCamera(this.camera);
      if (down?.moved) return;
    }
    if (down?.moved) { store.setCamera(this.camera); return; }
    if (!down) return;
    if (down.button === 2) {
      const hit = this.pickObject(e.clientX, e.clientY, false);
      if (hit?.kind === 'component') { store.set({ selection: hit }); this.events.onMenu(hit.id, e.clientX, e.clientY); }
      return;
    }
    if (down.button !== 0) return;
    this.click(e.clientX, e.clientY, down.touch);
  }

  private click(x: number, y: number, touch: boolean) {
    const s = store.getState();
    if (s.running || s.preview) return;
    if (s.tool === 'wire') {
      const pin = this.pickPin(x, y, touch);
      if (pin) { store.pickPin(pin); this.hoverPin = touch ? null : pin; }
      else if (s.wireStart) store.set({ wireStart: null });
      else { const hit = this.pickObject(x, y, touch); store.set({ selection: hit?.kind === 'wire' ? hit : null }); }
      this.invalidate();
      return;
    }
    if (s.tool === 'inspect') this.hoverPin = this.pickPin(x, y, touch);
    store.set({ selection: this.pickObject(x, y, touch) });
  }

  private cancelDrag() {
    const d = this.drag;
    if (d && (d.kind === 'move' || d.kind === 'axis' || d.kind === 'rotate')) { store.liveUpdate(d.start); store.finish(); }
    if (d?.kind === 'press') store.set({ pressed: store.getState().pressed.filter((id) => id !== d.id) });
    this.drag = null;
    this.invalidate();
  }

  /** Abort an in-progress manipulation (Escape key). */
  abort() { this.cancelDrag(); this.down = null; }

  private updateHover(x: number, y: number) {
    const s = store.getState();
    const handle = this.pickHandle(x, y, false);
    const pin = !handle && (s.tool === 'wire' || s.tool === 'inspect' || s.running) ? this.pickPin(x, y, false) : null;
    const obj = !handle && !pin ? this.pickObject(x, y, false) : null;
    const hover = obj?.id ?? null;
    this.cursorWorld = this.surfacePoint(x, y);
    if (this.status && this.cursorWorld) this.status.textContent = `X ${this.cursorWorld[0].toFixed(2)}   Z ${this.cursorWorld[2].toFixed(2)} mm`;
    const changed = handle !== this.hoverHandle || hover !== this.hover || JSON.stringify(pin) !== JSON.stringify(this.hoverPin);
    this.hoverHandle = handle; this.hover = hover; this.hoverPin = pin;
    const pressable = s.running && s.project.components.find((c) => c.id === hover)?.type === 'button';
    this.canvas.style.cursor = handle ? 'grab' : pin ? 'crosshair' : pressable ? 'pointer' : s.tool === 'wire' ? 'crosshair' : hover ? 'pointer' : 'default';
    if (changed || (s.tool === 'wire' && s.wireStart)) this.invalidate();
  }

  private pan(dx: number, dy: number) {
    const { right, up } = basis(this.camera);
    const k = (2 * this.camera.distance * Math.tan(FOV / 2)) / this.size.h;
    this.camera = { ...this.camera, target: add(this.camera.target, add(scale(right, -dx * k), scale(up, dy * k))) };
    this.invalidate();
  }

  private zoomAt(factor: number, clientX: number, clientY: number) {
    const distance = Math.min(3000, Math.max(18, this.camera.distance * factor));
    const applied = distance / this.camera.distance;
    const { origin, dir } = this.rayAt(clientX, clientY);
    const pivot = rayPlane(origin, dir, this.camera.target, basis(this.camera).back);
    const target = pivot ? add(pivot, scale(sub(this.camera.target, pivot), applied)) : this.camera.target;
    this.camera = { ...this.camera, target, distance };
    this.invalidate();
  }

  private wheelTimer: number | undefined;
  private wheel(e: WheelEvent) {
    e.preventDefault();
    this.goal = null;
    const delta = e.deltaY * (e.deltaMode === 1 ? 16 : 1);
    this.zoomAt(Math.exp(Math.max(-240, Math.min(240, delta)) * (e.ctrlKey ? 0.008 : 0.0013)), e.clientX, e.clientY);
    clearTimeout(this.wheelTimer);
    this.wheelTimer = window.setTimeout(() => store.setCamera(this.camera), 250);
  }

  private doubleClick(e: MouseEvent) {
    if (store.getState().tool === 'wire') return;
    const hit = this.pickObject(e.clientX, e.clientY, false);
    if (hit?.kind === 'component') { store.set({ selection: hit }); this.focus(hit.id); }
  }

  /* ───────── rendering ───────── */

  private frame() {
    this.raf = 0;
    if (!this.dirty && !this.goal) return;
    this.dirty = false;
    const started = performance.now();
    if (this.goal) {
      const g = this.goal, c = this.camera, t = 0.2;
      this.camera = { target: [0, 1, 2].map((i) => lerp(c.target[i], g.target[i], t)) as Vec3, yaw: lerp(c.yaw, g.yaw, t), pitch: lerp(c.pitch, g.pitch, t), distance: lerp(c.distance, g.distance, t) };
      if (Math.abs(this.camera.distance - g.distance) < 0.3 && Math.abs(this.camera.yaw - g.yaw) < 0.003 && Math.abs(this.camera.pitch - g.pitch) < 0.003 && len(sub(this.camera.target, g.target)) < 0.2) {
        this.camera = g; this.goal = null; store.setCamera(g);
      }
    }
    this.draw();
    // Lower resolution on devices that cannot keep up.
    if (this.quality === 'auto' && !this.reduced && (this.drag || this.goal)) {
      this.slow = performance.now() - started > 34 ? this.slow + 1 : 0;
      if (this.slow > 20) { this.reduced = true; this.resize(); }
    }
    if (this.goal || this.smoking) this.invalidate();
  }

  private draw() {
    const s = store.getState();
    const project = s.preview?.project ?? s.project;
    const { viewProj, eye } = matrices(this.camera, this.size.w / this.size.h);
    this.viewProj = viewProj;
    if (this.connFor !== project) { this.conn = connectivity(project); this.connFor = project; }
    const sim = getSim();
    const res = s.running ? sim.result : null;
    const smokeNow: { c: ComponentInstance; level: number }[] = [];

    const items: DrawItem[] = [];
    for (const c of project.components) {
      let props = c.props;
      let lit: DrawItem['lit'];
      if (s.running && !s.preview) {
        const burnt = !!sim.damaged[c.id];
        const level = smokeLevel(c.id, sim);
        if (level > 0.02) smokeNow.push({ c, level });
        const bright = res?.brightness[c.id];
        if (burnt) props = { ...props, burnt: 1 };
        else if (bright) {
          if (c.type === 'led-rgb') {
            const ch = (k: string) => Math.min(1, bright[k] ?? 0);
            const peak = Math.max(ch('R'), ch('G'), ch('B'));
            if (peak > 0.02) lit = [{ channel: 'on', color: [0.02 + ch('R'), 0.02 + 0.85 * ch('G'), 0.02 + ch('B')], level: peak }];
          } else if (bright.on > 0.02) lit = [{ channel: 'on', color: c.type === 'buzzer' ? hexRgb('#48d5d0') : hexRgb(LED_COLORS[c.type.slice(4)]), level: bright.on }];
        }
        if (c.type === 'oled-096' || c.type === 'lcd-1602') {
          const wired = ['SDA', 'SCL'].every((p) => this.conn!.netOf.has(`${c.id}:${p}`));
          props = { ...props, on: res?.powered[c.id] && !burnt ? 1 : 0, text: wired ? sim.text[c.type === 'lcd-1602' ? 'lcd' : 'oled'] ?? '' : '' };
        }
        if (c.type === 'sg90' && sim.servo[c.id] !== undefined && res?.powered[c.id]) props = { ...props, angle: Math.round(sim.servo[c.id] / 3) * 3 };
      }
      const { key, mesh } = modelFor(c.type, props);
      if (s.running && s.pressed.includes(c.id)) lit = [{ channel: 'press', color: hexRgb('#8b75f6') }];
      items.push({
        key, mesh, model: modelMatrix(c.position, c.rotation), lit,
        ghost: s.preview?.touched.includes(c.id),
        outline: s.selection?.id === c.id || s.preview?.touched.includes(c.id) ? 'selected' : this.hover === c.id && !s.preview ? 'hover' : undefined,
      });
    }
    project.wires.forEach((w, i) => {
      const m = wireMesh(project, w, i);
      if (!m) return;
      items.push({ key: m.key, mesh: m.mesh, model: IDENTITY, ghost: s.preview?.wires.includes(w.id), outline: s.selection?.id === w.id || s.preview?.wires.includes(w.id) ? 'selected' : this.hover === w.id ? 'hover' : undefined });
    });

    const markers: Marker[] = [];
    const mark = (e: Endpoint, size: number, color?: string, ring = false) => {
      const c = project.components.find((k) => k.id === e.component);
      const p = c && getDef(c.type)!.pins.find((k) => k.id === e.pin);
      if (c && p) markers.push({ position: pinWorld(c, p), color: color ?? PIN_COLORS[p.kind], size, ring });
    };
    const selected = s.selection?.kind === 'component' ? project.components.find((c) => c.id === s.selection!.id) : undefined;
    if (!s.preview && !s.running) {
      if (s.tool === 'wire') for (const c of project.components) { if (!isBreadboard(c)) for (const p of getDef(c.type)!.pins) mark({ component: c.id, pin: p.id }, 7); }
      else if (s.tool === 'inspect' && selected && !isBreadboard(selected)) for (const p of getDef(selected.type)!.pins) mark({ component: selected.id, pin: p.id }, 7);
      const probe = this.hoverPin;
      if (probe && (s.tool === 'wire' || s.tool === 'inspect')) {
        // Light up everything electrically joined to the pin under the cursor.
        const c = project.components.find((k) => k.id === probe.component);
        const group = c && getDef(c.type)?.internal?.find((g) => g.includes(probe.pin));
        const net = this.conn!.netOf.get(`${probe.component}:${probe.pin}`);
        const joined = net ? this.conn!.nets.find((n) => n.id === net)!.members.map((m) => ({ component: m.component.id, pin: m.pin.id })) : (group ?? []).map((pin) => ({ component: probe.component, pin }));
        for (const j of joined) mark(j, 7, '#48d5d0');
        mark(probe, 22, '#ffffff', true);
      }
      if (s.wireStart) mark(s.wireStart, 24, '#a794ff', true);
    }

    const glows: Marker[] = [];
    this.smoking = smokeNow.length > 0;
    const t = performance.now() / 1000;
    const scaleFx = Math.min(2.2, Math.max(0.5, 320 / this.camera.distance)) * (this.size.h / 800 + 0.4);
    for (const { c, level } of smokeNow) {
      const base = toWorld(c, [0, getDef(c.type)!.size.h * 0.6, 0]);
      const young = !sim.damaged[c.id] || sim.time - sim.damaged[c.id].at < 2.5;
      if (young) {
        const k = Math.min(1, level * 1.3);
        glows.push({ position: base, color: `#${[Math.round(255 * k), Math.round(110 * k), Math.round(18 * k)].map((x) => x.toString(16).padStart(2, '0')).join('')}`, size: 80 * scaleFx, ring: false });
      }
      const count = Math.round(8 + 26 * level);
      for (let i = 0; i < count; i++) {
        const age = (t * (0.45 + 0.2 * level) + i / count) % 1;
        const r1 = Math.sin(i * 12.9898) * 43758.5453, r2 = Math.sin(i * 78.233) * 12345.678;
        const ra = r1 - Math.floor(r1) - 0.5, rb = r2 - Math.floor(r2) - 0.5;
        const rise = age * (30 + 40 * level);
        const pos: Vec3 = [base[0] + ra * 3 + Math.sin(age * 5 + i) * age * 6, base[1] + 2 + rise, base[2] + rb * 3 + Math.cos(age * 4 + i * 1.7) * age * 6];
        const tone = age < 0.25 ? '#34363c' : '#8c9099';
        markers.push({ position: pos, color: tone, size: (14 + age * 52) * (0.7 + level * 0.5) * scaleFx, smoke: Math.min(0.6, level * 0.7) * Math.pow(1 - age, 1.3) * Math.min(1, age * 7) });
      }
    }

    // Rubber-band wire while connecting.
    if (s.tool === 'wire' && s.wireStart && !s.preview) {
      const a = endpointWorld(project, s.wireStart);
      const b = this.hoverPin ? endpointWorld(project, this.hoverPin) : this.cursorWorld;
      if (a && b && len(sub(a, b)) > 1) {
        const m = wireBetween(a, b, s.autoColor ? '#a794ff' : s.wireColor, 1);
        items.push({ key: m.key, mesh: m.mesh, model: IDENTITY, ghost: true, castShadow: false });
      }
    }

    const g = this.gizmoState();
    const overlay = g ? g.handles.map((h) => ({ mesh: h.mesh, model: modelMatrix(g.center, this.handleRotation(h.id, g.c), g.size), highlight: this.hoverHandle === h.id ? 1 : 0 })) : [];

    const b = bounds(project.components);
    const focus = scale(add(b.min, b.max), 0.5);
    focus[1] = 0;
    const radius = Math.max(50, len(sub(b.max, b.min)) / 2 + 12);
    this.renderer.render({ viewProj, eye, items, overlay, markers, glows, grid: s.grid, shadows: this.quality !== 'low', focus, radius });
    this.placeLabels(project, selected);
  }

  private placeLabels(project: Project, selected?: ComponentInstance) {
    const s = store.getState();
    const place = (el: HTMLDivElement, world: Vec3, text: string) => {
      const p = this.screen(world);
      el.hidden = !p;
      if (!p) return;
      el.textContent = text;
      el.style.transform = `translate(${Math.round(Math.min(this.size.w - 70, Math.max(70, p.x)))}px, ${Math.round(Math.max(30, p.y))}px) translate(-50%, -100%)`;
    };
    const probe = this.hoverPin ?? (s.tool === 'wire' ? s.wireStart : null);
    const at = probe ? endpointWorld(project, probe) : null;
    if (probe && at) {
      const c = project.components.find((k) => k.id === probe.component)!;
      const p = getDef(c.type)!.pins.find((k) => k.id === probe.pin)!;
      const net = this.conn?.netOf.get(`${c.id}:${p.id}`);
      const volts = s.running ? getSim().result?.volt[`${c.id}:${p.id}`] : undefined;
      place(this.tooltip, add(at, [0, 5, 0]), `${c.label} · ${p.name}${volts !== undefined ? `  ${volts.toFixed(2)} V` : net ? `  ${net}` : ''}`);
    } else this.tooltip.hidden = true;
    if (selected && !s.preview) {
      const def = getDef(selected.type)!;
      const b = bounds([selected]);
      place(this.dimension, [(b.min[0] + b.max[0]) / 2, b.max[1] + 2, b.min[2]], `${selected.label}  ${def.size.w} × ${def.size.d} mm`);
      if (s.tool === 'move' || s.tool === 'rotate' || probe) this.dimension.hidden = true;
    } else this.dimension.hidden = true;
  }
}
