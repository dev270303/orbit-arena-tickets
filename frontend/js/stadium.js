import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * The bowl is a "superellipse" (a rounded rectangle) around the pitch.
 * Everything is placed with two numbers:
 *   d = distance outward from the touchline (metres)
 *   f = fraction (0..1) of the way round the bowl (anticlockwise seen from above, 0 = behind the +x goal)
 * ring(d).at(f) returns the x/z point and the outward direction there.
 */

export const PITCH = { halfX: 52.5, halfZ: 34 };
const EXP = 4.6; // higher = squarer corners

export const TIER_SHAPE = {
  1: { offset: 9, base: 1.1, depth: 0.85, rise: 0.42 },
  2: { offset: 27, base: 12.0, depth: 0.9, rise: 0.62 },
};

/* ------------------------------------------------------------------ */
/* Geometry helpers                                                    */
/* ------------------------------------------------------------------ */
class Ring {
  constructor(d, samples = 720) {
    const a = PITCH.halfX + d;
    const b = PITCH.halfZ + d;
    const e = 2 / EXP;
    this.samples = samples;
    this.pts = new Float32Array((samples + 1) * 2);
    this.len = new Float32Array(samples + 1);
    let total = 0;
    for (let i = 0; i <= samples; i++) {
      const t = (i / samples) * Math.PI * 2;
      const c = Math.cos(t);
      const s = Math.sin(t);
      const x = a * Math.sign(c) * Math.pow(Math.abs(c), e);
      const z = b * Math.sign(s) * Math.pow(Math.abs(s), e);
      this.pts[i * 2] = x;
      this.pts[i * 2 + 1] = z;
      if (i > 0) total += Math.hypot(x - this.pts[i * 2 - 2], z - this.pts[i * 2 - 1]);
      this.len[i] = total;
    }
    this.total = total;
  }

  // Arc-length parametrised: equal fractions give equal distances along the ring.
  at(f, out = {}) {
    f = ((f % 1) + 1) % 1;
    const target = f * this.total;
    let lo = 0;
    let hi = this.samples;
    while (hi - lo > 1) {
      const mid = (lo + hi) >> 1;
      if (this.len[mid] <= target) lo = mid; else hi = mid;
    }
    const seg = this.len[hi] - this.len[lo] || 1;
    const k = (target - this.len[lo]) / seg;
    const x0 = this.pts[lo * 2], z0 = this.pts[lo * 2 + 1];
    const x1 = this.pts[hi * 2], z1 = this.pts[hi * 2 + 1];
    out.x = x0 + (x1 - x0) * k;
    out.z = z0 + (z1 - z0) * k;
    const tl = Math.hypot(x1 - x0, z1 - z0) || 1;
    out.nx = (z1 - z0) / tl; // outward normal
    out.nz = -(x1 - x0) / tl;
    return out;
  }
}

const ringCache = new Map();
export function ring(d) {
  const key = d.toFixed(3);
  let r = ringCache.get(key);
  if (!r) { r = new Ring(d); ringCache.set(key, r); }
  return r;
}

