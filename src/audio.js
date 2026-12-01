// Synthesised sound effects. No audio files: everything is built from
// oscillators and filtered noise with the Web Audio API.

export class Sfx {
  constructor() {
    this.ctx = null;
    this.muted = false;
    this.hum = null;
    this.lastThud = 0;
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
    this.tone('sine', 95 + Math.random() * 40, 34, 0.32, 0.12 + 0.4 * strength);
    this.burst('lowpass', 520, 70, 0.28, 0.08 + 0.25 * strength);
  }

  mend() {
    [392, 523, 659, 784, 1047].forEach((f, i) => this.tone('sine', f, f * 1.01, 0.5, 0.1, i * 0.09));
  }
}
