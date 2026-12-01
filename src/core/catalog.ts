import type { ComponentDef, PinDef, PinKind, PropDef } from './types';
import { BB_DEPTH, BB_HEIGHT, PITCH, breadboardGroups, breadboardPins } from './breadboard';

const pin = (id: string, name: string, kind: PinKind, x: number, z: number, y = 0.5, extra: Partial<PinDef> = {}): PinDef =>
  ({ id, name, kind, x, y, z, ...extra });

/* ───────────── Development boards ───────────── */

const mil = (v: number) => v * 0.0254;
/** Arduino Uno header coordinates from the board outline's lower-left corner, in mil. */
const uno = (id: string, name: string, kind: PinKind, xm: number, ym: number, extra: Partial<PinDef> = {}) =>
  pin(id, name, kind, mil(xm - 1350), mil(1050 - ym), 10.1, extra);

const unoPins: PinDef[] = [
  uno('NC', 'NC', 'nc', 1100, 100),
  uno('IOREF', 'IOREF', 'signal', 1200, 100),
  uno('RESET', 'RESET', 'signal', 1300, 100),
  uno('3V3', '3.3V', 'power', 1400, 100, { volts: 3.3 }),
  uno('5V', '5V', 'power', 1500, 100, { volts: 5 }),
  uno('GND1', 'GND', 'ground', 1600, 100),
  uno('GND2', 'GND', 'ground', 1700, 100),
  uno('VIN', 'VIN', 'signal', 1800, 100, { note: 'External supply input' }),
  ...[0, 1, 2, 3, 4, 5].map((i) => uno(`A${i}`, `A${i}`, 'analog', 2000 + i * 100, 100, i >= 4 ? { note: i === 4 ? 'Also SDA' : 'Also SCL' } : {})),
  ...[0, 1, 2, 3, 4, 5, 6, 7].map((i) => uno(`D${i}`, i === 0 ? 'D0 / RX' : i === 1 ? 'D1 / TX' : `D${i}`, 'gpio', 2500 - i * 100, 2000)),
  ...[8, 9, 10, 11, 12, 13].map((n) => uno(`D${n}`, `D${n}`, 'gpio', 1640 - (n - 8) * 100, 2000)),
  uno('GND3', 'GND', 'ground', 1040, 2000),
  uno('AREF', 'AREF', 'signal', 940, 2000),
  uno('SDA', 'SDA', 'signal', 840, 2000, { note: 'Wired to A4' }),
  uno('SCL', 'SCL', 'signal', 740, 2000, { note: 'Wired to A5' }),
];

type Row = [string, string, PinKind, number?];
const dual = (left: Row[], right: Row[], spacing: number, y: number): PinDef[] => {
  const half = ((left.length - 1) * PITCH) / 2;
  const side = (rows: Row[], x: number) =>
    rows.map(([id, name, kind, volts], i) => pin(id, name, kind, x, i * PITCH - half, y, volts ? { volts } : {}));
  return [...side(left, -spacing / 2), ...side(right, spacing / 2)];
};
const g = (n: number): Row => [`D${n}`, `GPIO${n}`, 'gpio'];

const esp32Pins = dual(
  [['EN', 'EN', 'signal'], ['VP', 'GPIO36 / VP (input only)', 'analog'], ['VN', 'GPIO39 / VN (input only)', 'analog'],
    ['D34', 'GPIO34 (input only)', 'analog'], ['D35', 'GPIO35 (input only)', 'analog'], g(32), g(33), g(25), g(26), g(27), g(14), g(12), g(13),
    ['GND1', 'GND', 'ground'], ['VIN', 'VIN (5V from USB)', 'power', 5]],
  [g(23), g(22), ['TX0', 'GPIO1 / TX0', 'gpio'], ['RX0', 'GPIO3 / RX0', 'gpio'], g(21), g(19), g(18), g(5),
    ['RX2', 'GPIO16 / RX2', 'gpio'], ['TX2', 'GPIO17 / TX2', 'gpio'], g(4), g(2), g(15), ['GND2', 'GND', 'ground'], ['3V3', '3V3', 'power', 3.3]],
  25.4, 4.4,
);
// The DOIT 30-pin silkscreen order on the right side is …D5, TX2 (17), RX2 (16), D4…
{
  const a = esp32Pins.find((p) => p.id === 'RX2')!;
  const b = esp32Pins.find((p) => p.id === 'TX2')!;
  [a.z, b.z] = [b.z, a.z];
}

