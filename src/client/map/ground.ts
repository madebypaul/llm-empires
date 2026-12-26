import * as THREE from "three";
import { SIZE } from "../../engine/rules.ts";
import { COVER_UV, LAND_UV, TURF, landTextures, patch, shared, COMMON } from "./glsl.ts";
import { SHADE } from "./kit.ts";
import { GRID, RES, RIM, SPAN, makeNoise, type Land } from "./land.ts";

const CHUNK = 10;
/** Chunks along one side of a slab, which stands in for all of them when they are far away. */
const SLAB = 4;

/** The land itself, in square chunks with three levels of detail that merge into slabs from afar, plus far mountains and the water surface. */
export class Ground {
  readonly group = new THREE.Group();
  private chunks: { mesh: THREE.Mesh; x: number; z: number; lods: THREE.BufferGeometry[] }[] = [];
  private slabs: { mesh: THREE.Mesh; x: number; z: number; parts: THREE.Mesh[] }[] = [];
  readonly tex: ReturnType<typeof landTextures>;
  readonly water: THREE.Mesh;
  private mats: THREE.Material[] = [];

  constructor(land: Land) {
    this.tex = landTextures(land);
    const mat = this.material();
    const step = CHUNK * RES, n = Math.ceil((GRID - 1) / step), index = new Map<number, THREE.BufferAttribute>();
    // Every chunk shares its triangles; a skirt round the edge hides cracks between levels.
    const tris = (skip: number) => {
      const out: number[] = [], w = step + 1;
      for (let y = 0; y < step; y += skip) for (let x = 0; x < step; x += skip) {
        const a = y * w + x, b = a + skip, c = a + skip * w, d = c + skip;
        if (((x + y) / skip) % 2) out.push(a, c, b, b, c, d); else out.push(a, c, d, a, d, b);
      }
      const ring = (k: number, side: number) => w * w + side * w + k;
      for (let k = 0; k < step; k += skip) {
        const e = [[k, k + skip], [step * w + k, step * w + k + skip], [k * w, (k + skip) * w], [k * w + step, (k + skip) * w + step]];
        e.forEach(([p, q], s) => out.push(p, q, ring(k, s), q, ring(k + skip, s), ring(k, s), p, ring(k, s), q, q, ring(k, s), ring(k + skip, s)));
      }
      return new THREE.BufferAttribute(new Uint16Array(out), 1);
    };
    for (const s of [1, 2, 5]) index.set(s, tris(s));
    for (let cy = 0; cy < n; cy++) for (let cx = 0; cx < n; cx++) {
      const w = step + 1, pos = new Float32Array((w * w + w * 4) * 3);
      let lo = 1e9, hi = -1e9;
      const put = (k: number, i: number, j: number, drop: number) => {
        const I = Math.min(GRID - 1, cx * step + i), J = Math.min(GRID - 1, cy * step + j), h = land.height[J * GRID + I];
        pos[k * 3] = I / RES - RIM; pos[k * 3 + 1] = h - drop; pos[k * 3 + 2] = J / RES - RIM;
        lo = Math.min(lo, h); hi = Math.max(hi, h);
      };
      for (let j = 0; j < w; j++) for (let i = 0; i < w; i++) put(j * w + i, i, j, 0);
      for (let k = 0; k < w; k++) { put(w * w + k, k, 0, 0.7); put(w * w + w + k, k, step, 0.7); put(w * w + w * 2 + k, 0, k, 0.7); put(w * w + w * 3 + k, step, k, 0.7); }
      const attr = new THREE.BufferAttribute(pos, 3), mid = new THREE.Vector3((cx + 0.5) * CHUNK - RIM, (lo + hi) / 2, (cy + 0.5) * CHUNK - RIM);
      const ball = new THREE.Sphere(mid, Math.hypot(CHUNK * 0.72, (hi - lo) / 2 + 0.8));
      const lods = [1, 2, 5].map((s) => { const g = new THREE.BufferGeometry(); g.setAttribute("position", attr); g.setIndex(index.get(s)!); g.boundingSphere = ball; return g; });
      const mesh = new THREE.Mesh(lods[0], mat);
      mesh.receiveShadow = true; mesh.castShadow = hi - lo > 1.2; if (mesh.castShadow) mesh.layers.enable(SHADE); mesh.matrixAutoUpdate = false;
      this.group.add(mesh); this.chunks.push({ mesh, x: mid.x, z: mid.z, lods });
    }
    const coarse = index.get(5)!.array, verts = [...new Set(coarse)], place = new Map(verts.map((v, i) => [v, i]));
    for (let sy = 0; sy < n; sy += SLAB) for (let sx = 0; sx < n; sx += SLAB) {
      const own = this.chunks.filter((_, i) => Math.floor((i % n) / SLAB) * SLAB === sx && Math.floor(Math.floor(i / n) / SLAB) * SLAB === sy), pos = new Float32Array(own.length * verts.length * 3), idx = new Uint16Array(own.length * coarse.length), g = new THREE.BufferGeometry();
      own.forEach((c, k) => { const from = c.lods[0].attributes.position.array; verts.forEach((v, i) => { for (let q = 0; q < 3; q++) pos[(k * verts.length + i) * 3 + q] = from[v * 3 + q]; }); coarse.forEach((v, i) => { idx[k * coarse.length + i] = k * verts.length + place.get(v)!; }); });
      g.setAttribute("position", new THREE.BufferAttribute(pos, 3)); g.setIndex(new THREE.BufferAttribute(idx, 1)); g.computeBoundingSphere();
      const mesh = new THREE.Mesh(g, mat); mesh.receiveShadow = true; mesh.castShadow = own.some((c) => c.mesh.castShadow); if (mesh.castShadow) mesh.layers.enable(SHADE); mesh.matrixAutoUpdate = false; mesh.visible = false;
      this.group.add(mesh); this.slabs.push({ mesh, x: (sx + SLAB / 2) * CHUNK - RIM, z: (sy + SLAB / 2) * CHUNK - RIM, parts: own.map((c) => c.mesh) });
    }
    this.group.add(this.far(land, mat));
    this.water = this.sea();
    this.group.add(this.water);
  }

