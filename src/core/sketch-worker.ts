/// <reference lib="webworker" />
/** Runs a sketch in an isolated worker. It can only talk to the page through the messages below. */
import { translateSketch } from './sketch';

type In =
  | { t: 'start'; code: string; analog: number[]; builtin: number; adcMax: number }
  | { t: 'inputs'; d: Record<number, number>; a: Record<number, number> };

const post = (m: unknown) => (self as unknown as Worker).postMessage(m);
let inputs = { d: {} as Record<number, number>, a: {} as Record<number, number> };
let alive = false;
const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, Math.max(0, ms)));

self.onmessage = (e: MessageEvent<In>) => {
  const m = e.data;
  if (m.t === 'inputs') { inputs = { d: m.d, a: m.a }; return; }
  if (m.t === 'start' && !alive) { alive = true; void run(m); }
};

async function run(m: Extract<In, { t: 'start' }>) {
  const t0 = performance.now();
  const last = new Map<string, string>();
  const send = (key: string, msg: Record<string, unknown>) => {
    const s = JSON.stringify(msg);
    if (last.get(key) !== s) { last.set(key, s); post(msg); }
  };
  const text = (v: unknown) => (typeof v === 'number' ? (Number.isInteger(v) ? String(v) : String(Math.round(v * 1e4) / 1e4)) : String(v));
  const pinNum = (p: unknown) => Math.trunc(Number(p));
  let lineBuf = '';
  const serial = (s: string, nl: boolean) => {
    lineBuf += s;
    if (nl) { post({ t: 'serial', text: lineBuf }); lineBuf = ''; }
  };
  const lcdLines: string[] = [];
  const screen = (who: 'oled' | 'lcd') => {
    let buf = '';
    const push = () => post({ t: 'text', who, text: buf });
    return {
      begin() {}, init() {}, backlight() {}, setCursor() {}, display() {},
      clear() { buf = ''; push(); },
      print(v: unknown) { buf += text(v); push(); },
      println(v?: unknown) { buf += (v === undefined ? '' : text(v)) + '\n'; push(); },
    };
  };
  class Servo {
    pin = -1;
    attach(p: number) { this.pin = pinNum(p); }
    detach() { this.pin = -1; }
    write(a: number) { if (this.pin >= 0) send(`servo${this.pin}`, { t: 'servo', pin: this.pin, angle: Math.min(180, Math.max(0, Number(a))) }); }
    read() { return 90; }
  }
  const api: Record<string, unknown> = {
    HIGH: 1, LOW: 0, INPUT: 0, OUTPUT: 1, INPUT_PULLUP: 2, LED_BUILTIN: m.builtin, PI: Math.PI, HEX: 16, DEC: 10, BIN: 2,
    pinMode: (p: number, mode: number) => send(`m${pinNum(p)}`, { t: 'pin', pin: pinNum(p), mode: mode === 1 ? 'out' : mode === 2 ? 'pullup' : 'in', level: 0 }),
    digitalWrite: (p: number, v: number) => send(`d${pinNum(p)}`, { t: 'pin', pin: pinNum(p), mode: 'out', level: v ? 1 : 0 }),
    analogWrite: (p: number, v: number) => send(`d${pinNum(p)}`, { t: 'pin', pin: pinNum(p), mode: 'out', level: Math.min(1, Math.max(0, Number(v) / 255)) }),
    digitalRead: (p: number) => inputs.d[pinNum(p)] ?? 0,
    analogRead: (p: number) => inputs.a[pinNum(p)] ?? 0,
    tone: (p: number, f: number) => send(`d${pinNum(p)}`, { t: 'pin', pin: pinNum(p), mode: 'out', level: Number(f) > 0 ? 0.5 : 0 }),
    noTone: (p: number) => send(`d${pinNum(p)}`, { t: 'pin', pin: pinNum(p), mode: 'out', level: 0 }),
    delay: (ms: number) => sleep(Number(ms)),
    delayMicroseconds: (us: number) => sleep(Number(us) / 1000),
    millis: () => Math.floor(performance.now() - t0),
    micros: () => Math.floor((performance.now() - t0) * 1000),
    random: (a: number, b?: number) => (b === undefined ? Math.floor(Math.random() * a) : a + Math.floor(Math.random() * (b - a))),
    randomSeed: () => {}, F: (s: string) => s,
    map: (x: number, a: number, b: number, c: number, d: number) => ((x - a) * (d - c)) / (b - a) + c,
    constrain: (x: number, a: number, b: number) => Math.min(b, Math.max(a, x)),
    min: Math.min, max: Math.max, abs: Math.abs, pow: Math.pow, sqrt: Math.sqrt, sq: (x: number) => x * x, int: Math.trunc,
    Serial: {
      begin() {}, flush() {}, available: () => 0, read: () => -1,
      print: (v: unknown, base?: number) => serial(typeof v === 'number' && base ? v.toString(base).toUpperCase() : text(v), false),
      println: (v?: unknown, base?: number) => serial(v === undefined ? '' : typeof v === 'number' && base ? v.toString(base).toUpperCase() : text(v), true),
    },
    Servo, oled: screen('oled'), lcd: screen('lcd'),
  };
  m.analog.forEach((p, i) => { api[`A${i}`] = p; });
  api.analogReadResolution = () => {};

  const tr = translateSketch(m.code);
  if (tr.error) { post({ t: 'error', message: tr.error }); return; }
  let program: { setup?: () => Promise<void>; loop?: () => Promise<void> };
  const names = Object.keys(api);
  try {
    const body = `"use strict";\n${tr.js}\n;return { setup: typeof setup === 'function' ? setup : null, loop: typeof loop === 'function' ? loop : null };`;
    program = new Function(...names, body)(...names.map((n) => api[n]));
  } catch (e) {
    post({ t: 'error', message: (e as Error).message });
    return;
  }
  try {
    post({ t: 'started' });
    if (program.setup) await program.setup();
    if (!program.loop) { post({ t: 'error', message: 'No loop() function found.' }); return; }
    for (;;) { await program.loop(); await sleep(0); }
  } catch (e) {
    post({ t: 'error', message: (e as Error).message });
  }
}
