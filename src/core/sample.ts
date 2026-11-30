import type { Project, Vec3 } from './types';
import { getDef } from './catalog';
import { createComponent, createWire, emptyProject } from './project';
import { BB_HEIGHT, colX, railColumns, ROW_Z } from './breadboard';
import { DEFAULT_BLINK_SKETCH } from './firmware';

const COLS = 63;

/** Centre position that puts the given pin into breadboard hole (col,row). */
function seatAt(type: string, pinId: string, col: number, row: string, rotationY = 0): Vec3 {
  const p = getDef(type)!.pins.find((q) => q.id === pinId)!;
  const r = (rotationY * Math.PI) / 180;
  const ox = p.x * Math.cos(r) + p.z * Math.sin(r);
  const oz = -p.x * Math.sin(r) + p.z * Math.cos(r);
  const f = (v: number) => Math.round(v * 1000) / 1000;
  return [f(colX(col, COLS) - ox), BB_HEIGHT, f(ROW_Z[row] - oz)];
}

const rail = (name: string, col: number) => {
  const cols = railColumns(COLS);
  let best = 0;
  cols.forEach((c, i) => { if (Math.abs(c - col) < Math.abs(cols[best] - col)) best = i; });
  return `${name}${best + 1}`;
};

export function sampleProject(): Project {
  const p = emptyProject('ESP32 status panel');
  const add = (id: string, type: string, label: string, position: Vec3, rotationY = 0, props = {}) => {
    const c = createComponent(p, type, { id, label, at: [position[0], position[2]], rotationY, props, snap: false });
    c.position = position;
    p.components.push(c);
  };
  add('bb1', 'breadboard-full', 'Breadboard1', [0, 0, 0]);
  // USB faces left; the right-hand header (D23…3V3) lands in row b, the left-hand header in row j.
  add('esp', 'esp32-devkit', 'ESP32', seatAt('esp32-devkit', '3V3', 3, 'b', -90), -90);
  add('r1', 'resistor-220', 'R1', seatAt('resistor-220', '1', 23, 'c'));
  add('led1', 'led-red', 'LED1', seatAt('led-red', 'A', 27, 'd'));
  add('btn', 'button', 'Button1', seatAt('button', 'A1', 34, 'e'));
  add('oled', 'oled-096', 'OLED1', seatAt('oled-096', 'GND', 47, 'c'), 0, { text: 'ATOM Studio' });

  const wire = (a: string, ap: string, b: string, bp: string, color: string) =>
    p.wires.push({ ...createWire({ component: a, pin: ap }, { component: b, pin: bp }, color), id: `w${p.wires.length + 1}` });

  // ESP32 right header: 3V3 col 3, GND col 4, D2 col 6, D4 col 7, D21 col 13, D22 col 16.
  wire('bb1', 'a3', 'bb1', rail('bp', 3), '#e5484d');
  wire('bb1', 'a4', 'bb1', rail('bn', 5), '#2b2f36');
  wire('bb1', 'a6', 'bb1', 'a23', '#f5c518');
  wire('bb1', 'a28', 'bb1', rail('bn', 28), '#2b2f36');
  wire('bb1', 'a7', 'bb1', 'a34', '#30a46c');
  wire('bb1', 'a36', 'bb1', rail('bn', 38), '#2b2f36');
  wire('bb1', 'a47', 'bb1', rail('bn', 46), '#2b2f36');
  wire('bb1', 'a48', 'bb1', rail('bp', 51), '#e5484d');
  wire('bb1', 'a49', 'bb1', 'a16', '#3b82f6');
  wire('bb1', 'a50', 'bb1', 'a13', '#8b75f6');
  p.programs = { esp: DEFAULT_BLINK_SKETCH };
  return p;
}
