import * as THREE from "three";
import { SIZE } from "../../engine/rules.ts";
import { N, T, type World } from "../../engine/types.ts";
import { patch } from "./glsl.ts";
import { RIM, SPAN, heightAt, type Land } from "./land.ts";
import { KINDS, PITCHES, YAWS, grassShape, leafSheet, photograph, rockShape, shapeOf, stumpShape, type Kind, type Pictures } from "./trees.ts";

const PATCH = 16;

const SWAY = /* glsl */ `vec3 swayed(vec3 t, float h) { float bend = h * h * 0.013 * uWind, gust = n1(iSpot.xz * 0.02 + vec2(uTime * 0.045, uTime * 0.018)) - 0.3; t.x += bend * (gust * 3.0 + sin(uTime * 1.1 + iSpot.x * 1.9 + h * 1.2) * 0.6) * iLook.w; t.z += bend * (gust + sin(uTime * 0.9 + iSpot.z * 2.3) * 0.5) * iLook.w; return t; }`;
const VERT = {
  vPars: `attribute vec4 aSheet, iSpot, iLook; varying vec4 vSheet, vLook; varying vec3 vLn; varying float vFoot; ${SWAY}`,
  vNormal: `float ca = cos(iLook.x), sa = sin(iLook.x); mat3 turn = mat3(ca, 0.0, -sa, 0.0, 1.0, 0.0, sa, 0.0, ca); objectNormal = turn * normal; vLn = objectNormal;`,
  vMain: `vSheet = aSheet; vLook = iLook; vFoot = iSpot.y; float low = iLook.z > 1.5 ? 1.0 - uNear * smoothstep(17.0, 7.0, distance(iSpot.xz, uEye.xz)) * (iLook.z > 2.42 ? 0.45 : 0.68) : 1.0; transformed = iSpot.xyz + swayed(turn * position, position.y) * iSpot.w * vec3(mix(low, 1.0, 0.25), low, mix(low, 1.0, 0.25));`,
};
/** A picture of the tree that always faces the viewer, or the sun when it casts its shadow. */
const FAR = (shadow: boolean) => ({
  vPars: `attribute vec4 iSpot, iLook; attribute vec3 iBox; varying vec4 vLook; varying vec2 vPic; ${SWAY}`,
  vNormal: "objectNormal = vec3(0.0, 1.0, 0.0);",
  vMain: /* glsl */ `vec3 cc = iSpot.xyz + vec3(0.0, iBox.x * iSpot.w, 0.0), vd = ${shadow ? "uSun" : "normalize(uEye - cc)"};
    float yaw = atan(vd.x, vd.z) - iLook.x, el = asin(clamp(vd.y, -1.0, 1.0)), a = mod(floor(yaw / 6.28318 * ${YAWS.toFixed(1)} + 0.5), ${YAWS.toFixed(1)}), b = el < ${((PITCHES[0] + PITCHES[1]) / 2).toFixed(3)} ? 0.0 : el < ${((PITCHES[1] + PITCHES[2]) / 2).toFixed(3)} ? 1.0 : 2.0;
    vec3 rt = normalize(vec3(vd.z, 0.0001, -vd.x)), uv3 = cross(vd, rt); vLook = iLook; vPic = vec2((a + 0.5 + position.x * 0.485) / ${YAWS.toFixed(1)}, (iBox.z * ${PITCHES.length.toFixed(1)} + b + 0.5 + position.y * 0.485) / ${(PITCHES.length * KINDS.length).toFixed(1)});
    float hh = iBox.x + position.y * iBox.y; transformed = cc + swayed(rt * position.x * iBox.y + uv3 * position.y * iBox.y, max(hh, 0.0)) * iSpot.w${shadow ? " - uSun * iBox.y * iSpot.w * 0.62" : ""};`,
});
/** iLook: turn, tint, sort (0 broadleaf, .3 birch, 1 conifer, 1.3 pine, 2 and up grass, the fraction how dry), sway. */
const TINT = /* glsl */ `
  vec3 leafy(float tone, float open, float what, vec4 look, vec3 wp) {
    float h = look.y, sort = look.z;
    if (what < 0.5) { float g = n1(vec2(wp.x + wp.z, wp.y * 0.5) * 1.9); if (sort > 0.1 && sort < 0.5) return mix(vec3(0.42, 0.40, 0.36), vec3(0.06, 0.05, 0.045), smoothstep(0.54, 0.62, n1(vec2(wp.x + wp.z, wp.y * 6.0) * 0.6))) * open; return (sort > 1.1 ? mix(vec3(0.10, 0.075, 0.055), vec3(0.26, 0.125, 0.06), smoothstep(0.4, 1.6, wp.y * 0.6)) : vec3(0.115, 0.088, 0.064)) * (0.55 + g * 0.9) * open; }
    vec3 c;
    if (sort > 1.5) { float dr = sort - 2.0, tip = open; c = mix(mix(vec3(0.050, 0.078, 0.017), vec3(0.120, 0.155, 0.040), tip), mix(vec3(0.110, 0.112, 0.034), vec3(0.345, 0.305, 0.105), tip), smoothstep(0.1, 0.75, dr)) * (0.55 + n1(wp.xz * 0.23) * 0.9); open = 0.85; }
    else if (sort > 0.75) c = mix(vec3(0.020, 0.044, 0.018), vec3(0.052, 0.082, 0.030), h * 0.7 + n1(wp.xz * 0.09) * 0.45);
    else { c = mix(vec3(0.024, 0.050, 0.015), vec3(0.074, 0.094, 0.026), h * 0.75 + n1(wp.xz * 0.06) * 0.45); if (sort > 0.1) c = c * 1.3 + vec3(0.014, 0.018, 0.0);
      c = mix(c, h < 0.35 ? vec3(0.36, 0.165, 0.035) : h < 0.7 ? vec3(0.42, 0.275, 0.05) : vec3(0.27, 0.075, 0.03), clamp(uAutumn * 1.6 - fract(h * 7.0) * 0.6 - (0.5 - tone) * 0.4, 0.0, 1.0)); }
    c *= (0.36 + tone * 1.25) * (0.27 + open * 1.06);
    if (sort > 0.75 && sort < 1.5) c *= 0.9 + 0.2 * tone;
    if (uSnow > 0.01) { if (sort < 0.5) c = mix(c, vec3(0.115, 0.082, 0.062) * (0.5 + tone), smoothstep(0.15, 0.6, uSnow)); if (sort < 1.5) c = mix(c, vec3(0.56, 0.61, 0.70), smoothstep(0.55, 1.0, open + tone * 0.25 - 0.1) * smoothstep(0.25, 0.7, uSnow) * 0.8); else c = mix(c, vec3(0.42, 0.38, 0.30), smoothstep(0.3, 0.8, uSnow) * 0.7); }
    return c;
  }
  bool bare(float tone, vec4 look) { return look.z < 0.5 && tone < smoothstep(0.2, 0.9, uSnow) * 0.62; }`;
