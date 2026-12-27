(() => {
  const canvas = document.getElementById('hero-canvas');
  const ctx = canvas.getContext('2d');
  const pulseBtn = document.getElementById('pulse-btn');

  const BG_COLOR = '#2b2d39';
  const PALETTE = ['#914dc7', '#79afc5', '#f472b6'];
  const PARTICLE_COUNT = 120;
  const FLOW_SPEED = 3.6;
  const LINK_DISTANCE = 215;
  const LINK_DISTANCE_SQ = LINK_DISTANCE * LINK_DISTANCE;
  const TRAIL_FADE = 0.6;
  const MOUSE_RADIUS = 480;
  const MOUSE_RADIUS_SQ = MOUSE_RADIUS * MOUSE_RADIUS;

  let width = 0;
  let height = 0;
  let dpr = 1;
  let time = 0;

  const particles = [];
  const ripples = [];
  const pointer = { x: 0, y: 0, active: false };

  function createParticle() {
    return {
      x: Math.random() * width,
      y: Math.random() * height,
      vx: (Math.random() - 0.5) * 0.7,
      vy: (Math.random() - 0.5) * 0.7,
      radius: 1.2 + Math.random() * 2.1,
      tone: Math.floor(Math.random() * 3),
      energy: 0,
    };
  }

  function resize() {
    const rect = canvas.parentElement.getBoundingClientRect();
    width = Math.max(rect.width, 1);
    height = Math.max(rect.height, 1);
    dpr = Math.min(window.devicePixelRatio || 1, 2);

    canvas.width = Math.round(width * dpr);
    canvas.height = Math.round(height * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    ctx.globalAlpha = 1;
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, width, height);

    if (particles.length === 0) {
      for (let i = 0; i < PARTICLE_COUNT; i++) {
        particles.push(createParticle());
      }
    }
  }

  function triggerRipple(x, y) {
    ripples.push({
      x,
      y,
      radius: 10,
      maxRadius: Math.max(width, height) * 0.45,
      alpha: 0.9,
    });
  }

  function flowAngle(x, y, t) {
    const nx = (x / width) * 2.4;
    const ny = (y / height) * 2.4;
    const a = Math.sin(nx * 2.1 + t * 0.65) * Math.cos(ny * 2.1 - t * 0.45);
    const b = Math.sin((nx + ny) * 1.5 - t * 0.35);
    const c = Math.cos((nx - ny) * 1.2 + t * 0.5);
    return (a + b * 0.6 + c * 0.4) * Math.PI;
  }

  function update(dt) {
    time += dt * 0.0009 * (0.35 + FLOW_SPEED * 0.65);

    for (let i = ripples.length - 1; i >= 0; i--) {
      const r = ripples[i];
      r.radius += dt * 0.52;
      r.alpha = Math.max(0, 1 - r.radius / r.maxRadius);
      if (r.alpha <= 0.01) ripples.splice(i, 1);
    }

    const maxVel = 2.0 + FLOW_SPEED * 1.8;

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const angle = flowAngle(p.x, p.y, time);

      p.vx += Math.cos(angle) * 0.075 * FLOW_SPEED;
      p.vy += Math.sin(angle) * 0.075 * FLOW_SPEED;

      if (pointer.active) {
        const dx = pointer.x - p.x;
        const dy = pointer.y - p.y;
        const distSq = dx * dx + dy * dy;

        if (distSq > 1 && distSq < MOUSE_RADIUS_SQ) {
          const dist = Math.sqrt(distSq);
          const falloff = 1 - dist / MOUSE_RADIUS;
          const force = falloff * falloff * 0.9;
          const nx = dx / dist;
          const ny = dy / dist;

          p.vx += (-ny * 1.1 + nx * 0.25) * force;
          p.vy += (nx * 1.1 + ny * 0.25) * force;
          p.energy = Math.min(1, p.energy + falloff * 0.16);
        }
      }

      for (let j = 0; j < ripples.length; j++) {
        const r = ripples[j];
        const dx = p.x - r.x;
        const dy = p.y - r.y;
        const dist = Math.hypot(dx, dy);
        const band = Math.abs(dist - r.radius);
        if (band < 38 && dist > 1) {
          const push = (1 - band / 38) * r.alpha * 1.8;
          p.vx += (dx / dist) * push;
          p.vy += (dy / dist) * push;
          p.energy = Math.min(1, p.energy + push * 0.45);
        }
      }

      p.vx *= 0.945;
      p.vy *= 0.945;

      const vel = Math.hypot(p.vx, p.vy);
      if (vel > maxVel) {
        p.vx = (p.vx / vel) * maxVel;
        p.vy = (p.vy / vel) * maxVel;
      }

      p.x += p.vx;
      p.y += p.vy;
      p.energy *= 0.96;

      if (p.x < -14) p.x = width + 14;
      else if (p.x > width + 14) p.x = -14;
      if (p.y < -14) p.y = height + 14;
      else if (p.y > height + 14) p.y = -14;
    }
  }

  function render() {
    ctx.globalAlpha = TRAIL_FADE;
    ctx.fillStyle = BG_COLOR;
    ctx.fillRect(0, 0, width, height);

    if (pointer.active) {
      const aura = ctx.createRadialGradient(
        pointer.x,
        pointer.y,
        0,
        pointer.x,
        pointer.y,
        MOUSE_RADIUS
      );
      aura.addColorStop(0, PALETTE[0]);
      aura.addColorStop(0.5, PALETTE[1]);
      aura.addColorStop(1, 'transparent');
      ctx.globalAlpha = 0.09;
      ctx.fillStyle = aura;
      ctx.beginPath();
      ctx.arc(pointer.x, pointer.y, MOUSE_RADIUS, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.lineWidth = 1;
    for (let i = 0; i < particles.length; i++) {
      const a = particles[i];
      for (let j = i + 1; j < particles.length; j++) {
        const b = particles[j];
        const dx = a.x - b.x;
        const dy = a.y - b.y;
        const distSq = dx * dx + dy * dy;

        if (distSq < LINK_DISTANCE_SQ) {
          const ratio = 1 - Math.sqrt(distSq) / LINK_DISTANCE;
          const boost = (a.energy + b.energy) * 0.28;
          ctx.globalAlpha = Math.min(0.65, ratio * 0.26 + boost * ratio);
          ctx.strokeStyle = PALETTE[a.tone];
          ctx.beginPath();
          ctx.moveTo(a.x, a.y);
          ctx.lineTo(b.x, b.y);
          ctx.stroke();
        }
      }
    }

    for (let i = 0; i < ripples.length; i++) {
      const r = ripples[i];
      ctx.globalAlpha = r.alpha * 0.45;
      ctx.strokeStyle = PALETTE[1];
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.arc(r.x, r.y, r.radius, 0, Math.PI * 2);
      ctx.stroke();
    }

    for (let i = 0; i < particles.length; i++) {
      const p = particles[i];
      const color = PALETTE[p.tone];
      const rad = p.radius + p.energy * 1.6;

      ctx.globalAlpha = 0.16 + p.energy * 0.26;
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad * 3.1, 0, Math.PI * 2);
      ctx.fill();

      ctx.globalAlpha = 0.8 + p.energy * 0.2;
      ctx.beginPath();
      ctx.arc(p.x, p.y, rad, 0, Math.PI * 2);
      ctx.fill();
    }

    ctx.globalAlpha = 1;
  }

  let lastTime = performance.now();
  function loop(now) {
    const dt = Math.min(now - lastTime, 40);
    lastTime = now;

    update(dt);
    render();
    requestAnimationFrame(loop);
  }

  function setPointer(clientX, clientY) {
    const rect = canvas.getBoundingClientRect();
    pointer.x = clientX - rect.left;
    pointer.y = clientY - rect.top;
    pointer.active = true;
  }

  canvas.addEventListener('pointermove', (e) => setPointer(e.clientX, e.clientY));
  canvas.addEventListener('pointerdown', (e) => {
    setPointer(e.clientX, e.clientY);
    triggerRipple(pointer.x, pointer.y);
  });
  canvas.addEventListener('pointerleave', () => {
    pointer.active = false;
  });

  pulseBtn.addEventListener('click', () => {
    triggerRipple(width * 0.5, height * 0.5);
  });

  window.addEventListener('resize', resize);

  resize();
  requestAnimationFrame(loop);
})();
