import assert from 'node:assert/strict';
import { sampleProject } from '../src/core/sample';
import { compileSketch, evaluateSketch } from '../src/core/firmware';
import { simulateCircuit } from '../src/core/physics';

const project = sampleProject();
const sketch = project.programs?.esp;
assert.ok(sketch, 'Sample project should include an ESP32 sketch');

const compiled = compileSketch(sketch, project, 'esp');
assert.equal(compiled.ok, true, 'Default ESP32 sketch should compile in ATOM');
if (!compiled.ok) throw new Error(compiled.error);

const atStart = evaluateSketch(compiled.plan, 0).gpio['esp:D2'];
const afterHalfSecond = evaluateSketch(compiled.plan, 500).gpio['esp:D2'];
const afterOneSecond = evaluateSketch(compiled.plan, 1000).gpio['esp:D2'];
assert.equal(atStart, true, 'GPIO2 should start HIGH');
assert.equal(afterHalfSecond, false, 'GPIO2 should switch LOW after 500 ms');
assert.equal(afterOneSecond, true, 'GPIO2 should switch HIGH at the next cycle');

const powered = simulateCircuit(project, { gpio: evaluateSketch(compiled.plan, 0).gpio, pressed: [] });
assert.ok(powered.lit.led1, 'The sample LED should light through its 220 ohm resistor');
assert.ok(powered.currents.led1 > 0 && powered.currents.led1 < 25, 'The sample LED current should stay below 25 mA');
assert.equal(powered.burnt.led1, undefined, 'The protected sample LED should not burn');

const direct = structuredClone(project);
direct.components = direct.components.filter((component) => component.id !== 'r1');
direct.wires = direct.wires.filter((wire) => wire.id !== 'w3');
direct.wires.push({
  id: 'w-direct',
  from: { component: 'bb1', pin: 'a3' },
  to: { component: 'bb1', pin: 'a27' },
  color: '#e5484d',
});
const directPower = simulateCircuit(direct, { gpio: {}, pressed: [] });
assert.ok(directPower.lit.led1, 'A LED connected directly to 3.3 V should still glow in the model');
assert.ok(directPower.warnings.some((warning) => warning.message.includes('25 mA')), 'Direct LED power should raise a current warning');
assert.equal(directPower.burnt.led1, undefined, 'A 3.3 V direct LED should not be instantly marked burnt');

const shorted = structuredClone(project);
shorted.wires.push({
  id: 'w-short',
  from: { component: 'bb1', pin: 'a3' },
  to: { component: 'bb1', pin: 'a4' },
  color: '#ff6b74',
});
const shortResult = simulateCircuit(shorted, { gpio: {}, pressed: [] });
assert.ok(shortResult.burnt.esp, 'A direct 3.3 V-to-GND short should damage the board model');

console.log('Simulator smoke test passed: ESP32 blink timing, protected LED current, direct 3.3 V LED, and short-circuit damage.');
