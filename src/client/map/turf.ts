import * as THREE from "three";
import { SIZE } from "../../engine/rules.ts";
import { COVER_UV, LAND_UV, TURF, patch, type landTextures } from "./glsl.ts";
import { GRID, type Land } from "./land.ts";

/** The carpet is cut like a cake, so that nothing is drawn behind the back. The cells right underfoot belong to no slice. */
const SLICES = 10, CORE = 10;
/** Cells of a carpet that stays under the eye, by slice: place in the grid, nearest first, so that fewer drawn means a smaller carpet. */
function cells(reach: number, from: number): Float32Array[] {
  const at: [number, number][][] = Array.from({ length: SLICES + 1 }, () => []), n = Math.ceil(reach);
  for (let y = -n; y <= n; y++) for (let x = -n; x <= n; x++) { const d = Math.hypot(x, y); if (d <= reach && d >= from - 3) at[d < CORE ? SLICES : Math.floor(((Math.atan2(x, y) / 6.28319 + 1) % 1) * SLICES) % SLICES].push([x, y]); }
  return at.map((q) => new Float32Array(q.sort((a, b) => a[0] ** 2 + a[1] ** 2 - b[0] ** 2 - b[1] ** 2).flat()));
}
/** Blades standing around one spot: each a strip that narrows to a tip. */
export function tuft(blades: number, joints: number): THREE.BufferGeometry {
  const pos: number[] = [], own: number[] = [], idx: number[] = [], r = (i: number, k: number) => { const v = Math.sin(i * 127.1 + k * 311.7) * 43758.5453; return v - Math.floor(v); };
  for (let b = 0; b < blades; b++) {
    const base = pos.length / 3, me = [r(b, 1), r(b, 2), r(b, 3)];
    for (let j = 0; j <= joints; j++) { const h = j / joints; if (j === joints) { pos.push(0, h, 0); own.push(...me); } else { pos.push(-1, h, 0, 1, h, 0); own.push(...me, ...me); } if (j) { const p = base + (j - 1) * 2, q = base + j * 2; if (j === joints) idx.push(p, p + 1, q); else idx.push(p, p + 1, q, p + 1, q + 1, q); } }
  }
  const g = new THREE.BufferGeometry(); g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute("normal", new THREE.Float32BufferAttribute(pos.map((_, i) => (i % 3 === 1 ? 1 : 0)), 3)); g.setAttribute("aOwn", new THREE.Float32BufferAttribute(own, 3)); g.setIndex(idx); return g;
}

const COMMON_V = /* glsl */ `
  attribute vec2 iCell; attribute vec3 aOwn; uniform float uCell, uReach, uFrom, uPixel; uniform highp sampler2D uHigh; uniform sampler2D uSurface, uCover; varying vec3 vTone; varying float vTip;
  vec4 lot(vec2 c) { c = mod(c, 1021.0); vec4 q = fract(vec4(c.xyxy) * vec4(0.1031, 0.1030, 0.0973, 0.1099)); q += dot(q, q.wzxy + 33.33); return fract((q.xxyz + q.yzzw) * q.zywx); }
  ${TURF}`;

