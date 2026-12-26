import * as THREE from "three";
import { B, BONES, Flesh, GRIP, PEOPLE, REST, type V3 } from "./flesh.ts";
import { patch } from "./glsl.ts";
import { SHADE } from "./kit.ts";

/*
 * People as they look from beside them. The map draws armies with simple figures; within a few
 * tiles of the eye those are swapped for these, which have joints, faces, hands and proper tools.
 * A pose says where hands and feet go, and the limbs follow.
 */

/** What a person is doing with their body. */
export type Act = "stand" | "guard" | "walk" | "chop" | "mine" | "hammer" | "kneel" | "hoe" | "pick" | "spear" | "bow" | "stab" | "skulk" | "fallen" | "ride" | "lance";
export type Load = "" | "logs" | "sack" | "rocks" | "ore" | "nuggets" | "fruit" | "loot";

/** Numbers of a pose, so that one can melt into the next: hips, turns, feet, hands and what they hold on to. */
const N = { hips: 0, hipTurn: 3, chest: 6, head: 9, footL: 12, footR: 16, handR: 20, alongR: 23, poleR: 26, handL: 29, alongL: 32, poleL: 35, nock: 38 } as const;
export const POSE = 41;
export type Pose = Float32Array;

const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
const ease = (a: number, b: number, v: number) => { const t = Math.max(0, Math.min(1, (v - a) / (b - a))); return t * t * (3 - 2 * t); };
const frac = (v: number) => v - Math.floor(v);
const mix3 = (a: V3, b: V3, t: number): V3 => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

export interface Doing { act: Act; /** Seconds of the match. */ t: number; seed: number; /** Step phase, and how much of a stride is in it. */ walk: number; stride: number; load: Load; tool: string; /** 0 ready to 1 just struck. */ blow: number; /** Shorter steps, for a long dress. */ short?: number; /** 0 a walk, 1 a run. */ run?: number }

const PLANTED = [0.52, 0.37], STRIDE = [0.182, 0.212];
/** How far one full step cycle carries a person as tall as 1: the feet stay put only if the phase is fed with this. */
export const cycle = (run: number, short = 1) => (2 * lerp(STRIDE[0], STRIDE[1], run) * short) / lerp(PLANTED[0], PLANTED[1], run);

