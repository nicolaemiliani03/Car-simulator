import * as THREE from 'three';
import { Gauges } from './gauges.js';
import { leatherTexture, carbonTexture } from '../world/textures.js';

// Car-local frame: +Z forward, +X left, +Y up, origin on the ground under the CG.

function extrudeYZ(points, width, x0 = 0) {
  // profile given as [z, y] pairs, extruded along X from x0 - width/2 to x0 + width/2
  const shape = new THREE.Shape(points.map(([z, y]) => new THREE.Vector2(z, y)));
  const g = new THREE.ExtrudeGeometry(shape, { depth: width, bevelEnabled: false, curveSegments: 12 });
  g.rotateY(-Math.PI / 2);
  g.translate(x0 + width / 2, 0, 0);
  g.computeVertexNormals();
  return g;
}

function tube(a, b, radius, mat) {
  const dir = new THREE.Vector3().subVectors(b, a);
  const len = dir.length();
  const g = new THREE.CylinderGeometry(radius, radius, len, 10);
  g.translate(0, len / 2, 0);
  g.rotateX(Math.PI / 2);
  const m = new THREE.Mesh(g, mat);
  m.position.copy(a);
  m.lookAt(b);
  return m;
}

export class Cockpit {
  constructor(renderer, spec, envMap) {
    this.spec = spec;
    this.renderer = renderer;
    this.group = new THREE.Group();      // follows the car body
    this.interior = new THREE.Group();   // hidden when rendering the mirror
    this.group.add(this.interior);
    const I = spec.interior;
    const dx = spec.driverOffset;        // driver sits on the left (+X)
    this.dx = dx;

    // --- materials ---------------------------------------------------------
    const dashMat = new THREE.MeshStandardMaterial({ color: I.dash, roughness: 0.85, map: leatherTexture(renderer, '#2a2a2c') });
    const trimMat = new THREE.MeshStandardMaterial({ color: I.trim, roughness: 0.7 });
    const leather = new THREE.MeshStandardMaterial({ color: 0x1c1c1e, roughness: 0.75, map: leatherTexture(renderer) });
    const carbon = new THREE.MeshPhysicalMaterial({ map: carbonTexture(renderer), roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08 });
    carbon.map.repeat.set(6, 6);
    const metal = new THREE.MeshStandardMaterial({ color: I.accent, metalness: 1, roughness: 0.25 });
    const accent = new THREE.MeshStandardMaterial({ color: I.stitch, roughness: 0.5 });
    const paint = new THREE.MeshPhysicalMaterial({
      color: spec.color, metalness: 0.55, roughness: 0.32, clearcoat: 1, clearcoatRoughness: 0.03, envMapIntensity: 1.2,
    });
    this.paint = paint;
    const black = new THREE.MeshStandardMaterial({ color: 0x0b0b0c, roughness: 0.6 });
    const glass = new THREE.MeshPhysicalMaterial({
      color: 0xcfe6ff, metalness: 0, roughness: 0.02, transparent: true, opacity: 0.07,
      envMap, envMapIntensity: 1.6, depthWrite: false,
    });
    const add = (mesh, parent = this.interior) => {
      mesh.castShadow = false;
      mesh.receiveShadow = true;
      parent.add(mesh);
      return mesh;
    };

    // --- dashboard ---------------------------------------------------------
    add(new THREE.Mesh(extrudeYZ([
      [0.4, 0.5], [0.4, 0.78], [0.46, 0.87], [0.6, 0.925], [0.85, 0.95], [1.05, 0.96], [1.05, 0.5],
    ], 1.58), dashMat));
    // carbon trim strip across the dash
    add(new THREE.Mesh(extrudeYZ([[0.392, 0.72], [0.392, 0.76], [0.41, 0.77], [0.41, 0.72]], 1.5), carbon));
    // instrument binnacle
    const bin = new THREE.Mesh(
      new THREE.CylinderGeometry(0.2, 0.2, 0.22, 24, 1, true, -Math.PI / 2, Math.PI),
      dashMat,
    );
    bin.material = dashMat.clone(); bin.material.side = THREE.DoubleSide;
    bin.rotation.x = Math.PI / 2;
    bin.rotation.z = Math.PI / 2;
    bin.scale.set(1, 1, 0.55);
    bin.position.set(dx, 0.93, 0.62);
    add(bin);
    // cluster display
    this.gauges = new Gauges(spec, I.accent);
    const cluster = new THREE.Mesh(
      new THREE.PlaneGeometry(0.34, 0.149),
      new THREE.MeshBasicMaterial({ map: this.gauges.texture, toneMapped: false }),
    );
    cluster.position.set(dx, 0.935, 0.66);
    cluster.rotation.order = 'YXZ';
    cluster.rotation.y = Math.PI; cluster.rotation.x = -0.22;
    add(cluster);
    // centre screen + console
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(0.24, 0.14), new THREE.MeshPhysicalMaterial({ color: 0x05070a, roughness: 0.05, clearcoat: 1, emissive: 0x0a1424, emissiveIntensity: 0.6 }));
    screen.rotation.order = 'YXZ'; screen.rotation.y = Math.PI; screen.rotation.x = -0.35;
    screen.position.set(0, 0.82, 0.44);
    add(screen);
    add(new THREE.Mesh(extrudeYZ([[-0.5, 0.25], [-0.5, 0.52], [0.0, 0.56], [0.36, 0.7], [0.42, 0.62], [0.42, 0.25]], 0.26), trimMat));
    // gear selector
    const lever = new THREE.Group();
    lever.add(new THREE.Mesh(new THREE.CylinderGeometry(0.012, 0.015, 0.12), metal).translateY(0.06));
    lever.add(new THREE.Mesh(new THREE.SphereGeometry(0.03, 16, 12), leather).translateY(0.13));
    lever.position.set(0, 0.54, -0.08);
    lever.rotation.x = 0.1;
    add(lever);
    this.lever = lever;
    // air vents
    for (const x of [dx + 0.32, -0.12, 0.12, -dx - 0.32]) {
      const v = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.05, 0.02), black);
      v.position.set(x, 0.84, 0.425);
      add(v);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.035, 0.006, 8, 24), metal);
      ring.scale.set(1.6, 0.8, 1);
      ring.position.set(x, 0.84, 0.415);
      add(ring);
    }

    // --- rear-view mirror (live render target) -------------------------------
    this.mirrorRT = new THREE.WebGLRenderTarget(512, 144, { samples: 2 });
    this.mirrorRT.texture.colorSpace = THREE.SRGBColorSpace;
    this.mirrorCam = new THREE.PerspectiveCamera(20, 512 / 144, 0.5, 1500);
    this.mirrorCam.position.set(0, 1.25, -0.3);
    this.mirrorCam.rotation.set(-0.03, 0, 0); // looks along -Z = backwards
    this.group.add(this.mirrorCam);
    const mtex = this.mirrorRT.texture;
    mtex.wrapS = THREE.RepeatWrapping; mtex.repeat.x = -1; mtex.offset.x = 1;
    // --- doors & body structure --------------------------------------------
    for (const side of [1, -1]) {
      // door card
      add(new THREE.Mesh(extrudeYZ([[-0.95, 0.25], [-0.95, 0.94], [0.95, 0.96], [0.95, 0.25]], 0.08, side * 0.8), trimMat));
      // armrest
      const arm = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.06, 0.6), leather);
      arm.position.set(side * 0.73, 0.7, -0.05);
      add(arm);
      const handle = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.03, 0.14), metal);
      handle.position.set(side * 0.755, 0.8, 0.3);
      add(handle);
      // A-pillar
      add(tube(new THREE.Vector3(side * 0.76, 0.96, 1.02), new THREE.Vector3(side * 0.66, 1.31, 0.18), 0.045, trimMat));
      // B-pillar
      add(tube(new THREE.Vector3(side * 0.79, 0.95, -0.72), new THREE.Vector3(side * 0.69, 1.31, -0.64), 0.06, trimMat));
      // door window frame
      add(tube(new THREE.Vector3(side * 0.68, 1.31, 0.18), new THREE.Vector3(side * 0.69, 1.31, -0.64), 0.02, black));
      // side mirror (outside)
      const mg = new THREE.Group();
      const housing = new THREE.Mesh(new THREE.BoxGeometry(0.07, 0.12, 0.2), paint);
      const glassM = new THREE.Mesh(new THREE.PlaneGeometry(0.18, 0.1), new THREE.MeshBasicMaterial({ map: mtex, color: 0xd8dde4 }));
      glassM.position.z = -0.101;
      glassM.rotation.y = Math.PI;
      const stalk = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.025, 0.05), black);
      stalk.position.set(-side * 0.09, -0.04, 0.02);
      mg.add(housing, glassM, stalk);
      mg.rotation.y = side * 0.32;
      mg.position.set(side * 0.99, 0.97, 0.86);
      add(mg, this.group);
    }
    // roof & header
    const roof = new THREE.Mesh(new THREE.BoxGeometry(1.42, 0.03, 1.0), new THREE.MeshStandardMaterial({ color: 0x2c2c30, roughness: 0.95 }));
    roof.position.set(0, 1.33, -0.25);
    add(roof);
    add(tube(new THREE.Vector3(0.66, 1.31, 0.18), new THREE.Vector3(-0.66, 1.31, 0.18), 0.04, trimMat));
    // windscreen
    const wsGeo = new THREE.PlaneGeometry(1.5, 0.92);
    const ws = new THREE.Mesh(wsGeo, glass);
    ws.position.set(0, 1.14, 0.6);
    ws.rotation.x = -(Math.PI / 2 - Math.atan2(0.35, 0.84));
    ws.renderOrder = 10;
    this.group.add(ws);
    // windscreen black frit band at the top
    const frit = new THREE.Mesh(new THREE.PlaneGeometry(1.36, 0.07), black);
    frit.position.set(0, 1.285, 0.25);
    frit.rotation.x = ws.rotation.x;
    frit.rotation.y = Math.PI;
    add(frit);

    // --- bonnet / front of the car -----------------------------------------
    const hood = new THREE.PlaneGeometry(1.76, 1.5, 40, 20);
    const hp = hood.attributes.position;
    for (let i = 0; i < hp.count; i++) {
      const x = hp.getX(i);          // lateral
      const f = (hp.getY(i) + 0.75) / 1.5; // 0 at windscreen, 1 at the nose
      const lat = Math.abs(x) / 0.88;
      const y = 0.975 - 0.16 * Math.pow(f, 1.6) - 0.1 * Math.pow(lat, 4) + 0.03 * Math.pow(lat, 2) * (1 - f) * (spec.id === 'hyper' ? 2.5 : 1);
      hp.setXYZ(i, x * (1 - 0.06 * f * f), y, 1.0 + f * 1.5);
    }
    hood.computeVertexNormals();
    // flip winding so it faces up
    hood.index.array.reverse();
    hood.computeVertexNormals();
    const hoodMesh = new THREE.Mesh(hood, paint);
    hoodMesh.receiveShadow = true;
    this.group.add(hoodMesh);
    // scuttle panel & wipers
    add(new THREE.Mesh(extrudeYZ([[0.98, 0.94], [1.04, 0.985], [1.1, 0.985], [1.1, 0.94]], 1.6), black), this.group);
    for (const x of [0.38, -0.1]) {
      const wiper = new THREE.Mesh(new THREE.BoxGeometry(0.62, 0.012, 0.012), black);
      wiper.position.set(x, 1.0, 1.05);
      wiper.rotation.z = 0.12;
      add(wiper, this.group);
    }

    const mirror = new THREE.Group();
    const mHousing = new THREE.Mesh(new THREE.BoxGeometry(0.27, 0.085, 0.03), black);
    const mGlass = new THREE.Mesh(new THREE.PlaneGeometry(0.255, 0.07), new THREE.MeshBasicMaterial({ map: mtex }));
    mGlass.rotation.y = Math.PI;
    mGlass.position.z = -0.016;
    const mStem = new THREE.Mesh(new THREE.CylinderGeometry(0.008, 0.008, 0.07), black);
    mStem.position.set(0, 0.06, 0.01);
    mirror.add(mHousing, mGlass, mStem);
    mirror.position.set(-0.02, 1.235, 0.34);
    mirror.rotation.y = -0.12;
    mirror.rotation.x = 0.04;
    this.group.add(mirror);

    // --- seats (passenger visible in periphery) -------------------------------
    for (const sx of [dx, -dx]) {
      const seat = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.12, 0.52), leather);
      base.position.set(0, 0.36, -0.35);
      const back = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.75, 0.12), leather);
      back.position.set(0, 0.75, -0.65); back.rotation.x = -0.2;
      const bolsterL = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.6, 0.18), leather);
      bolsterL.position.set(0.24, 0.75, -0.6); bolsterL.rotation.x = -0.2;
      const bolsterR = bolsterL.clone(); bolsterR.position.x = -0.24;
      const stripe = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.6, 0.01), accent);
      stripe.position.set(0, 0.78, -0.58); stripe.rotation.x = -0.2;
      seat.add(base, back, bolsterL, bolsterR, stripe);
      seat.position.x = sx;
      seat.traverse((o) => { if (o.isMesh) o.receiveShadow = true; });
      this.interior.add(seat);
    }
    // floor
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(1.6, 2.2), new THREE.MeshStandardMaterial({ color: 0x101012, roughness: 1 }));
    floor.rotation.x = -Math.PI / 2; floor.position.set(0, 0.22, 0);
    add(floor);

    // --- steering wheel -------------------------------------------------------
    const column = tube(new THREE.Vector3(dx, 0.7, 0.66), new THREE.Vector3(dx, 0.8, 0.34), 0.04, black);
    add(column);
    this.wheelPivot = new THREE.Group();
    this.wheelPivot.position.set(dx, 0.8, 0.32);
    this.wheelPivot.rotation.x = 0.32; // rake
    this.interior.add(this.wheelPivot);
    this.wheel = new THREE.Group();
    this.wheelPivot.add(this.wheel);
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.175, 0.019, 16, 64), leather);
    rim.scale.set(1, 0.92, 1);
    rim.castShadow = true;
    this.wheel.add(rim);
    const marker = new THREE.Mesh(new THREE.BoxGeometry(0.022, 0.03, 0.042), accent);
    marker.position.set(0, 0.162, 0);
    this.wheel.add(marker);
    for (const a of [0, Math.PI, -Math.PI / 2]) {
      const len = a === -Math.PI / 2 ? 0.15 : 0.13;
      const sp = new THREE.Mesh(new THREE.BoxGeometry(len, 0.035, 0.018), carbon);
      sp.position.set(Math.cos(a) * len / 2 * (a === -Math.PI / 2 ? 0 : 1), Math.sin(a) * len / 2, 0.01);
      if (a === -Math.PI / 2) sp.rotation.z = Math.PI / 2;
      this.wheel.add(sp);
    }
    const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.07, 0.05, 24), carbon);
    hub.rotation.x = Math.PI / 2; hub.position.z = 0.015;
    this.wheel.add(hub);
    const logo = new THREE.Mesh(new THREE.CircleGeometry(0.025, 24), metal);
    logo.rotation.y = Math.PI; logo.position.z = -0.012;
    this.wheel.add(logo);
    // buttons
    for (const [x, y, c] of [[-0.075, 0.02, 0xd02020], [0.075, 0.02, 0x2060d0], [-0.07, -0.03, 0x333333], [0.07, -0.03, 0x333333]]) {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.011, 0.01, 12), new THREE.MeshStandardMaterial({ color: c, roughness: 0.4 }));
      b.rotation.x = Math.PI / 2; b.position.set(x, y, -0.012);
      this.wheel.add(b);
    }
    // paddle shifters (fixed to the column)
    for (const s of [1, -1]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.12, 0.008), carbon);
      p.position.set(s * 0.15, 0.04, 0.045);
      p.rotation.z = -s * 0.25;
      this.wheelPivot.add(p);
    }
    // driver hands & arms
    const glove = new THREE.MeshStandardMaterial({ color: 0x151517, roughness: 0.8 });
    const suit = new THREE.MeshStandardMaterial({ color: spec.id === 'hatch' ? 0x1d3f7a : 0x7a0f14, roughness: 0.85 });
    this.hands = [];
    // hands follow the rim but re-grip instead of crossing the arms
    this.handGroup = new THREE.Group();
    this.wheelPivot.add(this.handGroup);
    this.arms = [];
    for (const s of [1, -1]) {
      const hand = new THREE.Mesh(new THREE.SphereGeometry(0.038, 16, 12), glove);
      hand.scale.set(1.1, 1.35, 0.95);
      hand.position.set(s * 0.17, 0.0, 0.0);
      hand.castShadow = true;
      this.handGroup.add(hand);
      const thumb = new THREE.Mesh(new THREE.CapsuleGeometry(0.011, 0.035, 4, 8), glove);
      thumb.position.set(s * 0.145, 0.03, -0.02);
      thumb.rotation.z = s * 0.9;
      this.handGroup.add(thumb);
      this.hands.push(hand);
      const arm = new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.04, 1, 12), suit);
      arm.castShadow = true;
      this.interior.add(arm);
      this.arms.push({ mesh: arm, shoulder: new THREE.Vector3(dx + s * 0.23, 0.9, -0.4), hand });
    }

    // --- shadow casting proxy body (invisible) ----------------------------------
    const proxyMat = new THREE.MeshBasicMaterial({ colorWrite: false, depthWrite: false });
    const proxies = [
      [new THREE.BoxGeometry(1.9, 0.6, 4.4), 0, 0.5, 0.1],
      [new THREE.BoxGeometry(1.42, 0.04, 1.0), 0, 1.34, -0.25],
      [new THREE.BoxGeometry(1.5, 0.35, 1.0), 0, 1.15, -1.3],
    ];
    for (const [g, x, y, z] of proxies) {
      const m = new THREE.Mesh(g, proxyMat);
      m.position.set(x, y, z);
      m.castShadow = true;
      this.group.add(m);
    }

    // --- camera ---------------------------------------------------------------
    this.head = new THREE.Group();
    this.head.rotation.order = 'YXZ';
    this.head.position.set(dx, 1.16, -0.25);
    this.group.add(this.head);
    this.lookYaw = 0;
    this._v = new THREE.Vector3();
    this._smoothAx = 0; this._smoothAy = 0;
  }

  attachCamera(camera) {
    camera.position.set(0, 0, 0);
    camera.rotation.order = 'YXZ';
    camera.rotation.set(-0.1, Math.PI, 0);
    this.head.add(camera);
    this.camera = camera;
  }

  update(dt, car, info, look) {
    // steering wheel angle from road wheel angle and steering ratio
    this.wheel.rotation.z = -car.steer * this.spec.steeringRatio;
    this.handGroup.rotation.z = THREE.MathUtils.clamp(this.wheel.rotation.z, -0.9, 0.9);

    // arms follow the hands
    this.interior.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(this.interior.matrixWorld).invert();
    for (const a of this.arms) {
      a.hand.getWorldPosition(this._v);
      this._v.applyMatrix4(inv);
      const dir = new THREE.Vector3().subVectors(this._v, a.shoulder);
      const len = dir.length();
      a.mesh.scale.set(1, len - 0.03, 1);
      a.mesh.position.copy(a.shoulder).addScaledVector(dir, 0.5 - 0.015 / len);
      a.mesh.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir.normalize());
    }

    // head movement from g-forces (with a little lag)
    const k = Math.min(1, dt * 6);
    this._smoothAx += (car.ax - this._smoothAx) * k;
    this._smoothAy += (car.ay - this._smoothAy) * k;
    const shake = car.bump * 0.012 + car.impact * 0.04;
    const t = performance.now() * 0.001;
    this.head.position.set(
      this.dx - THREE.MathUtils.clamp(this._smoothAy * 0.0045, -0.06, 0.06) + Math.sin(t * 41) * shake * 0.5,
      1.16 + Math.sin(t * 47) * shake + Math.sin(t * 13) * shake * 0.5,
      -0.25 - THREE.MathUtils.clamp(this._smoothAx * 0.004, -0.05, 0.05),
    );
    // look left / right and lean into the corner
    this.lookYaw += ((look || 0) - this.lookYaw) * Math.min(1, dt * 8);
    this.head.rotation.set(0, this.lookYaw, THREE.MathUtils.clamp(-this._smoothAy * 0.003, -0.04, 0.04));

    this.gauges.update(dt, car, info);
  }

  renderMirror(renderer, scene) {
    this.interior.visible = false;
    renderer.setRenderTarget(this.mirrorRT);
    renderer.render(scene, this.mirrorCam);
    renderer.setRenderTarget(null);
    this.interior.visible = true;
  }

  dispose() {
    this.mirrorRT.dispose();
  }
}