const GRASS = {
  key: "blade", vPars: COMMON_V,
  vNormal: /* glsl */ `
    vec2 cell = floor(uEye.xz / uCell + 0.5) + iCell; vec4 L = lot(cell + aOwn.xy * 61.0), M = lot(cell); vec2 p = (cell + (L.xy - 0.5) * 1.7) * uCell;
    float away = distance(p, uEye.xz); vec2 hv = ${LAND_UV}; float ground = texture2D(uHigh, hv).r; vec4 sf = texture2D(uSurface, hv); vec2 nn = sf.xy * 2.0 - 1.0; vec3 up = vec3(nn.x, sqrt(max(0.02, 1.0 - dot(nn, nn))), nn.y);
    float nA = n1(p * 0.031), nB = n1(p * 0.13 + 0.3), nC = n1(p * 0.61), nD = n1(p * 2.3); vec2 w1 = vec2(nB - 0.5, n1(p * 0.13 + 0.71) - 0.5) * 3.6 + vec2(nC - 0.5, nD - 0.5) * 0.9; vec4 cov; { vec2 q = p; { vec2 p = q + w1; cov = texture2D(uCover, ${COVER_UV}); } } vec4 til = tilesAt(clamp(p + w1 * 0.28, 0.0, ${SIZE.toFixed(1)}));
    // Grass keeps off rock, roads, shores and trodden ground, and stands thin under trees.
    float bald = smoothstep(0.13, 0.3, 1.0 - up.y + (nC - 0.5) * 0.24 + (nB - 0.5) * 0.16) + smoothstep(0.30, 0.52, til.g + (nC - 0.5) * 0.4) + smoothstep(0.16, 0.42, til.r + (nC - 0.5) * 0.18) + smoothstep(0.26, 0.10, ground + (nC - 0.5) * 0.16) + smoothstep(0.3, 0.6, cov.b) + smoothstep(0.3, 0.6, cov.a) + cov.r * 0.62;
    float grows = step(M.w * 0.85 + L.z * 0.15, 1.0 - clamp(bald, 0.0, 1.0)), hay = smoothstep(0.35, 0.72, cov.g);
    float tall = (0.021 + 0.034 * smoothstep(0.25, 0.75, n1(p * 0.83)) + 0.016 * L.w) * (1.0 + hay * 0.9) * (1.0 - 0.45 * clamp(bald, 0.0, 1.0)) * mix(1.0, 0.62, uSnow) * grows * uNear * smoothstep(uReach, uReach * 0.62, away) * smoothstep(uFrom, uFrom + 0.5 * max(uFrom, 0.001), away + 0.0001);
    float yaw = L.x * 6.2832 + aOwn.z * 6.2832, lean = 0.35 + 0.85 * L.y, h = position.y; vec2 dir = vec2(cos(yaw), sin(yaw));
    float gust = n1(p * 0.045 + vec2(uTime * 0.05, uTime * 0.02)) - 0.36, wave = (gust * 2.6 + sin(uTime * 2.1 + p.x * 9.0 + L.z * 6.0) * 0.22) * uWind; vec2 bend = dir * lean * 0.75 + vec2(1.0, 0.25) * wave * 0.8;
    vec3 spine = vec3(bend.x * h * h, h * (1.0 - 0.22 * lean * h), bend.y * h * h) * tall; float wide = max((0.0021 + 0.0016 * L.w) * (1.0 + uCell * 5.0), away * uPixel * 0.8) * step(0.0001, tall);
    objectNormal = normalize(up * 1.5 + vec3(bend.x, 0.35, bend.y) * h + vec3(-dir.y, 0.0, dir.x) * position.x * 0.55);`,
  vMain: /* glsl */ `transformed = vec3(p.x, ground - 0.002, p.y) + spine + vec3(-dir.y, 0.0, dir.x) * position.x * wide * (1.0 - h * h * 0.75); vTip = h; vTone = turfAt(p, ground, cov, nA, nB, nC, nD) * (0.72 + L.z * 0.5) * mix(vec3(1.0), vec3(1.35, 1.12, 0.62), step(0.88, L.w)); if (uSnow > 0.01) vTone = mix(vTone, vec3(0.42, 0.36, 0.24), smoothstep(0.2, 0.8, uSnow) * 0.7);`,
  fPars: "varying vec3 vTone; varying float vTip;",
  fColor: "diffuseColor.rgb = vTone * mix(0.46, 1.34, vTip) * (1.0 - uRain * 0.28);",
  fNormal: "normal = normalize(vNormal);",
  fLight: "{ vec3 lv = normalize(uEye - vWp); outgoingLight += diffuseColor.rgb * uSunCol * (pow(max(dot(-lv, uSun), 0.0), 3.0) * 0.75 + 0.05) * sunny * vTip * smoothstep(0.0, 0.2, length(reflectedLight.directDiffuse)); }",
};
/** Loose stones, on bare ground more than in the grass. */
const STONE = {
  key: "pebble", vPars: COMMON_V + "varying vec3 vOwn;",
  vNormal: /* glsl */ `
    vec2 cell = floor(uEye.xz / uCell + 0.5) + iCell; vec4 L = lot(cell); vec2 p = (cell + L.xy) * uCell; float away = distance(p, uEye.xz); vec2 hv = ${LAND_UV}; float ground = texture2D(uHigh, hv).r; vec4 til = tilesAt(p);
    vec4 cov = texture2D(uCover, ${COVER_UV}); float bare_ = max(max(til.g, til.r * 0.25), max(cov.b, cov.a)), size = (0.0035 + 0.0125 * L.w * L.w * L.w) * (1.0 + 0.9 * max(cov.b, cov.a)) * step(L.z, 0.10 + 0.55 * bare_) * step(0.03, ground) * uNear * smoothstep(uReach, uReach * 0.7, away) * step(uFrom, away);
    float a = L.x * 6.2832, ca = cos(a), sa = sin(a); mat3 turn = mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca); objectNormal = turn * normal; vec4 K = lot(cell + 7.0);`,
  vMain: "transformed = vec3(p.x, ground, p.y) + turn * (position * vec3(1.0 + L.y * 0.6, 0.62 + K.x * 0.3, 1.0)) * size; vTone = mix(vec3(0.115, 0.10, 0.084), vec3(0.25, 0.222, 0.185), K.y); vTip = position.y; vOwn = position;",
  fPars: "varying vec3 vTone, vOwn; varying float vTip;",
  fColor: "diffuseColor.rgb = vTone * (0.55 + n1(vOwn.xz * 0.6 + vOwn.y * 0.4 + vTone.xy * 3.0) * 0.9) * smoothstep(-0.9, 0.5, vTip) * (1.0 - uRain * 0.3); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.61, 0.70), smoothstep(0.3, 0.8, vTip) * smoothstep(0.35, 0.8, uSnow));",
};

