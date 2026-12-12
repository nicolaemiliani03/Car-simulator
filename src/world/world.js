import * as THREE from 'three';
import { Sky } from 'three/examples/jsm/objects/Sky.js';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import * as TX from './textures.js';

const smoothstep = (a, b, x) => {
  const t = Math.max(0, Math.min(1, (x - a) / (b - a)));
  return t * t * (3 - 2 * t);
};

// --- value noise --------------------------------------------------------------
function hash(x, z) {
  const s = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return s - Math.floor(s);
}
function vnoise(x, z) {
  const xi = Math.floor(x), zi = Math.floor(z);
  const xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  const a = hash(xi, zi), b = hash(xi + 1, zi), c = hash(xi, zi + 1), d = hash(xi + 1, zi + 1);
  return a + (b - a) * u + (c - a) * v + (a - b - c + d) * u * v;
}
function fbm(x, z) {
  let s = 0, amp = 1, f = 1, norm = 0;
  for (let o = 0; o < 5; o++) { s += amp * vnoise(x * f, z * f); norm += amp; amp *= 0.5; f *= 2.03; }
  return s / norm;
}

const TIMES = {
  day: { elev: 58, azim: 140, turbidity: 3, rayleigh: 1.2, mie: 0.004, sun: 3.2, hemi: 0.9, fog: 0xbfd3e6, exposure: 0.55, sunColor: 0xfff4e5 },
  golden: { elev: 16, azim: 250, turbidity: 6, rayleigh: 1.8, mie: 0.006, sun: 2.8, hemi: 0.65, fog: 0xe8c9a0, exposure: 0.7, sunColor: 0xffd9a8 },
  sunset: { elev: 4.5, azim: 200, turbidity: 9, rayleigh: 2.8, mie: 0.008, sun: 2.4, hemi: 0.5, fog: 0xd99a72, exposure: 0.9, sunColor: 0xffb070 },
  overcast: { elev: 35, azim: 60, turbidity: 18, rayleigh: 0.6, mie: 0.02, sun: 1.1, hemi: 1.4, fog: 0xaeb4ba, exposure: 0.6, sunColor: 0xe8eef5 },
};

/**
 * Builds everything visible in the world for a given Track:
 * sky & lighting, terrain, road, kerbs, run-off, barriers and scenery.
 */
export class World {
  constructor(renderer, track) {
    this.renderer = renderer;
    this.track = track;
    this.scene = new THREE.Scene();
    const def = track.def;
    this.time = TIMES[def.time] || TIMES.day;
    this._buildBuckets();
    this._sky();
    this._terrain();
    this._road();
    this._barriers();
    this._water();
    this._trees();
    this._stands();
    this._gantry();
    this._boards();
  }

  // ---------------------------------------------------------------------------
  _buildBuckets() {
    const t = this.track;
    this.cell = 50;
    this.buckets = new Map();
    for (let i = 0; i < t.n; i += 2) {
      const k = `${Math.floor(t.x[i] / this.cell)},${Math.floor(t.z[i] / this.cell)}`;
      if (!this.buckets.has(k)) this.buckets.set(k, []);
      this.buckets.get(k).push(i);
    }
  }

  /** nearest centreline sample: {dist, i} (dist capped at ~175 m) */
  nearest(x, z) {
    const cx = Math.floor(x / this.cell), cz = Math.floor(z / this.cell);
    let best = -1, bd = Infinity;
    const t = this.track;
    for (let dx = -3; dx <= 3; dx++) for (let dz = -3; dz <= 3; dz++) {
      const b = this.buckets.get(`${cx + dx},${cz + dz}`);
      if (!b) continue;
      for (const i of b) {
        const ex = t.x[i] - x, ez = t.z[i] - z;
        const d = ex * ex + ez * ez;
        if (d < bd) { bd = d; best = i; }
      }
    }
    if (best < 0) return { dist: 400, i: -1 };
    return { dist: Math.sqrt(bd), i: best };
  }

