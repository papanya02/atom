# ATOM Studio — competitor analysis and v2 plan

## Competitors (sources: wokwi.com/features, Espressif blog on Velxio, cirkitdesigner.com compare, github.com/wokwi/avr8js)
| Tool | Strength | Weak spot |
|---|---|---|
| Wokwi | Real firmware emulation (avr8js MIT, rp2040js), ESP32 family, logic analyzer, VS Code plugin, SD card, huge parts list | 2D diagram, no real 3D/physical burn model, no SPICE, Pico single core, no BLE |
| Velxio (open source, AGPLv3) | avr8js + rp2040js in browser, ESP32 via QEMU backend, ngspice WASM so analogRead matches solved voltages, 150+ parts, 300 examples, AI agent (paid) | 2D, ESP32 needs server build, AGPL |
| Cirkit Designer | AI autowire + code generation, ESP32-S3 in browser (Rust→WASM), sharing/export | narrow board catalog, no ESP-IDF yet |
| Tinkercad Circuits | Education, easy, 3D-ish breadboard | limited parts/boards |
| CircuitJS / EEcircuit | Real analog simulation (EEcircuit = ngspice WASM) | no MCU/firmware/3D |
| Proteus | Mixed-mode SPICE + MCU | desktop only, no AI |

## Where ATOM can win
1. Real 3D breadboard + physical consequences (burnt parts, smoke, heat) — nobody else does it well.
2. Mobile-first, installable PWA, offline.
3. AI that builds the circuit AND explains mistakes, with preview/undo (Zod-validated actions).
4. Real firmware execution (today we translate a C subset to JS; not real).

## v0.2 (done, branch feature/run-simulation)
MNA DC solver, burn/smoke, sketch worker, serial monitor, code editor, 7 examples.

## v0.3 — realism (2–3 weeks)
- Integrate avr8js (MIT) for Uno: compile server-side (arduino-cli / avr-gcc in the Node server) or bring hex import; real timing, Serial, PWM from timers.
- rp2040js for Pico (MIT).
- Parts: resistor values by colour bands, transistors (NPN/PNP/MOSFET), diodes, buzzer, 7-segment, NeoPixel, DHT, MPU-6050, relay, motor + driver.
- Logic analyzer / plotter panel, VCD export.
- Netlist + BOM CSV export; .dez import.

## v0.4 — analog (3–4 weeks)
- ngspice WASM (or EEcircuit) for transient analysis: capacitors, RC, op-amps, oscilloscope, multimeter probes.
- Heat model: resistor power rating, wire gauge, battery short.

## v0.5 — AI and sharing
- Verify Gemini live; agent loop: design → simulate → read errors → fix.
- Cloud share links, embed, project gallery, fork.
- Real-time collaboration.

## v0.6 — ESP32
- Server-side QEMU or Rust→WASM core; Wi-Fi virtual AP. Large effort; consider optional backend.

## Risks
- Velxio is AGPLv3: do not copy code. avr8js/rp2040js are MIT: safe to use with attribution.
- ESP32 emulation is the costliest item.
- Compiling real Arduino code needs a backend toolchain (no browser option of equal quality).
