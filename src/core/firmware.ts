import type { Project } from './types';
import { getDef } from './catalog';

/** A deliberately small, deterministic Arduino interpreter for the simulator. */
export const DEFAULT_BLINK_SKETCH = [
  '// ATOM example: blink the LED connected to GPIO 2 / D2.',
  'const int LED_PIN = 2;',
  '',
  'void setup() {',
  '  pinMode(LED_PIN, OUTPUT);',
  '  Serial.begin(115200);',
  '  Serial.println("ATOM: LED blink started");',
  '}',
  '',
  'void loop() {',
  '  digitalWrite(LED_PIN, HIGH);',
  '  delay(500);',
  '  digitalWrite(LED_PIN, LOW);',
  '  delay(500);',
  '}',
].join('\n');

export interface FirmwareEvent {
  at: number;
  pin: string;
  high: boolean;
  line: number;
}

export interface SerialEvent {
  at: number;
  text: string;
  line: number;
}

export interface SketchPlan {
  boardId: string;
  periodMs: number;
  initial: Record<string, boolean>;
  endState: Record<string, boolean>;
  events: FirmwareEvent[];
  serial: SerialEvent[];
  outputPins: string[];
  baudRate: number;
  warnings: string[];
}

export type CompileResult =
  | { ok: true; plan: SketchPlan }
  | { ok: false; error: string };

function stripComments(code: string): string {
  return code.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|[^:])\/\/.*$/gm, '$1');
}

function functionBody(code: string, name: string): string | null {
  const marker = new RegExp('\\bvoid\\s+' + name + '\\s*\\(\\s*\\)\\s*\\{');
  const match = marker.exec(code);
  if (!match) return null;
  let depth = 1;
  let quote = '';
  let escaped = false;
  const start = match.index + match[0].length;
  for (let i = start; i < code.length; i++) {
    const ch = code[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
      continue;
    }
    if (ch === '"' || ch === "'") { quote = ch; continue; }
    if (ch === '{') depth++;
    if (ch === '}' && --depth === 0) return code.slice(start, i);
  }
  return null;
}

function readConstants(code: string): Map<string, number> {
  const values = new Map<string, number>();
  const define = /^\s*#define\s+([A-Za-z_]\w*)\s+([0-9]+)\s*$/gm;
  const declaration = /\b(?:(?:const|static)\s+)?(?:unsigned\s+)?(?:int|byte|uint8_t|long|short)\s+([A-Za-z_]\w*)\s*=\s*([0-9]+)\s*;/g;
  for (const match of code.matchAll(define)) values.set(match[1], Number(match[2]));
  for (const match of code.matchAll(declaration)) values.set(match[1], Number(match[2]));
  return values;
}

function splitArguments(text: string): string[] {
  const out: string[] = [];
  let start = 0, quote = '', escaped = false, depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (escaped) escaped = false;
      else if (ch === '\\') escaped = true;
      else if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") quote = ch;
    else if (ch === '(') depth++;
    else if (ch === ')') depth--;
    else if (ch === ',' && depth === 0) { out.push(text.slice(start, i).trim()); start = i + 1; }
  }
  if (text.slice(start).trim()) out.push(text.slice(start).trim());
  return out;
}

function valueOf(token: string, constants: Map<string, number>): number {
  const raw = token.trim().replace(/[uUlL]+$/, '');
  return constants.has(raw) ? constants.get(raw)! : Number(raw);
}

function pinFor(boardType: string, token: string, constants: Map<string, number>): string | null {
  const def = getDef(boardType);
  if (!def) return null;
  const n = valueOf(token, constants);
  if (!Number.isInteger(n) || n < 0 || n > 1000) return null;
  const candidates = def.pins.filter((p) => p.kind === 'gpio' || p.kind === 'analog');
  const aliases = ['D' + n, 'GPIO' + n, 'GP' + n, String(n)];
  const found = candidates.find((p) => {
    const id = p.id.toUpperCase();
    const name = p.name.toUpperCase().replace(/[\s/].*$/, '');
    return aliases.includes(id) || aliases.includes(name);
  });
  return found?.id ?? null;
}

function serialText(token: string, constants: Map<string, number>): string {
  const raw = token.trim();
  if (raw.startsWith('"') && raw.endsWith('"')) {
    try { return JSON.parse(raw); } catch { return raw.slice(1, -1); }
  }
  if (raw.startsWith("'") && raw.endsWith("'")) return raw.slice(1, -1);
  const number = valueOf(raw, constants);
  return Number.isFinite(number) ? String(number) : raw;
}