/** Where everything goes at this moment. */
export function poseOf(d: Doing, out: Pose = new Float32Array(POSE)): Pose {
  const { t, seed } = d, set = (at: number, v: readonly number[]) => { for (let i = 0; i < v.length; i++) out[at + i] = v[i]; };
  const sway = Math.sin(t * 0.62 + seed * 1.3), breath = Math.sin(t * 1.55 + seed), look = Math.sin(t * 0.33 + seed * 2.1) * 0.75 + Math.sin(t * 0.71 + seed) * 0.35;
  // Standing at ease is the ground every other pose starts from.
  set(N.hips, [sway * 0.011, -0.007, 0]); set(N.hipTurn, [0, 0, sway * 0.02]); set(N.chest, [breath * 0.008 + 0.02, sway * 0.04, -sway * 0.035]); set(N.head, [Math.sin(t * 0.27 + seed) * 0.08, look * 0.62, 0]);
  set(N.footL, [0.064, 0, 0.022, 0]); set(N.footR, [-0.066, 0, -0.026, 0]);
  set(N.handL, [0.146, 0.475, 0.03]); set(N.alongL, [0.05, -0.12, 1]); set(N.poleL, [0.4, 0, -1]); set(N.poleR, [-0.4, 0, -1]); set(N.nock, [0, 0, 0]);
  const long = d.tool === "axe" || d.tool === "pick" || d.tool === "hoe";
  set(N.handR, [-0.15, 0.475, 0.035]); set(N.alongR, long ? [-0.05, -0.72, 0.7] : [-0.05, -0.3, 1]);
  const shaft = (hand: V3, along: V3, gap: number) => { const l = Math.hypot(...along) || 1; set(N.handR, hand); set(N.alongR, along); set(N.handL, [hand[0] + (along[0] / l) * gap, hand[1] + (along[1] / l) * gap, hand[2] + (along[2] / l) * gap]); set(N.alongL, along); };

  const step = Math.min(1, d.stride), run = d.run ?? 0;
  if (step > 0.02 || d.act === "walk" || d.act === "skulk") {
    const A = lerp(STRIDE[0], STRIDE[1], run) * step * (d.short ?? 1), on = lerp(PLANTED[0], PLANTED[1], run), low = d.act === "skulk" ? -0.075 : -0.026 * step * (1 + run * 0.7), foot = (u: number, x: number): number[] => {
      const v = frac(u); if (v < on) { const k = v / on, off = ease(0.72, 1, k); return [x, off * 0.034 * step, A * (1 - 2 * k), off * 0.62 * step]; }
      const k = (v - on) / (1 - on); return [x, (Math.sin(k * Math.PI) * lerp(0.058, 0.13, run) + (1 - k) * 0.034 * (1 - k)) * step, lerp(-A, A, k * k * (3 - 2 * k)) - Math.sin(k * Math.PI) * 0.05 * run * step, lerp(0.75 + run * 0.35, -0.24 + run * 0.16, Math.min(1, k * 1.25)) * step];
    };
    const u = d.walk / 6.2832, s = Math.sin(d.walk), s2 = Math.cos(d.walk * 2);
    set(N.footL, foot(u, 0.05)); set(N.footR, foot(u + 0.5, -0.05));
    set(N.hips, [Math.sin(d.walk + 0.8) * 0.008 * step, low + s2 * lerp(0.007, 0.016, run) * step, 0]); set(N.hipTurn, [0.03 * step, -Math.cos(d.walk) * 0.1 * step, s * 0.025 * step]);
    set(N.chest, [(d.act === "skulk" ? 0.42 : 0.055 + run * 0.1) * Math.max(step, 0.5), Math.cos(d.walk) * 0.17 * step, 0]); set(N.head, [d.act === "skulk" ? -0.32 : -0.02, look * 0.3, 0]);
    const swing = Math.cos(d.walk); const high = 0.5 + run * 0.095 * step, ahead = 0.025 + run * 0.065 * step; set(N.handL, [0.137 - run * 0.012, high + (Math.abs(swing) * 0.016 - swing * run * 0.035) * step, ahead - swing * 0.13 * step]); set(N.alongL, [0, -0.15, 1]);
    if (!long) { set(N.handR, [-0.137 + run * 0.012, high + (Math.abs(swing) * 0.016 + swing * run * 0.035) * step, ahead + swing * 0.13 * step]); set(N.alongR, [0, -0.25, 1]); }
    if (d.act === "skulk") { set(N.handR, [-0.13, 0.52, 0.17]); set(N.alongR, [0.25, 0.1, 1]); set(N.handL, [0.13, 0.56, 0.16]); }
  }
  // Tools ride on the shoulder and loads change how both arms are held, standing or walking.
  if (long && (d.act === "walk" || (d.act === "stand" && !d.load && Math.sin(seed * 5.1) > 0.2))) { set(N.handR, [-0.104, 0.712 + breath * 0.003, 0.138]); set(N.alongR, [-0.02, 0.72, -0.69]); set(N.poleR, [-0.5, -1, 0]); }
  if (d.act === "stand" && !d.load && Math.sin(seed * 3.7) > 0.1) { set(N.handL, [0.112, 0.572, 0.036]); set(N.alongL, [-0.9, -0.3, 0.6]); set(N.poleL, [1, 0.1, -0.35]); }
  if (d.load === "logs") { set(N.handR, [-0.15, 0.845, 0.165]); set(N.alongR, [0.1, 0.1, 1]); set(N.poleR, [-0.6, -1, 0.1]); out[N.chest + 2] += 0.07; out[N.head + 2] += 0.12; }
  else if (d.load === "sack" || d.load === "loot") { set(N.handL, [0.062, 0.85, -0.008]); set(N.alongL, [-0.1, 0.55, -1]); set(N.poleL, [0.5, -0.6, 0.7]); out[N.chest] += 0.17; out[N.head] -= 0.1; }
  else if (d.load) { set(N.handL, [0.112, 0.622, 0.185]); set(N.alongL, [0, 0, 1]); set(N.handR, [-0.112, 0.622, 0.185]); set(N.alongR, [0, 0, 1]); set(N.poleL, [0.7, -0.5, -0.7]); set(N.poleR, [-0.7, -0.5, -0.7]); out[N.chest] -= 0.07; }
  if (step > 0.5 && d.act !== "ride" && d.act !== "lance" && d.act !== "spear" && d.act !== "bow" && d.act !== "stab" && d.act !== "guard" && d.act !== "fallen") return out;

  const at = (T: number) => frac(t / T + seed * 0.37), brace = (z: number, drop: number) => { set(N.footL, [0.075, 0, z, 0]); set(N.footR, [-0.075, 0, -z, 0]); out[N.hips + 1] = -drop; };
  switch (d.act) {
    case "chop": {
      // Up over the right shoulder, a breath, and round into the trunk, where the blade bites and holds.
      const u = at(2.15), up = ease(0, 0.42, u) * (1 - ease(0.55, 0.66, u)), hit = ease(0.57, 0.66, u) * (1 - ease(0.8, 1, u)), rest: [V3, V3] = [[-0.06, 0.56, 0.17], [0, -0.1, 1]], high: [V3, V3] = [[-0.165, 0.83, -0.005], [-0.42, 0.72, -0.6]], bite: [V3, V3] = [[-0.015, 0.545, 0.2], [0.14, -0.3, 0.95]];
      const a = mix3(mix3(rest[0], high[0], up), bite[0], hit), b = mix3(mix3(rest[1], high[1], up), bite[1], hit); if (up > 0.05 && up < 0.95) { a[2] += Math.sin(up * Math.PI) * 0.05; b[0] -= Math.sin(up * Math.PI) * 0.5; }
      brace(0.085, 0.032 + hit * 0.022); shaft(a, b, -0.115); set(N.hipTurn, [0, lerp(-0.05, -0.28, up) + hit * 0.22, 0]); set(N.chest, [0.06 + hit * 0.2 - up * 0.07, -up * 0.62 + hit * 0.26, 0]); set(N.head, [0.12 + hit * 0.05, up * 0.8 - hit * 0.3, 0]); set(N.poleR, [-1, -0.5, -0.4]); set(N.poleL, [0.6, -1, -0.2]); break;
    }
    case "mine": {
      const u = at(2.35), up = ease(0, 0.4, u) * (1 - ease(0.54, 0.66, u)), hit = ease(0.56, 0.67, u) * (1 - ease(0.8, 1, u)), a = mix3(mix3([-0.05, 0.6, 0.2], [-0.075, 0.955, 0.02], up), [-0.045, 0.475, 0.235], hit), b = mix3(mix3([0, 0, 1], [0.05, 0.5, -0.86], up), [0, -0.74, 0.67], hit); if (up > 0.02 && up < 0.98) { const q = Math.sin(up * Math.PI); a[2] += q * 0.11; b[1] += q * 1.1; }
      brace(0.095, 0.03 + hit * 0.055); out[N.hips + 2] = -hit * 0.03; shaft(a, b, -0.12); set(N.hipTurn, [hit * 0.22, 0, 0]); set(N.chest, [0.08 + hit * 0.42 - up * 0.16, -up * 0.12, 0]); set(N.head, [0.2 - hit * 0.12 + up * 0.1, 0, 0]); set(N.poleR, [-1, -0.2, -0.5]); set(N.poleL, [1, -0.2, -0.5]); break;
    }
    case "hammer": case "kneel": {
      // Four knocks, then a look at the work.
      const low = d.act === "kneel", beat = frac(t / 3.4 + seed * 0.37) * 4.6, u = beat < 4 ? frac(beat) : 0, up = beat < 4 ? ease(0, 0.5, u) * (1 - ease(0.62, 0.78, u)) : 0.15, y = low ? 0.2 : 0.69, z = low ? 0.25 : 0.215;
      shaft(mix3([-0.055, y, z], [-0.125, y + 0.15, z - 0.075], up), mix3([0.18, -0.06, 1], [0.05, 0.85, 0.5], up), 0); set(N.handL, [0.045, y - 0.035, z + 0.13]); set(N.alongL, [-1, 0.25, 0.2]); set(N.poleL, [0.8, -0.7, -0.3]); set(N.poleR, [-0.9, -0.6, -0.5]);
      if (low) { set(N.hips, [0, -0.235, -0.03]); set(N.footL, [0.075, 0, 0.13, 0]); set(N.footR, [-0.07, 0.045, -0.215, 1.25]); set(N.hipTurn, [0.12, 0, 0]); set(N.chest, [0.42, -up * 0.12, 0]); set(N.head, [0.2, 0.1, 0]); }
      else { brace(0.055, 0.016); set(N.chest, [0.09 + breath * 0.005, -0.08 - up * 0.14, 0]); set(N.head, beat < 4 ? [0.24, 0.12, 0] : [0, look * 0.6, 0]); } break;
    }
    case "hoe": {
      const u = at(1.9), up = ease(0, 0.36, u) * (1 - ease(0.42, 0.54, u)), pull = ease(0.58, 0.95, u) * (1 - ease(0.95, 1, u));
      brace(0.095, 0.035); shaft(mix3(mix3([-0.05, 0.535, 0.165], [-0.075, 0.7, 0.13], up), [-0.05, 0.545, 0.05], pull), mix3(mix3([0, -0.86, 0.6], [0, -0.05, 1], up), [0, -0.95, 0.42], pull), -0.185); set(N.chest, [0.34 - up * 0.2 + pull * 0.04, -0.12, 0]); set(N.hipTurn, [0.1, 0, 0]); set(N.head, [0.16, 0, 0]); set(N.poleR, [-1, -0.4, -0.4]); set(N.poleL, [0.9, 0.1, -0.5]); break;
    }
    case "pick": {
      const u = frac(t / 1.7 + seed * 0.3), r = Math.sin(u * 6.2832), g = (k: number): V3 => mix3([0.09, 0.39, 0.155], [0.07, 0.43 + Math.sin(t * 0.9 + seed + k) * 0.06, 0.335], k > 0 ? 0.5 + r / 2 : 0.5 - r / 2);
      brace(0.05, 0.085); out[N.hips + 2] = -0.055; set(N.hipTurn, [0.34, 0, 0]); set(N.chest, [0.52, r * 0.09, 0]); set(N.head, [-0.12, r * 0.14, 0]); const l = g(1), q = g(-1); set(N.handL, l); set(N.handR, [-q[0], q[1], q[2]]); set(N.alongL, [-0.6, 0.2, 1]); set(N.alongR, [0.6, 0.2, 1]); break;
    }
    case "guard": set(N.handR, [-0.168, 0.655, 0.085]); set(N.alongR, [-0.015, 1, 0.015]); set(N.poleR, [-0.8, -0.8, -0.4]); set(N.handL, [0.13, 0.565, 0.115]); set(N.alongL, [-0.2, 0.55, 1]); set(N.poleL, [0.7, -0.3, -1]); break;
    case "spear": {
      const k = d.blow, z = lerp(-0.005, 0.27, k), jig = Math.sin(t * 2.3 + seed) * 0.012;
      if (step < 0.5) { set(N.footL, [0.06, 0, 0.13 + k * 0.05, 0]); set(N.footR, [-0.075, 0, -0.13, 0.12 + k * 0.3]); out[N.hips + 1] = -0.052; out[N.hips + 2] = k * 0.055 + jig; }
      set(N.hipTurn, [0.04, -0.34 + k * 0.4, 0]); set(N.chest, [0.14 + k * 0.1, -0.24 + k * 0.42, 0]); set(N.head, [0.02, 0.5 - k * 0.62, 0]); set(N.handR, [-0.125, 0.655 + jig, z]); set(N.alongR, [0.1, -0.02, 1]); set(N.poleR, [-0.8, -0.1, -1]); set(N.handL, [0.075, 0.66 + jig, 0.2 - k * 0.05]); set(N.alongL, [-0.75, 0.75, 0.35]); set(N.poleL, [1, -0.45, 0.1]); break;
    }
    case "stab": { const k = d.blow; if (step < 0.5) { set(N.footL, [0.06, 0, 0.12, 0]); set(N.footR, [-0.07, 0, -0.12, 0.15]); out[N.hips + 1] = -0.06; } set(N.chest, [0.24, k * 0.5 - 0.2, 0]); set(N.head, [-0.06, 0.12 - k * 0.3, 0]); set(N.handR, mix3([-0.13, 0.6, 0.08], [-0.02, 0.69, 0.34], k)); set(N.alongR, [0.15, 0.2, 1]); set(N.handL, [0.1, 0.66, 0.2]); break; }
    case "bow": {
      // Loose, reach back for the next arrow, lay it on the string and draw to the cheek.
      const k = 1 - d.blow, fetch = ease(0.06, 0.26, k) * (1 - ease(0.34, 0.54, k)), lay = ease(0.34, 0.54, k), draw = ease(0.56, 0.86, k), hold = Math.sin(t * 5 + seed) * 0.0015, L: V3 = [0.085, lerp(0.7, 0.815, lay) + hold, lerp(0.3, 0.4, lay)];
      if (step < 0.5) { set(N.footL, [0.03, 0, 0.115, 0]); set(N.footR, [-0.05, 0, -0.115, 0]); out[N.hips + 1] = -0.018; } set(N.hipTurn, [0, -0.72, 0]); set(N.chest, [0, -0.62, 0.03 * draw]); set(N.head, [0.02, 1.24 - fetch * 0.2, 0]);
      const cheek: V3 = [-0.03, 0.852, 0.075], nock: V3 = [0.055, 0.815, 0.3], past: V3 = [-0.1, 0.85, 0.005], R = mix3(mix3(mix3(past, [-0.085, 0.93, -0.12], fetch), nock, lay), cheek, draw); set(N.handL, L); set(N.alongL, [0.05, 1, lerp(0.35, 0.02, lay)]); set(N.poleL, [0.7, -0.6, 0]); set(N.handR, R); const to: V3 = [L[0] - R[0], L[1] - R[1], L[2] - R[2]]; set(N.alongR, fetch > 0.4 ? [0.3, -0.8, 0.3] : to); set(N.poleR, [-1, 0.35, -0.3]);
      set(N.nock, lay > 0.6 ? [R[0], R[1], R[2]] : [L[0] - 0.02, L[1], L[2] - 0.055]); break;
    }
    case "ride": case "lance": {
      // In the saddle: knees forward, heels down, giving with the horse at every stride.
      const bob = Math.sin(d.walk * 2) * step, k = d.act === "lance" ? d.blow : 0; set(N.hips, [0, bob * 0.012, 0]); set(N.hipTurn, [-0.05, 0, 0]); set(N.chest, [0.07 + step * 0.1 + bob * 0.03 + k * 0.16, d.act === "lance" ? -0.12 + k * 0.3 : 0, 0]); set(N.head, [-0.04, look * 0.4, 0]);
      set(N.footL, [0.205, 0.165, 0.085, -0.16]); set(N.footR, [-0.205, 0.165, 0.085, -0.16]);
      set(N.handL, [0.045, 0.61 + bob * 0.008, 0.225]); set(N.alongL, [-0.3, 0.2, 1]); set(N.poleL, [0.7, -0.6, -0.6]);
      if (d.tool) { set(N.handR, mix3([-0.185, 0.62, 0.07], [-0.15, 0.66, 0.27], k)); set(N.alongR, mix3([-0.04, 0.96, 0.28], [0.06, 0.02, 1], Math.max(k, d.act === "lance" ? 0.86 : 0))); set(N.poleR, [-0.8, -0.6, -0.5]); }
      else { set(N.handR, [-0.045, 0.6 + bob * 0.008, 0.215]); set(N.alongR, [0.3, 0.2, 1]); set(N.poleR, [-0.7, -0.6, -0.6]); }
      break;
    }
    case "fallen": set(N.hips, [0, 0, 0]); set(N.hipTurn, [0, 0, 0.05]); set(N.chest, [-0.04, Math.sin(seed) * 0.25, 0]); set(N.head, [-0.1, Math.sin(seed * 2) * 0.9, 0]); set(N.footL, [0.1, 0, 0.02, 0.5]); set(N.footR, [-0.075, 0.075, 0.03, 0.6]); set(N.handL, [0.3, 0.6, 0.01]); set(N.handR, [-0.26, 0.98, 0.0]); set(N.alongR, [-0.3, 0.5, 1]); set(N.poleL, [1, 0, 0]); set(N.poleR, [-1, 0, 0]); break;
  }
  return out;
}

