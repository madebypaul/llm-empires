import * as THREE from "three";
import { SIZE } from "../../engine/rules.ts";
import { GRID, RES, RIM, SPAN, makeNoise, type Land } from "./land.ts";

/** Everything all materials share: light, haze, weather, fog of war. One object, so one update reaches every shader. */
export const shared = {
  uTime: { value: 0 },
  uSun: { value: new THREE.Vector3(0.6, 0.5, 0.3) },
  uSunCol: { value: new THREE.Color(3, 2.4, 1.7) },
  uZenith: { value: new THREE.Color(0.12, 0.25, 0.55) },
  uHorizon: { value: new THREE.Color(0.75, 0.62, 0.5) },
  uHaze: { value: 0.004 },
  uNight: { value: 0 },
  uSnow: { value: 0 },
  uAutumn: { value: 0 },
  uEye: { value: new THREE.Vector3() },
  uNoise: { value: null as THREE.Texture | null },
  uTiles: { value: null as THREE.Texture | null },
  uShroud: { value: 0 },
  uWind: { value: 1 },
  /** 0 dry to 1 pouring; falls as snow in winter. */
  uRain: { value: 0 },
  /** How thick the mist lies on low ground. */
  uMist: { value: 0 },
  /** 1 while the eye is down among people: everything near it gets finer, and grass comes down to its true height. */
  uNear: { value: 0 },
  /** How solid a leaf must be to be drawn at all. */
  uCut: { value: 0.05 },
  /** Whom the eye is with, and how wide to keep the view of them clear of leaves; no width, nobody. */
  uFocus: { value: new THREE.Vector4() },
  /** Where living land ends: x, z and radius; no radius, no blight. */
  uRing: { value: new THREE.Vector3() },
};

