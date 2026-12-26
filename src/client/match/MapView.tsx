import { useEffect, useRef, type RefObject } from "react";
import { ringAt } from "../../engine/blight.ts";
import { SIZE } from "../../engine/rules.ts";
import type { GameEvent } from "../../engine/types.ts";
import { Renderer, type Camera, type Scene } from "../map/renderer.ts";
import { settings } from "../settings.ts";
import type { MatchStore } from "../store.ts";
import { CLOSE } from "../map/people.ts";
import { direct, scene, type Shot } from "./director.ts";
import { CEILING, Stroll } from "./stroll.ts";

export interface MapHandle {
  cam: Camera;
  renderer: Renderer | null;
  look(x: number, y: number, z?: number): void;
  /** Glide to a view from straight above, north up, with this many tiles from top to bottom; no number shows the whole map. */
  bird(x: number, y: number, tiles?: number): void;
  zoom(k: number): void;
  /** Turn the view around the point it is looking at, in radians; with no angle, face north again. */
  turn(yaw?: number, tilt?: number): void;
  /** Go down among the people: beside somebody, or, without an id, on foot near the middle of the view. */
  walk(id?: number): void;
  /** Back up to the map. */
  rise(): void;
  /** Lean on the walking keys from elsewhere, for screens without a keyboard. */
  hold(key: string, on: boolean): void;
}

/** Down on the ground: whom the eye stays with (0 for nobody), or null up on the map. */
export type Down = number | null;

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
  /** Told when the eye goes down to somebody, walks on alone or comes back up. */
  onDown?: (who: Down) => void;
  /** A line of words for the person the pointer rests on. */
  tag?: (id: number) => string;
  /** Whether a click on a person goes down to them; whoever plays by hand uses clicks for orders. */
  meet?: boolean;
  /** The element filling the part of the view no panel covers. */
  room?: RefObject<HTMLElement | null>;
  /** A backdrop: no gestures, no labels, with the action pushed aside for the text. */
  still?: boolean;
}

/** Blurred glass over a moving picture is costly, so panels go without it on machines that have to save. */
export const plainly = (r: Renderer) => { const on = r.rung.smooth < 4, d = document.documentElement; if (("plain" in d.dataset) !== on) { if (on) d.dataset.plain = ""; else delete d.dataset.plain; } };

/** Keys that act for as long as they are down, and those of them that mean something only on foot. */
const HOLD = ["w", "a", "s", "d", "q", "e", "arrowup", "arrowdown", "arrowleft", "arrowright", "shift", " ", "c"], WALKING = [" ", "c"];
const near = (a: number, b: number) => Math.atan2(Math.sin(a - b), Math.cos(a - b));