  /** Pick each chunk's detail from its distance and the size of a tile on screen. */
  detail(eye: THREE.Vector3, focal: number) {
    for (const c of this.chunks) {
      const px = focal / Math.max(1, Math.hypot(eye.x - c.x, eye.z - c.z, eye.y) - CHUNK * 0.6);
      const g = c.lods[px > 15 ? 0 : px > 6 ? 1 : 2];
      if (c.mesh.geometry !== g) c.mesh.geometry = g;
    }
    for (const s of this.slabs) { const far = focal / Math.max(1, Math.hypot(eye.x - s.x, eye.z - s.z, eye.y) - CHUNK * SLAB * 0.72) <= 6; s.mesh.visible = far; for (const m of s.parts) m.visible = !far; }
  }

  private material() {
    const m = new THREE.MeshLambertMaterial({ color: 0xffffff });
    m.shadowSide = THREE.BackSide;
    this.mats.push(m);
    return patch(m, {
      key: "ground",
      uniforms: { uSurface: { value: this.tex.surface }, uCover: { value: this.tex.cover } },
      vNormal: "objectNormal = vec3(0.0, 1.0, 0.0);",
      fPars: /* glsl */ `
        uniform sampler2D uSurface, uCover;
        ${TURF}
        vec3 gN; float gOpen, gWet, gRock;
        vec2 slopes(vec2 p) { return texture2D(uNoise, p).gb - 0.5; }`,
      fColor: /* glsl */ `
        vec2 p = vWp.xz;
        vec4 sf = texture2D(uSurface, ${LAND_UV});
        vec3 base = vec3(sf.xy * 2.0 - 1.0, 0.0); base = vec3(base.x, sqrt(max(0.02, 1.0 - dot(base.xy, base.xy))), base.y);
        float px = length(fwidth(p));
        float nA = n1(p * 0.031), nB = n1(p * 0.13 + 0.3), nC = n1(p * 0.61), nD = n1(p * 2.3);
        // Colors live on tiles; wandering the lookup turns squares into natural edges.
        vec2 w1 = vec2(nB - 0.5, n1(p * 0.13 + 0.71) - 0.5) * 3.6 + vec2(nC - 0.5, nD - 0.5) * 0.9;
        vec2 pw = p + w1; vec4 cov; { vec2 p = pw; cov = texture2D(uCover, ${COVER_UV}); }
        vec4 til = tilesAt(clamp(p + w1 * 0.28, 0.0, ${SIZE.toFixed(1)}));
        float slope = 1.0 - base.y, y = vWp.y;
        gRock = smoothstep(0.17, 0.4, slope + (nC - 0.5) * 0.24 + (nB - 0.5) * 0.16) * smoothstep(0.12, 0.5, y);
        // Turf: many greens, dry on rises, lush by water.
        float nE = n1(p * 7.3), blade = n1(vec2(p.x * 9.0, p.y * 3.1)), close = 1.0 - smoothstep(0.012, 0.07, px);
        vec3 turf = turfAt(p, y, cov, nA, nB, nC, nD); turf *= 0.70 + nD * 0.38 + nC * 0.22 + ((nE - 0.5) * 0.9 + (blade - 0.5) * 0.7) * close;
        vec3 floorc = mix(vec3(0.045, 0.062, 0.016), vec3(0.10, 0.080, 0.032), smoothstep(0.35, 0.7, nC));
        turf = mix(turf, floorc, smoothstep(0.25, 0.75, cov.r) * 0.9);
        float bloom = smoothstep(0.70, 0.78, n1(p * 0.055 + 0.17)) * smoothstep(0.62, 0.8, n1(p * 5.1)) * (1.0 - smoothstep(0.02, 0.09, px)) * (1.0 - cov.r) * (1.0 - uAutumn);
        turf = mix(turf, mix(vec3(0.75, 0.6, 0.2), vec3(0.62, 0.42, 0.66), step(0.5, nA)), bloom * 0.7);
        turf = mix(turf, turf * vec3(1.55, 1.02, 0.55) + vec3(0.02, 0.008, 0.0), uAutumn * (0.45 + nB * 0.4));
        // Rock: warm beds laid level, split by cracks, dark in the joints.
        vec2 side = abs(base.x) > abs(base.z) ? vec2(p.y, y) : vec2(p.x, y);
        float warp = (nB - 0.5) * 0.9 + (nC - 0.5) * 0.25, bed = n1(vec2(side.x * 0.018, y * 0.34 + warp * 0.3)), fine = n1(side * vec2(0.42, 1.25) + warp * 0.1), streak = n1(vec2(side.x * 0.36 + warp * 0.12, y * 0.075));
        float joint = smoothstep(0.0, 0.055, abs(n1(vec2(side.x * 0.115 + warp * 0.05, y * 0.028 + 0.4)) - 0.5)), layer = smoothstep(0.0, 0.05, abs(n1(vec2(side.x * 0.012 + 0.3, y * 0.21 + warp * 0.10)) - 0.5));
        vec3 rock = mix(vec3(0.225, 0.142, 0.084), vec3(0.560, 0.400, 0.250), smoothstep(0.26, 0.76, bed * 0.55 + fine * 0.28 + streak * 0.24));
        rock *= mix(0.55, 1.0, joint) * mix(0.68, 1.0, layer) * (0.82 + fine * 0.36);
        rock = mix(rock, vec3(0.20, 0.20, 0.085), smoothstep(0.55, 0.8, nB + (nC - 0.5) * 0.4) * 0.5);
        // Shore, worn ground, roads, broken stone.
        vec3 sand = mix(vec3(0.23, 0.18, 0.108), vec3(0.40, 0.315, 0.20), nC * 0.7 + nD * 0.35);
        float shore = smoothstep(0.21, 0.08, y + (nC - 0.5) * 0.16);
        vec3 c = mix(turf, sand, shore);
        vec3 earth = mix(vec3(0.21, 0.145, 0.082), vec3(0.37, 0.275, 0.17), nC * 0.6 + nD * 0.5);
        c = mix(c, earth, smoothstep(0.22, 0.75, til.g + (nC - 0.5) * 0.4) * 0.88);
        float road = smoothstep(0.32, 0.6, til.r + (nC - 0.5) * 0.18), cob = texture2D(uNoise, p * 0.92 + (vec2(nD, nE) - 0.5) * 0.02).a, rut = n1(p * 0.27 + 0.4);
        { float far_ = smoothstep(0.02, 0.09, px); vec3 paved = mix(mix(vec3(0.185, 0.145, 0.10), vec3(0.345, 0.295, 0.225) * (0.62 + nD * 0.5 + nE * 0.3), smoothstep(0.02, 0.24, cob)), vec3(0.315, 0.265, 0.195) * (0.75 + nC * 0.5), far_); c = mix(c, mix(paved, vec3(0.25, 0.185, 0.115) * (0.65 + nD * 0.7), smoothstep(0.46, 0.62, rut + (nC - 0.5) * 0.3) * 0.85), road); }
        c = mix(c, vec3(0.33, 0.31, 0.28) * (0.6 + nC * 0.8), smoothstep(0.35, 0.8, cov.b) * 0.7 * (1.0 - road));
        c = mix(c, vec3(0.26, 0.15, 0.10) * (0.6 + nC * 0.8), smoothstep(0.35, 0.8, cov.a) * 0.75 * (1.0 - road));
        c = mix(c, rock, gRock);
        // Under water: pale stones in the shallows, green murk below.
        if (y < 0.06) {
          vec3 bedc = mix(vec3(0.27, 0.235, 0.145), vec3(0.075, 0.10, 0.068), smoothstep(-0.03, -0.6, y));
          float peb = texture2D(uNoise, p * 0.12).a;
          bedc *= 0.62 + smoothstep(0.03, 0.35, peb) * 0.5 + nD * 0.2;
          c = mix(c, bedc, smoothstep(0.06, -0.04, y));
        }
        gWet = smoothstep(0.16, 0.02, y) * step(-0.02, y); c *= 1.0 - gWet * 0.42;
        float snow = uSnow * smoothstep(0.62, 0.86, base.y + (nC - 0.5) * 0.25 + uSnow * 0.12) * smoothstep(0.0, 0.14, y) * (1.0 - road * 0.55);
        snow *= smoothstep(0.35, 0.8, uSnow + (nA - 0.5) * 0.9 + (nB - 0.5) * 0.7 + (nC - 0.5) * 0.35);
        c = mix(c, vec3(0.56, 0.61, 0.70) * (0.86 + nC * 0.16 + nD * 0.1), snow);
        // An arm's length away the ground breaks up into grains, roots and the round tops of paving stones.
        float grain = uNear * (1.0 - smoothstep(0.0022, 0.012, px)); vec2 grit = vec2(0.0);
        if (grain > 0.0) {
          float g1 = n1(p * 27.0), g2 = n1(p * 83.0); c *= 1.0 + ((g1 - 0.5) * 0.75 + (g2 - 0.5) * 0.5) * grain * (1.0 - snow * 0.7); grit = (slopes(p * 27.0) * 0.9 + slopes(p * 83.0) * 0.8) * grain;
          if (road > 0.02) { vec2 q = p * 0.92 + (vec2(nD, nE) - 0.5) * 0.02; float e = 0.0032, r0 = smoothstep(0.0, 0.42, cob); grit += vec2(r0 - smoothstep(0.0, 0.42, texture2D(uNoise, q + vec2(e, 0.0)).a), r0 - smoothstep(0.0, 0.42, texture2D(uNoise, q + vec2(0.0, e)).a)) * 2.6 * road * grain * (1.0 - smoothstep(0.46, 0.62, rut + (nC - 0.5) * 0.3)); }
        }
        gOpen = sf.z; c *= 1.0 - uRain * 0.34 * (1.0 - snow); diffuseColor.rgb = c * mix(0.72, 1.0, gOpen);
        float near = 1.0 - smoothstep(0.03, 0.22, px);
        vec2 s = slopes(p * 0.13) * 0.55 + slopes(p * 0.61) * 0.6 + slopes(p * 2.3) * 0.55 * near + slopes(p * 7.3) * 0.7 * close;
        s *= mix(0.62, 1.7, gRock) * (1.0 - snow * 0.7);
        s += grit; gN = normalize(base + vec3(s.x + gRock * (streak - 0.5) * 0.7, gRock * (fine - 0.5) * 1.3, s.y));`,
      fNormal: "normal = normalize((viewMatrix * vec4(gN, 0.0)).xyz);",
      fLight: "outgoingLight -= reflectedLight.indirectDiffuse * (1.0 - gOpen) * 0.85; if (uRain > 0.02 && uSnow < 0.5) { vec3 rv = normalize(vWp - uEye); float pud = smoothstep(0.60, 0.74, n1(vWp.xz * 0.31)) * smoothstep(0.93, 0.99, gN.y + 0.03), fr = 0.03 + 0.97 * pow(1.0 - max(dot(-rv, gN), 0.0), 5.0); vec3 rr = reflect(rv, normalize(mix(gN, vec3(0.0, 1.0, 0.0), pud))); outgoingLight = mix(outgoingLight, skyColor(vec3(rr.x, abs(rr.y), rr.z)), fr * uRain * (0.06 + pud * 0.7) * (1.0 - gRock * 0.7)); }",
    });
  }

