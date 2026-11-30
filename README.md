# ATOM Studio

A 3D environment for designing and prototyping electronic devices: custom WebGL2 engine, procedural hardware models, breadboard with real hole connectivity, wires, inspector, IndexedDB projects (`.atom` JSON), PWA, and a Gemini assistant that proposes validated, previewable, undoable changes.

## Run
```
npm install
npm run build
npm start          # http://localhost:4173  (Node 20.3+)
```
`npm run start:lan` also serves other devices on your network; the Gemini key can still only be set from the host computer, and other devices must enter the pairing code printed in the terminal. LAN traffic is plain HTTP.

## Gemini
Open Settings, paste a key from https://aistudio.google.com/apikey, choose a model, Test connection. The key lives only in the server's memory (never on disk, in the browser, or in project files). Without a key everything else still works.

## Status and honest limits
- Written without network access to npm, so Three.js / R3F / Drei / `@google/genai` were NOT used. The 3D engine is custom WebGL2 (`src/engine`); the server calls the Gemini REST API directly (`server/gemini.mjs`, easy to swap for the SDK).
- The Gemini integration has not been tested against the live API (no key available). The model list is fetched from the API; the default model id is a guess you can change in Settings.
- The 3D engine and component models are ATOM's own WebGL2 implementation. The open-source `designElectronics` project (MIT) was used as a feature reference for the simulator, Arduino sketch workflow, serial monitor and fault feedback; its C++ source and visual assets are not bundled. See `THIRD_PARTY_NOTICES.md`.
- Run now evaluates an embedded Arduino sketch subset on each development board, drives connected GPIOs, and performs a simplified DC network estimate for LEDs. LED current and brightness respond to series resistance; direct rail overloads can mark an LED as burnt and render animated smoke. Basic checks also flag shorts, supply conflicts and unsafe 5 V connections to 3.3 V inputs.
- The sketch interpreter is intentionally limited, not a full C++/Arduino toolchain: straight-line `setup()` and `loop()` statements, `pinMode`, `digitalWrite`, binary `analogWrite`, `delay`, `delayMicroseconds`, `tone`/`noTone` and Serial print calls are supported. `if`, `for`, `while`, third-party libraries, analog sensor models, SPICE/transient analysis and uploading to physical hardware are not implemented. `analogWrite` is shown as on/off, not PWM duty-cycle.
- Electrical values are educational approximations, not a SPICE solver or a substitute for checking datasheets and current limits. Verify board pinouts against the exact physical revision before connecting real hardware.
- Fonts: Instrument Sans and Geist Mono (SIL OFL, in `public/fonts`). Geist Sans is used automatically if installed.
- GitHub Actions runs `npm run typecheck`, `npm run test:simulator` and `npm run build` on this branch. Automated browser interaction tests and real-device touch testing have not yet been run.

Layout: `src/core` (model, nets, actions, store), `src/engine` (renderer, models, camera, input), `src/ui`, `src/ai`, `server/`.
