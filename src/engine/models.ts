/** Original procedural 3D models. Units are millimetres; origin is the pin seating plane. */
import type { Vec3 } from '../core/types';
import { getDef, LED_COLORS } from '../core/catalog';
import { BB_HEIGHT, colX, PITCH, RAIL_Z, railColumns, ROW_Z } from '../core/breadboard';
import { Builder, type Mat, type Mesh, type DrawText } from './mesh';

const GOLD: Mat = { color: '#e3bd62', rough: 0.28, metal: 1 };
const TIN: Mat = { color: '#d5d9df', rough: 0.3, metal: 1 };
const STEEL: Mat = { color: '#b9bec7', rough: 0.38, metal: 1 };
const BLACK: Mat = { color: '#15171b', rough: 0.55 };
const CHIP: Mat = { color: '#1c1e22', rough: 0.4 };
const WHITE: Mat = { color: '#e9ebee', rough: 0.5 };
const MONO = '"Geist Mono", ui-monospace, monospace';

type Label = [text: string, x: number, z: number, size?: number, rotate?: number, align?: CanvasTextAlign];

/** Draw labels given in component millimetres onto a decal centred at (cx, cz). */
const silk = (cx: number, cz: number, labels: Label[], color = '#e8f4f2', extra?: (ctx: CanvasRenderingContext2D, s: number, X: (x: number) => number, Z: (z: number) => number) => void, widthMm = 0): DrawText =>
  (ctx, w, h) => {
    const s = w / widthMm;
    const X = (x: number) => (x - cx) * s + w / 2;
    const Z = (z: number) => (z - cz) * s + h / 2;
    extra?.(ctx, s, X, Z);
    ctx.fillStyle = color;
    ctx.textBaseline = 'middle';
    for (const [text, x, z, size = 1.3, rot = 0, align = 'center'] of labels) {
      ctx.save();
      ctx.translate(X(x), Z(z));
      ctx.rotate((rot * Math.PI) / 180);
      ctx.font = `700 ${size * s}px ${MONO}`;
      ctx.textAlign = align;
      ctx.fillText(text, 0, 0);
      ctx.restore();
    }
  };

function boardSilk(b: Builder, key: string, w: number, d: number, y: number, labels: Label[], color?: string, extra?: Parameters<typeof silk>[4]) {
  b.decal(key, 0, y, 0, w, d, silk(0, 0, labels, color, extra, w));
}

const lead = (b: Builder, path: Vec3[], r = 0.27, m: Mat = TIN) => b.tube(path, r, m, 6);
const post = (b: Builder, x: number, z: number, y0: number, y1: number, m: Mat = GOLD, s = 0.62) => b.box(x, y0, z, s, y1 - y0, s, m);

/** Small SMD parts scattered on a PCB. */
function smd(b: Builder, x: number, z: number, y: number, vertical = false) {
  const w = vertical ? 0.8 : 1.6, d = vertical ? 1.6 : 0.8;
  b.box(x, y, z, w, 0.55, d, { color: '#8a6a45', rough: 0.6 });
  for (const s of [-1, 1]) b.box(x + (vertical ? 0 : s * 0.75), y, z + (vertical ? s * 0.75 : 0), vertical ? 0.84 : 0.4, 0.6, vertical ? 0.4 : 0.84, TIN);
}

function ic(b: Builder, x: number, z: number, y: number, w: number, d: number, h: number, pinsX: number, pinsZ: number) {
  b.slab(x, y, z, w, h, d, 0.25, CHIP);
  b.cylinder(x - w / 2 + 0.9, y + h, z - d / 2 + 0.9, 0.35, 0.02, { color: '#4a4f58', rough: 0.8 }, 10);
  for (let i = 0; i < pinsX; i++) for (const s of [-1, 1]) b.box(x + (i - (pinsX - 1) / 2) * (w / (pinsX + 0.6)), y, z + s * (d / 2 + 0.35), 0.28, 0.25, 0.7, TIN);
  for (let i = 0; i < pinsZ; i++) for (const s of [-1, 1]) b.box(x + s * (w / 2 + 0.35), y, z + (i - (pinsZ - 1) / 2) * (d / (pinsZ + 0.6)), 0.7, 0.25, 0.28, TIN);
}

function tactile(b: Builder, x: number, z: number, y: number, s: number, cap: string) {
  b.slab(x, y, z, s, 1.6, s, 0.4, STEEL);
  b.cylinder(x, y + 1.6, z, s * 0.27, 0.8, { color: cap, rough: 0.45 }, 16);
}

function mountHole(b: Builder, x: number, z: number, y: number, r = 1.6) {
  b.lathe([x, y + 0.02, z], [[r + 0.9, 0], [r, 0.05]], GOLD, 20);
  b.cylinder(x, y, z, r, 0.06, { color: '#07080a', rough: 1 }, 20);
}

