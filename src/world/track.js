import * as THREE from 'three';

const SURFACES = {
  asphalt: { mu: 1.0, roll: 0.012 },
  kerb: { mu: 0.9, roll: 0.016 },
  grass: { mu: 0.5, roll: 0.09 },
  gravel: { mu: 0.45, roll: 0.28 },
};

const KERB_WIDTH = 1.4;
const SAMPLE_SPACING = 2; // m

function catmull(p0, p1, p2, p3, t) {
  const t2 = t * t, t3 = t2 * t;
  return 0.5 * ((2 * p1) + (-p0 + p2) * t + (2 * p0 - 5 * p1 + 4 * p2 - p3) * t2 + (-p0 + 3 * p1 - 3 * p2 + p3) * t3);
}

/**
 * Track centreline sampled every ~2 m with heights, banking, kerbs and
 * run-off surfaces. Provides fast nearest-point queries for the physics.
 */
export class Track {
  constructor(def) {
    this.def = def;
    this.halfWidth = def.width / 2;
    this.kerbWidth = KERB_WIDTH;
    this.wall = this.halfWidth + def.runoff;

    const cp = def.points;
    const curve = new THREE.CatmullRomCurve3(
      cp.map((p) => new THREE.Vector3(p[0], p[2] || 0, p[1])), true, 'centripetal', 0.5,
    );
    curve.arcLengthDivisions = cp.length * 200;
    const length = curve.getLength();
    const n = Math.max(200, Math.round(length / SAMPLE_SPACING));
    this.n = n;
    this.length = length;

    const X = this.x = new Float32Array(n);
    const Y = this.y = new Float32Array(n);
    const Z = this.z = new Float32Array(n);
    const TX = this.tx = new Float32Array(n);
    const TZ = this.tz = new Float32Array(n);
    const B = this.bank = new Float32Array(n);
    const S = this.s = new Float32Array(n);
    this.curv = new Float32Array(n);
    this.kerbL = new Uint8Array(n);
    this.kerbR = new Uint8Array(n);
    this.outL = new Uint8Array(n); // 0 grass, 1 gravel
    this.outR = new Uint8Array(n);
    this.nx = new Float32Array(n); this.ny = new Float32Array(n); this.nz = new Float32Array(n);

    const v = new THREE.Vector3();
    const m = cp.length;
    for (let i = 0; i < n; i++) {
      const u = i / n;
      const t = curve.getUtoTmapping(u);
      curve.getPoint(t, v);
      X[i] = v.x; Y[i] = v.y; Z[i] = v.z;
      S[i] = u * length;
      // banking interpolated along the control points
      const f = t * m;
      const k = Math.floor(f);
      const lt = f - k;
      const b = (j) => cp[((j % m) + m) % m][3] || 0;
      B[i] = catmull(b(k - 1), b(k), b(k + 1), b(k + 2), lt);
    }
    // smooth heights a little so elevation changes are gentle
    for (let pass = 0; pass < 6; pass++) {
      const tmp = Float32Array.from(Y);
      for (let i = 0; i < n; i++) {
        let sum = 0;
        for (let j = -4; j <= 4; j++) sum += tmp[(i + j + n) % n];
        Y[i] = sum / 9;
      }
    }
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, c = (i + 1) % n;
      let dx = X[c] - X[a], dz = Z[c] - Z[a];
      const l = Math.hypot(dx, dz);
      TX[i] = dx / l; TZ[i] = dz / l;
    }
    // curvature (positive = turning left)
    const W = 6;
    for (let i = 0; i < n; i++) {
      const a = (i - W + n) % n, c = (i + W) % n;
      const h0 = Math.atan2(TX[a], TZ[a]);
      const h1 = Math.atan2(TX[c], TZ[c]);
      let dh = h1 - h0;
      while (dh > Math.PI) dh -= 2 * Math.PI;
      while (dh < -Math.PI) dh += 2 * Math.PI;
      this.curv[i] = dh / (2 * W * (length / n));
    }
    // surface normals (grade + banking)
    for (let i = 0; i < n; i++) {
      const a = (i - 1 + n) % n, c = (i + 1) % n;
      const ds = 2 * length / n;
      const grade = (Y[c] - Y[a]) / ds;
      const t3 = new THREE.Vector3(TX[i], grade, TZ[i]).normalize();
      const cb = Math.cos(B[i]), sb = Math.sin(B[i]);
      const l3 = new THREE.Vector3(TZ[i] * cb, sb, -TX[i] * cb);
      const nn = new THREE.Vector3().crossVectors(t3, l3).normalize();
      this.nx[i] = nn.x; this.ny[i] = nn.y; this.nz[i] = nn.z;
    }
    // kerbs where the corner is tight enough, extended a bit before/after
    const kerbCurv = def.kerbCurv || 1 / 260;
    const ext = 10;
    for (let i = 0; i < n; i++) {
      const c = this.curv[i];
      if (Math.abs(c) > kerbCurv && !def.smooth) {
        for (let j = -ext; j <= ext; j++) {
          const k = (i + j + n) % n;
          this.kerbL[k] = 1; this.kerbR[k] = 1;
        }
      }
      // gravel trap on the outside of tight corners
      if (Math.abs(c) > 1 / 120 && !def.smooth) {
        for (let j = -ext; j <= ext * 3; j++) {
          const k = (i + j + n) % n;
          if (c > 0) this.outR[k] = 1; else this.outL[k] = 1;
        }
      }
    }
    // never put kerbs on the start straight
    for (let j = -20; j <= 20; j++) { const k = (j + n) % n; this.kerbL[k] = 0; this.kerbR[k] = 0; }

