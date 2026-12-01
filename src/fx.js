// Visual effects: world-space particles (sparks, dust) and the 2D overlay
// that draws the cursor, the cut line and the slash flash.
import * as THREE from 'three';

// --- Particles -------------------------------------------------------------

export class Particles {
  constructor(scene, max = 1400) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.aux = new Float32Array(max * 3);   // size, alpha, glow
    this.vel = new Float32Array(max * 3);
    this.life = new Float32Array(max);
    this.span = new Float32Array(max);
    this.grow = new Float32Array(max);
    this.gravity = new Float32Array(max);
    this.size = new Float32Array(max);

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(this.pos, 3));
    geometry.setAttribute('color', new THREE.BufferAttribute(this.col, 3));
    geometry.setAttribute('aux', new THREE.BufferAttribute(this.aux, 3));
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      // Premultiplied output: glow particles add light, dust particles cover what is behind.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { scale: { value: 600 } },
      vertexShader: `
        attribute vec3 aux;
        attribute vec3 color;
        uniform float scale;
        varying vec3 vColor; varying float vAlpha; varying float vGlow;
        void main() {
          vColor = color; vAlpha = aux.y; vGlow = aux.z;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aux.x * scale / max(-mv.z, 0.1);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        varying vec3 vColor; varying float vAlpha; varying float vGlow;
        void main() {
          float d = length(gl_PointCoord - 0.5) * 2.0;
          float a = smoothstep(1.0, 0.0, d) * vAlpha;
          // Encode before premultiplying, otherwise faint dust comes out glowing.
          gl_FragColor = vec4(pow(vColor, vec3(1.0 / 2.2)) * a, a * (1.0 - vGlow));
        }`,
    });
    this.material = material;
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  setViewportHeight(pixels) { this.material.uniforms.scale.value = pixels; }

  spawn(x, y, z, vx, vy, vz, { life, size, color, glow = 0, gravity = 0, grow = 0 }) {
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set(color, i * 3);
    this.life[i] = this.span[i] = life;
    this.size[i] = size; this.grow[i] = grow; this.gravity[i] = gravity;
    this.aux[i * 3 + 2] = glow;
  }

  /** Sparks and stone dust where the blade passed through. */
  cutBurst(p) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 7;
      this.spawn(p.x, p.y, p.z, Math.cos(a) * s, Math.random() * 5 + 1, Math.sin(a) * s,
        { life: 0.35 + Math.random() * 0.5, size: 0.1 + Math.random() * 0.12, color: Math.random() < 0.4 ? [1, 1, 0.9] : [1, 0.62, 0.2], glow: 1, gravity: 9 });
    }
    for (let i = 0; i < 9; i++) {
      const a = Math.random() * Math.PI * 2, s = 0.5 + Math.random() * 1.6;
      this.spawn(p.x, p.y, p.z, Math.cos(a) * s, 0.3 + Math.random() * 0.8, Math.sin(a) * s,
        { life: 1.1 + Math.random() * 1.0, size: 0.45 + Math.random() * 0.5, color: [0.5, 0.36, 0.34], grow: 1.2 });
    }
  }

  /** Dust kicked up where a piece lands. */
  impactDust(p, strength) {
    const count = Math.round(4 + strength * 12);
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = (0.8 + Math.random() * 2.6) * (0.5 + strength);
      this.spawn(p.x, p.y, p.z, Math.cos(a) * s, 0.2 + Math.random() * 1.1 * strength, Math.sin(a) * s,
        { life: 1 + Math.random() * 1.3, size: 0.4 + Math.random() * 0.9 * (0.4 + strength), color: [0.46, 0.33, 0.33], grow: 1.5 });
    }
  }

  /** Fireball going off: a bright core, flying embers, then smoke. */
  fireBurst(p, power) {
    const embers = Math.round(30 + power * 50), reach = 5 + power * 9;
    for (let i = 0; i < embers; i++) {
      const a = Math.random() * Math.PI * 2, up = Math.random(), s = (0.3 + Math.random()) * reach;
      const flat = Math.sqrt(1 - up * up);
      this.spawn(p.x, p.y, p.z, Math.cos(a) * flat * s, up * s * 0.9 + 1, Math.sin(a) * flat * s,
        { life: 0.4 + Math.random() * 0.7, size: 0.16 + Math.random() * 0.3, color: Math.random() < 0.35 ? [1, 0.95, 0.7] : [1, 0.5, 0.12], glow: 1, gravity: 6 });
    }
    for (let i = 0; i < 6; i++) {
      this.spawn(p.x + (Math.random() - 0.5), p.y + Math.random(), p.z + (Math.random() - 0.5), 0, 1.5, 0,
        { life: 0.22 + Math.random() * 0.15, size: (2.2 + Math.random() * 2) * (0.6 + power), color: [1, 0.72, 0.3], glow: 1, grow: 1.2 });
    }
    this.smoke(p, Math.round(8 + power * 10), 1 + power * 2);
  }

  /** Dark smoke drifting up. */
  smoke(p, count, spread = 1) {
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, s = Math.random() * spread * 1.6;
      this.spawn(p.x + Math.cos(a) * s * 0.4, p.y + Math.random() * spread * 0.5, p.z + Math.sin(a) * s * 0.4, Math.cos(a) * s, 1.2 + Math.random() * 2.2, Math.sin(a) * s,
        { life: 1.4 + Math.random() * 1.6, size: 0.9 + Math.random() * 1.4, color: [0.16, 0.12, 0.16], grow: 2 });
    }
  }

  /** One puff behind a flying fireball. */
  trail(p) {
    this.spawn(p.x, p.y, p.z, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5, (Math.random() - 0.5) * 1.5,
      { life: 0.3 + Math.random() * 0.25, size: 0.35 + Math.random() * 0.3, color: [1, 0.55, 0.15], glow: 1 });
  }

  /** Sparks thrown out by a lightning strike. */
  shockSparks(p) {
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 13;
      this.spawn(p.x, p.y + 0.2, p.z, Math.cos(a) * s, 1 + Math.random() * 9, Math.sin(a) * s,
        { life: 0.3 + Math.random() * 0.6, size: 0.1 + Math.random() * 0.16, color: Math.random() < 0.5 ? [0.85, 0.95, 1] : [0.45, 0.7, 1], glow: 1, gravity: 12 });
    }
    this.spawn(p.x, p.y + 0.6, p.z, 0, 0, 0, { life: 0.18, size: 6, color: [0.75, 0.88, 1], glow: 1, grow: 0.8 });
    this.smoke(p, 7, 1.2);
  }

  /** Motes drawn up into a lift field. */
  liftMotes(centre, radius) {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius;
      this.spawn(centre.x + Math.cos(a) * r, 0.1 + Math.random() * centre.y * 0.6, centre.z + Math.sin(a) * r, -Math.sin(a) * 1.2, 2.5 + Math.random() * 3, Math.cos(a) * 1.2,
        { life: 0.8 + Math.random() * 0.7, size: 0.1 + Math.random() * 0.1, color: [0.4, 0.95, 0.85], glow: 1 });
    }
  }

  /** Rising motes while the monuments grow back. */
  mendMotes(p) {
    this.spawn(p.x + (Math.random() - 0.5) * 3, Math.random() * 1.5, p.z + (Math.random() - 0.5) * 3, 0, 2 + Math.random() * 3, 0,
      { life: 1 + Math.random(), size: 0.12 + Math.random() * 0.1, color: [0.35, 0.95, 0.85], glow: 1 });
  }

  update(dt) {
    for (let i = 0; i < this.max; i++) {
      if (this.life[i] <= 0) continue;
      this.life[i] -= dt;
      const k = Math.max(this.life[i] / this.span[i], 0), j = i * 3;
      const drag = Math.exp(-dt * 1.4);
      this.vel[j] *= drag; this.vel[j + 2] *= drag;
      this.vel[j + 1] = this.vel[j + 1] * drag - this.gravity[i] * dt;
      this.pos[j] += this.vel[j] * dt;
      this.pos[j + 1] = Math.max(this.pos[j + 1] + this.vel[j + 1] * dt, 0.02);
      this.pos[j + 2] += this.vel[j + 2] * dt;
      this.aux[j] = this.size[i] * (1 + this.grow[i] * (1 - k));
      this.aux[j + 1] = this.life[i] > 0 ? (this.aux[j + 2] > 0.5 ? k : k * 0.38) : 0;
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = attrs.aux.needsUpdate = attrs.color.needsUpdate = true;
  }
}