function microUsb(b: Builder, x: number, z: number, y: number, dir: 1 | -1) {
  b.slab(x, y, z, 7.6, 2.8, 5.6, 0.7, STEEL);
  b.box(x, y + 0.7, z + dir * 2.82, 5.6, 1.4, 0.06, { color: '#0a0b0d', rough: 0.9 });
}

function arduino(b: Builder) {
  const def = getDef('arduino-uno')!;
  const pcb: Mat = { color: '#04777f', rough: 0.42 };
  b.slab(0, 0, 0, 68.6, 1.6, 53.4, 1.8, pcb);
  const Y = 1.6;
  for (const [x, z] of [[-30, 24], [32, 9.5], [32, -18], [-19, -24]]) mountHole(b, x, z, Y);
  for (const [x, z] of [[-30, 22], [30, 22], [-30, -22], [30, -22]]) b.cylinder(x, -3, z, 2.2, 3, { color: '#0d0e10', rough: 0.9 }, 14);
  // Female headers, grouped by contiguous pins.
  for (const rowZ of [def.pins.find((p) => p.id === '5V')!.z, def.pins.find((p) => p.id === 'D0')!.z]) {
    const xs = def.pins.filter((p) => p.z === rowZ).map((p) => p.x).sort((a, c) => a - c);
    let start = 0;
    for (let i = 1; i <= xs.length; i++) {
      if (i === xs.length || xs[i] - xs[i - 1] > PITCH + 0.05) {
        b.box((xs[start] + xs[i - 1]) / 2, Y, rowZ, xs[i - 1] - xs[start] + PITCH, 8.45, 2.5, BLACK);
        start = i;
      }
    }
  }
  for (const p of def.pins) { b.box(p.x, 10.02, p.z, 1.15, 0.1, 1.15, { color: '#5d4a22', rough: 0.5, metal: 0.8 }); b.box(p.x, 10.1, p.z, 0.62, 0.04, 0.62, { color: '#050505', rough: 1 }); }
  // USB-B and DC jack overhang the left edge.
  b.slab(-30.2, Y, -13.5, 16, 10.8, 12, 0.5, STEEL);
  b.box(-38.25, Y + 2, -13.5, 0.1, 7, 8.4, { color: '#101114', rough: 0.8 });
  b.box(-38.3, Y + 3.8, -13.5, 0.1, 3, 5.4, WHITE);
  b.slab(-29.5, Y, 18.5, 13.5, 10.5, 9, 0.8, BLACK);
  b.lathe([-36.35, Y + 6, 18.5], [[3.2, 0], [3.2, 0.05], [0, 0.05]], { color: '#050505', rough: 1 }, 20, 'x');
  // ATmega328P in DIP-28.
  b.slab(11, Y + 1.4, 9, 35.5, 3.6, 7.4, 0.4, CHIP);
  b.box(11, Y, 9, 36, 1.3, 8.4, { color: '#23262b', rough: 0.7 });
  b.cylinder(-5.2, Y + 5, 9, 1, 0.03, { color: '#0b0c0e', rough: 0.9 }, 16);
  for (let i = 0; i < 14; i++) for (const s of [-1, 1]) b.box(11 + (i - 6.5) * PITCH, Y + 0.6, 9 + s * 4.4, 0.6, 1.6, 0.7, TIN);
  // Crystal, regulator, capacitors, USB bridge, reset and ICSP.
  b.slab(-13, Y, -1, 11, 3.4, 4.6, 2.2, TIN);
  ic(b, -12, -13, Y, 5, 5, 1, 7, 7);
  b.box(-19, Y, 11, 6.5, 2.2, 6, CHIP); b.box(-19, Y, 6.8, 3.4, 0.6, 2.4, TIN);
  for (const z of [11, 19]) { b.cylinder(-11, Y, z, 3, 0.8, BLACK, 20); b.cylinder(-11, Y + 0.8, z, 2.9, 5.6, TIN, 20); }
  tactile(b, -29, -23, Y, 6, '#d93a35');
  b.box(31, Y, -3, 5, 2.5, 7.6, BLACK);
  for (const x of [29.8, 32.2]) for (const z of [-5.5, -3, -0.5]) post(b, x, z, Y, Y + 8);
  for (const [x, z] of [[-3, -12], [-3, -8], [3, -4], [6, -4], [19, -4], [22, -4], [-22, -3], [-22, 0], [25, 18]]) smd(b, x, z, Y, x < 0);
  for (const z of [-11, -7.5]) b.box(1, Y, z, 1.6, 0.6, 0.9, { color: '#e8c35a', rough: 0.4, emit: 0.1 });
  b.box(21, Y, -10.5, 1.6, 0.6, 0.9, { color: '#4ade80', rough: 0.4, emit: 0.7 });
  const labels: Label[] = def.pins.map((p) => [p.name.replace(/D?(\d+)( \/ [RT]X)?$/, (m) => m.startsWith('A') ? m : m.replace('D', '')).replace(' / RX', '←').replace(' / TX', '→'), p.x, p.z + (p.z < 0 ? 3.4 : -3.4), 1.15, -90]);
  boardSilk(b, 'uno-silk', 68.6, 53.4, Y + 0.04, [...labels,
    ['UNO', 13, -5, 6], ['R3', 22.5, -5, 3], ['ARDUINO', 13, 0.6, 2.3], ['DIGITAL (PWM~)', 10, -16.6, 1.4], ['POWER', 0, 18.2, 1.4], ['ANALOG IN', 25, 18.2, 1.4], ['RESET', -22, -23, 1.2], ['ICSP', 31, 3, 1.2], ['L', 1, -14, 1.2], ['ON', 21, -13, 1.2],
  ]);
}