  terrainHeight(x, z) {
    const t = this.track;
    const sc = t.def.scenery;
    const { dist, i } = this.nearest(x, z);
    const nearH = i >= 0 ? t.y[i] : this.avgY;
    const hills = (fbm(x * 0.0025, z * 0.0025) - 0.35) * sc.hills + fbm(x * 0.02, z * 0.02) * 3;
    const w = smoothstep(t.wall + 6, t.wall + 170, dist);
    let h = (nearH - 0.35) * (1 - w) + (this.avgY * 0.4 + Math.max(hills, -4) + nearH * 0.6 * (1 - w)) * w;
    if (sc.sea) {
      const sea = smoothstep(sc.sea.z + 120, sc.sea.z - 40, z);
      h = h * (1 - sea) + (-14) * sea;
    }
    if (sc.lake) {
      const ld = Math.hypot(x - sc.lake.x, z - sc.lake.z);
      const lk = smoothstep(sc.lake.r + 25, sc.lake.r - 10, ld);
      h = h * (1 - lk) + (this.lakeLevel - 4) * lk;
    }
    return h;
  }

  // ---------------------------------------------------------------------------
  _sky() {
    const T = this.time;
    const sky = new Sky();
    sky.scale.setScalar(450000);
    const u = sky.material.uniforms;
    u.turbidity.value = T.turbidity;
    u.rayleigh.value = T.rayleigh;
    u.mieCoefficient.value = T.mie;
    u.mieDirectionalG.value = 0.82;
    const phi = THREE.MathUtils.degToRad(90 - T.elev);
    const theta = THREE.MathUtils.degToRad(T.azim);
    this.sunDir = new THREE.Vector3().setFromSphericalCoords(1, phi, theta);
    u.sunPosition.value.copy(this.sunDir);
    this.scene.add(sky);
    this.sky = sky;

    // environment map from the sky (image based lighting & reflections)
    const pmrem = new THREE.PMREMGenerator(this.renderer);
    const envScene = new THREE.Scene();
    const sky2 = new Sky();
    sky2.scale.setScalar(450000);
    Object.assign(sky2.material.uniforms.turbidity, { value: T.turbidity });
    sky2.material.uniforms.rayleigh.value = T.rayleigh;
    sky2.material.uniforms.mieCoefficient.value = T.mie;
    sky2.material.uniforms.mieDirectionalG.value = 0.82;
    sky2.material.uniforms.sunPosition.value.copy(this.sunDir);
    envScene.add(sky2);
    // a dark ground hemisphere so reflections are not lit from below
    const ground = new THREE.Mesh(
      new THREE.SphereGeometry(1000, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2),
      new THREE.MeshBasicMaterial({ color: 0x3a4030, side: THREE.BackSide }),
    );
    envScene.add(ground);
    this.envMap = pmrem.fromScene(envScene, 0.02).texture;
    this.scene.environment = this.envMap;
    this.scene.environmentIntensity = 0.9;
    pmrem.dispose();

    this.scene.fog = new THREE.Fog(T.fog, 400, 4200);

    const sun = new THREE.DirectionalLight(T.sunColor, T.sun);
    sun.castShadow = true;
    sun.shadow.mapSize.set(2048, 2048);
    const sc = sun.shadow.camera;
    sc.left = -45; sc.right = 45; sc.top = 45; sc.bottom = -45; sc.near = 1; sc.far = 400;
    sun.shadow.bias = -0.0004;
    sun.shadow.normalBias = 0.03;
    this.scene.add(sun, sun.target);
    this.sun = sun;
    const hemi = new THREE.HemisphereLight(0xcfe3ff, 0x4a5236, T.hemi * 0.6);
    this.scene.add(hemi);
  }

  updateSun(center) {
    this.sun.position.copy(center).addScaledVector(this.sunDir, 200);
    this.sun.target.position.copy(center);
  }

