// Keyboard + gamepad / steering wheel + Arduino IMU input, with realistic
// smoothing for keyboard.
import { arduino } from './arduino.js';

export class Input {
  constructor() {
    this.keys = new Set();
    this.pressed = new Set(); // edge-triggered this frame
    this.state = { throttle: 0, brake: 0, steer: 0, handbrake: false, look: 0 };
    this.usingPad = false;
    this._down = (e) => {
      if (['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Space'].includes(e.code)) e.preventDefault();
      if (!this.keys.has(e.code)) this.pressed.add(e.code);
      this.keys.add(e.code);
    };
    this._up = (e) => this.keys.delete(e.code);
    this._blur = () => this.keys.clear();
    window.addEventListener('keydown', this._down);
    window.addEventListener('keyup', this._up);
    window.addEventListener('blur', this._blur);
    this._padPrev = [];
  }

  dispose() {
    window.removeEventListener('keydown', this._down);
    window.removeEventListener('keyup', this._up);
    window.removeEventListener('blur', this._blur);
  }

  wasPressed(code) { return this.pressed.has(code); }

  update(dt, speed) {
    const k = this.keys;
    const s = this.state;
    const up = k.has('KeyW') || k.has('ArrowUp');
    const down = k.has('KeyS') || k.has('ArrowDown');
    const left = k.has('KeyA') || k.has('ArrowLeft');
    const right = k.has('KeyD') || k.has('ArrowRight');

    // keyboard: pedals ramp, steering is rate limited and speed sensitive
    const tTarget = up ? 1 : 0;
    const bTarget = down ? 1 : 0;
    s.throttle += Math.sign(tTarget - s.throttle) * Math.min(Math.abs(tTarget - s.throttle), dt * (up ? 5 : 8));
    s.brake += Math.sign(bTarget - s.brake) * Math.min(Math.abs(bTarget - s.brake), dt * (down ? 4 : 9));
    const steerLimit = 1 / (1 + speed / 22);
    const sTarget = (left ? 1 : 0) - (right ? 1 : 0);
    const rate = sTarget === 0 ? 3.2 : (Math.sign(sTarget) !== Math.sign(s.steer) && s.steer !== 0 ? 4.5 : 1.9);
    const target = sTarget * steerLimit;
    s.steer += Math.sign(target - s.steer) * Math.min(Math.abs(target - s.steer), dt * rate);
    s.handbrake = k.has('Space');
    s.look = (k.has('KeyZ') ? 1.25 : 0) - (k.has('KeyX') ? 1.25 : 0);
    if (k.has('KeyB')) s.look = Math.PI * 0.95;

    // gamepad / wheel overrides when active
    const pads = navigator.getGamepads ? navigator.getGamepads() : [];
    for (const p of pads) {
      if (!p) continue;
      const ax = p.axes[0] || 0;
      const rt = p.buttons[7] ? p.buttons[7].value : 0;
      const lt = p.buttons[6] ? p.buttons[6].value : 0;
      if (Math.abs(ax) > 0.08 || rt > 0.05 || lt > 0.05) this.usingPad = true;
      if (up || down || left || right) this.usingPad = false;
      if (this.usingPad) {
        const dz = Math.abs(ax) < 0.05 ? 0 : ax;
        s.steer = -Math.sign(dz) * Math.pow(Math.abs(dz), 1.4);
        s.throttle = rt;
        s.brake = lt;
        s.handbrake = s.handbrake || (p.buttons[0] && p.buttons[0].pressed);
        const rx = p.axes[2] || 0;
        if (Math.abs(rx) > 0.3) s.look = -rx * 1.3;
      }
      const map = { 5: 'PadUp', 4: 'PadDown', 3: 'PadReset', 9: 'Escape' };
      for (const [bi, code] of Object.entries(map)) {
        const b = p.buttons[bi];
        const was = this._padPrev[bi];
        if (b && b.pressed && !was) this.pressed.add(code);
        this._padPrev[bi] = b && b.pressed;
      }
      break;
    }
    // Arduino Nano + IMU held like a steering wheel (keyboard still wins when pressed)
    const imu = arduino.read(dt);
    this.usingImu = !!imu;
    if (imu) {
      if (!left && !right) s.steer = imu.steer;
      if (imu.throttle !== null && !up && !down) {
        s.throttle = imu.throttle;
        s.brake = imu.brake;
      }
      s.handbrake = s.handbrake || imu.handbrake;
    }
    // encoder detents shift gears
    while (arduino.pendingShift > 0) { this.pressed.add('PadUp'); arduino.pendingShift--; }
    while (arduino.pendingShift < 0) { this.pressed.add('PadDown'); arduino.pendingShift++; }
    return s;
  }

  endFrame() { this.pressed.clear(); }
}