export function MapView({ store, handle, follow, focus = -1, onFree, eyes, mark, extra, onPoint, onPick, onDown, tag, meet, room, still }: Props) {
  const box = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null), label = useRef<HTMLParagraphElement>(null), dot = useRef<HTMLElement>(null);
  const live = useRef({ follow, focus, eyes, mark, onFree, onPoint, onPick, onDown, tag, meet });
  live.current = { follow, focus, eyes, mark, onFree, onPoint, onPick, onDown, tag, meet };

  useEffect(() => {
    const el = box.current!, r = new Renderer(el);
    const cam: Camera = { x: SIZE / 2, y: SIZE / 2, z: 6, tilt: 0, yaw: 0 }, goal = { x: cam.x, y: cam.y, z: 0, tilt: 0, yaw: 0 };
    const calm = matchMedia("(prefers-reduced-motion: reduce)").matches, pts = new Map<number, { x: number; y: number }>();
    let shot: Shot | null = null, since = -1e9, arrived = false, gliding = false;
    // ---- on foot
    const st = new Stroll(), held = new Set<string>(), hover = { x: -1, y: -1, id: 0, at: 0, fine: false }; let told: Down = null;
    const locked = () => document.pointerLockElement === el;
    const lock = () => { if (matchMedia("(pointer: fine)").matches) try { void (el.requestPointerLock() as Promise<void> | undefined)?.catch?.(() => {}); } catch { /* the drag still works */ } };
    const tell = () => { const who = st.on ? st.who : null; if (who !== told) { told = who; if (who !== null) (document.activeElement as HTMLElement | null)?.blur?.(); live.current.onDown?.(who); } };
    const rise = () => {
      if (!st.on) return; st.leave(); if (locked()) document.exitPointerLock();
      const e = st.eye; gliding = true; goal.x = e.x - Math.sin(e.yaw) * 2; goal.y = e.y - Math.cos(e.yaw) * 2; goal.z = r.height / 15; goal.yaw = e.yaw; goal.tilt = -0.1; clamp(); Object.assign(cam, goal); tell();
    };
    /** Keep the map above the walker, so that going up and down never crosses the land. */
    const above = (x: number, y: number) => { gliding = true; goal.x = x; goal.y = y; goal.z = Math.max(goal.z, r.height / 15); goal.tilt = -0.1; clamp(); };
    const visit = (id: number) => { if (!st.visit(store.world, id, r.terrain, st.on ? st.eye.yaw : cam.yaw!)) return; const e = r.spotOf(id) ?? store.world.units.find((u) => u.id === id)!; above(e.x, e.y); if (locked()) document.exitPointerLock(); if (live.current.follow) free(); tell(); };
    const alight = (x: number, y: number, yaw: number) => { st.land(x, y, yaw, r.terrain); above(x, y); if (live.current.follow) free(); tell(); };
    const free = () => live.current.onFree(), steady = () => { gliding = false; goal.x = cam.x; goal.y = cam.y; goal.z = cam.z; goal.yaw = cam.yaw!; goal.tilt = cam.tilt!; };
    const clamp = () => {
      goal.z = Math.max(r.fit() * 0.9, Math.min(closest(), goal.z));
      const m = Math.min(SIZE / 2, (r.height / goal.z) * 0.22);
      goal.x = Math.max(m - 6, Math.min(SIZE + 6 - m, goal.x)); goal.y = Math.max(m - 6, Math.min(SIZE + 6 - m, goal.y));
      goal.tilt = Math.max(-0.5, Math.min(0.95, goal.tilt));
    };
    const closest = () => Math.max(70, r.height / 7);
    const size = () => { if (!el.clientWidth) return; r.resize(el.clientWidth, el.clientHeight); if (!goal.z) goal.z = cam.z = r.fit() * 1.25; clamp(); };
    const ro = new ResizeObserver(size);
    ro.observe(el); size();
    handle.current = {
      cam, renderer: r,
      bird(x, y, tiles) {
        rise();
        gliding = true; goal.yaw = cam.yaw! - near(cam.yaw!, 0);
        if (tiles) { goal.x = x; goal.y = y; goal.z = r.height / tiles; goal.tilt = 0.42; } else {
          // The whole map is the land that is still alive: once the blight has closed in, there is nothing to see outside.
          const w = store.world, g = w && w.tick >= (w.blight[0]?.from ?? 1e9) ? ringAt(w.blight, w.tick) : null, all = r.fit() * 0.94;
          goal.x = g ? g.x : SIZE / 2; goal.y = g ? g.y : SIZE / 2; goal.z = g ? Math.max(all, Math.min(26, Math.min(r.width * 0.62, r.height * 0.8) / (g.r * 2))) : all; goal.tilt = 0.42;
        }
        clamp();
      },
      look(x, y, z) { rise(); gliding = false; goal.x = x; goal.y = y; if (z) goal.z = z; clamp(); },
      zoom(k) { if (st.on) { if (!st.closer(k)) rise(); return; } gliding = false; goal.z *= k; clamp(); free(); },
      turn(yaw, tilt = 0) { if (st.on) return; if (yaw === undefined) { goal.yaw = cam.yaw! - near(cam.yaw!, 0); goal.tilt = 0; } else { goal.yaw += yaw; goal.tilt += tilt; } clamp(); free(); },
      walk(id) {
        const w = store.world; if (id) return visit(id);
        // Set down a few steps from somebody who is busy, facing them.
        const spots = r.stage?.actors.spots ?? [], who = new Map(w.units.map((u) => [u.id, u])), rank = (s: { id: number; x: number; y: number }) => { const u = who.get(s.id); return !u || !CLOSE.has(u.type) ? 1e9 : Math.hypot(s.x - cam.x, s.y - cam.y) + (u.order.k === "idle" ? 4 : 0) + (u.path.length ? 6 : 0); };
        const s = [...spots].sort((a, b) => rank(a) - rank(b))[0];
        if (s && rank(s) < 22) {
          // The way between the two is clear of walls, water and other people.
          let best = cam.yaw!, d = 2.1; const others = spots.filter((o) => o.id !== s.id && Math.hypot(o.x - s.x, o.y - s.y) < 3.2), open = (x: number, y: number, crowd: boolean) => r.terrain.high(x, y) < 0.3 && r.terrain.floor(x, y) > 0.02 && !(crowd && others.some((o) => Math.hypot(o.x - x, o.y - y) < 0.42));
          search: for (const crowd of [true, false]) for (let i = 0; i < 16; i++) { const a = cam.yaw! + (i % 2 ? 1 : -1) * Math.ceil(i / 2) * 0.393; if ([0.5, 0.8, 1.1, 1.4, 1.7, 2.1].every((q) => open(s.x + Math.sin(a) * q, s.y + Math.cos(a) * q, crowd && q > 0.6))) { best = a; d = 1.7; break search; } }
          alight(s.x + Math.sin(best) * d, s.y + Math.cos(best) * d, best); }
        else alight(cam.x, cam.y, cam.yaw!);
        lock();
      },
      rise, hold(key, on) { if (on) held.add(key); else held.delete(key); },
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

    let raf = 0, last = performance.now(), looked = 0, lift = 0, cover = 0, open: Scene["room"];
    const loop = (now: number) => {
      raf = requestAnimationFrame(loop);
      // Sixty pictures a second are plenty; a screen that asks for twice as many would only heat the machine.
      if (now - last < 11) return;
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
      const s = settings(); r.quality = s.quality; plainly(r);
      if (live.current.follow && st.on) rise();
      // A pointer that has run out of room at the side of the picture keeps the head turning.
      if (st.on && !st.who && !locked() && !pts.size && hover.x >= 0 && hover.fine) { const rim = r.width * 0.07, d = hover.x < rim ? hover.x / rim - 1 : hover.x > r.width - rim ? 1 - (r.width - hover.x) / rim : 0; if (d) st.look(d * dt * 420, 0); }
      cam.walk = st.step(dt, w, store.t - Math.floor(store.t), held, r.terrain, calm, st.who ? r.spotOf(st.who) : null);
      if (cam.walk) { lift += ((st.who ? cover : 0) - lift) * (1 - Math.exp(-dt * 5)); cam.walk.lift = lift; }
      if (st.on) { if (st.eye.h > CEILING) rise(); else if (st.k >= 1) { const e = st.eye; cam.x = goal.x = e.x - Math.sin(e.yaw); cam.y = goal.y = e.y - Math.cos(e.yaw); cam.yaw = goal.yaw = e.yaw; } tell(); }
      else if (!st.k) smooth(dt);
      point(now);
      if (room?.current && now - looked > 400) { looked = now; const a = room.current.getBoundingClientRect(), b = el.getBoundingClientRect(); open = [a.left - b.left, a.top - b.top, a.right - b.left, a.bottom - b.top];
        // Words laid over the middle of the picture push the person up into what is left of it.
        const c = st.who ? document.querySelector(".beside")?.getBoundingClientRect() : null; cover = c && c.height > 0 && c.left < b.left + b.width / 2 && c.right > b.left + b.width / 2 ? Math.max(0, Math.min(0.32, (b.bottom - c.top) / b.height / 2)) : 0;
      }
      r.draw(cam, { world: w, frac: store.t - Math.floor(store.t), eyes: live.current.eyes, mark: live.current.mark, calm, labels: !still && s.names, focus: live.current.focus, room: open, ...extra?.current });
    };
    /** Held keys move and turn the map evenly, for as long as they are down. */
    const smooth = (dt: number) => {
      if (!held.size) return; const on = (...k: string[]) => Number(k.some((q) => held.has(q))), flat = !r.stage, side = on("e") - on("q") + (flat ? on("d", "arrowright") - on("a", "arrowleft") : 0), ahead = on("s", "arrowdown") - on("w", "arrowup"), turn = flat ? 0 : on("a", "arrowleft") - on("d", "arrowright"); if (!side && !ahead && !turn) return;
      if (live.current.follow || gliding) steady(); const step = (r.height / goal.z) * 0.85 * dt * (held.has("shift") ? 2.2 : 1), s = Math.sin(goal.yaw), c = Math.cos(goal.yaw); goal.x += (c * side + s * ahead) * step; goal.y += (-s * side + c * ahead) * step;
      if (turn) {
        // Near the ground the eye stays where it is and the head turns; with the whole map in view, the map turns under it.
        const p = r.stage!.cam.position, head = Math.max(0, Math.min(1, (cam.z * 120) / r.height - 1)), back = Math.hypot(p.x - cam.x, p.z - cam.y) * head, yaw = goal.yaw + turn * dt * (1.4 - 0.6 * head);
        goal.x += back * (Math.sin(goal.yaw) - Math.sin(yaw)); goal.y += back * (Math.cos(goal.yaw) - Math.cos(yaw)); goal.yaw = yaw;
      }
      clamp(); free();
    };
    /** Name whoever the pointer rests on; with the mouse caught, that is whoever stands in the middle. */
    const point = (now: number) => {
      const el2 = label.current, caught = locked(); if (dot.current) dot.current.hidden = !(st.on && caught); if (!el2 || still) return;
      if (now - hover.at > 90) {
        hover.at = now; const x = caught ? r.width / 2 : hover.x, y = caught ? r.height / 2 : hover.y, by = st.on || cam.z > 26;
        hover.id = by && x >= 0 && (st.on || live.current.meet) && !pts.size ? r.person(cam, x, y) : 0; if (hover.id === st.who) hover.id = 0;
        el2.hidden = !hover.id; el.style.cursor = hover.id ? "pointer" : ""; if (hover.id) el2.textContent = live.current.tag?.(hover.id) ?? "";
      }
      if (hover.id) { const s = r.spotOf(hover.id), p = s && r.toScreen(cam, s.x, s.y, s.up + s.size * 1.12); if (p) el2.style.transform = `translate(${Math.round(p[0])}px, ${Math.round(p[1])}px) translate(-50%, -100%)`; }
    };
    raf = requestAnimationFrame(loop);
    const quit = () => { cancelAnimationFrame(raf); ro.disconnect(); r.destroy(); if (handle.current?.renderer === r) handle.current = null; };
    if (still) return quit;

    // ---- gestures: on the map, drag the ground, wheel or pinch to zoom, right-drag or two fingers to turn, tap to pick
    let moved = 0, claimed = false, grip: [number, number] | null = null, turning = false, pinch: { d: number; a: number } | null = null;
    const at = (e: { clientX: number; clientY: number }) => { const b = el.getBoundingClientRect(); return { x: e.clientX - b.left, y: e.clientY - b.top }; };
    const hand = () => { const [a, b] = [...pts.values()]; return { d: Math.hypot(a.x - b.x, a.y - b.y), a: Math.atan2(b.y - a.y, b.x - a.x) }; };
    const down = (e: PointerEvent) => {
      if (st.on && locked()) { moved = 0; return; }
      const p = at(e), [wx, wy] = st.on ? [0, 0] : r.toWorld(cam, p.x, p.y);
      el.setPointerCapture(e.pointerId);
      if (st.on) { pts.set(e.pointerId, p); moved = 0; if (pts.size === 2) pinch = hand(); return; }
      pts.set(e.pointerId, p); moved = 0;
      turning = e.pointerType === "mouse" && (e.button === 1 || (e.button === 2 && !live.current.onPoint?.("context", NaN, NaN, e)));
      claimed = pts.size === 1 && !turning && !!live.current.onPoint?.("down", wx, wy, e);
      grip = [wx, wy];
      if (pts.size === 2) pinch = hand();
    };
    const move = (e: PointerEvent) => {
      const p = at(e), old = pts.get(e.pointerId); hover.x = p.x; hover.y = p.y; hover.fine = e.pointerType === "mouse";
      if (st.on) {
        if (locked()) { st.look(e.movementX, e.movementY); return; }
        // Alone on foot the mouse looks around without a click, even where the browser does not hand it over.
        if (!old) { if (!st.who && e.pointerType === "mouse") st.look(e.movementX, e.movementY); return; }
        pts.set(e.pointerId, p); moved += Math.abs(p.x - old.x) + Math.abs(p.y - old.y);
        if (pts.size === 2 && pinch) { const h = hand(); if (!st.closer(h.d / Math.max(1, pinch.d))) rise(); pinch = h; moved = 99; } else if (moved > 4) st.look(p.x - old.x, p.y - old.y);
        return;
      }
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
      if (st.on) {
        const p = at(e), had = pts.delete(e.pointerId), caught = locked(); pinch = null; if (e.type !== "pointerup" || (!had && !caught) || moved > 6) return;
        const id = r.person(cam, caught ? r.width / 2 : p.x, caught ? r.height / 2 : p.y);
        if (id && id !== st.who) visit(id); else if (!caught && e.pointerType === "mouse" && e.button === 0) lock();
        return;
      }
      if (!pts.delete(e.pointerId)) return;
      const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y);
      if (claimed) live.current.onPoint?.("up", wx, wy, e);
      else if (moved < 6 && e.type === "pointerup" && e.button === 0) { const id = live.current.meet && cam.z > 26 ? r.person(cam, p.x, p.y) : 0; if (id) visit(id); else live.current.onPick?.(wx, wy); }
      claimed = turning = false; pinch = null;
      const rest = [...pts.values()][0]; if (rest) grip = r.toWorld(cam, rest.x, rest.y);
    };
    const wheel = (e: WheelEvent) => {
      e.preventDefault();
      const by = Math.exp(-e.deltaY * (e.deltaMode ? 0.05 : 0.0016));
      if (st.on) { if (!st.closer(by)) rise(); return; }
      if (live.current.follow) { steady(); free(); } else if (gliding) steady();
      const p = at(e), [wx, wy] = r.toWorld(goal, p.x, p.y);
      // Wheeling on past the closest view of the map lands beside whoever is there.
      if (by > 1 && st.k === 0 && cam.z > closest() * 0.97) { const id = r.person(cam, p.x, p.y); if (id) visit(id); else alight(wx, wy, cam.yaw!); return; }
      goal.z *= by; clamp();
      const [nx, ny] = r.toWorld(goal, p.x, p.y), most = Math.max(20, (r.height / goal.z) * 0.35), lim = (v: number) => Math.max(-most, Math.min(most, v));
      goal.x += lim(wx - nx); goal.y += lim(wy - ny); clamp();
    };
    const menu = (e: MouseEvent) => { e.preventDefault(); if (moved > 6 || st.on) return; const p = at(e), [wx, wy] = r.toWorld(cam, p.x, p.y); live.current.onPoint?.("context", wx, wy, e); };
    const keys = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, select, [role=slider]") || e.ctrlKey || e.metaKey || e.altKey || e.defaultPrevented) return;
      const key = e.key.toLowerCase();
      if (HOLD.includes(key) && (st.on || !WALKING.includes(key))) held.add(key);
      else if (key === "escape" && st.on) rise();
      else if (e.key === "+" || e.key === "=") handle.current?.zoom(1.3); else if (e.key === "-") handle.current?.zoom(1 / 1.3);
      else return;
      e.preventDefault();
    };
    const release = (e: KeyboardEvent) => { held.delete(e.key.toLowerCase()); }, drop = () => held.clear(), left = () => { hover.x = -1; };
    addEventListener("keyup", release); addEventListener("blur", drop); el.addEventListener("pointerleave", left);
    el.addEventListener("pointerdown", down); el.addEventListener("pointermove", move); el.addEventListener("pointerup", up); el.addEventListener("pointercancel", up);
    el.addEventListener("wheel", wheel, { passive: false }); el.addEventListener("contextmenu", menu); addEventListener("keydown", keys);
    return () => {
      quit(); removeEventListener("keydown", keys); removeEventListener("keyup", release); removeEventListener("blur", drop); el.removeEventListener("pointerleave", left); if (locked()) document.exitPointerLock();
      el.removeEventListener("pointerdown", down); el.removeEventListener("pointermove", move); el.removeEventListener("pointerup", up); el.removeEventListener("pointercancel", up);
      el.removeEventListener("wheel", wheel); el.removeEventListener("contextmenu", menu);
    };
  }, [store, handle, extra, room, still]);

  return <><div className={still ? "mapbox still" : "mapbox"} ref={box} role="img" aria-label="Live map of the match. The chronicle describes the same events in words." />{!still && <><p className="who-tag" ref={label} hidden /><i className="aim-dot" ref={dot} hidden /></>}<Veil box={veil} /></>;
}

/** Shown for the moment it takes to shape a new landscape. */
export const Veil = ({ box }: { box: RefObject<HTMLDivElement | null> }) => <div className="veil" ref={box} role="status"><p>Raising the land</p><i /></div>;