/** Common helpers. uTiles, per tile: r road, g trodden earth, b how much is seen (0 unknown, .5 remembered, 1 in sight), a firelight. */
export const COMMON = /* glsl */ `
#ifndef EMPIRES
#define EMPIRES
#define HALF ${(SIZE / 2).toFixed(1)}
#define RIMW ${RIM.toFixed(1)}
uniform float uTime, uHaze, uNight, uSnow, uAutumn, uShroud, uWind, uRain, uMist, uNear, uCut; uniform vec4 uFocus;
uniform vec3 uSun, uSunCol, uZenith, uHorizon, uEye, uRing;
uniform sampler2D uNoise, uTiles;
float n1(vec2 p) { return texture2D(uNoise, p).r; }
// Whether something here hangs between the eye and the person it is with.
bool inTheWay(vec3 p, float ragged) { if (uFocus.w <= 0.0) return false; vec3 way = uFocus.xyz - uEye, off = p - uEye; float t = dot(off, way) / max(dot(way, way), 1e-4); return t < 1.12 && length(off - way * clamp(t, 0.0, 1.0)) < uFocus.w * (0.5 + 0.5 * clamp(t, 0.0, 1.0)) * (0.8 + ragged * 0.4) || t < 0.9 && dot(off, off) < 0.09; }
vec4 tilesAt(vec2 p) { return texture2D(uTiles, p / ${SIZE.toFixed(1)}); }
vec3 skyColor(vec3 d) {
  float h = max(d.y, 0.0), s = max(dot(d, uSun), 0.0);
  vec3 c = mix(uHorizon, uZenith, 1.0 - exp(-h * 4.2));
  c += uSunCol * (pow(s, 6.0) * 0.055 + pow(s, 48.0) * 0.16) * exp(-h * 1.6);
  return c;
}
float cloudShade(vec2 p) {
  float a = n1(p * 0.0042 + vec2(uTime * 0.0011, uTime * 0.0004)), b = n1(p * 0.011 - vec2(uTime * 0.0007, 0.0));
  return 1.0 - 0.42 * smoothstep(0.50 - uRain * 0.3, 0.68 - uRain * 0.2, a * 0.72 + b * 0.28);
}
// Dead land: the color goes out of it, smoke lies on it, and it still smoulders where it is spreading.
vec3 blight(vec3 c, vec3 wp) {
  if (uRing.z <= 0.0) return c;
  float out_ = distance(wp.xz, uRing.xy) - uRing.z;
  if (out_ < -6.0) return c;
  float a = n1(wp.xz * 0.019 + uTime * 0.0011), b = n1(wp.xz * 0.071 - uTime * 0.0023), e = out_ + (a - 0.5) * 7.0 + (b - 0.5) * 3.0;
  float grey = dot(c, vec3(0.3, 0.55, 0.15));
  c = mix(c, mix(vec3(grey), c, 0.10) * vec3(0.52, 0.42, 0.44), smoothstep(-0.6, 2.2, e));
  vec3 smoke = (uHorizon * 0.17 + uZenith * 0.08 + uSunCol * 0.012) * vec3(0.92, 0.74, 0.76);
  c = mix(c, smoke, smoothstep(1.0, 20.0, e) * (0.30 + 0.62 * smoothstep(0.34, 0.66, a * 0.6 + b * 0.4)) * exp(-max(wp.y - 3.0, 0.0) * 0.10));
  float glow = smoothstep(1.5, 0.0, abs(e - 0.4)) * (0.45 + 0.75 * smoothstep(0.42, 0.66, n1(wp.xz * 0.23 + uTime * 0.012)));
  return c + vec3(2.2, 0.52, 0.10) * (glow * glow * (0.55 + 0.9 * uNight) + smoothstep(0.66, 0.78, b) * smoothstep(14.0, 2.0, e) * step(0.0, e) * 0.16);
}
vec3 air(vec3 c, vec3 wp) {
  c = blight(c, wp);
  vec3 v = wp - uEye; float d = length(v); v /= max(d, 1e-3);
  float f = 1.0 - exp(-pow(d * uHaze, 1.6));
  // The world ends in a sea of cloud, with far peaks standing out of it.
  vec2 rim = abs(wp.xz - HALF) - HALF; float out_ = max(rim.x, rim.y) / RIMW;
  if (out_ > 0.02) {
    float bank = n1(wp.xz * 0.006 + uTime * 0.0006) * 0.6 + n1(wp.xz * 0.021 - uTime * 0.0011) * 0.4, k = smoothstep(0.42, 0.95, out_ + (bank - 0.5) * 0.8 - smoothstep(2.0, 9.0, wp.y) * 0.45 * smoothstep(1.3, 0.9, out_)) * (1.0 - smoothstep(9.0, 21.0, wp.y - (bank - 0.5) * 10.0) * smoothstep(1.15, 1.9, out_));
    vec3 top = uSunCol * 0.13 * (0.35 + 1.3 * smoothstep(0.32, 0.68, bank)) + uZenith * 0.42 + uHorizon * 0.34;
    c = mix(c, top, k);
  }
  vec3 fogc = mix(uHorizon, skyColor(normalize(vec3(v.x, max(v.y, 0.02), v.z))), 0.6);
  return mix(c, fogc, clamp(f, 0.0, 0.985));
}
vec3 shroud(vec3 c, vec3 wp) {
  if (uShroud < 0.5) return c;
  vec2 q = wp.xz + (vec2(n1(wp.xz * 0.045), n1(wp.zx * 0.045 + 0.4)) - 0.5) * 3.2;
  vec2 e = smoothstep(vec2(-1.0), vec2(1.5), q) * (1.0 - smoothstep(vec2(${(SIZE - 1.5).toFixed(1)}), vec2(${(SIZE + 1).toFixed(1)}), q));
  float k = tilesAt(clamp(q, 0.5, ${(SIZE - 0.5).toFixed(1)})).b * e.x * e.y;
  float grey = dot(c, vec3(0.3, 0.55, 0.15));
  c = mix(mix(vec3(grey), c, 0.45) * vec3(0.46, 0.52, 0.64), c, smoothstep(0.55, 0.92, k));
  float roll = n1(wp.xz * 0.018 + uTime * 0.0016) * 0.65 + n1(wp.xz * 0.05 - uTime * 0.002) * 0.35;
  vec3 mist = mix(uHorizon * 0.10 + uZenith * 0.10, uHorizon * 0.34 + uZenith * 0.22, smoothstep(0.3, 0.75, roll));
  return mix(mist, c, smoothstep(0.06, 0.42, k + (roll - 0.5) * 0.12));
}
vec3 fires(vec3 albedo, vec3 wp) { float glow = tilesAt(wp.xz).a, pool = smoothstep(0.38, 0.78, n1(wp.xz * 0.071 + 0.2) * 0.65 + n1(wp.xz * 0.19) * 0.35); return albedo * vec3(2.6, 0.98, 0.26) * pow(glow, 1.8) * (0.02 + 0.86 * uNight * (0.10 + 0.90 * pool)) * exp(-max(wp.y - 0.6, 0.0) * 0.42) * (0.94 + 0.06 * sin(uTime * 5.0 + wp.x * 3.0)); }
#endif
`;

