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
- Models are original procedural geometry with approximate dimensions. designElectronics, Wokwi Elements and KiCad 3D models were not imported, so no third-party code or assets are bundled. Verify pin positions against real boards before relying on them.
- "Run" is a connectivity preview (lights LEDs through resistors when you toggle GPIO). It is not a circuit or firmware simulation, and the checks are basic rules only.
- Fonts: Instrument Sans and Geist Mono (SIL OFL, in `public/fonts`). Geist Sans is used automatically if installed.
- Not done: automated test suite, hole-level wire routing UI beyond clicking holes as pins, real-device touch testing.

Layout: `src/core` (model, nets, actions, store), `src/engine` (renderer, models, camera, input), `src/ui`, `src/ai`, `server/`.

## Run simulation (new)
- **Code tab**: write an Arduino-style sketch (pinMode, digitalWrite/Read, analogWrite/Read, delay, millis, Serial, Servo, oled/lcd.print). It is translated to JS and runs in a Web Worker without network access.
- **Run**: solves the circuit (MNA with LED diodes). An LED wired straight to a pin lights without code; with no resistor it burns, turns black and smokes.
- **Examples**: Projects dialog → "Example: …".
- **Limits**: not firmware emulation; PWM is averaged; integer division differs from C; DC only, not SPICE. Gemini integration is untested against the live API.
