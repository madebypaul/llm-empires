import { useEffect, useRef, useState, type RefObject } from "react";
import { BUILDINGS, RES, SIZE, TECHS, TPS, UNITS, isMilitary, isSoldier } from "../../engine/rules.ts";
import { N, type BasicCommand, type BuildingType, type Res, type Stock, type Tech, type Unit, type UnitType } from "../../engine/types.ts";
import type { Scene } from "../map/renderer.ts";
import { houseSprite, unitSprite } from "../map/sprites.ts";
import type { MatchStore } from "../store.ts";
import { Icon, useMatch } from "../ui.tsx";
import type { MapHandle } from "./MapView.tsx";

type Aim = { k: "build"; type: BuildingType } | { k: "attack" | "guard" | "ambush" | "ferry" | "chains" | "road" } | null;
type Pointed = (kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean;

const pictures = new Map<string, string>();
export function picture(kind: "unit" | "building", type: string, p: number) {
  const key = `${type}${p}`;
  if (!pictures.has(key)) {
    const d = kind === "building" ? BUILDINGS[type as BuildingType] : null;
    pictures.set(key, (d ? houseSprite(type as BuildingType, p, d.w, d.h, d.w === 3 ? 40 : 54) : unitSprite(type as UnitType, p, 1, 96)).toDataURL());
  }
  return pictures.get(key)!;
}

/** One shape and one color per resource. */
export const Ore = ({ r }: { r: Res }) => (
  <svg className="ore" width="15" height="15" viewBox="0 0 16 16" aria-hidden="true">
    {r === "food" && <><circle cx="8" cy="9" r="6" fill="#e05a4e" /><path d="M8 4q0-3 3.5-3" stroke="#8fd18a" strokeWidth="2" fill="none" strokeLinecap="round" /></>}
    {r === "wood" && <><rect x="1" y="4.5" width="13" height="7.5" rx="3.7" fill="#a9713d" /><circle cx="11.2" cy="8.2" r="2.5" fill="#e6c491" /></>}
    {r === "stone" && <path d="M2 12 3.5 5.5 9 2.5 13.5 6 14.5 12z" fill="#cfd3cb" />}
    {r === "iron" && <path d="M4.5 4h7l3.5 8H1z" fill="#8fb0c4" />}
  </svg>
);
export const Cost = ({ cost, have }: { cost: Stock; have?: Stock }) => (
  <span className="cost">{RES.filter((r) => cost[r]).map((r) => <span key={r} title={r} className={have && have[r] < cost[r] ? "short" : ""}><Ore r={r} /><span className="sr">{r} </span>{cost[r]}</span>)}</span>
);

const cap = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

/** Everything a person needs to play a seat: the same commands the models use, by hand. */
export function Reins({ store, map, extra, point, pick }: {
  store: MatchStore; map: RefObject<MapHandle | null>; extra: RefObject<Partial<Scene>>;
  point: RefObject<Pointed | null>; pick: RefObject<((x: number, y: number) => void) | null>;
}) {
  useMatch(store);
  const p = store.seat, sim = store.head, w = sim.w, me = w.players[p];
  const [sel, setSel] = useState<number[]>([]), [aim, setAim] = useState<Aim>(null), [menu, setMenu] = useState<"build" | "train" | "forge" | null>(null), [said, setSaid] = useState("");
  const from = useRef<{ x: number; y: number; sx: number; sy: number } | null>(null);
  const chosen = sel.map((id) => sim.unit(id)).filter((u): u is Unit => !!u && u.hp > 0);
  const workers = chosen.filter((u) => u.type === "villager"), fighters = chosen.filter((u) => isMilitary(u.type) || u.type === "scout"), foot = chosen.filter((u) => UNITS[u.type].kind === "foot");
  const ids = (us: Unit[]) => us.map((u) => String(u.id));

  const give = (...commands: BasicCommand[]) => { if (commands.length) store.feed.send(commands); setAim(null); };
  useEffect(() => {
    if (!store.replies.length) return;
    const bad = store.replies.filter((r) => /failed|not enough|limit|need /.test(r));
    setSaid(cap((bad[0] ?? store.replies[0]).replace(/^(\w+)( \w+)? failed: /, "")));
    const t = setTimeout(() => setSaid(""), 4200);
    return () => clearTimeout(t);
  }, [store.replies]);

  const mineAt = (x: number, y: number) => w.units.filter((u) => u.owner === p && !u.aboard).map((u) => ({ u, d: Math.hypot(u.x - x, u.y - 0.25 - y) })).filter((o) => o.d < 0.95).sort((a, b) => a.d - b.d)[0]?.u;
  const houseAt = (x: number, y: number) => w.buildings.find((b) => x >= b.x && y >= b.y - 0.4 && x < b.x + b.w && y < b.y + b.h);

  /** Do the obvious thing with the selection at this spot. */
  const smart = (x: number, y: number) => {
    const out: BasicCommand[] = [], tile = Math.floor(y) * SIZE + Math.floor(x), h = houseAt(x, y), X = Math.floor(x), Y = Math.floor(y);
    const foe = w.units.some((u) => u.owner !== p && sim.canSee(p, u) && Math.hypot(u.x - x, u.y - 0.25 - y) < 1) || (h && h.owner !== p);
    const rest = chosen.filter((u) => u.type !== "villager");
    if (workers.length) {
      const res = ({ [N.wood]: "wood", [N.stone]: "stone", [N.iron]: "iron", [N.berries]: "food" } as Record<number, Res>)[w.vis[p][tile] ? w.node[tile] : 0];
      if (h?.owner === p && h.type === "farm" && h.done >= h.need) out.push({ do: "gather", units: ids(workers), resource: "food", x: X, y: Y });
      else if (h?.owner === p && (h.done < h.need || h.hp < BUILDINGS[h.type].hp)) out.push({ do: "repair", building: h.id, units: ids(workers) });
      else if (res) out.push({ do: "gather", units: ids(workers), resource: res, x: X, y: Y });
      else out.push({ do: "move", units: ids(workers), x: X, y: Y });
    }
    if (rest.length) out.push(foe ? { do: "attack", units: ids(rest), x: X, y: Y } : { do: "move", units: ids(rest), x: X, y: Y });
    give(...out);
  };

  const strike = (x: number, y: number, x0 = x, y0 = y) => {
    const X = Math.floor(x), Y = Math.floor(y), A = Math.floor(x0), B = Math.floor(y0);
    if (!aim) return;
    if (aim.k === "build") { const d = BUILDINGS[aim.type]; give({ do: "build", building: aim.type, x: Math.floor(x - d.w / 2 + 0.5), y: Math.floor(y - d.h / 2 + 0.5), ...(workers.length ? { units: ids(workers) } : {}) }); }
    else if (aim.k === "chains") give({ do: "chains", x: A, y: B, x2: X, y2: Y, ...(workers.length ? { units: ids(workers) } : {}) });
    else if (aim.k === "road") give({ do: "road", x: A, y: B, x2: X, y2: Y, ...(workers.length ? { units: ids(workers) } : {}) });
    else give({ do: aim.k, units: ids(aim.k === "ambush" ? foot : fighters), x: X, y: Y } as BasicCommand);
  };

  point.current = (kind, x, y, e) => {
    const mouse = !("pointerType" in e) || (e as PointerEvent).pointerType === "mouse";
    if (kind === "context") { if (aim) setAim(null); else if (chosen.length) smart(x, y); return true; }
    const r = map.current!.renderer!;
    if (kind === "down") {
      if (mouse && e.button !== 0) return false;
      if (!aim && !mouse) return false;
      const [sx, sy] = r.toScreen(map.current!.cam, x, y);
      from.current = { x, y, sx, sy };
      return true;
    }
    if (kind === "move") {
      if (aim?.k === "build") { const d = BUILDINGS[aim.type], gx = Math.floor(x - d.w / 2 + 0.5), gy = Math.floor(y - d.h / 2 + 0.5); extra.current.ghost = { x: gx, y: gy, w: d.w, h: d.h, ok: sim.fits(p, aim.type, gx, gy) }; }
      if (from.current) {
        const [sx, sy] = r.toScreen(map.current!.cam, x, y), f = from.current;
        extra.current.drag = !aim || aim.k === "chains" || aim.k === "road" ? { x: f.sx, y: f.sy, x2: sx, y2: sy } : null;
      }
      return true;
    }
    const f = from.current;
    from.current = null; extra.current.drag = null;
    if (!f) return false;
    if (aim) { strike(x, y, f.x, f.y); extra.current.ghost = null; return true; }
    const [sx, sy] = r.toScreen(map.current!.cam, x, y);
    if (Math.hypot(sx - f.sx, sy - f.sy) > 8) {
      const [x0, x1] = [Math.min(f.x, x), Math.max(f.x, x)], [y0, y1] = [Math.min(f.y, y), Math.max(f.y, y)];
      const inside = w.units.filter((u) => u.owner === p && !u.aboard && u.x >= x0 - 0.3 && u.x <= x1 + 0.3 && u.y >= y0 && u.y <= y1 + 0.5);
      const army = inside.filter((u) => isMilitary(u.type));
      setSel((army.length ? army : inside).map((u) => u.id));
    } else { const u = mineAt(x, y); setSel(u ? (e as MouseEvent).shiftKey ? [...new Set([...sel, u.id])] : [u.id] : []); }
    return true;
  };
  pick.current = (x, y) => { const u = mineAt(x, y); if (u) setSel([u.id]); else if (chosen.length) smart(x, y); };
  extra.current.selected = new Set(sel);
  useEffect(() => { if (aim?.k !== "build") extra.current.ghost = null; }, [aim, extra]);
  useEffect(() => () => { point.current = null; pick.current = null; extra.current.selected = undefined; extra.current.ghost = null; extra.current.drag = null; }, [point, pick, extra]);

  const keys = useRef<(e: KeyboardEvent) => void>(() => {});
  keys.current = (e) => {
    if ((e.target as HTMLElement).closest("input, textarea, select, [role=slider]") || e.ctrlKey || e.metaKey || e.altKey) return;
    const m = map.current, step = 4, k = e.key.toLowerCase();
    if (k === "escape") { setAim(null); setMenu(null); if (!aim && !menu) setSel([]); }
    else if (k === "a" && fighters.length) setAim({ k: "attack" });
    else if (k === "g" && fighters.length) setAim({ k: "guard" });
    else if (k === "h" && foot.length) setAim({ k: "ambush" });
    else if (k === "r" && fighters.length) give({ do: "retreat", units: ids(fighters) });
    else if (m && k.startsWith("arrow")) m.look(m.cam.x + (k === "arrowright" ? step : k === "arrowleft" ? -step : 0), m.cam.y + (k === "arrowdown" ? step : k === "arrowup" ? -step : 0));
    else return;
    e.preventDefault();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);

  if (!me.alive) return <div className="reins"><p className="said">Your keep has fallen. The rest of the match is yours to watch.</p></div>;
  const idle = w.units.filter((u) => u.owner === p && u.type === "villager" && u.order.k === "idle"), army = w.units.filter((u) => u.owner === p && isSoldier(u.type) && !u.aboard);
  const groups = new Map<UnitType, number>();
  for (const u of chosen) groups.set(u.type, (groups.get(u.type) ?? 0) + 1);
  const galley = w.units.some((u) => u.owner === p && u.type === "galley");
  const hint = aim ? { build: `Choose a site for the ${aim.k === "build" ? BUILDINGS[aim.type].label : ""}`, attack: "Choose where to attack", guard: "Choose where to stand guard", ambush: "Choose a forest to hide in", ferry: "Choose where to land", chains: "Drag a line for the chains. Tall grass hides them.", road: "Drag from one end of the road to the other" }[aim.k] : said || (idle.length > 2 && w.tick < 60 * TPS ? `${matchMedia("(pointer: coarse)").matches ? "Your workers stand idle. Choose Idle workers, then tap berries, trees or stone." : "Your workers stand idle. Choose Idle workers, then right-click berries, trees or stone."}` : "");

  return (
    <div className="reins">
      {hint && <p className={`said${aim ? " aim" : ""}`} role="status">{hint}{aim && <button className="quiet" onClick={() => setAim(null)}>Cancel</button>}</p>}
      {menu && <div className="menu" role="menu">
        {menu === "build" && (Object.keys(BUILDINGS) as BuildingType[]).filter((t) => t !== "keep").map((t) => <button key={t} role="menuitem" title={BUILDINGS[t].blurb} disabled={RES.some((r) => me.res[r] < BUILDINGS[t].cost[r])} onClick={() => { setAim({ k: "build", type: t }); setMenu(null); }}><img src={picture("building", t, p)} alt="" /><b>{cap(BUILDINGS[t].label)}</b><Cost cost={BUILDINGS[t].cost} have={me.res} /></button>)}
        {menu === "train" && (Object.keys(UNITS) as UnitType[]).map((t) => { const d = UNITS[t], need = d.needs && !sim.has(p, d.needs) ? d.needs : !d.from.some((b) => sim.has(p, b)) ? d.from[0] : ""; return <button key={t} role="menuitem" title={d.blurb} disabled={!!need || RES.some((r) => me.res[r] < d.cost[r])} onClick={() => give({ do: "train", unit: t, count: 1 })}><img src={picture("unit", t, p)} alt="" /><b>{cap(d.label)}</b>{need ? <small>Needs {BUILDINGS[need as BuildingType].label}</small> : <Cost cost={d.cost} have={me.res} />}</button>; })}
        {menu === "forge" && (Object.keys(TECHS) as Tech[]).map((t) => { const d = TECHS[t], done = me.techs.includes(t), need = !sim.has(p, "blacksmith") ? "a blacksmith" : d.needs && !me.techs.includes(d.needs) ? TECHS[d.needs].label : ""; return <button key={t} role="menuitem" className="wide" disabled={done || !!need || RES.some((r) => me.res[r] < d.cost[r])} onClick={() => { give({ do: "research", tech: t }); setMenu(null); }}><b>{cap(d.label)}</b><small>{done ? "Forged" : need ? `Needs ${need}` : d.blurb}</small>{!done && !need && <Cost cost={d.cost} have={me.res} />}</button>; })}
      </div>}
      <div className="bar">
        <div className="stores">{RES.map((r) => <span key={r} title={cap(r)}><Ore r={r} /><b>{Math.floor(me.res[r])}</b><small>{r}</small></span>)}<span title="Population"><b>{sim.pop(p)}/{sim.cap(p)}</b><small>people</small></span></div>
        <div className="acts">
          {(["build", "train", "forge"] as const).map((m) => <button key={m} className="btn small" aria-expanded={menu === m} aria-pressed={menu === m} onClick={() => { setMenu(menu === m ? null : m); setAim(null); }}>{cap(m)}</button>)}
          <button className="btn small" disabled={!idle.length} onClick={() => setSel(idle.map((u) => u.id))}>Idle workers <b>{idle.length}</b></button>
          <button className="btn small" disabled={!army.length} onClick={() => setSel(army.map((u) => u.id))}>Army <b>{army.length}</b></button>
        </div>
        {chosen.length > 0 && <div className="acts chosen">
          <span className="who">{[...groups].map(([t, n]) => <span key={t}><img src={picture("unit", t, p)} alt={UNITS[t].label} />{n}</span>)}</span>
          {fighters.length > 0 && <><button className="btn small" aria-pressed={aim?.k === "attack"} onClick={() => setAim({ k: "attack" })}>Attack</button><button className="btn small" aria-pressed={aim?.k === "guard"} onClick={() => setAim({ k: "guard" })}>Guard</button></>}
          {foot.length > 0 && <button className="btn small" aria-pressed={aim?.k === "ambush"} onClick={() => setAim({ k: "ambush" })}>Hide</button>}
          {fighters.length > 0 && <button className="btn small" onClick={() => give({ do: "retreat", units: ids(fighters) })}>Pull back</button>}
          {galley && foot.length > 0 && <button className="btn small" aria-pressed={aim?.k === "ferry"} onClick={() => setAim({ k: "ferry" })}>Ferry</button>}
          {workers.length > 0 && <><button className="btn small" aria-pressed={aim?.k === "chains"} disabled={!sim.has(p, "blacksmith")} title={sim.has(p, "blacksmith") ? "" : "Needs a blacksmith"} onClick={() => setAim({ k: "chains" })}>Lay chains</button><button className="btn small" aria-pressed={aim?.k === "road"} onClick={() => setAim({ k: "road" })}>Pave road</button></>}
          <button className="sq" aria-label="Clear selection" onClick={() => setSel([])}><Icon name="close" size={15} /></button>
        </div>}
      </div>
    </div>
  );
}
