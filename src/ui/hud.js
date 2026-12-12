import { arduino } from '../arduino.js';

export function formatTime(t) {
  if (t == null) return '--:--.---';
  const m = Math.floor(t / 60);
  const s = t - m * 60;
  return `${m}:${s.toFixed(3).padStart(6, '0')}`;
}

/** Draws a track outline into a canvas. Returns the transform used. */
export function drawTrackMap(ctx, track, w, h, pad = 14, lineWidth = 5) {
  const b = track.bounds;
  const sx = (w - pad * 2) / (b.maxX - b.minX);
  const sz = (h - pad * 2) / (b.maxZ - b.minZ);
  const sc = Math.min(sx, sz);
  const ox = (w - (b.maxX - b.minX) * sc) / 2;
  const oz = (h - (b.maxZ - b.minZ) * sc) / 2;
  // x is mirrored so the map matches the driver's left/right (left = +X)
  const tf = (x, z) => [w - (ox + (x - b.minX) * sc), h - (oz + (z - b.minZ) * sc)];
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const path = () => {
    ctx.beginPath();
    for (let i = 0; i <= track.n; i += 3) {
      const k = i % track.n;
      const [px, pz] = tf(track.x[k], track.z[k]);
      if (i === 0) ctx.moveTo(px, pz); else ctx.lineTo(px, pz);
    }
    ctx.closePath();
  };
  ctx.strokeStyle = 'rgba(0,0,0,0.55)';
  ctx.lineWidth = lineWidth + 4; path(); ctx.stroke();
  ctx.strokeStyle = 'rgba(235,238,245,0.95)';
  ctx.lineWidth = lineWidth; path(); ctx.stroke();
  // start line
  const [sx0, sz0] = tf(track.x[0], track.z[0]);
  ctx.fillStyle = '#e8192c';
  ctx.beginPath(); ctx.arc(sx0, sz0, lineWidth * 0.9, 0, Math.PI * 2); ctx.fill();
  return tf;
}

export class Hud {
  constructor(track, spec) {
    this.root = document.getElementById('hud');
    this.root.classList.remove('hidden');
    this.root.innerHTML = `
      <div class="hud-panel hud-laps">
        <div class="hud-row"><span class="lbl">GIRO</span><span id="h-lap" class="val big">-</span></div>
        <div class="hud-row"><span class="lbl">TEMPO</span><span id="h-time" class="val">--:--.---</span></div>
        <div class="hud-row"><span class="lbl">ULTIMO</span><span id="h-last" class="val">--:--.---</span></div>
        <div class="hud-row"><span class="lbl">MIGLIORE</span><span id="h-best" class="val best">--:--.---</span></div>
        <div id="h-delta" class="delta"></div>
        <div id="h-list" class="lap-list"></div>
      </div>
      <canvas id="h-map" class="hud-map" width="240" height="240"></canvas>
      <div class="hud-panel hud-speed">
        <div class="gear" id="h-gear">N</div>
        <div><span id="h-speed" class="speed">0</span><span class="unit">km/h</span></div>
        <div class="rpm-bar"><div id="h-rpm"></div></div>
        <div class="pedals"><div class="pedal"><div id="h-thr"></div></div><div class="pedal brake"><div id="h-brk"></div></div></div>
      </div>
      <div id="h-imu" class="hud-imu hidden">IMU</div>
      <div class="hud-track">${track.def.name} · ${spec.name}</div>
      <div id="h-lights" class="start-lights hidden"><i></i><i></i><i></i></div>
      <div id="h-msg" class="hud-msg"></div>
      <div class="hud-help">W/S gas-freno · A/D sterzo · E/Q marce · Spazio freno a mano · Z/X/B guarda · R rientra · C centra IMU · H HUD · Esc pausa</div>
    `;
    this.el = (id) => this.root.querySelector('#' + id);
    this.els = {
      lap: this.el('h-lap'), time: this.el('h-time'), last: this.el('h-last'), best: this.el('h-best'),
      delta: this.el('h-delta'), list: this.el('h-list'), gear: this.el('h-gear'), speed: this.el('h-speed'),
      rpm: this.el('h-rpm'), thr: this.el('h-thr'), brk: this.el('h-brk'), msg: this.el('h-msg'), lights: this.el('h-lights'), imu: this.el('h-imu'),
    };
    // minimap background
    const map = this.el('h-map');
    this.mapCtx = map.getContext('2d');
    this.mapBg = document.createElement('canvas');
    this.mapBg.width = this.mapBg.height = 240;
    this.tf = drawTrackMap(this.mapBg.getContext('2d'), track, 240, 240, 16, 4);
    this.msgTimer = 0;
    this.visible = true;
    this.spec = spec;
  }

