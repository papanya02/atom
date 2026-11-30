import type { PinDef } from './types';

export const PITCH = 2.54;
export const BB_HEIGHT = 8.5;
export const BB_DEPTH = 54.6;

/** Row z offsets. a..e sit below the centre channel (+z), f..j above it. */
export const ROW_Z: Record<string, number> = {
  a: 13.97, b: 11.43, c: 8.89, d: 6.35, e: 3.81,
  f: -3.81, g: -6.35, h: -8.89, i: -11.43, j: -13.97,
};

/** tp = top plus, tn = top minus, bp = bottom plus, bn = bottom minus. */
export const RAIL_Z: Record<string, number> = { tp: -22.86, tn: -20.32, bp: 20.32, bn: 22.86 };

export const colX = (col: number, columns: number) => (col - (columns + 1) / 2) * PITCH;

export function railColumns(columns: number): number[] {
  const count = columns >= 60 ? 50 : 25;
  const start = columns >= 60 ? 3 : 1;
  return Array.from({ length: count }, (_, i) => start + i + Math.floor(i / 5));
}

export function breadboardPins(columns: number): PinDef[] {
  const pins: PinDef[] = [];
  for (const [row, z] of Object.entries(ROW_Z)) {
    for (let c = 1; c <= columns; c++) {
      pins.push({ id: `${row}${c}`, name: `${row.toUpperCase()}${c}`, kind: 'passive', x: colX(c, columns), y: BB_HEIGHT, z });
    }
  }
  const names: Record<string, string> = { tp: 'Top +', tn: 'Top −', bp: 'Bottom +', bn: 'Bottom −' };
  for (const [rail, z] of Object.entries(RAIL_Z)) {
    railColumns(columns).forEach((c, i) => {
      pins.push({ id: `${rail}${i + 1}`, name: `${names[rail]} ${i + 1}`, kind: 'passive', x: colX(c, columns), y: BB_HEIGHT, z });
    });
  }
  return pins;
}

export function breadboardGroups(columns: number): string[][] {
  const groups: string[][] = [];
  for (let c = 1; c <= columns; c++) {
    groups.push(['a', 'b', 'c', 'd', 'e'].map((r) => `${r}${c}`));
    groups.push(['f', 'g', 'h', 'i', 'j'].map((r) => `${r}${c}`));
  }
  const n = railColumns(columns).length;
  for (const rail of Object.keys(RAIL_Z)) groups.push(Array.from({ length: n }, (_, i) => `${rail}${i + 1}`));
  return groups;
}