// Sweeps a 2D profile [[d, y], ...] round the bowl between fractions from..to (with UVs).
function sweep(profile, { from = 0, to = 1, steps = 240, uRepeat = 1 } = {}) {
  const p = {};
  const grid = [];
  for (let k = 0; k <= steps; k++) {
    const f = from + (to - from) * (k / steps);
    grid.push(profile.map(([d, y]) => { ring(d).at(f, p); return [p.x, y, p.z]; }));
  }
  const pos = [];
  const uv = [];
  const n = profile.length - 1;
  for (let k = 0; k < steps; k++) {
    const u0 = (k / steps) * uRepeat, u1 = ((k + 1) / steps) * uRepeat;
    for (let j = 0; j < n; j++) {
      const a = grid[k][j], b = grid[k + 1][j], c = grid[k + 1][j + 1], e = grid[k][j + 1];
      const v0 = j / n, v1 = (j + 1) / n;
      pos.push(...a, ...b, ...c, ...a, ...c, ...e);
      uv.push(u0, v0, u1, v0, u1, v1, u0, v0, u1, v1, u0, v1);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const hdr = (r, g, b) => new THREE.Color().setRGB(r, g, b);

function canvasTex(w, h, draw, { repeat = false, srgb = true } = {}) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  if (repeat) { t.wrapS = THREE.RepeatWrapping; t.wrapT = THREE.ClampToEdgeWrapping; }
  t.anisotropy = 8;
  return t;
}

/* ------------------------------------------------------------------ */
/* Textures                                                            */
/* ------------------------------------------------------------------ */
function pitchTexture(renderer) {
  const W = 2048, H = 1366, PX = W / 120; // canvas covers 120 x 80 m
  const tex = canvasTex(W, H, (g) => {
    // Mowing pattern: lengthways stripes + faint crossways bands (chequered look)
    const stripes = 18;
    for (let i = 0; i < stripes; i++) {
      g.fillStyle = i % 2 ? '#2e7a31' : '#378c3a';
      g.fillRect(Math.floor((i * W) / stripes), 0, Math.ceil(W / stripes) + 1, H);
    }
    for (let j = 0; j < 10; j++) {
      g.fillStyle = j % 2 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.035)';
      g.fillRect(0, (j * H) / 10, W, H / 10 + 1);
    }
    // Grass grain noise
    const img = g.getImageData(0, 0, W, H);
    const d = img.data;
    const rnd = mulberry32(11);
    for (let i = 0; i < d.length; i += 4) {
      const n = (rnd() - 0.5) * 18;
      d[i] += n * 0.6; d[i + 1] += n; d[i + 2] += n * 0.4;
    }
    g.putImageData(img, 0, 0);
    // Goalmouth wear
    for (const x of [((120 - 105) / 2 + 3) * PX, ((120 + 105) / 2 - 3) * PX]) {
      const gr = g.createRadialGradient(x, H / 2, 0, x, H / 2, 6 * PX);
      gr.addColorStop(0, 'rgba(120,110,60,0.35)');
      gr.addColorStop(1, 'rgba(120,110,60,0)');
      g.fillStyle = gr;
      g.fillRect(x - 6 * PX, H / 2 - 6 * PX, 12 * PX, 12 * PX);
    }
    // Markings
    g.strokeStyle = 'rgba(255,255,255,0.95)';
    g.fillStyle = 'rgba(255,255,255,0.95)';
    g.lineWidth = 0.12 * PX;
    const ox = ((120 - 105) / 2) * PX, oy = ((80 - 68) / 2) * PX, pw = 105 * PX, ph = 68 * PX;
    g.strokeRect(ox, oy, pw, ph);
    g.beginPath(); g.moveTo(W / 2, oy); g.lineTo(W / 2, oy + ph); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 9.15 * PX, 0, Math.PI * 2); g.stroke();
    g.beginPath(); g.arc(W / 2, H / 2, 0.25 * PX, 0, Math.PI * 2); g.fill();
    for (const right of [false, true]) {
      const x = right ? ox + pw : ox;
      const dir = right ? -1 : 1;
      g.strokeRect(right ? x - 16.5 * PX : x, H / 2 - 20.16 * PX, 16.5 * PX, 40.32 * PX);
      g.strokeRect(right ? x - 5.5 * PX : x, H / 2 - 9.16 * PX, 5.5 * PX, 18.32 * PX);
      const sx = x + dir * 11 * PX;
      g.beginPath(); g.arc(sx, H / 2, 0.22 * PX, 0, Math.PI * 2); g.fill();
      const a0 = right ? Math.PI - 0.927 : -0.927;
      g.beginPath(); g.arc(sx, H / 2, 9.15 * PX, a0, a0 + 1.854); g.stroke();
    }
    for (const [cx, cy, a] of [[ox, oy, 0], [ox + pw, oy, Math.PI / 2], [ox + pw, oy + ph, Math.PI], [ox, oy + ph, -Math.PI / 2]]) {
      g.beginPath(); g.arc(cx, cy, 1 * PX, a, a + Math.PI / 2); g.stroke();
    }
  });
  tex.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return tex;
}

const SPONSORS = [
  ['ORBIT ARENA', '#0b1220', '#ff8a1f'], ['ZEPHYRA AIR', '#0d2a4f', '#ffffff'], ['VOLTIX ENERGY', '#111111', '#c6ff3d'],
  ['AURUMPAY', '#2a1846', '#ffd54a'], ['NOIDA COMETS', '#ff7a1a', '#0b1220'], ['KITE COLA', '#b3121b', '#ffffff'],
  ['NOVAFIN BANK', '#06343a', '#5eead4'], ['SUPER LEAGUE', '#cfd8e3', '#0b1220'],
];

function boardTexture() {
  return canvasTex(2048, 64, (g, w, h) => {
    const tile = w / SPONSORS.length;
    SPONSORS.forEach(([text, bg, fg], i) => {
      g.fillStyle = bg; g.fillRect(i * tile, 0, tile, h);
      g.fillStyle = fg;
      g.font = '800 38px "Arial Black", Arial, sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text, i * tile + tile / 2, h / 2 + 2);
    });
  }, { repeat: true });
}

