// Arduino Nano + MPU6050 controller over Web Serial.
//
// Uses the workshop "Playbook" firmware (firmware/playbook/playbook.ino), which
// sends one line every ~30 ms at 115200 baud:
//   enc:12,btn:0,clk:3,dist:34.2,pir:0,roll:1.2,pitch:-3.4,yaw:12.0
// roll/pitch/yaw are in degrees and appear only when the IMU is detected.
//
// The board is held like a steering wheel: one angle steers, optionally
// another one drives the pedals (tilt forward = throttle, back = brake).
// The encoder (if wired) shifts gears and its button is the handbrake.

const STORAGE_KEY = 'asfalto.arduino';
const AXES = ['roll', 'pitch', 'yaw'];

const DEFAULTS = {
  steerAxis: 'roll',
  steerInvert: false,
  steerRange: 90,       // degrees of board rotation for full lock
  deadzone: 1.5,        // degrees
  pedals: 'keyboard',   // 'keyboard' | 'imu'
  pedalAxis: 'pitch',
  pedalInvert: false,
  pedalRange: 30,       // degrees of tilt for full throttle / brake
  smooth: 0.5,          // 0 = raw, 1 = very smooth
};

/** Parses "key:value,key:value" lines like the Playbook does. */
export function parseLine(line) {
  const out = {};
  for (const part of line.split(',')) {
    const i = part.indexOf(':');
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    const v = parseFloat(part.slice(i + 1));
    if (k && Number.isFinite(v)) out[k] = v;
  }
  return out;
}

/** shortest signed difference between two angles in degrees */
function angleDiff(a, b) {
  let d = a - b;
  while (d > 180) d -= 360;
  while (d < -180) d += 360;
  return d;
}

class ArduinoController extends EventTarget {
  constructor() {
    super();
    this.port = null;
    this.reader = null;
    this.connected = false;
    this.values = {};
    this.lastData = 0;
    this.rate = 0;
    this._count = 0;
    this._rateT = performance.now();
    this.hasImu = false;
    this.firmware = '';
    this.settings = { ...DEFAULTS };
    this.center = { roll: 0, pitch: 0, yaw: 0 };
    this._steer = 0; this._pedal = 0;
    this._enc = null; this._clk = null;
    this.pendingShift = 0; // +1 up, -1 down (consumed by Input)
    try {
      const saved = JSON.parse(localStorage.getItem(STORAGE_KEY) || '{}');
      Object.assign(this.settings, saved.settings || {});
      Object.assign(this.center, saved.center || {});
    } catch { /* ignore */ }
    if (this.supported) {
      navigator.serial.addEventListener('disconnect', (e) => {
        if (e.target === this.port) this._lost('Scheda scollegata');
      });
    }
  }

  get supported() { return 'serial' in navigator; }

  /** true when IMU angles arrived in the last half second */
  get active() { return this.connected && this.hasImu && performance.now() - this.lastData < 500; }

  save() {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ settings: this.settings, center: this.center }));
  }

  async connect() {
    if (!this.supported) throw new Error('Web Serial non è supportata: apri il simulatore con Chrome o Edge.');
    const port = await navigator.serial.requestPort();
    await port.open({ baudRate: 115200 });
    this.port = port;
    this.connected = true;
    this.hasImu = false;
    this._enc = null; this._clk = null;
    this._emit('status');
    this._readLoop();
  }

  async disconnect() {
    const port = this.port;
    this.connected = false;
    this.port = null;
    try { await this.reader?.cancel(); } catch { /* ignore */ }
    try { await this._pipe; } catch { /* ignore */ }
    try { await port?.close(); } catch { /* ignore */ }
    this._emit('status');
  }

  _lost(msg) {
    this.connected = false;
    this.port = null;
    this.error = msg;
    this._emit('status');
  }

  async _readLoop() {
    const decoder = new TextDecoderStream();
    this._pipe = this.port.readable.pipeTo(decoder.writable).catch(() => {});
    this.reader = decoder.readable.getReader();
    let buf = '';
    try {
      for (;;) {
        const { value, done } = await this.reader.read();
        if (done) break;
        buf += value;
        let nl;
        while ((nl = buf.indexOf('\n')) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (line) this._onLine(line);
        }
        if (buf.length > 4096) buf = '';
      }
    } catch { /* port closed */ } finally {
      try { this.reader.releaseLock(); } catch { /* ignore */ }
    }
    if (this.connected) this._lost('Connessione interrotta');
  }

  _onLine(line) {
    if (line.startsWith('#')) {
      // e.g. "# playbook firmware v6 · imu=ok"
      this.firmware = line.slice(1).trim();
      this._emit('status');
      return;
    }
    const v = parseLine(line);
    if ('roll' in v && 'pitch' in v) {
      if (!this.hasImu) { this.hasImu = true; this._emit('status'); }
    }
    // encoder: each detent changes gear, button click counter
    if ('enc' in v) {
      if (this._enc !== null && v.enc !== this._enc) this.pendingShift += Math.sign(v.enc - this._enc);
      this._enc = v.enc;
    }
    this.values = v;
    this.lastData = performance.now();
    this._count++;
    const now = performance.now();
    if (now - this._rateT > 1000) {
      this.rate = Math.round(this._count * 1000 / (now - this._rateT));
      this._count = 0; this._rateT = now;
    }
    this._emit('data');
  }

  _emit(type) { this.dispatchEvent(new Event(type)); }

  /** stores the current pose as "wheel straight, pedals released" */
  calibrate() {
    for (const a of AXES) if (a in this.values) this.center[a] = this.values[a];
    this._steer = 0; this._pedal = 0;
    this.save();
  }

  _axis(name) {
    if (!(name in this.values)) return 0;
    return angleDiff(this.values[name], this.center[name] || 0);
  }

  /** raw (unsmoothed) steering in -1..1, positive = left */
  rawSteer() {
    const s = this.settings;
    let a = this._axis(s.steerAxis);
    const dz = s.deadzone;
    a = Math.abs(a) < dz ? 0 : a - Math.sign(a) * dz;
    let v = a / Math.max(5, s.steerRange - dz);
    if (s.steerInvert) v = -v;
    return Math.max(-1, Math.min(1, v));
  }

  /** raw pedal value in -1..1: positive = throttle, negative = brake */
  rawPedal() {
    const s = this.settings;
    let a = this._axis(s.pedalAxis);
    a = Math.abs(a) < 2 ? 0 : a - Math.sign(a) * 2;
    let v = a / Math.max(5, s.pedalRange - 2);
    if (s.pedalInvert) v = -v;
    return Math.max(-1, Math.min(1, v));
  }

  /**
   * Smoothed controls for this frame, or null when no IMU data is arriving.
   * @returns {{steer:number, throttle:number|null, brake:number|null, handbrake:boolean}|null}
   */
  read(dt) {
    if (!this.active) return null;
    // exponential smoothing tuned per second so it does not depend on frame rate
    const tau = 0.005 + this.settings.smooth * 0.12;
    const k = 1 - Math.exp(-dt / tau);
    this._steer += (this.rawSteer() - this._steer) * k;
    this._pedal += (this.rawPedal() - this._pedal) * k;
    const usePedals = this.settings.pedals === 'imu';
    return {
      steer: this._steer,
      throttle: usePedals ? Math.max(0, this._pedal) : null,
      brake: usePedals ? Math.max(0, -this._pedal) : null,
      handbrake: this.values.btn === 1,
    };
  }
}

export const arduino = new ArduinoController();
export const ARDUINO_AXES = AXES;