/** One pose on its way into another. */
export function blend(from: Pose, to: Pose, k: number, out: Pose = to): Pose { for (let i = 0; i < POSE; i++) out[i] = from[i] + (to[i] - from[i]) * k; return out; }

// ---- from hands and feet to bones

const v3 = () => new THREE.Vector3(), Q = () => new THREE.Quaternion();
const rest = REST.map((p) => new THREE.Vector3(...p)), grip = new THREE.Vector3(...GRIP), joint = REST.map(v3), turn = REST.map(Q), eul = new THREE.Euler(0, 0, 0, "YXZ"), local = Q(), m1 = new THREE.Matrix4(), m2 = new THREE.Matrix4();
const X = v3(), Y = v3(), Z = v3(), T = v3(), S = v3(), dir = v3(), pole = v3(), mid = v3(), low = v3(), W = new THREE.Matrix4(), body = Q(), out4 = new THREE.Matrix4(), pos = v3(), sc = v3(), one = new THREE.Vector3(1, 1, 1), to4 = v3();
/** The turn that brings a limb's resting direction and bend onto the wanted ones. */
const frames = new Map<number, THREE.Quaternion>();
const basis = (d: THREE.Vector3, p: THREE.Vector3, q: THREE.Quaternion) => { Y.copy(d).normalize(); Z.copy(p).addScaledVector(Y, -p.dot(Y)).normalize(); X.crossVectors(Y, Z); m1.makeBasis(X, Y, Z); return q.setFromRotationMatrix(m1); };
for (const b of [B.armL, B.foreL, B.armR, B.foreR, B.legL, B.shinL, B.legR, B.shinR]) frames.set(b, basis(v3().subVectors(rest[b + 1], rest[b]), new THREE.Vector3(0, 0, b < B.legL ? -1 : 1), Q()).invert());
const aim = (b: number, d: THREE.Vector3, p: THREE.Vector3) => { basis(d, p, turn[b]).multiply(frames.get(b)!); };