function fasciaTexture() {
  return canvasTex(2048, 64, (g, w, h) => {
    g.fillStyle = '#05080d'; g.fillRect(0, 0, w, h);
    g.font = '800 36px "Arial Black", Arial, sans-serif';
    g.textBaseline = 'middle';
    const parts = [['WELCOME TO ORBIT ARENA', '#ffffff'], ['  ◆  ', '#ff8a1f'], ['NOIDA COMETS vs GANGA ROVERS', '#ff8a1f'], ['  ◆  ', '#ffffff'], ['SUPER LEAGUE 2027', '#5eead4'], ['  ◆  ', '#ff8a1f']];
    let x = 20;
    for (const [t, c] of parts) { g.fillStyle = c; g.fillText(t, x, h / 2 + 2); x += g.measureText(t).width; }
  }, { repeat: true });
}

function boxesTexture() {
  return canvasTex(512, 64, (g, w, h) => {
    g.fillStyle = '#0a0d12'; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(5);
    for (let i = 0; i < 8; i++) {
      const lit = rnd() < 0.8;
      const gr = g.createLinearGradient(0, 8, 0, h - 8);
      gr.addColorStop(0, lit ? '#ffd9a0' : '#1a2230');
      gr.addColorStop(1, lit ? '#c98b4a' : '#0f141c');
      g.fillStyle = gr;
      g.fillRect(i * 64 + 4, 8, 56, h - 14);
      if (lit && rnd() < 0.7) { // silhouettes of guests
        g.fillStyle = 'rgba(20,14,10,0.75)';
        for (let p = 0; p < 3; p++) {
          const px = i * 64 + 10 + rnd() * 44;
          g.beginPath(); g.arc(px, h - 30, 5, 0, Math.PI * 2); g.fill();
          g.fillRect(px - 7, h - 25, 14, 20);
        }
      }
    }
  }, { repeat: true });
}

function screenTexture() {
  return canvasTex(1024, 448, (g, w, h) => {
    const bg = g.createLinearGradient(0, 0, 0, h);
    bg.addColorStop(0, '#0d1b33'); bg.addColorStop(1, '#050a14');
    g.fillStyle = bg; g.fillRect(0, 0, w, h);
    g.fillStyle = '#ff8a1f'; g.fillRect(0, 0, w, 60);
    g.fillStyle = '#0b1220'; g.font = '800 34px "Arial Black", Arial, sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.fillText('SUPER LEAGUE · MATCHDAY 21', w / 2, 32);
    g.fillStyle = '#ffffff'; g.font = '800 56px "Arial Black", Arial, sans-serif';
    g.fillText('COMETS', w * 0.22, 190);
    g.fillText('ROVERS', w * 0.78, 190);
    g.font = '900 120px "Arial Black", Arial, sans-serif';
    g.fillText('0 – 0', w / 2, 200);
    g.font = '700 40px Arial, sans-serif'; g.fillStyle = '#5eead4';
    g.fillText('KICK-OFF 19:45  ·  ORBIT ARENA', w / 2, 340);
    g.fillStyle = 'rgba(255,255,255,0.06)';
    for (let y = 0; y < h; y += 4) g.fillRect(0, y, w, 1); // LED scanlines
  });
}

function windowsTexture() {
  return canvasTex(128, 256, (g, w, h) => {
    g.fillStyle = '#0b0e14'; g.fillRect(0, 0, w, h);
    const rnd = mulberry32(99);
    for (let y = 4; y < h - 6; y += 12) {
      for (let x = 4; x < w - 6; x += 12) {
        if (rnd() < 0.42) {
          const warm = rnd() < 0.75;
          g.fillStyle = warm ? `rgba(255,${190 + rnd() * 50 | 0},${120 + rnd() * 60 | 0},${0.55 + rnd() * 0.45})` : 'rgba(170,210,255,0.8)';
          g.fillRect(x, y, 7, 8);
        }
      }
    }
  });
}

function glowTexture() {
  return canvasTex(64, 64, (g, w) => {
    const gr = g.createRadialGradient(w / 2, w / 2, 0, w / 2, w / 2, w / 2);
    gr.addColorStop(0, 'rgba(255,255,255,1)');
    gr.addColorStop(0.25, 'rgba(255,240,220,0.55)');
    gr.addColorStop(1, 'rgba(255,240,220,0)');
    g.fillStyle = gr; g.fillRect(0, 0, w, w);
  });
}

