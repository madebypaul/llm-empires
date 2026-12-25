import { useEffect, useRef, type RefObject } from "react";
import { ringAt } from "../../engine/blight.ts";
import { SIZE } from "../../engine/rules.ts";
import type { GameEvent } from "../../engine/types.ts";
import { Renderer, type Camera, type Scene } from "../map/renderer.ts";
import { settings } from "../settings.ts";
import type { MatchStore } from "../store.ts";
import { direct, scene, type Shot } from "./director.ts";

export interface MapHandle {
  cam: Camera;
  renderer: Renderer | null;
  look(x: number, y: number, z?: number): void;
  /** Glide to a view from straight above, north up, with this many tiles from top to bottom; no number shows the whole map. */
  bird(x: number, y: number, tiles?: number): void;
  zoom(k: number): void;
  /** Turn the view around the point it is looking at, in radians; with no angle, face north again. */
  turn(yaw?: number, tilt?: number): void;
}

interface Props {
  store: MatchStore;
  handle: RefObject<MapHandle | null>;
  follow: boolean;
  /** The empire the director stays with; -1 for whatever matters most. */
  focus?: number;
  onFree: () => void;
  eyes: number;
  mark: GameEvent | null;
  /** Extra things to draw and gestures to claim while a person is playing. */
  extra?: RefObject<Partial<Scene>>;
  onPoint?: (kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean;
  onPick?: (x: number, y: number) => void;
  /** The element filling the part of the view no panel covers. */
  room?: RefObject<HTMLElement | null>;
  /** A backdrop: no gestures, no labels, with the action pushed aside for the text. */
  still?: boolean;
}

const near = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export function MapView({ store, handle, follow, focus = -1, onFree, eyes, mark, extra, onPoint, onPick, room, still }: Props) {
  const box = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null);
  const live = useRef({ follow, focus, eyes, mark, onFree, onPoint, onPick });
  live.current = { follow, focus, eyes, mark, onFree, onPoint, onPick };

