import * as THREE from "three";
import { patch } from "./glsl.ts";
import { FIELD, YARD } from "./kit.ts";
import { tuft } from "./turf.ts";

/** Closer than this, in tiles, a field is drawn stalk by stalk. */
const NEAR = 8.5, PLOTS = 3;

/** Where the clumps of one field stand, in tiles from its middle: in rows, clear of the house and the barn, in no order, so that fewer drawn means thinner grain. */
export function clumps(): Float32Array {
  const at: [number, number, number, number][] = [], rnd = (n: number) => { const v = Math.sin(n * 127.1 + 3.7) * 43758.5453; return v - Math.floor(v); };
  for (let r = 0, z = -0.9 * FIELD; z < 0.88 * FIELD; r++, z += 0.074) for (let i = 0, x = -0.92 * FIELD; x < 0.92 * FIELD; i++, x += 0.034) {
    const k = r * 191 + i, X = x + (rnd(k) - 0.5) * 0.03, Z = z + (rnd(k + 0.3) - 0.5) * 0.034;
    if (X > 0.1 * FIELD && Z > 0) continue;
    if (YARD.some(([a, b, w, d]) => Math.abs(X - a) < w + 0.05 && Math.abs(Z - b) < d + 0.05)) continue;
    at.push([X, Z, rnd(k + 0.6), rnd(k + 0.9)]);
  }
  return new Float32Array(at.sort((a, b) => a[3] - b[3]).flat());
}

const WHEAT = {
  key: "wheat",
  vPars: /* glsl */ `attribute vec4 iClump; attribute vec3 aOwn; uniform vec4 uPlot; uniform float uPixel, uThin; varying vec3 vTone; varying float vTip; varying vec3 vEar;`,
  vNormal: /* glsl */ `
    vec3 L = fract(aOwn * 7.31 + iClump.zwz * vec3(3.1, 5.7, 11.3)); vec2 p = uPlot.xz + iClump.xy + (L.xy - 0.5) * 0.05; float away = distance(p, uEye.xz), h = position.y, leaf = step(0.72, L.z), yaw = (L.x + L.y * 3.0 + iClump.z) * 6.2832; vec2 dir = vec2(cos(yaw), sin(yaw));
    float tall = (0.165 + 0.05 * n1(p * 1.7) + 0.035 * L.y) * mix(1.0, 0.62, leaf) * uPlot.w, gust = n1(p * 0.045 + vec2(uTime * 0.05, uTime * 0.02)) - 0.36, wave = (gust * 1.5 + sin(uTime * 1.9 + p.x * 5.0 + p.y * 2.0 + L.x) * 0.16) * uWind;
    vec2 bend = dir * mix(0.16, 0.75, leaf) * (0.4 + L.y) + vec2(1.0, 0.25) * wave * 0.42; float ear = (1.0 - leaf) * smoothstep(0.60, 0.70, h) * (1.0 - 0.85 * smoothstep(0.80, 1.0, h));
    vec3 spine = vec3(bend.x * h * h, h * (1.0 - 0.2 * h * length(bend)), bend.y * h * h) * tall;
    float wide = max((mix(0.0015, 0.0034, leaf) * (1.0 - h * leaf * 0.7) + ear * 0.0024) * uThin, away * uPixel * mix(0.55, 1.1, ear));
    objectNormal = normalize(vec3(bend.x * 0.6, 0.8, bend.y * 0.6) + vec3(-dir.y, 0.0, dir.x) * position.x * 0.8);`,
  vMain: /* glsl */ `transformed = vec3(p.x, uPlot.y, p.y) + spine + vec3(-dir.y, 0.0, dir.x) * position.x * wide; vTip = h; vEar = vec3(position.x, h * tall, ear); float ripe = clamp(0.42 + uAutumn * 0.6 + (n1(p * 0.6) - 0.5) * 0.3, 0.0, 1.0); vTone = mix(mix(vec3(0.115, 0.155, 0.035), vec3(0.34, 0.255, 0.082), ripe * (1.0 - leaf * 0.55) * (0.55 + 0.45 * h)), mix(vec3(0.24, 0.235, 0.062), vec3(0.54, 0.37, 0.115), ripe), ear) * (0.72 + L.x * 0.55) * (0.82 + 0.36 * n1(p * 0.9)); if (uSnow > 0.01) vTone = mix(vTone, vec3(0.36, 0.31, 0.21), smoothstep(0.2, 0.8, uSnow) * 0.7);`,
  fPars: "varying vec3 vTone, vEar; varying float vTip;",
  // Two rows of plump grains on every ear.
  fColor: "float husk = abs(fract(vEar.y * 210.0 + step(0.0, vEar.x) * 0.5) - 0.5) * 2.0, seen = 1.0 - smoothstep(0.2, 0.7, fwidth(vEar.y * 210.0)); diffuseColor.rgb = vTone * mix(1.0, (0.55 + husk * 0.75) * (0.7 + 0.45 * smoothstep(0.0, 0.5, abs(vEar.x))), step(0.35, vEar.z) * seen) * mix(0.16, 1.18, smoothstep(0.0, 0.8, vTip)) * (1.0 - uRain * 0.24);",
  fNormal: "normal = normalize(vNormal);",
  fLight: "{ vec3 lv = normalize(uEye - vWp); outgoingLight += diffuseColor.rgb * uSunCol * (pow(max(dot(-lv, uSun), 0.0), 3.0) * 0.6 + 0.05) * sunny * vTip * smoothstep(0.0, 0.2, length(reflectedLight.directDiffuse)); }",
};

/** Standing wheat, stalk by stalk, in the fields around an eye that is down among people. */
export class Grain {
  readonly group = new THREE.Group();
  private plots: { mesh: THREE.Mesh; geo: THREE.InstancedBufferGeometry; u: Record<string, { value: unknown }> }[] = []; private all: number; private used = 0;
  constructor() {
    const shape = tuft(5, 6), spots = new THREE.InstancedBufferAttribute(clumps(), 4); this.all = spots.count;
    for (let i = 0; i < PLOTS; i++) {
      const geo = new THREE.InstancedBufferGeometry(); geo.index = shape.index; for (const k in shape.attributes) geo.setAttribute(k, shape.attributes[k]); geo.setAttribute("iClump", spots);
      const u = { uPlot: { value: new THREE.Vector4() }, uPixel: { value: 0.001 }, uThin: { value: 1 } }, mesh = new THREE.Mesh(geo, patch(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide }), { ...WHEAT, uniforms: u }));
      mesh.frustumCulled = false; mesh.receiveShadow = true; mesh.matrixAutoUpdate = false; mesh.visible = false; this.group.add(mesh); this.plots.push({ mesh, geo, u });
    }
  }
  start() { this.used = 0; for (const p of this.plots) p.mesh.visible = false; }
  /** Take on one field if it is close and there is room for it; the caller then leaves out its painted grain. */
  add(x: number, base: number, z: number, eye: THREE.Vector3, focal: number, lush: number): boolean {
    if (this.used >= PLOTS || Math.hypot(x - eye.x, base - eye.y, z - eye.z) > NEAR) return false;
    const p = this.plots[this.used++], k = 0.35 + 0.65 * lush; p.mesh.visible = true; p.geo.instanceCount = Math.floor(this.all * k); (p.u.uPlot.value as THREE.Vector4).set(x, base, z, 1); p.u.uPixel.value = 1 / focal; p.u.uThin.value = 1 / Math.sqrt(k); return true;
  }
  dispose() { for (const p of this.plots) { p.geo.dispose(); (p.mesh.material as THREE.Material).dispose(); } }
}