interface Patch {
  /** Extra declarations for the vertex stage, and code that changes `transformed` and `objectNormal`. */
  vPars?: string; vNormal?: string; vMain?: string;
  /** Extra fragment declarations, code after the base color is known, and code after the normal is known. */
  fPars?: string; fColor?: string; fNormal?: string; fLight?: string;
  uniforms?: Record<string, { value: unknown }>;
  key: string;
}

/** Bend a standard three.js material to our land: shared weather, haze and fog of war, plus its own touches. */
export function patch<M extends THREE.Material>(m: M, p: Patch, depth = false): M {
  m.onBeforeCompile = (s) => {
    Object.assign(s.uniforms, shared, p.uniforms);
    s.vertexShader = s.vertexShader
      .replace("#include <common>", `#include <common>\n${COMMON}\nvarying vec3 vWp;\n${p.vPars ?? ""}`)
      .replace("#include <beginnormal_vertex>", `#include <beginnormal_vertex>\n${p.vNormal ?? ""}`)
      .replace("#include <begin_vertex>", `#include <begin_vertex>\n${depth && p.vNormal ? "vec3 nrm_;\n" + p.vNormal.replaceAll("objectNormal", "nrm_") : ""}\n${p.vMain ?? ""}\nvWp = (modelMatrix * vec4(transformed, 1.0)).xyz;`);
    if (depth) {
      if (p.fPars) s.fragmentShader = s.fragmentShader.replace("#include <common>", `#include <common>\n${COMMON}\nvarying vec3 vWp;\n${p.fPars}`).replace("#include <alphatest_fragment>", `${p.fColor ?? ""}\n#include <alphatest_fragment>`);
      return;
    }
    s.fragmentShader = s.fragmentShader
      .replace("#include <common>", `#include <common>\n${COMMON}\nvarying vec3 vWp;\n${p.fPars ?? ""}`)
      .replace("#include <color_fragment>", `#include <color_fragment>\n${p.fColor ?? ""}`)
      .replace("#include <normal_fragment_maps>", `#include <normal_fragment_maps>\n${p.fNormal ?? ""}`)
      .replace("#include <opaque_fragment>", `float sunny = cloudShade(vWp.xz);
        outgoingLight -= reflectedLight.directDiffuse * (1.0 - sunny);
        #ifdef PHONG
        outgoingLight -= reflectedLight.directSpecular * (1.0 - sunny);
        #endif
        ${p.fLight ?? ""}
        outgoingLight += fires(diffuseColor.rgb, vWp);
        outgoingLight = air(shroud(outgoingLight, vWp), vWp);
        #include <opaque_fragment>`)
      .replace("#include <fog_fragment>", "");
  };
  m.customProgramCacheKey = () => p.key + (depth ? "/d" : "");
  return m;
}