/** Bend a limb of two bones so that its end reaches a point, the joint between them pointing along the pole. */
function reach(b: number, to: THREE.Vector3, p: THREE.Vector3) {
  const s = joint[b], a = rest[b].distanceTo(rest[b + 1]), c = rest[b + 1].distanceTo(rest[b + 2]);
  dir.subVectors(to, s); const d = Math.max(Math.abs(a - c) + 0.01, Math.min((a + c) * 0.998, dir.length())); dir.normalize();
  const x = (a * a - c * c + d * d) / (2 * d), h = Math.sqrt(Math.max(0, a * a - x * x)); mid.copy(p).addScaledVector(dir, -p.dot(dir)); if (mid.lengthSq() < 1e-8) mid.set(0, 0, 1); mid.normalize();
  joint[b + 1].copy(s).addScaledVector(dir, x).addScaledVector(mid, h); joint[b + 2].copy(s).addScaledVector(dir, d);
  const bend = S.copy(mid); aim(b, low.subVectors(joint[b + 1], s), bend); aim(b + 1, low.subVectors(joint[b + 2], joint[b + 1]), bend);
}
const carried = (b: number, by: number) => { joint[b].subVectors(rest[b], rest[by]).applyQuaternion(turn[by]).add(joint[by]); };
const spin = (p: Pose, at: number) => local.setFromEuler(eul.set(p[at], p[at + 1], p[at + 2]));