function esp32(b: Builder) {
  const def = getDef('esp32-devkit')!;
  const Y = 4.1;
  b.slab(0, 2.5, 0, 28.2, 1.6, 51.5, 1.2, { color: '#16191f', rough: 0.4 });
  for (const x of [-12.7, 12.7]) b.box(x, 0, 0, 2.5, 2.5, 38.1, BLACK);
  for (const p of def.pins) {
    post(b, p.x, p.z, -5.5, 0.1);
    b.lathe([p.x, Y + 0.03, p.z], [[0.95, 0], [0.5, 0.15], [0.35, 0.3], [0, 0.34]], GOLD, 12);
  }
  for (const [x, z] of [[-11.5, -23.4], [11.5, -23.4], [-11.5, 23.4], [11.5, 23.4]]) mountHole(b, x, z, Y, 1.2);
  // WROOM-32 module with shield can and printed antenna.
  b.box(0, Y, -13, 18, 0.9, 25.5, { color: '#0d2a24', rough: 0.45 });
  b.slab(0, Y + 0.9, -9.4, 16, 2.4, 17.6, 0.7, { color: '#c6cad0', rough: 0.42, metal: 1 });
  for (let i = 0; i < 6; i++) {
    const x = -7 + i * 2.4;
    b.box(x, Y + 0.9, -22.4, 0.55, 0.08, 4.4, GOLD);
    if (i < 5) b.box(x + 1.2, Y + 0.9, i % 2 ? -20.4 : -24.4, 2.9, 0.08, 0.55, GOLD);
  }
  microUsb(b, 0, 24, Y, 1);
  tactile(b, -7.4, 21.2, Y, 3.8, '#25282e');
  tactile(b, 7.4, 21.2, Y, 3.8, '#25282e');
  ic(b, 0, 12.5, Y, 5, 5, 0.9, 6, 6);
  b.box(-6, Y, 6, 3.4, 1.5, 6.4, CHIP); b.box(-8.2, Y, 6, 1.2, 0.3, 3, TIN);
  for (const [x, z] of [[-4, 17], [4, 17], [5, 4], [5, 7], [5, 10], [-6, 13], [-6, 15.5], [2, 3], [-1, 3]]) smd(b, x, z, Y, Math.abs(x) > 4.5);
  b.box(7.2, Y, 15, 1.6, 0.6, 0.9, { color: '#ff4a3d', emit: 0.8, rough: 0.4 });
  b.box(7.2, Y, 13, 1.6, 0.6, 0.9, { color: '#4a8cff', emit: 0.25, rough: 0.4 });
  const labels: Label[] = def.pins.map((p) => [p.id.replace(/GND\d/, 'GND'), p.x + (p.x < 0 ? 1.5 : -1.5), p.z, 1.15, 0, p.x < 0 ? 'left' : 'right']);
  boardSilk(b, 'esp-silk', 28.2, 51.5, Y + 0.05, [...labels, ['EN', -7.4, 17.8, 1.1], ['BOOT', 7.4, 17.8, 1.1]]);
  b.decal('esp-shield', 0, Y + 3.34, -9.4, 15, 14, silk(0, -9.4, [['ESP32-WROOM-32', 0, -12.5, 1.45], ['Wi-Fi + BT', 0, -9.6, 1.2], ['30-PIN DEVKIT V1', 0, -6.8, 1.05]], '#3c414a', undefined, 15));
}

