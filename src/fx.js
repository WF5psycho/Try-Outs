// Visual effects: world-space particles (sparks, dust) and the 2D overlay
// that draws the cursor, the cut line and the slash flash.
import * as THREE from 'three';

// --- Particles -------------------------------------------------------------

// The four pictures in the particle sheet (assets/img/particles.png), left to right.
export const SPRITE = { SMOKE: 0, FIRE: 1, SPARKLE: 2, DOT: 3 };
const PARTICLE_SHEET = new URL('../assets/img/particles.png', import.meta.url).href;
const FLARE_IMAGE = new URL('../assets/img/flare.jpg', import.meta.url).href;
// The sparkle picture is mostly thin rays: drawn this much larger, its core matches a dot of the asked size.
const SPARKLE_SCALE = 2.6;

let flareMap = null;
/**
 * A star-shaped glare that always faces the camera and adds its light to whatever is behind it.
 * @param {string} colour
 * @param {number} size metres across
 */
export function makeFlare(colour, size) {
  if (!flareMap) {
    flareMap = new THREE.TextureLoader().load(FLARE_IMAGE);
    flareMap.colorSpace = THREE.SRGBColorSpace;
  }
  const sprite = new THREE.Sprite(new THREE.SpriteMaterial({
    map: flareMap, color: colour, blending: THREE.AdditiveBlending, depthWrite: false, fog: false, transparent: true,
  }));
  sprite.scale.setScalar(size);
  return sprite;
}

