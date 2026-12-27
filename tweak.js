(() => {
  if (window.__TWEAK_LOADED__) return;
  window.__TWEAK_LOADED__ = true;

  const CURRENT_SCRIPT = typeof document !== 'undefined' ? document.currentScript : null;
  const SCRIPT_BRIDGE_URL = (CURRENT_SCRIPT && CURRENT_SCRIPT.getAttribute('data-bridge')) || '';
  const SCRIPT_ORIGIN = (() => {
    try {
      if (CURRENT_SCRIPT && CURRENT_SCRIPT.src) {
        const u = new URL(CURRENT_SCRIPT.src, location.href);
        if (/^https?:$/i.test(u.protocol)) return u.origin;
      }
    } catch {
      // ignore
    }
    return '';
  })();

  const VALUE_RE = /^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)\s*([a-z%]*)$/i;
  const COLOR_VALUE_RE = /^(?:#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})|(?:rgba?|hsla?|oklch|oklab|lab|lch|color)\()/i;
  const EASING_VALUE_RE = /^(?:linear|ease|ease-in|ease-out|ease-in-out|step-start|step-end|cubic-bezier\([^)]+\)|linear\([^)]+\)|steps\([^)]+\))$/i;
  const IMAGE_VALUE_RE = /^(?:(?:repeating-)?(?:linear|radial|conic)-gradient\(|url\()/i;

  const EASING_PRESETS = {
    linear: [0, 0, 1, 1],
    ease: [0.25, 0.1, 0.25, 1],
    'ease-in': [0.42, 0, 1, 1],
    'ease-out': [0, 0, 0.58, 1],
    'ease-in-out': [0.42, 0, 0.58, 1],
    overshoot: [0.34, 1.56, 0.64, 1],
  };

  const SPRING_PRESETS = {
    gentle: { stiffness: 120, damping: 14, mass: 1 },
    snappy: { stiffness: 300, damping: 22, mass: 1 },
    bouncy: { stiffness: 220, damping: 10, mass: 1 },
    wobbly: { stiffness: 180, damping: 7, mass: 1.2 },
  };

  const BOUNCE_PRESETS = {
    subtle: { bounces: 2, elasticity: 0.4 },
    classic: { bounces: 3, elasticity: 0.55 },
    rubber: { bounces: 4, elasticity: 0.7 },
    pinball: { bounces: 5, elasticity: 0.8 },
  };

  let colorCtx = null;

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function roundPrecision(num) {
    return Number(num.toFixed(4));
  }

  // ---------------------------------------------------------
  // Reactive Signal & Effect Primitives
  // ---------------------------------------------------------
  let activeEffect = null;

  function effect(fn) {
    const deps = new Set();

    const cleanup = () => {
      for (const dep of deps) {
        dep.delete(runner);
      }
      deps.clear();
    };

    const runner = () => {
      cleanup();
      const prev = activeEffect;
      activeEffect = { runner, deps };
      try {
        fn();
      } finally {
        activeEffect = prev;
      }
    };

    runner();
    return cleanup;
  }

  function createSignal(initialValue, onChangeInternal) {
    let current = initialValue;
    const subscribers = new Set();

    const notify = (next, prev) => {
      for (const fn of Array.from(subscribers)) {
        fn(next, prev);
      }
    };

    const signal = {
      get value() {
        if (activeEffect) {
          subscribers.add(activeEffect.runner);
          activeEffect.deps.add(subscribers);
        }
        return current;
      },
      set value(next) {
        if (Object.is(next, current)) return;
        const prev = current;
        current = next;
        if (onChangeInternal) onChangeInternal(next, prev);
        notify(next, prev);
      },
      peek() {
        return current;
      },
      subscribe(fn) {
        subscribers.add(fn);
        return () => subscribers.delete(fn);
      },
      reset() {
        signal.value = initialValue;
      },
      _setInitial(val) {
        initialValue = val;
      },
      _setSilent(next) {
        if (Object.is(next, current)) return;
        const prev = current;
        current = next;
        notify(next, prev);
      },
    };

    return signal;
  }

  // ---------------------------------------------------------
  // Color Math (HEX, RGB, HSL, OKLCH)
  // ---------------------------------------------------------
  function srgbToLinear(c) {
    return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  }

  function linearToSrgb(c) {
    const v = clamp(c, 0, 1);
    return v <= 0.0031308 ? 12.92 * v : 1.055 * Math.pow(v, 1 / 2.4) - 0.055;
  }

  function rgbToHsv(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    let h = 0;
    if (d !== 0) {
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    const s = max === 0 ? 0 : d / max;
    return { h, s, v: max };
  }

  function hsvToRgb(h, s, v) {
    const hh = ((h % 360) + 360) % 360;
    const c = v * s;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = v - c;
    let r = 0;
    let g = 0;
    let b = 0;
    if (hh < 60) [r, g, b] = [c, x, 0];
    else if (hh < 120) [r, g, b] = [x, c, 0];
    else if (hh < 180) [r, g, b] = [0, c, x];
    else if (hh < 240) [r, g, b] = [0, x, c];
    else if (hh < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return { r: r + m, g: g + m, b: b + m };
  }

  function rgbToHsl(r, g, b) {
    const max = Math.max(r, g, b);
    const min = Math.min(r, g, b);
    const d = max - min;
    const l = (max + min) / 2;
    let h = 0;
    let s = 0;
    if (d !== 0) {
      s = d / (1 - Math.abs(2 * l - 1));
      if (max === r) h = ((g - b) / d) % 6;
      else if (max === g) h = (b - r) / d + 2;
      else h = (r - g) / d + 4;
      h *= 60;
      if (h < 0) h += 360;
    }
    return { h, s: s * 100, l: l * 100 };
  }

  function hslToRgb(h, sPct, lPct) {
    const hh = ((h % 360) + 360) % 360;
    const s = clamp(sPct, 0, 100) / 100;
    const l = clamp(lPct, 0, 100) / 100;
    const c = (1 - Math.abs(2 * l - 1)) * s;
    const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
    const m = l - c / 2;
    let r = 0;
    let g = 0;
    let b = 0;
    if (hh < 60) [r, g, b] = [c, x, 0];
    else if (hh < 120) [r, g, b] = [x, c, 0];
    else if (hh < 180) [r, g, b] = [0, c, x];
    else if (hh < 240) [r, g, b] = [0, x, c];
    else if (hh < 300) [r, g, b] = [x, 0, c];
    else [r, g, b] = [c, 0, x];
    return { r: r + m, g: g + m, b: b + m };
  }

  function rgbToOklch(r, g, b) {
    const lr = srgbToLinear(r);
    const lg = srgbToLinear(g);
    const lb = srgbToLinear(b);

    const l = Math.cbrt(0.4122214708 * lr + 0.5363325363 * lg + 0.0514459929 * lb);
    const m = Math.cbrt(0.2119034982 * lr + 0.6806995451 * lg + 0.1073969566 * lb);
    const s = Math.cbrt(0.0883024619 * lr + 0.2817188376 * lg + 0.6299787005 * lb);

    const L = 0.2104542553 * l + 0.7936177850 * m - 0.0040720468 * s;
    const a = 1.9779984951 * l - 2.4285922050 * m + 0.4505937099 * s;
    const bLab = 0.0259040371 * l + 0.7827717662 * m - 0.8086757660 * s;

    const C = Math.sqrt(a * a + bLab * bLab);
    let H = (Math.atan2(bLab, a) * 180) / Math.PI;
    if (H < 0) H += 360;
    if (C < 0.0001) H = 0;

    return { l: clamp(L * 100, 0, 100), c: Math.max(0, C), h: H };
  }

  function oklchToRgbRaw(lPct, C, H) {
    const L = clamp(lPct, 0, 100) / 100;
    const chroma = Math.max(0, C);
    const hRad = (H * Math.PI) / 180;
    const a = chroma * Math.cos(hRad);
    const bLab = chroma * Math.sin(hRad);

    const l_ = L + 0.3963377774 * a + 0.2158037573 * bLab;
    const m_ = L - 0.1055613458 * a - 0.0638541728 * bLab;
    const s_ = L - 0.0894841775 * a - 1.2914855480 * bLab;

    const l = l_ * l_ * l_;
    const m = m_ * m_ * m_;
    const s = s_ * s_ * s_;

    const lr = +4.0767416621 * l - 3.3077115913 * m + 0.2309699292 * s;
    const lg = -1.2684380046 * l + 2.6097574011 * m - 0.3413193965 * s;
    const lb = -0.0041960863 * l - 0.7034186147 * m + 1.7076147010 * s;

    const inGamut =
      lr >= -0.001 && lr <= 1.001 &&
      lg >= -0.001 && lg <= 1.001 &&
      lb >= -0.001 && lb <= 1.001;

    return {
      r: linearToSrgb(lr),
      g: linearToSrgb(lg),
      b: linearToSrgb(lb),
      inGamut,
    };
  }

  function oklchToRgb(lPct, C, H) {
    const { r, g, b } = oklchToRgbRaw(lPct, C, H);
    return { r, g, b };
  }

  function rgbToHex(r, g, b, a = 1) {
    const toHex = (v) =>
      Math.round(clamp(v, 0, 1) * 255)
        .toString(16)
        .padStart(2, '0');
    const hex = `#${toHex(r)}${toHex(g)}${toHex(b)}`;
    return a < 0.999 ? `${hex}${toHex(a)}` : hex;
  }

  function parseAngleDeg(token) {
    if (!token || token === 'none') return 0;
    const m = token.match(/^([+-]?(?:\d+\.?\d*|\.\d+))(deg|rad|grad|turn)?$/i);
    if (!m) return 0;
    const val = parseFloat(m[1]);
    const unit = (m[2] || 'deg').toLowerCase();
    if (unit === 'rad') return (val * 180) / Math.PI;
    if (unit === 'grad') return val * 0.9;
    if (unit === 'turn') return val * 360;
    return val;
  }

  function parseAlpha(token) {
    if (!token) return 1;
    if (token.endsWith('%')) return clamp(parseFloat(token) / 100, 0, 1);
    const n = parseFloat(token);
    return Number.isNaN(n) ? 1 : clamp(n, 0, 1);
  }

  function parseCssColor(colorStr) {
    const raw = String(colorStr || '').trim();
    if (!raw) return { r: 0, g: 0, b: 0, a: 1, format: 'hex' };

    const hexMatch = raw.match(/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i);
    if (hexMatch) {
      let h = hexMatch[1];
      if (h.length === 3 || h.length === 4) {
        h = h
          .split('')
          .map((c) => c + c)
          .join('');
      }
      const r = parseInt(h.slice(0, 2), 16) / 255;
      const g = parseInt(h.slice(2, 4), 16) / 255;
      const b = parseInt(h.slice(4, 6), 16) / 255;
      const a = h.length === 8 ? parseInt(h.slice(6, 8), 16) / 255 : 1;
      return { r, g, b, a, format: 'hex' };
    }

    const rgbMatch = raw.match(/^rgba?\(\s*([^)]+)\s*\)$/i);
    if (rgbMatch) {
      const [channelsPart, alphaPart] = rgbMatch[1].split('/');
      const parts = channelsPart.trim().split(/[\s,]+/).filter(Boolean);
      if (parts.length >= 3) {
        const parseCh = (tok) =>
          tok.endsWith('%')
            ? clamp(parseFloat(tok) / 100, 0, 1)
            : clamp(parseFloat(tok) / 255, 0, 1);
        const r = parseCh(parts[0]);
        const g = parseCh(parts[1]);
        const b = parseCh(parts[2]);
        const a = parseAlpha(alphaPart ? alphaPart.trim() : parts[3]);
        return { r, g, b, a, format: 'rgb' };
      }
    }

    const hslMatch = raw.match(/^hsla?\(\s*([^)]+)\s*\)$/i);
    if (hslMatch) {
      const [channelsPart, alphaPart] = hslMatch[1].split('/');
      const parts = channelsPart.trim().split(/[\s,]+/).filter(Boolean);
      if (parts.length >= 3) {
        const h = ((parseAngleDeg(parts[0]) % 360) + 360) % 360;
        const s = clamp(parseFloat(parts[1]), 0, 100);
        const l = clamp(parseFloat(parts[2]), 0, 100);
        const a = parseAlpha(alphaPart ? alphaPart.trim() : parts[3]);
        const { r, g, b } = hslToRgb(h, s, l);
        return { r, g, b, a, format: 'hsl' };
      }
    }

    const oklchMatch = raw.match(/^oklch\(\s*([^)]+)\s*\)$/i);
    if (oklchMatch) {
      const [channelsPart, alphaPart] = oklchMatch[1].split('/');
      const parts = channelsPart.trim().split(/\s+/).filter(Boolean);
      if (parts.length >= 3) {
        const lRaw = parts[0];
        const l = lRaw.endsWith('%') ? parseFloat(lRaw) : parseFloat(lRaw) * 100;
        const cRaw = parts[1];
        const c = cRaw.endsWith('%') ? (parseFloat(cRaw) / 100) * 0.4 : parseFloat(cRaw);
        const h = ((parseAngleDeg(parts[2]) % 360) + 360) % 360;
        const a = parseAlpha(alphaPart ? alphaPart.trim() : undefined);
        const { r, g, b } = oklchToRgb(l, c, h);
        return { r, g, b, a, format: 'oklch', oklch: { l: clamp(l, 0, 100), c: Math.max(0, c), h } };
      }
    }

    if (!colorCtx && typeof document !== 'undefined') {
      const canvas = document.createElement('canvas');
      canvas.width = 1;
      canvas.height = 1;
      colorCtx = canvas.getContext('2d', { willReadFrequently: true });
    }
    if (colorCtx) {
      colorCtx.clearRect(0, 0, 1, 1);
      colorCtx.fillStyle = 'rgba(0, 0, 0, 0)';
      colorCtx.fillStyle = raw;
      colorCtx.fillRect(0, 0, 1, 1);
      const [r, g, b, a] = colorCtx.getImageData(0, 0, 1, 1).data;
      return { r: r / 255, g: g / 255, b: b / 255, a: a / 255, format: 'hex' };
    }

    return { r: 0, g: 0, b: 0, a: 1, format: 'hex' };
  }

  function formatCssColor(state) {
    const a = clamp(state.a, 0, 1);
    const alphaPct = Math.round(a * 100);
    const hasAlpha = alphaPct < 100;

    if (state.format === 'hex') {
      return rgbToHex(state.r, state.g, state.b, a);
    }

    if (state.format === 'rgb') {
      const r = Math.round(clamp(state.r, 0, 1) * 255);
      const g = Math.round(clamp(state.g, 0, 1) * 255);
      const b = Math.round(clamp(state.b, 0, 1) * 255);
      return hasAlpha ? `rgb(${r} ${g} ${b} / ${alphaPct}%)` : `rgb(${r} ${g} ${b})`;
    }

    if (state.format === 'hsl') {
      const { h, s, l } = rgbToHsl(state.r, state.g, state.b);
      const hh = Math.round(h);
      const ss = Math.round(s);
      const ll = Math.round(l);
      return hasAlpha ? `hsl(${hh} ${ss}% ${ll}% / ${alphaPct}%)` : `hsl(${hh} ${ss}% ${ll}%)`;
    }

    if (state.format === 'oklch') {
      const ok = state.oklch || rgbToOklch(state.r, state.g, state.b);
      const l = Number(ok.l.toFixed(1));
      const c = Number(ok.c.toFixed(3));
      const h = Number(ok.h.toFixed(1));
      return hasAlpha ? `oklch(${l}% ${c} ${h} / ${alphaPct}%)` : `oklch(${l}% ${c} ${h})`;
    }

    return rgbToHex(state.r, state.g, state.b, a);
  }

  // ---------------------------------------------------------
  // Easing & Background-Image Helpers
  // ---------------------------------------------------------
  function parseEasing(str) {
    const raw = String(str || '').trim().toLowerCase();
    if (EASING_PRESETS[raw]) return [...EASING_PRESETS[raw]];
    const m = raw.match(/^cubic-bezier\(\s*([+-]?[\d.]+)\s*,\s*([+-]?[\d.]+)\s*,\s*([+-]?[\d.]+)\s*,\s*([+-]?[\d.]+)\s*\)$/);
    if (m) {
      return [
        clamp(parseFloat(m[1]), 0, 1),
        clamp(parseFloat(m[2]), -0.5, 1.5),
        clamp(parseFloat(m[3]), 0, 1),
        clamp(parseFloat(m[4]), -0.5, 1.5),
      ];
    }
    return [0.25, 0.1, 0.25, 1];
  }

  function formatEasing(pts) {
    const [x1, y1, x2, y2] = pts.map((n) => Number(n.toFixed(2)));
    for (const [name, p] of Object.entries(EASING_PRESETS)) {
      if (name === 'overshoot') continue;
      if (p[0] === x1 && p[1] === y1 && p[2] === x2 && p[3] === y2) return name;
    }
    return `cubic-bezier(${x1}, ${y1}, ${x2}, ${y2})`;
  }

  function sampleSpringPoints(stiffness, damping, mass, steps = 32) {
    const k = clamp(stiffness, 20, 800);
    const c = clamp(damping, 1, 80);
    const m = clamp(mass, 0.1, 10);
    const w0 = Math.sqrt(k / m);
    const zeta = c / (2 * Math.sqrt(k * m));

    const evalSpring = (t) => {
      if (zeta < 1) {
        const wd = w0 * Math.sqrt(1 - zeta * zeta);
        const env = Math.exp(-zeta * w0 * t);
        return 1 - env * (Math.cos(wd * t) + ((zeta * w0) / wd) * Math.sin(wd * t));
      }
      if (Math.abs(zeta - 1) < 1e-4) {
        return 1 - Math.exp(-w0 * t) * (1 + w0 * t);
      }
      const sq = Math.sqrt(zeta * zeta - 1);
      const r1 = -w0 * (zeta - sq);
      const r2 = -w0 * (zeta + sq);
      return 1 - (r2 * Math.exp(r1 * t) - r1 * Math.exp(r2 * t)) / (r2 - r1);
    };

    const decayRate = zeta < 1 ? zeta * w0 : w0 * (zeta - Math.sqrt(Math.max(0, zeta * zeta - 1)));
    const duration = clamp(5.5 / Math.max(0.4, decayRate), 0.35, 3.5);

    const pts = [];
    for (let i = 0; i <= steps; i++) {
      const x = i / steps;
      const y = i === 0 ? 0 : i === steps ? 1 : evalSpring(x * duration);
      pts.push({ x, y });
    }
    return pts;
  }

  function sampleBouncePoints(bounces, elasticity) {
    const n = Math.round(clamp(bounces, 1, 8));
    const e = clamp(elasticity, 0.15, 0.9);

    const segs = [{ type: 'fall', start: 0, dur: 1, height: 1 }];
    let cursor = 1;
    for (let k = 1; k <= n; k++) {
      const dur = 2 * Math.pow(e, k);
      const height = Math.pow(e, 2 * k);
      segs.push({ type: 'bounce', start: cursor, dur, height });
      cursor += dur;
    }
    const totalT = cursor;

    const pts = [];
    const fallSteps = 8;
    for (let i = 0; i <= fallSteps; i++) {
      const f = i / fallSteps;
      pts.push({ x: (f * segs[0].dur) / totalT, y: f * f });
    }

    for (let s = 1; s < segs.length; s++) {
      const seg = segs[s];
      const arcSteps = 6;
      for (let i = 1; i <= arcSteps; i++) {
        const f = i / arcSteps;
        const u = 2 * f - 1;
        const y = 1 - seg.height * (1 - u * u);
        pts.push({ x: (seg.start + f * seg.dur) / totalT, y: i === arcSteps ? 1 : y });
      }
    }

    return pts;
  }

  function formatLinearEasing(pts, includePositions = false) {
    if (!includePositions) {
      const vals = pts.map((p, idx) => {
        if (idx === 0) return '0';
        if (idx === pts.length - 1) return '1';
        return String(Number(p.y.toFixed(3)));
      });
      return `linear(${vals.join(', ')})`;
    }

    const parts = pts.map((p, idx) => {
      if (idx === 0) return '0';
      if (idx === pts.length - 1) return '1';
      const y = Number(p.y.toFixed(3));
      const xPct = Number((p.x * 100).toFixed(1));
      return `${y} ${xPct}%`;
    });
    return `linear(${parts.join(', ')})`;
  }

  function parseLinearPoints(str) {
    const raw = String(str || '').trim();
    const m = raw.match(/^linear\((.*)\)$/i);
    if (!m) return null;
    const tokens = m[1].split(',').map((s) => s.trim()).filter(Boolean);
    if (tokens.length < 2) return null;

    const parsed = tokens.map((tok) => {
      const parts = tok.split(/\s+/);
      const y = parseFloat(parts[0]);
      const x = parts[1] && parts[1].endsWith('%') ? parseFloat(parts[1]) / 100 : null;
      return { x, y: Number.isNaN(y) ? 0 : y };
    });

    if (parsed[0].x == null) parsed[0].x = 0;
    if (parsed[parsed.length - 1].x == null) parsed[parsed.length - 1].x = 1;

    let i = 0;
    while (i < parsed.length) {
      if (parsed[i].x != null) {
        i++;
        continue;
      }
      const startIdx = i - 1;
      let endIdx = i + 1;
      while (endIdx < parsed.length && parsed[endIdx].x == null) endIdx++;
      const x0 = parsed[startIdx].x;
      const x1 = parsed[endIdx].x;
      const span = endIdx - startIdx;
      for (let k = 1; k < span; k++) {
        parsed[startIdx + k].x = x0 + ((x1 - x0) * k) / span;
      }
      i = endIdx;
    }

    return parsed;
  }

  function splitTopLevelCommas(str) {
    const parts = [];
    let depth = 0;
    let quote = null;
    let start = 0;
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (quote) {
        if (ch === '\\') {
          i++;
          continue;
        }
        if (ch === quote) quote = null;
      } else if (ch === '"' || ch === "'") {
        quote = ch;
      } else if (ch === '(') {
        depth++;
      } else if (ch === ')') {
        if (depth > 0) depth--;
      } else if (ch === ',' && depth === 0) {
        parts.push(str.slice(start, i).trim());
        start = i + 1;
      }
    }
    const tail = str.slice(start).trim();
    if (tail) parts.push(tail);
    return parts;
  }

  function parseBgImage(str) {
    const raw = String(str || '').trim();
    const fallbackStops = [
      { color: '#6366f1', pos: 0 },
      { color: '#ec4899', pos: 100 },
    ];

    if (!raw || raw.toLowerCase() === 'none') {
      return { type: 'none', angle: 135, shape: 'circle at center', stops: fallbackStops, url: '' };
    }

    const urlMatch = raw.match(/^url\(\s*(['"]?)(.*?)\1\s*\)$/i);
    if (urlMatch) {
      return { type: 'url', angle: 135, shape: 'circle at center', stops: fallbackStops, url: urlMatch[2] };
    }

    const gradMatch = raw.match(/^(linear|radial|conic)-gradient\((.*)\)$/i);
    if (gradMatch) {
      const type = gradMatch[1].toLowerCase();
      const args = splitTopLevelCommas(gradMatch[2]);
      let angle = 135;
      let shape = 'circle at center';
      let stopArgs = args;

      if (type === 'linear' && args.length >= 2) {
        const first = args[0];
        if (/^-?[\d.]+(?:deg|rad|grad|turn)$/i.test(first)) {
          angle = Math.round(((parseAngleDeg(first) % 360) + 360) % 360);
          stopArgs = args.slice(1);
        } else if (/^to\s+/i.test(first)) {
          const dirMap = {
            'to top': 0,
            'to top right': 45,
            'to right': 90,
            'to bottom right': 135,
            'to bottom': 180,
            'to bottom left': 225,
            'to left': 270,
            'to top left': 315,
          };
          angle = dirMap[first.toLowerCase().replace(/\s+/g, ' ')] ?? 180;
          stopArgs = args.slice(1);
        }
      } else if (type === 'radial' && args.length >= 2) {
        if (/^(?:circle|ellipse|closest|farthest|at\b)/i.test(args[0])) {
          shape = args[0];
          stopArgs = args.slice(1);
        }
      } else if (type === 'conic' && args.length >= 2) {
        const fromMatch = args[0].match(/^from\s+([+-]?[\d.]+(?:deg|rad|grad|turn)?)/i);
        if (fromMatch) {
          angle = Math.round(((parseAngleDeg(fromMatch[1]) % 360) + 360) % 360);
          stopArgs = args.slice(1);
        }
      }

      const stops = stopArgs.map((s, idx) => {
        const posMatch = s.match(/^(.*)\s+([+-]?[\d.]+)%$/);
        if (posMatch) {
          return { color: posMatch[1].trim(), pos: clamp(parseFloat(posMatch[2]), 0, 100) };
        }
        const defaultPos = stopArgs.length > 1 ? Math.round((idx / (stopArgs.length - 1)) * 100) : 0;
        return { color: s.trim(), pos: defaultPos };
      });

      return {
        type,
        angle,
        shape,
        stops: stops.length >= 2 ? stops : fallbackStops,
        url: '',
      };
    }

    return { type: 'linear', angle: 135, shape: 'circle at center', stops: fallbackStops, url: '' };
  }

  function formatBgImage(state) {
    if (state.type === 'none') return 'none';
    if (state.type === 'url') {
      const clean = (state.url || '').trim();
      return clean ? `url("${clean}")` : 'none';
    }
    const stopsStr = state.stops.map((s) => `${s.color} ${Math.round(s.pos)}%`).join(', ');
    if (state.type === 'linear') {
      return `linear-gradient(${Math.round(state.angle)}deg, ${stopsStr})`;
    }
    if (state.type === 'radial') {
      const sh = (state.shape || 'circle at center').trim();
      return `radial-gradient(${sh}, ${stopsStr})`;
    }
    if (state.type === 'conic') {
      return `conic-gradient(from ${Math.round(state.angle)}deg, ${stopsStr})`;
    }
    return 'none';
  }

  // ---------------------------------------------------------
  // Control Type Resolution & Numeric Stepping
  // ---------------------------------------------------------
  function resolveControlMeta(config) {
    const rawType = config.type ? String(config.type).toLowerCase().replace(/^<|>$/g, '') : '';
    const val = config.value;

    if (Array.isArray(config.options) && config.options.length > 0) {
      return { kind: 'enum', options: config.options.map(String), defaultUnit: '' };
    }

    if (rawType === 'color') return { kind: 'color', defaultUnit: '' };
    if (rawType === 'boolean' || rawType === 'bool') return { kind: 'boolean', defaultUnit: '' };
    if (rawType === 'easing' || rawType === 'easing-function') return { kind: 'easing', defaultUnit: '' };
    if (rawType === 'image' || rawType === 'background-image') return { kind: 'image', defaultUnit: '' };
    if (rawType === 'length' || rawType === 'length-percentage') return { kind: 'dimension', defaultUnit: 'px' };
    if (rawType === 'percentage') return { kind: 'dimension', defaultUnit: '%' };
    if (rawType === 'angle' || rawType === 'rotation') return { kind: 'angle', defaultUnit: 'deg' };
    if (rawType === 'time') return { kind: 'dimension', defaultUnit: 'ms' };
    if (rawType === 'resolution') return { kind: 'dimension', defaultUnit: 'dppx' };
    if (rawType === 'integer' || rawType === 'int') return { kind: 'integer', defaultUnit: '' };
    if (rawType === 'number') return { kind: 'number', defaultUnit: '' };
    if (rawType === 'text' || rawType === 'string') return { kind: 'text', defaultUnit: '' };

    // Auto-infer from initial value when `type` is omitted
    if (typeof val === 'boolean') return { kind: 'boolean', defaultUnit: '' };
    if (typeof val === 'number') {
      return { kind: 'number', defaultUnit: '' };
    }

    const str = String(val ?? '').trim();
    if (COLOR_VALUE_RE.test(str)) return { kind: 'color', defaultUnit: '' };
    if (IMAGE_VALUE_RE.test(str)) return { kind: 'image', defaultUnit: '' };
    if (EASING_VALUE_RE.test(str)) return { kind: 'easing', defaultUnit: '' };

    const dimMatch = str.match(VALUE_RE);
    if (dimMatch) {
      const unit = dimMatch[2];
      if (unit && /^(?:deg|rad|grad|turn)$/i.test(unit)) {
        return { kind: 'angle', defaultUnit: unit.toLowerCase() };
      }
      if (unit) return { kind: 'dimension', defaultUnit: unit };
      return { kind: 'number', defaultUnit: '' };
    }

    return { kind: 'text', defaultUnit: '' };
  }

  function isNumericMeta(meta) {
    return meta.kind === 'dimension' || meta.kind === 'number' || meta.kind === 'integer';
  }

  function getSliderBounds(entry) {
    const { num, unit } = parseNumericParts(entry.originalValue, entry.meta);
    let min = entry.min;
    let max = entry.max;
    let step = entry.step;

    if (min == null || max == null) {
      const u = (unit || '').toLowerCase();
      if (u === '%') {
        if (min == null) min = 0;
        if (max == null) max = 100;
      } else if (u === 'ms') {
        if (min == null) min = 0;
        if (max == null) max = Math.max(1000, Math.ceil(num * 2));
      } else if (u === 's') {
        if (min == null) min = 0;
        if (max == null) max = Math.max(3, Math.ceil(num * 2));
      } else if (u === 'rem' || u === 'em') {
        if (min == null) min = 0;
        if (max == null) max = Math.max(6, Math.ceil(num * 2));
      } else if (u === 'px') {
        if (min == null) min = 0;
        if (max == null) max = Math.max(100, Math.ceil(num * 2));
      } else if (num < 0) {
        if (min == null) min = Math.floor(num * 2);
        if (max == null) max = Math.ceil(Math.abs(num) * 2);
      } else {
        if (min == null) min = 0;
        if (max == null) max = num === 0 ? 10 : roundPrecision(Math.max(1, num * 2));
      }
    }

    if (step == null) {
      if (entry.meta.kind === 'integer') {
        step = 1;
      } else {
        const span = Math.abs(max - min);
        step = span <= 2 ? 0.01 : span <= 20 ? 0.1 : 1;
      }
    }

    return { min, max, step };
  }

  function parseNumericParts(raw, meta) {
    const match = String(raw ?? '').trim().match(VALUE_RE);
    if (!match) return { num: 0, unit: meta.defaultUnit };
    const num = parseFloat(match[1]);
    const unit = meta.kind === 'integer' || meta.kind === 'number' ? '' : match[2] || meta.defaultUnit;
    return { num: Number.isNaN(num) ? 0 : num, unit };
  }

  function stepNumericValue(raw, delta, entry, shiftKey, altKey) {
    const { meta, min, max, step: customStep } = entry;
    const { num, unit } = parseNumericParts(raw, meta);

    let baseStep = customStep != null ? customStep : 1;
    let mult = 1;
    if (meta.kind === 'integer') {
      mult = shiftKey ? 10 : 1;
    } else {
      mult = shiftKey ? 10 : altKey ? 0.1 : 1;
    }

    let next = num + delta * baseStep * mult;
    next = meta.kind === 'integer' ? Math.round(next) : roundPrecision(next);

    if (meta.kind === 'number' || meta.kind === 'integer') {
      return next;
    }
    return `${next}${unit}`;
  }

  // ---------------------------------------------------------
  // Styles (Shadow DOM)
  // ---------------------------------------------------------
  const STYLES = `
    :host {
      all: initial;
      color-scheme: dark;
      --ctl-accent: #a398ff;
      --ctl-edge: #ffffff18;
      --ctl-surface: #ffffff0c;
      --ctl-mono: ui-monospace, 'SF Mono', Menlo, monospace;
      position: fixed;
      inset: 0;
      pointer-events: none;
      z-index: 2147483647;
      font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, Inter, sans-serif;
      font-size: 12px;
      color: #e4e4e7;
      -webkit-font-smoothing: antialiased;
    }

    * {
      box-sizing: border-box;
    }

    button:focus-visible, .slider-input:focus-visible {
      outline: 2px solid var(--ctl-accent);
      outline-offset: 2px;
    }

    .toggle-btn {
      pointer-events: auto;
      position: fixed;
      right: 16px;
      bottom: 16px;
      width: 34px;
      height: 34px;
      border-radius: 10px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(24, 24, 27, 0.92);
      color: #f4f4f5;
      display: grid;
      place-items: center;
      cursor: pointer;
      box-shadow: 0 8px 24px rgba(0, 0, 0, 0.36), 0 1px 2px rgba(0, 0, 0, 0.3);
      backdrop-filter: blur(12px);
      -webkit-backdrop-filter: blur(12px);
      transition: transform 140ms ease, background 140ms ease, border-color 140ms ease;
      padding: 0;
    }

    .toggle-btn:hover {
      background: rgba(39, 39, 42, 0.96);
      border-color: rgba(255, 255, 255, 0.24);
      transform: translateY(-1px);
    }

    .toggle-btn:active {
      transform: scale(0.95);
    }

    .toggle-btn[aria-expanded="true"] {
      background: #27272a;
      border-color: rgba(99, 102, 241, 0.6);
    }

    .toggle-badge {
      position: absolute;
      top: -5px;
      right: -5px;
      min-width: 16px;
      height: 16px;
      padding: 0 4px;
      border-radius: 999px;
      background: #6366f1;
      color: #fff;
      font-size: 10px;
      font-weight: 600;
      display: none;
      align-items: center;
      justify-content: center;
      box-shadow: 0 2px 6px rgba(0, 0, 0, 0.35);
    }

    .toggle-badge.visible {
      display: inline-flex;
    }

    .panel {
      pointer-events: auto;
      position: fixed;
      right: 16px;
      bottom: 60px;
      width: min(368px, calc(100vw - 32px));
      max-height: min(640px, calc(100dvh - 72px));
      display: flex;
      flex-direction: column;
      border-radius: 16px;
      border: 1px solid #ffffff24;
      background: #19191df7;
      backdrop-filter: blur(16px);
      -webkit-backdrop-filter: blur(16px);
      box-shadow: inset 0 1px #ffffff0d, 0 16px 48px #0005, 0 3px 10px #0003;
      overflow: hidden;
      opacity: 0;
      transform: translateY(8px) scale(0.98);
      pointer-events: none;
      transition: opacity 150ms ease, transform 150ms ease;
    }

    .panel.open {
      opacity: 1;
      transform: translateY(0) scale(1);
      pointer-events: auto;
    }

    .panel.dragging {
      transition: none;
      user-select: none;
    }

    .header {
      touch-action: none;
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 8px;
      padding: 12px 14px 12px 18px;
      border-bottom: 1px solid rgba(255, 255, 255, 0.08);
      cursor: grab;
      user-select: none;
      background: rgba(255, 255, 255, 0.02);
    }

    .header:active {
      cursor: grabbing;
    }

    .header-left {
      display: flex;
      align-items: center;
      gap: 8px;
      min-width: 0;
    }

    .header-left::before {
      content: '';
      width: 12px;
      height: 18px;
      background: radial-gradient(circle, #9999a6 1.2px, transparent 1.5px) 0 0 / 6px 6px;
    }

    .title {
      font-weight: 600;
      font-size: 14px;
      letter-spacing: 0.01em;
      color: #fafafa;
    }

    .count-pill {
      font-size: 10px;
      font-weight: 500;
      padding: 1px 6px;
      border-radius: 999px;
      background: rgba(255, 255, 255, 0.08);
      color: #a1a1aa;
    }

    .header-actions {
      display: flex;
      align-items: center;
      gap: 4px;
    }

    .icon-btn {
      width: 24px;
      height: 24px;
      border-radius: 6px;
      border: none;
      background: transparent;
      color: #a1a1aa;
      display: grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      transition: background 120ms ease, color 120ms ease;
    }

    .icon-btn:hover {
      background: rgba(255, 255, 255, 0.08);
      color: #fafafa;
    }

    .icon-btn:disabled {
      opacity: 0.35;
      cursor: default;
      pointer-events: none;
    }

    .list {
      flex: 1;
      overscroll-behavior: contain;
      overflow-y: auto;
      padding: 8px;
      scrollbar-width: thin;
      scrollbar-color: rgba(255, 255, 255, 0.16) transparent;
    }

    .list::-webkit-scrollbar {
      width: 6px;
    }

    .list::-webkit-scrollbar-thumb {
      background: rgba(255, 255, 255, 0.16);
      border-radius: 999px;
    }

    .empty {
      padding: 28px 16px;
      text-align: center;
      color: #71717a;
      line-height: 1.5;
    }

    .applied-state {
      display: none;
      flex-direction: column;
      align-items: center;
      justify-content: center;
      gap: 10px;
      padding: 36px 20px;
      text-align: center;
    }

    .applied-icon {
      width: 36px;
      height: 36px;
      border-radius: 999px;
      background: rgba(16, 185, 129, 0.16);
      border: 1px solid rgba(16, 185, 129, 0.45);
      color: #34d399;
      display: grid;
      place-items: center;
    }

    .applied-title {
      font-size: 13px;
      font-weight: 600;
      color: #fafafa;
    }

    .applied-desc {
      font-size: 11.5px;
      color: #a1a1aa;
      line-height: 1.45;
      max-width: 240px;
    }

    .panel.applied .list,
    .panel.applied .count-pill,
    .panel.applied .footer,
    .panel.applied .reset-all-btn {
      display: none;
    }

    .panel.applied .applied-state {
      display: flex;
    }

    .row {
      display: grid;
      grid-template-columns: minmax(0, 2fr) minmax(0, 3fr);
      align-items: center;
      gap: 10px;
      padding: 6px 8px;
      border-radius: 9px;
      transition: background 100ms ease;
    }

    .row:hover {
      background: rgba(255, 255, 255, 0.03);
    }

    .group {
      display: flex;
      flex-direction: column;
    }

    .group[data-depth="0"] {
      margin-top: 8px;
      padding-top: 8px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
    }

    .list > .group[data-depth="0"]:first-child {
      margin-top: 0;
      padding-top: 0;
      border-top: none;
    }

    .group[data-depth="1"] {
      margin-top: 4px;
    }

    .group:not([data-depth="0"]):not([data-depth="1"]) {
      margin-top: 2px;
    }

    .group-header {
      display: flex;
      align-items: center;
      gap: 4px;
      min-width: 0;
    }

    .group-toggle {
      flex: 1;
      min-width: 0;
      display: flex;
      align-items: center;
      gap: 6px;
      padding: 5px 8px;
      border: none;
      border-radius: 7px;
      background: transparent;
      color: #f4f4f8;
      font: inherit;
      font-size: 11.5px;
      font-weight: 600;
      letter-spacing: 0.01em;
      text-align: left;
      cursor: pointer;
      user-select: none;
      transition: background 100ms ease, color 100ms ease;
    }

    .group-toggle:hover {
      background: rgba(255, 255, 255, 0.04);
    }

    .group[data-depth="1"] > .group-header .group-toggle {
      padding: 4px 8px;
      font-size: 11px;
      font-weight: 600;
      color: #a1a1aa;
    }

    .group:not([data-depth="0"]):not([data-depth="1"]) > .group-header .group-toggle {
      padding: 3px 8px;
      font-size: 10.5px;
      font-weight: 500;
      letter-spacing: 0.04em;
      text-transform: uppercase;
      color: #7c7c88;
    }

    .group-chevron {
      flex-shrink: 0;
      color: #71717a;
      transition: transform 140ms ease;
    }

    .group.collapsed > .group-header .group-chevron {
      transform: rotate(-90deg);
    }

    .group-title {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .group-mod-dot {
      display: none;
      width: 5px;
      height: 5px;
      border-radius: 999px;
      background: var(--ctl-accent);
      flex-shrink: 0;
    }

    .group.has-modified > .group-header .group-mod-dot {
      display: inline-block;
    }

    .group-reset-btn {
      width: 22px;
      height: 22px;
      border-radius: 6px;
      color: var(--ctl-accent);
      display: none;
      place-items: center;
      background: transparent;
      flex-shrink: 0;
      border: none;
      padding: 0;
      margin-right: 4px;
      cursor: pointer;
      transition: background 120ms ease;
    }

    .group.has-modified > .group-header .group-reset-btn {
      display: grid;
    }

    .group-reset-btn:hover {
      background: #a398ff20;
    }

    .group-body {
      display: flex;
      flex-direction: column;
    }

    .group.collapsed > .group-body {
      display: none;
    }

    .label-wrap {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .mod-dot {
      order: 1;
      width: 22px;
      height: 22px;
      border-radius: 6px;
      color: var(--ctl-accent);
      display: none;
      place-items: center;
      background: transparent;
      flex-shrink: 0;
      border: none;
      padding: 0;
      cursor: pointer;
      transition: background 120ms ease;
    }

    .row.modified .mod-dot {
      display: grid;
    }

    .mod-dot:hover {
      background: #a398ff20;
    }

    .prop-label {
      display: flex;
      flex-direction: column;
      min-width: 0;
      flex: 1;
      user-select: none;
    }

    .prop-name {
      font-size: 12.5px;
      font-weight: 500;
      color: #d7d7df;
      line-height: 1.3;
      overflow-wrap: anywhere;
    }

    .row.modified .prop-name { color: #c0baff; }

    @media (max-width: 360px) {
      .row { grid-template-columns: minmax(0, 1fr) 56%; gap: 6px; }
      .label-wrap { gap: 2px; }
      .prop-name { font-size: 12px; }
    }

    .control {
      display: flex;
      align-items: center;
      gap: 6px;
      min-width: 0;
    }

    .text-input, .select-input, .color-wrap, .cp-field-input {
      width: 100%;
      height: 30px;
      padding: 0 9px;
      border-radius: 7px;
      border: 1px solid var(--ctl-edge);
      background: var(--ctl-surface);
      color: #f4f4f5;
      font: 12px var(--ctl-mono);
      font-variant-numeric: tabular-nums;
      text-overflow: ellipsis;
      caret-color: var(--ctl-accent);
      outline: none;
      min-width: 0;
      transition: border-color 120ms ease, background 120ms ease;
    }

    .slider-wrap {
      display: flex;
      align-items: center;
      gap: 8px;
      width: 100%;
    }

    .slider-input {
      -webkit-appearance: none;
      appearance: none;
      flex: 1;
      min-width: 0;
      width: 0;
      height: 28px;
      border-radius: 6px;
      background: transparent;
      --track: linear-gradient(to right, var(--ctl-accent) var(--fill), #ffffff24 var(--fill));
      cursor: pointer;
      margin: 0;
    }

    .slider-input::-webkit-slider-runnable-track {
      height: 4px;
      border-radius: 4px;
      background: var(--track);
    }

    .slider-input::-webkit-slider-thumb {
      -webkit-appearance: none;
      appearance: none;
      width: 14px;
      height: 14px;
      margin-top: -5px;
      border-radius: 999px;
      background: #fafaff;
      border: 1px solid #0002;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      cursor: pointer;
      transition: transform 100ms ease, background 100ms ease;
    }

    .slider-input:active::-webkit-slider-thumb {
      transform: scale(1.12);
      box-shadow: 0 0 0 4px #a398ff33;
    }

    .slider-input::-moz-range-track {
      height: 4px;
      border-radius: 999px;
      background: var(--track);
    }

    .slider-input::-moz-range-thumb {
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: #fafaff;
      border: 1px solid #0002;
      box-shadow: 0 1px 4px rgba(0, 0, 0, 0.45);
      cursor: pointer;
    }

    .text-input.small-input {
      width: 68px;
      flex-shrink: 0;
      padding: 0 4px;
      text-align: center;
    }

    .knob-wrap {
      display: flex;
      align-items: center;
      justify-content: flex-end;
      gap: 8px;
      width: 100%;
    }

    .knob {
      position: relative;
      width: 28px;
      height: 28px;
      flex-shrink: 0;
      border-radius: 999px;
      border: 1px solid #ffffff38;
      background: radial-gradient(circle, var(--ctl-accent) 2px, #37373f 2.5px, #27272e 100%);
      box-shadow: inset 0 1px 2px rgba(255, 255, 255, 0.12), 0 2px 6px rgba(0, 0, 0, 0.4);
      cursor: grab;
      touch-action: none;
      transition: border-color 120ms ease, box-shadow 120ms ease;
    }

    .knob:hover {
      border-color: rgba(129, 140, 248, 0.75);
    }

    .knob.dragging {
      cursor: grabbing;
      border-color: #818cf8;
      box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.35), 0 2px 6px rgba(0, 0, 0, 0.45);
    }

    .knob-pointer {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }

    .knob-pointer::after {
      content: '';
      position: absolute;
      top: 3px;
      left: 50%;
      width: 2px;
      height: 8px;
      border-radius: 999px;
      background: #a5b4fc;
      transform: translateX(-50%);
      box-shadow: 0 0 4px rgba(129, 140, 248, 0.75);
    }

    :is(.text-input,.select-input,.color-wrap,.cp-field-input):hover {
      border-color: #ffffff38;
    }

    :is(.text-input,.select-input,.color-wrap,.cp-field-input):focus-within {
      border-color: var(--ctl-accent);
      box-shadow: 0 0 0 3px #a398ff20;
      background-color: #141417;
      text-overflow: clip;
    }

    .select-input {
      appearance: none;
      padding-right: 28px;
      font-family: inherit;
      background-image: url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 12 12'%3E%3Cpath d='M2 4l4 4 4-4' fill='none' stroke='%23c0bfcc' stroke-width='1.5'/%3E%3C/svg%3E");
      background-repeat: no-repeat;
      background-position: right 9px center;
      background-size: 12px;
      cursor: pointer;
    }

    .select-input option {
      background: #18181b;
      color: #f4f4f5;
    }

    .bool-wrap {
      display: flex;
      min-height: 30px;
      align-items: center;
      justify-content: flex-end;
      width: 100%;
    }

    .bool-switch {
      position: relative;
      width: 36px;
      height: 20px;
      border-radius: 999px;
      border: 1px solid rgba(255, 255, 255, 0.14);
      background: rgba(255, 255, 255, 0.08);
      cursor: pointer;
      padding: 0;
      transition: background 140ms ease, border-color 140ms ease;
    }

    .bool-switch[aria-checked="true"] {
      background: #8374f7;
      border-color: var(--ctl-accent);
    }

    .bool-knob {
      position: absolute;
      top: 2px;
      left: 2px;
      width: 14px;
      height: 14px;
      border-radius: 999px;
      background: #fff;
      box-shadow: 0 1px 3px rgba(0, 0, 0, 0.35);
      transition: transform 140ms ease;
    }

    .bool-switch[aria-checked="true"] .bool-knob {
      transform: translateX(16px);
    }

    .color-wrap {
      position: relative;
      display: flex;
      align-items: center;
      gap: 8px;
      padding-left: 4px;
    }

    .color-wrap > .text-input {
      background: none;
      border: none;
      box-shadow: none;
      padding: 0;
      height: 100%;
      font-size: 11.5px;
    }

    .color-wrap > button {
      width: 22px;
      height: 20px;
      border-radius: 4px;
    }

    .color-wrap[data-summary]:has(input:not(:focus))::after {
      content: attr(data-summary);
      position: absolute;
      left: 35px;
      right: 8px;
      white-space: nowrap;
      overflow: hidden;
      text-overflow: ellipsis;
      pointer-events: none;
      font: 12px system-ui, sans-serif;
    }

    .color-wrap[data-summary] input:not(:focus) { color: transparent; }

    .color-swatch {
      position: relative;
      width: 26px;
      height: 26px;
      flex-shrink: 0;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      overflow: hidden;
      padding: 0;
      cursor: pointer;
      background-color: transparent;
      background-image:
        linear-gradient(45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(-45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #3f3f46 75%),
        linear-gradient(-45deg, transparent 75%, #3f3f46 75%);
      background-size: 8px 8px;
      background-position: 0 0, 0 4px, 4px -4px, -4px 0;
      transition: border-color 120ms ease;
    }

    .color-swatch:hover {
      border-color: rgba(255, 255, 255, 0.45);
    }

    .color-swatch.active {
      border-color: #818cf8;
      box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.35);
    }

    .color-swatch-fill {
      position: absolute;
      inset: 0;
      pointer-events: none;
    }

    .footer {
      display: none;
      align-items: center;
      gap: 8px;
      padding: 10px 12px;
      border-top: 1px solid rgba(255, 255, 255, 0.08);
      background: rgba(255, 255, 255, 0.02);
    }

    .footer.visible {
      display: flex;
    }

    .apply-btn {
      flex: 1;
      height: 36px;
      border-radius: 9px;
      border: 1px solid #ffffff30;
      background: var(--ctl-accent);
      color: #16132c;
      font: 600 13px system-ui, sans-serif;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      transition: background 120ms ease, border-color 120ms ease, opacity 120ms ease;
    }

    .apply-btn:hover:not(:disabled) {
      background: #b6afff;
    }

    .apply-btn:disabled {
      opacity: 0.4;
      cursor: default;
      border-color: rgba(255, 255, 255, 0.1);
      background: rgba(255, 255, 255, 0.04);
      color: #a1a1aa;
    }

    /* Popovers */
    .color-popover { z-index: 1; }
    .color-popover,
    .easing-popover,
    .bg-popover {
      pointer-events: auto;
      position: fixed;
      width: 256px;
      padding: 12px;
      border-radius: 14px;
      border: 1px solid #ffffff24;
      background: #1e1e23fa;
      max-height: calc(100dvh - 16px);
      overflow-y: auto;
      overscroll-behavior: contain;
      backdrop-filter: blur(18px);
      -webkit-backdrop-filter: blur(18px);
      box-shadow: 0 20px 50px rgba(0, 0, 0, 0.58), 0 0 0 1px rgba(0, 0, 0, 0.45);
      display: none;
      flex-direction: column;
      gap: 10px;
      user-select: none;
    }

    .color-popover.open,
    .easing-popover.open,
    .bg-popover.open {
      display: flex;
    }

    .cp-sv {
      position: relative;
      width: 100%;
      height: 140px;
      border-radius: 8px;
      cursor: crosshair;
      overflow: hidden;
      border: 1px solid rgba(255, 255, 255, 0.12);
      touch-action: none;
      background: #18181b;
    }

    .cp-plane-canvas {
      display: block;
      width: 100%;
      height: 100%;
    }

    .cp-plane-axes {
      position: absolute;
      bottom: 5px;
      right: 6px;
      padding: 1px 5px;
      border-radius: 4px;
      background: rgba(0, 0, 0, 0.55);
      color: rgba(255, 255, 255, 0.78);
      font-size: 9px;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
      pointer-events: none;
    }

    .cp-sv-thumb {
      position: absolute;
      width: 14px;
      height: 14px;
      border-radius: 999px;
      border: 2px solid #fff;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 2px 5px rgba(0, 0, 0, 0.5);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }

    .cp-sliders {
      display: flex;
      flex-direction: column;
      gap: 8px;
    }

    .cp-slider-row {
      display: grid;
      grid-template-columns: 20px 1fr;
      align-items: center;
      gap: 6px;
    }

    .cp-slider-label {
      font-size: 9.5px;
      font-weight: 600;
      color: #a1a1aa;
      text-align: center;
      font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace;
    }

    .cp-slider {
      position: relative;
      height: 12px;
      border-radius: 999px;
      cursor: ew-resize;
      border: 1px solid rgba(255, 255, 255, 0.12);
      touch-action: none;
    }

    .cp-slider-canvas {
      display: block;
      width: 100%;
      height: 100%;
      border-radius: 999px;
      pointer-events: none;
    }

    .cp-alpha {
      background-image:
        linear-gradient(45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(-45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #3f3f46 75%),
        linear-gradient(-45deg, transparent 75%, #3f3f46 75%);
      background-size: 8px 8px;
      background-position: 0 0, 0 4px, 4px -4px, -4px 0;
      overflow: visible;
    }

    .cp-alpha-grad {
      position: absolute;
      inset: 0;
      border-radius: 999px;
      pointer-events: none;
    }

    .cp-slider-thumb {
      position: absolute;
      top: 50%;
      width: 14px;
      height: 14px;
      border-radius: 999px;
      border: 2px solid #fff;
      background: #18181b;
      box-shadow: 0 0 0 1px rgba(0, 0, 0, 0.55), 0 2px 4px rgba(0, 0, 0, 0.45);
      transform: translate(-50%, -50%);
      pointer-events: none;
    }

    .cp-formats {
      display: grid;
      grid-template-columns: repeat(4, 1fr);
      gap: 3px;
      padding: 2px;
      border-radius: 7px;
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }

    .cp-format-btn {
      height: 22px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #a1a1aa;
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.03em;
      cursor: pointer;
      padding: 0;
      transition: background 120ms ease, color 120ms ease;
    }

    .cp-format-btn:hover {
      color: #e4e4e7;
    }

    .cp-format-btn.active {
      background: rgba(99, 102, 241, 0.28);
      color: #e0e7ff;
    }

    .cp-channels {
      display: grid;
      gap: 5px;
    }

    .cp-channels.cols-2 {
      grid-template-columns: minmax(0, 1.8fr) minmax(0, 1fr);
    }

    .cp-channels.cols-3 {
      grid-template-columns: repeat(3, minmax(0, 1fr));
    }

    .cp-channels.cols-4 {
      grid-template-columns: repeat(4, minmax(0, 1fr));
    }

    .cp-field {
      display: flex;
      flex-direction: column;
      gap: 3px;
      min-width: 0;
    }

    .cp-field-input {
      padding: 0 3px;
      font-size: 11px;
      text-align: center;
    }

    .cp-field-label {
      font-size: 10.5px;
      color: #b2b2bf;
      text-align: center;
      font-weight: 500;
      letter-spacing: 0.04em;
    }

    /* Easing / Timing Function Editor */
    .easing-btn,
    .bg-swatch {
      position: relative;
      width: 26px;
      height: 26px;
      flex-shrink: 0;
      border-radius: 6px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      background: rgba(0, 0, 0, 0.34);
      color: #a5b4fc;
      display: grid;
      place-items: center;
      cursor: pointer;
      padding: 0;
      overflow: hidden;
      transition: border-color 120ms ease;
    }

    .easing-btn:hover,
    .bg-swatch:hover {
      border-color: rgba(255, 255, 255, 0.45);
    }

    .easing-btn.active,
    .bg-swatch.active {
      border-color: #818cf8;
      box-shadow: 0 0 0 2px rgba(99, 102, 241, 0.35);
    }

    .bg-swatch {
      background-image:
        linear-gradient(45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(-45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #3f3f46 75%),
        linear-gradient(-45deg, transparent 75%, #3f3f46 75%);
      background-size: 8px 8px;
      background-position: 0 0, 0 4px, 4px -4px, -4px 0;
    }

    .bg-swatch-fill {
      position: absolute;
      inset: 0;
      background-size: cover;
      background-position: center;
      pointer-events: none;
    }

    .ez-tabs {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 3px;
      padding: 2px;
      border-radius: 7px;
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }

    .ez-tab-btn {
      height: 22px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #a1a1aa;
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      letter-spacing: 0.02em;
      cursor: pointer;
      padding: 0;
      transition: background 120ms ease, color 120ms ease;
    }

    .ez-tab-btn:hover {
      color: #e4e4e7;
    }

    .ez-tab-btn.active {
      background: rgba(99, 102, 241, 0.28);
      color: #e0e7ff;
    }

    .ez-graph {
      width: 100%;
      height: 176px;
      border-radius: 8px;
      background: rgba(0, 0, 0, 0.38);
      border: 1px solid rgba(255, 255, 255, 0.1);
      touch-action: none;
      overflow: visible;
    }

    .ez-handle {
      cursor: grab;
    }

    .ez-handle:active {
      cursor: grabbing;
    }

    .ez-preview-bar {
      position: relative;
      height: 20px;
      border-radius: 999px;
      background: rgba(0, 0, 0, 0.38);
      border: 1px solid rgba(255, 255, 255, 0.08);
      padding: 3px 10px;
      cursor: pointer;
    }

    .ez-preview-dot {
      position: absolute;
      top: 50%;
      left: 10px;
      width: 12px;
      height: 12px;
      border-radius: 999px;
      background: #818cf8;
      box-shadow: 0 0 10px rgba(99, 102, 241, 0.7);
      transform: translate(-50%, -50%);
    }

    .ez-presets {
      display: grid;
      grid-template-columns: repeat(3, 1fr);
      gap: 4px;
    }

    .ez-presets.cols-4 {
      grid-template-columns: repeat(4, 1fr);
    }

    .ez-preset-btn {
      height: 22px;
      border-radius: 5px;
      border: 1px solid rgba(255, 255, 255, 0.09);
      background: rgba(255, 255, 255, 0.04);
      color: #d4d4d8;
      font-family: inherit;
      font-size: 10px;
      cursor: pointer;
      padding: 0 4px;
      transition: background 120ms ease, border-color 120ms ease;
    }

    .ez-preset-btn:hover {
      background: rgba(99, 102, 241, 0.22);
      border-color: rgba(99, 102, 241, 0.5);
      color: #fff;
    }

    /* Background-Image Editor */
    .bg-popover {
      width: 274px;
    }

    .bg-preview {
      width: 100%;
      height: 76px;
      border-radius: 8px;
      border: 1px solid rgba(255, 255, 255, 0.12);
      background-image:
        linear-gradient(45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(-45deg, #3f3f46 25%, transparent 25%),
        linear-gradient(45deg, transparent 75%, #3f3f46 75%),
        linear-gradient(-45deg, transparent 75%, #3f3f46 75%);
      background-size: 10px 10px;
      background-position: 0 0, 0 5px, 5px -5px, -5px 0;
      position: relative;
      overflow: hidden;
    }

    .bg-preview-fill {
      position: absolute;
      inset: 0;
      background-size: cover;
      background-position: center;
    }

    .bg-tabs {
      display: grid;
      grid-template-columns: repeat(5, 1fr);
      gap: 2px;
      padding: 2px;
      border-radius: 7px;
      background: rgba(0, 0, 0, 0.35);
      border: 1px solid rgba(255, 255, 255, 0.07);
    }

    .bg-tab-btn {
      height: 22px;
      border: none;
      border-radius: 5px;
      background: transparent;
      color: #a1a1aa;
      font-family: inherit;
      font-size: 10px;
      font-weight: 600;
      cursor: pointer;
      padding: 0;
    }

    .bg-tab-btn.active {
      background: rgba(99, 102, 241, 0.28);
      color: #e0e7ff;
    }

    .bg-section {
      display: flex;
      flex-direction: column;
      gap: 7px;
    }

    .bg-inline-row {
      display: grid;
      grid-template-columns: 48px 1fr;
      align-items: center;
      gap: 8px;
    }

    .bg-inline-label {
      font-size: 10.5px;
      color: #a1a1aa;
    }

    .bg-stops {
      display: flex;
      flex-direction: column;
      gap: 5px;
      max-height: 140px;
      overflow-y: auto;
    }

    .bg-stop-row {
      display: grid;
      grid-template-columns: 24px 1fr 48px 20px;
      align-items: center;
      gap: 5px;
    }

    .bg-stop-swatch {
      width: 24px;
      height: 24px;
      border-radius: 5px;
      border: 1px solid rgba(255, 255, 255, 0.18);
      position: relative;
      overflow: hidden;
      padding: 0;
      cursor: pointer;
      background: transparent;
    }

    .bg-stop-remove {
      width: 20px;
      height: 20px;
      border-radius: 4px;
      border: none;
      background: transparent;
      color: #71717a;
      cursor: pointer;
      display: grid;
      place-items: center;
      padding: 0;
    }

    .bg-stop-remove:hover:not(:disabled) {
      background: rgba(244, 63, 94, 0.18);
      color: #fb7185;
    }

    .bg-stop-remove:disabled {
      opacity: 0.3;
      cursor: default;
    }

    .bg-add-btn,
    .bg-upload-btn {
      height: 26px;
      border-radius: 6px;
      border: 1px dashed rgba(255, 255, 255, 0.18);
      background: rgba(255, 255, 255, 0.03);
      color: #d4d4d8;
      font-family: inherit;
      font-size: 11px;
      cursor: pointer;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
    }

    .bg-add-btn:hover,
    .bg-upload-btn:hover {
      border-color: rgba(99, 102, 241, 0.6);
      background: rgba(99, 102, 241, 0.14);
      color: #fff;
    }
  `;

  // ---------------------------------------------------------
  // Global Registry (works before or after DOMContentLoaded)
  // ---------------------------------------------------------
  const entriesByKey = new Map();
  const entriesOrder = [];
  const rootNode = {
    kind: 'root',
    name: null,
    parent: null,
    depth: -1,
    children: [],
    groupsByName: new Map(),
  };
  let applyHandler = null;
  let bridgeUrl = null;
  let ui = null;

  function getGroupPath(groupNode) {
    const parts = [];
    let cur = groupNode;
    while (cur && cur.kind === 'group') {
      parts.push(cur.name);
      cur = cur.parent;
    }
    return parts.length ? parts.reverse().join(' / ') : null;
  }

  function createGroupNode(parentNode, name, options = {}) {
    if (typeof name !== 'string' || !name.trim()) {
      throw new Error('Tweak.group(name, options) requires a non-empty string name.');
    }
    const trimmed = name.trim();
    if (parentNode.groupsByName.has(trimmed)) {
      const existing = parentNode.groupsByName.get(trimmed);
      if (typeof options.collapsed === 'boolean') {
        existing.collapsed = options.collapsed;
        if (ui) ui.scheduleRender();
      }
      return existing;
    }

    const node = {
      kind: 'group',
      name: trimmed,
      parent: parentNode,
      depth: parentNode.depth + 1,
      collapsed: Boolean(options.collapsed),
      children: [],
      groupsByName: new Map(),
      el: null,
    };
    parentNode.groupsByName.set(trimmed, node);
    parentNode.children.push(node);
    if (ui) ui.scheduleRender();
    return node;
  }

  function resetGroupNode(node) {
    for (const child of node.children) {
      if (child.kind === 'entry') {
        if (child.modified) child.signal.reset();
      } else if (child.kind === 'group') {
        resetGroupNode(child);
      }
    }
  }

  function syncGroupStates(node) {
    let anyModified = false;
    for (const child of node.children) {
      if (child.kind === 'entry') {
        if (child.modified) anyModified = true;
      } else if (child.kind === 'group') {
        if (syncGroupStates(child)) anyModified = true;
      }
    }
    if (node.kind === 'group' && node.el) {
      node.el.classList.toggle('has-modified', anyModified);
    }
    return anyModified;
  }

  function makeGroupHandle(groupNode) {
    return {
      name: groupNode.name,
      define(key, config = {}) {
        return defineInScope(groupNode, key, config);
      },
      group(childName, childOptions = {}) {
        return makeGroupHandle(createGroupNode(groupNode, childName, childOptions));
      },
      reset() {
        resetGroupNode(groupNode);
      },
    };
  }

  function resolveGroupOption(baseScope, groupOpt) {
    if (!groupOpt) return baseScope;
    const segments = Array.isArray(groupOpt)
      ? groupOpt
      : typeof groupOpt === 'string'
        ? [groupOpt]
        : [];
    let scope = baseScope;
    for (const seg of segments) {
      if (typeof seg === 'string' && seg.trim()) {
        scope = createGroupNode(scope, seg);
      }
    }
    return scope;
  }

  async function detectBridge() {
    const candidates = [];
    if (SCRIPT_BRIDGE_URL) {
      candidates.push(SCRIPT_BRIDGE_URL.replace(/\/+$/, ''));
    }
    if (SCRIPT_ORIGIN && !candidates.includes(SCRIPT_ORIGIN)) {
      candidates.push(SCRIPT_ORIGIN);
    }

    for (const base of candidates) {
      try {
        const res = await fetch(`${base}/__tweak/ping`, { method: 'GET', cache: 'no-store' });
        if (res.ok) {
          bridgeUrl = `${base}/__tweak/apply`;
          if (ui) ui.updateSummary();
          return;
        }
      } catch {
        // Bridge not available at this origin
      }
    }
  }

  function syncEntryState(entry, nextVal) {
    entry.modified = !Object.is(nextVal, entry.originalValue);
    if (entry.rowEl) {
      entry.rowEl.classList.toggle('modified', entry.modified);
    }
    if (entry.syncUI) {
      entry.syncUI(nextVal);
    }
    if (ui) ui.updateSummary();
  }

  function defineInScope(baseScope, key, config = {}) {
    if (typeof key !== 'string' || !key.trim()) {
      throw new Error('Tweak.define(key, config) requires a non-empty string key.');
    }

    const scopeNode = config.group ? resolveGroupOption(baseScope, config.group) : baseScope;
    const initialVal = config.value !== undefined ? config.value : '';
    const meta = resolveControlMeta({ ...config, value: initialVal });

    if (entriesByKey.has(key)) {
      const existing = entriesByKey.get(key);
      existing.meta = meta;
      existing.label = config.label || key.replace(/^--/, '');
      existing.min = typeof config.min === 'number' ? config.min : null;
      existing.max = typeof config.max === 'number' ? config.max : null;
      existing.step = typeof config.step === 'number' ? config.step : null;
      existing.originalValue = initialVal;
      existing.signal._setInitial(initialVal);
      existing.signal.value = initialVal;
      if (ui) ui.scheduleRender();
      return existing.signal;
    }

    const entry = {
      kind: 'entry',
      key,
      parent: scopeNode,
      group: getGroupPath(scopeNode),
      meta,
      label: config.label || key.replace(/^--/, ''),
      min: typeof config.min === 'number' ? config.min : null,
      max: typeof config.max === 'number' ? config.max : null,
      step: typeof config.step === 'number' ? config.step : null,
      originalValue: initialVal,
      modified: false,
      rowEl: null,
      syncUI: null,
      signal: null,
    };

    entry.signal = createSignal(initialVal, (next) => {
      syncEntryState(entry, next);
    });

    entriesByKey.set(key, entry);
    entriesOrder.push(entry);
    scopeNode.children.push(entry);

    if (ui) ui.scheduleRender();
    return entry.signal;
  }

  function define(key, config = {}) {
    return defineInScope(rootNode, key, config);
  }

  function group(name, options = {}) {
    return makeGroupHandle(createGroupNode(rootNode, name, options));
  }

  function getChanges() {
    return entriesOrder
      .filter((e) => e.modified)
      .map((e) => ({
        key: e.key,
        ...(e.group ? { group: e.group } : {}),
        from: e.originalValue,
        to: e.signal.peek(),
      }));
  }

  function getAllValues() {
    return Object.fromEntries(entriesOrder.map((e) => [e.key, e.signal.peek()]));
  }

  function formatChangesForAI(changes) {
    const lines = ['Finalize the Tweak values:'];
    if (changes.length > 0) {
      lines.push('', 'Apply these calibrated values:');
      for (const c of changes) {
        lines.push(`- ${c.key}: ${c.from} -> ${c.to}`);
      }
      lines.push(
        '',
        'Keep all other controls at their initial values, inline the final values directly into the CSS/JS, and remove tweak.js and all Tweak.* calls.'
      );
    } else {
      lines.push(
        '',
        'Keep all controls at their initial values, inline them directly into the CSS/JS, and remove tweak.js and all Tweak.* calls.'
      );
    }
    return lines.join('\n');
  }

  function resetAll() {
    for (const entry of entriesOrder) {
      if (entry.modified) entry.signal.reset();
    }
  }

  function onApply(fn) {
    applyHandler = typeof fn === 'function' ? fn : null;
    if (ui) ui.updateSummary();
  }

  // ---------------------------------------------------------
  // UI Initialization
  // ---------------------------------------------------------
  function initUI() {
    if (ui || !document.body) return;

    const host = document.createElement('div');
    host.id = 'tweak-panel-host';
    const shadow = host.attachShadow({ mode: 'open' });

    const styleEl = document.createElement('style');
    styleEl.textContent = STYLES;
    shadow.appendChild(styleEl);

    const toggleBtn = document.createElement('button');
    toggleBtn.className = 'toggle-btn';
    toggleBtn.type = 'button';
    toggleBtn.title = 'Tweak';
    toggleBtn.setAttribute('aria-label', 'Toggle Tweak Panel');
    toggleBtn.setAttribute('aria-expanded', 'false');
    toggleBtn.innerHTML = `
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke-linecap="round">
        <line x1="3.5" y1="6" x2="20.5" y2="6" stroke="currentColor" stroke-width="2.2" opacity="0.24"></line>
        <line x1="3.5" y1="6" x2="9.5" y2="6" stroke="#a398ff" stroke-width="2.2"></line>
        <circle cx="9.5" cy="6" r="2.5" fill="currentColor"></circle>
        <line x1="3.5" y1="12" x2="20.5" y2="12" stroke="currentColor" stroke-width="2.2" opacity="0.24"></line>
        <line x1="3.5" y1="12" x2="16" y2="12" stroke="#38bdf8" stroke-width="2.2"></line>
        <circle cx="16" cy="12" r="2.5" fill="currentColor"></circle>
        <line x1="3.5" y1="18" x2="20.5" y2="18" stroke="currentColor" stroke-width="2.2" opacity="0.24"></line>
        <line x1="3.5" y1="18" x2="11.5" y2="18" stroke="#f472b6" stroke-width="2.2"></line>
        <circle cx="11.5" cy="18" r="2.5" fill="currentColor"></circle>
      </svg>
      <span class="toggle-badge">0</span>
    `;
    const toggleBadge = toggleBtn.querySelector('.toggle-badge');

    const panel = document.createElement('div');
    panel.className = 'panel';
    panel.inert = true;
    panel.setAttribute('role', 'dialog');
    panel.setAttribute('aria-label', 'Tweak Panel');
    panel.innerHTML = `
      <div class="header">
        <div class="header-left">
          <span class="title">Tweak</span>
          <span class="count-pill">0</span>
        </div>
        <div class="header-actions">
          <button class="icon-btn reset-all-btn" type="button" title="Reset all changes" disabled>
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"></path>
              <path d="M3 3v5h5"></path>
            </svg>
          </button>
          <button class="icon-btn close-btn" type="button" title="Close">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
              <line x1="18" y1="6" x2="6" y2="18"></line>
              <line x1="6" y1="6" x2="18" y2="18"></line>
            </svg>
          </button>
        </div>
      </div>
      <div class="list"></div>
      <div class="footer">
        <button class="apply-btn" type="button">Apply</button>
      </div>
      <div class="applied-state" role="status">
        <div class="applied-icon">
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round">
            <polyline points="20 6 9 17 4 12"></polyline>
          </svg>
        </div>
        <div class="applied-title">Changes applied</div>
        <div class="applied-desc">Your calibrated values have been sent to the agent.</div>
      </div>
    `;

    const colorPopover = document.createElement('div');
    colorPopover.className = 'color-popover';
    colorPopover.setAttribute('role', 'dialog');
    colorPopover.setAttribute('aria-label', 'Color picker');
    colorPopover.innerHTML = `
      <div class="cp-sv">
        <canvas class="cp-plane-canvas" width="140" height="84"></canvas>
        <span class="cp-plane-axes"></span>
        <div class="cp-sv-thumb"></div>
      </div>
      <div class="cp-sliders">
        <div class="cp-slider-row">
          <span class="cp-slider-label cp-s1-label">H</span>
          <div class="cp-slider cp-s1">
            <canvas class="cp-slider-canvas" width="180" height="8"></canvas>
            <div class="cp-slider-thumb cp-s1-thumb"></div>
          </div>
        </div>
        <div class="cp-slider-row">
          <span class="cp-slider-label">A</span>
          <div class="cp-slider cp-alpha">
            <div class="cp-alpha-grad"></div>
            <div class="cp-slider-thumb cp-alpha-thumb"></div>
          </div>
        </div>
      </div>
      <div class="cp-formats">
        <button class="cp-format-btn" type="button" data-fmt="hex">HEX</button>
        <button class="cp-format-btn" type="button" data-fmt="rgb">RGB</button>
        <button class="cp-format-btn" type="button" data-fmt="hsl">HSL</button>
        <button class="cp-format-btn" type="button" data-fmt="oklch">OKLCH</button>
      </div>
      <div class="cp-channels"></div>
    `;

    const easingPopover = document.createElement('div');
    easingPopover.className = 'easing-popover';
    easingPopover.setAttribute('role', 'dialog');
    easingPopover.setAttribute('aria-label', 'Timing function editor');
    easingPopover.innerHTML = `
      <div class="ez-tabs">
        <button class="ez-tab-btn" type="button" data-ez-mode="bezier">Bezier</button>
        <button class="ez-tab-btn" type="button" data-ez-mode="spring">Spring</button>
        <button class="ez-tab-btn" type="button" data-ez-mode="bounce">Bounce</button>
      </div>
      <svg class="ez-graph" viewBox="0 0 220 176">
        <rect x="20" y="34" width="180" height="108" fill="none" stroke="rgba(255,255,255,0.08)" stroke-width="1" />
        <line x1="20" y1="142" x2="200" y2="34" stroke="rgba(255,255,255,0.12)" stroke-width="1" stroke-dasharray="3 3" />
        <line class="ez-line1" x1="20" y1="142" x2="65" y2="131" stroke="rgba(129,140,248,0.65)" stroke-width="1.5" />
        <line class="ez-line2" x1="200" y1="34" x2="65" y2="34" stroke="rgba(236,72,153,0.65)" stroke-width="1.5" />
        <path class="ez-curve" d="" fill="none" stroke="#f4f4f5" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" />
        <circle cx="20" cy="142" r="3.5" fill="#71717a" />
        <circle cx="200" cy="34" r="3.5" fill="#71717a" />
        <circle class="ez-handle ez-p1" cx="65" cy="131" r="6.5" fill="#6366f1" stroke="#fff" stroke-width="2" />
        <circle class="ez-handle ez-p2" cx="65" cy="34" r="6.5" fill="#ec4899" stroke="#fff" stroke-width="2" />
      </svg>
      <div class="ez-preview-bar" title="Click to replay">
        <div class="ez-preview-dot"></div>
      </div>
      <div class="ez-presets"></div>
      <div class="cp-channels ez-fields"></div>
    `;

    const bgPopover = document.createElement('div');
    bgPopover.className = 'bg-popover';
    bgPopover.setAttribute('role', 'dialog');
    bgPopover.setAttribute('aria-label', 'Background image editor');
    bgPopover.innerHTML = `
      <div class="bg-preview">
        <div class="bg-preview-fill"></div>
      </div>
      <div class="bg-tabs">
        <button class="bg-tab-btn" type="button" data-bg="linear">Linear</button>
        <button class="bg-tab-btn" type="button" data-bg="radial">Radial</button>
        <button class="bg-tab-btn" type="button" data-bg="conic">Conic</button>
        <button class="bg-tab-btn" type="button" data-bg="url">URL</button>
        <button class="bg-tab-btn" type="button" data-bg="none">None</button>
      </div>
      <div class="bg-section bg-body"></div>
    `;

    shadow.appendChild(panel);
    shadow.appendChild(colorPopover);
    shadow.appendChild(easingPopover);
    shadow.appendChild(bgPopover);
    shadow.appendChild(toggleBtn);
    document.body.appendChild(host);

    const header = panel.querySelector('.header');
    const countPill = panel.querySelector('.count-pill');
    const resetAllBtn = panel.querySelector('.reset-all-btn');
    const closeBtn = panel.querySelector('.close-btn');
    const listEl = panel.querySelector('.list');
    const footerEl = panel.querySelector('.footer');
    const applyBtn = panel.querySelector('.apply-btn');

    let isOpen = false;
    let isApplied = false;
    let hasBeenDragged = false;
    let renderScheduled = false;

    // Keep focused fields mounted while their own editor writes to the signal.
    let editingEntry = null;
    function commitEditor(entry, value) {
      editingEntry = entry;
      try {
        entry.signal.value = value;
      } finally {
        editingEntry = null;
      }
    }

    function positionPopover(popEl, anchorEl) {
      const panelRect = (anchorEl.closest('.bg-popover') || panel).getBoundingClientRect();
      const anchorRect = anchorEl.getBoundingClientRect();
      const popWidth = popEl.offsetWidth || 256;
      const popHeight = popEl.offsetHeight || 286;

      let left = panelRect.left - popWidth - 10;
      if (left < 8) left = panelRect.right + 10;
      if (left + popWidth > window.innerWidth - 8) {
        left = Math.max(8, window.innerWidth - popWidth - 8);
      }

      const top = clamp(anchorRect.top - 24, 8, Math.max(8, window.innerHeight - popHeight - 8));
      popEl.style.left = `${left}px`;
      popEl.style.top = `${top}px`;
    }

    function bindChannelStepping(input, opts, onChange) {
      input.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? 1 : -1;
        const baseStep = opts.step || 1;
        const mult = e.shiftKey ? 10 : e.altKey ? 0.1 : 1;
        const cur = parseFloat(input.value) || 0;
        const next = clamp(roundPrecision(cur + dir * baseStep * mult), opts.min, opts.max);
        input.value = String(opts.decimals != null ? Number(next.toFixed(opts.decimals)) : Math.round(next));
        onChange(next);
      });
    }

    function bindDragTrack(el, onPos) {
      el.addEventListener('pointerdown', (e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        el.setPointerCapture(e.pointerId);

        const handle = (ev) => {
          const rect = el.getBoundingClientRect();
          const x = clamp((ev.clientX - rect.left) / rect.width, 0, 1);
          const y = clamp((ev.clientY - rect.top) / rect.height, 0, 1);
          onPos(x, y);
        };
        handle(e);

        const onUp = (upEvent) => {
          try {
            el.releasePointerCapture(upEvent.pointerId);
          } catch {
            // ignore
          }
          el.removeEventListener('pointermove', handle);
          el.removeEventListener('pointerup', onUp);
          el.removeEventListener('pointercancel', onUp);
        };

        el.addEventListener('pointermove', handle);
        el.addEventListener('pointerup', onUp);
        el.addEventListener('pointercancel', onUp);
      });
    }

    // ---------------------------------------------------------
    // 1. Mode-Adaptive Color Picker (HEX, RGB, HSL, OKLCH)
    // ---------------------------------------------------------
    const cpSv = colorPopover.querySelector('.cp-sv');
    const cpPlaneCanvas = colorPopover.querySelector('.cp-plane-canvas');
    const cpPlaneCtx = cpPlaneCanvas.getContext('2d');
    const cpPlaneAxes = colorPopover.querySelector('.cp-plane-axes');
    const cpSvThumb = colorPopover.querySelector('.cp-sv-thumb');
    const cpS1 = colorPopover.querySelector('.cp-s1');
    const cpS1Label = colorPopover.querySelector('.cp-s1-label');
    const cpS1Canvas = colorPopover.querySelector('.cp-slider-canvas');
    const cpS1Ctx = cpS1Canvas.getContext('2d');
    const cpS1Thumb = colorPopover.querySelector('.cp-s1-thumb');
    const cpAlpha = colorPopover.querySelector('.cp-alpha');
    const cpAlphaGrad = colorPopover.querySelector('.cp-alpha-grad');
    const cpAlphaThumb = colorPopover.querySelector('.cp-alpha-thumb');
    const cpFormatBtns = Array.from(colorPopover.querySelectorAll('.cp-format-btn'));
    const cpChannels = colorPopover.querySelector('.cp-channels');

    const OKLCH_MAX_C = 0.37;
    let cpTarget = null;
    let cpState = {
      r: 0,
      g: 0,
      b: 0,
      a: 1,
      h: 0,
      s: 0,
      v: 0,
      hslH: 0,
      hslS: 0,
      hslL: 0,
      format: 'hex',
      oklch: { l: 50, c: 0.15, h: 260 },
    };

    function syncDerivedSpacesFromRgb(preserveOklch = false, preserveHsl = false) {
      const hsv = rgbToHsv(cpState.r, cpState.g, cpState.b);
      cpState.h = hsv.s > 0 ? hsv.h : cpState.h;
      cpState.s = hsv.s;
      cpState.v = hsv.v;
      if (!preserveHsl) {
        const hsl = rgbToHsl(cpState.r, cpState.g, cpState.b);
        cpState.hslH = hsl.s > 0 ? hsl.h : cpState.hslH;
        cpState.hslS = hsl.s;
        cpState.hslL = hsl.l;
      }
      if (!preserveOklch) {
        const ok = rgbToOklch(cpState.r, cpState.g, cpState.b);
        cpState.oklch = {
          l: ok.l,
          c: ok.c,
          h: ok.c > 0.001 ? ok.h : cpState.oklch.h,
        };
      }
    }

    function emitColorFromPicker() {
      if (!cpTarget) return;
      const formatted = formatCssColor(cpState);
      if (cpTarget.onCommit) {
        cpTarget.onCommit(formatted);
      } else {
        commitEditor(cpTarget.entry, formatted);
      }
    }

    function drawColorPlane() {
      if (!cpPlaneCtx) return;
      const w = cpPlaneCanvas.width;
      const h = cpPlaneCanvas.height;
      const img = cpPlaneCtx.createImageData(w, h);
      const data = img.data;
      const fmt = cpState.format;

      for (let py = 0; py < h; py++) {
        const ny = py / (h - 1);
        for (let px = 0; px < w; px++) {
          const nx = px / (w - 1);
          let r = 0;
          let g = 0;
          let b = 0;
          let dim = false;

          if (fmt === 'hex') {
            const rgb = hsvToRgb(cpState.h, nx, 1 - ny);
            r = rgb.r;
            g = rgb.g;
            b = rgb.b;
          } else if (fmt === 'rgb') {
            r = nx;
            g = 1 - ny;
            b = cpState.b;
          } else if (fmt === 'hsl') {
            const rgb = hslToRgb(cpState.hslH, nx * 100, (1 - ny) * 100);
            r = rgb.r;
            g = rgb.g;
            b = rgb.b;
          } else if (fmt === 'oklch') {
            const raw = oklchToRgbRaw((1 - ny) * 100, nx * OKLCH_MAX_C, cpState.oklch.h);
            r = raw.r;
            g = raw.g;
            b = raw.b;
            dim = !raw.inGamut;
          }

          const idx = (py * w + px) * 4;
          if (dim) {
            const checker = ((px + py) & 3) === 0 ? 0.72 : 0.86;
            data[idx] = Math.round(r * 255 * checker);
            data[idx + 1] = Math.round(g * 255 * checker);
            data[idx + 2] = Math.round(b * 255 * checker);
          } else {
            data[idx] = Math.round(r * 255);
            data[idx + 1] = Math.round(g * 255);
            data[idx + 2] = Math.round(b * 255);
          }
          data[idx + 3] = 255;
        }
      }
      cpPlaneCtx.putImageData(img, 0, 0);
    }

    function drawPrimarySlider() {
      if (!cpS1Ctx) return;
      const w = cpS1Canvas.width;
      const h = cpS1Canvas.height;
      const img = cpS1Ctx.createImageData(w, h);
      const data = img.data;
      const fmt = cpState.format;

      for (let px = 0; px < w; px++) {
        const nx = px / (w - 1);
        let r = 0;
        let g = 0;
        let b = 0;

        if (fmt === 'hex' || fmt === 'hsl') {
          const rgb = hsvToRgb(nx * 360, 1, 1);
          r = rgb.r;
          g = rgb.g;
          b = rgb.b;
        } else if (fmt === 'rgb') {
          r = cpState.r;
          g = cpState.g;
          b = nx;
        } else if (fmt === 'oklch') {
          const c = Math.max(0.14, cpState.oklch.c);
          const l = clamp(cpState.oklch.l, 35, 80);
          const rgb = oklchToRgb(l, c, nx * 360);
          r = rgb.r;
          g = rgb.g;
          b = rgb.b;
        }

        const r8 = Math.round(r * 255);
        const g8 = Math.round(g * 255);
        const b8 = Math.round(b * 255);
        for (let py = 0; py < h; py++) {
          const idx = (py * w + px) * 4;
          data[idx] = r8;
          data[idx + 1] = g8;
          data[idx + 2] = b8;
          data[idx + 3] = 255;
        }
      }
      cpS1Ctx.putImageData(img, 0, 0);
    }

    function renderColorPickerVisuals() {
      drawColorPlane();
      drawPrimarySlider();

      const fmt = cpState.format;
      let thumbX = 0;
      let thumbY = 0;
      let s1Pos = 0;
      let s1ThumbColor = '#ffffff';

      if (fmt === 'hex') {
        cpPlaneAxes.textContent = 'S × V';
        cpS1Label.textContent = 'H';
        thumbX = cpState.s;
        thumbY = 1 - cpState.v;
        s1Pos = cpState.h / 360;
        s1ThumbColor = `hsl(${cpState.h}, 100%, 50%)`;
      } else if (fmt === 'rgb') {
        cpPlaneAxes.textContent = 'R × G';
        cpS1Label.textContent = 'B';
        thumbX = cpState.r;
        thumbY = 1 - cpState.g;
        s1Pos = cpState.b;
        s1ThumbColor = rgbToHex(cpState.r, cpState.g, cpState.b);
      } else if (fmt === 'hsl') {
        cpPlaneAxes.textContent = 'S × L';
        cpS1Label.textContent = 'H';
        thumbX = cpState.hslS / 100;
        thumbY = 1 - cpState.hslL / 100;
        s1Pos = cpState.hslH / 360;
        s1ThumbColor = `hsl(${cpState.hslH}, 100%, 50%)`;
      } else if (fmt === 'oklch') {
        cpPlaneAxes.textContent = 'C × L';
        cpS1Label.textContent = 'H';
        thumbX = clamp(cpState.oklch.c / OKLCH_MAX_C, 0, 1);
        thumbY = 1 - clamp(cpState.oklch.l / 100, 0, 1);
        s1Pos = (cpState.oklch.h % 360) / 360;
        const okThumb = oklchToRgb(
          clamp(cpState.oklch.l, 35, 80),
          Math.max(0.14, cpState.oklch.c),
          cpState.oklch.h
        );
        s1ThumbColor = rgbToHex(okThumb.r, okThumb.g, okThumb.b);
      }

      cpSvThumb.style.left = `${clamp(thumbX, 0, 1) * 100}%`;
      cpSvThumb.style.top = `${clamp(thumbY, 0, 1) * 100}%`;
      cpSvThumb.style.backgroundColor = rgbToHex(cpState.r, cpState.g, cpState.b);

      cpS1Thumb.style.left = `${clamp(s1Pos, 0, 1) * 100}%`;
      cpS1Thumb.style.backgroundColor = s1ThumbColor;

      const solidRgb = `rgb(${Math.round(cpState.r * 255)}, ${Math.round(cpState.g * 255)}, ${Math.round(cpState.b * 255)})`;
      cpAlphaGrad.style.background = `linear-gradient(to right, transparent, ${solidRgb})`;
      cpAlphaThumb.style.left = `${cpState.a * 100}%`;
      cpAlphaThumb.style.backgroundColor = solidRgb;

      for (const btn of cpFormatBtns) {
        btn.classList.toggle('active', btn.dataset.fmt === fmt);
      }
    }

    function renderColorChannels() {
      cpChannels.innerHTML = '';
      const alphaPct = Math.round(cpState.a * 100);

      const makeField = (label, value, onInput, stepOpts) => {
        const field = document.createElement('div');
        field.className = 'cp-field';

        const inp = document.createElement('input');
        inp.className = 'cp-field-input';
        inp.type = 'text';
        inp.value = String(value);
        inp.spellcheck = false;

        inp.addEventListener('input', () => onInput(inp.value, inp));
        if (stepOpts) {
          bindChannelStepping(inp, stepOpts, (num) => onInput(String(num), inp));
        }

        const lbl = document.createElement('span');
        lbl.className = 'cp-field-label';
        lbl.textContent = label;

        field.appendChild(inp);
        field.appendChild(lbl);
        return field;
      };

      const makeAlphaField = () =>
        makeField(
          'A%',
          alphaPct,
          (val) => {
            const n = parseFloat(val);
            if (Number.isNaN(n)) return;
            cpState.a = clamp(n / 100, 0, 1);
            renderColorPickerVisuals();
            emitColorFromPicker();
          },
          { min: 0, max: 100, step: 1, decimals: 0 }
        );

      if (cpState.format === 'hex') {
        cpChannels.className = 'cp-channels cols-2';
        cpChannels.appendChild(
          makeField('HEX', rgbToHex(cpState.r, cpState.g, cpState.b), (val) => {
            const clean = val.trim();
            if (!/^#([0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.test(clean)) return;
            const parsed = parseCssColor(clean);
            cpState.r = parsed.r;
            cpState.g = parsed.g;
            cpState.b = parsed.b;
            if (clean.length === 5 || clean.length === 9) cpState.a = parsed.a;
            syncDerivedSpacesFromRgb();
            renderColorPickerVisuals();
            emitColorFromPicker();
          })
        );
        cpChannels.appendChild(makeAlphaField());
      } else if (cpState.format === 'rgb') {
        cpChannels.className = 'cp-channels cols-4';
        const r255 = Math.round(cpState.r * 255);
        const g255 = Math.round(cpState.g * 255);
        const b255 = Math.round(cpState.b * 255);

        const updateRgb = (ch, val) => {
          const n = parseFloat(val);
          if (Number.isNaN(n)) return;
          cpState[ch] = clamp(n / 255, 0, 1);
          syncDerivedSpacesFromRgb();
          renderColorPickerVisuals();
          emitColorFromPicker();
        };

        cpChannels.appendChild(makeField('R', r255, (v) => updateRgb('r', v), { min: 0, max: 255, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeField('G', g255, (v) => updateRgb('g', v), { min: 0, max: 255, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeField('B', b255, (v) => updateRgb('b', v), { min: 0, max: 255, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeAlphaField());
      } else if (cpState.format === 'hsl') {
        cpChannels.className = 'cp-channels cols-4';
        const updateHsl = (ch, val, max) => {
          const n = parseFloat(val);
          if (Number.isNaN(n)) return;
          cpState[ch] = clamp(n, 0, max);
          const rgb = hslToRgb(cpState.hslH, cpState.hslS, cpState.hslL);
          cpState.r = rgb.r;
          cpState.g = rgb.g;
          cpState.b = rgb.b;
          syncDerivedSpacesFromRgb(false, true);
          renderColorPickerVisuals();
          emitColorFromPicker();
        };

        cpChannels.appendChild(makeField('H', Math.round(cpState.hslH), (v) => updateHsl('hslH', v, 360), { min: 0, max: 360, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeField('S%', Math.round(cpState.hslS), (v) => updateHsl('hslS', v, 100), { min: 0, max: 100, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeField('L%', Math.round(cpState.hslL), (v) => updateHsl('hslL', v, 100), { min: 0, max: 100, step: 1, decimals: 0 }));
        cpChannels.appendChild(makeAlphaField());
      } else if (cpState.format === 'oklch') {
        cpChannels.className = 'cp-channels cols-4';
        const ok = cpState.oklch;
        const updateOklch = (ch, val, min, max) => {
          const n = parseFloat(val);
          if (Number.isNaN(n)) return;
          cpState.oklch[ch] = clamp(n, min, max);
          const rgb = oklchToRgb(cpState.oklch.l, cpState.oklch.c, cpState.oklch.h);
          cpState.r = rgb.r;
          cpState.g = rgb.g;
          cpState.b = rgb.b;
          syncDerivedSpacesFromRgb(true, false);
          renderColorPickerVisuals();
          emitColorFromPicker();
        };

        cpChannels.appendChild(
          makeField('L%', Number(ok.l.toFixed(1)), (v) => updateOklch('l', v, 0, 100), { min: 0, max: 100, step: 1, decimals: 1 })
        );
        cpChannels.appendChild(
          makeField('C', Number(ok.c.toFixed(3)), (v) => updateOklch('c', v, 0, OKLCH_MAX_C), { min: 0, max: OKLCH_MAX_C, step: 0.01, decimals: 3 })
        );
        cpChannels.appendChild(
          makeField('H', Number(ok.h.toFixed(1)), (v) => updateOklch('h', v, 0, 360), { min: 0, max: 360, step: 1, decimals: 1 })
        );
        cpChannels.appendChild(makeAlphaField());
      }
    }

    function syncPickerFromValue(cssVal, keepFormat = false) {
      const parsed = parseCssColor(cssVal);
      const hsv = rgbToHsv(parsed.r, parsed.g, parsed.b);
      const hsl = rgbToHsl(parsed.r, parsed.g, parsed.b);
      const ok = parsed.oklch || rgbToOklch(parsed.r, parsed.g, parsed.b);
      cpState = {
        r: parsed.r,
        g: parsed.g,
        b: parsed.b,
        a: parsed.a,
        h: hsv.s > 0 ? hsv.h : cpState.h,
        s: hsv.s,
        v: hsv.v,
        hslH: hsl.s > 0 ? hsl.h : cpState.hslH,
        hslS: hsl.s,
        hslL: hsl.l,
        format: keepFormat ? cpState.format : parsed.format,
        oklch: { l: ok.l, c: ok.c, h: ok.c > 0.001 ? ok.h : cpState.oklch.h },
      };
      renderColorPickerVisuals();
      renderColorChannels();
    }

    function openColorPopover(target) {
      if (cpTarget && cpTarget.swatchBtn === target.swatchBtn && colorPopover.classList.contains('open')) {
        closeColorPopover();
        return;
      }
      closeEasingPopover();
      if (!target.keepBgOpen) closeBgPopover();
      if (cpTarget) cpTarget.swatchBtn.classList.remove('active');
      cpTarget = target;
      cpTarget.swatchBtn.classList.add('active');
      syncPickerFromValue(target.getValue ? target.getValue() : String(target.entry.signal.peek()), false);
      colorPopover.classList.add('open');
      positionPopover(colorPopover, target.swatchBtn);
    }

    function closeColorPopover() {
      if (cpTarget) {
        cpTarget.swatchBtn.classList.remove('active');
        cpTarget = null;
      }
      colorPopover.classList.remove('open');
    }

    bindDragTrack(cpSv, (x, y) => {
      const fmt = cpState.format;
      if (fmt === 'hex') {
        cpState.s = x;
        cpState.v = 1 - y;
        const rgb = hsvToRgb(cpState.h, cpState.s, cpState.v);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb();
      } else if (fmt === 'rgb') {
        cpState.r = x;
        cpState.g = 1 - y;
        syncDerivedSpacesFromRgb();
      } else if (fmt === 'hsl') {
        cpState.hslS = x * 100;
        cpState.hslL = (1 - y) * 100;
        const rgb = hslToRgb(cpState.hslH, cpState.hslS, cpState.hslL);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb(false, true);
      } else if (fmt === 'oklch') {
        cpState.oklch.c = x * OKLCH_MAX_C;
        cpState.oklch.l = (1 - y) * 100;
        const rgb = oklchToRgb(cpState.oklch.l, cpState.oklch.c, cpState.oklch.h);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb(true, false);
      }
      renderColorPickerVisuals();
      renderColorChannels();
      emitColorFromPicker();
    });

    bindDragTrack(cpS1, (x) => {
      const fmt = cpState.format;
      if (fmt === 'hex') {
        cpState.h = x * 360;
        const rgb = hsvToRgb(cpState.h, cpState.s, cpState.v);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb();
      } else if (fmt === 'rgb') {
        cpState.b = x;
        syncDerivedSpacesFromRgb();
      } else if (fmt === 'hsl') {
        cpState.hslH = x * 360;
        const rgb = hslToRgb(cpState.hslH, cpState.hslS, cpState.hslL);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb(false, true);
      } else if (fmt === 'oklch') {
        cpState.oklch.h = x * 360;
        const rgb = oklchToRgb(cpState.oklch.l, cpState.oklch.c, cpState.oklch.h);
        cpState.r = rgb.r;
        cpState.g = rgb.g;
        cpState.b = rgb.b;
        syncDerivedSpacesFromRgb(true, false);
      }
      renderColorPickerVisuals();
      renderColorChannels();
      emitColorFromPicker();
    });

    bindDragTrack(cpAlpha, (x) => {
      cpState.a = x;
      renderColorPickerVisuals();
      renderColorChannels();
      emitColorFromPicker();
    });

    for (const btn of cpFormatBtns) {
      btn.addEventListener('click', () => {
        const nextFmt = btn.dataset.fmt;
        if (nextFmt === cpState.format) return;
        cpState.format = nextFmt;
        if (nextFmt === 'oklch') {
          const ok = rgbToOklch(cpState.r, cpState.g, cpState.b);
          cpState.oklch = { l: ok.l, c: ok.c, h: ok.c > 0.001 ? ok.h : cpState.oklch.h };
        } else if (nextFmt === 'hsl') {
          const hsl = rgbToHsl(cpState.r, cpState.g, cpState.b);
          cpState.hslH = hsl.s > 0 ? hsl.h : cpState.hslH;
          cpState.hslS = hsl.s;
          cpState.hslL = hsl.l;
        }
        renderColorPickerVisuals();
        renderColorChannels();
        emitColorFromPicker();
      });
    }

    // ---------------------------------------------------------
    // 2. Timing Function (Bezier / Spring / Bounce) Popover
    // ---------------------------------------------------------
    const ezTabBtns = Array.from(easingPopover.querySelectorAll('.ez-tab-btn'));
    const ezGraph = easingPopover.querySelector('.ez-graph');
    const ezLine1 = easingPopover.querySelector('.ez-line1');
    const ezLine2 = easingPopover.querySelector('.ez-line2');
    const ezCurve = easingPopover.querySelector('.ez-curve');
    const ezP1 = easingPopover.querySelector('.ez-p1');
    const ezP2 = easingPopover.querySelector('.ez-p2');
    const ezPreviewBar = easingPopover.querySelector('.ez-preview-bar');
    const ezPreviewDot = easingPopover.querySelector('.ez-preview-dot');
    const ezPresetsWrap = easingPopover.querySelector('.ez-presets');
    const ezFields = easingPopover.querySelector('.ez-fields');

    const EZ_X0 = 20;
    const EZ_W = 180;
    const EZ_Y0 = 142;
    const EZ_H = 108;

    let ezTarget = null;
    let ezMode = 'bezier';
    let ezPts = [0.25, 0.1, 0.25, 1];
    let ezSpring = { stiffness: 180, damping: 14, mass: 1 };
    let ezBounce = { bounces: 3, elasticity: 0.55 };
    let ezAnim = null;

    function ezToSvg(x, y) {
      return { sx: EZ_X0 + x * EZ_W, sy: EZ_Y0 - y * EZ_H };
    }

    function getCurrentEasingString() {
      if (ezMode === 'spring') {
        return formatLinearEasing(sampleSpringPoints(ezSpring.stiffness, ezSpring.damping, ezSpring.mass), false);
      }
      if (ezMode === 'bounce') {
        return formatLinearEasing(sampleBouncePoints(ezBounce.bounces, ezBounce.elasticity), true);
      }
      return formatEasing(ezPts);
    }

    function updateMiniCurve(pathEl, cssVal) {
      if (!pathEl) return;
      const sx = (v) => 3 + clamp(v, 0, 1) * 14;
      const sy = (v) => 17 - clamp(v, -0.25, 1.35) * 14;
      const lin = parseLinearPoints(cssVal);
      if (lin && lin.length >= 2) {
        const d = lin
          .map((p, i) => `${i === 0 ? 'M' : 'L'} ${sx(p.x).toFixed(1)} ${sy(p.y).toFixed(1)}`)
          .join(' ');
        pathEl.setAttribute('d', d);
        return;
      }
      const [x1, y1, x2, y2] = parseEasing(cssVal);
      pathEl.setAttribute('d', `M 3 17 C ${sx(x1)} ${sy(y1)}, ${sx(x2)} ${sy(y2)}, 17 3`);
    }

    function replayEasingPreview() {
      if (ezAnim) ezAnim.cancel();
      const timing = getCurrentEasingString();
      const barWidth = ezPreviewBar.clientWidth || 230;
      const dur = ezMode === 'bezier' ? 900 : 1100;
      try {
        ezAnim = ezPreviewDot.animate(
          [{ left: '10px' }, { left: `${Math.max(20, barWidth - 10)}px` }],
          { duration: dur, easing: timing, fill: 'forwards' }
        );
      } catch {
        // ignore
      }
    }

    function emitEasing() {
      if (!ezTarget) return;
      commitEditor(ezTarget.entry, getCurrentEasingString());
    }

    function renderEasingGraph() {
      const disp = ezMode === 'bezier' ? '' : 'none';
      ezLine1.style.display = disp;
      ezLine2.style.display = disp;
      ezP1.style.display = disp;
      ezP2.style.display = disp;

      for (const btn of ezTabBtns) {
        btn.classList.toggle('active', btn.dataset.ezMode === ezMode);
      }

      if (ezMode === 'bezier') {
        const [x1, y1, x2, y2] = ezPts;
        const p1 = ezToSvg(x1, y1);
        const p2 = ezToSvg(x2, y2);
        ezLine1.setAttribute('x2', p1.sx);
        ezLine1.setAttribute('y2', p1.sy);
        ezLine2.setAttribute('x2', p2.sx);
        ezLine2.setAttribute('y2', p2.sy);
        ezP1.setAttribute('cx', p1.sx);
        ezP1.setAttribute('cy', p1.sy);
        ezP2.setAttribute('cx', p2.sx);
        ezP2.setAttribute('cy', p2.sy);
        ezCurve.setAttribute('d', `M ${EZ_X0} ${EZ_Y0} C ${p1.sx} ${p1.sy}, ${p2.sx} ${p2.sy}, ${EZ_X0 + EZ_W} ${EZ_Y0 - EZ_H}`);
      } else {
        const pts =
          ezMode === 'spring'
            ? sampleSpringPoints(ezSpring.stiffness, ezSpring.damping, ezSpring.mass, 48)
            : sampleBouncePoints(ezBounce.bounces, ezBounce.elasticity);

        const d = pts
          .map((p, idx) => {
            const { sx, sy } = ezToSvg(p.x, clamp(p.y, -0.35, 1.35));
            return `${idx === 0 ? 'M' : 'L'} ${sx.toFixed(1)} ${sy.toFixed(1)}`;
          })
          .join(' ');
        ezCurve.setAttribute('d', d);
      }
    }

    function renderEasingPresets() {
      ezPresetsWrap.innerHTML = '';

      if (ezMode === 'bezier') {
        ezPresetsWrap.className = 'ez-presets';
        for (const [name, pts] of Object.entries(EASING_PRESETS)) {
          const btn = document.createElement('button');
          btn.className = 'ez-preset-btn';
          btn.type = 'button';
          btn.textContent = name;
          btn.addEventListener('click', () => {
            ezPts = [...pts];
            renderEasingGraph();
            renderEasingFields();
            emitEasing();
            replayEasingPreview();
          });
          ezPresetsWrap.appendChild(btn);
        }
      } else if (ezMode === 'spring') {
        ezPresetsWrap.className = 'ez-presets cols-4';
        for (const [name, cfg] of Object.entries(SPRING_PRESETS)) {
          const btn = document.createElement('button');
          btn.className = 'ez-preset-btn';
          btn.type = 'button';
          btn.textContent = name;
          btn.addEventListener('click', () => {
            ezSpring = { ...cfg };
            renderEasingGraph();
            renderEasingFields();
            emitEasing();
            replayEasingPreview();
          });
          ezPresetsWrap.appendChild(btn);
        }
      } else if (ezMode === 'bounce') {
        ezPresetsWrap.className = 'ez-presets cols-4';
        for (const [name, cfg] of Object.entries(BOUNCE_PRESETS)) {
          const btn = document.createElement('button');
          btn.className = 'ez-preset-btn';
          btn.type = 'button';
          btn.textContent = name;
          btn.addEventListener('click', () => {
            ezBounce = { ...cfg };
            renderEasingGraph();
            renderEasingFields();
            emitEasing();
            replayEasingPreview();
          });
          ezPresetsWrap.appendChild(btn);
        }
      }
    }

    function renderEasingFields() {
      ezFields.innerHTML = '';

      const makeEzField = (lbl, val, stepOpts, onVal) => {
        const field = document.createElement('div');
        field.className = 'cp-field';

        const inp = document.createElement('input');
        inp.className = 'cp-field-input';
        inp.type = 'text';
        inp.value = String(val);

        inp.addEventListener('input', () => {
          const n = parseFloat(inp.value);
          if (!Number.isNaN(n)) onVal(clamp(n, stepOpts.min, stepOpts.max));
        });
        bindChannelStepping(inp, stepOpts, (num) => {
          onVal(num);
          replayEasingPreview();
        });

        const span = document.createElement('span');
        span.className = 'cp-field-label';
        span.textContent = lbl;

        field.appendChild(inp);
        field.appendChild(span);
        return field;
      };

      if (ezMode === 'bezier') {
        ezFields.className = 'cp-channels cols-4 ez-fields';
        ['x1', 'y1', 'x2', 'y2'].forEach((lbl, idx) => {
          const isX = idx === 0 || idx === 2;
          const min = isX ? 0 : -0.5;
          const max = isX ? 1 : 1.5;
          ezFields.appendChild(
            makeEzField(lbl, Number(ezPts[idx].toFixed(2)), { min, max, step: 0.05, decimals: 2 }, (n) => {
              ezPts[idx] = n;
              renderEasingGraph();
              emitEasing();
            })
          );
        });
      } else if (ezMode === 'spring') {
        ezFields.className = 'cp-channels cols-3 ez-fields';
        ezFields.appendChild(
          makeEzField('Stiff', Math.round(ezSpring.stiffness), { min: 20, max: 800, step: 10, decimals: 0 }, (n) => {
            ezSpring.stiffness = n;
            renderEasingGraph();
            emitEasing();
          })
        );
        ezFields.appendChild(
          makeEzField('Damp', Number(ezSpring.damping.toFixed(1)), { min: 1, max: 80, step: 1, decimals: 1 }, (n) => {
            ezSpring.damping = n;
            renderEasingGraph();
            emitEasing();
          })
        );
        ezFields.appendChild(
          makeEzField('Mass', Number(ezSpring.mass.toFixed(1)), { min: 0.1, max: 10, step: 0.1, decimals: 1 }, (n) => {
            ezSpring.mass = n;
            renderEasingGraph();
            emitEasing();
          })
        );
      } else if (ezMode === 'bounce') {
        ezFields.className = 'cp-channels cols-2 ez-fields';
        ezFields.appendChild(
          makeEzField('Bounces', Math.round(ezBounce.bounces), { min: 1, max: 8, step: 1, decimals: 0 }, (n) => {
            ezBounce.bounces = Math.round(n);
            renderEasingGraph();
            emitEasing();
          })
        );
        ezFields.appendChild(
          makeEzField('Elastic', Number(ezBounce.elasticity.toFixed(2)), { min: 0.15, max: 0.9, step: 0.05, decimals: 2 }, (n) => {
            ezBounce.elasticity = n;
            renderEasingGraph();
            emitEasing();
          })
        );
      }
    }

    function renderEasingAll() {
      renderEasingGraph();
      renderEasingPresets();
      renderEasingFields();
    }

    function bindEasingHandle(handleEl, ptIndex) {
      handleEl.addEventListener('pointerdown', (e) => {
        if (e.button !== 0 || ezMode !== 'bezier') return;
        e.preventDefault();
        handleEl.setPointerCapture(e.pointerId);

        const onMove = (ev) => {
          const rect = ezGraph.getBoundingClientRect();
          const svgX = ((ev.clientX - rect.left) / rect.width) * 220;
          const svgY = ((ev.clientY - rect.top) / rect.height) * 176;
          const x = clamp((svgX - EZ_X0) / EZ_W, 0, 1);
          const y = clamp((EZ_Y0 - svgY) / EZ_H, -0.5, 1.5);
          ezPts[ptIndex] = Number(x.toFixed(2));
          ezPts[ptIndex + 1] = Number(y.toFixed(2));
          renderEasingGraph();
          renderEasingFields();
          emitEasing();
        };

        const onUp = (upEvent) => {
          try {
            handleEl.releasePointerCapture(upEvent.pointerId);
          } catch {
            // ignore
          }
          handleEl.removeEventListener('pointermove', onMove);
          handleEl.removeEventListener('pointerup', onUp);
          handleEl.removeEventListener('pointercancel', onUp);
          replayEasingPreview();
        };

        handleEl.addEventListener('pointermove', onMove);
        handleEl.addEventListener('pointerup', onUp);
        handleEl.addEventListener('pointercancel', onUp);
      });
    }

    bindEasingHandle(ezP1, 0);
    bindEasingHandle(ezP2, 2);
    ezPreviewBar.addEventListener('click', replayEasingPreview);

    for (const btn of ezTabBtns) {
      btn.addEventListener('click', () => {
        const nextMode = btn.dataset.ezMode;
        if (nextMode === ezMode) return;
        ezMode = nextMode;
        renderEasingAll();
        emitEasing();
        replayEasingPreview();
      });
    }

    function openEasingPopover(target) {
      if (ezTarget && ezTarget.triggerBtn === target.triggerBtn && easingPopover.classList.contains('open')) {
        closeEasingPopover();
        return;
      }
      closeColorPopover();
      closeBgPopover();
      if (ezTarget) ezTarget.triggerBtn.classList.remove('active');
      ezTarget = target;
      ezTarget.triggerBtn.classList.add('active');

      const raw = String(target.entry.signal.peek() || '').trim();
      if (/^linear\(/i.test(raw)) {
        ezMode = /%/.test(raw) ? 'bounce' : 'spring';
      } else {
        ezMode = 'bezier';
        ezPts = parseEasing(raw);
      }

      renderEasingAll();
      easingPopover.classList.add('open');
      positionPopover(easingPopover, target.triggerBtn);
      replayEasingPreview();
    }

    function closeEasingPopover() {
      if (ezTarget) {
        ezTarget.triggerBtn.classList.remove('active');
        ezTarget = null;
      }
      easingPopover.classList.remove('open');
    }

    // ---------------------------------------------------------
    // 3. Background-Image Editor Popover
    // ---------------------------------------------------------
    const bgPreviewFill = bgPopover.querySelector('.bg-preview-fill');
    const bgTabBtns = Array.from(bgPopover.querySelectorAll('.bg-tab-btn'));
    const bgBody = bgPopover.querySelector('.bg-body');

    let bgTarget = null;
    let bgState = parseBgImage('none');

    function emitBgImage() {
      if (!bgTarget) return;
      const val = formatBgImage(bgState);
      bgPreviewFill.style.backgroundImage = val === 'none' ? 'none' : val;
      commitEditor(bgTarget.entry, val);
    }

    function renderBgEditor() {
      const currentVal = formatBgImage(bgState);
      bgPreviewFill.style.backgroundImage = currentVal === 'none' ? 'none' : currentVal;
      for (const btn of bgTabBtns) {
        btn.classList.toggle('active', btn.dataset.bg === bgState.type);
      }

      bgBody.innerHTML = '';

      if (bgState.type === 'none') {
        const msg = document.createElement('div');
        msg.style.cssText = 'color:#71717a;font-size:11px;text-align:center;padding:8px 0;';
        msg.textContent = 'Background image set to none.';
        bgBody.appendChild(msg);
        return;
      }

      if (bgState.type === 'url') {
        const urlRow = document.createElement('div');
        urlRow.className = 'bg-inline-row';
        const lbl = document.createElement('span');
        lbl.className = 'bg-inline-label';
        lbl.textContent = 'URL';
        const inp = document.createElement('input');
        inp.className = 'text-input';
        inp.type = 'text';
        inp.placeholder = 'https://example.com/image.jpg';
        inp.value = bgState.url || '';
        inp.addEventListener('input', () => {
          bgState.url = inp.value;
          emitBgImage();
        });
        urlRow.appendChild(lbl);
        urlRow.appendChild(inp);
        bgBody.appendChild(urlRow);

        const fileInput = document.createElement('input');
        fileInput.type = 'file';
        fileInput.accept = 'image/*';
        fileInput.style.display = 'none';
        fileInput.addEventListener('change', () => {
          const file = fileInput.files && fileInput.files[0];
          if (!file) return;
          const reader = new FileReader();
          reader.onload = () => {
            bgState.url = String(reader.result || '');
            inp.value = bgState.url;
            emitBgImage();
          };
          reader.readAsDataURL(file);
        });

        const uploadBtn = document.createElement('button');
        uploadBtn.className = 'bg-upload-btn';
        uploadBtn.type = 'button';
        uploadBtn.textContent = 'Upload local image...';
        uploadBtn.addEventListener('click', () => fileInput.click());

        bgBody.appendChild(fileInput);
        bgBody.appendChild(uploadBtn);
        return;
      }

      if (bgState.type === 'linear' || bgState.type === 'conic') {
        const angleRow = document.createElement('div');
        angleRow.className = 'bg-inline-row';
        const lbl = document.createElement('span');
        lbl.className = 'bg-inline-label';
        lbl.textContent = 'Angle';
        const inp = document.createElement('input');
        inp.className = 'text-input';
        inp.type = 'text';
        inp.value = `${Math.round(bgState.angle)}deg`;
        const applyAngle = (raw) => {
          const n = parseFloat(raw);
          if (Number.isNaN(n)) return;
          bgState.angle = ((n % 360) + 360) % 360;
          emitBgImage();
        };
        inp.addEventListener('input', () => applyAngle(inp.value));
        inp.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const dir = e.key === 'ArrowUp' ? 1 : -1;
          const step = e.shiftKey ? 15 : e.altKey ? 1 : 5;
          bgState.angle = (((bgState.angle + dir * step) % 360) + 360) % 360;
          inp.value = `${Math.round(bgState.angle)}deg`;
          emitBgImage();
        });
        angleRow.appendChild(lbl);
        angleRow.appendChild(inp);
        bgBody.appendChild(angleRow);
      } else if (bgState.type === 'radial') {
        const shapeRow = document.createElement('div');
        shapeRow.className = 'bg-inline-row';
        const lbl = document.createElement('span');
        lbl.className = 'bg-inline-label';
        lbl.textContent = 'Shape';
        const inp = document.createElement('input');
        inp.className = 'text-input';
        inp.type = 'text';
        inp.value = bgState.shape || 'circle at center';
        inp.addEventListener('input', () => {
          bgState.shape = inp.value;
          emitBgImage();
        });
        shapeRow.appendChild(lbl);
        shapeRow.appendChild(inp);
        bgBody.appendChild(shapeRow);
      }

      const stopsWrap = document.createElement('div');
      stopsWrap.className = 'bg-stops';

      bgState.stops.forEach((stop, idx) => {
        const row = document.createElement('div');
        row.className = 'bg-stop-row';

        const sw = document.createElement('button');
        sw.className = 'bg-stop-swatch';
        sw.type = 'button';
        sw.title = 'Pick stop color';
        const swFill = document.createElement('div');
        swFill.className = 'color-swatch-fill';
        swFill.style.background = stop.color;
        sw.appendChild(swFill);

        const colorInp = document.createElement('input');
        colorInp.className = 'text-input';
        colorInp.type = 'text';
        colorInp.value = stop.color;
        colorInp.addEventListener('input', () => {
          stop.color = colorInp.value.trim() || '#000000';
          swFill.style.background = stop.color;
          emitBgImage();
        });

        sw.addEventListener('click', (e) => {
          e.stopPropagation();
          openColorPopover({
            swatchBtn: sw,
            fillEl: swFill,
            textInput: colorInp,
            keepBgOpen: true,
            getValue: () => stop.color,
            onCommit: (val) => {
              stop.color = val;
              colorInp.value = val;
              swFill.style.background = val;
              emitBgImage();
            },
          });
        });

        const posInp = document.createElement('input');
        posInp.className = 'cp-field-input';
        posInp.type = 'text';
        posInp.value = `${Math.round(stop.pos)}%`;
        posInp.addEventListener('input', () => {
          const n = parseFloat(posInp.value);
          if (Number.isNaN(n)) return;
          stop.pos = clamp(n, 0, 100);
          emitBgImage();
        });
        posInp.addEventListener('keydown', (e) => {
          if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
          e.preventDefault();
          const dir = e.key === 'ArrowUp' ? 1 : -1;
          const step = e.shiftKey ? 10 : e.altKey ? 1 : 2;
          stop.pos = clamp(stop.pos + dir * step, 0, 100);
          posInp.value = `${Math.round(stop.pos)}%`;
          emitBgImage();
        });

        const delBtn = document.createElement('button');
        delBtn.className = 'bg-stop-remove';
        delBtn.type = 'button';
        delBtn.title = 'Remove stop';
        delBtn.disabled = bgState.stops.length <= 2;
        delBtn.textContent = '×';
        delBtn.addEventListener('click', () => {
          if (bgState.stops.length <= 2) return;
          bgState.stops.splice(idx, 1);
          renderBgEditor();
          emitBgImage();
        });

        row.appendChild(sw);
        row.appendChild(colorInp);
        row.appendChild(posInp);
        row.appendChild(delBtn);
        stopsWrap.appendChild(row);
      });

      bgBody.appendChild(stopsWrap);

      const addBtn = document.createElement('button');
      addBtn.className = 'bg-add-btn';
      addBtn.type = 'button';
      addBtn.textContent = '+ Add color stop';
      addBtn.addEventListener('click', () => {
        bgState.stops.push({ color: '#38bdf8', pos: 100 });
        renderBgEditor();
        emitBgImage();
      });
      bgBody.appendChild(addBtn);
    }

    for (const btn of bgTabBtns) {
      btn.addEventListener('click', () => {
        const nextType = btn.dataset.bg;
        if (nextType === bgState.type) return;
        bgState.type = nextType;
        renderBgEditor();
        emitBgImage();
      });
    }

    function openBgPopover(target) {
      if (bgTarget && bgTarget.swatchBtn === target.swatchBtn && bgPopover.classList.contains('open')) {
        closeBgPopover();
        return;
      }
      closeColorPopover();
      closeEasingPopover();
      if (bgTarget) bgTarget.swatchBtn.classList.remove('active');
      bgTarget = target;
      bgTarget.swatchBtn.classList.add('active');
      bgState = parseBgImage(String(target.entry.signal.peek()));
      renderBgEditor();
      bgPopover.classList.add('open');
      positionPopover(bgPopover, target.swatchBtn);
    }

    function closeBgPopover() {
      if (bgTarget) {
        bgTarget.swatchBtn.classList.remove('active');
        bgTarget = null;
      }
      bgPopover.classList.remove('open');
    }

    function closeAllPopovers() {
      closeColorPopover();
      closeEasingPopover();
      closeBgPopover();
    }

    function repositionOpenPopovers() {
      if (cpTarget && colorPopover.classList.contains('open')) {
        positionPopover(colorPopover, cpTarget.swatchBtn);
      }
      if (ezTarget && easingPopover.classList.contains('open')) {
        positionPopover(easingPopover, ezTarget.triggerBtn);
      }
      if (bgTarget && bgPopover.classList.contains('open')) {
        positionPopover(bgPopover, bgTarget.swatchBtn);
      }
    }

    window.addEventListener('pointerdown', (e) => {
      const path = e.composedPath();
      if (colorPopover.classList.contains('open')) {
        const inColor = path.includes(colorPopover) || (cpTarget && path.includes(cpTarget.swatchBtn));
        if (!inColor) closeColorPopover();
      }
      if (easingPopover.classList.contains('open')) {
        const inEz = path.includes(easingPopover) || (ezTarget && path.includes(ezTarget.triggerBtn));
        if (!inEz) closeEasingPopover();
      }
      if (bgPopover.classList.contains('open')) {
        const inBg =
          path.includes(bgPopover) ||
          path.includes(colorPopover) ||
          (bgTarget && path.includes(bgTarget.swatchBtn));
        if (!inBg) closeBgPopover();
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') {
        if (colorPopover.classList.contains('open')) closeColorPopover();
        else closeAllPopovers();
      }
    });

    // ---------------------------------------------------------
    // Control Rows & Panel Rendering
    // ---------------------------------------------------------
    function updateSummary() {
      if (isApplied) {
        toggleBadge.classList.remove('visible');
        return;
      }
      const count = getChanges().length;
      const connected = Boolean(applyHandler || bridgeUrl);
      toggleBadge.textContent = String(count);
      toggleBadge.classList.toggle('visible', count > 0);
      resetAllBtn.disabled = count === 0;

      footerEl.classList.toggle('visible', connected);
      applyBtn.disabled = !connected;
      applyBtn.textContent = count > 0 ? `Apply changes (${count})` : 'Keep defaults & apply';
      syncGroupStates(rootNode);
    }

    function markApplied() {
      isApplied = true;
      bridgeUrl = null;
      closeAllPopovers();
      panel.classList.add('applied');
      toggleBadge.classList.remove('visible');
    }

    function attachArrowStepping(inputEl, entry) {
      inputEl.addEventListener('keydown', (e) => {
        if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return;
        e.preventDefault();
        const dir = e.key === 'ArrowUp' ? 1 : -1;
        const next = stepNumericValue(inputEl.value, dir, entry, e.shiftKey, e.altKey);
        entry.signal.value = next;
      });
    }

    function createRow(entry) {
      const row = document.createElement('div');
      row.className = 'row';
      if (entry.modified) row.classList.add('modified');
      entry.rowEl = row;

      const labelWrap = document.createElement('div');
      labelWrap.className = 'label-wrap';

      const modDot = document.createElement('button');
      modDot.className = 'mod-dot';
      modDot.innerHTML = `<svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 4v6h6M3 10a9 9 0 1 1 2 8"/></svg>`;
      modDot.type = 'button';
      modDot.title = `Reset ${entry.key} to ${entry.originalValue}`;
      modDot.addEventListener('click', (e) => {
        e.stopPropagation();
        entry.signal.reset();
      });

      const labelEl = document.createElement('div');
      labelEl.className = 'prop-label';
      labelEl.title = entry.label === entry.key ? entry.key : `${entry.label} (${entry.key})`;

      const nameSpan = document.createElement('span');
      nameSpan.className = 'prop-name';
      nameSpan.textContent = entry.label;

      labelEl.appendChild(nameSpan);

      labelWrap.appendChild(modDot);
      labelWrap.appendChild(labelEl);

      const control = document.createElement('div');
      control.className = 'control';
      const currentVal = entry.signal.peek();

      if (entry.meta.kind === 'color') {
        const wrap = document.createElement('div');
        wrap.className = 'color-wrap';

        const swatch = document.createElement('button');
        swatch.className = 'color-swatch';
        swatch.type = 'button';
        swatch.title = 'Open color picker (HEX, RGB, HSL, OKLCH)';

        const fill = document.createElement('div');
        fill.className = 'color-swatch-fill';
        fill.style.background = String(currentVal);
        swatch.appendChild(fill);

        const textInput = document.createElement('input');
        textInput.className = 'text-input';
        textInput.type = 'text';
        textInput.value = String(currentVal);
        textInput.spellcheck = false;

        const targetObj = { entry, swatchBtn: swatch, fillEl: fill, textInput };
        swatch.addEventListener('click', (e) => {
          e.stopPropagation();
          openColorPopover(targetObj);
        });

        textInput.addEventListener('input', () => {
          const val = textInput.value.trim();
          fill.style.background = val;
          if (val) entry.signal.value = val;
        });

        entry.syncUI = (val) => {
          const s = String(val);
          if (textInput.value !== s) textInput.value = s;
          fill.style.background = s;
          if (cpTarget?.entry === entry && editingEntry !== entry) {
            syncPickerFromValue(s, true);
          }
        };

        wrap.appendChild(swatch);
        wrap.appendChild(textInput);
        control.appendChild(wrap);
      } else if (entry.meta.kind === 'boolean') {
        const wrap = document.createElement('div');
        wrap.className = 'bool-wrap';

        const sw = document.createElement('button');
        sw.className = 'bool-switch';
        sw.type = 'button';
        sw.setAttribute('role', 'switch');
        sw.setAttribute('aria-checked', String(Boolean(currentVal)));

        const knob = document.createElement('span');
        knob.className = 'bool-knob';
        sw.appendChild(knob);

        sw.addEventListener('click', () => {
          entry.signal.value = !entry.signal.peek();
        });

        entry.syncUI = (val) => {
          sw.setAttribute('aria-checked', String(Boolean(val)));
        };

        wrap.appendChild(sw);
        control.appendChild(wrap);
      } else if (entry.meta.kind === 'easing') {
        const wrap = document.createElement('div');
        wrap.className = 'color-wrap';

        const triggerBtn = document.createElement('button');
        triggerBtn.className = 'easing-btn';
        triggerBtn.type = 'button';
        triggerBtn.title = 'Open timing function editor';
        triggerBtn.innerHTML = `
          <svg width="18" height="18" viewBox="0 0 20 20">
            <path class="mini-curve" d="" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" />
          </svg>
        `;
        const miniPath = triggerBtn.querySelector('.mini-curve');
        updateMiniCurve(miniPath, String(currentVal));

        const textInput = document.createElement('input');
        textInput.className = 'text-input';
        textInput.type = 'text';
        textInput.value = String(currentVal);
        textInput.spellcheck = false;

        const targetObj = { entry, triggerBtn, textInput, miniPath };
        triggerBtn.addEventListener('click', (e) => {
          e.stopPropagation();
          openEasingPopover(targetObj);
        });

        textInput.addEventListener('input', () => {
          const val = textInput.value.trim();
          if (val) entry.signal.value = val;
        });

        entry.syncUI = (val) => {
          const s = String(val);
          if (textInput.value !== s) textInput.value = s;
          updateMiniCurve(miniPath, s);
          if (ezTarget?.entry === entry && editingEntry !== entry && !/^linear\(/i.test(s)) {
            ezMode = 'bezier';
            ezPts = parseEasing(s);
            renderEasingAll();
          }
        };

        wrap.appendChild(triggerBtn);
        wrap.appendChild(textInput);
        control.appendChild(wrap);
      } else if (entry.meta.kind === 'image') {
        const wrap = document.createElement('div');
        wrap.className = 'color-wrap';

        const swatch = document.createElement('button');
        swatch.className = 'bg-swatch';
        swatch.type = 'button';
        swatch.title = 'Open background-image editor';

        const fill = document.createElement('div');
        fill.className = 'bg-swatch-fill';
        fill.style.backgroundImage = currentVal === 'none' ? 'none' : String(currentVal);
        swatch.appendChild(fill);

        const textInput = document.createElement('input');
        textInput.className = 'text-input';
        textInput.type = 'text';
        textInput.value = String(currentVal);
        textInput.spellcheck = false;

        const targetObj = { entry, swatchBtn: swatch, fillEl: fill, textInput };
        swatch.addEventListener('click', (e) => {
          e.stopPropagation();
          openBgPopover(targetObj);
        });

        textInput.addEventListener('input', () => {
          const val = textInput.value.trim();
          fill.style.backgroundImage = !val || val === 'none' ? 'none' : val;
          if (val) entry.signal.value = val;
        });

        entry.syncUI = (val) => {
          const s = String(val);
          if (textInput.value !== s) textInput.value = s;
          fill.style.backgroundImage = !s || s === 'none' ? 'none' : s;
          if (bgTarget?.entry === entry && editingEntry !== entry) {
            bgState = parseBgImage(s);
            renderBgEditor();
          }
        };

        wrap.appendChild(swatch);
        wrap.appendChild(textInput);
        control.appendChild(wrap);
      } else if (entry.meta.kind === 'enum') {
        const select = document.createElement('select');
        select.className = 'select-input';
        for (const opt of entry.meta.options) {
          const optionEl = document.createElement('option');
          optionEl.value = opt;
          optionEl.textContent = opt;
          select.appendChild(optionEl);
        }
        select.value = String(currentVal);
        select.addEventListener('change', () => {
          entry.signal.value = select.value;
        });
        entry.syncUI = (val) => {
          select.value = String(val);
        };
        control.appendChild(select);
      } else if (entry.meta.kind === 'angle') {
        const wrap = document.createElement('div');
        wrap.className = 'knob-wrap';

        const knob = document.createElement('div');
        knob.className = 'knob';
        knob.title = 'Drag to rotate (Shift snaps to 15°)';

        const pointer = document.createElement('div');
        pointer.className = 'knob-pointer';
        knob.appendChild(pointer);

        const input = document.createElement('input');
        input.className = 'text-input small-input';
        input.type = 'text';
        input.value = String(currentVal);
        input.spellcheck = false;

        const updateKnobVisual = (val) => {
          const deg = parseAngleDeg(String(val));
          pointer.style.transform = `rotate(${deg}deg)`;
        };
        updateKnobVisual(currentVal);

        knob.addEventListener('pointerdown', (e) => {
          if (e.button !== 0) return;
          e.preventDefault();
          knob.setPointerCapture(e.pointerId);
          knob.classList.add('dragging');

          const setFromEvent = (ev) => {
            const rect = knob.getBoundingClientRect();
            const cx = rect.left + rect.width / 2;
            const cy = rect.top + rect.height / 2;
            let deg = (Math.atan2(ev.clientY - cy, ev.clientX - cx) * 180) / Math.PI + 90;
            if (deg < 0) deg += 360;
            if (ev.shiftKey) {
              deg = Math.round(deg / 15) * 15;
            } else {
              deg = Math.round(deg);
            }
            if (deg === 360) deg = 0;

            const { unit } = parseNumericParts(input.value, entry.meta);
            const u = (unit || 'deg').toLowerCase();
            let formatted;
            if (u === 'turn') formatted = `${roundPrecision(deg / 360)}turn`;
            else if (u === 'rad') formatted = `${roundPrecision((deg * Math.PI) / 180)}rad`;
            else if (u === 'grad') formatted = `${roundPrecision(deg / 0.9)}grad`;
            else formatted = `${deg}deg`;

            entry.signal.value = formatted;
          };

          setFromEvent(e);

          const onUp = (upEvent) => {
            knob.classList.remove('dragging');
            try {
              knob.releasePointerCapture(upEvent.pointerId);
            } catch {
              // ignore
            }
            knob.removeEventListener('pointermove', setFromEvent);
            knob.removeEventListener('pointerup', onUp);
            knob.removeEventListener('pointercancel', onUp);
          };

          knob.addEventListener('pointermove', setFromEvent);
          knob.addEventListener('pointerup', onUp);
          knob.addEventListener('pointercancel', onUp);
        });

        input.addEventListener('input', () => {
          const raw = input.value.trim();
          if (!raw) return;
          updateKnobVisual(raw);
          entry.signal.value = raw;
        });

        attachArrowStepping(input, entry);

        entry.syncUI = (val) => {
          const s = String(val);
          if (input.value !== s) {
            input.value = s;
          }
          updateKnobVisual(s);
        };

        wrap.appendChild(knob);
        wrap.appendChild(input);
        control.appendChild(wrap);
      } else if (isNumericMeta(entry.meta)) {
        const wrap = document.createElement('div');
        wrap.className = 'slider-wrap';

        const bounds = getSliderBounds(entry);
        const slider = document.createElement('input');
        slider.className = 'slider-input';
        slider.type = 'range';
        slider.min = String(bounds.min);
        slider.max = String(bounds.max);
        slider.step = String(bounds.step);
        function syncSlider(value) {
          const { num } = parseNumericParts(value, entry.meta);
          slider.value = String(clamp(num, bounds.min, bounds.max));
          const span = bounds.max - bounds.min;
          const fraction = span > 0 ? (slider.valueAsNumber - bounds.min) / span : 0;
          slider.style.setProperty('--fill', `${fraction * 100}%`);
          slider.setAttribute('aria-valuetext', String(value));
        }
        syncSlider(currentVal);

        const input = document.createElement('input');
        input.className = 'text-input small-input';
        input.type = 'text';
        input.value = String(currentVal);
        input.spellcheck = false;

        slider.addEventListener('input', () => {
          const num =
            entry.meta.kind === 'integer'
              ? Math.round(parseFloat(slider.value))
              : roundPrecision(parseFloat(slider.value));
          if (entry.meta.kind === 'number' || entry.meta.kind === 'integer') {
            entry.signal.value = num;
          } else {
            const { unit } = parseNumericParts(input.value, entry.meta);
            entry.signal.value = `${num}${unit}`;
          }
        });

        input.addEventListener('input', () => {
          const raw = input.value.trim();
          if (!raw) return;
          if (entry.meta.kind === 'number' || entry.meta.kind === 'integer') {
            const n = Number(raw);
            if (Number.isFinite(n)) {
              commitEditor(entry, entry.meta.kind === 'integer' ? Math.round(n) : n);
            }
          } else {
            commitEditor(entry, raw);
          }
        });

        attachArrowStepping(input, entry);

        entry.syncUI = (val) => {
          const s = String(val);
          if (editingEntry !== entry && input.value !== s) {
            input.value = s;
          }
          syncSlider(val);
        };

        wrap.appendChild(slider);
        wrap.appendChild(input);
        control.appendChild(wrap);
      } else {
        const input = document.createElement('input');
        input.className = 'text-input';
        input.type = 'text';
        input.value = String(currentVal);
        input.spellcheck = false;
        input.addEventListener('input', () => {
          entry.signal.value = input.value;
        });
        entry.syncUI = (val) => {
          if (input.value !== String(val)) input.value = String(val);
        };
        control.appendChild(input);
      }

      const preview = control.querySelector('.color-wrap');
      if (preview) {
        const field = preview.querySelector('input');
        const summaries = {
          'linear-gradient': 'Linear gradient', 'radial-gradient': 'Radial gradient',
          'conic-gradient': 'Conic gradient', url: 'Image URL',
          'cubic-bezier': 'Cubic Bézier', linear: 'Linear curve', steps: 'Steps',
        };
        const updatePreview = () => {
          const fn = field.value.match(/^([a-z-]+)\(/i)?.[1].toLowerCase();
          if (Object.hasOwn(summaries, fn)) preview.dataset.summary = summaries[fn];
          else delete preview.dataset.summary;
          field.title = field.value.slice(0, 200);
        };
        const sync = entry.syncUI;
        entry.syncUI = value => { sync(value); updatePreview(); };
        updatePreview();
        field.addEventListener('blur', () => { field.value = String(entry.signal.peek()); });
      }
      for (const field of control.querySelectorAll('input, select, [role="switch"]')) {
        field.setAttribute('aria-label', entry.label);
        if (field.classList.contains('small-input')) {
          field.title = '↑ ↓ to step · Shift ×10 · Alt ×0.1';
          field.addEventListener('blur', () => { field.value = String(entry.signal.peek()); });
          field.addEventListener('keydown', e => { if (e.key === 'Enter') field.blur(); });
        }
      }
      row.appendChild(labelWrap);
      row.appendChild(control);
      return row;
    }

    function createGroupEl(node) {
      const groupEl = document.createElement('div');
      groupEl.className = 'group';
      groupEl.dataset.depth = String(node.depth);
      if (node.collapsed) groupEl.classList.add('collapsed');
      node.el = groupEl;

      const headerEl = document.createElement('div');
      headerEl.className = 'group-header';

      const toggleEl = document.createElement('button');
      toggleEl.className = 'group-toggle';
      toggleEl.type = 'button';
      toggleEl.setAttribute('aria-expanded', String(!node.collapsed));
      toggleEl.innerHTML = `
        <svg class="group-chevron" width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <polyline points="6 9 12 15 18 9"></polyline>
        </svg>
        <span class="group-title"></span>
        <span class="group-mod-dot" aria-hidden="true"></span>
      `;
      toggleEl.querySelector('.group-title').textContent = node.name;
      toggleEl.addEventListener('click', () => {
        node.collapsed = !node.collapsed;
        groupEl.classList.toggle('collapsed', node.collapsed);
        toggleEl.setAttribute('aria-expanded', String(!node.collapsed));
        if (node.collapsed) closeAllPopovers();
      });

      const resetBtn = document.createElement('button');
      resetBtn.className = 'group-reset-btn';
      resetBtn.type = 'button';
      resetBtn.title = `Reset ${node.name}`;
      resetBtn.setAttribute('aria-label', `Reset ${node.name}`);
      resetBtn.innerHTML = `
        <svg width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
          <path d="M3 12a9 9 0 1 0 3-6.7L3 8"></path>
          <path d="M3 3v5h5"></path>
        </svg>
      `;
      resetBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        resetGroupNode(node);
      });

      headerEl.appendChild(toggleEl);
      headerEl.appendChild(resetBtn);
      groupEl.appendChild(headerEl);

      const bodyEl = document.createElement('div');
      bodyEl.className = 'group-body';
      for (const child of node.children) {
        bodyEl.appendChild(renderNode(child));
      }
      groupEl.appendChild(bodyEl);
      return groupEl;
    }

    function renderNode(node) {
      if (node.kind === 'group') return createGroupEl(node);
      return createRow(node);
    }

    function renderList() {
      renderScheduled = false;
      listEl.innerHTML = '';
      countPill.textContent = String(entriesOrder.length);

      if (entriesOrder.length === 0) {
        const empty = document.createElement('div');
        empty.className = 'empty';
        empty.textContent = 'No controls defined yet. Call Tweak.define(key, config).';
        listEl.appendChild(empty);
      } else {
        const frag = document.createDocumentFragment();
        for (const child of rootNode.children) {
          frag.appendChild(renderNode(child));
        }
        listEl.appendChild(frag);
      }

      updateSummary();
    }

    function scheduleRender() {
      if (renderScheduled) return;
      renderScheduled = true;
      queueMicrotask(renderList);
    }

    function clampPanelPosition() {
      if (!hasBeenDragged) return;
      const rect = panel.getBoundingClientRect();
      const maxLeft = Math.max(8, window.innerWidth - rect.width - 8);
      const maxTop = Math.max(8, window.innerHeight - rect.height - 8);
      const left = Math.min(Math.max(8, rect.left), maxLeft);
      const top = Math.min(Math.max(8, rect.top), maxTop);
      panel.style.left = `${left}px`;
      panel.style.top = `${top}px`;
    }

    header.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || e.target.closest('button')) return;
      e.preventDefault();
      header.setPointerCapture(e.pointerId);

      const rect = panel.getBoundingClientRect();
      if (!hasBeenDragged) {
        hasBeenDragged = true;
        panel.style.left = `${rect.left}px`;
        panel.style.top = `${rect.top}px`;
        panel.style.right = 'auto';
        panel.style.bottom = 'auto';
      }

      const offsetX = e.clientX - rect.left;
      const offsetY = e.clientY - rect.top;
      panel.classList.add('dragging');

      const onMove = (moveEvent) => {
        const maxLeft = Math.max(8, window.innerWidth - panel.offsetWidth - 8);
        const maxTop = Math.max(8, window.innerHeight - panel.offsetHeight - 8);
        const left = Math.min(Math.max(8, moveEvent.clientX - offsetX), maxLeft);
        const top = Math.min(Math.max(8, moveEvent.clientY - offsetY), maxTop);
        panel.style.left = `${left}px`;
        panel.style.top = `${top}px`;
        repositionOpenPopovers();
      };

      const onUp = (upEvent) => {
        panel.classList.remove('dragging');
        try {
          header.releasePointerCapture(upEvent.pointerId);
        } catch {
          // ignore
        }
        header.removeEventListener('pointermove', onMove);
        header.removeEventListener('pointerup', onUp);
        header.removeEventListener('pointercancel', onUp);
      };

      header.addEventListener('pointermove', onMove);
      header.addEventListener('pointerup', onUp);
      header.addEventListener('pointercancel', onUp);
    });

    window.addEventListener('resize', () => {
      clampPanelPosition();
      repositionOpenPopovers();
    });

    function setOpen(next) {
      isOpen = next;
      panel.inert = !isOpen;
      panel.classList.toggle('open', isOpen);
      toggleBtn.setAttribute('aria-expanded', String(isOpen));
      if (isOpen) {
        clampPanelPosition();
      } else {
        closeAllPopovers();
      }
    }

    toggleBtn.addEventListener('click', () => setOpen(!isOpen));
    closeBtn.addEventListener('click', () => setOpen(false));
    resetAllBtn.addEventListener('click', resetAll);

    applyBtn.addEventListener('click', async () => {
      const changes = getChanges();
      const payload = {
        changes,
        values: getAllValues(),
        formatted: formatChangesForAI(changes),
      };

      if (applyHandler) {
        await applyHandler(payload);
        markApplied();
      } else if (bridgeUrl) {
        try {
          const res = await fetch(bridgeUrl, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          });
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          markApplied();
        } catch {
          bridgeUrl = null;
          applyBtn.textContent = 'Failed to send';
          applyBtn.disabled = true;
        }
      }
    });

    ui = {
      setOpen,
      isOpen: () => isOpen,
      renderList,
      scheduleRender,
      updateSummary,
    };

    renderList();
    detectBridge();
  }

  window.Tweak = {
    define,
    group,
    effect,
    onApply,
    open: () => ui && ui.setOpen(true),
    close: () => ui && ui.setOpen(false),
    toggle: () => ui && ui.setOpen(!ui.isOpen()),
    reset: resetAll,
    getChanges,
  };

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', initUI, { once: true });
  } else {
    initUI();
  }
})();