/** Write the bones of one person, in world space, as rows of numbers for the graphics card. */
export function bones(p: Pose, place: { x: number; y: number; z: number; yaw: number; size: number; fall?: number }, data: Float32Array, at: number) {
  joint[B.hips].set(p[0], REST[0][1] + p[1], p[2]); turn[B.hips].copy(spin(p, N.hipTurn));
  carried(B.chest, B.hips); turn[B.chest].copy(turn[B.hips]).multiply(spin(p, N.chest));
  carried(B.head, B.chest); turn[B.head].copy(turn[B.chest]).multiply(spin(p, N.head));
  for (const s of [0, 1]) {
    const b = s ? B.armR : B.armL, o = s ? N.handR : N.handL, h = b + 2; carried(b, B.chest);
    pole.set(p[o + 6], p[o + 7], p[o + 8]); T.set(p[o], p[o + 1], p[o + 2]); const to = pos.copy(T), along = sc.set(p[o + 3], p[o + 4], p[o + 5]).normalize();
    // The fist closes on the shaft; the wrist goes where that puts it.
    low.subVectors(T, joint[b]).normalize();
    for (let i = 0; i < 3; i++) { Z.copy(along); Y.copy(low).negate().addScaledVector(Z, low.dot(Z)); if (Y.lengthSq() < 1e-6) Y.set(0, 1, 0); Y.normalize(); X.crossVectors(Y, Z); m1.makeBasis(X, Y, Z); turn[h].setFromRotationMatrix(m1); to.copy(grip).applyQuaternion(turn[h]).negate().add(T); reach(b, to, pole); low.subVectors(joint[h], joint[b + 1]).normalize(); }
  }
  for (const s of [0, 1]) {
    const b = s ? B.legR : B.legL, o = s ? N.footR : N.footL; carried(b, B.hips); pole.set(s ? -0.16 : 0.16, 0, 1); const pitch = p[o + 3], r = rest[b + 2];
    // On a raised heel the foot turns about its toes.
    const toe = 0.075; to4.set(p[o], p[o + 1] + r.y * Math.cos(pitch) + Math.sin(Math.max(0, pitch)) * toe, p[o + 2] + r.z + Math.sin(pitch) * r.y - 0 + (1 - Math.cos(pitch)) * toe);
    reach(b, to4, pole); turn[b + 2].setFromEuler(eul.set(pitch, s ? -0.16 : 0.16, 0));
  }
  // The middle of the bowstring: drawn back by a hand, or straight between the tips.
  if (p[N.nock + 1] > 0.01) joint[B.free].set(p[N.nock], p[N.nock + 1], p[N.nock + 2]); else joint[B.free].set(0, GRIP[1] + 0.052, GRIP[2]).applyQuaternion(turn[B.handL]).add(joint[B.handL]);
  turn[B.free].identity();
  body.setFromEuler(eul.set(-(place.fall ?? 0) * 1.52, place.yaw, 0)); W.compose(pos.set(place.x, place.y, place.z), body, sc.setScalar(place.size));
  for (let b = 0; b < BONES; b++) {
    out4.compose(joint[b], turn[b], one).multiply(m2.makeTranslation(-rest[b].x, -rest[b].y, -rest[b].z)).premultiply(W); const e = out4.elements, o = at + b * 12;
    data[o] = e[0]; data[o + 1] = e[4]; data[o + 2] = e[8]; data[o + 3] = e[12]; data[o + 4] = e[1]; data[o + 5] = e[5]; data[o + 6] = e[9]; data[o + 7] = e[13]; data[o + 8] = e[2]; data[o + 9] = e[6]; data[o + 10] = e[10]; data[o + 11] = e[14];
  }
}

// ---- paint

const V_PARS = /* glsl */ `uniform highp sampler2D uBones; attribute vec3 aCol, aLoc, aBone; attribute float aMat, iRow; attribute vec4 iTint, iSkin, iHair;
  varying vec3 vCol, vLoc, vRest; varying vec4 vTint, vSkin, vHair; varying float vMat;
  mat4 boneAt(float b) { int x = int(b + 0.5) * 3, y = int(iRow + 0.5); vec4 p = texelFetch(uBones, ivec2(x, y), 0), q = texelFetch(uBones, ivec2(x + 1, y), 0), r = texelFetch(uBones, ivec2(x + 2, y), 0); return mat4(p.x, q.x, r.x, 0.0, p.y, q.y, r.y, 0.0, p.z, q.z, r.z, 0.0, p.w, q.w, r.w, 1.0); }`;
