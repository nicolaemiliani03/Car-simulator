import { prepareTire, tireForces, tireLongStiffness } from './tire.js';

const G = 9.81;
const AIR = 1.225;
const RPM2RAD = (2 * Math.PI) / 60;

const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const lerp = (a, b, t) => a + (b - a) * t;

function sampleCurve(curve, x) {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1];
      const [x1, y1] = curve[i];
      return lerp(y0, y1, (x - x0) / (x1 - x0));
    }
  }
  return curve[curve.length - 1][1];
}

/**
 * Planar 4-wheel vehicle model:
 *  - Pacejka-style combined slip tires with load sensitivity
 *  - longitudinal & lateral load transfer (with suspension lag)
 *  - engine torque curve, rev limiter, engine braking, engine inertia
 *  - sequential gearbox with shift time, automatic clutch at launch
 *  - limited slip differential, RWD / FWD / AWD
 *  - brakes with bias, ABS, traction control, handbrake
 *  - aerodynamic drag & downforce, rolling resistance
 *  - gravity on slopes and banked corners, barrier collisions
 */
export class Vehicle {
  constructor(spec) {
    this.spec = spec;
    this.tire = prepareTire({ ...spec.tire });
    // front tyres are less stiff in slip angle (steering compliance, narrower
    // section) and rears have a little more grip: gives a stable, understeering
    // baseline like a real road car
    this.tireF = prepareTire({ ...spec.tire, peakAngle: spec.tire.peakAngle * 1.3, mu: spec.tire.mu * 0.98 });
    this.tireR = prepareTire({ ...spec.tire, mu: spec.tire.mu * 1.04 });
    const L = spec.wheelbase;
    this.b = spec.cgFront * L; // CG -> rear axle
    this.a = L - this.b;       // CG -> front axle
    const ht = spec.trackWidth / 2;
    this.wx = [this.a, this.a, -this.b, -this.b];
    this.wy = [ht, -ht, ht, -ht];
    this.driven = spec.drivetrain === 'FWD' ? [1, 1, 0, 0]
      : spec.drivetrain === 'AWD' ? [1, 1, 1, 1] : [0, 0, 1, 1];
    this.aids = { abs: true, tcs: true, autoGear: true };
    this._f = [0, 0, 0];
    this.reset(0, 0, 0, 0);
  }

  reset(x, z, heading, y = 0) {
    this.x = x; this.z = z; this.y = y; this.heading = heading;
    this.vx = 0; this.vy = 0; this.r = 0;
    this.w = [0, 0, 0, 0];
    this.wheelAngle = [0, 0, 0, 0]; // visual wheel rotation
    this.steer = 0;
    this.gear = 1;
    this.targetGear = 1;
    this.shiftTimer = 0;
    this.rpm = this.spec.engine.idle;
    this.limiterTimer = 0;
    this.ax = 0; this.ay = 0;
    this.Fz = [0, 0, 0, 0];
    this.slip = [0, 0, 0, 0];      // combined slip magnitude (1 = peak)
    this.sigma = [0, 0, 0, 0];
    this.surface = ['asphalt', 'asphalt', 'asphalt', 'asphalt'];
    this.tcsFactor = 1;
    this.absActive = false;
    this.tcsActive = false;
    this.throttleEff = 0;
    this.trackIndex = -1;
    this.trackS = 0;
    this.trackD = 0;
    this.normal = { x: 0, y: 1, z: 0 };
    this.impact = 0;               // last collision intensity (for audio / shake)
    this.bump = 0;                 // surface roughness under wheels
    this.odometer = 0;
  }

  get speed() { return Math.hypot(this.vx, this.vy); }
  get gearCount() { return this.spec.gears.length; }

  shiftUp() {
    if (this.shiftTimer > 0) return;
    if (this.targetGear < this.gearCount) this._beginShift(this.targetGear + 1);
  }

  shiftDown() {
    if (this.shiftTimer > 0) return;
    if (this.targetGear > -1) {
      // protect from money shifts: refuse a downshift that would over-rev badly
      const g = this.targetGear - 1;
      if (g >= 1) {
        const rpm = Math.abs(this._drivenOmega()) * this._ratio(g) / RPM2RAD;
        if (rpm > this.spec.engine.limiter * 1.05) return;
      }
      if (g === -1 && this.vx > 2) return;
      this._beginShift(g);
    }
  }

