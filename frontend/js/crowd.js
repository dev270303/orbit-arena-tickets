import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

/*
 * Spectators sitting in sold seats.
 * One low-poly figure (head + torso + legs) is instanced per occupied seat.
 * A small shader tweak colours each part: skin for the head, the shirt colour
 * per person, dark trousers, and makes people bob a little so the crowd feels alive.
 */

export const crowdTime = { value: 0 };

function part(geo, id) {
  const g = geo.index ? geo.toNonIndexed() : geo;
  g.deleteAttribute('uv');
  const n = g.attributes.position.count;
  g.setAttribute('part', new THREE.Float32BufferAttribute(new Float32Array(n).fill(id), 1));
  return g;
}

export function createPersonGeometry() {
  const head = part(new THREE.IcosahedronGeometry(0.115, 0).translate(0, 1.17, -0.07), 0);
  const torso = part(new THREE.BoxGeometry(0.44, 0.52, 0.24).rotateX(-0.08).translate(0, 0.78, -0.1), 1);
  const legs = part(new THREE.BoxGeometry(0.38, 0.14, 0.42).translate(0, 0.54, 0.12), 2);
  return mergeGeometries([head, torso, legs]);
}

export function createCrowdMaterial() {
  const mat = new THREE.MeshLambertMaterial({ color: 0xffffff });
  mat.onBeforeCompile = (shader) => {
    shader.uniforms.uTime = crowdTime;
    shader.vertexShader = 'attribute float part;\nattribute vec3 aSkin;\nuniform float uTime;\n' + shader.vertexShader
      .replace('#include <begin_vertex>', `
        vec3 transformed = vec3(position);
        float seed = fract(aSkin.r * 13.7 + aSkin.g * 71.3 + instanceColor.b * 5.1 + instanceColor.r * 3.3);
        float bob = max(0.0, sin(uTime * (1.2 + seed) + seed * 40.0));
        transformed.y += bob * bob * 0.04 * step(part, 1.5);
      `)
      .replace('#include <color_vertex>', `
        vColor = vec3(1.0);
        if (part < 0.5) vColor = aSkin;
        else if (part < 1.5) vColor = instanceColor;
        else vColor = vec3(0.035, 0.04, 0.055);
      `);
  };
  mat.customProgramCacheKey = () => 'crowd-v1';
  return mat;
}

function mulberry32(a) {
  return function () {
    a |= 0; a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const srgb = (hex) => new THREE.Color(hex); // hex colours are converted to linear automatically
const HOME = [srgb(0xff6a10), srgb(0xff8a2a), srgb(0xf2f2f2), srgb(0x14213d)];
const AWAY = [srgb(0x1f9d55), srgb(0x2fbf6a), srgb(0xe8f5e9)];
const NEUTRAL = [srgb(0x111111), srgb(0x2b2b2b), srgb(0x5b6470), srgb(0x1f3b73), srgb(0x7a1f2b), srgb(0xd9c36a), srgb(0x9aa3ad), srgb(0x3d2b1f)];
const SKIN_LIGHT = srgb(0xe8b896);
const SKIN_DARK = srgb(0x5a3a26);

// Away fans sit behind the -x goal (lower-tier sections around index 12).
const isAwayEnd = (s) => s.tier === 1 && s.index >= 11 && s.index <= 13;

export function buildCrowd(sections, geo, mat) {
  const group = new THREE.Group();
  for (const s of sections) {
    const rnd = mulberry32(1000 + s.tier * 100 + s.index);
    const shirt = new Float32Array(s.total * 3);
    const skin = new Float32Array(s.total * 3);
    const jitter = new Float32Array(s.total * 2);
    const c = new THREE.Color();
    for (let i = 0; i < s.total; i++) {
      const r = rnd();
      const away = isAwayEnd(s) ? 0.72 : 0.06;
      const palette = r < away ? AWAY : r < away + 0.5 ? HOME : NEUTRAL;
      c.copy(palette[Math.floor(rnd() * palette.length)]).multiplyScalar(0.8 + rnd() * 0.3);
      c.toArray(shirt, i * 3);
      c.copy(SKIN_LIGHT).lerp(SKIN_DARK, Math.pow(rnd(), 0.8));
      c.toArray(skin, i * 3);
      jitter[i * 2] = (rnd() - 0.5) * 0.5; // small turn of the body
      jitter[i * 2 + 1] = 0.9 + rnd() * 0.2; // height variation
    }
    const mesh = new THREE.InstancedMesh(geo, mat, s.total);
    mesh.instanceColor = new THREE.InstancedBufferAttribute(new Float32Array(s.total * 3), 3);
    mesh.geometry = geo.clone(); // each section needs its own per-instance skin attribute
    mesh.geometry.setAttribute('aSkin', new THREE.InstancedBufferAttribute(new Float32Array(s.total * 3), 3));
    mesh.count = 0;
    mesh.frustumCulled = false;
    s.crowd = { mesh, shirt, skin, jitter };
    group.add(mesh);
  }
  return group;
}

const mSeat = new THREE.Matrix4();
const mLocal = new THREE.Matrix4();
const qLocal = new THREE.Quaternion();
const yAxis = new THREE.Vector3(0, 1, 0);
const vZero = new THREE.Vector3();
const vScale = new THREE.Vector3();

// occupied(i) -> true if seat i should have a person in it.
export function updateCrowd(s, occupied) {
  const { mesh, shirt, skin, jitter } = s.crowd;
  const col = mesh.instanceColor.array;
  const sk = mesh.geometry.attributes.aSkin.array;
  let k = 0;
  for (let i = 0; i < s.total; i++) {
    if (!occupied(i)) continue;
    s.mesh.getMatrixAt(i, mSeat);
    qLocal.setFromAxisAngle(yAxis, jitter[i * 2]);
    vScale.set(1, jitter[i * 2 + 1], 1);
    mLocal.compose(vZero, qLocal, vScale);
    mesh.setMatrixAt(k, mSeat.multiply(mLocal));
    col[k * 3] = shirt[i * 3]; col[k * 3 + 1] = shirt[i * 3 + 1]; col[k * 3 + 2] = shirt[i * 3 + 2];
    sk[k * 3] = skin[i * 3]; sk[k * 3 + 1] = skin[i * 3 + 1]; sk[k * 3 + 2] = skin[i * 3 + 2];
    k++;
  }
  mesh.count = k;
  mesh.instanceMatrix.needsUpdate = true;
  mesh.instanceColor.needsUpdate = true;
  mesh.geometry.attributes.aSkin.needsUpdate = true;
}