/** Sun shining through the leaves toward the viewer. */
const THROUGH = `{ vec3 lv = normalize(uEye - vWp); outgoingLight += diffuseColor.rgb * uSunCol * (pow(max(dot(-lv, uSun), 0.0), 3.0) * 0.6 + 0.03) * sunny * leafOn; }`;

interface Spot { x: number; y: number; z: number; s: number; yaw: number; hue: number; dry: number; sway: number }
const LISTS = [...KINDS, "grass", "flowers", "rock", "stump"] as const; type List = (typeof LISTS)[number];
interface Plot { x: number; z: number; lists: Record<List, Spot[]>; mesh: Partial<Record<List | "far", THREE.Mesh>>; dirty: boolean; ball: THREE.Sphere }
let film: { sheet: THREE.DataTexture; shapes: Record<List, THREE.BufferGeometry>; pictures: Pictures } | null = null;

/** Woods, meadows, reeds and boulders. Trees stand while their tile still has timber, and leave stumps. */
/** Bark for an eye beside the trunk: long ridges with dark cracks between them. */
const BARK = /* glsl */ `
  varying float vFoot;
  vec2 barkOn(vec3 wp, vec3 vn) { vec3 wn = (vec4(vn, 0.0) * viewMatrix).xyz; return vec2(abs(wn.x) > abs(wn.z) ? wp.z : wp.x, wp.y); }
  float cracks(vec2 q) { q.x += (n1(q * vec2(3.0, 2.2)) - 0.5) * 0.05; float a = abs(n1(q * vec2(11.0, 1.15)) * 2.0 - 1.0), b = abs(n1(q * vec2(27.0, 3.4) + 0.4) * 2.0 - 1.0); return smoothstep(0.0, 0.5, a) * 0.66 + smoothstep(0.0, 0.6, b) * 0.34; }`;

