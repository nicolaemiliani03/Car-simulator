// Procedural engine, tyre, wind and kerb sounds with the Web Audio API.

function noiseBuffer(ctx, seconds = 2) {
  const len = ctx.sampleRate * seconds;
  const buf = ctx.createBuffer(1, len, ctx.sampleRate);
  const d = buf.getChannelData(0);
  let last = 0;
  for (let i = 0; i < len; i++) {
    const w = Math.random() * 2 - 1;
    last = (last + 0.02 * w) / 1.02; // brown-ish
    d[i] = w * 0.5 + last * 3;
  }
  return buf;
}

function distortionCurve(amount) {
  const n = 2048, curve = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const x = (i * 2) / n - 1;
    curve[i] = ((3 + amount) * x * 20 * (Math.PI / 180)) / (Math.PI + amount * Math.abs(x));
  }
  return curve;
}

export class CarAudio {
  constructor(spec) {
    this.spec = spec;
    const AC = window.AudioContext || window.webkitAudioContext;
    this.ctx = new AC();
    const ctx = this.ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.5;
    const comp = ctx.createDynamicsCompressor();
    this.master.connect(comp).connect(ctx.destination);

    // --- engine: harmonics of the firing frequency through distortion + filter ---
    this.engineGain = ctx.createGain();
    this.engineFilter = ctx.createBiquadFilter();
    this.engineFilter.type = 'lowpass';
    this.engineFilter.Q.value = 2.5;
    const shaper = ctx.createWaveShaper();
    shaper.curve = distortionCurve(spec.engine.cylinders >= 8 ? 30 : 60);
    shaper.oversample = '2x';
    this.engineGain.connect(this.engineFilter).connect(this.master);
    this.oscs = [];
    const harmonics = [
      [0.5, 'sine', 0.55], [1, 'sawtooth', 0.38], [1.5, 'triangle', 0.12], [2, 'sawtooth', 0.14], [3, 'square', 0.035],
    ];
    const pre = ctx.createGain();
    pre.gain.value = 0.6;
    pre.connect(shaper).connect(this.engineGain);
    for (const [mult, type, g] of harmonics) {
      const o = ctx.createOscillator();
      o.type = type;
      const gg = ctx.createGain();
      gg.gain.value = g;
      o.connect(gg).connect(pre);
      o.start();
      this.oscs.push({ o, mult });
    }
    // intake / exhaust roar
    const noise = noiseBuffer(ctx);
    const roar = ctx.createBufferSource();
    roar.buffer = noise; roar.loop = true;
    this.roarFilter = ctx.createBiquadFilter();
    this.roarFilter.type = 'bandpass'; this.roarFilter.Q.value = 1.2;
    this.roarGain = ctx.createGain(); this.roarGain.gain.value = 0;
    roar.connect(this.roarFilter).connect(this.roarGain).connect(this.master);
    roar.start();

    // --- tyre squeal ---
    const sq = ctx.createBufferSource();
    sq.buffer = noise; sq.loop = true;
    this.squealFilter = ctx.createBiquadFilter();
    this.squealFilter.type = 'bandpass'; this.squealFilter.frequency.value = 900; this.squealFilter.Q.value = 9;
    this.squealGain = ctx.createGain(); this.squealGain.gain.value = 0;
    const sqOsc = ctx.createOscillator(); sqOsc.type = 'triangle'; sqOsc.frequency.value = 820;
    const sqOscGain = ctx.createGain(); sqOscGain.gain.value = 0.15;
    sqOsc.connect(sqOscGain).connect(this.squealGain);
    sqOsc.start();
    this.sqOsc = sqOsc;
    sq.connect(this.squealFilter).connect(this.squealGain).connect(this.master);
    sq.playbackRate.value = 1.3;
    sq.start();

    // --- wind / road rumble ---
    const wind = ctx.createBufferSource();
    wind.buffer = noise; wind.loop = true;
    this.windFilter = ctx.createBiquadFilter();
    this.windFilter.type = 'lowpass'; this.windFilter.frequency.value = 600;
    this.windGain = ctx.createGain(); this.windGain.gain.value = 0;
    wind.connect(this.windFilter).connect(this.windGain).connect(this.master);
    wind.start();

    // --- kerb / gravel rumble ---
    const rum = ctx.createOscillator();
    rum.type = 'square'; rum.frequency.value = 38;
    this.rumbleGain = ctx.createGain(); this.rumbleGain.gain.value = 0;
    const rumF = ctx.createBiquadFilter(); rumF.type = 'lowpass'; rumF.frequency.value = 180;
    rum.connect(rumF).connect(this.rumbleGain).connect(this.master);
    rum.start();
    this.rumOsc = rum;
    const gr = ctx.createBufferSource(); gr.buffer = noise; gr.loop = true;
    this.gravelGain = ctx.createGain(); this.gravelGain.gain.value = 0;
    const grF = ctx.createBiquadFilter(); grF.type = 'highpass'; grF.frequency.value = 1200;
    gr.connect(grF).connect(this.gravelGain).connect(this.master);
    gr.start();
    this._lastImpact = 0;
  }

