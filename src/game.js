import * as THREE from 'three';
import { Vehicle } from './physics/vehicle.js';
import { Track } from './world/track.js';
import { World } from './world/world.js';
import { Cockpit } from './cockpit/cockpit.js';
import { Input } from './input.js';
import { CarAudio } from './audio.js';
import { Hud, formatTime } from './ui/hud.js';
import { arduino } from './arduino.js';

const PHYSICS_DT = 1 / 1000;

export class Game {
  constructor(renderer, trackDef, carSpec, options, { onExit }) {
    this.renderer = renderer;
    this.options = options;
    this.onExit = onExit;
    this.track = new Track(trackDef);
    this.world = new World(renderer, this.track);
    this.scene = this.world.scene;
    renderer.toneMappingExposure = this.world.time.exposure;
    this.car = new Vehicle(carSpec);
    this.car.aids.abs = options.abs;
    this.car.aids.tcs = options.tcs;
    this.car.aids.autoGear = options.autoGear;
    this.cockpit = new Cockpit(renderer, carSpec, this.world.envMap);
    this.scene.add(this.cockpit.group);
    this.camera = new THREE.PerspectiveCamera(options.fov, innerWidth / innerHeight, 0.03, 6000);
    this.cockpit.attachCamera(this.camera);
    this.input = new Input();
    this.audio = new CarAudio(carSpec);
    this.audio.setVolume(options.volume);
    this.hud = new Hud(this.track, carSpec);

    this.paused = false;
    this.acc = 0;
    this.frame = 0;
    this._normal = new THREE.Vector3(0, 1, 0);
    this._resize = () => this.resize();
    window.addEventListener('resize', this._resize);

    this.resetLaps();
    this.placeOnGrid();
    this.countdown = 3.2;

    document.getElementById('pause-resume').onclick = () => this.setPaused(false);
    document.getElementById('pause-calib').onclick = () => { arduino.calibrate(); this.hud.message('IMU CALIBRATA', 1.2); };
    arduino.pendingShift = 0;
    document.getElementById('pause-restart').onclick = () => { this.setPaused(false); this.restart(); };
    document.getElementById('pause-exit').onclick = () => this.exit();
  }

  resetLaps() {
    this.lap = 0;            // 0 = out lap
    this.lapTime = 0;
    this.lastLap = null;
    this.bestLap = null;
    this.bestTrace = null;
    this.trace = [];
    this.lapValid = true;
    this.lapProgress = 0;
    this.prevS = null;
  }

  placeOnGrid() {
    const p = this.track.poseAt(-35);
    this.car.reset(p.x, p.z, p.heading, p.y);
    this.car.trackIndex = -1;
    this.car.step(0, { throttle: 0, brake: 0, steer: 0 }, this.track);
    this.prevS = this.car.trackS;
  }

  restart() {
    this.resetLaps();
    this.placeOnGrid();
    this.countdown = 3.2;
    this._cdLabel = null;
    this.hud.message('', 0);
  }

  /** put the car back on the track centreline (after an off) */
  recover() {
    const s = this.car.trackS;
    const p = this.track.poseAt(s);
    const auto = this.car.aids;
    this.car.reset(p.x, p.z, p.heading, p.y);
    this.car.aids = auto;
    this.car.trackIndex = p.index;
    this.car.step(0, { throttle: 0, brake: 0, steer: 0 }, this.track);
    this.prevS = this.car.trackS;
    this.lapValid = false;
    this.hud.message('GIRO NON VALIDO', 2);
  }

  setPaused(p) {
    this.paused = p;
    document.getElementById('pause').classList.toggle('hidden', !p);
    if (p) this.audio.ctx.suspend(); else this.audio.resume();
  }

  exit() {
    this.dispose();
    this.onExit();
  }

  resize() {
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(innerWidth, innerHeight);
  }