    // spatial grid for global lookups
    this._bounds();
    this._q = { index: 0, s: 0, d: 0, height: 0, normal: { x: 0, y: 1, z: 0 }, leftX: 1, leftZ: 0 };
  }

  _bounds() {
    let minX = Infinity, maxX = -Infinity, minZ = Infinity, maxZ = -Infinity;
    for (let i = 0; i < this.n; i++) {
      minX = Math.min(minX, this.x[i]); maxX = Math.max(maxX, this.x[i]);
      minZ = Math.min(minZ, this.z[i]); maxZ = Math.max(maxZ, this.z[i]);
    }
    this.bounds = { minX, maxX, minZ, maxZ };
  }

  surfaceInfo(name) { return SURFACES[name] || SURFACES.asphalt; }

  wallOffset() { return this.wall; }

  surfaceAt(i, d) {
    const ad = Math.abs(d);
    if (ad <= this.halfWidth) return 'asphalt';
    const left = d > 0;
    if (ad <= this.halfWidth + KERB_WIDTH && (left ? this.kerbL[i] : this.kerbR[i])) return 'kerb';
    if (this.def.scenery.concrete) return 'asphalt';
    return (left ? this.outL[i] : this.outR[i]) ? 'gravel' : 'grass';
  }

  nearestIndex(x, z, hint) {
    const n = this.n;
    let best = -1, bestD = Infinity;
    if (hint >= 0) {
      for (let j = -25; j <= 25; j++) {
        const i = (hint + j + n) % n;
        const dx = this.x[i] - x, dz = this.z[i] - z;
        const d = dx * dx + dz * dz;
        if (d < bestD) { bestD = d; best = i; }
      }
      if (bestD < 60 * 60) return best;
    }
    for (let i = 0; i < n; i++) {
      const dx = this.x[i] - x, dz = this.z[i] - z;
      const d = dx * dx + dz * dz;
      if (d < bestD) { bestD = d; best = i; }
    }
    return best;
  }

  /** Height of the drivable surface at lateral offset d from sample i (interpolated). */
  heightAt(i, t, d) {
    const n = this.n;
    const j = (i + 1) % n;
    const yc = this.y[i] + (this.y[j] - this.y[i]) * t;
    const bank = this.bank[i] + (this.bank[j] - this.bank[i]) * t;
    const lim = this.halfWidth + KERB_WIDTH;
    const dc = Math.max(-lim, Math.min(lim, d));
    let h = yc + Math.sin(bank) * dc;
    // kerbs are slightly raised
    const ad = Math.abs(d);
    if (ad > this.halfWidth && ad < lim) h += 0.03;
    return h;
  }

  query(x, z, hint = -1) {
    const n = this.n;
    const i = this.nearestIndex(x, z, hint);
    // project onto previous or next segment, whichever is closer
    let bestI = i, bestT = 0, bestDist = Infinity;
    for (const a of [(i - 1 + n) % n, i]) {
      const b = (a + 1) % n;
      const ax = this.x[a], az = this.z[a];
      const ex = this.x[b] - ax, ez = this.z[b] - az;
      const l2 = ex * ex + ez * ez;
      let t = ((x - ax) * ex + (z - az) * ez) / l2;
      t = Math.max(0, Math.min(1, t));
      const px = ax + ex * t, pz = az + ez * t;
      const dd = (x - px) * (x - px) + (z - pz) * (z - pz);
      if (dd < bestDist) { bestDist = dd; bestI = a; bestT = t; }
    }
    const a = bestI, b = (a + 1) % n, t = bestT;
    const px = this.x[a] + (this.x[b] - this.x[a]) * t;
    const pz = this.z[a] + (this.z[b] - this.z[a]) * t;
    let tx = this.tx[a] + (this.tx[b] - this.tx[a]) * t;
    let tz = this.tz[a] + (this.tz[b] - this.tz[a]) * t;
    const tl = Math.hypot(tx, tz); tx /= tl; tz /= tl;
    const lx = tz, lz = -tx;
    const d = (x - px) * lx + (z - pz) * lz;
    const q = this._q;
    q.index = t > 0.5 ? b : a;
    q.s = this.s[a] + t * (this.length / n);
    if (b === 0 && a === n - 1) q.s = this.s[a] + t * (this.length - this.s[a]);
    q.d = d;
    q.height = this.heightAt(a, t, d);
    q.leftX = lx; q.leftZ = lz;
    const onRoad = Math.abs(d) <= this.halfWidth + KERB_WIDTH;
    if (onRoad) {
      q.normal.x = this.nx[a]; q.normal.y = this.ny[a]; q.normal.z = this.nz[a];
    } else {
      // off the banked road: plain grade only
      const ds = this.length / n;
      const grade = (this.y[b] - this.y[a]) / ds;
      const len = Math.sqrt(1 + grade * grade);
      q.normal.x = -tx * grade / len; q.normal.y = 1 / len; q.normal.z = -tz * grade / len;
    }
    return q;
  }

  /** Pose at distance s along the track (for the starting grid). */
  poseAt(s) {
    s = ((s % this.length) + this.length) % this.length;
    const i = Math.floor(s / this.length * this.n) % this.n;
    return {
      x: this.x[i], z: this.z[i], y: this.y[i],
      heading: Math.atan2(this.tx[i], this.tz[i]), index: i,
    };
  }

  /** Rough terrain height used by the scenery to sit objects on the ground */
  cornerCount() {
    let count = 0, inCorner = false;
    for (let i = 0; i < this.n; i++) {
      const c = Math.abs(this.curv[i]) > 1 / 200;
      if (c && !inCorner) count++;
      inCorner = c;
    }
    return count;
  }
}