/** One tileable texture carries all fine detail: r soft noise, g and b its slopes, a cracks between stones. */
export function noiseTexture(): THREE.DataTexture {
  const n = 512, data = new Uint8Array(n * n * 4), f = new Float32Array(n * n);
  const { rnd } = makeNoise(4177);
  for (let o = 0, cells = 6, amp = 0.5; o < 6; o++, cells *= 2, amp *= 0.55) {
    const g = new Float32Array(cells * cells * 2);
    for (let i = 0; i < cells * cells; i++) { const a = rnd() * 6.283; g[i * 2] = Math.cos(a); g[i * 2 + 1] = Math.sin(a); }
    for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
      const u = (x / n) * cells, v = (y / n) * cells, xi = Math.floor(u), yi = Math.floor(v), fx = u - xi, fy = v - yi;
      const sx = fx * fx * fx * (fx * (fx * 6 - 15) + 10), sy = fy * fy * fy * (fy * (fy * 6 - 15) + 10), x1 = (xi + 1) % cells, y1 = (yi + 1) % cells;
      const d = (cx: number, cy: number, dx: number, dy: number) => { const i = (cy * cells + cx) * 2; return g[i] * dx + g[i + 1] * dy; };
      const a = d(xi, yi, fx, fy), b = d(x1, yi, fx - 1, fy), c = d(xi, y1, fx, fy - 1), e = d(x1, y1, fx - 1, fy - 1);
      f[y * n + x] += (a + (b - a) * sx + (c - a + (a - b - c + e) * sx) * sy) * amp * 1.5;
    }
  }
  const cells = 22, pts = Array.from({ length: cells * cells }, () => [rnd(), rnd()]);
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const i = y * n + x, u = (x / n) * cells, v = (y / n) * cells, xi = Math.floor(u), yi = Math.floor(v);
    let d1 = 9, d2 = 9;
    for (let b = -1; b <= 1; b++) for (let a = -1; a <= 1; a++) {
      const p = pts[((yi + b + cells) % cells) * cells + ((xi + a + cells) % cells)], dx = xi + a + p[0] - u, dy = yi + b + p[1] - v, d = Math.sqrt(dx * dx + dy * dy);
      if (d < d1) { d2 = d1; d1 = d; } else if (d < d2) d2 = d;
    }
    const gx = f[y * n + ((x + 1) % n)] - f[y * n + ((x + n - 1) % n)], gy = f[((y + 1) % n) * n + x] - f[((y + n - 1) % n) * n + x];
    data[i * 4] = Math.max(0, Math.min(255, 128 + f[i] * 165)); data[i * 4 + 1] = Math.max(0, Math.min(255, 128 + gx * 1500)); data[i * 4 + 2] = Math.max(0, Math.min(255, 128 + gy * 1500));
    data[i * 4 + 3] = Math.min(255, Math.max(0, d2 - d1) * 420);
  }
  const t = new THREE.DataTexture(data, n, n);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; t.generateMipmaps = true; t.anisotropy = 8; t.needsUpdate = true;
  return t;
}

export function landTextures(l: Land) {
  const surface = new THREE.DataTexture(l.surface, GRID, GRID), cover = new THREE.DataTexture(l.cover, SPAN, SPAN);
  // Height as two bytes, so linear filtering works on every phone.
  const deep = new Uint8Array(GRID * GRID);
  for (let i = 0; i < deep.length; i++) deep[i] = Math.max(0, Math.min(255, (l.height[i] + 2) * 85));
  const depth = new THREE.DataTexture(deep, GRID, GRID, THREE.RedFormat);
  for (const t of [surface, cover, depth]) { t.magFilter = t.minFilter = THREE.LinearFilter; t.needsUpdate = true; }
  surface.minFilter = THREE.LinearMipmapLinearFilter; surface.generateMipmaps = true; surface.anisotropy = 8;
  depth.unpackAlignment = 1;
  return { surface, cover, depth };
}
export const LAND_UV = `((p + ${RIM.toFixed(1)}) * ${RES.toFixed(1)} + 0.5) / ${GRID.toFixed(1)}`;
export const COVER_UV = `(p + ${RIM.toFixed(1)}) / ${SPAN.toFixed(1)}`;

export const TURF = /* glsl */ `
// The color of living grass at a spot: many greens, dry on rises, lush by water, straw where it grows high.
vec3 turfAt(vec2 p, float y, vec4 cov, float nA, float nB, float nC, float nD) {
  vec3 turf = mix(vec3(0.050, 0.104, 0.020), vec3(0.140, 0.186, 0.046), smoothstep(0.3, 0.72, nA * 0.6 + nB * 0.4 + (nD - 0.5) * 0.35));
  turf = mix(turf, vec3(0.235, 0.240, 0.080), smoothstep(0.58, 0.84, n1(p * 0.017 + 0.6) + (nC - 0.5) * 0.3) * 0.6);
  turf = mix(turf, vec3(0.050, 0.108, 0.026), smoothstep(0.75, 0.2, y) * 0.55);
  vec3 hay = mix(vec3(0.120, 0.128, 0.036), vec3(0.300, 0.268, 0.092), smoothstep(0.25, 0.8, nC * 0.45 + nD * 0.3 + n1(vec2(p.x * 0.09 + p.y * 0.03, p.y * 0.21)) * 0.4));
  return mix(turf, hay, smoothstep(0.35, 0.72, cov.g) * (0.55 + 0.4 * smoothstep(0.3, 0.6, nB)));
}`;