const gp = (n: number): Row => [`GP${n}`, `GP${n}`, 'gpio'];
const picoPins = dual(
  [gp(0), gp(1), ['GND1', 'GND', 'ground'], gp(2), gp(3), gp(4), gp(5), ['GND2', 'GND', 'ground'], gp(6), gp(7), gp(8), gp(9),
    ['GND3', 'GND', 'ground'], gp(10), gp(11), gp(12), gp(13), ['GND4', 'GND', 'ground'], gp(14), gp(15)],
  [['VBUS', 'VBUS (5V)', 'power', 5], ['VSYS', 'VSYS', 'signal'], ['GND8', 'GND', 'ground'], ['3V3EN', '3V3_EN', 'signal'],
    ['3V3', '3V3 OUT', 'power', 3.3], ['VREF', 'ADC_VREF', 'signal'], ['GP28', 'GP28 / ADC2', 'gpio'], ['AGND', 'AGND', 'ground'],
    ['GP27', 'GP27 / ADC1', 'gpio'], ['GP26', 'GP26 / ADC0', 'gpio'], ['RUN', 'RUN', 'signal'], gp(22), ['GND7', 'GND', 'ground'],
    gp(21), gp(20), gp(19), gp(18), ['GND6', 'GND', 'ground'], gp(17), gp(16)],
  17.78, 3.8,
);

const grounds = (pins: PinDef[]) => pins.filter((p) => p.kind === 'ground').map((p) => p.id);

/* ───────────── Property definitions ───────────── */

export const LED_COLORS: Record<string, string> = { red: '#ff3b30', green: '#2fe36d', blue: '#2f7bff', yellow: '#ffd21f', white: '#f4f6ff' };

const resistanceProp = (def: number): PropDef => ({
  key: 'resistance', label: 'Resistance', type: 'select', default: def,
  options: [100, 220, 330, 470, 1000, 2200, 4700, 10000, 47000, 100000].map((v) => ({ value: v, label: formatOhms(v) })),
});

export function formatOhms(v: number) {
  return v >= 1000 ? `${+(v / 1000).toFixed(2)} kΩ` : `${v} Ω`;
}

const led = (color: 'red' | 'green' | 'blue' | 'yellow'): ComponentDef => ({
  type: `led-${color}`, name: `${color[0].toUpperCase()}${color.slice(1)} LED 5 mm`, category: 'Basic',
  description: `Through-hole ${color} indicator LED. Needs a series resistor.`,
  size: { w: 5.8, d: 5.8, h: 11 }, seats: true, restY: 3.5,
  pins: [pin('A', 'Anode (+)', 'passive', -PITCH / 2, 0, 0.4), pin('K', 'Cathode (−)', 'passive', PITCH / 2, 0, 0.4)],
  specs: [['Package', 'T-1¾ (5 mm)'], ['Typical forward voltage', color === 'red' ? '≈ 1.8–2.2 V' : '≈ 2.8–3.3 V']],
});

const resistor = (ohms: number, key: string): ComponentDef => ({
  type: `resistor-${key}`, name: `Resistor ${formatOhms(ohms)}`, category: 'Basic',
  description: 'Axial ¼ W resistor with four-band colour code.',
  size: { w: 12.4, d: 2.5, h: 5 }, seats: true, restY: 3,
  pins: [pin('1', 'Lead 1', 'passive', -2 * PITCH, 0, 0.4), pin('2', 'Lead 2', 'passive', 2 * PITCH, 0, 0.4)],
  props: [resistanceProp(ohms)], specs: [['Package', 'Axial, 10.16 mm lead pitch'], ['Power rating', '¼ W typical']], keywords: `${ohms} ohm`,
});

const header = (ids: [string, string, PinKind][], z = 0, y = 0.5) =>
  ids.map(([id, name, kind], i) => pin(id, name, kind, (i - (ids.length - 1) / 2) * PITCH, z, y));

