import * as THREE from 'three';

// Procedurally generated textures (no external assets needed).

let rng = 1234567;
function rand() {
  rng = (rng * 16807) % 2147483647;
  return (rng - 1) / 2147483646;
}

function canvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return [c, c.getContext('2d')];
}

function finish(c, renderer, { repeat = true, srgb = true } = {}) {
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  t.colorSpace = srgb ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  t.generateMipmaps = true;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  return t;
}

function noise(ctx, w, h, count, colors, sizeMin, sizeMax, alpha = 1) {
  for (let i = 0; i < count; i++) {
    ctx.globalAlpha = alpha * (0.4 + rand() * 0.6);
    ctx.fillStyle = colors[Math.floor(rand() * colors.length)];
    const s = sizeMin + rand() * (sizeMax - sizeMin);
    ctx.fillRect(rand() * w, rand() * h, s, s);
  }
  ctx.globalAlpha = 1;
}

/** Asphalt across the full road width: u = 0..1 left→right, v repeats along the road. */
export function asphaltTextures(renderer, widthMeters) {
  const W = 1024, H = 1024;
  const [c, ctx] = canvas(W, H);
  ctx.fillStyle = '#3a3b3d';
  ctx.fillRect(0, 0, W, H);
  // large-scale blotches (patches, repairs)
  for (let i = 0; i < 40; i++) {
    const g = ctx.createRadialGradient(0, 0, 0, 0, 0, 1);
    const x = rand() * W, y = rand() * H, r = 60 + rand() * 200;
    ctx.save(); ctx.translate(x, y); ctx.scale(r, r * (0.5 + rand()));
    const shade = rand() < 0.5 ? '0,0,0' : '255,255,255';
    g.addColorStop(0, `rgba(${shade},0.06)`); g.addColorStop(1, `rgba(${shade},0)`);
    ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, 1, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  // aggregate
  noise(ctx, W, H, 90000, ['#2a2b2c', '#4a4b4e', '#55565a', '#232324', '#606165'], 1, 2.5, 0.8);
  // rubbered racing line in the middle area
  const grd = ctx.createLinearGradient(0, 0, W, 0);
  grd.addColorStop(0.0, 'rgba(0,0,0,0)');
  grd.addColorStop(0.3, 'rgba(10,10,10,0.18)');
  grd.addColorStop(0.5, 'rgba(10,10,10,0.25)');
  grd.addColorStop(0.7, 'rgba(10,10,10,0.18)');
  grd.addColorStop(1.0, 'rgba(0,0,0,0)');
  ctx.fillStyle = grd; ctx.fillRect(0, 0, W, H);
  // cracks / seams
  ctx.strokeStyle = 'rgba(20,20,20,0.5)'; ctx.lineWidth = 1.2;
  for (let i = 0; i < 14; i++) {
    ctx.beginPath();
    let x = rand() * W, y = rand() * H; ctx.moveTo(x, y);
    for (let k = 0; k < 8; k++) { x += (rand() - 0.5) * 50; y += rand() * 40; ctx.lineTo(x, y); }
    ctx.stroke();
  }
  // white edge lines (0.2 m wide, 0.25 m from the edge)
  const px = W / widthMeters;
  ctx.fillStyle = '#e9e9e4';
  const lw = 0.2 * px, off = 0.25 * px;
  ctx.fillRect(off, 0, lw, H);
  ctx.fillRect(W - off - lw, 0, lw, H);
  noise(ctx, W, H, 6000, ['#3a3b3d'], 1, 3, 0.35); // wear on the lines

  const map = finish(c, renderer);

  // roughness: lines and rubber a little smoother
  const [rc, rctx] = canvas(256, 256);
  rctx.fillStyle = '#d8d8d8'; rctx.fillRect(0, 0, 256, 256);
  noise(rctx, 256, 256, 8000, ['#b0b0b0', '#f0f0f0', '#c4c4c4'], 1, 2);
  const rough = finish(rc, renderer, { srgb: false });

  // bump: aggregate grain
  const [bc, bctx] = canvas(512, 512);
  bctx.fillStyle = '#808080'; bctx.fillRect(0, 0, 512, 512);
  noise(bctx, 512, 512, 40000, ['#ffffff', '#000000', '#a0a0a0', '#505050'], 1, 2, 0.6);
  const bump = finish(bc, renderer, { srgb: false });
  return { map, rough, bump };
}

export function kerbTexture(renderer) {
  const [c, ctx] = canvas(128, 256);
  ctx.fillStyle = '#c8151b'; ctx.fillRect(0, 0, 128, 128);
  ctx.fillStyle = '#f2f2f2'; ctx.fillRect(0, 128, 128, 128);
  noise(ctx, 128, 256, 1500, ['#555', '#888', '#222'], 1, 2, 0.25);
  // ridges
  ctx.fillStyle = 'rgba(0,0,0,0.15)';
  for (let y = 0; y < 256; y += 16) ctx.fillRect(0, y, 128, 3);
  return finish(c, renderer);
}

export function grassTexture(renderer) {
  const [c, ctx] = canvas(512, 512);
  ctx.fillStyle = '#4d6b2c'; ctx.fillRect(0, 0, 512, 512);
  // mowing stripes
  for (let i = 0; i < 4; i++) {
    ctx.fillStyle = i % 2 ? 'rgba(255,255,230,0.05)' : 'rgba(0,20,0,0.06)';
    ctx.fillRect(0, i * 128, 512, 128);
  }
  noise(ctx, 512, 512, 60000, ['#3e5a22', '#5e7d36', '#6b8a3c', '#34501c', '#7a8f45'], 1, 2.5, 0.7);
  return finish(c, renderer);
}

export function terrainTexture(renderer) {
  const [c, ctx] = canvas(512, 512);
  ctx.fillStyle = '#56703a'; ctx.fillRect(0, 0, 512, 512);
  for (let i = 0; i < 60; i++) {
    const x = rand() * 512, y = rand() * 512, r = 20 + rand() * 80;
    const g = ctx.createRadialGradient(x, y, 0, x, y, r);
    const col = rand() < 0.5 ? '90,110,50' : '70,85,40';
    g.addColorStop(0, `rgba(${col},0.5)`); g.addColorStop(1, `rgba(${col},0)`);
    ctx.fillStyle = g; ctx.fillRect(x - r, y - r, r * 2, r * 2);
  }
  noise(ctx, 512, 512, 50000, ['#4a6230', '#6a8040', '#3d5226', '#7d8a4c', '#5b6b36'], 1, 3, 0.6);
  return finish(c, renderer);
}

export function gravelTexture(renderer) {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#a89878'; ctx.fillRect(0, 0, 256, 256);
  noise(ctx, 256, 256, 30000, ['#8a7a5c', '#c4b494', '#6e624a', '#d8ccb0'], 1, 3, 0.9);
  return finish(c, renderer);
}

export function checkerTexture(renderer) {
  const [c, ctx] = canvas(256, 64);
  for (let x = 0; x < 16; x++) for (let y = 0; y < 4; y++) {
    ctx.fillStyle = (x + y) % 2 ? '#111' : '#eee';
    ctx.fillRect(x * 16, y * 16, 16, 16);
  }
  return finish(c, renderer);
}

export function leatherTexture(renderer, base = '#1a1a1c') {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = base; ctx.fillRect(0, 0, 256, 256);
  noise(ctx, 256, 256, 20000, ['#000000', '#2c2c2e', '#111113'], 1, 2, 0.35);
  return finish(c, renderer);
}

export function carbonTexture(renderer) {
  const [c, ctx] = canvas(64, 64);
  for (let x = 0; x < 8; x++) for (let y = 0; y < 8; y++) {
    const g = ctx.createLinearGradient(x * 8, y * 8, x * 8 + 8, y * 8 + 8);
    const a = (x + y) % 2;
    g.addColorStop(0, a ? '#1d1d20' : '#0c0c0d');
    g.addColorStop(1, a ? '#0c0c0d' : '#26262a');
    ctx.fillStyle = g; ctx.fillRect(x * 8, y * 8, 8, 8);
  }
  return finish(c, renderer);
}

export function boardTexture(renderer, text) {
  const [c, ctx] = canvas(128, 128);
  ctx.fillStyle = '#f5f5f5'; ctx.fillRect(0, 0, 128, 128);
  ctx.strokeStyle = '#111'; ctx.lineWidth = 8; ctx.strokeRect(4, 4, 120, 120);
  ctx.fillStyle = '#111'; ctx.font = 'bold 64px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 64, 68);
  return finish(c, renderer, { repeat: false });
}

export function bannerTexture(renderer, text, bg, fg) {
  const [c, ctx] = canvas(1024, 128);
  ctx.fillStyle = bg; ctx.fillRect(0, 0, 1024, 128);
  ctx.fillStyle = fg; ctx.font = 'italic 900 84px Arial'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(text, 512, 68);
  return finish(c, renderer, { repeat: false });
}

export function crowdTexture(renderer) {
  const [c, ctx] = canvas(256, 256);
  ctx.fillStyle = '#3a3d44'; ctx.fillRect(0, 0, 256, 256);
  const cols = ['#d33', '#36c', '#eee', '#fc3', '#3a3', '#222', '#f80', '#c6a'];
  for (let y = 0; y < 256; y += 8) for (let x = 0; x < 256; x += 6) {
    if (rand() < 0.15) continue;
    ctx.fillStyle = cols[Math.floor(rand() * cols.length)];
    ctx.fillRect(x + rand() * 2, y + 1 + rand() * 2, 4, 4);
    ctx.fillStyle = '#e0b090';
    ctx.fillRect(x + 1 + rand(), y - 1, 2, 2);
  }
  return finish(c, renderer);
}