/** Real blades of grass and loose stones around an eye close to the ground. Farther off, the painted turf takes over in the same colors. */
export class Turf {
  readonly group = new THREE.Group();
  private high: THREE.DataTexture; private layers: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; all: Float32Array; slice: number; u: Record<string, { value: unknown }>; reach: number; grass: boolean }[] = [];
  constructor(l: Land, tex: ReturnType<typeof landTextures>) {
    const half = new Uint16Array(l.height.length); for (let i = 0; i < half.length; i++) half[i] = THREE.DataUtils.toHalfFloat(l.height[i]);
    this.high = new THREE.DataTexture(half, GRID, GRID, THREE.RedFormat, THREE.HalfFloatType); this.high.magFilter = this.high.minFilter = THREE.LinearFilter; this.high.unpackAlignment = 2; this.high.needsUpdate = true;
    const lay = (shape: THREE.BufferGeometry, cell: number, reach: number, from: number, p: typeof GRASS | typeof STONE) => {
      const u = { uCell: { value: cell }, uReach: { value: reach }, uFrom: { value: from }, uPixel: { value: 0.001 }, uHigh: { value: this.high }, uSurface: { value: tex.surface }, uCover: { value: tex.cover } };
      const mat = patch(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }), { ...p, uniforms: u });
      cells(reach / cell, from / cell).forEach((spots, slice) => { if (!spots.length) return;
      const geo = new THREE.InstancedBufferGeometry(); geo.index = shape.index; for (const k in shape.attributes) geo.setAttribute(k, shape.attributes[k]); if (!geo.attributes.aOwn) geo.setAttribute("aOwn", new THREE.Float32BufferAttribute(new Float32Array(shape.attributes.position.count * 3), 3));
      geo.setAttribute("iCell", new THREE.InstancedBufferAttribute(spots, 2)); geo.instanceCount = spots.length / 2;
      const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.visible = false;
      this.group.add(mesh); this.layers.push({ mesh, geo, all: spots, slice, u, reach, grass: p === GRASS }); });
    };
    lay(tuft(7, 3), 0.036, 2.3, 0, GRASS); lay(tuft(6, 2), 0.1, 8.5, 1.1, GRASS);
    const pebble = (fine: number) => { const stone = new THREE.IcosahedronGeometry(1, fine); for (let i = 0, p = stone.attributes.position; i < p.count; i++) { const v = new THREE.Vector3().fromBufferAttribute(p, i), k = 1 + 0.2 * Math.sin(v.x * 5.1 + v.y * 3.3) * Math.sin(v.z * 4.7 - v.y * 2.1); p.setXYZ(i, v.x * k, v.y * k, v.z * k); } stone.computeVertexNormals(); return stone; };
    lay(pebble(1), 0.075, 1.5, 0, STONE); lay(pebble(0), 0.075, 4.2, 1.5, STONE);
  }
  /** `near` is how far the eye has come down, `lush` how much the machine can carry. */
  aim(cam: THREE.PerspectiveCamera, focal: number, near: number, lush: number) {
    if (near <= 0.02) { for (const l of this.layers) l.mesh.visible = false; return; }
    // The corners of the picture say how far round the ground is in view; looking down at the feet, all of it is.
    const way = (x: number, y: number) => this.v.set(x, y, 0.5).unproject(cam).sub(cam.position), mid = way(0, 0), yaw = Math.atan2(mid.x, mid.z), foot = way(0, -1); let half = 0;
    if (foot.x * Math.sin(yaw) + foot.z * Math.cos(yaw) <= 0) half = Math.PI; else for (const [x, y] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) { const c = way(x, y), t = Math.atan2(c.x, c.z) - yaw; half = Math.max(half, Math.abs(t - Math.round(t / 6.28319) * 6.28319)); }
    for (const l of this.layers) {
      const t = ((l.slice + 0.5) / SLICES) * 6.28319 - yaw; l.mesh.visible = l.slice === SLICES || Math.abs(t - Math.round(t / 6.28319) * 6.28319) < half + Math.PI / SLICES + 0.22; if (!l.mesh.visible) continue;
      const k = l.grass ? 0.14 + 0.86 * lush : 0.25 + 0.75 * lush, reach = l.reach * Math.sqrt(k), n = reach / (l.u.uCell.value as number); l.u.uReach.value = reach; l.u.uPixel.value = 1 / focal;
      // The cells are sorted by distance, so the first ones within reach are all that are needed.
      let a = 0, b = l.all.length / 2; while (a < b) { const m = (a + b) >> 1; if (Math.hypot(l.all[m * 2], l.all[m * 2 + 1]) <= n) a = m + 1; else b = m; } l.geo.instanceCount = a; if (!a) l.mesh.visible = false;
    }
  }
  private v = new THREE.Vector3();
  dispose() { this.high.dispose(); for (const l of this.layers) { l.geo.dispose(); (l.mesh.material as THREE.Material).dispose(); } }
}