  _beginShift(g) {
    this.targetGear = g;
    this.gear = 0; // clutch open during the shift
    this.shiftTimer = this.spec.shiftTime;
  }

  _ratio(g) {
    const s = this.spec;
    if (g === 0) return 0;
    if (g < 0) return -s.reverse * s.finalDrive;
    return s.gears[g - 1] * s.finalDrive;
  }

  _drivenOmega() {
    let sum = 0, n = 0;
    for (let i = 0; i < 4; i++) if (this.driven[i]) { sum += this.w[i]; n++; }
    return sum / n;
  }

  _autoGearbox(throttle, brake) {
    if (!this.aids.autoGear || this.shiftTimer > 0) return;
    const e = this.spec.engine;
    const g = this.gear;
    if (g >= 1) {
      const wheelOmega = Math.abs(this._drivenOmega());
      if (this.rpm > e.redline * 0.97 && g < this.gearCount && throttle > 0.2) {
        this._beginShift(g + 1);
      } else if (g > 1) {
        const rpmLower = wheelOmega * this._ratio(g - 1) / RPM2RAD;
        const downAt = brake > 0.1 ? e.redline * 0.78 : (throttle > 0.8 ? e.redline * 0.7 : e.redline * 0.42);
        if (rpmLower < downAt && rpmLower < e.limiter * 0.95) this._beginShift(g - 1);
      }
    }
    // automatic reverse: holding brake at standstill selects R
    // (going back to 1st is handled in step(), where the pedals are swapped)
    if (g >= 1 && this.speed < 0.3 && brake > 0.5 && throttle < 0.05 && this._holdTime > 0.6) {
      this._beginShift(-1);
    }
  }

  engineTorque(rpm, throttle) {
    const e = this.spec.engine;
    const full = sampleCurve(e.torque, rpm);
    const drag = e.engineBrake * (0.25 + 0.75 * rpm / e.redline);
    return throttle * full - (1 - throttle) * drag;
  }

  /**
   * @param dt     fixed time step (s)
   * @param input  { throttle, brake, steer, handbrake }  all 0..1 (steer -1..1, +left)
   * @param track  Track instance for ground queries & barriers
   */
  step(dt, input, track) {
    const s = this.spec;
    const e = s.engine;
    const m = s.mass;
    const L = s.wheelbase;
    const R = s.wheelRadius;

    // --- input processing ---------------------------------------------------
    let throttle = clamp(input.throttle, 0, 1);
    let brake = clamp(input.brake, 0, 1);
    const reversing = this.gear === -1 || this.targetGear === -1;
    if (this.aids.autoGear && reversing) {
      // in auto reverse, pedals swap meaning
      const t = throttle; throttle = brake; brake = t;
      if (this.gear === -1 && throttle < 0.05 && brake > 0.05 && this.speed < 0.5) {
        this._beginShift(1);
      }
    }
    this._holdTime = input.hold ? 0 : (brake > 0.5 && this.speed < 0.3 && throttle < 0.05) ? (this._holdTime || 0) + dt : 0;
    this._autoGearbox(throttle, brake);

    const steerTarget = clamp(input.steer, -1, 1) * s.maxSteer;
    this.steer += clamp(steerTarget - this.steer, -4 * dt, 4 * dt);

    // gear shifting
    if (this.shiftTimer > 0) {
      this.shiftTimer -= dt;
      if (this.shiftTimer <= 0) { this.shiftTimer = 0; this.gear = this.targetGear; }
    }

    // --- ground ---------------------------------------------------------------
    const nrm = this.normal;
    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);