const V_NORMAL = /* glsl */ `mat4 bm = boneAt(aBone.x); if (aBone.z > 0.002) bm = bm * (1.0 - aBone.z) + boneAt(aBone.y) * aBone.z; objectNormal = normalize(mat3(bm) * normal);`;
const V_MAIN = /* glsl */ `transformed = (bm * vec4(position, 1.0)).xyz; vCol = aCol; vLoc = aLoc; vRest = position; vTint = iTint; vSkin = iSkin; vHair = iHair; vMat = aMat;`;
const F_PARS = /* glsl */ `varying vec3 vCol, vLoc, vRest; varying vec4 vTint, vSkin, vHair; varying float vMat; float kH, kGloss, kSkin; vec3 kEye;`;
const F_COLOR = /* glsl */ `
  if (vTint.a < 0.99) { ivec2 g = ivec2(gl_FragCoord.xy) % 2; if (vTint.a < (float(g.x + g.y * 2) + 0.5) * 0.25) discard; }
  vec2 u = vLoc.xy, uo = u * 3.0 + vLoc.z * vec2(37.0, 11.0); int m = int(vMat + 0.5); vec3 c = vCol; kH = 0.0; kGloss = 0.0; kSkin = 0.0; kEye = vec3(0.0);
  float kp = length(fwidth(u)), fine = 1.0 - smoothstep(0.00025, 0.0008, kp), near = 1.0 - smoothstep(0.0012, 0.006, kp), big = n1(uo * 0.35), mid = n1(uo * 1.6), tiny = n1(uo * 7.0);
  if (m == 0) { c *= vSkin.rgb; c = mix(vec3(dot(c, vec3(0.35, 0.5, 0.15))), c, 0.74) * (0.64 + mid * 0.12 + tiny * 0.07 * near); kH = tiny * 0.0004 * near; kSkin = 1.0; kGloss = 0.10; }
  else if (m == 1) { float s = n1(vec2(u.x * 26.0, u.y * 2.2) + vLoc.z), s2 = n1(vec2(u.x * 9.0, u.y * 0.9)); c = vHair.rgb * (0.16 + s * 0.42 + s2 * 0.30); kH = (s * 0.5 + s2) * 0.0024 * near; kGloss = 0.16; }
  else if (m == 2 || m == 3) {
    if (m == 2) { c = vTint.rgb; c = mix(vec3(dot(c, vec3(0.3, 0.55, 0.15))), c, 0.74) * 0.31; }
    float wv = sin(u.x * 1150.0) * sin(u.y * 1150.0), slub = n1(vec2(u.x * 2.0, u.y * 40.0)) * 0.5 + n1(vec2(u.x * 40.0, u.y * 2.0)) * 0.5, fold = n1(vec2(u.x * 5.5, u.y * 0.8) + vLoc.z * 3.0);
    c *= (0.50 + big * 0.20 + fold * 0.34 + (slub - 0.5) * 0.26 * near + wv * 0.09 * fine) * (m == 3 ? 0.74 : 1.0); kH = wv * 0.00022 * fine + fold * 0.009 + slub * 0.0007 * near;
    // Work leaves its marks: faded where cloth rubs, dirty toward the hem.
    c = mix(c, c * vec3(1.18, 1.14, 1.06) + 0.012, smoothstep(0.58, 0.8, mid) * 0.35); c = mix(c, vec3(0.145, 0.108, 0.070), smoothstep(0.30, 0.02, vRest.y + (mid - 0.5) * 0.16) * 0.62);
  }
  else if (m == 4) { float cr = texture2D(uNoise, uo * 1.4).a; c *= 0.58 + mid * 0.42 + tiny * 0.22 * near; c *= mix(1.0, 0.72 + smoothstep(0.0, 0.18, cr) * 0.32, near); kH = (cr * 0.6 + tiny * 0.4) * 0.0022 * near; kGloss = 0.14; c = mix(c, vec3(0.145, 0.108, 0.070), smoothstep(0.085, 0.0, vRest.y + (mid - 0.5) * 0.09) * 0.75); }
  else if (m == 5) { float sc = n1(vec2(uo.x * 9.0 + uo.y * 2.0, uo.y * 1.1)); c *= 0.34 + mid * 0.32 + sc * 0.18 * near; c = mix(c, vec3(0.16, 0.085, 0.045), smoothstep(0.66, 0.9, mid + (tiny - 0.5) * 0.4) * 0.55); kH = (sc * 0.4 + mid * 0.6) * 0.0016; kGloss = 1.0; }
  else if (m == 6) { float gr = n1(vec2(uo.x * 5.0 + mid * 0.2, uo.y * 0.32)); c *= 0.36 + gr * 0.62 + mid * 0.12; kH = gr * 0.0011 * near; }
  else if (m == 7) { vec2 q = u * vec2(150.0, 170.0); q.x += mod(floor(q.y), 2.0) * 0.5; vec2 f = fract(q) - 0.5; float d = length(f * vec2(1.0, 1.15)), ring = smoothstep(0.17, 0.27, d) * smoothstep(0.52, 0.40, d); float mf = 1.0 - smoothstep(0.0022, 0.0062, kp); c *= mix(0.62 + mid * 0.26, 0.20 + ring * 1.05 + mid * 0.2, mf); kH = ring * 0.0034 * mf; kGloss = 0.42 * mix(0.6, 0.35 + ring, mf); }
  else if (m == 8) {
    // The eye: white, iris and pupil, with a glance to the side now and then, and a blink.
    vec3 d = vCol * 2.0 - 1.0; float glance = sin(floor(uTime * 0.45 + vSkin.a * 9.0) * 7.3 + vSkin.a * 40.0); vec2 q = d.xy - vec2(glance * 0.16, 0.0); float r = length(q); c = mix(vec3(0.60, 0.56, 0.52), vec3(0.40, 0.24, 0.20), smoothstep(0.55, 1.0, abs(d.x)) * 0.6);
    vec3 iris = vSkin.a < 0.45 ? vec3(0.165, 0.085, 0.035) : vSkin.a < 0.72 ? vec3(0.12, 0.20, 0.27) : vec3(0.13, 0.17, 0.08); if (d.z > 0.0) { c = mix(iris * (0.6 + n1(vec2(atan(q.y, q.x) * 0.9, 0.3)) * 0.9), c, smoothstep(0.44, 0.50, r)); c *= mix(1.0, 0.25, smoothstep(0.06, 0.0, abs(r - 0.47))); c *= smoothstep(0.15, 0.20, r); }
    float bl = fract(uTime * 0.21 + vSkin.a * 7.0); if (bl < 0.028) { c = vSkin.rgb * 0.72; } else kEye = vec3(1.0);
  }
  else if (m == 9) { vec2 q = u * vec2(170.0, 260.0); float over = mod(floor(q.x) + floor(q.y), 2.0), th = sin(q.y * 3.1416); c *= mix(0.52 + mid * 0.3, 0.30 + over * 0.30 + abs(th) * 0.26 + tiny * 0.14, 1.0 - smoothstep(0.002, 0.007, kp)); kH = (over + abs(th)) * 0.0006 * near; }
  else if (m == 10) { float rg = n1(vec2(uo.x * 3.4 + mid * 0.5, uo.y * 0.55)), ck = texture2D(uNoise, vec2(uo.x * 1.5, uo.y * 0.4)).a; c *= 0.30 + rg * 0.95 + smoothstep(0.0, 0.2, ck) * 0.18; c = mix(c, vec3(0.085, 0.10, 0.04), smoothstep(0.58, 0.78, big) * 0.6); kH = (rg + ck * 0.4) * 0.010; }
  else { c *= 0.5 + mid * 0.6 + tiny * 0.25; kH = tiny * 0.004; }
  if (m != 8) c *= 1.0 - uRain * 0.22 * (1.0 - uSnow);
  diffuseColor.rgb = c;`;