  toggle() {
    this.visible = !this.visible;
    this.root.classList.toggle('minimal', !this.visible);
  }

  message(text, duration, big = false) {
    this.els.msg.textContent = text;
    this.els.msg.classList.toggle('big', big);
    this.els.msg.classList.toggle('show', !!text);
    this.msgTimer = duration;
  }

  startLights(n) {
    const l = this.els.lights;
    l.classList.toggle('hidden', false);
    const lamps = l.querySelectorAll('i');
    lamps.forEach((lamp, i) => { lamp.classList.remove('go'); lamp.classList.toggle('on', n > 0 && i < 4 - n); });
    if (n === 0) {
      lamps.forEach((lamp) => { lamp.classList.remove('on'); lamp.classList.add('go'); });
      setTimeout(() => l.classList.add('hidden'), 1200);
    }
  }

  addLap(n, time, valid) {
    const row = document.createElement('div');
    row.className = valid ? '' : 'invalid';
    row.textContent = `${n}. ${formatTime(time)}`;
    this.els.list.prepend(row);
    while (this.els.list.children.length > 5) this.els.list.lastChild.remove();
  }

  update(dt, game) {
    const car = game.car;
    const E = this.els;
    if (this.msgTimer > 0) {
      this.msgTimer -= dt;
      if (this.msgTimer <= 0) E.msg.classList.remove('show');
    }
    E.lap.textContent = game.lap === 0 ? 'OUT' : String(game.lap);
    E.time.textContent = game.lap > 0 ? formatTime(game.lapTime) : '--:--.---';
    E.time.classList.toggle('invalid', !game.lapValid);
    E.last.textContent = formatTime(game.lastLap);
    E.best.textContent = formatTime(game.bestLap);
    const d = game._delta();
    E.delta.textContent = d || '';
    E.delta.className = 'delta ' + (d ? (d.startsWith('-') ? 'faster' : 'slower') : '');
    const tg = car.gear !== 0 ? car.gear : (car.shiftTimer > 0 ? car.targetGear : 0);
    E.gear.textContent = tg === -1 ? 'R' : tg === 0 ? 'N' : String(tg);
    E.speed.textContent = Math.round(Math.abs(car.vx) * 3.6);
    const e = this.spec.engine;
    const rf = Math.min(1, car.rpm / e.limiter);
    E.rpm.style.width = (rf * 100).toFixed(1) + '%';
    E.rpm.classList.toggle('red', car.rpm > e.redline * 0.95);
    E.thr.style.height = (car.throttleEff * 100).toFixed(0) + '%';
    E.brk.style.height = (game.input.state.brake * 100).toFixed(0) + '%';

    E.imu.classList.toggle('hidden', !arduino.active);
    // minimap with car marker
    const c = this.mapCtx;
    c.clearRect(0, 0, 240, 240);
    c.drawImage(this.mapBg, 0, 0);
    const [px, pz] = this.tf(car.x, car.z);
    c.save();
    c.translate(px, pz);
    c.rotate(-car.heading);
    c.fillStyle = '#ffd400';
    c.strokeStyle = '#000';
    c.lineWidth = 1.5;
    c.beginPath(); c.moveTo(0, -8); c.lineTo(5.5, 6); c.lineTo(-5.5, 6); c.closePath();
    c.fill(); c.stroke();
    c.restore();
  }

  dispose() {
    this.root.innerHTML = '';
    this.root.classList.add('hidden');
  }
}