    // --- loads ---------------------------------------------------------------
    const vx = this.vx, vy = this.vy, r = this.r;
    const v2 = vx * vx + vy * vy;
    const v = Math.sqrt(v2);
    const downforce = 0.5 * AIR * s.aero.clA * vx * vx;
    const Fn = m * G * nrm.y;
    const h = s.cgHeight;
    const Ff = Fn * this.b / L - m * this.ax * h / L + downforce * s.aero.balance;
    const Fr = Fn * this.a / L + m * this.ax * h / L + downforce * (1 - s.aero.balance);
    const latT = m * this.ay * h / s.trackWidth;
    const dFf = latT * s.rollStiffnessFront;
    const dFr = latT * (1 - s.rollStiffnessFront);
    const Fz = this.Fz;
    const bump = this.bump;
    const t = performance.now() * 0.001;
    Fz[0] = Math.max(0, Ff / 2 - dFf) * (1 + bump * Math.sin(t * 57.0));
    Fz[1] = Math.max(0, Ff / 2 + dFf) * (1 + bump * Math.sin(t * 61.0 + 1));
    Fz[2] = Math.max(0, Fr / 2 - dFr) * (1 + bump * Math.sin(t * 53.0 + 2));
    Fz[3] = Math.max(0, Fr / 2 + dFr) * (1 + bump * Math.sin(t * 59.0 + 3));

    // --- engine & drivetrain -------------------------------------------------
    const ratio = this._ratio(this.gear);
    const wheelOmega = this._drivenOmega();
    const rpmFromWheels = Math.abs(wheelOmega * ratio) / RPM2RAD;
    let engineToWheels = 0;
    let addedInertia = 0;
    if (this.limiterTimer > 0) this.limiterTimer -= dt;
    let thr = throttle * this.tcsFactor;
    if (this.limiterTimer > 0) thr = 0;

    const nDriven = this.driven.reduce((a, b) => a + b, 0);
    if (this.gear === 0) {
      // clutch open: free revving engine
      const tq = this.engineTorque(this.rpm, this.shiftTimer > 0 ? throttle * 0.3 : throttle);
      const omegaE = this.rpm * RPM2RAD + (tq - 15) / e.inertia * dt;
      this.rpm = clamp(omegaE / RPM2RAD, e.idle, e.limiter);
      if (this.rpm >= e.limiter) this.limiterTimer = 0.05;
    } else {
      const launchRpm = e.idle + thr * (e.redline * 0.45 - e.idle);
      const slipping = rpmFromWheels < Math.max(e.idle * 1.15, launchRpm) && (thr > 0.02 || rpmFromWheels < e.idle);
      if (slipping) {
        // automatic clutch slipping: engine held at launch rpm
        const target = Math.max(e.idle, launchRpm);
        this.rpm += (target - this.rpm) * Math.min(1, dt * 8);
        engineToWheels = Math.max(0, this.engineTorque(this.rpm, thr)) * ratio * 0.9;
      } else {
        this.rpm = rpmFromWheels;
        if (this.rpm >= e.limiter) { this.limiterTimer = 0.06; thr = 0; }
        engineToWheels = this.engineTorque(this.rpm, thr) * ratio * 0.9;
        addedInertia = e.inertia * ratio * ratio / nDriven;
      }
    }
    this.throttleEff = thr;

    // distribute drive torque through differentials
    const Tw = [0, 0, 0, 0];
    const lsd = s.lsd;
    const axle = (iL, iR, T) => {
      const dw = this.w[iL] - this.w[iR];
      const lim = lsd.preload + Math.abs(T) * (T >= 0 ? lsd.lockAccel : lsd.lockDecel);
      const lock = clamp(dw * 260, -lim, lim);
      Tw[iL] += T / 2 - lock;
      Tw[iR] += T / 2 + lock;
    };
    if (s.drivetrain === 'RWD') axle(2, 3, engineToWheels);
    else if (s.drivetrain === 'FWD') axle(0, 1, engineToWheels);
    else {
      const fs = s.awdFrontSplit;
      // simple viscous centre coupling
      const dc = (this.w[0] + this.w[1] - this.w[2] - this.w[3]) * 0.5;
      const cc = clamp(dc * 180, -400, 400);
      axle(0, 1, engineToWheels * fs - cc);
      axle(2, 3, engineToWheels * (1 - fs) + cc);
    }

    // brakes
    const totalBrake = s.brakeTorque * 4 * brake;
    const Tb = [
      totalBrake * s.brakeBias / 2, totalBrake * s.brakeBias / 2,
      totalBrake * (1 - s.brakeBias) / 2, totalBrake * (1 - s.brakeBias) / 2,
    ];
    if (input.handbrake) { Tb[2] += 3500; Tb[3] += 3500; }