/* ------------------------------------------------------------------ */
/* Pieces                                                              */
/* ------------------------------------------------------------------ */
function standProfile(shape, rows, upper) {
  const { offset, base, depth, rise } = shape;
  const floor = upper ? base - 1.6 : 0;
  const pts = [[offset, floor], [offset, base]];
  for (let r = 0; r < rows; r++) {
    const y = base + r * rise;
    const d1 = offset + (r + 1) * depth;
    pts.push([d1, y]);
    if (r < rows - 1) pts.push([d1, y + rise]);
  }
  const back = offset + rows * depth;
  const top = base + (rows - 1) * rise;
  pts.push([back, top + 1.1], [back + 0.4, top + 1.1], [back + 0.4, floor]);
  if (upper) pts.push([offset, floor]);
  return pts;
}

function goal(x) {
  const grp = new THREE.Group();
  const white = new THREE.MeshLambertMaterial({ color: 0xffffff, emissive: 0xffffff, emissiveIntensity: 0.35 });
  const dir = Math.sign(x);
  const post = new THREE.CylinderGeometry(0.06, 0.06, 2.44, 10);
  for (const z of [-3.66, 3.66]) {
    const m = new THREE.Mesh(post, white);
    m.position.set(x, 1.22, z);
    grp.add(m);
  }
  const bar = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, 7.44, 10), white);
  bar.rotation.x = Math.PI / 2;
  bar.position.set(x, 2.44, 0);
  grp.add(bar);
  // Net
  const pts = [];
  const depthN = 2.0;
  const bx = x + dir * depthN;
  for (let z = -3.66; z <= 3.661; z += 0.25) { pts.push(bx, 0, z, bx, 2.0, z, bx, 2.0, z, x, 2.44, z); }
  for (let y = 0; y <= 2.0; y += 0.25) pts.push(bx, y, -3.66, bx, y, 3.66);
  for (let t = 0; t <= 1.001; t += 0.125) {
    const xx = x + dir * depthN * t;
    const yy = 2.44 - 0.44 * t;
    pts.push(xx, yy, -3.66, xx, yy, 3.66);
    for (const z of [-3.66, 3.66]) pts.push(xx, 0, z, xx, yy, z);
  }
  const net = new THREE.LineSegments(
    new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pts, 3)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.35 }),
  );
  grp.add(net);
  return grp;
}

function cornerFlags() {
  const grp = new THREE.Group();
  const pole = new THREE.CylinderGeometry(0.025, 0.025, 1.5, 6);
  const flag = new THREE.PlaneGeometry(0.4, 0.3);
  const poleMat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  const flagMat = new THREE.MeshLambertMaterial({ color: 0xff7a1a, side: THREE.DoubleSide, emissive: 0xff7a1a, emissiveIntensity: 0.3 });
  for (const sx of [-1, 1]) for (const sz of [-1, 1]) {
    const p = new THREE.Mesh(pole, poleMat);
    p.position.set(sx * PITCH.halfX, 0.75, sz * PITCH.halfZ);
    const f = new THREE.Mesh(flag, flagMat);
    f.position.set(sx * PITCH.halfX + 0.2, 1.33, sz * PITCH.halfZ);
    grp.add(p, f);
  }
  return grp;
}

function dugouts() {
  const grp = new THREE.Group();
  const shell = new THREE.MeshLambertMaterial({ color: 0x1b2430 });
  const glass = new THREE.MeshLambertMaterial({ color: 0x9ccbe6, transparent: true, opacity: 0.35, side: THREE.DoubleSide });
  const seats = new THREE.MeshLambertMaterial({ color: 0xff7a1a });
  for (const x of [-11, 11]) {
    const back = new THREE.Mesh(new THREE.BoxGeometry(9, 2.0, 0.2), shell);
    back.position.set(x, 1.0, -PITCH.halfZ - 6.3);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(9, 0.08, 2.2), glass);
    roof.position.set(x, 2.0, -PITCH.halfZ - 5.3);
    const bench = new THREE.Mesh(new THREE.BoxGeometry(8.4, 0.5, 0.6), seats);
    bench.position.set(x, 0.25, -PITCH.halfZ - 5.9);
    grp.add(back, roof, bench);
  }
  return grp;
}

function skyDome() {
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide,
    depthWrite: false,
    fog: false,
    uniforms: {},
    vertexShader: `varying vec3 vP; void main(){ vP = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }`,
    fragmentShader: `varying vec3 vP;
      void main(){
        float h = clamp(vP.y, -0.2, 1.0);
        vec3 zenith = vec3(0.004, 0.008, 0.02);
        vec3 horizon = vec3(0.03, 0.045, 0.08);
        vec3 c = mix(horizon, zenith, pow(max(h, 0.0), 0.55));
        c += vec3(0.09, 0.05, 0.025) * exp(-max(h, 0.0) * 14.0); // city glow on the horizon
        gl_FragColor = vec4(c, 1.0);
      }`,
  });
  const sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 32, 16), mat);
  sky.renderOrder = -1;
  return sky;
}