const breadboard = (type: string, name: string, columns: number, width: number): ComponentDef => ({
  type, name, category: 'Infrastructure', description: `${columns} columns, two power rails per side, 2.54 mm grid.`,
  size: { w: width, d: BB_DEPTH, h: BB_HEIGHT }, restY: 0,
  pins: breadboardPins(columns), internal: breadboardGroups(columns), breadboardColumns: columns,
  specs: [['Tie points', columns >= 60 ? '830' : '400'], ['Grid', '2.54 mm'], ['Strips', '5 holes per column half']],
});

export const CATALOG: ComponentDef[] = [
  {
    type: 'arduino-uno', name: 'Arduino Uno R3', manufacturer: 'Arduino', category: 'Boards', isBoard: true, logic: 5,
    description: 'ATmega328P development board with 14 digital I/O and 6 analog inputs.',
    size: { w: 68.6, d: 53.4, h: 12 }, restY: 3, pins: unoPins, internal: [grounds(unoPins), ['A4', 'SDA'], ['A5', 'SCL']],
    specs: [['Controller', 'ATmega328P'], ['Operating voltage', '5 V'], ['Digital I/O', '14 (6 PWM)'], ['Analog inputs', '6'], ['Clock', '16 MHz'], ['Flash', '32 KB']],
    datasheet: 'https://docs.arduino.cc/resources/datasheets/A000066-datasheet.pdf', keywords: 'avr atmega',
  },
  {
    type: 'esp32-devkit', name: 'ESP32 DevKit V1', manufacturer: 'DOIT / Espressif module', category: 'Boards', isBoard: true, logic: 3.3,
    description: '30-pin ESP32-WROOM-32 board with Wi-Fi and Bluetooth.',
    size: { w: 28.2, d: 51.5, h: 8 }, seats: true, restY: 6, pins: esp32Pins, internal: [grounds(esp32Pins)],
    specs: [['Controller', 'ESP32-WROOM-32 (Xtensa LX6, dual core)'], ['Logic voltage', '3.3 V'], ['Header pins', '30'], ['Wireless', 'Wi-Fi 4, Bluetooth 4.2'], ['Note', 'Clone boards vary in width and pin order']],
    datasheet: 'https://www.espressif.com/sites/default/files/documentation/esp32-wroom-32_datasheet_en.pdf', keywords: 'wifi bluetooth espressif',
  },
  {
    type: 'pi-pico', name: 'Raspberry Pi Pico', manufacturer: 'Raspberry Pi', category: 'Boards', isBoard: true, logic: 3.3,
    description: 'RP2040 microcontroller board, 40 pins at 2.54 mm.',
    size: { w: 21, d: 51, h: 4 }, seats: true, restY: 6, pins: picoPins, internal: [grounds(picoPins)],
    specs: [['Controller', 'RP2040 (dual Cortex-M0+)'], ['Logic voltage', '3.3 V'], ['GPIO', '26 on headers'], ['Flash', '2 MB']],
    datasheet: 'https://datasheets.raspberrypi.com/pico/pico-datasheet.pdf', keywords: 'rp2040',
  },

  led('red'), led('green'), led('blue'), led('yellow'),
  {
    type: 'led-rgb', name: 'RGB LED (common cathode)', category: 'Basic', description: 'Three LEDs in one 5 mm package.',
    size: { w: 8, d: 5.8, h: 11 }, seats: true, restY: 3.5,
    pins: header([['R', 'Red anode', 'passive'], ['K', 'Common cathode', 'passive'], ['G', 'Green anode', 'passive'], ['B', 'Blue anode', 'passive']], 0, 0.4),
    specs: [['Package', '5 mm, 4 leads'], ['Type', 'Common cathode']],
  },
  resistor(220, '220'), resistor(330, '330'), resistor(1000, '1k'), resistor(10000, '10k'),
  {
    type: 'capacitor', name: 'Electrolytic capacitor', category: 'Basic', description: 'Polarised radial capacitor.',
    size: { w: 6.3, d: 6.3, h: 12 }, seats: true, restY: 3.5,
    pins: [pin('P', 'Positive', 'passive', -PITCH / 2, 0, 0.4), pin('N', 'Negative', 'passive', PITCH / 2, 0, 0.4)],
    props: [{ key: 'capacitance', label: 'Capacitance', type: 'select', default: 100, options: [1, 10, 47, 100, 220, 470, 1000].map((v) => ({ value: v, label: `${v} µF` })) }],
    specs: [['Package', 'Radial, shown with 2.54 mm lead spacing']],
  },
  {
    type: 'button', name: 'Push button 6 mm', category: 'Basic', description: 'Momentary tactile switch. Straddles the centre channel.',
    size: { w: 6.5, d: 6.5, h: 7.5 }, seats: true, restY: 3.5,
    pins: [pin('A1', 'A1', 'passive', -PITCH, 1.5 * PITCH, 0.5), pin('A2', 'A2', 'passive', -PITCH, -1.5 * PITCH, 0.5),
      pin('B1', 'B1', 'passive', PITCH, 1.5 * PITCH, 0.5), pin('B2', 'B2', 'passive', PITCH, -1.5 * PITCH, 0.5)],
    internal: [['A1', 'A2'], ['B1', 'B2']], specs: [['Contacts', 'SPST momentary; A-side to B-side when pressed']],
  },
  {
    type: 'potentiometer', name: 'Potentiometer', category: 'Basic', description: 'Rotary trimmer with a wiper output.',
    size: { w: 9.5, d: 9.5, h: 12 }, seats: true, restY: 3.5,
    pins: [pin('1', 'End 1', 'passive', -2 * PITCH, 0, 0.4), pin('W', 'Wiper', 'passive', 0, PITCH, 0.4), pin('3', 'End 2', 'passive', 2 * PITCH, 0, 0.4)],
    props: [resistanceProp(10000), { key: 'position', label: 'Knob position', type: 'range', min: 0, max: 100, step: 1, unit: '%', default: 50 }],
  },

  {
    type: 'oled-096', name: 'OLED 0.96" I²C', category: 'Displays', description: '128×64 SSD1306 display module.',
    size: { w: 27.3, d: 27.8, h: 7 }, seats: true, restY: 3.5,
    pins: header([['GND', 'GND', 'ground'], ['VCC', 'VCC', 'passive'], ['SCL', 'SCL', 'signal'], ['SDA', 'SDA', 'signal']], 0, 6.2),
    props: [{ key: 'text', label: 'Preview text', type: 'text', default: 'ATOM Studio' }],
    specs: [['Driver', 'SSD1306'], ['Resolution', '128 × 64'], ['Interface', 'I²C'], ['Note', 'Check your module: VCC/GND order varies']],
    datasheet: 'https://cdn-shop.adafruit.com/datasheets/SSD1306.pdf', keywords: 'ssd1306 screen',
  },
  {
    type: 'lcd-1602', name: 'LCD 1602 (I²C)', category: 'Displays', description: '16×2 character display with I²C backpack.',
    size: { w: 80, d: 36, h: 12 }, restY: 3,
    pins: [0, 1, 2, 3].map((i) => { const [id, k] = ([['GND', 'ground'], ['VCC', 'passive'], ['SDA', 'signal'], ['SCL', 'signal']] as [string, PinKind][])[i]; return pin(id, id, k, -37.5, (i - 1.5) * PITCH, 4); }),
    props: [{ key: 'text', label: 'Preview text', type: 'text', default: 'Hello, ATOM' }],
    specs: [['Controller', 'HD44780 compatible'], ['Backpack', 'PCF8574 I²C'], ['Supply', '5 V typical']], keywords: 'screen hd44780',
  },

  {
    type: 'dht22', name: 'DHT22 sensor', manufacturer: 'Aosong', category: 'Sensors & actuators', description: 'Digital temperature and humidity sensor.',
    size: { w: 15.1, d: 7.7, h: 25 }, seats: true, restY: 3.5,
    pins: header([['VCC', 'VCC', 'passive'], ['DATA', 'DATA', 'signal'], ['NC', 'NC', 'nc'], ['GND', 'GND', 'ground']], 0, 0.4),
    specs: [['Supply', '3.3–6 V'], ['Interface', 'Single-wire digital']],
    datasheet: 'https://www.sparkfun.com/datasheets/Sensors/Temperature/DHT22.pdf', keywords: 'temperature humidity',
  },
  {
    type: 'hc-sr04', name: 'HC-SR04 ultrasonic', category: 'Sensors & actuators', description: 'Ultrasonic distance sensor module.',
    size: { w: 45, d: 16, h: 23 }, seats: true, restY: 3.5,
    pins: header([['VCC', 'VCC', 'passive'], ['TRIG', 'TRIG', 'signal'], ['ECHO', 'ECHO', 'signal'], ['GND', 'GND', 'ground']], 0, 0.5),
    specs: [['Supply', '5 V'], ['Warning', 'ECHO is a 5 V signal; level-shift for 3.3 V boards']], keywords: 'distance',
  },
  {
    type: 'sg90', name: 'SG90 micro servo', manufacturer: 'TowerPro', category: 'Sensors & actuators', description: '9 g hobby servo with three-wire lead.',
    size: { w: 32.5, d: 12.2, h: 30 }, restY: 0,
    pins: [pin('GND', 'GND (brown)', 'ground', -PITCH, 18, 4), pin('VCC', 'VCC (red)', 'passive', 0, 18, 4), pin('SIG', 'Signal (orange)', 'signal', PITCH, 18, 4)],
    props: [{ key: 'angle', label: 'Horn angle (visual)', type: 'range', min: 0, max: 180, step: 1, unit: '°', default: 90 }],
    specs: [['Supply', '4.8–6 V'], ['Travel', '≈ 180°']], keywords: 'motor',
  },
  {
    type: 'buzzer', name: 'Active buzzer 12 mm', category: 'Sensors & actuators', description: 'Self-oscillating piezo buzzer.',
    size: { w: 12, d: 12, h: 9.5 }, seats: true, restY: 3.5,
    pins: [pin('P', 'Positive (+)', 'passive', -1.5 * PITCH, 0, 0.4), pin('N', 'Negative (−)', 'passive', 1.5 * PITCH, 0, 0.4)],
  },

  breadboard('breadboard-full', 'Breadboard (full)', 63, 165.1),
  breadboard('breadboard-half', 'Breadboard (half)', 30, 82),
  {
    type: 'power-module', name: 'Breadboard power module', category: 'Infrastructure', description: 'Feeds both breadboard rail pairs (MB102 style).',
    size: { w: 32, d: 53, h: 14 }, seats: true, restY: 3.5,
    pins: [
      pin('TP', 'Top + output', 'power', 0, -22.86, 3, { volts: 5 }), pin('TN', 'Top GND', 'ground', 0, -20.32, 3),
      pin('BP', 'Bottom + output', 'power', 0, 20.32, 3, { volts: 3.3 }), pin('BN', 'Bottom GND', 'ground', 0, 22.86, 3),
    ],
    internal: [['TN', 'BN']],
    props: [
      { key: 'topVolts', label: 'Top rail', type: 'select', default: 5, options: [{ value: 5, label: '5 V' }, { value: 3.3, label: '3.3 V' }] },
      { key: 'bottomVolts', label: 'Bottom rail', type: 'select', default: 3.3, options: [{ value: 5, label: '5 V' }, { value: 3.3, label: '3.3 V' }] },
    ],
    keywords: 'supply mb102',
  },
  {
    type: 'pin-header', name: 'Pin header 1×4', category: 'Infrastructure', description: 'Straight 2.54 mm male header.',
    size: { w: 10.16, d: 2.5, h: 9 }, seats: true, restY: 3,
    pins: header([['1', 'Pin 1', 'passive'], ['2', 'Pin 2', 'passive'], ['3', 'Pin 3', 'passive'], ['4', 'Pin 4', 'passive']], 0, 7),
    keywords: 'connector',
  },
  {
    type: 'screw-terminal', name: 'Screw terminal 2-way', category: 'Infrastructure', description: '5.08 mm pitch wire-to-board connector.',
    size: { w: 10.2, d: 7.6, h: 10 }, seats: true, restY: 3.5,
    pins: [pin('1', 'Terminal 1', 'passive', -PITCH, 0, 6), pin('2', 'Terminal 2', 'passive', PITCH, 0, 6)], keywords: 'connector',
  },
];

const byType = new Map(CATALOG.map((d) => [d.type, d]));
export const getDef = (type: string): ComponentDef | undefined => byType.get(type);
export const CATEGORIES = ['Boards', 'Basic', 'Displays', 'Sensors & actuators', 'Infrastructure'] as const;
export const defaultProps = (def: ComponentDef) => Object.fromEntries((def.props ?? []).map((p) => [p.key, p.default]));
export const BREADBOARD_TOP = BB_HEIGHT;
