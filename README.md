# Tweak

Zero-dependency, signal-based live visual controls for calibrating CSS, motion, and JavaScript parameters directly in the browser.

Tweak renders an isolated floating Shadow DOM panel (`window.Tweak`) alongside a tiny local Node.js bridge (`tweak-bridge.js`) and an agent skill (`SKILL.md`) so you—or your coding agent—can spin up temporary controls, fine-tune values visually, apply the calibrated result, and strip the scaffolding cleanly.

## Features

- **Zero dependencies** — single self-contained `tweak.js` file plus a standalone Node.js bridge (`tweak-bridge.js`) using only built-in modules.
- **Shadow DOM isolation** — panel styles never leak into or collide with your page.
- **Reactive signals** — `Tweak.define()` returns a signal you bind to CSS custom properties, DOM attributes, or `requestAnimationFrame` loops via `Tweak.effect()` or `.subscribe()`.
- **Rich control types** (auto-inferred from initial values when `type` is omitted):
  - `color` — mode-adaptive HEX / RGB / HSL / OKLCH picker with alpha
  - `length`, `percentage`, `time` — slider + unit-preserving input (`↑`/`↓`, `Shift` ×10, `Alt` ×0.1)
  - `angle` / `rotation` — rotary knob (hold `Shift` to snap to 15°) + angle input
  - `number`, `integer` — slider + numeric input
  - `boolean` — toggle switch
  - `enum` — dropdown selector
  - `easing` — Cubic Bezier, Spring (`linear()`), and Bounce (`linear()`) curve editor
  - `image` — Linear / Radial / Conic gradient + URL / file upload editor
  - `text` — plain text input
- **Agent-friendly workflow** — `tweak-bridge.js` serves `tweak.js` over CORS and exits with the calibrated values on stdout when you click **Apply changes**.

## Quick Start

### 1. Standalone in any webpage

Include `tweak.js` and define controls with `Tweak.define`:

```html
<script src="tweak.js"></script>
<script>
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
  // Read `speed.value` inside requestAnimationFrame or another Tweak.effect()
</script>
```

Click the sliders button in the bottom-right corner of the page to open the panel.

### 2. With `tweak-bridge.js`

Start the local bridge server (requires Node.js):

```sh
node tweak-bridge.js --port 4321
```

Load `tweak.js` directly from the bridge in your page (no need to copy `tweak.js` into your project):

```html
<script src="http://localhost:4321/__tweak/tweak.js"></script>
```

Adjust your controls in the browser and click **Apply changes**. `tweak-bridge.js` prints the calibrated values to stdout and exits `0`.

## Using as an Agent Skill

This repository includes a [`SKILL.md`](./SKILL.md) file for coding agents that support skills. Copy `SKILL.md`, `tweak.js`, and `tweak-bridge.js` into your skills directory (for example, `~/.agents/skills/tweak/` or `.opencode/skills/tweak/`), then ask your agent to let you tweak a page, UI, or animation.

## API Reference

### `Tweak.define(key, config)`

Registers a control and returns a reactive signal.

| Option | Required | Description |
| --- | --- | --- |
| `value` | Yes | Initial value (`string \| number \| boolean`) |
| `label` | No | Display label in the panel (defaults to `key`) |
| `type` | No | Control type (`color`, `length`, `percentage`, `time`, `angle`, `rotation`, `number`, `integer`, `boolean`, `enum`, `easing`, `image`, `text`). Auto-inferred when omitted. |
| `min`, `max`, `step` | No | Numeric bounds and step size |
| `options` | No | Array of string options for `enum` controls |
| `group` | No | Group name (or array of nested group names) |

### `Tweak.group(name, options?)`

Creates a collapsible group in registration order and returns a scoped helper:

```js
const hero = Tweak.group('Hero graphics');
const x = hero.define('heroX', { label: 'X', value: '0px', min: -100, max: 100 });
const y = hero.define('heroY', { label: 'Y', value: '0px', min: -100, max: 100 });
const scale = hero.define('heroScale', { label: 'Scale', value: 1, min: 0.5, max: 2, step: 0.05 });

// Nested sub-groups render as sub-headers (and sub-sub-headers, etc.)
const glow = hero.group('Glow');
const blur = glow.define('heroGlowBlur', { label: 'Blur', value: '12px', min: 0, max: 40 });
```

- `grp.define(key, config)` — registers a control inside the group and returns its signal
- `grp.group(childName, options?)` — creates a nested sub-group
- `grp.reset()` — resets all controls in the group and its sub-groups
- `options`: `{ collapsed: true }` to start collapsed (defaults to `false`)

### Signal methods

- `sig.value` — read (tracked inside `Tweak.effect`) or write
- `sig.peek()` — read without tracking
- `sig.subscribe(fn)` — calls `fn(next, prev)` on change; returns an `unsubscribe()` function
- `sig.reset()` — resets the signal to its initial `value`

### `Tweak.effect(fn)`

Runs `fn` immediately and re-runs whenever any `sig.value` accessed inside it changes. Returns a `dispose()` function.

## Demos

- `index.html` — interactive playground showcasing all control types and a live canvas background.
- `examples/heroanimation/` — kinetic canvas hero example.

Open `index.html` directly in a browser or serve the folder with any static server to try it out.

## License

[MIT](./LICENSE)
