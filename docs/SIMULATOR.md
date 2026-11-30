# ATOM electronics simulator

## Quick test: ESP32 LED blink

The default project is \`ESP32 status panel\`. It includes an ESP32 DevKit, breadboard, 220 Ω resistor and red LED wired from GPIO 2 (D2) to ground. A saved starter sketch is attached to the ESP32:

- \`setup()\` configures GPIO 2 as an output and starts Serial at 115200 baud.
- \`loop()\` switches the pin HIGH, waits 500 ms, switches LOW and waits 500 ms.
- The Run button executes the sketch repeatedly; the LED should blink in the 3D viewport.
- Open the Firmware tab to inspect or edit the sketch, and Serial to see the startup message.

## Quick test: LED without a resistor

1. Stop the simulation.
2. In the 3D workspace, add a red LED and connect its anode to the board's 3.3 V rail and cathode to GND (or remove the series resistor from an existing direct-power test).
3. Press Run. A direct 3.3 V connection should still light the LED, but ATOM warns that its estimated current is above the 25 mA safe-use target. A direct 5 V connection can exceed the modeled 50 mA damage threshold; the LED is marked as burnt and animated smoke appears above it.
4. Insert a suitable series resistor and run again to see the current and brightness change.

## Supported sketch subset

The in-app interpreter supports straight-line statements in \`void setup()\` and \`void loop()\`:

- \`pinMode(pin, OUTPUT|INPUT|INPUT_PULLUP)\`
- \`digitalWrite(pin, HIGH|LOW)\`
- \`analogWrite(pin, 0..255)\` (currently represented as on/off, not PWM)
- \`delay(ms)\`, \`delayMicroseconds(us)\`
- \`tone(pin, frequency[, duration])\`, \`noTone(pin)\`
- \`Serial.begin(baud)\`, \`Serial.print(value)\`, \`Serial.println(value)\`

Pin numbers are resolved against the selected board's pinout. Constants declared as integer literals and \`#define\` pin aliases are supported. Conditional statements, \`for\`/\`while\`, user-defined helper functions, Arduino libraries, sensor firmware APIs and actual hardware flashing are not supported yet. Unsupported calls are reported as warnings rather than being executed.

## Model limits

This is a deterministic educational model, not an analog circuit solver. LED current uses a simplified series-resistance approximation and approximate forward voltages; it does not calculate arbitrary node voltages, capacitor transients, inductors, thermal runaway or component tolerances. Smoke is a visual indicator for modeled over-current/over-voltage faults, not a real-world prediction. Never use the simulator as a replacement for checking datasheets, selecting current-limiting resistors or supervising physical experiments.
