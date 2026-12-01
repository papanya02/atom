/** Ready-made projects. Layouts are generated so every part sits in real breadboard holes. */
import type { Project, Vec3 } from './types';
import { getDef } from './catalog';
import { createComponent, emptyProject } from './project';
import { BB_HEIGHT, colX, railColumns, ROW_Z } from './breadboard';
import { rotateVec } from './geometry';

class Builder {
  p: Project;
  private n = 0;
  constructor(name: string, private bbType: string, private bbId = 'bb1') { this.p = emptyProject(name); }
  private cols() { return getDef(this.bbType)!.breadboardColumns!; }
  put(id: string, type: string, label: string, position: Vec3, rotationY = 0, props: Record<string, string | number> = {}) {
    const c = createComponent(this.p, type, { id, label, props, rotationY, at: [position[0], position[2]], snap: false });
    c.position = position;
    this.p.components.push(c);
  }
  /** Put `pin` of a part into hole (col,row) of the breadboard. */
  seat(id: string, type: string, label: string, pin: string, col: number, row: string, rotationY = 0, props: Record<string, string | number> = {}) {
    const bb = this.p.components.find((c) => c.id === this.bbId)!;
    const d = getDef(type)!.pins.find((q) => q.id === pin)!;
    const o = rotateVec([d.x, 0, d.z], [0, rotationY, 0]);
    const f = (v: number) => Math.round(v * 1000) / 1000;
    this.put(id, type, label, [f(bb.position[0] + colX(col, this.cols()) - o[0]), BB_HEIGHT, f(bb.position[2] + ROW_Z[row] - o[2])], rotationY, props);
  }
  rail(name: string, col: number) {
    const cols = railColumns(this.cols());
    let best = 0;
    cols.forEach((c, i) => { if (Math.abs(c - col) < Math.abs(cols[best] - col)) best = i; });
    return `${name}${best + 1}`;
  }
  wire(a: string, ap: string, b: string, bp: string, color: string) {
    this.p.wires.push({ id: `w${++this.n}`, from: { component: a, pin: ap }, to: { component: b, pin: bp }, color });
  }
}

const RED = '#e5484d', BLACK = '#2b2f36', YELLOW = '#f5c518', GREEN = '#30a46c', BLUE = '#3b82f6', VIOLET = '#8b75f6', ORANGE = '#f76b15';

/** Arduino Uno on the left, half breadboard on the right. */
function unoBoard(name: string) {
  const b = new Builder(name, 'breadboard-half');
  b.put('uno', 'arduino-uno', 'Arduino Uno', [-62, 3, 0]);
  b.put('bb1', 'breadboard-half', 'Breadboard1', [48, 0, 0]);
  return b;
}

export interface Example { id: string; title: string; blurb: string; build: () => Project }

const BLINK = `// Blink an LED on pin 13 (through a resistor).
const int ledPin = 13;

void setup() {
  pinMode(ledPin, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  digitalWrite(ledPin, HIGH);
  Serial.println("LED on");
  delay(500);
  digitalWrite(ledPin, LOW);
  Serial.println("LED off");
  delay(500);
}
`;