  update(dt) {
    const inp = this.input;
    if (inp.wasPressed('Escape') || inp.wasPressed('KeyP')) this.setPaused(!this.paused);
    if (this.paused) { inp.endFrame(); return; }

    const car = this.car;
    const state = inp.update(dt, car.speed);
    if (inp.wasPressed('KeyE') || inp.wasPressed('ShiftRight') || inp.wasPressed('PadUp')) car.shiftUp();
    if (inp.wasPressed('KeyQ') || inp.wasPressed('ControlRight') || inp.wasPressed('PadDown')) car.shiftDown();
    if (inp.wasPressed('KeyR') || inp.wasPressed('PadReset')) this.recover();
    if (inp.wasPressed('KeyH')) this.hud.toggle();
    if (inp.wasPressed('KeyG')) { car.aids.autoGear = !car.aids.autoGear; this.hud.message(car.aids.autoGear ? 'CAMBIO AUTOMATICO' : 'CAMBIO MANUALE', 1.2); }
    if (inp.wasPressed('KeyT')) { car.aids.tcs = !car.aids.tcs; this.hud.message(car.aids.tcs ? 'TCS ON' : 'TCS OFF', 1.2); }
    if (inp.wasPressed('KeyY')) { car.aids.abs = !car.aids.abs; this.hud.message(car.aids.abs ? 'ABS ON' : 'ABS OFF', 1.2); }
    if (inp.wasPressed('KeyC') && arduino.active) { arduino.calibrate(); this.hud.message('IMU CALIBRATA', 1.2); }
    if (inp.wasPressed('KeyM')) { this.muted = !this.muted; this.audio.setVolume(this.muted ? 0 : this.options.volume); }
    inp.endFrame();

    // start countdown: the car is held on the brakes
    let drive = state;
    if (this.countdown > 0) {
      this.countdown -= dt;
      const label = this.countdown > 0.2 ? String(Math.min(3, Math.ceil(this.countdown - 0.2))) : 'VIA!';
      if (label !== this._cdLabel) {
        this._cdLabel = label;
        this.hud.message(label, label === 'VIA!' ? 1.2 : 1, true);
        this.hud.startLights(label === 'VIA!' ? 0 : Number(label));
      }
      drive = { throttle: state.throttle, brake: 1, steer: state.steer, handbrake: true, hold: true };
    }

    // fixed-step physics
    this.acc += Math.min(dt, 0.05);
    while (this.acc >= PHYSICS_DT) {
      car.step(PHYSICS_DT, drive, this.track);
      this.acc -= PHYSICS_DT;
    }

    this._timing(dt);

    // body pose: align to road normal, add pitch & roll from load transfer
    const n = car.normal;
    this._normal.lerp(new THREE.Vector3(n.x, n.y, n.z), Math.min(1, dt * 12)).normalize();
    const up = this._normal;
    const fwd = new THREE.Vector3(Math.sin(car.heading), 0, Math.cos(car.heading));
    fwd.addScaledVector(up, -fwd.dot(up)).normalize();
    const left = new THREE.Vector3().crossVectors(up, fwd);
    const m = new THREE.Matrix4().makeBasis(left, up, fwd);
    const g = this.cockpit.group;
    g.quaternion.setFromRotationMatrix(m);
    const pitch = THREE.MathUtils.clamp(-car.ax * 0.0032, -0.05, 0.05);
    const roll = THREE.MathUtils.clamp(car.ay * 0.0034, -0.05, 0.05);
    g.quaternion.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(pitch, 0, roll, 'XZY')));
    const t = performance.now() * 0.001;
    g.position.set(car.x, car.y + Math.sin(t * 23) * car.bump * 0.02, car.z);

    this.cockpit.update(dt, car, {
      lapTime: this.lap > 0 ? formatTime(this.lapTime) : '--:--.---',
      bestTime: this.bestLap ? formatTime(this.bestLap) : '--:--.---',
      delta: this._delta(),
    }, state.look);
    this.world.updateSun(g.position);
    this.audio.update(car);
    this.hud.update(dt, this);
  }

  _delta() {
    if (!this.bestTrace || this.lap === 0) return null;
    const b = Math.floor(this.car.trackS / 10);
    const ref = this.bestTrace[b];
    if (ref === undefined) return null;
    const d = this.lapTime - ref;
    return (d >= 0 ? '+' : '-') + Math.abs(d).toFixed(2);
  }

  _timing(dt) {
    const car = this.car;
    const L = this.track.length;
    const s = car.trackS;
    if (this.lap > 0) this.lapTime += dt;
    // invalidate when all four wheels leave the track
    if (this.lap > 0 && car.surface.every((x) => x === 'grass' || x === 'gravel') && this.lapValid) {
      this.lapValid = false;
      this.hud.message('GIRO NON VALIDO', 2);
    }
    if (this.prevS !== null) {
      const ds = s - this.prevS;
      if (ds < -L / 2) {
        // crossed the line going forward
        if (this.lap > 0) {
          if (this.lapProgress > L * 0.8) {
            const time = this.lapTime;
            this.lastLap = time;
            if (this.lapValid && (!this.bestLap || time < this.bestLap)) {
              this.bestLap = time;
              this.bestTrace = this.trace;
              this.hud.message(`GIRO VELOCE  ${formatTime(time)}`, 3);
            } else {
              this.hud.message(`${this.lapValid ? 'GIRO' : 'GIRO NON VALIDO'}  ${formatTime(time)}`, 3);
            }
            this.hud.addLap(this.lap, time, this.lapValid);
          }
        }
        this.lap++;
        this.lapTime = 0;
        this.lapValid = true;
        this.lapProgress = 0;
        this.trace = [];
      } else if (ds > L / 2) {
        // went backwards across the line
        this.lapProgress = -1e9;
      } else if (this.lap > 0) {
        this.lapProgress += ds;
        const b = Math.floor(s / 10);
        if (this.trace[b] === undefined) this.trace[b] = this.lapTime;
      }
    }
    this.prevS = s;
  }

  render() {
    this.frame++;
    if (this.frame % 2 === 0) this.cockpit.renderMirror(this.renderer, this.scene);
    this.renderer.render(this.scene, this.camera);
  }

  dispose() {
    this.disposed = true;
    window.removeEventListener('resize', this._resize);
    this.input.dispose();
    this.audio.dispose();
    this.hud.dispose();
    this.cockpit.dispose();
    this.scene.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) {
        const mats = Array.isArray(o.material) ? o.material : [o.material];
        for (const m of mats) {
          for (const k of Object.keys(m)) if (m[k] && m[k].isTexture) m[k].dispose();
          m.dispose();
        }
      }
    });
    this.world.envMap.dispose();
  }
}