    // --- tires -----------------------------------------------------------------
    let FxB = 0, FyB = 0, Mz = 0;
    const cs = Math.cos(this.steer), sn = Math.sin(this.steer);
    // light Ackermann: inside wheel steers a bit more
    let tcsSlip = 0;
    this.absActive = false;
    let rollRes = 0;
    for (let i = 0; i < 4; i++) {
      const front = i < 2;
      let c = 1, sd = 0;
      if (front) {
        const ack = 1 + (this.wy[i] * this.steer > 0 ? 0.08 : -0.04);
        const d = this.steer * ack;
        c = Math.cos(d); sd = Math.sin(d);
      }
      // contact patch velocity in body frame
      const vxw = vx - r * this.wy[i];
      const vyw = vy + r * this.wx[i];
      // in wheel frame
      const vl = vxw * c + vyw * sd;
      const vt = -vxw * sd + vyw * c;

      const surf = track ? track.surfaceInfo(this.surface[i]) : { mu: 1, roll: 0.012 };
      const denom = Math.max(Math.abs(vl), 2.0);
      const omega = this.w[i];
      const sigma = (omega * R - vl) / denom;
      const tanA = vt / Math.max(Math.abs(vl), 1.0);
      const tp = front ? this.tireF : this.tireR;
      const f = tireForces(this._f, tp, Fz[i], sigma, tanA, surf.mu);
      let fx = f[0], fy = f[1];
      this.slip[i] = f[2];
      this.sigma[i] = sigma;

      // lateral damping at very low speed avoids jitter when parked
      if (v < 1) fy -= vt * Fz[i] * 0.004 * (1 - v);

      // --- wheel spin (semi-implicit) ---
      const I = s.wheelInertia + (this.driven[i] ? addedInertia : 0);
      const k = tireLongStiffness(tp, Fz[i], surf.mu) * R / denom;
      const roll = surf.roll * Fz[i] * R * Math.tanh(omega * 2);
      rollRes += 0;
      const Tnet = Tw[i] - fx * R - roll;
      let wn = omega + dt * Tnet / I / (1 + dt * R * k / I);

      // brakes (with ABS) — never reverse the wheel direction
      let tb = Tb[i];
      if (this.aids.abs && brake > 0.05 && v > 3 && sigma < -this.tire.peakSlip * 1.25) {
        tb *= 0.35;
        this.absActive = true;
      }
      const dwb = dt * tb / I;
      if (Math.abs(wn) <= dwb) wn = 0; else wn -= Math.sign(wn) * dwb;
      this.w[i] = wn;
      this.wheelAngle[i] += wn * dt;

      if (this.driven[i]) {
        // wheelspin measured as absolute slip speed (robust at low speed)
        const slipVel = omega * R - vl;
        const allowed = Math.max(this.tire.peakSlip * 1.3 * Math.abs(vl), 1.2);
        if (slipVel > allowed) tcsSlip = Math.max(tcsSlip, slipVel / allowed);
        // power oversteer: driven tyre saturated while still pushing
        if (v > 10 && f[2] > 1.25 && sigma > this.tire.peakSlip * 0.3) tcsSlip = Math.max(tcsSlip, 1.5);
      }

      // back to body frame
      const fbx = fx * c - fy * sd;
      const fby = fx * sd + fy * c;
      FxB += fbx;
      FyB += fby;
      Mz += this.wx[i] * fby - this.wy[i] * fbx;
    }

    // traction control
    if (this.aids.tcs && tcsSlip > 1 && throttle > 0.05) {
      this.tcsFactor = Math.max(0.15, this.tcsFactor - dt * 9);
      this.tcsActive = true;
    } else {
      this.tcsFactor = Math.min(1, this.tcsFactor + dt * 3);
      this.tcsActive = this.tcsFactor < 0.95;
    }

    // aerodynamics
    const drag = 0.5 * AIR * s.aero.cdA * v;
    FxB -= drag * vx;
    FyB -= drag * vy;

    // load transfer follows contact-force acceleration through suspension lag
    const axRaw = FxB / m, ayRaw = FyB / m;
    const lag = Math.min(1, dt * 14);
    this.ax += (axRaw - this.ax) * lag;
    this.ay += (ayRaw - this.ay) * lag;

