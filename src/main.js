import * as THREE from 'three';
import { TRACKS } from './data/tracks.js';
import { CARS } from './data/cars.js';
import { Track } from './world/track.js';
import { Game } from './game.js';
import { drawTrackMap } from './ui/hud.js';
import { setupArduinoPanel } from './ui/arduinoPanel.js';

const canvas = document.getElementById('view');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
renderer.setSize(innerWidth, innerHeight);
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;

const TIME_LABEL = { day: 'Giorno', golden: 'Pomeriggio', sunset: 'Tramonto', overcast: 'Nuvoloso' };

const selection = { track: TRACKS[0].id, car: CARS[0].id };
let game = null;
let last = performance.now();

// ---------------------------------------------------------------------------
// Menu
// ---------------------------------------------------------------------------
const trackInfo = new Map();
function buildMenu() {
  const list = document.getElementById('track-list');
  list.innerHTML = '';
  for (const def of TRACKS) {
    if (!trackInfo.has(def.id)) {
      const t = new Track(def);
      trackInfo.set(def.id, { track: t, corners: t.cornerCount() });
    }
    const { track, corners } = trackInfo.get(def.id);
    const card = document.createElement('button');
    card.className = 'track-card' + (selection.track === def.id ? ' selected' : '');
    card.innerHTML = `
      <canvas width="320" height="200"></canvas>
      <div class="tc-body">
        <div class="tc-name">${def.name}</div>
        <div class="tc-loc">${def.location}</div>
        <div class="tc-desc">${def.description}</div>
        <div class="tc-stats">
          <span><b>${(track.length / 1000).toFixed(2)}</b> km</span>
          <span><b>${corners}</b> curve</span>
          <span><b>${def.width}</b> m</span>
          <span class="tod tod-${def.time}">${TIME_LABEL[def.time]}</span>
        </div>
      </div>`;
    const ctx = card.querySelector('canvas').getContext('2d');
    drawTrackMap(ctx, track, 320, 200, 18, 6);
    card.onclick = () => { selection.track = def.id; buildMenu(); };
    list.appendChild(card);
  }

  const cl = document.getElementById('car-list');
  cl.innerHTML = '';
  for (const c of CARS) {
    let pmax = 0;
    for (let rpm = 1000; rpm <= c.engine.limiter; rpm += 100) {
      const tq = interp(c.engine.torque, rpm);
      pmax = Math.max(pmax, tq * rpm * 2 * Math.PI / 60);
    }
    const cv = Math.round(pmax / 735.5);
    const card = document.createElement('button');
    card.className = 'car-card' + (selection.car === c.id ? ' selected' : '');
    const hex = '#' + c.color.toString(16).padStart(6, '0');
    card.innerHTML = `
      <div class="car-swatch" style="--c:${hex}"></div>
      <div class="car-body">
        <div class="car-name">${c.name}</div>
        <div class="car-cat">${c.category}</div>
        <div class="car-stats">
          <span><b>${cv}</b> CV</span><span><b>${c.mass}</b> kg</span>
          <span><b>${(c.mass / cv).toFixed(1)}</b> kg/CV</span><span><b>${c.gears.length}</b> marce</span>
        </div>
        <div class="bar"><i style="width:${Math.min(100, cv / 9)}%"></i></div>
      </div>`;
    card.onclick = () => { selection.car = c.id; buildMenu(); };
    cl.appendChild(card);
  }
}

function interp(curve, x) {
  if (x <= curve[0][0]) return curve[0][1];
  for (let i = 1; i < curve.length; i++) {
    if (x <= curve[i][0]) {
      const [x0, y0] = curve[i - 1], [x1, y1] = curve[i];
      return y0 + (y1 - y0) * (x - x0) / (x1 - x0);
    }
  }
  return curve[curve.length - 1][1];
}

const fov = document.getElementById('opt-fov');
fov.oninput = () => { document.getElementById('fov-val').textContent = fov.value + '°'; };

function applyQuality(q) {
  const dpr = Math.min(window.devicePixelRatio, q === 'high' ? 2 : q === 'medium' ? 1.5 : 1);
  renderer.setPixelRatio(dpr);
  renderer.setSize(innerWidth, innerHeight);
  renderer.shadowMap.enabled = q !== 'low';
}

document.getElementById('start-btn').onclick = () => {
  const def = TRACKS.find((t) => t.id === selection.track);
  const spec = CARS.find((c) => c.id === selection.car);
  const options = {
    autoGear: document.getElementById('opt-gear').value === 'auto',
    abs: document.getElementById('opt-abs').checked,
    tcs: document.getElementById('opt-tcs').checked,
    fov: Number(fov.value),
    volume: Number(document.getElementById('opt-vol').value) / 100,
  };
  applyQuality(document.getElementById('opt-quality').value);
  document.getElementById('menu').classList.add('hidden');
  const loading = document.getElementById('loading');
  loading.classList.remove('hidden');
  document.getElementById('loading-text').textContent = `Preparazione di ${def.name}…`;
  // let the loading screen paint before the heavy world build
  setTimeout(() => {
    game = new Game(renderer, def, spec, options, {
      onExit: () => {
        game = null;
        document.getElementById('pause').classList.add('hidden');
        document.getElementById('menu').classList.remove('hidden');
        renderer.clear();
      },
    });
    game.renderer.compile(game.scene, game.camera);
    loading.classList.add('hidden');
    game.audio.resume();
    last = performance.now();
  }, 50);
};

window.addEventListener('resize', () => { if (!game) renderer.setSize(innerWidth, innerHeight); });

function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (game && !game.disposed) {
    game.update(dt);
    if (game && !game.disposed) game.render();
  }
}

buildMenu();
setupArduinoPanel();
applyQuality('high');
requestAnimationFrame(loop);

// expose for debugging in the console
window.__sim = { get game() { return game; } };
