---
name: tweak
description: Add temporary live visual controls (colors, lengths, easing curves, gradients, booleans, numbers) to a webpage so the user can tweak values interactively in the browser, then bake the final values into source code and remove Tweak. Load when the user asks to tweak, tune, calibrate, or add live controls to a website, UI, or animation (e.g. "let me tweak it"), or when finalizing Tweak values.
---

# Tweak — Interactive Calibration Workflow

Use this skill when the user wants to visually fine-tune a webpage's styling, motion, or JS parameters live in the browser before locking in the final code.

**Do not** add Tweak by default unless the user asks to tweak/tune/add live controls or invokes this skill.

The skill folder contains two self-contained, zero-dependency files:
- `tweak.js` — floating Shadow DOM tweak panel (`window.Tweak`)
- `tweak-bridge.js` — standalone CORS-enabled local server that serves `tweak.js` (`/__tweak/tweak.js`) and receives the user's **Apply** click (`/__tweak/apply`), then exits with the calibrated values so you resume automatically without manual pasting

Do **not** use `tweak-bridge.js` to serve the website itself — use the project's own dev server or build setup.

---

## Phase 1: Instrument the Page

1. **Start the tweak server in the background** (pick an open port, default `4321`):
   ```sh
   node /path/to/tweak-bridge.js --port 4321
   ```
   Run this as a **background** shell command and do not poll it.
2. **Load `tweak.js` directly from the tweak server** (no need to copy `tweak.js` into the project):
   ```html
   <script src="http://localhost:4321/__tweak/tweak.js"></script>
   ```
   `tweak.js` automatically connects back to its own script origin (`http://localhost:4321/__tweak/apply`).
3. **Define 5–12 high-impact controls** with `Tweak.define(key, config)`.
   - Only expose parameters that meaningfully affect look, layout, motion, or behavior — never every CSS property on the page.
   - Keep all `Tweak.define(...)` and `Tweak.effect(...)` calls inside a clearly fenced block (`// --- Tweak (temporary) ---`) so removal in Phase 2 is surgical.
   - Every `Tweak.define(...)` call returns a single reactive **signal** — Tweak does not mutate CSS automatically. Explicitly bind signals to CSS or JS via `Tweak.effect(...)`, `.subscribe(...)`, or reading `.value`.
4. **Tell the user** to open their site as usual, click the sliders button in the bottom-right corner, adjust values, and click **Apply changes** (or **Keep defaults & apply**).

---

## Phase 2: Finalize & Strip

When `tweak-bridge.js` finishes (it prints the calibrated values and exits):

1. **Inline the final values** directly into the real CSS and JS:
   - Use the new value for every listed changed control.
   - Keep the initial value for any control not listed.
2. **Remove all Tweak scaffolding:**
   - Delete all `Tweak.define(...)`, `Tweak.effect(...)`, and `.subscribe(...)` calls.
   - Remove the `<script src="http://localhost:4321/__tweak/tweak.js"></script>` tag.
3. **Verify** there are no remaining `Tweak` references and the page renders cleanly with the calibrated values.

---

## API Reference

### `const sig = Tweak.define(key, config)`
Registers a control and returns a reactive signal.

Config fields:
- `value` *(required)* — initial value (`string | number | boolean`)
- `label` *(optional)* — display label in the panel (defaults to `key`)
- `type` *(optional)* — auto-inferred from `value`/`options` when omitted. Supported values:
  - `'color'` — mode-adaptive HEX / RGB / HSL / OKLCH picker with alpha
  - `'length'`, `'percentage'`, `'time'` — slider + small unit-preserving input (`↑`/`↓`, `Shift` ×10, `Alt` ×0.1)
  - `'angle'` / `'rotation'` — rotary knob (hold `Shift` to snap to 15°) + small angle input
  - `'number'`, `'integer'` — slider + small numeric input (`↑`/`↓`, `Shift` ×10, `Alt` ×0.1)
  - `'boolean'` — toggle switch (`true` / `false`)
  - `'enum'` — dropdown (provide `options: ['a', 'b', 'c']`)
  - `'easing'` — Bezier / Spring (`linear()`) / Bounce (`linear()`) curve editor
  - `'image'` — Linear / Radial / Conic gradient + URL / file upload editor
  - `'text'` — plain text input
- `min`, `max`, `step` *(optional)* — numeric bounds and step size
- `options` *(optional)* — string array for `'enum'` controls
- `group` *(optional)* — group name (or array of nested group names) when defining directly with `Tweak.define()`

### `const grp = Tweak.group(name, options?)`
Creates a collapsible section in registration order and returns a scoped helper:
- `grp.define(key, config)` — registers a control inside this group and returns its signal
- `grp.group(childName, options?)` — registers a nested sub-group (renders as a sub-header, sub-sub-header, etc.)
- `grp.reset()` — resets all controls inside this group and its sub-groups
- `options`: `{ collapsed: true }` to start collapsed (defaults to `false`)

### Signal methods
- `sig.value` — read (tracks inside `Tweak.effect`) or write
- `sig.peek()` — read without tracking
- `sig.subscribe(fn)` — runs `fn(next, prev)` on change; returns `unsubscribe()`
- `sig.reset()` — resets to initial `value`

### `Tweak.effect(fn)`
Runs `fn` immediately and re-runs automatically whenever any `sig.value` read inside it changes. Returns a `dispose()` function.

---

## Minimal Example

```js
// --- Tweak (temporary) ---
const root = document.documentElement.style;

const accent = Tweak.define('accent', {
  type: 'color',
  label: 'Accent color',
  value: 'oklch(58.5% 0.233 277.1)',
});

const radius = Tweak.define('radius', {
  type: 'length',
  label: 'Card radius',
  value: '16px',
  min: 0,
  max: 40,
});

const speed = Tweak.define('speed', {
  type: 'number',
  label: 'Particle speed',
  value: 0.6,
  min: 0,
  max: 3,
  step: 0.1,
});

Tweak.effect(() => root.setProperty('--accent', accent.value));
Tweak.effect(() => root.setProperty('--radius', radius.value));
// Read `speed.value` directly inside requestAnimationFrame or another Tweak.effect()
// --- end Tweak ---
```