const F_NORMAL = /* glsl */ `if (kH != 0.0) { float hx = dFdx(kH), hy = dFdy(kH); vec3 bx = dFdx(-vViewPosition), by = dFdy(-vViewPosition); float us = 1.0 / max(length(dFdx(vWp)), 1e-7) * length(dFdx(vRest)); bx *= us; by *= us; vec3 r1 = cross(by, normal), r2 = cross(normal, bx); float bd = dot(bx, r1) * faceDirection; vec3 bent = abs(bd) * normal - sign(bd) * (hx * r1 + hy * r2) * 0.62; if (dot(bent, bent) > 0.0) normal = normalize(mix(normal, normalize(bent), 0.85)); }`;
const F_LIGHT = /* glsl */ `{ vec3 wn = inverseTransformDirection(normal, viewMatrix), kv = normalize(uEye - vWp); float nl = dot(wn, uSun), shade = cloudShade(vWp.xz), rim = pow(1.0 - max(dot(wn, kv), 0.0), 3.0);
  // Light goes a little way into skin and comes out red at the edge of the shadow.
  outgoingLight += kSkin * diffuseColor.rgb * vec3(0.62, 0.17, 0.09) * uSunCol * smoothstep(-0.35, 0.05, nl) * smoothstep(0.45, 0.0, nl) * 0.05 * shade;
  outgoingLight += diffuseColor.rgb * (uZenith * 0.5 + uHorizon * 0.35) * rim * 0.55;
  if (kGloss > 0.0) { vec3 kr = reflect(-kv, wn); float hot = pow(max(dot(kr, uSun), 0.0), mix(14.0, 34.0, kGloss)); outgoingLight += mix(vec3(0.05), diffuseColor.rgb, kGloss) * (skyColor(normalize(vec3(kr.x, abs(kr.y), kr.z))) * kGloss * 0.75 + reflectedLight.directDiffuse * hot * 2.2 * kGloss + uSunCol * hot * 0.10 * kGloss * shade); }
  if (kEye.x > 0.0) { vec3 kr = reflect(-kv, wn); outgoingLight += uSunCol * pow(max(dot(kr, normalize(uSun + vec3(0.0, 0.25, 0.0))), 0.0), 60.0) * 0.5 + (uHorizon + uZenith) * pow(max(dot(kr, normalize(kv + vec3(0.25, 0.75, 0.1))), 0.0), 90.0) * 0.35; } }`;

// ---- who they are

const SKINS = ["#c98f6d", "#b97d5b", "#d3a07f", "#a86d4b", "#8a5638", "#6b412a", "#dcae90", "#7b4a2f"], HAIRS = ["#3a2616", "#1d1510", "#6b4524", "#8d6d48", "#6e3a20", "#8d8880", "#4a3a2c", "#a08a66"];
const pickBy = (id: number, k: number, n: number) => Math.floor(frac(Math.sin(id * 12.9898 + k * 78.233) * 43758.5453) * n);

export interface Person { body: string; wear: string[]; skin: THREE.Color; hair: THREE.Color; tall: number; seed: number; woman: boolean }
/** The same villager always looks the same. */
export function personOf(type: string, id: number): Person {
  const woman = type === "villager" && pickBy(id, 1, 2) === 0, wear: string[] = [], hat = pickBy(id, 2, 6);
  let body = "man";
  if (type === "villager") { if (woman) { body = "woman"; wear.push(hat < 3 ? "kerchief" : "locks"); if (hat === 5) wear.push("straw"); } else { if (hat < 3) wear.push("straw"); wear.push("hair"); if (pickBy(id, 3, 5) < 3) wear.push("beard"); } }
  else if (type === "spearman") { body = "soldier"; wear.push("helm", "shield"); if (pickBy(id, 3, 3)) wear.push("beard"); }
  else if (type === "archer") { body = "ranger"; wear.push(hat < 4 ? "hood" : "hair", "quiver", "bow", "string"); if (pickBy(id, 3, 3) === 0) wear.push("beard"); }
  else if (type === "knight") { body = "soldier"; wear.push("helm", "shield"); if (pickBy(id, 3, 2)) wear.push("beard"); }
  else if (type === "scout") { body = "ranger"; wear.push("hood", "cloak"); if (pickBy(id, 3, 3) === 0) wear.push("beard"); }
  else if (type === "thief") { body = "ranger"; wear.push("hood", "cloak"); }
  return { body, wear, skin: new THREE.Color(SKINS[pickBy(id, 4, SKINS.length)]), hair: new THREE.Color(HAIRS[pickBy(id, 5, HAIRS.length)]), tall: (woman ? 0.945 : 1) * (0.965 + pickBy(id, 6, 8) * 0.01), seed: frac(id * 0.6180339), woman };
}
/** Those drawn in full; boats and engines keep their map figures. */
export const CLOSE = new Set(["villager", "spearman", "archer", "thief", "scout", "knight"]);
/** Whoever rides, and what: the horse is one shape, its rider a person sitting at `SADDLE`. */
export const MOUNT: Record<string, string | undefined> = { scout: "steed", knight: "charger" };
export const SADDLE = { up: 0.5, back: -0.04, tall: 0.95 };