    // gravity along the road surface (grade & banking)
    const gtx = G * nrm.y * nrm.x;
    const gtz = G * nrm.y * nrm.z;
    const gLong = gtx * sh + gtz * ch;
    const gLat = gtx * ch - gtz * sh;
    FxB += m * gLong;
    FyB += m * gLat;

    // --- integrate -------------------------------------------------------------
    this.vx += (FxB / m + r * vy) * dt;
    this.vy += (FyB / m - r * vx) * dt;
    this.r += (Mz / s.inertiaZ) * dt;
    // yaw damping (tire relaxation / suspension) at very low speed
    if (v < 2) this.r *= 1 - dt * 3 * (2 - v);

    const fwx = sh, fwz = ch, lfx = ch, lfz = -sh;
    const dx = (this.vx * fwx + this.vy * lfx) * dt;
    const dz = (this.vx * fwz + this.vy * lfz) * dt;
    this.x += dx;
    this.z += dz;
    this.odometer += Math.hypot(dx, dz);
    this.heading += this.r * dt;

    if (track) this._groundAndBarriers(track);
  }

  _groundAndBarriers(track) {
    const q = track.query(this.x, this.z, this.trackIndex);
    this.trackIndex = q.index;
    this.trackS = q.s;
    this.trackD = q.d;
    this.y = q.height;
    this.normal = q.normal;

    const ch = Math.cos(this.heading), sh = Math.sin(this.heading);
    const fx = sh, fz = ch, lx = ch, lz = -sh;
    // track left normal at this point
    const nlx = q.leftX, nlz = q.leftZ;

    // per-wheel surface type
    let bump = 0;
    for (let i = 0; i < 4; i++) {
      const ox = this.wx[i] * fx + this.wy[i] * lx;
      const oz = this.wx[i] * fz + this.wy[i] * lz;
      const dw = q.d + ox * nlx + oz * nlz;
      const surf = track.surfaceAt(q.index, dw);
      this.surface[i] = surf;
      bump += surf === 'kerb' ? 0.06 : surf === 'grass' ? 0.1 : surf === 'gravel' ? 0.14 : 0;
    }
    this.bump = bump / 4;

    // barriers: test the four body corners
    const corners = [[2.2, 0.95], [2.2, -0.95], [-2.1, 0.95], [-2.1, -0.95]];
    const wall = track.wallOffset(q.index);
    this.impact *= 0.9;
    for (const [cx, cy] of corners) {
      const ox = cx * fx + cy * lx;
      const oz = cx * fz + cy * lz;
      const dc = q.d + ox * nlx + oz * nlz;
      let pen = 0, nX = 0, nZ = 0;
      if (dc > wall) { pen = dc - wall; nX = -nlx; nZ = -nlz; }
      else if (dc < -wall) { pen = -wall - dc; nX = nlx; nZ = nlz; }
      if (pen <= 0) continue;
      // positional correction
      this.x += nX * pen;
      this.z += nZ * pen;
      // velocity at contact point in world (x,z)
      const vwx = this.vx * fx + this.vy * lx;
      const vwz = this.vx * fz + this.vy * lz;
      const pvx = vwx + this.r * oz;
      const pvz = vwz - this.r * ox;
      const vn = pvx * nX + pvz * nZ;
      if (vn >= 0) continue;
      const m = this.spec.mass, Iz = this.spec.inertiaZ;
      const rn = ox * nZ - oz * nX;
      const e = 0.25;
      const j = -(1 + e) * vn / (1 / m + rn * rn / Iz);
      // friction impulse along the wall
      const tX = -nZ, tZ = nX;
      const vt = pvx * tX + pvz * tZ;
      const rt = ox * tZ - oz * tX;
      let jt = -vt / (1 / m + rt * rt / Iz);
      jt = clamp(jt, -0.4 * j, 0.4 * j);
      const Jx = nX * j + tX * jt, Jz = nZ * j + tZ * jt;
      const nvx = vwx + Jx / m, nvz = vwz + Jz / m;
      const tau = ox * Jz - oz * Jx;
      this.r -= tau / Iz;
      this.vx = nvx * fx + nvz * fz;
      this.vy = nvx * lx + nvz * lz;
      this.impact = Math.max(this.impact, Math.min(1, -vn / 15));
    }
  }
}