// --- 2D overlay ------------------------------------------------------------

const AMBER = '255, 170, 70';

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.flashes = [];
    this.lines = null;
    this.time = 0;
    this.resize();
  }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = window.innerWidth; this.height = window.innerHeight;
    this.canvas.width = Math.round(this.width * dpr);
    this.canvas.height = Math.round(this.height * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  /**
   * Speed lines racing toward a point on screen, as in an anime impact frame.
   * @param {boolean} dark black lines (over a bright frame) or white lines (over a dark one)
   */
  burstLines(x, y, seconds, dark) {
    this.lines = { x, y, life: seconds, span: seconds, dark };
  }

  /** Bright streak left behind when a cut is released. */
  flash(ax, ay, bx, by, hit) {
    this.flashes.push({ ax, ay, bx, by, t: 0, hit });
  }

  /**
   * @param {object} view what to draw this frame
   * @param {boolean} view.present a cursor exists
   * @param {number} view.x cursor x in CSS pixels
   * @param {number} view.y cursor y in CSS pixels
   * @param {boolean} view.armed the blade is out
   * @param {{x:number, y:number}|null} view.line start of the line being drawn
   * @param {number} view.mend 0..1 progress of the restore gesture
   * @param {number|null} view.charge ember charge 0..1 while one is held, else null
   * @param {boolean} view.lifting the lift field is up
   * @param {string} view.aim which spell's cursor to show when idle
   * @param {number} view.stasis fraction of a stasis left, 0 when time is running
   */
  draw(view, dt) {
    const ctx = this.ctx;
    this.time += dt;
    ctx.clearRect(0, 0, this.width, this.height);
    ctx.lineCap = 'round';

    if (this.lines) {
      const l = this.lines;
      l.life -= dt;
      if (l.life <= 0) {
        this.lines = null;
      } else {
        // Thin wedges from beyond the screen edge toward the impact, redrawn at random every frame so they flicker.
        const reach = Math.hypot(this.width, this.height), fade = l.life / l.span;
        ctx.fillStyle = l.dark ? `rgba(0, 0, 0, ${0.85 * fade})` : `rgba(255, 255, 255, ${0.9 * fade})`;
        ctx.beginPath();
        for (let i = 0; i < 54; i++) {
          const a = Math.random() * Math.PI * 2, w = 0.004 + Math.random() * 0.022;
          const inner = reach * (0.16 + Math.random() * 0.4);
          ctx.moveTo(l.x + Math.cos(a) * inner, l.y + Math.sin(a) * inner);
          ctx.lineTo(l.x + Math.cos(a - w) * reach, l.y + Math.sin(a - w) * reach);
          ctx.lineTo(l.x + Math.cos(a + w) * reach, l.y + Math.sin(a + w) * reach);
          ctx.closePath();
        }
        ctx.fill();
      }
    }
    if (view.stasis > 0) {
      // Stasis: a cold tint and a ring at the top that drains as time runs out.
      ctx.fillStyle = 'rgba(120, 170, 255, 0.1)';
      ctx.fillRect(0, 0, this.width, this.height);
      ctx.strokeStyle = 'rgba(200, 225, 255, 0.9)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(this.width / 2, 74, 18, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * view.stasis); ctx.stroke();
    }

    for (let i = this.flashes.length - 1; i >= 0; i--) {
      const f = this.flashes[i];
      f.t += dt / (f.hit ? 0.45 : 0.25);
      if (f.t >= 1) { this.flashes.splice(i, 1); continue; }
      const fade = (1 - f.t) * (1 - f.t);
      // The streak overshoots both ends of the drawn line and thins as it fades.
      const reach = 0.15 + f.t * (f.hit ? 1.6 : 0.4);
      const dx = f.bx - f.ax, dy = f.by - f.ay;
      this.glowLine(f.ax - dx * reach, f.ay - dy * reach, f.bx + dx * reach, f.by + dy * reach, (f.hit ? 16 : 8) * fade + 0.5, fade);
    }

    if (view.line) {
      const length = Math.hypot(view.x - view.line.x, view.y - view.line.y);
      const flicker = 0.85 + 0.15 * Math.sin(this.time * 38);
      this.glowLine(view.line.x, view.line.y, view.x, view.y, Math.min(5 + length * 0.015, 11) * flicker, 1);
      this.sparkle(view.line.x, view.line.y, 9, 0.8);
      this.sparkle(view.x, view.y, 17, 1);
    } else if (view.present && view.armed) {
      this.sparkle(view.x, view.y, 15 + Math.sin(this.time * 7) * 3, 1);
    } else if (view.present && view.charge !== null) {
      // Ember: a ring that fills as the charge builds.
      const r = 26 + view.charge * 12;
      ctx.lineWidth = 3;
      ctx.strokeStyle = 'rgba(255, 170, 70, 0.3)';
      ctx.beginPath(); ctx.arc(view.x, view.y, r, 0, Math.PI * 2); ctx.stroke();
      ctx.strokeStyle = 'rgba(255, 200, 110, 0.95)';
      ctx.lineWidth = 4;
      ctx.beginPath(); ctx.arc(view.x, view.y, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * view.charge); ctx.stroke();
    } else if (view.present && view.lifting) {
      // Lift: two rings turning against each other.
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.9)';
      ctx.lineWidth = 3;
      for (const [r, dir] of [[20, 1], [30, -1]]) {
        const a = this.time * 2.2 * dir;
        ctx.beginPath(); ctx.arc(view.x, view.y, r, a, a + Math.PI * 1.3); ctx.stroke();
      }
    } else if (view.present) {
      ctx.strokeStyle = 'rgba(190, 250, 240, 0.7)';
      ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(view.x, view.y, 9, 0, Math.PI * 2); ctx.stroke();
      if (view.aim === 'storm' || view.aim === 'meteor' || view.aim === 'tempest' || view.aim === 'lance') {
        // Storm: a crosshair, since the strike lands exactly here.
        ctx.beginPath();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          ctx.moveTo(view.x + dx * 13, view.y + dy * 13); ctx.lineTo(view.x + dx * 22, view.y + dy * 22);
        }
        ctx.stroke();
      }
    }

    if (view.present && view.mend > 0) {
      ctx.strokeStyle = 'rgba(94, 234, 212, 0.95)';
      ctx.lineWidth = 5;
      ctx.beginPath(); ctx.arc(view.x, view.y, 30, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * Math.min(view.mend, 1)); ctx.stroke();
    }
  }

  glowLine(ax, ay, bx, by, width, alpha) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const passes = [[width * 4.5, 0.1], [width * 2.2, 0.28], [width, 0.9]];
    for (const [w, a] of passes) {
      ctx.strokeStyle = `rgba(${AMBER}, ${a * alpha})`;
      ctx.lineWidth = w;
      ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    }
    ctx.strokeStyle = `rgba(255, 255, 255, ${alpha})`;
    ctx.lineWidth = Math.max(width * 0.4, 1);
    ctx.beginPath(); ctx.moveTo(ax, ay); ctx.lineTo(bx, by); ctx.stroke();
    ctx.restore();
  }

  /** Four-pointed star with a soft halo. */
  sparkle(x, y, radius, alpha) {
    const ctx = this.ctx;
    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    const halo = ctx.createRadialGradient(x, y, 0, x, y, radius * 1.8);
    halo.addColorStop(0, `rgba(${AMBER}, ${0.55 * alpha})`);
    halo.addColorStop(1, `rgba(${AMBER}, 0)`);
    ctx.fillStyle = halo;
    ctx.beginPath(); ctx.arc(x, y, radius * 1.8, 0, Math.PI * 2); ctx.fill();
    ctx.translate(x, y);
    ctx.rotate(this.time * 0.9);
    ctx.fillStyle = `rgba(255, 250, 235, ${alpha})`;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? radius : radius * 0.22, a = (i / 8) * Math.PI * 2;
      ctx.lineTo(Math.cos(a) * r, Math.sin(a) * r);
    }
    ctx.closePath(); ctx.fill();
    ctx.restore();
  }
}