function pico(b: Builder) {
  const def = getDef('pi-pico')!;
  const Y = 3.5;
  b.slab(0, 2.5, 0, 21, 1, 51, 1.2, { color: '#0d6b3f', rough: 0.42 });
  for (const x of [-8.89, 8.89]) b.box(x, 0, 0, 2.5, 2.5, 50.8, BLACK);
  for (const p of def.pins) {
    post(b, p.x, p.z, -5.5, 0.1);
    b.box(p.x + Math.sign(p.x) * 0.75, Y, p.z, 1.9, 0.06, 1.6, GOLD);
    b.cylinder(p.x, Y + 0.04, p.z, 0.45, 0.3, GOLD, 10);
  }
  for (const [x, z] of [[-5.7, -23.5], [5.7, -23.5], [-5.7, 23.5], [5.7, 23.5]]) mountHole(b, x, z, Y, 1.05);
  microUsb(b, 0, -24, Y, -1);
  ic(b, 0, 2, Y, 7, 7, 0.9, 11, 11);
  ic(b, -1.5, -7.5, Y, 3, 4, 0.7, 0, 4);
  b.slab(0, Y, 11.5, 3.4, 0.9, 2.8, 0.4, TIN);
  b.box(-3, Y, -14, 3.6, 2, 5, { color: '#d8dade', rough: 0.4, metal: 0.7 });
  b.cylinder(-3, Y + 2, -14, 1.1, 0.7, WHITE, 16);
  b.box(4.2, Y, -18, 1.6, 0.6, 0.9, { color: '#4ade80', emit: 0.5, rough: 0.4 });
  for (const [x, z] of [[4, -9], [4, -6], [-5, 9], [-5, 12], [5, 9], [5, 12], [0, 16], [-3, 16], [3, 16]]) smd(b, x, z, Y, Math.abs(x) > 3.5);
  for (const x of [-2.54, 0, 2.54]) b.cylinder(x, Y, 23, 0.7, 0.08, GOLD, 12);
  const labels: Label[] = def.pins.map((p) => [p.id.replace(/GND\d/, 'GND').replace('3V3EN', '3V3E'), p.x + (p.x < 0 ? 1.9 : -1.9), p.z, 0.95, 0, p.x < 0 ? 'left' : 'right']);
  boardSilk(b, 'pico-silk', 21, 51, Y + 0.08, [...labels, ['Pico', 0, 19.5, 2.2], ['BOOTSEL', -2.6, -10.6, 0.8], ['DEBUG', 0, 21, 0.8]]);
}

function ledModel(b: Builder, color: string, rgb = false, burnt = false) {
  const hex = burnt ? '#2b211c' : rgb ? '#cfd6e0' : LED_COLORS[color];
  const xs = rgb ? [-1.5, -0.5, 0.5, 1.5].map((i) => i * PITCH) : [-PITCH / 2, PITCH / 2];
  for (const x of xs) lead(b, [[x, -4.5, 0], [x, 0.8, 0], [x * (rgb ? 0.35 : 0.8), 2.2, 0], [x * (rgb ? 0.35 : 0.8), 3.4, 0]]);
  b.glowing('on', hex, [0, 8, 0], () => {
    const m: Mat = { color: hex, rough: 0.16, emit: 0.16 };
    b.lathe([0, 3.2, 0], [[0, 0], [2.9, 0], [2.9, 1], [2.5, 1.15], [2.5, 4.9], [2.42, 5.55], [2.15, 6.35], [1.7, 6.95], [1.1, 7.4], [0.5, 7.63], [0, 7.7]], m, 28);
  });
}

const BANDS = ['#141414', '#7a4420', '#d22f27', '#f08020', '#f1d12b', '#2f9e44', '#2563eb', '#8b3fd1', '#8a8f98', '#f4f4f4'];
function resistorModel(b: Builder, ohms: number, burnt = false) {
  for (const s of [-1, 1]) lead(b, [[s * 5.08, -4.5, 0], [s * 5.08, 1.6, 0], [s * 4.85, 2.25, 0], [s * 4.2, 2.45, 0], [s * 2.9, 2.45, 0]], 0.28);
  const digits = String(Math.round(ohms));
  const bands = [BANDS[+digits[0]], BANDS[+(digits[1] ?? 0)], BANDS[Math.max(0, digits.length - 2)], '#c9a227'];
  const profile: [number, number][] = [[0, -3.35], [0.9, -3.3], [1.28, -2.95], [1.28, -2.15], [1.03, -1.85]];
  const colors: string[] = ['', '', '', ''];
  const body = burnt ? '#1c1713' : '#d8b98a';
  const bandAt: [number, number][] = [[-1.6, -1.05], [-0.55, 0], [0.5, 1.05], [1.55, 2.0]];
  bandAt.forEach(([a, c], i) => { profile.push([1.03, a], [1.04, a], [1.04, c], [1.03, c]); colors.push(body, body, bands[i], body); });
  profile.push([1.03, 2.05], [1.28, 2.2], [1.28, 2.95], [0.9, 3.3], [0, 3.35]);
  // Segment i spans profile[i]→profile[i+1]; band segments start at the repeated radius.
  const band = new Map<number, string>();
  bandAt.forEach((_, i) => band.set(5 + i * 4 + 1, bands[i]));
  b.lathe([0, 2.45, 0], profile, (i) => ({ color: burnt ? '#2a221c' : band.get(i) ?? body, rough: band.has(i) && i === 5 + 12 + 1 ? 0.3 : 0.45, metal: band.get(i) === '#c9a227' ? 0.8 : 0 }), 20, 'x');
}

