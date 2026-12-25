import { useEffect, useRef, type RefObject } from "react";
import { SIZE, TPS } from "../../engine/rules.ts";
import type { GameEvent, World } from "../../engine/types.ts";
import { Renderer, type Camera, type Scene } from "../map/renderer.ts";
import type { MatchStore } from "../store.ts";

export interface MapHandle {
  cam: Camera;
  renderer: Renderer | null;
  look(x: number, y: number, z?: number): void;
  zoom(k: number): void;
}

interface Props {
  store: MatchStore;
  handle: RefObject<MapHandle | null>;
  follow: boolean;
  onFree: () => void;
  eyes: number;
  mark: GameEvent | null;
  /** Extra things to draw and gestures to claim while a person is playing. */
  extra?: RefObject<Partial<Scene> & { grab?: boolean }>;
  onPoint?: (kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean;
  onPick?: (x: number, y: number) => void;
  /** A backdrop: no gestures, no labels, always fills its box, with the action pushed aside for the text. */
  still?: boolean;
}

/** Where the eye should be: the freshest fight, else the last thing worth seeing, else the whole field. */
export function focus(w: World): { x: number; y: number; tight: boolean } | null {
  const fights = w.battles.filter((b) => w.tick - b.last < 5 * TPS && b.fighters.length > 1);
  if (fights.length) {
    const size = (b: World["battles"][number]) => Object.values(b.force).reduce((s, v) => s + v, 0);
    const b = fights.reduce((m, f) => (size(f) > size(m) * 1.3 ? f : m));
    return { x: b.x, y: b.y, tight: true };
  }
  for (let i = w.events.length - 1; i >= 0 && w.tick - w.events[i].tick < 9 * TPS; i--) if (w.events[i].weight >= 2 && w.events[i].type !== "begin") return { x: w.events[i].x, y: w.events[i].y, tight: false };
  return null;
}

export function MapView({ store, handle, follow, onFree, eyes, mark, extra, onPoint, onPick, still }: Props) {
  const box = useRef<HTMLDivElement>(null), cv = useRef<HTMLCanvasElement>(null);
  const live = useRef({ follow, eyes, mark, onFree, onPoint, onPick });
  live.current = { follow, eyes, mark, onFree, onPoint, onPick };

  useEffect(() => {
    const r = new Renderer(cv.current!), el = box.current!;
    const cam: Camera = { x: SIZE / 2, y: SIZE / 2, z: 10 };
    const goal = { x: cam.x, y: cam.y, z: 0 };
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let held: { x: number; y: number; tight: boolean } | null = null, heldAt = -1e9;
    const clamp = (g: Camera) => {
      const f = r.fit(), cover = Math.max(r.width, r.height) / SIZE;
      g.z = Math.max(f * 0.98, Math.min(64, g.z));
      const hx = r.width / 2 / g.z, hy = r.height / 2 / g.z;
      g.x = hx * 2 >= SIZE ? SIZE / 2 : Math.max(hx, Math.min(SIZE - hx, g.x));
      g.y = hy * 2 >= SIZE ? SIZE / 2 : Math.max(hy, Math.min(SIZE - hy, g.y));
      return cover;
    };
    const size = () => { r.resize(el.clientWidth, el.clientHeight); if (!goal.z) { goal.z = cam.z = r.fit(); } clamp(goal); };
    const ro = new ResizeObserver(size);
    ro.observe(el);
    size();
    handle.current = {
      cam, renderer: r,
      look(x, y, z) { goal.x = x; goal.y = y; if (z) goal.z = z; clamp(goal); },
      zoom(k) { goal.z *= k; clamp(goal); live.current.onFree(); },
    };

    let raf = 0, last = performance.now();
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      const dt = Math.min(0.1, (now - last) / 1000);
      last = now;
      store.frame(dt);
      if (!store.config || !r.width) return;
      const w = store.world;
      if (live.current.follow) {
        const f = live.current.mark ? { x: live.current.mark.x, y: live.current.mark.y, tight: true } : focus(w);
        // Hold each shot for a few seconds so the camera cuts like a director, not a fly.
        if (!held !== !f || (f && held && Math.hypot(f.x - held.x, f.y - held.y) > 5) || (f && held && f.tight && !held.tight)) {
          if (now - heldAt > (held?.tight ? 3500 : 1800)) { held = f; heldAt = now; }
        } else if (f) held = f;
        const cover = Math.max(r.width, r.height) / SIZE;
        const want = held ? { x: held.x, y: held.y, z: Math.max(cover, r.fit() * (held.tight ? 2.5 : 1.7)) } : { x: SIZE / 2, y: SIZE / 2, z: r.fit() };
        if (still) {
          if (!held) { const top = w.players.reduce((m, p) => ((p.history.at(-1) ?? 0) > (m.history.at(-1) ?? 0) ? p : m)); want.x = w.starts[top.id].x; want.y = w.starts[top.id].y; want.z = cover * 1.7; }
          want.z = Math.max(cover * 1.12, want.z);
          if (r.width > 940) want.x -= (r.width * 0.2) / want.z; else want.y -= (r.height * 0.16) / want.z;
        }
        clamp(want);
        Object.assign(goal, want);
      }
      const k = calm ? 1 : 1 - Math.exp(-dt * (live.current.follow ? 2.6 : 12));
      cam.x += (goal.x - cam.x) * k; cam.y += (goal.y - cam.y) * k; cam.z += (goal.z - cam.z) * k;
      r.draw(cam, { world: w, frac: store.t - Math.floor(store.t), eyes: live.current.eyes, mark: live.current.mark, calm, labels: !still, ...extra?.current });
    };
    raf = requestAnimationFrame(loop);
    if (still) return () => { cancelAnimationFrame(raf); ro.disconnect(); };

    // ---- gestures: drag to pan, wheel or pinch to zoom, tap to pick
    const pts = new Map<number, { x: number; y: number }>();
    let moved = 0, claimed = false, spread = 0;
    const at = (e: { clientX: number; clientY: number }) => { const b = el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const down = (e: PointerEvent) => {
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y);
      el.setPointerCapture(e.pointerId);
      pts.set(e.pointerId, p); moved = 0;
      claimed = pts.size === 1 && !!live.current.onPoint?.("down", wx, wy, e);
      if (pts.size === 2) { const [a, b] = [...pts.values()]; spread = Math.hypot(a.x - b.x, a.y - b.y); }
    };
    const move = (e: PointerEvent) => {
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y), old = pts.get(e.pointerId);
      if (!old || claimed) { live.current.onPoint?.("move", wx, wy, e); if (old) pts.set(e.pointerId, p); return; }
      pts.set(e.pointerId, p);
      if (pts.size === 2) {
        const [a, b] = [...pts.values()], s = Math.hypot(a.x - b.x, a.y - b.y);
        if (spread) { goal.z *= s / spread; clamp(goal); live.current.onFree(); }
        spread = s; moved = 99;
        return;
      }
      moved += Math.abs(p.x - old.x) + Math.abs(p.y - old.y);
      if (moved > 5) { goal.x -= (p.x - old.x) / cam.z; goal.y -= (p.y - old.y) / cam.z; clamp(goal); cam.x = goal.x; cam.y = goal.y; live.current.onFree(); }
    };
    const up = (e: PointerEvent) => {
      if (!pts.delete(e.pointerId)) return;
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y);
      if (claimed) live.current.onPoint?.("up", wx, wy, e);
      else if (moved < 6 && e.type === "pointerup" && e.button === 0) live.current.onPick?.(wx, wy);
      claimed = false; spread = 0;
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const p = at(e), [wx, wy] = r.toWorld(goal, p.x, p.y);
      goal.z *= Math.exp(-e.deltaY * 0.0016);
      clamp(goal);
      const [nx, ny] = r.toWorld(goal, p.x, p.y);
      goal.x += wx - nx; goal.y += wy - ny;
      clamp(goal);
      live.current.onFree();
    };
    const menu = (e: MouseEvent) => { const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y); if (live.current.onPoint?.("context", wx, wy, e)) e.preventDefault(); };
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("contextmenu", menu);
    return () => {
      cancelAnimationFrame(raf); ro.disconnect();
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel); el.removeEventListener("contextmenu", menu);
    };
  }, [store, handle, extra, still]);

  return <div className="mapbox" ref={box}><canvas ref={cv} role="img" aria-label="Live map of the match. The chronicle describes the same events in words." /></div>;
}