export class Particles {
  constructor(scene, max = 1400) {
    this.max = max;
    this.next = 0;
    this.pos = new Float32Array(max * 3);
    this.col = new Float32Array(max * 3);
    this.aux = new Float32Array(max * 3);   // size, alpha, glow
    this.look = new Float32Array(max * 2);  // which picture, and how far it is turned (radians)
    this.spin = new Float32Array(max);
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
    geometry.setAttribute('look', new THREE.BufferAttribute(this.look, 2));
    // The sheet holds raw display colours and is never shrunk, so pictures do not bleed into their neighbours.
    const sheet = new THREE.TextureLoader().load(PARTICLE_SHEET);
    sheet.generateMipmaps = false;
    sheet.minFilter = sheet.magFilter = THREE.LinearFilter;
    const material = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      // Premultiplied output: glow particles add light, dust particles cover what is behind.
      blending: THREE.CustomBlending, blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
      uniforms: { scale: { value: 600 }, sheet: { value: sheet } },
      vertexShader: `
        attribute vec3 aux;
        attribute vec3 color;
        attribute vec2 look;
        uniform float scale;
        varying vec3 vColor; varying float vAlpha; varying float vGlow; varying vec3 vLook;
        void main() {
          vColor = color; vAlpha = aux.y; vGlow = aux.z;
          vLook = vec3(look.x, cos(look.y), sin(look.y));
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          gl_PointSize = aux.x * scale / max(-mv.z, 0.1);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: `
        uniform sampler2D sheet;
        varying vec3 vColor; varying float vAlpha; varying float vGlow; varying vec3 vLook;
        void main() {
          // Turn the picture about its middle, then pick its cell out of the sheet.
          vec2 c = gl_PointCoord - 0.5;
          vec2 uv = vec2(c.x * vLook.y - c.y * vLook.z, c.x * vLook.z + c.y * vLook.y) + 0.5;
          vec4 texel = texture2D(sheet, vec2((floor(vLook.x + 0.5) + clamp(uv.x, 0.01, 0.99)) * 0.25, 1.0 - clamp(uv.y, 0.0, 1.0)));
          // Fade to nothing at the rim, so a turned picture never shows its square corners.
          float a = texel.a * smoothstep(1.0, 0.8, length(c) * 2.0) * vAlpha;
          // Encode before premultiplying, otherwise faint dust comes out glowing.
          gl_FragColor = vec4(pow(vColor, vec3(1.0 / 2.2)) * texel.rgb * a, a * (1.0 - vGlow));
        }`,
    });
    this.material = material;
    this.points = new THREE.Points(geometry, material);
    this.points.frustumCulled = false;
    scene.add(this.points);
  }

  setViewportHeight(pixels) { this.material.uniforms.scale.value = pixels; }

  /**
   * @param {object} look
   * @param {number} look.life seconds
   * @param {number} look.size metres across
   * @param {number[]} look.color r, g, b (0..1); multiplies the picture's own colours
   * @param {number} [look.glow] 1 adds light, 0 covers what is behind
   * @param {number} [look.grow] how much larger it is at the end of its life, as a fraction
   * @param {number} [look.sprite] one of SPRITE; by default a dot when glowing, a puff of smoke otherwise
   */
  spawn(x, y, z, vx, vy, vz, { life, size, color, glow = 0, gravity = 0, grow = 0, sprite = glow ? SPRITE.DOT : SPRITE.SMOKE }) {
    if (sprite === SPRITE.SPARKLE) size *= SPARKLE_SCALE;
    const i = this.next;
    this.next = (this.next + 1) % this.max;
    this.pos.set([x, y, z], i * 3);
    this.vel.set([vx, vy, vz], i * 3);
    this.col.set(color, i * 3);
    this.life[i] = this.span[i] = life;
    this.size[i] = size; this.grow[i] = grow; this.gravity[i] = gravity;
    this.aux[i * 3 + 2] = glow;
    this.look[i * 2] = sprite;
    // Dots are round, so only the pictures need turning. Smoke and fire also keep turning slowly.
    this.look[i * 2 + 1] = sprite === SPRITE.DOT ? 0 : Math.random() * Math.PI * 2;
    this.spin[i] = sprite === SPRITE.SMOKE || sprite === SPRITE.FIRE ? (Math.random() - 0.5) * 1.6 : 0;
  }

  /** Sparks and stone dust where the blade passed through. */
  cutBurst(p) {
    for (let i = 0; i < 16; i++) {
      const a = Math.random() * Math.PI * 2, s = 2 + Math.random() * 7;
      this.spawn(p.x, p.y, p.z, Math.cos(a) * s, Math.random() * 5 + 1, Math.sin(a) * s,
        { life: 0.35 + Math.random() * 0.5, size: 0.1 + Math.random() * 0.12, color: Math.random() < 0.4 ? [1, 1, 0.9] : [1, 0.62, 0.2], glow: 1, gravity: 9, sprite: i % 3 ? SPRITE.DOT : SPRITE.SPARKLE });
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
        { life: 0.4 + Math.random() * 0.7, size: 0.16 + Math.random() * 0.3, color: Math.random() < 0.35 ? [1, 0.95, 0.7] : [1, 0.5, 0.12], glow: 1, gravity: 6, sprite: i % 4 ? SPRITE.DOT : SPRITE.SPARKLE });
    }
    // The fireball itself: a few painted bursts of flame, swelling and turning.
    const spread = 1 + power * 1.5;
    for (let i = 0; i < 9; i++) {
      this.spawn(p.x + (Math.random() - 0.5) * spread, p.y + Math.random() * spread, p.z + (Math.random() - 0.5) * spread, (Math.random() - 0.5) * 3, 1.5 + Math.random() * 2, (Math.random() - 0.5) * 3,
        { life: 0.3 + Math.random() * 0.3, size: (2.4 + Math.random() * 2.2) * (0.6 + power), color: [1, 0.92, 0.8], glow: 0.75, grow: 1.1, sprite: SPRITE.FIRE });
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
      { life: 0.3 + Math.random() * 0.25, size: 0.6 + Math.random() * 0.5, color: [1, 0.9, 0.75], glow: 0.8, sprite: SPRITE.FIRE });
  }

  /** Sparks thrown out by a lightning strike. */
  shockSparks(p) {
    for (let i = 0; i < 46; i++) {
      const a = Math.random() * Math.PI * 2, s = 3 + Math.random() * 13;
      this.spawn(p.x, p.y + 0.2, p.z, Math.cos(a) * s, 1 + Math.random() * 9, Math.sin(a) * s,
        { life: 0.3 + Math.random() * 0.6, size: 0.1 + Math.random() * 0.16, color: Math.random() < 0.5 ? [0.85, 0.95, 1] : [0.45, 0.7, 1], glow: 1, gravity: 12, sprite: i % 3 ? SPRITE.DOT : SPRITE.SPARKLE });
    }
    this.spawn(p.x, p.y + 0.6, p.z, 0, 0, 0, { life: 0.18, size: 6, color: [0.75, 0.88, 1], glow: 1, grow: 0.8 });
    this.smoke(p, 7, 1.2);
  }

  /** Motes drawn up into a lift field. */
  liftMotes(centre, radius) {
    for (let i = 0; i < 3; i++) {
      const a = Math.random() * Math.PI * 2, r = Math.sqrt(Math.random()) * radius;
      this.spawn(centre.x + Math.cos(a) * r, 0.1 + Math.random() * centre.y * 0.6, centre.z + Math.sin(a) * r, -Math.sin(a) * 1.2, 2.5 + Math.random() * 3, Math.cos(a) * 1.2,
        { life: 0.8 + Math.random() * 0.7, size: 0.1 + Math.random() * 0.1, color: [0.4, 0.95, 0.85], glow: 1, sprite: SPRITE.SPARKLE });
    }
  }

  /** Rising motes while the monuments grow back. */
  mendMotes(p) {
    this.spawn(p.x + (Math.random() - 0.5) * 3, Math.random() * 1.5, p.z + (Math.random() - 0.5) * 3, 0, 2 + Math.random() * 3, 0,
      { life: 1 + Math.random(), size: 0.12 + Math.random() * 0.1, color: [0.35, 0.95, 0.85], glow: 1, sprite: SPRITE.SPARKLE });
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
      this.aux[j + 1] = this.life[i] > 0 ? (this.aux[j + 2] > 0.5 ? k : k * 0.45) : 0;
      this.look[i * 2 + 1] += this.spin[i] * dt;
    }
    const attrs = this.points.geometry.attributes;
    attrs.position.needsUpdate = attrs.aux.needsUpdate = attrs.color.needsUpdate = attrs.look.needsUpdate = true;
  }
}

// --- 2D overlay ------------------------------------------------------------

const AMBER = '255, 170, 70';

export class Overlay {
  constructor(canvas) {
    this.canvas = canvas;
    this.ctx = canvas.getContext('2d');
    this.flashes = [];
    this.stamps = [];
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

  /**
   * A finished stroke, left glowing for a moment: in the spell's colour with
   * its name when it was a rune, or crumbling away in grey when it was not.
   * @param {{x:number,y:number}[]} points
   * @param {string} colour as "r, g, b"
   * @param {string} [label] spell name to show at the rune's centre
   */
  stamp(points, colour, label = '') {
    if (points.length < 2) return;
    let x = 0, y = 0;
    for (const p of points) { x += p.x; y += p.y; }
    this.stamps.push({ points: points.map(p => ({ ...p })), colour, label, x: x / points.length, y: y / points.length, t: 0 });
  }

  polyline(points, width, style) {
    const ctx = this.ctx;
    ctx.strokeStyle = style;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 1; i < points.length; i++) ctx.lineTo(points[i].x, points[i].y);
    ctx.stroke();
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
   * @param {{x:number, y:number}[]|null} view.stroke the rune being drawn, if any
   * @param {{name:string, colour:string}|null} view.hint the spell the stroke currently reads as
   * @param {boolean} view.lifting a carried-spell is following the cursor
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

    ctx.lineJoin = 'round';
    for (let i = this.stamps.length - 1; i >= 0; i--) {
      const stamp = this.stamps[i];
      stamp.t += dt / (stamp.label ? 0.9 : 0.4);
      if (stamp.t >= 1) { this.stamps.splice(i, 1); continue; }
      const fade = (1 - stamp.t) * (1 - stamp.t);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      // A cast rune swells slightly as it fades; a failed stroke just fades.
      if (stamp.label) {
        const grow = 1 + stamp.t * 0.25;
        ctx.translate(stamp.x, stamp.y); ctx.scale(grow, grow); ctx.translate(-stamp.x, -stamp.y);
      }
      this.polyline(stamp.points, 22, `rgba(${stamp.colour}, ${0.18 * fade})`);
      this.polyline(stamp.points, 9, `rgba(${stamp.colour}, ${0.7 * fade})`);
      this.polyline(stamp.points, 3, `rgba(255, 255, 255, ${fade})`);
      ctx.restore();
      if (stamp.label) {
        ctx.font = '700 26px Georgia, "Times New Roman", serif';
        ctx.textAlign = 'center';
        ctx.fillStyle = `rgba(255, 245, 220, ${fade})`;
        ctx.shadowColor = `rgba(${stamp.colour}, ${fade})`; ctx.shadowBlur = 16;
        ctx.fillText(stamp.label, stamp.x, stamp.y - 14 - stamp.t * 30);
        ctx.shadowBlur = 0;
      }
    }

    if (view.stroke && view.stroke.length > 1) {
      // The rune being drawn: a glowing trail, brightest at the pen.
      const flicker = 0.85 + 0.15 * Math.sin(this.time * 38);
      ctx.save();
      ctx.globalCompositeOperation = 'lighter';
      this.polyline(view.stroke, 24 * flicker, `rgba(${AMBER}, 0.14)`);
      this.polyline(view.stroke, 10 * flicker, `rgba(${AMBER}, 0.55)`);
      this.polyline(view.stroke, 3.5, 'rgba(255, 255, 255, 0.95)');
      ctx.restore();
      const tip = view.stroke[view.stroke.length - 1];
      this.sparkle(tip.x, tip.y, 17, 1);
      if (view.hint) {
        // What the stroke reads as so far, beside the pen.
        ctx.font = '700 22px Georgia, "Times New Roman", serif';
        ctx.textAlign = 'left';
        // A dark outline keeps it readable over a bright sky.
        ctx.lineWidth = 5; ctx.lineJoin = 'round';
        ctx.strokeStyle = 'rgba(12, 8, 28, 0.9)';
        ctx.strokeText(view.hint.name, tip.x + 24, tip.y - 18);
        ctx.fillStyle = `rgb(${view.hint.colour})`;
        ctx.fillText(view.hint.name, tip.x + 24, tip.y - 18);
      }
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