  resume() { if (this.ctx.state !== 'running') this.ctx.resume(); }
  setVolume(v) { this.master.gain.value = v; }

  update(car) {
    const t = this.ctx.currentTime;
    const e = this.spec.engine;
    const rpm = car.rpm;
    const fire = (rpm / 60) * (e.cylinders / 2);
    for (const { o, mult } of this.oscs) o.frequency.setTargetAtTime(fire * mult, t, 0.012);
    const load = car.throttleEff;
    const rf = rpm / e.redline;
    this.engineFilter.frequency.setTargetAtTime(350 + rf * 2600 + load * 1800, t, 0.03);
    this.engineGain.gain.setTargetAtTime(0.16 + load * 0.3 + rf * 0.12, t, 0.03);
    this.roarFilter.frequency.setTargetAtTime(fire * 2, t, 0.03);
    this.roarGain.gain.setTargetAtTime(0.03 + load * rf * 0.22, t, 0.04);

    // squeal from the most-slipping tyre on tarmac
    let slip = 0, off = 0, kerb = 0;
    for (let i = 0; i < 4; i++) {
      const sfc = car.surface[i];
      if (sfc === 'asphalt' || sfc === 'kerb') slip = Math.max(slip, car.slip[i]);
      if (sfc === 'grass' || sfc === 'gravel') off++;
      if (sfc === 'kerb') kerb++;
    }
    const v = car.speed;
    const sq = Math.max(0, Math.min(1, (slip - 0.75) * 1.6)) * Math.min(1, v / 5);
    this.squealGain.gain.setTargetAtTime(sq * 0.22, t, 0.05);
    this.squealFilter.frequency.setTargetAtTime(700 + slip * 250, t, 0.05);
    this.sqOsc.frequency.setTargetAtTime(760 + slip * 120, t, 0.05);

    this.windGain.gain.setTargetAtTime(Math.min(0.5, v * v * 0.00006), t, 0.1);
    this.windFilter.frequency.setTargetAtTime(300 + v * 18, t, 0.1);
    this.rumbleGain.gain.setTargetAtTime(kerb > 0 ? Math.min(0.35, v * 0.012) : 0, t, 0.03);
    this.rumOsc.frequency.setTargetAtTime(20 + v * 1.6, t, 0.05);
    this.gravelGain.gain.setTargetAtTime(off > 0 ? Math.min(0.25, v * 0.012) : 0, t, 0.05);

    // impact thump
    if (car.impact > 0.15 && car.impact > this._lastImpact + 0.1) this._thump(car.impact);
    this._lastImpact = car.impact;
  }

  _thump(strength) {
    const ctx = this.ctx, t = ctx.currentTime;
    const o = ctx.createOscillator();
    o.type = 'sine'; o.frequency.setValueAtTime(90, t); o.frequency.exponentialRampToValueAtTime(30, t + 0.3);
    const g = ctx.createGain();
    g.gain.setValueAtTime(Math.min(1, strength * 1.5), t);
    g.gain.exponentialRampToValueAtTime(0.001, t + 0.4);
    o.connect(g).connect(this.master);
    o.start(t); o.stop(t + 0.45);
  }

  dispose() { this.ctx.close(); }
}