export const EXAMPLES: Example[] = [
  {
    id: 'led-5v', title: 'LED on the 5 V pin (no code)', blurb: 'Press Run: the LED lights straight from the board’s power pin, through a 220 Ω resistor.',
    build() {
      const b = unoBoard('LED on 5 V');
      b.seat('r1', 'resistor-220', 'R1', '1', 10, 'c');
      b.seat('led1', 'led-red', 'LED1', 'A', 14, 'd');
      b.wire('uno', '5V', 'bb1', 'a10', RED);
      b.wire('uno', 'GND1', 'bb1', 'a15', BLACK);
      return b.p;
    },
  },
  {
    id: 'blink', title: 'Blink (Arduino code)', blurb: 'A sketch blinks an LED on D13 and prints to the serial monitor.',
    build() {
      const b = unoBoard('Blink');
      b.seat('r1', 'resistor-220', 'R1', '1', 10, 'c');
      b.seat('led1', 'led-green', 'LED1', 'A', 14, 'd');
      b.wire('uno', 'D13', 'bb1', 'a10', GREEN);
      b.wire('uno', 'GND3', 'bb1', 'a15', BLACK);
      b.p.code = BLINK;
      return b.p;
    },
  },
  {
    id: 'burn', title: 'Mistake: LED without resistor', blurb: 'Run it and watch the LED burn out and smoke. Add a resistor to fix it.',
    build() {
      const b = unoBoard('LED without resistor');
      b.seat('led1', 'led-red', 'LED1', 'A', 12, 'c');
      b.wire('uno', '5V', 'bb1', 'a12', RED);
      b.wire('uno', 'GND1', 'bb1', 'a13', BLACK);
      return b.p;
    },
  },
  {
    id: 'button', title: 'Button controls LED', blurb: 'INPUT_PULLUP button on D2 toggles an LED on D13. Click the button in 3D while running.',
    build() {
      const b = unoBoard('Button and LED');
      b.seat('r1', 'resistor-220', 'R1', '1', 10, 'c');
      b.seat('led1', 'led-blue', 'LED1', 'A', 14, 'd');
      b.seat('btn', 'button', 'Button1', 'A1', 22, 'e');
      b.wire('uno', 'D13', 'bb1', 'a10', BLUE);
      b.wire('uno', 'GND3', 'bb1', 'a15', BLACK);
      b.wire('uno', 'D2', 'bb1', 'a22', YELLOW);
      b.wire('uno', 'GND2', 'bb1', 'j24', BLACK);
      b.p.code = `// Button on D2 (to ground, internal pull-up) lights the LED on D13.
void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
}

void loop() {
  bool pressed = digitalRead(2) == LOW;
  digitalWrite(13, pressed ? HIGH : LOW);
}
`;
      return b.p;
    },
  },
  {
    id: 'dimmer', title: 'Potentiometer dimmer (PWM)', blurb: 'analogRead on A0 sets the LED brightness with analogWrite on D9. Drag the knob value in the inspector.',
    build() {
      const b = unoBoard('Potentiometer dimmer');
      b.seat('pot', 'potentiometer', 'Pot1', '1', 4, 'c', 0, { position: 60 });
      b.seat('r1', 'resistor-330', 'R1', '1', 14, 'c');
      b.seat('led1', 'led-red', 'LED1', 'A', 18, 'd');
      b.wire('uno', 'GND1', 'bb1', 'a4', BLACK);
      b.wire('uno', '5V', 'bb1', 'a8', RED);
      b.wire('uno', 'A0', 'bb1', 'a6', YELLOW);
      b.wire('uno', 'D9', 'bb1', 'a14', VIOLET);
      b.wire('uno', 'GND3', 'bb1', 'a19', BLACK);
      b.p.code = `// Pot on A0 dims the LED on D9.
void setup() {
  pinMode(9, OUTPUT);
  Serial.begin(9600);
}

void loop() {
  int raw = analogRead(A0);          // 0..1023
  analogWrite(9, raw / 4);           // 0..255
  Serial.println(raw);
  delay(200);
}
`;
      return b.p;
    },
  },
  {
    id: 'servo', title: 'Servo sweep', blurb: 'A Servo object sweeps an SG90 between 0° and 180° on D9.',
    build() {
      const b = unoBoard('Servo sweep');
      b.p.components = b.p.components.filter((c) => c.id !== 'bb1');
      b.put('servo', 'sg90', 'Servo1', [40, 0, 0], 90);
      b.wire('servo', 'GND', 'uno', 'GND2', BLACK);
      b.wire('servo', 'VCC', 'uno', '5V', RED);
      b.wire('servo', 'SIG', 'uno', 'D9', ORANGE);
      b.p.code = `Servo myservo;

void setup() {
  myservo.attach(9);
}

void loop() {
  for (int angle = 0; angle <= 180; angle += 5) {
    myservo.write(angle);
    delay(30);
  }
  for (int angle = 180; angle >= 0; angle -= 5) {
    myservo.write(angle);
    delay(30);
  }
}
`;
      return b.p;
    },
  },
  {
    id: 'traffic', title: 'Traffic light', blurb: 'Three LEDs on D10–D12 run a traffic-light sequence from an array.',
    build() {
      const b = unoBoard('Traffic light');
      const leds: [string, string, number, string][] = [['red', 'LED1', 8, 'D12'], ['yellow', 'LED2', 14, 'D11'], ['green', 'LED3', 20, 'D10']];
      leds.forEach(([color, label, col, pin], i) => {
        b.seat(`r${i + 1}`, 'resistor-220', `R${i + 1}`, '1', col, 'c');
        b.seat(`led${i + 1}`, `led-${color}`, label, 'A', col + 4, 'd');
        b.wire('uno', pin, 'bb1', `a${col}`, [RED, YELLOW, GREEN][i]);
        b.wire('uno', 'GND3', 'bb1', `a${col + 5}`, BLACK);
      });
      b.p.code = `int pins[] = {12, 11, 10};   // red, yellow, green

void setup() {
  for (int i = 0; i < 3; i++) pinMode(pins[i], OUTPUT);
}

void show(int which, int ms) {
  for (int i = 0; i < 3; i++) digitalWrite(pins[i], i == which);
  delay(ms);
}

void loop() {
  show(0, 2000);   // red
  show(2, 2000);   // green
  show(1, 700);    // yellow
}
`;
      return b.p;
    },
  },
];