function stars() {
  const rnd = mulberry32(3);
  const n = 1600;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    const u = rnd() * Math.PI * 2;
    const h = 0.12 + rnd() * 0.88;
    const r = Math.sqrt(1 - h * h);
    pos.set([Math.cos(u) * r * 1700, h * 1700, Math.sin(u) * r * 1700], i * 3);
  }
  const g = new THREE.BufferGeometry().setAttribute('position', new THREE.BufferAttribute(pos, 3));
  return new THREE.Points(g, new THREE.PointsMaterial({ color: 0xcfe0ff, size: 1.4, sizeAttenuation: false, fog: false, transparent: true, opacity: 0.8 }));
}

function city(glowTex) {
  const grp = new THREE.Group();
  const rnd = mulberry32(21);
  // Buildings
  const n = 700;
  const winTex = windowsTexture();
  winTex.wrapS = winTex.wrapT = THREE.RepeatWrapping;
  const mat = new THREE.MeshLambertMaterial({ color: 0x1a2029, emissive: 0xffffff, emissiveMap: winTex, emissiveIntensity: 0.85 });
  const box = new THREE.BoxGeometry(1, 1, 1).translate(0, 0.5, 0);
  const mesh = new THREE.InstancedMesh(box, mat, n);
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);
  for (let i = 0; i < n; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 240 + Math.pow(rnd(), 0.9) * 650;
    const h = 6 + Math.pow(rnd(), 2.4) * 70 * (r > 420 ? 1.2 : 0.6);
    const w = 10 + rnd() * 22;
    const d = 10 + rnd() * 22;
    q.setFromAxisAngle(up, rnd() * Math.PI);
    m.compose(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r * 0.85), q, new THREE.Vector3(w, h, d));
    mesh.setMatrixAt(i, m);
  }
  grp.add(mesh);

  // Trees around the plaza
  const trees = new THREE.InstancedMesh(new THREE.ConeGeometry(2.2, 6, 7).translate(0, 3, 0), new THREE.MeshLambertMaterial({ color: 0x10261a }), 260);
  for (let i = 0; i < 260; i++) {
    const a = rnd() * Math.PI * 2;
    const r = 150 + rnd() * 60;
    const s = 0.7 + rnd() * 0.7;
    m.compose(new THREE.Vector3(Math.cos(a) * r, 0, Math.sin(a) * r * 0.8), q.identity(), new THREE.Vector3(s, s, s));
    trees.setMatrixAt(i, m);
  }
  grp.add(trees);

  // Street lights along ring roads and avenues
  const lamps = [];
  for (const [rx, rz] of [[135, 108], [228, 185]]) {
    const steps = Math.round((2 * Math.PI * Math.max(rx, rz)) / 14);
    for (let k = 0; k < steps; k++) { const a = (k / steps) * Math.PI * 2; lamps.push(Math.cos(a) * rx, 7, Math.sin(a) * rz); }
  }
  for (let k = 0; k < 8; k++) {
    const a = (k / 8) * Math.PI * 2 + 0.2;
    for (let r = 240; r < 800; r += 16) lamps.push(Math.cos(a) * r, 7, Math.sin(a) * r * 0.85);
  }
  const lg = new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lamps, 3));
  grp.add(new THREE.Points(lg, new THREE.PointsMaterial({ map: glowTex, color: hdr(1.4, 0.95, 0.5), size: 3.5, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending })));
  return grp;
}

function instancedAlong(geo, mat, count, place) {
  const mesh = new THREE.InstancedMesh(geo, mat, count);
  const dummy = new THREE.Object3D();
  for (let i = 0; i < count; i++) {
    place(dummy, i / count, i);
    dummy.updateMatrix();
    mesh.setMatrixAt(i, dummy.matrix);
  }
  return mesh;
}