  useEffect(() => {
    const el = box.current!, r = new Renderer(el);
    const cam: Camera = { x: SIZE / 2, y: SIZE / 2, z: 6, tilt: 0, yaw: 0 }, goal = { x: cam.x, y: cam.y, z: 0, tilt: 0, yaw: 0 };
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let shot: Shot | null = null, since = -1e9, arrived = false, gliding = false;
    const clamp = () => {
      goal.z = Math.max(r.fit() * 0.9, Math.min(Math.max(70, r.height / 7), goal.z));
      const m = Math.min(SIZE / 2, (r.height / goal.z) * 0.22);
      goal.x = Math.max(m - 6, Math.min(SIZE + 6 - m, goal.x)); goal.y = Math.max(m - 6, Math.min(SIZE + 6 - m, goal.y));
      goal.tilt = Math.max(-0.5, Math.min(0.95, goal.tilt));
    };
    const size = () => { if (!el.clientWidth) return; r.resize(el.clientWidth, el.clientHeight); if (!goal.z) goal.z = cam.z = r.fit() * 1.25; clamp(); };
    const ro = new ResizeObserver(size);
    ro.observe(el); size();
    const free = () => live.current.onFree();
    handle.current = {
      cam, renderer: r,
      bird(x, y, tiles) {
        gliding = true; goal.yaw = cam.yaw! - near(cam.yaw!, 0);
        if (tiles) { goal.x = x; goal.y = y; goal.z = r.height / tiles; goal.tilt = 0.42; } else {
          // The whole map is the land that is still alive: once the blight has closed in, there is nothing to see outside.
          const w = store.world, g = w && w.tick >= (w.blight[0]?.from ?? 1e9) ? ringAt(w.blight, w.tick) : null, all = r.fit() * 0.94;
          goal.x = g ? g.x : SIZE / 2; goal.y = g ? g.y : SIZE / 2; goal.z = g ? Math.max(all, Math.min(26, Math.min(r.width * 0.62, r.height * 0.8) / (g.r * 2))) : all; goal.tilt = 0.42;
        }
        clamp();
      },
      look(x, y, z) { gliding = false; goal.x = x; goal.y = y; if (z) goal.z = z; clamp(); },
      zoom(k) { gliding = false; goal.z *= k; clamp(); free(); },
      turn(yaw, tilt = 0) { if (yaw === undefined) { goal.yaw = cam.yaw! - near(cam.yaw!, 0); goal.tilt = 0; } else { goal.yaw += yaw; goal.tilt += tilt; } clamp(); free(); },
    };

    const direction = (now: number) => {
      const m = live.current.mark, want: Shot = m ? { key: `mark${m.id}`, x: scene(store.world, m).x, y: scene(store.world, m).y, tiles: 18, tight: true } : direct(store.world, live.current.focus);
      // Hold each framing long enough to be read; only a fight may cut in early.
      if (!shot || want.key === shot.key) { if (!shot) since = now; shot = want; } else if (now - since > (want.tight && !shot.tight ? 2500 : 9000) || m) { shot = want; since = now; }
      goal.z = r.height / shot.tiles; goal.x = shot.x; goal.y = shot.y;
      goal.yaw = calm ? 0 : Math.sin(now / 47000) * 0.6; goal.tilt = shot.tiles > 60 ? 0 : -0.13 + (calm ? 0 : Math.sin(now / 31000) * 0.05);
      if (still) {
        if (shot.tiles > 60) goal.z = r.height / 74;
        const side = r.width > 940 ? (r.width * 0.17) / goal.z : 0, down = (r.height * (r.width > 940 ? 0.1 : 0.2)) / goal.z, s = Math.sin(goal.yaw), c = Math.cos(goal.yaw);
        goal.x += -c * side + s * down; goal.y += s * side + c * down;
      }
      clamp();
    };

    let raf = 0, last = performance.now(), looked = 0, open: Scene["room"];
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000); last = now;
      store.frame(dt);
      if (!store.config || !r.width) return;
      const w = store.world, up = veil.current;
      if (!r.prepare(w)) { if (up) { up.hidden = false; (up.lastElementChild as HTMLElement).style.setProperty("--k", String(r.ready)); } return; }
      if (up && !up.hidden) up.hidden = true;
      if (live.current.follow) direction(now);
      if (!arrived && live.current.follow) { Object.assign(cam, goal); arrived = true; }
      // On a long way the camera rises, crosses and comes down again.
      const far = Math.hypot(goal.x - cam.x, goal.y - cam.y), auto = live.current.follow, slow = auto || gliding, k = calm ? 1 : 1 - Math.exp(-dt * (auto ? 1.1 : gliding ? 3.4 : 11)), kz = calm ? 1 : 1 - Math.exp(-dt * (auto ? 1.3 : gliding ? 3.6 : 11));
      const z = slow ? Math.min(goal.z, r.height / (far * 1.2 + 1)) : goal.z;
      if (gliding && far < 0.05 && Math.abs(cam.z / goal.z - 1) < 0.01) gliding = false;
      cam.x += (goal.x - cam.x) * k; cam.y += (goal.y - cam.y) * k; cam.z = Math.exp(Math.log(cam.z) + (Math.log(z) - Math.log(cam.z)) * kz);
      cam.yaw! += (goal.yaw - cam.yaw!) * k; cam.tilt! += (goal.tilt - cam.tilt!) * k;
      const s = settings(); r.quality = s.quality;
      if (room?.current && now - looked > 400) { looked = now; const a = room.current.getBoundingClientRect(), b = el.getBoundingClientRect(); open = [a.left - b.left, a.top - b.top, a.right - b.left, a.bottom - b.top]; }
      r.draw(cam, { world: w, frac: store.t - Math.floor(store.t), eyes: live.current.eyes, mark: live.current.mark, calm, labels: !still && s.names, focus: live.current.focus, room: open, ...extra?.current });
    };
    raf = requestAnimationFrame(loop);
    const quit = () => { cancelAnimationFrame(raf); ro.disconnect(); r.destroy(); if (handle.current?.renderer === r) handle.current = null; };
    if (still) return quit;

