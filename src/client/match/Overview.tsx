import { useEffect, useRef, type PointerEvent, type RefObject } from "react";
import { nextRing, ringAt } from "../../engine/blight.ts";
import { SIZE, TPS, isMilitary } from "../../engine/rules.ts";
import { TINCTURES } from "../map/palette.ts";
import { reliefOf, seat, shade } from "../map/renderer.ts";
import type { MatchStore } from "../store.ts";
import type { MapHandle } from "./MapView.tsx";

const PX = 440;

/** The whole field in the corner: who is where, what is lit, and what the camera is looking at. Press to go there. */
export function Overview({ store, map, eyes, focus, onFree }: { store: MatchStore; map: RefObject<MapHandle | null>; eyes: number; focus: number; onFree: () => void }) {
  const cv = useRef<HTMLCanvasElement>(null), view = useRef(eyes), chosen = useRef(focus);
  view.current = eyes; chosen.current = focus;
  useEffect(() => {
    const c = cv.current!.getContext("2d")!, k = PX / SIZE, fog = document.createElement("canvas");
    fog.width = fog.height = SIZE;
    const f = fog.getContext("2d")!, img = f.createImageData(SIZE, SIZE);
    let land: HTMLCanvasElement | null = null;
    const draw = () => {
      const m = map.current, r = m?.renderer;
      if (!store.config || !r || r.ready < 1 || document.hidden) return;
      const w = store.world, p = view.current, vis = p >= 0 ? w.vis[p] : null;
      land ??= reliefOf(w, PX);
      c.clearRect(0, 0, PX, PX); c.drawImage(land, 0, 0, PX, PX);
      if (vis) {
        for (let i = 0; i < vis.length; i++) { img.data[i * 4] = 20; img.data[i * 4 + 1] = 13; img.data[i * 4 + 2] = 26; img.data[i * 4 + 3] = vis[i] === 2 ? 0 : vis[i] ? 105 : 215; }
        f.putImageData(img, 0, 0); c.imageSmoothingEnabled = true; c.drawImage(fog, 0, 0, PX, PX);
      }
      if (w.tick >= (w.blight[0]?.from ?? 1e9)) { const g = ringAt(w.blight, w.tick); shade(c, 0, 0, PX, g.x * k, g.y * k, g.r * k, 4); }
      const next = nextRing(w.blight, w.tick);
      if (next) { c.setLineDash([9, 7]); c.strokeStyle = "rgba(255,248,234,.9)"; c.lineWidth = 2.6; c.beginPath(); c.arc(next.x * k, next.y * k, next.r * k, 0, 7); c.stroke(); c.setLineDash([]); }
      const sees = (x: number, y: number) => !vis || vis[Math.floor(y) * SIZE + Math.floor(x)] === 2;
      for (const b of w.buildings) if (b.owner === p || sees(b.x, b.y)) { const s = b.type === "camp" || b.type === "village" || b.type === "keep" ? 13 : 5; c.fillStyle = "rgba(20,13,26,.85)"; c.fillRect((b.x + b.w / 2) * k - s / 2 - 2, (b.y + b.h / 2) * k - s / 2 - 2, s + 4, s + 4); c.fillStyle = TINCTURES[b.owner].main; c.fillRect((b.x + b.w / 2) * k - s / 2, (b.y + b.h / 2) * k - s / 2, s, s); }
      for (const u of w.units) {
        if (u.aboard || (u.owner !== p && (!sees(u.x, u.y) || (vis && u.hidden)))) continue;
        const s = isMilitary(u.type) ? 3.2 : 1.9;
        c.fillStyle = "rgba(20,13,26,.85)"; c.beginPath(); c.arc(u.x * k, u.y * k, s + 1.1, 0, 7); c.fill(); c.fillStyle = TINCTURES[u.owner].light; c.beginPath(); c.arc(u.x * k, u.y * k, s, 0, 7); c.fill();
      }
      const own = chosen.current >= 0 ? seat(w, chosen.current) : null;
      if (own) { c.strokeStyle = "#ffd27a"; c.lineWidth = 4; c.beginPath(); c.arc(own.x * k, own.y * k, 15, 0, 7); c.stroke(); }
      c.lineWidth = 3;
      for (const b of w.battles) if (w.tick - b.last < 6 * TPS && b.fighters.length > 1 && sees(b.x, b.y)) { const t = (performance.now() / 1100) % 1; c.strokeStyle = `rgba(255,210,122,${1 - t})`; c.beginPath(); c.arc(b.x * k, b.y * k, 8 + t * 26, 0, 7); c.stroke(); }
      const at = ([[0, 0], [1, 0], [1, 1], [0, 1]] as const).map(([x, y]) => r.toWorld(m.cam, x * r.width, y * r.height));
      c.strokeStyle = "rgba(255,248,234,.95)"; c.lineWidth = 2.6; c.beginPath();
      at.forEach(([x, y], i) => { const dx = x - m.cam.x, dy = y - m.cam.y, d = Math.hypot(dx, dy), q = d > 150 ? 150 / d : 1, X = (m.cam.x + dx * q) * k, Y = (m.cam.y + dy * q) * k; if (i) c.lineTo(X, Y); else c.moveTo(X, Y); });
      c.closePath(); c.stroke();
    };
    const id = setInterval(draw, 160);
    return () => clearInterval(id);
  }, [store, map]);
  const go = (e: PointerEvent<HTMLCanvasElement>) => { const b = e.currentTarget.getBoundingClientRect(), m = map.current; onFree(); m?.look(((e.clientX - b.left) / b.width) * SIZE, ((e.clientY - b.top) / b.height) * SIZE, Math.max(m.cam.z, (m.renderer?.height ?? 800) / 46)); };
  return <canvas className="overview" ref={cv} width={PX} height={PX} role="img" aria-label="Overview of the whole field" onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); go(e); }} onPointerMove={(e) => { if (e.buttons) go(e); }} />;
}