/** Half the width of a trunk at the height of a person's hands, for a tree of size 1. */
const GIRTH: Partial<Record<List, number>> = { oak: 0.125, beech: 0.1, birch: 0.056, spruce: 0.07, pine: 0.08 };

export class Flora {
  readonly group = new THREE.Group();
  private plots: Plot[] = [];
  private lit: THREE.Material; private dark: THREE.Material; private farLit: THREE.Material; private farDark: THREE.Material;
  private standing = new Uint8Array(SIZE * SIZE); private once = new Uint8Array(SIZE * SIZE); private cleared = new Uint8Array(SIZE * SIZE);
  private quad = new THREE.BufferGeometry();

  constructor(private land: Land, w: World, gl: THREE.WebGLRenderer) {
    if (!film) { const sheet = leafSheet(), shapes = Object.fromEntries([...KINDS.map((k) => [k, shapeOf(k)] as const), ["grass", grassShape(2)], ["flowers", grassShape(3)], ["rock", rockShape()], ["stump", stumpShape()]]) as Record<List, THREE.BufferGeometry>; film = { sheet, shapes, pictures: photograph(gl, sheet, KINDS.map((k) => shapes[k])) }; }
    const uniforms = { uSheet: { value: film.sheet }, uTone: { value: film.pictures.tone.texture }, uFacing: { value: film.pictures.normal.texture } };
    this.quad.setAttribute("position", new THREE.Float32BufferAttribute([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], 3)); this.quad.setAttribute("normal", new THREE.Float32BufferAttribute([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1], 3)); this.quad.setIndex([0, 1, 2, 0, 2, 3]);
    const pars = `uniform sampler2D uSheet; varying vec4 vSheet, vLook; varying vec3 vLn; float leafOn; ${TINT} ${BARK}`, farPars = `uniform sampler2D uTone, uFacing; varying vec4 vLook; varying vec2 vPic; float leafOn; ${TINT}`;
    this.lit = patch(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, alphaToCoverage: true }), {
      ...VERT, key: "leaf", uniforms, fPars: pars,
      fColor: /* glsl */ `leafOn = 0.0; if (inTheWay(vWp, fract(vWp.x * 37.0 + vWp.y * 53.0))) discard;
        if (vSheet.z > 0.5 && (vSheet.z < 1.5 || (vSheet.z > 2.5 && vSheet.z < 3.5))) {
          vec4 lf = texture2D(uSheet, vSheet.xy); float la = (lf.a - 0.36) / max(fwidth(lf.a), 0.02) + 0.5; if (la < 0.05 || (vSheet.z < 1.5 && bare(lf.r, vLook))) discard; diffuseColor.a = clamp(la, 0.0, 1.0);
          if (vSheet.z > 2.5) { if (uSnow > 0.4 || uAutumn > 0.7) discard; diffuseColor.rgb = lf.rgb * lf.rgb * 0.85; } else { diffuseColor.rgb = leafy(lf.r, vLook.z > 1.5 ? 1.0 - vSheet.y : vSheet.w, 1.0, vLook, vWp); leafOn = 1.0; }
        } else if (vSheet.z > 3.5) diffuseColor.rgb = vec3(0.33, 0.235, 0.14) * (0.6 + 0.5 * sin(length(fract(vWp.xz) - 0.5) * 160.0) * 0.3 + n1(vWp.xz * 3.0) * 0.5);
        else if (vSheet.z > 1.5) { float g = n1(vWp.xz * 1.3 + vWp.y), q = n1(vWp.zx * 5.0 + vWp.y * 3.0); diffuseColor.rgb = mix(vec3(0.17, 0.15, 0.13), vec3(0.36, 0.32, 0.265), g * 0.7 + q * 0.4) * (0.45 + vSheet.w * 0.6); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.08, 0.095, 0.03), smoothstep(0.45, 0.75, g) * smoothstep(0.3, 0.9, vLn.y) * 0.8); diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.56, 0.61, 0.70), smoothstep(0.4, 0.8, vLn.y) * smoothstep(0.35, 0.7, uSnow)); }
        else { diffuseColor.rgb = leafy(0.5, vSheet.w, 0.0, vLook, vWp); float by = uNear * smoothstep(9.0, 4.0, distance(vWp, uEye));
          if (by > 0.0) { bool birch = vLook.z > 0.1 && vLook.z < 0.5; vec2 q = barkOn(vWp, vNormal); float cr = birch ? 0.75 + 0.5 * n1(vec2(q.x * 4.0, q.y * 22.0)) : cracks(q); diffuseColor.rgb *= mix(1.0, 0.5 + cr * 1.15, by);
            if (!birch) diffuseColor.rgb = mix(diffuseColor.rgb, vec3(0.082, 0.098, 0.036) * (0.4 + cr), by * smoothstep(0.56, 0.86, n1(q * 1.7) * 0.6 + n1(q * 7.0) * 0.3 + smoothstep(0.9, 0.0, vWp.y - vFoot) * 0.22) * 0.85); } }`,
      fNormal: `if (vSheet.z > 0.5) normal = normalize(vNormal); else if (uNear > 0.0 && (vLook.z < 0.1 || vLook.z > 0.5)) { vec2 q = barkOn(vWp, vNormal); float e = 0.0045, c0 = cracks(q), by = uNear * smoothstep(7.0, 3.0, distance(vWp, uEye)); vec3 wn = (vec4(vNormal, 0.0) * viewMatrix).xyz, side = abs(wn.x) > abs(wn.z) ? vec3(0.0, 0.0, 1.0) : vec3(1.0, 0.0, 0.0); normal = normalize(normal + (viewMatrix * vec4((side * (c0 - cracks(q + vec2(e, 0.0))) + vec3(0.0, 1.0, 0.0) * (c0 - cracks(q + vec2(0.0, e)))) * 1.5 * by, 0.0)).xyz); } if (vSheet.z > 1.5 && vSheet.z < 2.5) { vec2 rk = vWp.xz * 1.1 + vWp.y * 0.8; normal = normalize(normal + (viewMatrix * vec4((texture2D(uNoise, rk).gbr - 0.5) * 1.1 + (texture2D(uNoise, rk * 3.7).grb - 0.5) * 0.9, 0.0)).xyz); }`, fLight: THROUGH,
    });
    this.dark = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { ...VERT, key: "leaf", uniforms, fPars: pars, fColor: `if (vSheet.z > 0.5 && vSheet.z < 1.5) { vec4 lf = texture2D(uSheet, vSheet.xy); if (lf.a < 0.4 || bare(lf.r, vLook)) discard; }` }, true);
    this.farLit = patch(new THREE.MeshLambertMaterial({ color: 0xffffff, side: THREE.DoubleSide, alphaToCoverage: true }), {
      ...FAR(false), key: "pic", uniforms, fPars: farPars + "vec3 facing;",
      fColor: /* glsl */ `vec4 pt = texture2D(uTone, vPic); float la = (pt.a - 0.42) / max(fwidth(pt.a), 0.03) + 0.5; if (la < 0.05) discard; diffuseColor.a = clamp(la, 0.0, 1.0); pt.rgb /= max(pt.a, 0.02);
        leafOn = step(0.5, pt.b); if (leafOn > 0.5 && bare(pt.r, vLook)) discard; diffuseColor.rgb = leafy(pt.r, pt.g, leafOn, vLook, vWp); vec4 fq = texture2D(uFacing, vPic); vec3 fn = fq.xyz / max(fq.a, 0.02) * 2.0 - 1.0; float fa = cos(vLook.x), fb = sin(vLook.x); facing = normalize(vec3(fa * fn.x + fb * fn.z, fn.y, -fb * fn.x + fa * fn.z));`,
      fNormal: "normal = normalize((viewMatrix * vec4(facing, 0.0)).xyz);", fLight: THROUGH,
    });
    this.farDark = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { ...FAR(true), key: "pic", uniforms, fPars: farPars, fColor: `vec4 pt = texture2D(uTone, vPic); if (pt.a < 0.45 || (pt.b > 0.5 && bare(pt.r / pt.a, vLook))) discard;` }, true);
    const n = Math.ceil(SPAN / PATCH);
    for (let j = 0; j < n; j++) for (let i = 0; i < n; i++) this.plots.push({ x: i * PATCH - RIM, z: j * PATCH - RIM, lists: Object.fromEntries(LISTS.map((k) => [k, []])) as unknown as Plot["lists"], mesh: {}, dirty: true, ball: new THREE.Sphere(new THREE.Vector3((i + 0.5) * PATCH - RIM, 3, (j + 0.5) * PATCH - RIM), PATCH * 0.75 + 5) });
    for (let i = 0; i < this.standing.length; i++) { this.standing[i] = w.node[i] === N.wood && w.amount[i] > 0 ? 1 : 0; this.once[i] = land.code[(Math.floor(i / SIZE) + RIM) * SPAN + (i % SIZE) + RIM] === T.forest ? 1 : 0; }
    for (const p of this.plots) { this.plant(p); this.raise(p); }
  }

  /** Decide what grows on each tile; the same seed always gives the same wood. */
  private plant(p: Plot) {
    const l = this.land, at = (x: number, z: number) => l.code[Math.max(0, Math.min(SPAN - 1, z + RIM)) * SPAN + Math.max(0, Math.min(SPAN - 1, x + RIM))]; for (const k of LISTS) p.lists[k].length = 0;
    for (let z = p.z; z < Math.min(p.z + PATCH, SIZE + RIM); z++) for (let x = p.x; x < Math.min(p.x + PATCH, SIZE + RIM); x++) {
      const field = x >= 0 && z >= 0 && x < SIZE && z < SIZE, code = l.code[(z + RIM) * SPAN + x + RIM], tile = z * SIZE + x;
      let h = (Math.imul(x + 911, 374761393) + Math.imul(z + 577, 668265263)) | 0;
      const r = () => { h = Math.imul(h ^ (h >>> 13), 1274126177); h ^= h >>> 16; return ((h >>> 0) % 10007) / 10007; };
      const put = (kind: List, s: number, room = 1, dry = 0, sway = 1) => { const X = x + 0.5 + (r() - 0.5) * room, Z = z + 0.5 + (r() - 0.5) * room, y = heightAt(l, X, Z); if (y > 0.07) p.lists[kind].push({ x: X, y, z: Z, s, yaw: r() * 6.283, hue: r(), dry: kind === "birch" ? 0.3 : kind === "spruce" ? 1 : kind === "pine" ? 1.3 : dry, sway }); };
      const high = heightAt(l, x + 0.5, z + 0.5), needle = high > 1.5 || Math.sin(x * 0.11 + z * 0.07) + Math.sin(z * 0.13 - x * 0.05) > 0.75, grove = Math.sin(x * 0.19 - z * 0.11) + Math.sin(z * 0.17 + x * 0.09);
      const tree = (small = 1, room = 1) => { const q = r(), k: Kind = needle ? (q < 0.78 ? "spruce" : q < 0.92 ? "pine" : "birch") : grove > 0.9 ? (q < 0.7 ? "birch" : "beech") : q < 0.5 ? "oak" : q < 0.88 ? "beech" : q < 0.95 ? "birch" : "spruce"; put(k, (0.72 + r() * 0.42) * small, room); };
      const edge = [[1, 0], [-1, 0], [0, 1], [0, -1]].filter(([a, b]) => at(x + a, z + b) !== code).length;
      if (field ? this.standing[tile] === 1 : code === T.forest) { tree(1, 0.95); if (r() < (edge ? 0.45 : 0.72)) tree(0.86, 1.1); if (edge || r() < 0.2) put("bush", 0.7 + r() * 0.8, 1.5); if (r() < 0.08) put("rock", 0.5 + r() * 0.6, 1); }
      else if (field && this.once[tile] && code === T.forest) { if (this.cleared[tile]) continue; put("stump", 0.8 + r() * 0.5, 0.6); if (r() < 0.6) put("stump", 0.7 + r() * 0.4, 1); if (r() < 0.5) put("grass", 0.35 + r() * 0.3, 1, 2.2, 2); }
      else if (code === T.mountain) {
        const X = x + 0.5, Z = z + 0.5, flat = Math.abs(heightAt(l, X + 0.3, Z) - heightAt(l, X - 0.3, Z)) + Math.abs(heightAt(l, X, Z + 0.3) - heightAt(l, X, Z - 0.3));
        if (flat < 0.4 && r() < 0.6) put(r() < 0.55 ? "spruce" : r() < 0.7 ? "pine" : "bush", 0.5 + r() * 0.4, 0.5); else if (flat < 0.9 && r() < 0.3) put("rock", 0.6 + r() * 1.2, 0.8);
      } else if (field && this.cleared[tile]) continue;
      else if (code === T.tall) for (let k = 0; k < 14 - edge * 2; k++) put("grass", (0.72 + r() * 0.62) * (1 - edge * 0.09), edge ? 1.9 : 1.25, 2.45 + r() * 0.5, 2.4);
      else if (code === T.grass || code === T.hill) {
        const lush = Math.sin(x * 0.31 + z * 0.17) + Math.sin(z * 0.23 - x * 0.13), meadow = Math.sin(x * 0.083 + 2) + Math.sin(z * 0.071 + x * 0.05); const n = Math.max(2, Math.round(7 + lush * 3)); for (let k = 0; k < n; k++) put("grass", 0.24 + r() * 0.34, 1.3, 2 + r() * r() * 0.5, 2);
        if (meadow > 0.7 && r() < 0.65) for (let k = 0; k < 2; k++) put("flowers", 0.34 + r() * 0.28, 1.2, 2, 2);
        if (r() < (code === T.hill ? 0.05 : 0.018)) put("bush", 0.55 + r() * 0.7); if (r() < (code === T.hill ? 0.07 : high < 0.3 ? 0.05 : 0.012)) put("rock", 0.4 + r() * 0.8); if (!field && r() < 0.05) tree(0.9);
      }
    }
  }

  private raise(p: Plot) {
    for (const m of Object.values(p.mesh)) { this.group.remove(m!); m!.geometry.dispose(); } p.mesh = {};
    const make = (list: Spot[], shape: THREE.BufferGeometry, lit: THREE.Material, dark: THREE.Material, shadow: boolean, box?: Float32Array) => {
      const g = new THREE.InstancedBufferGeometry(), a = new Float32Array(list.length * 4), b = new Float32Array(list.length * 4); if (shape.index) g.index = shape.index; for (const k in shape.attributes) g.setAttribute(k, shape.attributes[k]);
      list.forEach((s, i) => { a.set([s.x, s.y - 0.04, s.z, s.s], i * 4); b.set([s.yaw, s.hue, s.dry, s.sway], i * 4); });
      g.setAttribute("iSpot", new THREE.InstancedBufferAttribute(a, 4)); g.setAttribute("iLook", new THREE.InstancedBufferAttribute(b, 4)); if (box) g.setAttribute("iBox", new THREE.InstancedBufferAttribute(box, 3)); g.instanceCount = list.length; g.boundingSphere = p.ball;
      const m = new THREE.Mesh(g, lit); m.customDepthMaterial = dark; m.castShadow = shadow; m.receiveShadow = true; m.matrixAutoUpdate = false; this.group.add(m); return m;
    };
    for (const k of LISTS) if (p.lists[k].length) p.mesh[k] = make(p.lists[k], film!.shapes[k], this.lit, this.dark, k !== "grass" && k !== "flowers");
    const all = KINDS.flatMap((k, i) => p.lists[k].map((s) => [s, i] as const)); if (all.length) { const box = new Float32Array(all.length * 3); all.forEach(([, k], i) => box.set([...film!.pictures.box[k], k], i * 3)); p.mesh.far = make(all.map(([s]) => s), this.quad, this.farLit, this.farDark, true, box); }
    p.dirty = false;
  }

  /** Fell what has been cut, and clear grass under roads and buildings. */
  sync(w: World) {
    const touch = (i: number) => { const x = i % SIZE, z = Math.floor(i / SIZE), n = Math.ceil(SPAN / PATCH); this.plots[Math.floor((z + RIM) / PATCH) * n + Math.floor((x + RIM) / PATCH)].dirty = true; };
    const built = new Uint8Array(w.road);
    for (const b of w.buildings) for (let y = b.y; y < b.y + b.h; y++) for (let x = b.x; x < b.x + b.w; x++) built[y * SIZE + x] = 1;
    for (let i = 0; i < this.standing.length; i++) {
      const s = w.node[i] === N.wood && w.amount[i] > 0 && !built[i] ? 1 : 0, c = built[i] ? 1 : 0;
      if (s !== this.standing[i] || c !== this.cleared[i]) { this.standing[i] = s; this.cleared[i] = c; touch(i); }
    }
    let n = 0;
    for (const p of this.plots) if (p.dirty && n++ < 24) { this.plant(p); this.raise(p); }
  }

  /** The tree standing nearest to a spot, within `room` tiles, and how thick it is where an axe meets it. */
  trunk(x: number, z: number, room = 1.1): { x: number; z: number; r: number } | null {
    const n = Math.ceil(SPAN / PATCH), at = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + RIM) / PATCH))); let best: Spot | null = null, thick = 0, d = room * room;
    for (let j = at(z - room); j <= at(z + room); j++) for (let i = at(x - room); i <= at(x + room); i++) for (const k of KINDS) { const g = GIRTH[k]; if (g) for (const s of this.plots[j * n + i].lists[k]) { const q = (s.x - x) ** 2 + (s.z - z) ** 2; if (q < d) { d = q; best = s; thick = g * s.s; } } }
    return best && { x: best.x, z: best.z, r: thick };
  }

  /** How deep in the wood a spot lies, 0 to 1. */
  depth(x: number, z: number): number {
    const n = Math.ceil(SPAN / PATCH), at = (v: number) => Math.max(0, Math.min(n - 1, Math.floor((v + RIM) / PATCH))); let c = 0;
    for (let j = at(z - 2.4); j <= at(z + 2.4); j++) for (let i = at(x - 2.4); i <= at(x + 2.4); i++) for (const k of KINDS) if (GIRTH[k]) for (const s of this.plots[j * n + i].lists[k]) c += Math.max(0, 1 - Math.hypot(s.x - x, s.z - z) / 2.4);
    return Math.min(1, c / 4.5);
  }

  detail(eye: THREE.Vector3, focal: number, rich: number) {
    for (const p of this.plots) {
      const px = focal / Math.max(1, p.ball.center.distanceTo(eye) - PATCH * 0.5), near = px > 27 / rich, m = p.mesh;
      for (const k of KINDS) if (m[k]) m[k]!.visible = near; if (m.far) m.far.visible = !near;
      if (m.grass) m.grass.visible = px > 15 / rich; if (m.flowers) m.flowers.visible = px > 22 / rich; if (m.rock) m.rock.visible = px > 9 / rich; if (m.stump) m.stump.visible = px > 9 / rich;
    }
  }
  dispose() { for (const p of this.plots) for (const m of Object.values(p.mesh)) m!.geometry.dispose(); this.quad.dispose(); for (const m of [this.lit, this.dark, this.farLit, this.farDark]) m.dispose(); }
}