/* ------------------------------------------------------------------ */
/* Environment (everything except seats and crowd)                     */
/* ------------------------------------------------------------------ */
export function buildEnvironment(renderer, tiers) {
  const group = new THREE.Group();
  const animated = [];
  const glowTex = glowTexture();
  const p = {};

  group.add(skyDome(), stars());

  // Ground: plaza around the stadium, darker land beyond
  const land = new THREE.Mesh(new THREE.CircleGeometry(1700, 64), new THREE.MeshLambertMaterial({ color: 0x080b10 }));
  land.rotation.x = -Math.PI / 2; land.position.y = -0.2;
  const plaza = new THREE.Mesh(new THREE.CircleGeometry(160, 64), new THREE.MeshLambertMaterial({ color: 0x1a1f27 }));
  plaza.rotation.x = -Math.PI / 2; plaza.position.y = -0.1; plaza.scale.set(1.15, 1, 1);
  group.add(land, plaza);

  // Pitch and surrounds
  const surround = new THREE.Mesh(new THREE.PlaneGeometry(150, 110), new THREE.MeshLambertMaterial({ color: 0x1e3a24 }));
  surround.rotation.x = -Math.PI / 2; surround.position.y = -0.05;
  group.add(surround);
  const ptex = pitchTexture(renderer);
  const pitch = new THREE.Mesh(
    new THREE.PlaneGeometry(120, 80),
    new THREE.MeshLambertMaterial({ map: ptex, emissive: 0xffffff, emissiveMap: ptex, emissiveIntensity: 0.28,
      polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 }),
  );
  pitch.rotation.x = -Math.PI / 2; pitch.position.y = 0.05;
  group.add(pitch, goal(-PITCH.halfX), goal(PITCH.halfX), cornerFlags(), dugouts());

  // Synthetic track between boards and stand
  group.add(new THREE.Mesh(sweep([[5.2, 0.02], [9, 0.02]], { steps: 200 }), new THREE.MeshLambertMaterial({ color: 0x1b2b22, side: THREE.DoubleSide })));

  // LED advertising boards round the pitch (scrolling)
  const bTex = boardTexture();
  const boards = new THREE.Mesh(sweep([[5, 0], [5, 0.95]], { steps: 320, uRepeat: 12 }),
    new THREE.MeshBasicMaterial({ map: bTex, side: THREE.DoubleSide, color: hdr(0.95, 0.95, 0.95) }));
  group.add(boards);
  animated.push((dt) => { bTex.offset.x = (bTex.offset.x + dt * 0.035) % 1; });

  // Concrete stands
  const concrete = new THREE.MeshLambertMaterial({ color: 0x3a434d, side: THREE.DoubleSide });
  const t1 = tiers.find((t) => t.tier === 1);
  const t2 = tiers.find((t) => t.tier === 2);
  const s1 = TIER_SHAPE[1], s2 = TIER_SHAPE[2];
  group.add(new THREE.Mesh(sweep(standProfile(s1, t1.rows, false), { steps: 360 }), concrete));
  group.add(new THREE.Mesh(sweep(standProfile(s2, t2.rows, true), { steps: 360 }), concrete));
  // Lower-tier front wall painted dark
  group.add(new THREE.Mesh(sweep([[s1.offset - 0.02, 0], [s1.offset - 0.02, s1.base + 0.05]], { steps: 240 }),
    new THREE.MeshLambertMaterial({ color: 0x0f1a2e, side: THREE.DoubleSide })));

  const t1Back = s1.offset + t1.rows * s1.depth + 0.4;
  const t2Back = s2.offset + t2.rows * s2.depth + 0.4;
  const t2Top = s2.base + (t2.rows - 1) * s2.rise + 1.1;
  const concourseY = s1.base + (t1.rows - 1) * s1.rise + 0.6;
  const fasciaBottom = s2.base - 1.6;

  // Concourse + hospitality boxes between the tiers
  group.add(new THREE.Mesh(sweep([[t1Back, concourseY], [s2.offset + 0.8, concourseY]]), concrete));
  const boxTex = boxesTexture();
  group.add(new THREE.Mesh(sweep([[s2.offset + 0.6, concourseY], [s2.offset + 0.6, fasciaBottom]], { steps: 300, uRepeat: 40 }),
    new THREE.MeshBasicMaterial({ map: boxTex, side: THREE.DoubleSide })));

  // LED ribbon on the upper-tier fascia (scrolling the other way)
  const fTex = fasciaTexture();
  group.add(new THREE.Mesh(sweep([[s2.offset - 0.05, fasciaBottom], [s2.offset - 0.05, s2.base]], { steps: 360, uRepeat: 10 }),
    new THREE.MeshBasicMaterial({ map: fTex, side: THREE.DoubleSide, color: hdr(1.25, 1.25, 1.25) })));
  animated.push((dt) => { fTex.offset.x = (fTex.offset.x - dt * 0.012 + 1) % 1; });

  // Glass balustrade along the front of the upper tier
  group.add(new THREE.Mesh(sweep([[s2.offset - 0.1, s2.base], [s2.offset - 0.1, s2.base + 1.0]], { steps: 240 }),
    new THREE.MeshLambertMaterial({ color: 0xa8d4ee, transparent: true, opacity: 0.18, side: THREE.DoubleSide, depthWrite: false })));

  // Outer facade: dark wall, vertical fins, glowing bands
  const facadeD = t2Back + 0.5;
  const roofBackY = t2Top + 2.6;
  group.add(new THREE.Mesh(sweep([[facadeD, 0], [facadeD, roofBackY]]), new THREE.MeshLambertMaterial({ color: 0x121922, side: THREE.DoubleSide })));
  const finMat = new THREE.MeshLambertMaterial({ color: 0x8b98a6 });
  group.add(instancedAlong(new THREE.BoxGeometry(0.35, roofBackY + 0.6, 1.3).translate(0, (roofBackY + 0.6) / 2, 0), finMat, 240, (o, f) => {
    ring(facadeD + 0.9).at(f, p);
    o.position.set(p.x, 0, p.z);
    o.rotation.y = Math.atan2(p.nx, p.nz);
  }));
  for (const [y, c] of [[3.2, hdr(2.4, 1.1, 0.3)], [roofBackY - 1.0, hdr(0.6, 1.6, 1.5)]]) {
    group.add(new THREE.Mesh(sweep([[facadeD + 0.15, y], [facadeD + 0.15, y + 0.4]]), new THREE.MeshBasicMaterial({ color: c, side: THREE.DoubleSide })));
  }

  // Roof: translucent cantilever panels over steel trusses, floodlights on the inner ring
  const roofInD = 17.5;
  const roofInY = roofBackY + 5.0;
  group.add(new THREE.Mesh(sweep([[facadeD + 1.0, roofBackY], [roofInD, roofInY]], { steps: 300 }),
    new THREE.MeshStandardMaterial({ color: 0xc9d6e2, metalness: 0.2, roughness: 0.6, transparent: true, opacity: 0.26, side: THREE.DoubleSide, depthWrite: false })));
  const steel = new THREE.MeshStandardMaterial({ color: 0x3f4852, metalness: 0.6, roughness: 0.5 });
  const outer = {}, inner = {};
  group.add(instancedAlong(new THREE.BoxGeometry(0.2, 0.7, 1), steel, 96, (o, f) => {
    ring(facadeD + 1.0).at(f, outer);
    ring(roofInD).at(f, inner);
    const a = new THREE.Vector3(outer.x, roofBackY, outer.z);
    const b = new THREE.Vector3(inner.x, roofInY, inner.z);
    o.position.copy(a).add(b).multiplyScalar(0.5);
    o.scale.set(1, 1, a.distanceTo(b));
    o.lookAt(b);
  }));
  group.add(new THREE.Mesh(sweep([[roofInD, roofInY - 0.9], [roofInD, roofInY + 0.4], [roofInD + 1.2, roofInY + 0.4], [roofInD + 1.2, roofInY - 0.9]], { steps: 300 }),
    new THREE.MeshStandardMaterial({ color: 0x3a434d, metalness: 0.5, roughness: 0.5, side: THREE.DoubleSide })));
  // Columns holding up the roof at the back
  group.add(instancedAlong(new THREE.CylinderGeometry(0.35, 0.45, roofBackY, 8).translate(0, roofBackY / 2, 0), steel, 48, (o, f) => {
    ring(facadeD + 1.6).at(f + 0.5 / 48, p);
    o.position.set(p.x, 0, p.z);
  }));

  // Floodlights: bright fixtures + soft glow halos
  const nLights = 180;
  const fixtures = instancedAlong(new THREE.BoxGeometry(1.1, 0.45, 0.35), new THREE.MeshBasicMaterial({ color: hdr(4.5, 4.3, 4.0) }), nLights, (o, f) => {
    ring(roofInD + 0.2).at(f, p);
    o.position.set(p.x, roofInY - 1.2, p.z);
    o.rotation.y = Math.atan2(p.nx, p.nz);
    o.rotateX(-0.5);
  });
  group.add(fixtures);
  const halo = [];
  for (let i = 0; i < nLights; i++) { ring(roofInD - 0.3).at(i / nLights, p); halo.push(p.x, roofInY - 1.4, p.z); }
  group.add(new THREE.Points(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(halo, 3)),
    new THREE.PointsMaterial({ map: glowTex, color: hdr(1.1, 1.05, 0.98), size: 8, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, opacity: 0.85 })));

  // Big screens in two corners
  const sTex = screenTexture();
  const roofYAt = (d) => roofBackY + ((facadeD + 1.0 - d) / (facadeD + 1.0 - roofInD)) * (roofInY - roofBackY);
  for (const f of [0.125, 0.625]) {
    const dS = 21;
    ring(dS).at(f, p); // hung under the roof in two corners
    const y = roofYAt(dS) - 4.6;
    const scr = new THREE.Group();
    const frame = new THREE.Mesh(new THREE.BoxGeometry(17, 7.8, 0.6), new THREE.MeshLambertMaterial({ color: 0x0c1016 }));
    const face = new THREE.Mesh(new THREE.PlaneGeometry(16, 7), new THREE.MeshBasicMaterial({ map: sTex, color: hdr(1.25, 1.25, 1.25) }));
    face.position.z = 0.31;
    scr.add(frame, face);
    scr.position.set(p.x, y, p.z);
    scr.lookAt(0, y - 8, 0);
    group.add(scr);
  }

  group.add(city(glowTex));

  return {
    group,
    update(dt) { for (const fn of animated) fn(dt); },
  };
}

