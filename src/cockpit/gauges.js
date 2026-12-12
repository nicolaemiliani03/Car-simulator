import * as THREE from 'three';

/** Digital instrument cluster drawn on a canvas and used as an emissive texture. */
export class Gauges {
  constructor(spec, accentHex) {
    this.spec = spec;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1024;
    this.canvas.height = 448;
    this.ctx = this.canvas.getContext('2d');
    this.texture = new THREE.CanvasTexture(this.canvas);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.anisotropy = 8;
    this.accent = '#' + accentHex.toString(16).padStart(6, '0');
    this.timer = 0;
  }

  update(dt, car, info) {
    this.timer -= dt;
    if (this.timer > 0) return;
    this.timer = 1 / 30;
    const c = this.ctx;
    const W = 1024, H = 448;
    const e = this.spec.engine;
    c.fillStyle = '#050608';
    c.fillRect(0, 0, W, H);

    // --- shift lights ---
    const frac = (car.rpm - e.redline * 0.7) / (e.redline * 0.3);
    const leds = 12;
    for (let i = 0; i < leds; i++) {
      const on = frac * leds > i;
      const flash = car.rpm > e.redline * 0.985 && Math.floor(performance.now() / 70) % 2;
      let col = i < 4 ? '#22e06a' : i < 8 ? '#ff2b2b' : '#3a7bff';
      if (flash) col = '#3a7bff';
      c.fillStyle = on || flash ? col : '#15171c';
      c.beginPath();
      c.arc(W / 2 - (leds - 1) * 22 + i * 44, 26, 13, 0, Math.PI * 2);
      c.fill();
    }

    // --- tachometer arc ---
    const cx = 250, cy = 260, R = 170;
    const a0 = Math.PI * 0.8, a1 = Math.PI * 2.2;
    const maxRpm = Math.ceil(e.limiter / 1000) * 1000;
    const ang = (rpm) => a0 + (a1 - a0) * Math.min(1, rpm / maxRpm);
    c.lineCap = 'butt';
    c.lineWidth = 22;
    c.strokeStyle = '#1b1e25';
    c.beginPath(); c.arc(cx, cy, R, a0, a1); c.stroke();
    c.strokeStyle = '#7a1010';
    c.beginPath(); c.arc(cx, cy, R, ang(e.redline), a1); c.stroke();
    c.strokeStyle = car.rpm > e.redline ? '#ff3030' : this.accent;
    c.beginPath(); c.arc(cx, cy, R, a0, ang(car.rpm)); c.stroke();
    c.fillStyle = '#c9ccd2';
    c.font = 'bold 26px Arial';
    c.textAlign = 'center'; c.textBaseline = 'middle';
    for (let r = 0; r <= maxRpm; r += 1000) {
      const a = ang(r);
      c.fillText(String(r / 1000), cx + Math.cos(a) * (R - 42), cy + Math.sin(a) * (R - 42));
    }
    c.font = '18px Arial'; c.fillStyle = '#7b808a';
    c.fillText('x1000 rpm', cx, cy + 70);
    // gear
    const tg = car.gear !== 0 ? car.gear : (car.shiftTimer > 0 ? car.targetGear : 0);
    const g = tg === -1 ? 'R' : tg === 0 ? 'N' : String(tg);
    c.fillStyle = '#ffffff';
    c.font = 'bold 120px Arial';
    c.fillText(g, cx, cy + 4);

    // --- speed ---
    const kmh = Math.round(Math.abs(car.vx) * 3.6);
    c.textAlign = 'right';
    c.font = 'bold 140px Arial';
    c.fillStyle = '#ffffff';
    c.fillText(String(kmh), 760, 220);
    c.font = '28px Arial'; c.fillStyle = '#7b808a';
    c.fillText('km/h', 760, 300);

    // --- right panel: lap info ---
    c.textAlign = 'left';
    c.font = '24px Arial'; c.fillStyle = '#7b808a';
    c.fillText('GIRO', 800, 120);
    c.fillText('MIGLIORE', 800, 240);
    c.font = 'bold 34px Arial'; c.fillStyle = '#e6e8ec';
    c.fillText(info.lapTime, 800, 160);
    c.fillText(info.bestTime, 800, 280);
    if (info.delta) {
      c.fillStyle = info.delta.startsWith('-') ? '#22e06a' : '#ff4040';
      c.fillText(info.delta, 800, 340);
    }

    // --- indicators ---
    const ind = (txt, x, on, col) => {
      c.font = 'bold 22px Arial';
      c.fillStyle = on ? col : '#2a2d35';
      c.textAlign = 'center';
      c.fillText(txt, x, 410);
    };
    ind('ABS', 120, car.absActive, '#ffb020');
    ind('TCS', 220, car.tcsActive, '#ffb020');
    ind(car.aids.autoGear ? 'AUTO' : 'MAN', 330, true, '#5a8cff');
    ind('LIM', 430, car.limiterTimer > 0, '#ff3030');
    // fuel / temp bars (cosmetic)
    c.fillStyle = '#1b1e25'; c.fillRect(560, 395, 180, 12);
    c.fillStyle = '#c9ccd2'; c.fillRect(560, 395, 180 * 0.72, 12);
    c.fillStyle = '#7b808a'; c.font = '16px Arial'; c.textAlign = 'left';
    c.fillText('FUEL', 560, 380);
    c.fillText('H2O 92°C  OIL 104°C', 790, 410);

    this.texture.needsUpdate = true;
  }
}