function capacitor(b: Builder) {
  for (const s of [-1, 1]) lead(b, [[s * 1.27, -4.5, 0], [s * 1.27, 2.2, 0]]);
  b.lathe([0, 1.8, 0], [[0, 0], [2.8, 0], [3.1, 0.3], [3.1, 1.1], [2.85, 1.5], [3.1, 1.9], [3.1, 9.6], [2.8, 10]], { color: '#1d3f8f', rough: 0.28 }, 28);
  b.cylinder(0, 11.6, 0, 2.75, 0.25, STEEL, 28);
  b.box(0, 11.86, 0, 4.2, 0.02, 0.25, BLACK); b.box(0, 11.86, 0, 0.25, 0.02, 4.2, BLACK);
  b.box(3.08, 4, 0, 0.12, 7.2, 2, { color: '#b9c4dc', rough: 0.5 });
}

function button(b: Builder) {
  for (const x of [-PITCH, PITCH]) for (const s of [-1, 1]) lead(b, [[x, -4, s * 3.81], [x, 1.6, s * 3.81], [x, 2.4, s * 3.4], [x, 2.6, s * 2.8]], 0.34);
  b.slab(0, 1.2, 0, 6.4, 3.2, 6.4, 0.5, BLACK);
  b.slab(0, 4.4, 0, 6.2, 0.35, 6.2, 0.4, STEEL);
  for (const x of [-2.2, 2.2]) for (const z of [-2.2, 2.2]) b.cylinder(x, 4.75, z, 0.5, 0.25, BLACK, 12);
  b.glowing('press', '#8b75f6', [0, 7, 0], () => b.lathe([0, 4.7, 0], [[1.9, 0], [1.75, 2.5], [1.5, 2.75], [0, 2.8]], { color: '#31343c', rough: 0.35 }, 24));
}

function pot(b: Builder, pos: number) {
  for (const [x, z] of [[-5.08, 0], [0, PITCH], [5.08, 0]]) lead(b, [[x, -4.5, z], [x, 0.8, z], [x * 0.7, 2.4, z]], 0.33);
  b.slab(0, 1.8, 0, 9.6, 5, 9.6, 1, { color: '#1f5fb8', rough: 0.35 });
  b.cylinder(0, 6.8, 0, 3.4, 4.2, WHITE, 28);
  const a = ((pos / 100) * 270 - 225) * (Math.PI / 180);
  b.tube([[0, 11.15, 0], [Math.cos(a) * 3, 11.15, Math.sin(a) * 3]], 0.42, { color: '#2b2f36', rough: 0.5 });
}

