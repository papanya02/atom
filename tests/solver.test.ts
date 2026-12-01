import { test } from 'node:test';
import assert from 'node:assert/strict';
import { EXAMPLES } from '../src/core/examples';
import { solve, checkCircuit } from '../src/core/electrical';
import { connectivity } from '../src/core/nets';
import { translateSketch } from '../src/core/sketch';
import { parseProject } from '../src/core/project';
import { sampleProject } from '../src/core/sample';

const ex = (id: string) => EXAMPLES.find((e) => e.id === id)!.build();
const run = (p: ReturnType<typeof ex>, drives = {}, dead: string[] = [], pressed: string[] = []) => solve(p, { drives, pressed, dead: new Set(dead) });

test('every example is a valid project', () => {
  for (const e of EXAMPLES) assert.doesNotThrow(() => parseProject(JSON.parse(JSON.stringify(e.build()))), e.id);
});

test('LED + 220 ohm from 5V lights normally without code', () => {
  const r = run(ex('led-5v'));
  const i = r.brightness.led1.on;
  assert.ok(i > 0.6 && i < 1.4, `brightness ${i}`);
  assert.equal(r.stress.filter((s) => s.ratio > 1).length, 0);
});

test('LED straight on 5V burns', () => {
  const r = run(ex('burn'));
  const s = r.stress.find((x) => x.id === 'led1')!;
  assert.ok(s && s.ratio > 3, JSON.stringify(r.stress));
  const after = run(ex('burn'), {}, ['led1']);
  assert.equal(after.brightness.led1?.on ?? 0, 0);
});

test('LED does not light when ground is missing', () => {
  const p = ex('led-5v');
  p.wires = p.wires.filter((w) => w.from.pin !== 'GND1');
  assert.equal(run(p).brightness.led1?.on ?? 0, 0);
});

test('LED reversed does not light', () => {
  const p = ex('led-5v');
  const led = p.components.find((c) => c.id === 'led1')!;
  led.position = [led.position[0], led.position[1], led.position[2]];
  p.wires = p.wires.map((w) => (w.to.pin === 'a15' ? { ...w, to: { ...w.to, pin: 'a14' } } : w)); // ground on anode column
  p.wires = p.wires.map((w) => (w.to.pin === 'a10' ? { ...w, to: { ...w.to, pin: 'a15' } } : w)); // 5V on cathode column
  assert.equal(run(p).brightness.led1?.on ?? 0, 0);
});

test('GPIO HIGH through resistor lights, LOW does not', () => {
  const p = ex('blink');
  const hi = run(p, { 'uno:D13': { mode: 'out', level: 1 } });
  const lo = run(p, { 'uno:D13': { mode: 'out', level: 0 } });
  assert.ok(hi.brightness.led1.on > 0.3);
  assert.equal(lo.brightness.led1.on, 0);
  assert.equal(hi.stress.filter((s) => s.ratio > 1).length, 0);
});

test('PWM duty scales brightness', () => {
  const p = ex('blink');
  const half = run(p, { 'uno:D13': { mode: 'out', level: 0.5 } }).brightness.led1.on;
  const full = run(p, { 'uno:D13': { mode: 'out', level: 1 } }).brightness.led1.on;
  assert.ok(Math.abs(half / full - 0.5) < 0.1, `${half} ${full}`);
});

test('button pulls pin low when pressed (pull-up)', () => {
  const p = ex('button');
  const d = { 'uno:D2': { mode: 'pullup' as const, level: 0 } };
  const open = run(p, d);
  const closed = run(p, d, [], ['btn']);
  assert.ok(open.volt['uno:D2'] > 4, `open ${open.volt['uno:D2']}`);
  assert.ok(closed.volt['uno:D2'] < 0.5, `closed ${closed.volt['uno:D2']}`);
});

test('potentiometer sets A0 voltage', () => {
  const p = ex('dimmer');
  const v = run(p, { 'uno:A0': { mode: 'in', level: 0 } }).volt['uno:A0'];
  assert.ok(v > 2.8 && v < 3.3, `pot at 60% gave ${v}`);
});

test('servo is powered from 5V', () => {
  const r = run(ex('servo'));
  assert.equal(r.powered.servo, true);
  const p = ex('servo');
  p.wires = p.wires.map((w) => (w.from.pin === 'VCC' ? { ...w, to: { ...w.to, pin: 'GND2' } } : w));
  assert.equal(run(p).powered.servo, false);
});

test('shorting 5V to GND stresses the board', () => {
  const p = ex('led-5v');
  p.wires.push({ id: 'short', from: { component: 'uno', pin: '5V' }, to: { component: 'uno', pin: 'GND1' }, color: '#fff' });
  const s = run(p).stress.find((x) => x.id === 'uno')!;
  assert.ok(s && s.ratio > 3, JSON.stringify(s));
});

test('5V on an ESP32 pin is flagged', () => {
  const p = sampleProject();
  p.components.push({ id: 'uno', type: 'arduino-uno', label: 'Uno', position: [0, 3, 90], rotation: [0, 0, 0], props: {} });
  p.wires.push({ id: 'x', from: { component: 'uno', pin: '5V' }, to: { component: 'esp', pin: 'D5' }, color: '#fff' });
  assert.ok(checkCircuit(p).some((i) => /3\.3 V/.test(i.message)));
});

test('sample project: ESP32 pins land in the expected breadboard strips', () => {
  const p = sampleProject();
  const c = connectivity(p);
  const net = (k: string) => c.netOf.get(k);
  assert.ok(net('esp:D2') && net('esp:D2') === net('r1:1'), 'D2 should reach R1');
  assert.ok(net('esp:D4') && net('esp:D4') === net('btn:A1'), 'D4 should reach the button');
});

test('sketch translation', () => {
  const t = translateSketch(`#define LED 13\nint pins[] = {1,2};\nunsigned long t0 = 0;\nvoid blink(int n) { delay(n); }\nvoid loop() { blink(5); Serial.println("delay(1)"); }`);
  assert.ok(!t.error);
  assert.match(t.js, /const LED = 13;/);
  assert.match(t.js, /let pins = \[1,2\]/);
  assert.match(t.js, /let t0 = 0/);
  assert.match(t.js, /async function blink\(n\)/);
  assert.match(t.js, /await blink\(5\)/);
  assert.match(t.js, /"delay\(1\)"/);
  assert.doesNotMatch(t.js, /await delay\(1\)/);
});
