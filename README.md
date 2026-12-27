# Tweak

**Stop describing visual tweaks in text. Dial them in live.**

Tweak is a skill for coding agents. Whenever you're polishing a UI, animation, or color palette and prompting *"a bit faster, slightly warmer, softer curve"* stops working, just tell your agent **"let me tweak it."**

Your agent drops a clean, temporary control panel right onto your page—color pickers, sliders, angle knobs, gradient editors, and spring/bezier curves—wired live to your app. You adjust everything by eye until it feels right, click **Apply**, and your agent bakes the exact values straight into your codebase and removes every trace of Tweak.

![Tweak panel with grouped controls live over an interactive canvas hero](assets/CleanShot%202026-12-27%20at%2012.15.48@2x.png)

### Why Tweak?

- **Visual taste beats prompt loops.** Some decisions take 3 seconds with a slider and 15 messages in chat.
- **Zero copy-paste.** When you click **Apply**, your calibrated values go straight back to your agent automatically.
- **Zero footprint.** Tweak is never a dependency in your project—once you're done, your agent strips it completely and leaves clean CSS and JS behind.
- **Purpose-built controls.** Color pickers (HEX, RGB, HSL, OKLCH + alpha), Bezier/Spring/Bounce easing editors, gradient builders, rotary angle knobs, sliders, toggles, and collapsible groups.

### See it in action

<video src="assets/CleanShot%202026-12-27%20at%2012.12.10.mp4" controls muted playsinline width="100%"></video>

*[Watch the demo video (`CleanShot 2026-12-27 at 12.12.10.mp4`)](assets/CleanShot%202026-12-27%20at%2012.12.10.mp4)*

![Tweak panel showing Changes applied confirmation after sending calibrated values to the agent](assets/CleanShot%202026-12-27%20at%2012.16.03@2x.png)

### Giving Tweak to your agent

Copy `SKILL.md`, `tweak.js`, and `tweak-bridge.js` into your agent's skills folder (for example, `~/.agents/skills/tweak/` or `.opencode/skills/tweak/`). Then ask your agent to let you tweak any webpage, component, or animation.

---

## For Agents

Tweak is designed to be operated by coding agents, not installed as a permanent app dependency. See [`SKILL.md`](./SKILL.md) for the full skill instructions.

### Components

- `tweak.js` — zero-dependency, self-contained floating Shadow DOM panel (`window.Tweak`) with reactive signals.
- `tweak-bridge.js` — standalone Node.js CORS server (built-in modules only) that serves `tweak.js` at `/__tweak/tweak.js` and receives the user's calibrated values at `/__tweak/apply`, prints them to stdout, and exits `0`.

### Workflow

1. **Instrument**
   - Start `node /path/to/tweak-bridge.js --port 4321` as a background command (do not poll it).
   - Load `<script src="http://localhost:4321/__tweak/tweak.js"></script>` in the target page (do not copy `tweak.js` into the user's project, and do not use `tweak-bridge.js` to serve the site itself).
   - Expose 5–12 high-impact controls inside a fenced `// --- Tweak (temporary) ---` block using `Tweak.define()` / `Tweak.group()` and bind signals explicitly via `Tweak.effect()` or `.subscribe()`.
2. **Finalize & Strip**
   - When `tweak-bridge.js` exits with the calibrated values, inline every final value directly into the real CSS and JS.
   - Remove the `<script>` tag and all `Tweak.*` calls.
   - Verify no `Tweak` references remain.

### API Reference

#### `Tweak.define(key, config)`

Registers a control and returns a reactive signal.

| Option | Required | Description |
| --- | --- | --- |
| `value` | Yes | Initial value (`string \| number \| boolean`) |
| `label` | No | Display label in the panel (defaults to `key`) |
| `type` | No | `color`, `length`, `percentage`, `time`, `angle`, `rotation`, `number`, `integer`, `boolean`, `enum`, `easing`, `image`, `text`. Auto-inferred when omitted. |
| `min`, `max`, `step` | No | Numeric bounds and step size |
| `options` | No | Array of string options for `enum` controls |
| `group` | No | Group name (or array of nested group names) |

#### `Tweak.group(name, options?)`

Creates a collapsible section in registration order and returns a scoped helper. Properties inside groups are not indented; nested groups render as sub-headers (`sub-header`, `sub-sub-header`, etc.).

```js
const hero = Tweak.group('Hero graphics');
const x = hero.define('heroX', { label: 'X', value: '0px', min: -100, max: 100 });
const y = hero.define('heroY', { label: 'Y', value: '0px', min: -100, max: 100 });
const scale = hero.define('heroScale', { label: 'Scale', value: 1, min: 0.5, max: 2, step: 0.05 });

const glow = hero.group('Glow');
const blur = glow.define('heroGlowBlur', { label: 'Blur', value: '12px', min: 0, max: 40 });
```

- `grp.define(key, config)` — registers a control inside the group and returns its signal
- `grp.group(childName, options?)` — registers a nested sub-group
- `grp.reset()` — resets all controls in the group and its sub-groups
- `options`: `{ collapsed: true }` to start collapsed (defaults to `false`)

#### Signal methods

- `sig.value` — read (tracked inside `Tweak.effect`) or write
- `sig.peek()` — read without tracking
- `sig.subscribe(fn)` — calls `fn(next, prev)` on change; returns `unsubscribe()`
- `sig.reset()` — resets to initial `value`

#### `Tweak.effect(fn)`

Runs `fn` immediately and re-runs whenever any `sig.value` accessed inside it changes. Returns a `dispose()` function.

### Local Sandboxes

- `index.html` — playground showcasing all control types and nested groups.
- `examples/heroanimation/` — kinetic canvas hero example used in the demo above.

## License

[MIT](./LICENSE)