PEOPLE.string = (f) => { const w = REST[B.handL], tip = (s: number): V3 => [w[0], w[1] + GRIP[1] + 0.052, w[2] + GRIP[2] + s * 0.36]; for (const s of [1, -1]) f.loft([{ at: tip(s), r: [0.0013, 0.0013], b: [B.handL, B.free, 0] }, { at: [0, 0, s * 0.0005], r: [0.0013, 0.0013], b: [B.handL, B.free, 1] }], { m: 3, c: "#e4dcc8", n: 5, sub: 1 }); };

const ROWS = 224;
interface Piece { geo: THREE.InstancedBufferGeometry; mesh: THREE.Mesh; row: THREE.InstancedBufferAttribute; tint: THREE.InstancedBufferAttribute; skin: THREE.InstancedBufferAttribute; hair: THREE.InstancedBufferAttribute; n: number }

/** Everyone near enough to have a face. */
export class Throng {
  readonly group = new THREE.Group();
  private data = new Float32Array(BONES * 12 * ROWS); private tex: THREE.DataTexture; private lit: THREE.Material; private dark: THREE.Material;
  private pieces = new Map<string, Piece>(); private rows = 0; private todo: string[];
  constructor() {
    this.tex = new THREE.DataTexture(this.data, BONES * 3, ROWS, THREE.RGBAFormat, THREE.FloatType); this.tex.needsUpdate = true;
    const uniforms = { uBones: { value: this.tex } };
    this.lit = patch(new THREE.MeshPhongMaterial({ color: 0xffffff, side: THREE.DoubleSide, shininess: 20, specular: 0x000000 }), { key: "people", vPars: V_PARS, vNormal: V_NORMAL, vMain: V_MAIN, fPars: F_PARS, fColor: F_COLOR, fNormal: F_NORMAL, fLight: F_LIGHT, uniforms });
    this.dark = patch(new THREE.MeshDepthMaterial({ side: THREE.DoubleSide }), { key: "people", vPars: V_PARS, vNormal: V_NORMAL, vMain: V_MAIN, uniforms }, true);
    this.todo = Object.keys(PEOPLE).flatMap((k) => [`${k}/1`, `${k}/0`]);
  }
  /** Make one of the pieces nobody has needed yet, so that the first visit to the ground does not stall. */
  warm() { const k = this.todo.pop(); if (k && !this.pieces.has(k)) this.piece(k); return this.todo.length > 0; }
  get full() { return this.rows >= ROWS; }

  private piece(key: string): Piece {
    const had = this.pieces.get(key); if (had) return had;
    const [name, close] = key.split("/"), f = new Flesh(close === "1" ? 1 : 0.42); PEOPLE[name](f); const g = f.geometry(), geo = new THREE.InstancedBufferGeometry(); geo.index = g.index; for (const k in g.attributes) geo.setAttribute(k, g.attributes[k]);
    const at = (n: string, k: number) => { const a = new THREE.InstancedBufferAttribute(new Float32Array(ROWS * k), k); a.setUsage(THREE.DynamicDrawUsage); geo.setAttribute(n, a); return a; };
    const mesh = new THREE.Mesh(geo, this.lit); mesh.customDepthMaterial = this.dark; mesh.frustumCulled = false; mesh.castShadow = mesh.receiveShadow = true; mesh.layers.enable(SHADE); mesh.visible = false; this.group.add(mesh);
    const p = { geo, mesh, row: at("iRow", 1), tint: at("iTint", 4), skin: at("iSkin", 4), hair: at("iHair", 4), n: 0 }; this.pieces.set(key, p); return p;
  }
  start() { this.rows = 0; for (const p of this.pieces.values()) p.n = 0; }
  add(who: Person, tool: string, load: Load, pose: Pose, place: { x: number; y: number; z: number; yaw: number; size: number; fall?: number }, tint: THREE.Color, solid: number, fine: boolean) {
    if (this.full) return false;
    const row = this.rows++, detail = fine ? "/1" : "/0"; place.size *= who.tall; bones(pose, place, this.data, row * BONES * 12); place.size /= who.tall;
    const put = (name: string) => { const p = this.piece(name + detail), i = p.n++; p.row.array[i] = row; p.tint.array.set([tint.r, tint.g, tint.b, solid], i * 4); p.skin.array.set([who.skin.r, who.skin.g, who.skin.b, who.seed], i * 4); p.hair.array.set([who.hair.r, who.hair.g, who.hair.b, 1], i * 4); };
    put(who.body); for (const w of who.wear) if (!(load === "sack" && w === "cloak")) put(w); if (tool && (!load || load === "logs" ? !load : load === "sack" || load === "loot")) put(tool);
    if (load === "rocks" || load === "ore" || load === "nuggets" || load === "fruit") put("basket"); if (load) put(load);
    return true;
  }
  finish() {
    for (const p of this.pieces.values()) { p.geo.instanceCount = p.n; p.mesh.visible = p.n > 0; if (!p.n) continue; for (const [a, k] of [[p.row, 1], [p.tint, 4], [p.skin, 4], [p.hair, 4]] as const) { a.clearUpdateRanges(); a.addUpdateRange(0, p.n * k); a.needsUpdate = true; } }
    if (this.rows) this.tex.needsUpdate = true;
  }
  dispose() { for (const p of this.pieces.values()) p.geo.dispose(); this.lit.dispose(); this.dark.dispose(); this.tex.dispose(); }
}