  /** Ranges beyond the field, so the world has no edge: coarse, and mostly haze. */
  private far(land: Land, mat: THREE.Material) {
    const { noise } = makeNoise(land.key.length * 7919 + land.code[SPAN * 3 + 5]);
    const rings = 44, seg = 300, pos: number[] = [], idx: number[] = [], c = SIZE / 2, half = SPAN / 2;
    for (let r = 0; r <= rings; r++) for (let s = 0; s <= seg; s++) {
      const a = (s / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), sq = half / Math.max(Math.abs(ca), Math.abs(sa));
      const k = r / rings, d = sq - 0.6 + Math.pow(k, 1.6) * SPAN * 3, x = c + ca * d, z = c + sa * d;
      const i = Math.max(0, Math.min(GRID - 1, Math.round((x + RIM) * RES))), j = Math.max(0, Math.min(GRID - 1, Math.round((z + RIM) * RES)));
      const wild = 4 + k * 10 + (Math.max(0, noise(x * 0.012, z * 0.012) + 0.15) * 46 + (1 - Math.abs(noise(x * 0.04, z * 0.04))) * 11 + (1 - Math.abs(noise(x * 0.11, z * 0.11))) * 4.5 + noise(x * 0.3, z * 0.3) * 1.3) * Math.min(1, k * 3);
      pos.push(x, r === 0 ? land.height[j * GRID + i] - 0.5 : land.height[j * GRID + i] * Math.max(0, 1 - k * 5) + wild * Math.min(1, k * 5), z);
    }
    for (let r = 0; r < rings; r++) for (let s = 0; s < seg; s++) { const a = r * (seg + 1) + s, b = a + seg + 1; idx.push(a, a + 1, b, a + 1, b + 1, b); }
    const g = new THREE.BufferGeometry();
    g.setAttribute("position", new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals();
    const m = patch(new THREE.MeshLambertMaterial({ color: 0x5f6b45, side: THREE.DoubleSide }), { key: "far", fPars: "vec3 fN;", fNormal: "normal = normalize(normal + (viewMatrix * vec4(fN, 0.0)).xyz);", fColor: "float sl = abs(normalize(cross(dFdx(vWp), dFdy(vWp))).y), fd = n1(vWp.xz * 0.07), fr = smoothstep(0.86, 0.66, sl + (fd - 0.5) * 0.5), fs = n1(vec2(dot(vWp.xz, vec2(0.02)), vWp.y * 0.11)); fN = vec3(texture2D(uNoise, vWp.xz * 0.05).g - 0.5, 0.0, texture2D(uNoise, vWp.xz * 0.05).b - 0.5) * 1.5; diffuseColor.rgb = mix(mix(vec3(0.045,0.075,0.02), vec3(0.12,0.13,0.045), fd), mix(vec3(0.24,0.16,0.10), vec3(0.50,0.37,0.24), fs), fr); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.8,0.84,0.92), uSnow * (1.0 - fr) * 0.9);" });
    this.mats.push(m); void mat;
    const mesh = new THREE.Mesh(g, m);
    mesh.frustumCulled = false;
    return mesh;
  }

  private sea() {
    const g = new THREE.PlaneGeometry(SPAN, SPAN, 1, 1);
    g.rotateX(-Math.PI / 2); g.translate(SIZE / 2, 0, SIZE / 2);
    const m = new THREE.ShaderMaterial({
      transparent: true, depthWrite: false,
      uniforms: { ...shared, uDepth: { value: this.tex.depth } },
      vertexShader: `${COMMON} varying vec3 vWp; void main() { vWp = position; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }`,
      fragmentShader: /* glsl */ `${COMMON}
        uniform sampler2D uDepth; varying vec3 vWp;
        float bedAt(vec2 p) { return texture2D(uDepth, ${LAND_UV}).r * 3.0 - 2.0; }
        void main() {
          vec2 p = vWp.xz; float d = -bedAt(p), px = length(fwidth(p));
          if (d < -0.06) discard;
          float t = uTime, near = 1.0 - smoothstep(0.05, 0.5, px);
          vec2 s = (texture2D(uNoise, p * 0.11 + vec2(t * 0.007, t * 0.004)).gb - 0.5) + (texture2D(uNoise, p.yx * 0.17 - vec2(t * 0.006, -t * 0.008)).gb - 0.5);
          s += ((texture2D(uNoise, p * 0.47 + vec2(-t * 0.016, t * 0.012)).gb - 0.5) + (texture2D(uNoise, p.yx * 0.61 + vec2(t * 0.013, t * 0.017)).gb - 0.5)) * 0.8 * near;
          float gust = smoothstep(0.35, 0.7, n1(p * 0.013 + t * 0.002));
          vec3 n = normalize(vec3(s.x * (0.16 + gust * 0.22), 1.0, s.y * (0.16 + gust * 0.22)));
          vec3 v = normalize(uEye - vWp), r = reflect(-v, n); r.y = abs(r.y);
          float f = 0.024 + 0.976 * pow(1.0 - max(dot(n, v), 0.0), 5.0), shade = cloudShade(p);
          vec3 light = (uSunCol * max(uSun.y, 0.05) * 0.42 * shade + uZenith * 0.85 + uHorizon * 0.18);
          vec3 body = mix(vec3(0.115, 0.255, 0.225), vec3(0.012, 0.070, 0.098), smoothstep(0.03, 0.9, d)) * light * 1.05;
          s += (vec2(n1(p * 3.1 + t * 0.9), n1(p.yx * 3.3 - t * 0.8)) - 0.5) * uRain * near * 1.6; n = normalize(vec3(s.x * (0.16 + gust * 0.22), 1.0, s.y * (0.16 + gust * 0.22)));
          float spec = pow(max(dot(n, normalize(v + uSun)), 0.0), 420.0) * 9.0 + pow(max(dot(n, normalize(v + uSun)), 0.0), 60.0) * 0.16;
          vec3 c = mix(body, skyColor(r) * 0.92, f) + uSunCol * spec * shade * step(0.0, uSun.y);
          float alpha = clamp(0.42 + smoothstep(0.0, 0.42, d) * 0.54 + f * 0.6, 0.0, 0.985);
          // Foam: a lip that breathes on the shore and lace over the fords.
          float lace = texture2D(uNoise, p * 0.34 + s * 0.05 + vec2(t * 0.012, -t * 0.009)).a, breathe = sin(d * 26.0 - t * 1.1 + n1(p * 0.2) * 9.0) * 0.5 + 0.5;
          float foam = smoothstep(0.085, 0.0, d + (n1(p * 0.8) - 0.5) * 0.07) * (0.4 + 0.45 * breathe) + smoothstep(0.17, 0.08, d) * smoothstep(0.14, 0.0, lace) * 0.42;
          foam *= smoothstep(-0.05, 0.015, d);
          vec3 fc = vec3(0.80, 0.82, 0.80) * (light * 1.35 + 0.02);
          c = mix(c, fc, clamp(foam, 0.0, 0.8)); alpha = max(alpha * smoothstep(-0.05, 0.02, d), foam * 0.85);
          float ice = uSnow * smoothstep(0.35, 0.05, d) * smoothstep(0.55, 0.9, uSnow); c = mix(c, vec3(0.72, 0.8, 0.86) * light * 1.7, ice * 0.6); alpha = max(alpha, ice * 0.85);
          c += vec3(3.4, 1.55, 0.5) * tilesAt(p).a * uNight * 0.18;
          gl_FragColor = vec4(air(shroud(c, vWp), vWp), alpha);
        }`,
    });
    this.mats.push(m);
    const mesh = new THREE.Mesh(g, m);
    mesh.renderOrder = 2; mesh.frustumCulled = false;
    return mesh;
  }

  dispose() {
    for (const c of this.chunks) c.lods.forEach((g) => g.dispose()); for (const s of this.slabs) s.mesh.geometry.dispose();
    this.water.geometry.dispose(); this.mats.forEach((m) => m.dispose()); Object.values(this.tex).forEach((t) => t.dispose());
  }
}
