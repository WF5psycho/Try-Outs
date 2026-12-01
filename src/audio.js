// Sound. Big moments use recorded effects from assets/sfx; everything else,
// and every effect whose file has not loaded, is synthesised from oscillators
// and filtered noise with the Web Audio API.

const SAMPLES = ['boom', 'thunder', 'slash', 'singularity', 'universe', 'meteor', 'beam', 'stasis', 'rapture', 'crash', 'lift', 'mend'];

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.hum = null;
    this.chargeHum = null;
    this.liftHum = null;
    this.lastThud = 0;
    this.lastCrash = 0;
    this.samples = {};           // name -> decoded AudioBuffer
    this.loops = {};             // name -> { source, amp } while playing
  }

  /** Fetch and decode the recorded effects. Missing files are skipped: the synth covers for them. */
  async loadSamples() {
    await Promise.all(SAMPLES.map(async (name) => {
      try {
        const response = await fetch(new URL(`../assets/sfx/${name}.mp3`, import.meta.url));
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        this.samples[name] = await this.ctx.decodeAudioData(await response.arrayBuffer());
      } catch (error) {
        console.warn(`Sound "${name}" not loaded; using the synthesised version.`, error);
      }
    }));
  }

  /**
   * Play a recorded effect once.
   * @returns {boolean} false when it is not loaded, so the caller can fall back to the synth
   */
  play(name, gain = 1, rate = 1) {
    if (!this.ctx || !this.samples[name]) return false;
    const source = this.ctx.createBufferSource(), amp = this.ctx.createGain();
    source.buffer = this.samples[name];
    source.playbackRate.value = rate;
    amp.gain.value = gain;
    source.connect(amp).connect(this.master);
    source.start();
    return true;
  }

  /** Start or stop a recorded effect playing in a loop. */
  loop(name, on, gain = 1) {
    if (!this.ctx) return false;
    const playing = this.loops[name];
    if (on && !playing && this.samples[name]) {
      const source = this.ctx.createBufferSource(), amp = this.ctx.createGain();
      source.buffer = this.samples[name];
      source.loop = true;
      amp.gain.value = 0.0001;
      amp.gain.setTargetAtTime(gain, this.ctx.currentTime, 0.08);
      source.connect(amp).connect(this.master);
      source.start();
      this.loops[name] = { source, amp };
    } else if (!on && playing) {
      playing.amp.gain.setTargetAtTime(0.0001, this.ctx.currentTime, 0.1);
      playing.source.stop(this.ctx.currentTime + 0.6);
      delete this.loops[name];
    }
    return Boolean(this.samples[name]);
  }

  /** Must be called from a user gesture (browsers block audio before one). */
  unlock() {
    if (this.ctx) { this.ctx.resume(); return; }
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    this.ctx = new Ctx();
    this.master = this.ctx.createGain();
    this.master.gain.value = this.muted ? 0 : 0.8;
    this.master.connect(this.ctx.destination);
    const size = this.ctx.sampleRate * 2;
    this.noise = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
    const data = this.noise.getChannelData(0);
    for (let i = 0; i < size; i++) data[i] = Math.random() * 2 - 1;
    this.startWind();
    this.loadSamples();
  }

  setMuted(muted) {
    this.muted = muted;
    if (this.ctx) this.master.gain.setTargetAtTime(muted ? 0 : 0.8, this.ctx.currentTime, 0.03);
  }

  tone(type, from, to, duration, gain, delay = 0) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime + delay;
    const osc = this.ctx.createOscillator(), amp = this.ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(Math.max(to, 1), t + duration);
    amp.gain.setValueAtTime(0.0001, t);
    amp.gain.exponentialRampToValueAtTime(gain, t + 0.012);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    osc.connect(amp).connect(this.master);
    osc.start(t); osc.stop(t + duration + 0.05);
  }

  burst(filterType, from, to, duration, gain, q = 1) {
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    const src = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), amp = this.ctx.createGain();
    src.buffer = this.noise;
    src.loopStart = Math.random(); src.loop = true;
    filter.type = filterType; filter.Q.value = q;
    filter.frequency.setValueAtTime(from, t);
    filter.frequency.exponentialRampToValueAtTime(Math.max(to, 10), t + duration);
    amp.gain.setValueAtTime(gain, t);
    amp.gain.exponentialRampToValueAtTime(0.0001, t + duration);
    src.connect(filter).connect(amp).connect(this.master);
    src.start(t); src.stop(t + duration + 0.05);
  }

  startWind() {
    const src = this.ctx.createBufferSource(), filter = this.ctx.createBiquadFilter(), amp = this.ctx.createGain();
    const lfo = this.ctx.createOscillator(), depth = this.ctx.createGain();
    src.buffer = this.noise; src.loop = true;
    filter.type = 'bandpass'; filter.frequency.value = 420; filter.Q.value = 0.6;
    amp.gain.value = 0.035;
    lfo.frequency.value = 0.11; depth.gain.value = 180;
    lfo.connect(depth).connect(filter.frequency);
    src.connect(filter).connect(amp).connect(this.master);
    src.start(); lfo.start();
  }

  arm() {
    this.tone('sine', 880, 1320, 0.16, 0.12);
    this.tone('sine', 1760, 2640, 0.22, 0.06, 0.05);
  }

  /** Held hum while a cut is being drawn; `amount` 0..1 follows the line length. */
  drawing(amount) {
    if (!this.ctx) return;
    if (!this.hum) {
      const osc = this.ctx.createOscillator(), filter = this.ctx.createBiquadFilter(), amp = this.ctx.createGain();
      osc.type = 'sawtooth';
      filter.type = 'lowpass'; filter.Q.value = 6;
      amp.gain.value = 0.0001;
      osc.connect(filter).connect(amp).connect(this.master);
      osc.start();
      this.hum = { osc, filter, amp };
    }
    const t = this.ctx.currentTime;
    this.hum.osc.frequency.setTargetAtTime(110 + amount * 150, t, 0.05);
    this.hum.filter.frequency.setTargetAtTime(500 + amount * 2200, t, 0.05);
    this.hum.amp.gain.setTargetAtTime(0.07, t, 0.04);
  }

  stopDrawing() {
    if (!this.hum) return;
    const { osc, amp } = this.hum, t = this.ctx.currentTime;
    amp.gain.setTargetAtTime(0.0001, t, 0.03);
    osc.stop(t + 0.25);
    this.hum = null;
  }

  slash(hit) {
    if (hit && this.play('slash', 0.8)) {
      this.tone('sine', 150, 38, 0.6, 0.45);
      return;
    }
    this.burst('bandpass', 5200, 700, 0.3, hit ? 0.5 : 0.25, 1.4);
    this.tone('triangle', 2400, 320, 0.26, hit ? 0.14 : 0.06);
    if (hit) {
      this.tone('sine', 150, 38, 0.6, 0.55);
      this.burst('lowpass', 900, 80, 0.5, 0.35);
    }
  }

  fizzle() {
    this.tone('sine', 520, 260, 0.14, 0.07);
  }

  thud(strength) {
    if (!this.ctx || this.ctx.currentTime - this.lastThud < 0.07) return;
    this.lastThud = this.ctx.currentTime;
    // A really heavy landing gets the recorded collapse, at most once a second.
    if (strength > 0.55 && this.ctx.currentTime - this.lastCrash > 1 && this.play('crash', 0.35 + strength * 0.4, 0.9 + Math.random() * 0.2)) {
      this.lastCrash = this.ctx.currentTime;
    }
    this.tone('sine', 95 + Math.random() * 40, 34, 0.32, 0.12 + 0.4 * strength);
    this.burst('lowpass', 520, 70, 0.28, 0.08 + 0.25 * strength);
  }

  /** Held tone while an ember charges; `power` 0..1. */
  charging(power) {
    if (!this.ctx) return;
    if (!this.chargeHum) {
      const osc = this.ctx.createOscillator(), amp = this.ctx.createGain();
      osc.type = 'triangle';
      amp.gain.value = 0.0001;
      osc.connect(amp).connect(this.master);
      osc.start();
      this.chargeHum = { osc, amp };
    }
    const t = this.ctx.currentTime;
    this.chargeHum.osc.frequency.setTargetAtTime(140 + power * 380, t, 0.06);
    this.chargeHum.amp.gain.setTargetAtTime(0.05 + power * 0.07, t, 0.05);
  }

  stopCharging() {
    if (!this.chargeHum) return;
    const { osc, amp } = this.chargeHum, t = this.ctx.currentTime;
    amp.gain.setTargetAtTime(0.0001, t, 0.03);
    osc.stop(t + 0.25);
    this.chargeHum = null;
  }

  launch() {
    this.burst('bandpass', 900, 2600, 0.35, 0.35, 0.8);
    this.tone('sawtooth', 220, 90, 0.3, 0.08);
  }

  /** @param {number} power 0..1 @param {number} nearness 0..1, 1 = right next to the player */
  boom(power, nearness) {
    const gain = (0.35 + 0.5 * power) * (0.25 + 0.75 * nearness);
    if (this.play('boom', gain * 1.3, 1.15 - power * 0.3)) {
      this.tone('sine', 110, 28, 0.8, gain * 0.6);
      return;
    }
    this.tone('sine', 120, 28, 0.9, gain);
    this.burst('lowpass', 1800, 60, 0.9, gain * 0.9);
    this.burst('bandpass', 3000, 400, 0.25, gain * 0.4, 0.7);
  }

  thunder(nearness) {
    const gain = 0.3 + 0.6 * nearness;
    if (this.play('thunder', gain, 0.9 + Math.random() * 0.25)) return;
    this.burst('highpass', 2500, 6000, 0.12, gain * 0.7);           // the crack
    this.burst('lowpass', 700, 50, 1.6, gain);                       // the roll
    this.tone('sine', 90, 30, 1.2, gain * 0.7);
  }

  /** Shimmer while stones are held in the air. */
  lifting(on) {
    if (!this.ctx) return;
    if (this.samples.lift) { this.loop('lift', on, 0.5); return; }
    if (on && !this.liftHum) {
      const a = this.ctx.createOscillator(), b = this.ctx.createOscillator(), amp = this.ctx.createGain();
      a.type = b.type = 'sine';
      a.frequency.value = 196; b.frequency.value = 294.5;          // a fifth, slightly detuned so it beats
      amp.gain.value = 0.0001;
      a.connect(amp); b.connect(amp); amp.connect(this.master);
      a.start(); b.start();
      amp.gain.setTargetAtTime(0.06, this.ctx.currentTime, 0.15);
      this.liftHum = { a, b, amp };
    } else if (!on && this.liftHum) {
      const { a, b, amp } = this.liftHum, t = this.ctx.currentTime;
      amp.gain.setTargetAtTime(0.0001, t, 0.08);
      a.stop(t + 0.5); b.stop(t + 0.5);
      this.liftHum = null;
    }
  }

  mend() {
    if (this.play('mend', 0.7)) return;
    [392, 523, 659, 784, 1047].forEach((f, i) => this.tone('sine', f, f * 1.01, 0.5, 0.1, i * 0.09));
  }
}