    // ---- gestures: drag the ground, wheel or pinch to zoom, right-drag or two fingers to turn, tap to pick
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0, claimed = false, grip: [number, number] | null = null, turning = false, pinch: { d: number; a: number } | null = null;
    const at = (e: { clientX: number; clientY: number }) => { const b = el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const steady = () => { gliding = false; goal.x = cam.x; goal.y = cam.y; goal.z = cam.z; goal.yaw = cam.yaw!; goal.tilt = cam.tilt!; };
    const hand = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x) }; };
    const down = (e: PointerEvent) => {
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y);
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, p); moved = 0;
      turning = e.pointerType === "mouse" && (e.button === 1 || (e.button === 2 && !live.current.onPoint?.("context", NaN, NaN, e)));
      claimed = pts.size === 1 && !turning && !!live.current.onPoint?.("down", wx, wy, e);
      grip = [wx, wy];
      if (pts.size === 2) pinch = hand();
    };
    const move = (e: PointerEvent) => {
      const p = at(e), old = pts.get(e.pointerId);
      if (!old || claimed) { const [wx, wy] = r.toWorld(cam, p.x, p.y); live.current.onPoint?.("move", wx, wy, e); if (old) pts.set(e.pointerId, p); return; }
      pts.set(e.pointerId, p);
      moved += Math.abs(p.x - old.x) + Math.abs(p.y - old.y);
      if (pts.size === 2 && pinch) {
        if (live.current.follow) { steady(); free(); }
        const h = hand();
        goal.z *= h.d / Math.max(1, pinch.d); goal.yaw += near(h.a, pinch.a); goal.tilt -= (p.y - old.y) * 0.0012; pinch = h; moved = 99; clamp();
        return;
      }
      if (moved < 5) return;
      if (live.current.follow) { steady(); free(); } else if (gliding) steady();
      if (turning) { goal.yaw -= (p.x - old.x) * 0.005; goal.tilt += (p.y - old.y) * 0.004; clamp(); return; }
      // The ground stays under the hand.
      const [wx, wy] = r.toWorld(cam, p.x, p.y);
      const most = Math.max(12, (r.height / cam.z) * 0.3), dx = Math.max(-most, Math.min(most, grip![0] - wx)), dy = Math.max(-most, Math.min(most, grip![1] - wy));
      goal.x = cam.x + dx; goal.y = cam.y + dy; clamp(); cam.x = goal.x; cam.y = goal.y;
    };
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y);
      if (claimed) live.current.onPoint?.("up", wx, wy, e);
      else if (moved < 6 && e.type === "pointerup" && e.button === 0) live.current.onPick?.(wx, wy);
      claimed = turning = false; pinch = null;
      const rest = [...pts.values()][0]; if (rest) grip = r.toWorld(cam, rest.x, rest.y);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      if (live.current.follow) { steady(); free(); } else if (gliding) steady();
      const p = at(e), [wx, wy] = r.toWorld(goal, p.x, p.y);
      goal.z *= Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016)); clamp();
      const [nx, ny] = r.toWorld(goal, p.x, p.y), most = Math.max(20, (r.height / goal.z) * 0.35), lim = (v: number) => Math.max(-most, Math.min(most, v));
      goal.x += lim(wx - nx); goal.y += lim(wy - ny); clamp();
    };
    const menu = (e: MouseEvent) => { e.preventDefault(); if (moved > 6) return; const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y); live.current.onPoint?.("context", wx, wy, e); };
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=slider]") || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const step = r.height / goal.z / 7, s = Math.sin(goal.yaw), c = Math.cos(goal.yaw), go = (x: number, y: number) => { if (live.current.follow || gliding) steady(); goal.x += c * x + s * y; goal.y += -s * x + c * y; clamp(); free(); };
      const key = e.key.toLowerCase();
      if (key === "arrowleft" || key === "a") go(-step, 0); else if (key === "arrowright" || key === "d") go(step, 0); else if (key === "arrowup" || key === "w") go(0, -step); else if (key === "arrowdown" || key === "s") go(0, step);
      else if (e.key === "+" || e.key === "=") handle.current?.zoom(1.3); else if (e.key === "-") handle.current?.zoom(1 / 1.3);
      else if (key === "q") handle.current?.turn(-0.26); else if (key === "e") handle.current?.turn(0.26);
      else return;
      e.preventDefault();
    };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("contextmenu", menu); addEventListener("keydown", keys);
    return () => {
      quit(); removeEventListener("keydown", keys);
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel); el.removeEventListener("contextmenu", menu);
    };
  }, [store, handle, extra, room, still]);

  return <><div className={still ? "mapbox still" : "mapbox"} ref={box} role="img" aria-label="Live map of the match. The chronicle describes the same events in words." /><Veil box={veil} /></>;
}

/** Shown for the moment it takes to shape a new landscape. */
export const Veil = ({ box }: { box: RefObject<HTMLDivElement | null> }) => <div className="veil" ref={box} role="status"><p>Raising the land</p><i /></div>;