function screenText(text: string, color: string, bg: string, lcd: boolean, on = true): DrawText {
  return (ctx, w, h) => {
    if (!on) { ctx.fillStyle = lcd ? '#10141c' : '#020307'; ctx.fillRect(0, 0, w, h); return; }
    ctx.fillStyle = bg; ctx.fillRect(0, 0, w, h);
    ctx.textBaseline = 'middle'; ctx.fillStyle = color;
    if (lcd) {
      const cw = w / 17;
      for (let r = 0; r < 2; r++) {
        const line = (r === 0 ? text.slice(0, 16) : text.slice(16, 32) || 'LCD 16x2  ready').padEnd(16).slice(0, 16);
        for (let i = 0; i < 16; i++) {
          ctx.globalAlpha = 0.14; ctx.fillRect(cw * (i + 0.55), h * (0.16 + r * 0.38), cw * 0.86, h * 0.3); ctx.globalAlpha = 1;
          ctx.font = `700 ${h * 0.29}px ${MONO}`; ctx.textAlign = 'center';
          ctx.fillText(line[i], cw * (i + 0.98), h * (0.32 + r * 0.38));
        }
      }
    } else {
      ctx.textAlign = 'left';
      ctx.fillStyle = '#ffd84a';
      ctx.font = `700 ${h * 0.15}px ${MONO}`;
      ctx.fillText('● I²C  0x3C', w * 0.05, h * 0.13);
      ctx.fillStyle = color;
      let size = h * 0.24;
      ctx.font = `700 ${size}px ${MONO}`;
      while (ctx.measureText(text).width > w * 0.9 && size > 8) { size -= 2; ctx.font = `700 ${size}px ${MONO}`; }
      ctx.fillText(text, w * 0.05, h * 0.45);
      ctx.strokeStyle = color; ctx.lineWidth = h * 0.025; ctx.beginPath();
      for (let i = 0; i <= 60; i++) { const x = w * (0.05 + (0.9 * i) / 60), y = h * (0.78 - 0.1 * Math.sin(i / 5) * Math.cos(i / 13)); i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
  };
}

function headerStrip(b: Builder, xs: number[], z: number, top: number) {
  b.box((xs[0] + xs[xs.length - 1]) / 2, 0, z, xs[xs.length - 1] - xs[0] + PITCH, 2.5, 2.5, BLACK);
  for (const x of xs) post(b, x, z, -5, top);
}
const fourX = [-1.5, -0.5, 0.5, 1.5].map((i) => i * PITCH);

function oled(b: Builder, text: string, on = true) {
  headerStrip(b, fourX, 0, 6.2);
  b.slab(0, 3.9, -12.4, 27.3, 1.2, 27.8, 1.2, { color: '#102a63', rough: 0.4 });
  for (const x of [-11.4, 11.4]) for (const z of [-23.9, -0.8]) mountHole(b, x, z, 5.1, 1.1);
  for (const x of fourX) b.cylinder(x, 5.1, 0, 0.85, 0.25, GOLD, 12);
  b.slab(0, 5.1, -13.2, 26.8, 1.5, 19.3, 0.5, { color: '#0a0b10', rough: 0.12 });
  b.box(0, 5.1, -2.9, 12, 0.4, 2.2, { color: '#7a4a14', rough: 0.4 });
  b.decal(`oled:${on}:${text}`, 0, 6.65, -14, 23, 12.2, screenText(text, '#7df3ee', '#020307', false, on), true);
  boardSilk2(b, 'oled-silk', 0, -1.9, 27, 1.7, 5.16, fourX.map((x, i) => [['GND', 'VCC', 'SCL', 'SDA'][i], x, -1.9, 0.95] as Label));
}
function boardSilk2(b: Builder, key: string, cx: number, cz: number, w: number, d: number, y: number, labels: Label[]) {
  b.decal(key, cx, y, cz, w, d, silk(cx, cz, labels, '#e8eefc', undefined, w));
}

function lcd(b: Builder, text: string, on = true) {
  b.slab(0, 0, 0, 80, 1.6, 36, 1, { color: '#0e6b3a', rough: 0.45 });
  for (const x of [-37, 37]) for (const z of [-15, 15]) mountHole(b, x, z, 1.6, 1.6);
  for (const z of fourX) { post(b, -37.5, z, 1.6, 4); b.cylinder(-37.5, 1.6, z, 0.95, 0.2, GOLD, 12); }
  b.slab(2, 1.6, 0, 70, 7.5, 25.5, 0.8, { color: '#17181c', rough: 0.35, metal: 0.4 });
  b.box(2, 9.1, 0, 65, 0.1, 17.5, { color: '#0b2a8a', rough: 0.2 });
  b.decal(`lcd:${on}:${text}`, 2, 9.25, 0, 63, 15.5, screenText(text, '#eaf4ff', '#1646c8', true, on), true);
  b.decal('lcd-silk', 0, 1.66, 15.7, 74, 3.4, silk(0, 15.7, [['LCD1602  I2C  ·  GND VCC SDA SCL', 0, 15.7, 1.5]], '#e8f4ee', undefined, 74));
}

function dht(b: Builder) {
  for (const x of fourX) lead(b, [[x, -4.5, 0], [x, 4.5, 0]], 0.3);
  b.slab(0, 4, 0, 15.1, 20, 7.7, 1.2, { color: '#e4e7ea', rough: 0.55 });
  for (let i = 0; i < 6; i++) for (const s of [-1, 1]) for (const x of [-3.6, 0, 3.6]) b.box(x, 9 + i * 2.2, s * 3.86, 2.7, 1.15, 0.08, { color: '#59606a', rough: 0.9 });
  for (let i = 0; i < 4; i++) for (const x of [-3.6, 0, 3.6]) b.box(x, 24.01, -2.2 + i * 1.45, 2.7, 0.04, 0.7, { color: '#59606a', rough: 0.9 });
  b.slab(0, 24, 0, 4, 0.8, 7, 0.4, { color: '#d7dade', rough: 0.55 });
}

function sonar(b: Builder) {
  headerStrip(b, fourX, 0, 3);
  b.box(0, 2.5, -2.2, 45, 20.5, 1.4, { color: '#12489c', rough: 0.4 });
  for (const x of [-13, 13]) {
    b.lathe([x, 13.5, -1.5], [[8.2, 0], [8.2, 10.5], [7.7, 11.4], [6.6, 11.4], [6.2, 9.6]], STEEL, 32, 'z');
    b.lathe([x, 13.5, -1.5], [[6.2, 9.6], [0, 9.6]], { color: '#202227', rough: 0.9 }, 32, 'z');
    for (const r of [1.6, 3.2, 4.8]) b.lathe([x, 13.5, 8.15], [[r, 0], [r, 0.12], [r - 0.35, 0.12], [r - 0.35, 0]], { color: '#565b63', rough: 0.6, metal: 0.5 }, 28, 'z');
  }
  b.slab(0, 18, -1, 8, 3, 2, 0.8, TIN);
  for (const [x, y] of [[-3, 7], [0, 7], [3, 7], [-2, 11], [2, 11]]) b.box(x, y, -1.35, 1.6, 0.8, 0.5, CHIP);
}

function servo(b: Builder, angle: number) {
  const blue: Mat = { color: '#1769d6', rough: 0.22 };
  b.slab(0, 0, 0, 22.8, 22.5, 12.2, 1, blue);
  b.slab(0, 15.8, 0, 32.4, 2.4, 11.8, 0.8, blue);
  for (const x of [-13.8, 13.8]) b.cylinder(x, 18.2, 0, 1.15, 0.05, { color: '#04101f', rough: 1 }, 14);
  b.cylinder(-5.4, 22.5, 0, 5.9, 4, blue, 28);
  b.cylinder(2, 22.5, 0, 2.5, 4, blue, 20);
  b.cylinder(-5.4, 26.5, 0, 2.3, 2.4, WHITE, 18);
  const a = ((angle - 90) * Math.PI) / 180;
  const arm = (d: number): Vec3 => [-5.4 + Math.sin(a) * d, 29.1, -Math.cos(a) * d];
  b.tube([arm(-5), arm(14)], 1.1, WHITE, 10);
  b.cylinder(-5.4, 28.6, 0, 3, 1.4, WHITE, 24);
  b.cylinder(-5.4, 30, 0, 1.1, 0.25, TIN, 14);
  const wires: [number, string][] = [[-1, '#6b3d22'], [0, '#d3332e'], [1, '#f08a1c']];
  for (const [i, color] of wires) {
    lead(b, [[i * 1.3, 3, 6], [i * 1.35, 2.6, 8.5], [i * 1.8, 1.2, 11], [i * PITCH, 1.4, 14], [i * PITCH, 2.2, 16.5]], 0.6, { color, rough: 0.5 });
    post(b, i * PITCH, 18, 1, 4);
  }
  b.box(0, 0.8, 17, 7.8, 2.6, 3.4, BLACK);
  b.decal('sg90', 0, 22.53, 0, 8, 4, silk(0, 0, [['SG90', 6.5, 0, 2]], '#dcecff', undefined, 8));
}

function buzzer(b: Builder) {
  for (const s of [-1, 1]) lead(b, [[s * 3.81, -4.5, 0], [s * 3.81, 1.4, 0]], 0.32);
  b.lathe([0, 1, 0], [[0, 0], [5.8, 0], [6, 0.3], [6, 8], [5.5, 8.5], [1.4, 8.5], [1.4, 7.4], [0, 7.4]], { color: '#121317', rough: 0.35 }, 32);
  b.glowing('on', '#48d5d0', [0, 10, 0], () => b.lathe([0, 9.5, 0], [[2.4, 0], [2.1, 0.18], [1.7, 0]], { color: '#2b3038', rough: 0.4 }, 28));
  b.box(3.5, 9.52, 0, 1.8, 0.04, 0.4, WHITE); b.box(3.5, 9.52, 0, 0.4, 0.04, 1.8, WHITE);
}

function breadboard(b: Builder, type: string) {
  const def = getDef(type)!;
  const cols = def.breadboardColumns!;
  const { w, d } = def.size;
  const body: Mat = { color: '#dcdad2', rough: 0.62 };
  b.slab(0, 0, 0, w, 6.6, d, 1.4, body);
  for (const s of [-1, 1]) b.slab(0, 6.6, s * (d / 4 + 0.75), w, BB_HEIGHT - 6.6, d / 2 - 1.5, 0.9, body, 0.28);
  b.box(0, 6.6, 0, w - 1.2, 0.03, 2.9, { color: '#bbb9b1', rough: 0.8 });
  const dark: Mat = { color: '#26272b', rough: 0.9 };
  const rim: Mat = { color: '#a9a79f', rough: 0.6 };
  for (const p of def.pins) {
    const y = BB_HEIGHT + 0.02, o = 0.82, i = 0.46;
    const O: Vec3[] = [[p.x - o, y, p.z - o], [p.x + o, y, p.z - o], [p.x + o, y, p.z + o], [p.x - o, y, p.z + o]];
    const I: Vec3[] = [[p.x - i, y + 0.005, p.z - i], [p.x + i, y + 0.005, p.z - i], [p.x + i, y + 0.005, p.z + i], [p.x - i, y + 0.005, p.z + i]];
    for (let k = 0; k < 4; k++) b.quad(O[k], O[(k + 1) % 4], I[(k + 1) % 4], I[k], rim);
    b.quad(I[0], I[1], I[2], I[3], dark);
  }
  const rc = railColumns(cols);
  const x0 = colX(rc[0], cols) - 1.8, x1 = colX(rc[rc.length - 1], cols) + 1.8;
  for (const [rail, z] of Object.entries(RAIL_Z)) {
    const plus = rail.endsWith('p');
    const outer = rail === 'tp' || rail === 'bn' ? Math.sign(z) * 1.55 : -Math.sign(z) * 1.55;
    b.box((x0 + x1) / 2, BB_HEIGHT, z + outer, x1 - x0, 0.04, 0.42, { color: plus ? '#d8453f' : '#2f6fd0', rough: 0.6 });
  }
  const labels: Label[] = [];
  for (let c = 1; c <= cols; c++) if (c === 1 || c % 5 === 0) for (const z of [-15.95, 15.95]) labels.push([String(c), colX(c, cols), z, 1.35]);
  for (const [row, z] of Object.entries(ROW_Z)) for (const x of [colX(1, cols) - 2.6, colX(cols, cols) + 2.6]) labels.push([row, x, z, 1.5]);
  for (const [rail, z] of Object.entries(RAIL_Z)) for (const x of [x0 - 1.4, x1 + 1.4]) labels.push([rail.endsWith('p') ? '+' : '−', x, z, 2]);
  b.decal(`bb-${cols}`, 0, BB_HEIGHT + 0.05, 0, w, d, silk(0, 0, labels, '#6d6c66', undefined, w));
}

function powerModule(b: Builder, top: number, bottom: number) {
  for (const p of getDef('power-module')!.pins) { post(b, p.x, p.z, -5, 3); b.box(p.x, 0, p.z, 2.5, 3, 2.5, BLACK); }
  b.slab(0, 3, 0, 32, 1.6, 53, 1.2, { color: '#14161c', rough: 0.42 });
  b.slab(-9, 4.6, -15, 13.5, 10, 9, 0.8, BLACK);
  b.slab(-8, 4.6, 13, 14, 7, 13, 0.4, STEEL);
  b.box(-15.1, 6.2, 13, 0.1, 4, 10, { color: '#101114', rough: 0.9 });
  for (const z of [-8, 8]) { b.box(6, 4.6, z, 6.5, 2, 6, CHIP); b.cylinder(7, 4.6, z * 0.1, 2.4, 6, TIN, 20); }
  tactile(b, 6, -19, 4.6, 6, '#e8eaee');
  b.box(7, 4.6, 19, 2, 0.8, 1.2, { color: '#4ade80', emit: 0.8 });
  b.decal(`pm:${top}:${bottom}`, 0, 4.66, 0, 32, 53, silk(0, 0, [[`${top}V +`, 4.5, -22.9, 1.9, 0, 'center'], [`${bottom}V +`, 4.5, 22.9, 1.9], ['POWER', -4, -1, 2.4, -90]], '#e6e9f0', undefined, 32));
}

function pinHeader(b: Builder) { headerStrip(b, fourX, 0, 8); }

function screwTerminal(b: Builder) {
  const green: Mat = { color: '#168a55', rough: 0.4 };
  for (const x of [-PITCH, PITCH]) post(b, x, 0, -5, 1, TIN, 0.9);
  b.slab(0, 0, 0, 10.2, 6, 7.6, 0.4, green);
  b.slab(0, 6, -0.6, 10.2, 4, 6, 0.4, green);
  for (const x of [-PITCH, PITCH]) {
    b.cylinder(x, 10, -0.6, 1.7, 0.12, STEEL, 20);
    b.box(x, 10.13, -0.6, 2.6, 0.04, 0.45, BLACK);
    b.box(x, 2, 3.82, 3, 3, 0.05, { color: '#050606', rough: 1 });
  }
}

export function buildModel(type: string, props: Record<string, string | number>): Mesh {
  const b = new Builder();
  if (type === 'arduino-uno') arduino(b);
  else if (type === 'esp32-devkit') esp32(b);
  else if (type === 'pi-pico') pico(b);
  else if (type === 'led-rgb') ledModel(b, 'white', true, !!props.burnt);
  else if (type.startsWith('led-')) ledModel(b, type.slice(4), false, !!props.burnt);
  else if (type.startsWith('resistor-')) resistorModel(b, Number(props.resistance), !!props.burnt);
  else if (type === 'capacitor') capacitor(b);
  else if (type === 'button') button(b);
  else if (type === 'potentiometer') pot(b, Number(props.position));
  else if (type === 'oled-096') oled(b, String(props.text), props.on !== 0);
  else if (type === 'lcd-1602') lcd(b, String(props.text), props.on !== 0);
  else if (type === 'dht22') dht(b);
  else if (type === 'hc-sr04') sonar(b);
  else if (type === 'sg90') servo(b, Number(props.angle));
  else if (type === 'buzzer') buzzer(b);
  else if (type.startsWith('breadboard-')) breadboard(b, type);
  else if (type === 'power-module') powerModule(b, Number(props.topVolts), Number(props.bottomVolts));
  else if (type === 'pin-header') pinHeader(b);
  else if (type === 'screw-terminal') screwTerminal(b);
  else throw new Error(`No model for ${type}`);
  return b.build();
}

const cache = new Map<string, Mesh>();
export function modelFor(type: string, props: Record<string, string | number>): { key: string; mesh: Mesh } {
  const key = `${type}|${JSON.stringify(props)}`;
  let mesh = cache.get(key);
  if (!mesh) {
    mesh = buildModel(type, props);
    cache.set(key, mesh);
    if (cache.size > 120) cache.delete(cache.keys().next().value!);
  }
  return { key, mesh };
}
