import { useEffect, useMemo, useRef } from "react";
import { DAY_TICKS, SIZE } from "../../engine/rules.ts";
import { createWorld } from "../../engine/sim.ts";
import type { MapKind } from "../../engine/types.ts";
import { Veil, plainly } from "../match/MapView.tsx";
import { settings } from "../settings.ts";
import { TINCTURES } from "./palette.ts";
import { Renderer, type Camera } from "./renderer.ts";

/** A landscape with nobody playing on it: the field being chosen, or a view behind a page of text. */
export function Vista({ seed, map, seats, hour = 0.36, close, still }: { seed: number; map: MapKind; seats: number; hour?: number; close?: boolean; still?: boolean }) {
  const box = useRef<HTMLDivElement>(null), veil = useRef<HTMLDivElement>(null);
  const world = useMemo(() => { const w = createWorld({ seed, map, timeLimit: 3600, seats: Array.from({ length: seats }, (_, i) => ({ name: TINCTURES[i].name })) }); w.tick = Math.round(DAY_TICKS * hour); return w; }, [seed, map, seats, hour]);
  const now = useRef(world);
  now.current = world;
  useEffect(() => {
    const el = box.current!, r = new Renderer(el), calm = matchMedia("(prefers-reduced-motion: reduce)").matches;
    let raf = 0, left = 0, seen: unknown = null, last = 0;
    r.rest = 0.033;
    const size = () => { if (el.clientWidth) { r.resize(el.clientWidth, el.clientHeight); left = 30; } };
    const ro = new ResizeObserver(size);
    ro.observe(el); size();
    const loop = (t: number) => {
      raf = requestAnimationFrame(loop);
      const w = now.current, up = veil.current!;
      if (seen !== w) { seen = w; left = 30; }
      // A view behind a page of text turns slowly: half the pictures will do, and on a slow machine it stands still.
      if (!r.width || ((still || r.bare || r.rung.smooth === 0) && left <= 0) || (r.ready === 1 && left <= 0 && t - last < 30)) return;
      last = t;
      if (!r.prepare(w)) { up.hidden = false; (up.lastElementChild as HTMLElement).style.setProperty("--k", String(r.ready)); return; }
      up.hidden = true; left--;
      const h = w.starts[0], turn = calm || still ? 0.35 : 0.35 + Math.sin(t / 52000) * 0.9, wide = r.width > 940, z = close ? r.height / 26 : r.fit() * (wide ? 0.98 : 1.1);
      const cam: Camera = { x: close ? h.x : SIZE / 2, y: close ? h.y : SIZE / 2, z, yaw: turn, tilt: close ? -0.2 : -0.12 }, side = wide ? (r.width * 0.15) / z : 0;
      cam.x -= Math.cos(turn) * side; cam.y += Math.sin(turn) * side;
      r.quality = settings().quality; plainly(r);
      r.draw(cam, { world: w, frac: 0, eyes: -1, labels: !close && !still && settings().names && wide, voices: false, calm: calm || still });
    };
    raf = requestAnimationFrame(loop);
    return () => { cancelAnimationFrame(raf); ro.disconnect(); r.destroy(); };
  }, [close, still]);
  return <div className="vista" aria-hidden="true"><div className="mapbox still" ref={box} /><Veil box={veil} /></div>;
}