export function compileSketch(code: string, project: Project, boardId: string): CompileResult {
  if (code.length > 50000) return { ok: false, error: 'Sketch is too large (50,000 character limit).' };
  if (!code.trim()) return { ok: false, error: 'The sketch is empty. Add setup() and loop() code first.' };
  const board = project.components.find((c) => c.id === boardId);
  if (!board || !getDef(board.type)?.isBoard) return { ok: false, error: 'Select a development board before compiling.' };

  const clean = stripComments(code);
  const setup = functionBody(clean, 'setup');
  const loop = functionBody(clean, 'loop');
  if (setup === null || loop === null) return { ok: false, error: 'A sketch needs both void setup() and void loop() functions.' };
  if (/\b(if|for|while|switch)\s*\(/i.test(setup + '\n' + loop)) {
    return { ok: false, error: 'This simulator build supports straight-line setup() and loop() code. Conditional and for/while statements are not interpreted yet.' };
  }

  const constants = readConstants(clean);
  const warnings: string[] = [];
  const initial: Record<string, boolean> = {};
  const outputPins = new Set<string>();
  const events: FirmwareEvent[] = [];
  const serial: SerialEvent[] = [];
  let baudRate = 9600;

  const scan = (body: string, isLoop: boolean) => {
    let cursor = 0;
    const call = /\b(pinMode|digitalWrite|analogWrite|delay|delayMicroseconds|Serial\.begin|Serial\.print|Serial\.println|tone|noTone)\s*\(([^;]*?)\)\s*;/g;
    for (const match of body.matchAll(call)) {
      const args = splitArguments(match[2]);
      const name = match[1];
      const line = body.slice(0, match.index).split('\n').length;
      if (name === 'delay' || name === 'delayMicroseconds') {
        const amount = valueOf(args[0] ?? '', constants);
        if (!Number.isFinite(amount) || amount < 0 || amount > 600000) {
          warnings.push('Line ' + line + ': delay value is not a supported constant.');
        } else cursor += name === 'delay' ? amount : amount / 1000;
        continue;
      }
      if (name === 'Serial.begin') {
        const baud = valueOf(args[0] ?? '9600', constants);
        if (Number.isFinite(baud) && baud >= 300 && baud <= 2000000) baudRate = baud;
        continue;
      }
      if (name === 'Serial.print' || name === 'Serial.println') {
        const message = serialText(args[0] ?? '', constants);
        serial.push({ at: cursor, text: message + (name === 'Serial.println' ? '' : ''), line });
        continue;
      }

      const pin = pinFor(board.type, args[0] ?? '', constants);
      if (!pin) {
        warnings.push('Line ' + line + ': pin "' + (args[0] ?? '') + '" does not exist on ' + getDef(board.type)!.name + '.');
        continue;
      }
      if (name === 'pinMode') {
        const mode = (args[1] ?? '').trim().toUpperCase();
        if (mode === 'OUTPUT') outputPins.add(pin);
        else if (mode !== 'INPUT' && mode !== 'INPUT_PULLUP') warnings.push('Line ' + line + ': unsupported pinMode value.');
        continue;
      }

      let high = false;
      if (name === 'digitalWrite') {
        const v = (args[1] ?? '').trim().toUpperCase();
        if (v !== 'HIGH' && v !== 'LOW' && v !== 'TRUE' && v !== 'FALSE' && !Number.isFinite(valueOf(v, constants))) {
          warnings.push('Line ' + line + ': digitalWrite value must be HIGH or LOW.');
          continue;
        }
        high = v === 'HIGH' || v === 'TRUE' || valueOf(v, constants) > 0;
      } else if (name === 'analogWrite') {
        const pwm = valueOf(args[1] ?? '0', constants);
        if (!Number.isFinite(pwm) || pwm < 0 || pwm > 255) {
          warnings.push('Line ' + line + ': analogWrite expects a constant from 0 to 255.');
          continue;
        }
        high = pwm > 0;
        if (pwm > 0 && pwm < 255) warnings.push('Line ' + line + ': PWM is represented as an on/off output in this simulator build.');
      } else if (name === 'tone') {
        events.push({ at: cursor, pin, high: true, line });
        const duration = args[2] ? valueOf(args[2], constants) : 0;
        if (duration > 0 && duration <= 600000) events.push({ at: cursor + duration, pin, high: false, line });
        continue;
      } else if (name === 'noTone') high = false;

      if (isLoop) events.push({ at: cursor, pin, high, line });
      else initial[pin] = high;
    }

    const withoutKnown = body.replace(call, '');
    const unknownCalls = [...withoutKnown.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]).filter((n) => !['F'].includes(n));
    if (unknownCalls.length) warnings.push('Some calls are not simulated: ' + [...new Set(unknownCalls)].join(', ') + '.');
    return cursor;
  };

  scan(setup, false);
  const periodMs = Math.max(50, scan(loop, true));
  if (!events.length && !serial.length) return { ok: false, error: 'No supported output or Serial instructions were found in loop().' };

  const endState = { ...initial };
  for (const event of events) endState[event.pin] = event.high;
  return {
    ok: true,
    plan: {
      boardId,
      periodMs,
      initial,
      endState,
      events: events.sort((a, b) => a.at - b.at),
      serial: serial.sort((a, b) => a.at - b.at),
      outputPins: [...outputPins],
      baudRate,
      warnings: [...new Set(warnings)],
    },
  };
}

export function evaluateSketch(plan: SketchPlan, elapsedMs: number): { gpio: Record<string, boolean> } {
  const elapsed = Math.max(0, elapsedMs);
  const cycle = Math.floor(elapsed / plan.periodMs);
  const offset = elapsed % plan.periodMs;
  const state = { ...(cycle === 0 ? plan.initial : plan.endState) };
  for (const event of plan.events) {
    if (event.at <= offset) state[event.pin] = event.high;
    else break;
  }
  const gpio: Record<string, boolean> = {};
  for (const [pin, high] of Object.entries(state)) gpio[plan.boardId + ':' + pin] = high;
  return { gpio };
}

export function serialMessagesBetween(plan: SketchPlan, fromMs: number, toMs: number): string[] {
  if (toMs < fromMs || !plan.serial.length) return [];
  const first = Math.max(0, Math.floor(Math.max(0, fromMs) / plan.periodMs));
  const last = Math.floor(Math.max(0, toMs) / plan.periodMs);
  const out: string[] = [];
  for (let cycle = first; cycle <= last && cycle - first < 20; cycle++) {
    for (const event of plan.serial) {
      const at = cycle * plan.periodMs + event.at;
      if (at > fromMs && at <= toMs) out.push(event.text);
    }
  }
  return out;
}