  // ---------------------------------------------------------------------------
  _terrain() {
    const t = this.track;
    let ysum = 0;
    for (let i = 0; i < t.n; i++) ysum += t.y[i];
    this.avgY = ysum / t.n;
    this.lakeLevel = this.avgY - 1.5;
    const b = t.bounds;
    const margin = 900;
    const minX = b.minX - margin, maxX = b.maxX + margin;
    const minZ = b.minZ - margin, maxZ = b.maxZ + margin;
    const cell = 7;
    const nx = Math.ceil((maxX - minX) / cell), nz = Math.ceil((maxZ - minZ) / cell);
    const geo = new THREE.PlaneGeometry(maxX - minX, maxZ - minZ, nx, nz);
    geo.rotateX(-Math.PI / 2);
    geo.translate((minX + maxX) / 2, 0, (minZ + maxZ) / 2);
    const pos = geo.attributes.position;
    const colors = new Float32Array(pos.count * 3);
    const c = new THREE.Color();
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i), z = pos.getZ(i);
      const h = this.terrainHeight(x, z);
      pos.setY(i, h);
      // colour variation: dry patches, darker in valleys, rock on high ground
      const n = fbm(x * 0.01 + 7, z * 0.01 + 3);
      c.setRGB(0.75 + n * 0.35, 0.8 + n * 0.25, 0.6 + n * 0.2);
      const rock = smoothstep(this.avgY + 35, this.avgY + 80, h);
      c.lerp(new THREE.Color(0.95, 0.9, 0.85), rock * 0.6);
      if (h < -3) c.lerp(new THREE.Color(1.3, 1.15, 0.8), smoothstep(-3, -8, h)); // beach sand
      colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
    }
    geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
    geo.computeVertexNormals();
    const tex = TX.terrainTexture(this.renderer);
    tex.repeat.set((maxX - minX) / 40, (maxZ - minZ) / 40);
    const mat = new THREE.MeshStandardMaterial({ map: tex, vertexColors: true, roughness: 0.95 });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.receiveShadow = true;
    this.scene.add(mesh);
  }

  // ---------------------------------------------------------------------------
  /**
   * Builds a ribbon following the track between lateral offsets d0..d1.
   * filter(i) decides whether a segment is emitted. yFn(i, d) gives the height.
   */
  _ribbon(d0, d1, { filter = null, yFn = null, vScale = 8, uv = [0, 1], cross = 1 } = {}) {
    const t = this.track;
    const n = t.n;
    const positions = [], uvs = [], indices = [];
    const hf = yFn || ((i, d) => t.heightAt(i, 0, d));
    let vert = 0;
    let prevEmitted = false;
    for (let i = 0; i <= n; i++) {
      const k = i % n;
      const seg = filter ? filter(k) : true;
      const emitStart = seg || prevEmitted;
      if (!emitStart) { prevEmitted = false; continue; }
      const lx = t.tz[k], lz = -t.tx[k];
      const s = i === n ? t.length : t.s[k];
      for (let j = 0; j <= cross; j++) {
        const d = d0 + (d1 - d0) * j / cross;
        positions.push(t.x[k] + lx * d, hf(k, d), t.z[k] + lz * d);
        uvs.push(uv[0] + (uv[1] - uv[0]) * j / cross, s / vScale);
      }
      if (prevEmitted) {
        const base = vert - (cross + 1);
        for (let j = 0; j < cross; j++) {
          const a = base + j, b = base + j + 1, c = vert + j, d = vert + j + 1;
          // winding so the face points up for d0 > d1 (left to right)
          indices.push(a, b, c, b, d, c);
        }
      }
      vert += cross + 1;
      prevEmitted = seg;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geo.setIndex(indices);
    geo.computeVertexNormals();
    return geo;
  }

  _road() {
    const t = this.track;
    const hw = t.halfWidth, kw = t.kerbWidth;
    const r = this.renderer;
    // asphalt
    const tx = TX.asphaltTextures(r, hw * 2);
    const roadMat = new THREE.MeshStandardMaterial({
      map: tx.map, roughnessMap: tx.rough, roughness: 0.92, metalness: 0,
      bumpMap: tx.bump, bumpScale: 0.6,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
    const road = new THREE.Mesh(this._ribbon(hw, -hw, { vScale: 14, cross: 4 }), roadMat);
    road.receiveShadow = true;
    this.scene.add(road);

    // kerbs (both sides)
    const kerbMat = new THREE.MeshStandardMaterial({
      map: TX.kerbTexture(r), roughness: 0.6,
      polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3,
    });
    const kerbH = (i, d) => t.heightAt(i, 0, d) + (Math.abs(Math.abs(d) - hw) < 0.01 ? -0.03 : 0);
    for (const side of [1, -1]) {
      const flags = side > 0 ? t.kerbL : t.kerbR;
      const g = this._ribbon(side > 0 ? hw + kw : -hw, side > 0 ? hw : -hw - kw, {
        filter: (i) => flags[i] === 1, vScale: 4, yFn: kerbH,
      });
      const m = new THREE.Mesh(g, kerbMat);
      m.receiveShadow = true;
      this.scene.add(m);
    }

    // run-off: grass or gravel up to the barrier, plus an outer verge
    const grassTex = TX.grassTexture(r);
    grassTex.repeat.set(1, 1);
    const grassMat = new THREE.MeshStandardMaterial({
      map: grassTex, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const gravelMat = new THREE.MeshStandardMaterial({
      map: TX.gravelTexture(r), roughness: 1, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const concrete = t.def.scenery.concrete;
    const apronMat = new THREE.MeshStandardMaterial({
      map: tx.map, color: 0xbbbbbb, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1,
    });
    const wall = t.wall;
    const outerY = (i, d) => {
      const ad = Math.abs(d);
      const base = t.heightAt(i, 0, d);
      return base - smoothstep(wall - 1, wall + 8, ad) * 0.35;
    };
    for (const side of [1, -1]) {
      const out = side > 0 ? t.outL : t.outR;
      const inner = hw - 0.02;
      const d0 = side * inner, d1 = side * (wall + 10);
      const a = side > 0 ? d1 : d0, b = side > 0 ? d0 : d1;
      if (concrete) {
        this.scene.add(Object.assign(new THREE.Mesh(this._ribbon(a, b, { yFn: outerY, vScale: 14, uv: [0, 0.3], cross: 3 }), apronMat), { receiveShadow: true }));
        continue;
      }
      const gGrass = this._ribbon(a, b, { filter: (i) => !out[i], yFn: outerY, vScale: 16, uv: [0, 2], cross: 3 });
      const gGravel = this._ribbon(a, b, { filter: (i) => !!out[i], yFn: outerY, vScale: 6, uv: [0, 4], cross: 3 });
      const mg = new THREE.Mesh(gGrass, grassMat); mg.receiveShadow = true;
      const mv = new THREE.Mesh(gGravel, gravelMat); mv.receiveShadow = true;
      this.scene.add(mg, mv);
    }

    // start/finish line
    const chk = TX.checkerTexture(r);
    const lineGeo = new THREE.PlaneGeometry(hw * 2, 1.6);
    lineGeo.rotateX(-Math.PI / 2);
    const line = new THREE.Mesh(lineGeo, new THREE.MeshStandardMaterial({
      map: chk, roughness: 0.7, polygonOffset: true, polygonOffsetFactor: -6, polygonOffsetUnits: -6,
    }));
    line.position.set(t.x[0], t.y[0] + 0.01, t.z[0]);
    line.rotation.y = Math.atan2(t.tx[0], t.tz[0]);
    line.receiveShadow = true;
    this.scene.add(line);
  }

  _barriers() {
    const t = this.track;
    const concrete = t.def.scenery.concrete;
    const wall = t.wall + 0.1;
    const yAt = (i, d) => t.heightAt(i, 0, d) - smoothstep(t.wall - 1, t.wall + 8, Math.abs(d)) * 0.35;
    if (concrete) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xd8d8d2, roughness: 0.85 });
      for (const side of [1, -1]) {
        const d = side * wall;
        const g = this._ribbon(0, 1, {
          yFn: (i, j) => yAt(i, d) + j * 1.1, vScale: 10, cross: 1,
        });
        // the ribbon helper offsets laterally by d0..d1; rebuild positions at fixed d
        this._vertical(g, d);
        const m = new THREE.Mesh(g, mat);
        m.material.side = THREE.DoubleSide;
        m.castShadow = true; m.receiveShadow = true;
        this.scene.add(m);
        // catch fence
        const fence = this._ribbon(0, 1, { yFn: (i, j) => yAt(i, d) + 1.1 + j * 3.2, vScale: 3, cross: 1 });
        this._vertical(fence, d);
        const fm = new THREE.Mesh(fence, this._fenceMaterial());
        this.scene.add(fm);
      }
      return;
    }
    // Armco guard rail: two corrugated beams on posts
    const railMat = new THREE.MeshStandardMaterial({ color: 0xc9cdd2, metalness: 0.85, roughness: 0.35, side: THREE.DoubleSide });
    for (const side of [1, -1]) {
      const d = side * wall;
      for (const [y0, y1] of [[0.35, 0.65], [0.72, 0.98]]) {
        const g = this._ribbon(0, 1, { yFn: (i, j) => yAt(i, d) + y0 + j * (y1 - y0), vScale: 4, cross: 1 });
        this._vertical(g, d);
        const m = new THREE.Mesh(g, railMat);
        m.castShadow = true; m.receiveShadow = true;
        this.scene.add(m);
      }
    }
    // posts
    const postGeo = new THREE.BoxGeometry(0.12, 1.1, 0.12);
    postGeo.translate(0, 0.55, 0);
    const step = 2; // samples (≈4 m)
    const count = Math.ceil(t.n / step) * 2;
    const posts = new THREE.InstancedMesh(postGeo, new THREE.MeshStandardMaterial({ color: 0x8a8e94, metalness: 0.6, roughness: 0.5 }), count);
    const m4 = new THREE.Matrix4();
    let k = 0;
    for (let i = 0; i < t.n; i += step) {
      for (const side of [1, -1]) {
        const d = side * (wall + 0.15 * side);
        const lx = t.tz[i], lz = -t.tx[i];
        m4.makeRotationY(Math.atan2(t.tx[i], t.tz[i]));
        m4.setPosition(t.x[i] + lx * d, yAt(i, d), t.z[i] + lz * d);
        posts.setMatrixAt(k++, m4);
      }
    }
    posts.count = k;
    posts.castShadow = true;
    this.scene.add(posts);
  }

  /** re-position a 2-column ribbon so both columns sit at lateral offset d (vertical wall) */
  _vertical(geo, d) {
    const t = this.track;
    const pos = geo.attributes.position;
    // vertices were emitted in pairs per sample, in sample order
    let idx = 0;
    for (let i = 0; i <= t.n; i++) {
      const k = i % t.n;
      const lx = t.tz[k], lz = -t.tx[k];
      for (let j = 0; j < 2; j++) {
        pos.setX(idx, t.x[k] + lx * d);
        pos.setZ(idx, t.z[k] + lz * d);
        idx++;
      }
    }
    pos.needsUpdate = true;
    geo.computeVertexNormals();
  }

  _fenceMaterial() {
    const c = document.createElement('canvas');
    c.width = c.height = 64;
    const ctx = c.getContext('2d');
    ctx.strokeStyle = 'rgba(200,200,200,0.9)'; ctx.lineWidth = 2;
    ctx.beginPath();
    for (let i = -64; i < 128; i += 16) { ctx.moveTo(i, 0); ctx.lineTo(i + 64, 64); ctx.moveTo(i + 64, 0); ctx.lineTo(i, 64); }
    ctx.stroke();
    const tex = new THREE.CanvasTexture(c);
    tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(1, 8);
    return new THREE.MeshStandardMaterial({ map: tex, transparent: true, alphaTest: 0.3, side: THREE.DoubleSide, metalness: 0.7, roughness: 0.4 });
  }

  _water() {
    const sc = this.track.def.scenery;
    const mat = new THREE.MeshStandardMaterial({ color: 0x1d4a5e, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.92 });
    if (sc.lake) {
      const g = new THREE.CircleGeometry(sc.lake.r + 30, 64);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat);
      m.position.set(sc.lake.x, this.lakeLevel - 0.6, sc.lake.z);
      this.scene.add(m);
    }
    if (sc.sea) {
      const g = new THREE.PlaneGeometry(20000, 8000);
      g.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(g, mat.clone());
      m.material.color.set(0x1a4766);
      m.position.set(0, -2.5, sc.sea.z - 4000 + 60);
      this.scene.add(m);
    }
  }

  _trees() {
    const t = this.track;
    const sc = t.def.scenery;
    const b = t.bounds;
    const count = sc.trees;
    // pine: stacked cones; broadleaf: lumpy icosahedron
    const pine = mergeGeometries([
      new THREE.ConeGeometry(2.6, 5, 8).translate(0, 5, 0),
      new THREE.ConeGeometry(2.1, 4.2, 8).translate(0, 7.4, 0),
      new THREE.ConeGeometry(1.4, 3.4, 8).translate(0, 9.6, 0),
    ]);
    const leaf = new THREE.IcosahedronGeometry(3.4, 1);
    const lp = leaf.attributes.position;
    for (let i = 0; i < lp.count; i++) {
      const s = 0.8 + hash(lp.getX(i) * 3.1, lp.getZ(i) * 2.7 + lp.getY(i)) * 0.4;
      lp.setXYZ(i, lp.getX(i) * s, lp.getY(i) * s * 0.85 + 6.5, lp.getZ(i) * s);
    }
    leaf.computeVertexNormals();
    const trunk = new THREE.CylinderGeometry(0.22, 0.32, 5, 6).translate(0, 2.5, 0);
    const foliageMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.9, flatShading: true });
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x4a3626, roughness: 1 });
    const nPine = Math.floor(count * 0.55), nLeaf = count - nPine;
    const pines = new THREE.InstancedMesh(pine, foliageMat, nPine);
    const leaves = new THREE.InstancedMesh(leaf, foliageMat.clone(), nLeaf);
    const trunks = new THREE.InstancedMesh(trunk, trunkMat, count);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), p = new THREE.Vector3(), s = new THREE.Vector3();
    const col = new THREE.Color();
    let ip = 0, il = 0, it = 0, tries = 0;
    const margin = 350;
    while ((ip < nPine || il < nLeaf) && tries < count * 30) {
      tries++;
      const x = b.minX - margin + hash(tries, 1.7) * (b.maxX - b.minX + margin * 2);
      const z = b.minZ - margin + hash(2.3, tries) * (b.maxZ - b.minZ + margin * 2);
      const { dist } = this.nearest(x, z);
      if (dist < t.wall + 9) continue;
      // clumping: forests in patches
      if (fbm(x * 0.006, z * 0.006) < 0.42 && dist > t.wall + 40) continue;
      const y = this.terrainHeight(x, z);
      if (y < this.lakeLevel + 0.5 && (sc.lake || sc.sea)) continue;
      if (sc.sea && z < sc.sea.z + 60) continue;
      const scale = 0.7 + hash(x, z) * 0.7;
      q.setFromAxisAngle(new THREE.Vector3(0, 1, 0), hash(z, x) * 6.28);
      s.set(scale, scale * (0.85 + hash(x + 1, z) * 0.35), scale);
      p.set(x, y - 0.2, z);
      m4.compose(p, q, s);
      const isPine = (hash(x * 0.01, z * 0.01) < 0.55 && ip < nPine) || il >= nLeaf;
      if (isPine) {
        pines.setMatrixAt(ip, m4);
        col.setHSL(0.3 + hash(x, 3) * 0.06, 0.45, 0.16 + hash(z, 5) * 0.08);
        pines.setColorAt(ip++, col);
      } else {
        leaves.setMatrixAt(il, m4);
        col.setHSL(0.2 + hash(x, 7) * 0.1, 0.45, 0.2 + hash(z, 9) * 0.1);
        leaves.setColorAt(il++, col);
      }
      trunks.setMatrixAt(it++, m4);
    }
    pines.count = ip; leaves.count = il; trunks.count = it;
    for (const m of [pines, leaves, trunks]) { m.castShadow = true; m.receiveShadow = true; this.scene.add(m); }
  }

  _stands() {
    const t = this.track;
    if (!t.def.scenery.stands) return;
    const crowd = TX.crowdTexture(this.renderer);
    const concreteMat = new THREE.MeshStandardMaterial({ color: 0x9a9a96, roughness: 0.9 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0xe0e2e6, metalness: 0.5, roughness: 0.4, side: THREE.DoubleSide });
    const crowdMat = new THREE.MeshStandardMaterial({ map: crowd, roughness: 1 });
    const segLen = 24;
    const rows = 12;
    const parts = [];
    for (let r = 0; r < rows; r++) {
      parts.push(new THREE.BoxGeometry(segLen, 0.5 * (r + 1), 0.9).translate(0, 0.25 * (r + 1), r * 0.9));
    }
    const steps = mergeGeometries(parts);
    const crowdGeo = new THREE.PlaneGeometry(segLen - 0.4, Math.hypot(rows * 0.9, rows * 0.5));
    crowdGeo.rotateX(-Math.atan2(rows * 0.5, rows * 0.9));
    const cuv = crowdGeo.attributes.uv;
    for (let i = 0; i < cuv.count; i++) cuv.setXY(i, cuv.getX(i) * 4, cuv.getY(i) * 2.4);
    const roofGeo = new THREE.BoxGeometry(segLen, 0.2, rows * 0.9 + 3);
    const pillar = new THREE.BoxGeometry(0.3, 9, 0.3);
    const banner = TX.bannerTexture(this.renderer, 'ASFALTO RACING', '#0d1b3d', '#ffffff');
    const bannerMat = new THREE.MeshStandardMaterial({ map: banner, roughness: 0.6 });
    const placeSide = (sStart, sEnd, side) => {
      for (let s = sStart; s < sEnd; s += segLen) {
        const i = Math.floor((((s % t.length) + t.length) % t.length) / t.length * t.n);
        const lx = t.tz[i], lz = -t.tx[i];
        const d = side * (t.wall + 6);
        const g = new THREE.Group();
        g.position.set(t.x[i] + lx * d, t.y[i] - 0.3, t.z[i] + lz * d);
        g.rotation.y = Math.atan2(t.tx[i], t.tz[i]) + (side > 0 ? Math.PI / 2 : -Math.PI / 2);
        const st = new THREE.Mesh(steps, concreteMat);
        const cr = new THREE.Mesh(crowdGeo, crowdMat);
        cr.position.set(0, rows * 0.25 + 0.55, rows * 0.45);
        const rf = new THREE.Mesh(roofGeo, roofMat);
        rf.position.set(0, 9.2, rows * 0.45);
        rf.rotation.x = -0.08;
        const bn = new THREE.Mesh(new THREE.PlaneGeometry(segLen, 1.4), bannerMat);
        bn.position.set(0, 0.7, -0.5);
        bn.rotation.y = Math.PI;
        g.add(st, cr, rf, bn);
        for (const px of [-segLen / 2 + 0.3, segLen / 2 - 0.3]) {
          const p = new THREE.Mesh(pillar, concreteMat);
          p.position.set(px, 4.5, rows * 0.9);
          g.add(p);
        }
        g.traverse((o) => { if (o.isMesh) { o.castShadow = true; o.receiveShadow = true; } });
        this.scene.add(g);
      }
    };
    placeSide(-170, 200, -1);
  }

  _gantry() {
    const t = this.track;
    const i = 0;
    const lx = t.tz[i], lz = -t.tx[i];
    const span = t.halfWidth + 2.5;
    const mat = new THREE.MeshStandardMaterial({ color: 0x2b2f36, metalness: 0.7, roughness: 0.4 });
    const g = new THREE.Group();
    g.position.set(t.x[i], t.y[i], t.z[i]);
    g.rotation.y = Math.atan2(t.tx[i], t.tz[i]);
    for (const sd of [1, -1]) {
      const post = new THREE.Mesh(new THREE.BoxGeometry(0.5, 7.5, 0.5), mat);
      post.position.set(sd * span, 3.75, 0);
      g.add(post);
    }
    const beam = new THREE.Mesh(new THREE.BoxGeometry(span * 2 + 0.5, 1.6, 0.6), mat);
    beam.position.set(0, 7.2, 0);
    g.add(beam);
    const banner = TX.bannerTexture(this.renderer, 'START · FINISH', '#c8151b', '#ffffff');
    const bn = new THREE.Mesh(new THREE.PlaneGeometry(span * 2, 1.3), new THREE.MeshStandardMaterial({ map: banner, roughness: 0.5 }));
    bn.position.set(0, 7.2, -0.31);
    bn.rotation.y = Math.PI;
    g.add(bn);
    // start lights
    for (let k = 0; k < 5; k++) {
      const l = new THREE.Mesh(new THREE.CircleGeometry(0.22, 16), new THREE.MeshStandardMaterial({ color: 0x220000, emissive: 0x000000 }));
      l.position.set(-1.6 + k * 0.8, 6.0, -0.31);
      l.rotation.y = Math.PI;
      g.add(l);
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.6, 0.3), mat);
      box.position.set(-1.6 + k * 0.8, 6.0, -0.15);
      g.add(box);
    }
    g.traverse((o) => { if (o.isMesh) o.castShadow = true; });
    void lx; void lz;
    this.scene.add(g);
  }

  _boards() {
    const t = this.track;
    if (t.def.smooth) return;
    const n = t.n;
    const ds = t.length / n;
    const mats = {};
    for (const txt of ['300', '200', '100']) {
      mats[txt] = new THREE.MeshStandardMaterial({ map: TX.boardTexture(this.renderer, txt), roughness: 0.6 });
    }
    const postMat = new THREE.MeshStandardMaterial({ color: 0x555555 });
    const look = Math.round(250 / ds);
    for (let i = 0; i < n; i++) {
      const c = Math.abs(t.curv[i]);
      const prev = Math.abs(t.curv[(i - 1 + n) % n]);
      if (c > 1 / 110 && prev <= 1 / 110) {
        // require a reasonably straight approach
        let straight = true;
        for (let j = 40; j < look; j += 5) if (Math.abs(t.curv[(i - j + n) % n]) > 1 / 300) { straight = false; break; }
        if (!straight) continue;
        const side = t.curv[i] > 0 ? -1 : 1; // outside of the corner
        for (const dist of [100, 200, 300]) {
          const k = (i - Math.round(dist / ds) + n) % n;
          const lx = t.tz[k], lz = -t.tx[k];
          const d = side * (t.wall - 1.5);
          const g = new THREE.Group();
          g.position.set(t.x[k] + lx * d, t.heightAt(k, 0, d), t.z[k] + lz * d);
          g.rotation.y = Math.atan2(t.tx[k], t.tz[k]) + Math.PI;
          const board = new THREE.Mesh(new THREE.PlaneGeometry(1.2, 1.2), mats[String(dist)]);
          board.position.y = 1.6;
          const post = new THREE.Mesh(new THREE.BoxGeometry(0.08, 1.2, 0.08), postMat);
          post.position.set(0, 0.6, 0.05);
          g.add(board, post);
          board.castShadow = true;
          this.scene.add(g);
        }
      }
    }
  }
}