/* ------------------------------------------------------------------ */
/* Seats                                                               */
/* ------------------------------------------------------------------ */
export function createSeatGeometry() {
  const pan = new THREE.BoxGeometry(0.46, 0.07, 0.42).translate(0, 0.44, 0.03);
  const back = new THREE.BoxGeometry(0.46, 0.46, 0.06).rotateX(-0.12).translate(0, 0.7, -0.19);
  return mergeGeometries([pan, back]);
}

// One InstancedMesh per section, so a single section can be recoloured or raycast cheaply.
export function buildSeats(sections, seatGeo, material) {
  const group = new THREE.Group();
  const m = new THREE.Matrix4();
  const q = new THREE.Quaternion();
  const pos = new THREE.Vector3();
  const scl = new THREE.Vector3(1, 1, 1);
  const up = new THREE.Vector3(0, 1, 0);
  const p = {};
  for (const s of sections) {
    const shape = TIER_SHAPE[s.tier];
    const span = 1 / s.tierDef.sections;
    const f0 = (s.index - 0.5) * span;
    const gap = span * 0.06; // aisle stairs between sections
    const mesh = new THREE.InstancedMesh(seatGeo, material, s.total);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(s.total * 3), 3);
    const seatInfo = [];
    let idx = 0;
    s.rowSeats.forEach((n, r) => {
      const d = shape.offset + r * shape.depth + shape.depth * 0.55;
      const y = shape.base + r * shape.rise;
      const R = ring(d);
      for (let j = 0; j < n; j++) {
        const f = f0 + gap + ((j + 0.5) / n) * (span - 2 * gap);
        R.at(f, p);
        pos.set(p.x, y, p.z);
        q.setFromAxisAngle(up, Math.atan2(-p.nx, -p.nz));
        m.compose(pos, q, scl);
        mesh.setMatrixAt(idx, m);
        seatInfo.push({ x: p.x, y, z: p.z, nx: p.nx, nz: p.nz });
        idx++;
      }
    });
    mesh.computeBoundingSphere();
    mesh.userData.section = s;
    s.mesh = mesh;
    s.seatInfo = seatInfo;
    group.add(mesh);
  }
  return group;
}

