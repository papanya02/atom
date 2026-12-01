import React, { useRef } from 'react';
import { LuPlay, LuSquare } from 'react-icons/lu';
import * as store from '../core/store';
import * as runtime from '../core/runtime';
import { BOARD_SPEC } from '../core/electrical';
import { useStore } from './common';
import { Serial } from './Console';

const TEMPLATES: Record<string, string> = {
  Blink: `const int ledPin = 13;

void setup() {
  pinMode(ledPin, OUTPUT);
}

void loop() {
  digitalWrite(ledPin, HIGH);
  delay(500);
  digitalWrite(ledPin, LOW);
  delay(500);
}
`,
  'Button + LED': `void setup() {
  pinMode(2, INPUT_PULLUP);
  pinMode(13, OUTPUT);
}

void loop() {
  digitalWrite(13, digitalRead(2) == LOW);
}
`,
  'PWM fade': `int level = 0;
int step = 5;

void setup() {
  pinMode(9, OUTPUT);
}

void loop() {
  analogWrite(9, level);
  level += step;
  if (level <= 0 || level >= 255) step = -step;
  delay(20);
}
`,
  'Serial + OLED': `void setup() {
  Serial.begin(9600);
  oled.println("Hello ATOM");
}

void loop() {
  Serial.println(millis());
  delay(1000);
}
`,
};

export function CodePanel({ compact }: { compact?: boolean }) {
  const s = useStore();
  const sim = runtime.useSim();
  const gutter = useRef<HTMLDivElement>(null);
  const code = s.project.code ?? '';
  const board = s.project.components.find((c) => BOARD_SPEC[c.type]);
  const lines = Math.max(1, code.split('\n').length);

  return (
    <div className={`code-panel ${compact ? 'compact' : ''}`}>
      <div className="code-bar">
        <span className="mono board">{board ? `Runs on ${board.label}` : 'Add a board to run code'}</span>
        <select aria-label="Insert template" value="" onChange={(e) => { const t = TEMPLATES[e.target.value]; if (t && (!code.trim() || confirm('Replace the current sketch with this template?'))) store.setCode(t); }}>
          <option value="" disabled>Templates…</option>
          {Object.keys(TEMPLATES).map((k) => <option key={k}>{k}</option>)}
        </select>
        <button className={`run-small ${s.running ? 'on' : ''}`} onClick={() => runtime.toggle()}>{s.running ? <LuSquare /> : <LuPlay />}{s.running ? 'Stop' : 'Run'}</button>
      </div>
      <div className="editor">
        <div className="gutter mono" ref={gutter} aria-hidden="true">{Array.from({ length: lines }, (_, i) => <div key={i}>{i + 1}</div>)}</div>
        <textarea className="mono" aria-label="Sketch code" spellCheck={false} autoCapitalize="off" autoCorrect="off" value={code}
          placeholder={'// Write an Arduino-style sketch (or JavaScript) here.\n// Then press Run.\nvoid setup() {\n  pinMode(13, OUTPUT);\n}\nvoid loop() {\n  digitalWrite(13, HIGH);\n  delay(500);\n  digitalWrite(13, LOW);\n  delay(500);\n}'}
          onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
          onChange={(e) => store.setCode(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Tab') {
              e.preventDefault();
              const t = e.currentTarget, a = t.selectionStart, b = t.selectionEnd;
              store.setCode(code.slice(0, a) + '  ' + code.slice(b));
              requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = a + 2; });
            }
            if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') { e.preventDefault(); runtime.toggle(); }
          }} />
      </div>
      {sim.error && <p className="code-error" role="alert">{sim.error}</p>}
      {!compact && <Serial />}
      <p className="code-help muted">pinMode, digitalWrite/Read, analogWrite/Read, delay, millis, Serial, Servo, oled/lcd.print. Edits apply at the next Run.</p>
    </div>
  );
}