// Invisible surfaces over each section, used for hover/click and as a highlight overlay.
export function buildSectionHits(sections) {
  const group = new THREE.Group();
  for (const s of sections) {
    const shape = TIER_SHAPE[s.tier];
    const rows = s.tierDef.rows;
    const span = 1 / s.tierDef.sections;
    const gap = span * 0.03;
    const f0 = (s.index - 0.5) * span + gap;
    const geo = sweep(
      [[shape.offset, shape.base + 1.2], [shape.offset + rows * shape.depth, shape.base + (rows - 1) * shape.rise + 1.2]],
      { from: f0, to: f0 + span - 2 * gap, steps: 12 },
    );
    const mat = new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0, depthWrite: false, side: THREE.DoubleSide });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.renderOrder = 2;
    mesh.userData.section = s;
    s.hit = mesh;
    group.add(mesh);
  }
  return group;
}

export function sectionFrame(s) {
  const shape = TIER_SHAPE[s.tier];
  const rows = s.tierDef.rows;
  const fc = s.index / s.tierDef.sections;
  const p = ring(shape.offset + rows * shape.depth * 0.5).at(fc, {});
  return {
    center: new THREE.Vector3(p.x, shape.base + (rows - 1) * shape.rise * 0.5, p.z),
    normal: new THREE.Vector3(p.nx, 0, p.nz),
  };
}
