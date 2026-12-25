import { useEffect, useRef, useState, type RefObject } from "react";
import { BUILDINGS, RES, SIZE, TECHS, TPS, UNITS, isBoat, isMilitary, isSoldier } from "../../engine/rules.ts";
import { N, type BasicCommand, type Building, type BuildingType, type Res, type Tech, type Unit, type UnitType } from "../../engine/types.ts";
import { portrait, type Scene } from "../map/renderer.ts";
import type { MatchStore } from "../store.ts";
import { Icon, useMatch } from "../ui.tsx";
import { Cost, Ore } from "./goods.tsx";
import type { MapHandle } from "./MapView.tsx";
import { cap } from "./words.tsx";

/** How tall what can be gathered stands, in tiles, for telling what the pointer is on. */
const HIGH: Record<number, number> = { [N.wood]: 2.6, [N.stone]: 0.5, [N.iron]: 0.5, [N.gold]: 0.5, [N.berries]: 0.5 };

type Aim = { k: "build"; type: BuildingType } | { k: "attack" | "guard" | "ambush" | "ferry" | "chains" | "road" | "swim" | "steal" | "spy" | "sabotage" } | null;
type Pointed = (kind: "down" | "move" | "up" | "context", x: number, y: number, e: PointerEvent | MouseEvent) => boolean;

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
  const workers = chosen.filter((u) => u.type === "villager"), fighters = chosen.filter((u) => isMilitary(u.type) || u.type === "scout"), foot = chosen.filter((u) => UNITS[u.type].kind === "foot"), thieves = chosen.filter((u) => u.type === "thief"), swimmers = chosen.filter((u) => u.type !== "ram" && !isBoat(u.type));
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
  const met = (b: Building) => b.owner === p || me.known.some((k) => k.id === b.id) || w.vis[p][(b.y + (b.h >> 1)) * SIZE + b.x + (b.w >> 1)] === 2;
  const houseAt = (x: number, y: number) => w.buildings.find((b) => x >= b.x && y >= b.y - 0.4 && x < b.x + b.w && y < b.y + b.h && met(b));
  /** The thing under the pointer, when it stands in front of the ground there: a tree, a rock, a building. */
  const touched = (x: number, y: number): [number, number] => {
    const h = map.current!, r = h.renderer!, roofs = new Map<number, number>();
    for (const b of w.buildings) if (met(b)) for (let j = b.y; j < b.y + b.h; j++) for (let i = b.x; i < b.x + b.w; i++) roofs.set(j * SIZE + i, r.tall(b.type) * 0.62);
    return r.touch(h.cam, x, y, (i) => roofs.get(i) ?? (w.vis[p][i] && w.node[i] !== N.fish ? HIGH[w.node[i]] ?? 0 : 0));
  };

  /** Do the obvious thing with the selection at this spot. */
  const smart = (gx: number, gy: number) => {
    const near = w.units.some((u) => u.owner !== p && sim.canSee(p, u) && Math.hypot(u.x - gx, u.y - 0.25 - gy) < 1);
    const [x, y] = near ? [gx, gy] : touched(gx, gy);
    const out: BasicCommand[] = [], tile = Math.floor(y) * SIZE + Math.floor(x), h = houseAt(x, y), X = Math.floor(x), Y = Math.floor(y);
    const foe = near || (h && h.owner !== p);
    const rest = chosen.filter((u) => u.type !== "villager");
    if (workers.length) {
      const res = ({ [N.wood]: "wood", [N.stone]: "stone", [N.iron]: "iron", [N.berries]: "food", [N.gold]: "gold" } as Record<number, Res>)[w.vis[p][tile] ? w.node[tile] : 0];
      if (h?.owner === p && h.type === "farm" && h.done >= h.need) out.push({ do: "gather", units: ids(workers), resource: "food", x: X, y: Y });
      else if (h?.owner === p && (h.done < h.need || h.hp < BUILDINGS[h.type].hp)) out.push({ do: "repair", building: h.id, units: ids(workers) });
      else if (res) out.push({ do: "gather", units: ids(workers), resource: res, x: X, y: Y });
      else out.push({ do: "move", units: ids(workers), x: X, y: Y });
    }
    if (rest.length) out.push(foe ? { do: "attack", units: ids(rest), x: X, y: Y } : { do: "move", units: ids(rest), x: X, y: Y });
    give(...out);
  };

  const strike = (x: number, y: number, x0 = x, y0 = y) => {
    if (aim?.k === "steal" || aim?.k === "spy" || aim?.k === "sabotage") [x, y] = touched(x, y);
    const X = Math.floor(x), Y = Math.floor(y), A = Math.floor(x0), B = Math.floor(y0);
    if (!aim) return;
    if (aim.k === "build") { const d = BUILDINGS[aim.type]; give({ do: "build", building: aim.type, x: Math.floor(x - d.w / 2 + 0.5), y: Math.floor(y - d.h / 2 + 0.5), ...(workers.length ? { units: ids(workers) } : {}) }); }
    else if (aim.k === "chains") give({ do: "chains", x: A, y: B, x2: X, y2: Y, ...(workers.length ? { units: ids(workers) } : {}) });
    else if (aim.k === "road") give({ do: "road", x: A, y: B, x2: X, y2: Y, ...(workers.length ? { units: ids(workers) } : {}) });
    else if (aim.k === "swim") give({ do: "move", units: ids(swimmers), x: X, y: Y, swim: true });
    else if (aim.k === "steal" || aim.k === "spy") { const h = houseAt(x, y); if (!h || h.owner === p) { setSaid("Choose a building of a rival you have met."); return; } give(aim.k === "spy" ? { do: "spy", units: ids(thieves), to: w.players[h.owner].name } : { do: "steal", units: ids(thieves), to: w.players[h.owner].name, x: X, y: Y }); }
    else if (aim.k === "sabotage") give({ do: "sabotage", units: ids(thieves), x: X, y: Y });
    else give({ do: aim.k, units: ids(aim.k === "ambush" ? foot : fighters), x: X, y: Y } as BasicCommand);
  };

  point.current = (kind, x, y, e) => {
    const mouse = !("pointerType" in e) || (e as PointerEvent).pointerType === "mouse";
    if (kind === "context") { if (Number.isNaN(x)) return true; if (aim) setAim(null); else if (chosen.length) smart(x, y); return true; }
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
      const inside = w.units.filter((u) => { if (u.owner !== p || u.aboard) return false; const [ux, uy] = r.toScreen(map.current!.cam, u.x, u.y); return ux >= Math.min(f.sx, sx) - 6 && ux <= Math.max(f.sx, sx) + 6 && uy >= Math.min(f.sy, sy) - 4 && uy <= Math.max(f.sy, sy) + 14; });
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
    const k = e.key.toLowerCase();
    if (k === "escape") { setAim(null); setMenu(null); if (!aim && !menu) setSel([]); }
    else if (k === "a" && fighters.length) setAim({ k: "attack" });
    else if (k === "g" && fighters.length) setAim({ k: "guard" });
    else if (k === "h" && foot.length) setAim({ k: "ambush" });
    else if (k === "r" && fighters.length) give({ do: "retreat", units: ids(fighters) });
    else return;
    e.preventDefault();
  };
  useEffect(() => { const f = (e: KeyboardEvent) => keys.current(e); addEventListener("keydown", f); return () => removeEventListener("keydown", f); }, []);

  if (!me.alive) return <div className="reins"><p className="said">Your keep has fallen. The rest of the match is yours to watch.</p></div>;
  const idle = w.units.filter((u) => u.owner === p && u.type === "villager" && u.order.k === "idle"), army = w.units.filter((u) => u.owner === p && isSoldier(u.type) && !u.aboard);
  const groups = new Map<UnitType, number>();
  for (const u of chosen) groups.set(u.type, (groups.get(u.type) ?? 0) + 1);
  const galley = w.units.some((u) => u.owner === p && u.type === "galley");
  const hint = aim ? { build: `Choose a site for the ${aim.k === "build" ? BUILDINGS[aim.type].label : ""}`, attack: "Choose where to attack", guard: "Choose where to stand guard", ambush: "Choose a forest to hide in", ferry: "Choose where to land", chains: "Drag a line for the chains. Tall grass hides them.", road: "Drag from one end of the road to the other", swim: "Choose the far shore. Some will drown.", steal: "Choose a rival’s storehouse or home", spy: "Choose any building of the rival to spy on", sabotage: "Choose a building to set on fire" }[aim.k] : said || (idle.length > 2 && w.tick < 60 * TPS ? `${matchMedia("(pointer: coarse)").matches ? "Your workers stand idle. Choose Idle workers, then tap berries, trees or stone." : "Your workers stand idle. Choose Idle workers, then right-click berries, trees or stone."}` : "");

  return (
    <div className="reins">
      {hint && <p className={`said${aim ? " aim" : ""}`} role="status">{hint}{aim && <button className="quiet" onClick={() => setAim(null)}>Cancel</button>}</p>}
      {menu && <div className="menu" role="menu">
        {menu === "build" && (Object.keys(BUILDINGS) as BuildingType[]).map((t) => <button key={t} role="menuitem" title={BUILDINGS[t].blurb} disabled={RES.some((r) => me.res[r] < BUILDINGS[t].cost[r])} onClick={() => { setAim({ k: "build", type: t }); setMenu(null); }}><img src={portrait(t, p)} alt="" /><b>{cap(BUILDINGS[t].label)}</b><Cost cost={BUILDINGS[t].cost} have={me.res} /></button>)}
        {menu === "train" && (Object.keys(UNITS) as UnitType[]).map((t) => { const d = UNITS[t], need = d.needs && !sim.has(p, d.needs) ? d.needs : !d.from.some((b) => sim.has(p, b)) ? d.from[0] : ""; return <button key={t} role="menuitem" title={d.blurb} disabled={!!need || RES.some((r) => me.res[r] < d.cost[r])} onClick={() => give({ do: "train", unit: t, count: 1 })}><img src={portrait(t, p)} alt="" /><b>{cap(d.label)}</b>{need ? <small>Needs {BUILDINGS[need as BuildingType].label}</small> : <Cost cost={d.cost} have={me.res} />}</button>; })}
        {menu === "forge" && (Object.keys(TECHS) as Tech[]).map((t) => { const d = TECHS[t], done = me.techs.includes(t), need = !sim.has(p, "blacksmith") ? "a blacksmith" : d.needs && !me.techs.includes(d.needs) ? TECHS[d.needs].label : ""; return <button key={t} role="menuitem" className="wide" disabled={done || !!need || RES.some((r) => me.res[r] < d.cost[r])} onClick={() => { give({ do: "research", tech: t }); setMenu(null); }}><b>{cap(d.label)}</b><small>{done ? "Forged" : need ? `Needs ${need}` : d.blurb}</small>{!done && !need && <Cost cost={d.cost} have={me.res} />}</button>; })}
      </div>}
      <div className="bar">
        <div className="stores">{RES.map((r) => <span key={r} title={cap(r)}><Ore r={r} /><b>{Math.floor(me.res[r])}</b><small>{r}</small></span>)}<span title="People, and how many the roofs can hold"><Icon name="people" size={16} /><b>{sim.pop(p)}/{sim.cap(p)}</b></span></div>
        <div className="acts">
          {(["build", "train", "forge"] as const).map((m) => <button key={m} className="btn small" aria-expanded={menu === m} aria-pressed={menu === m} onClick={() => { setMenu(menu === m ? null : m); setAim(null); }}>{cap(m)}</button>)}
          <button className="btn small" disabled={!idle.length} onClick={() => setSel(idle.map((u) => u.id))}>Idle workers <b>{idle.length}</b></button>
          <button className="btn small" disabled={!army.length} onClick={() => setSel(army.map((u) => u.id))}>Army <b>{army.length}</b></button>
        </div>
        {chosen.length > 0 && <div className="acts chosen">
          <span className="who">{[...groups].map(([t, n]) => <span key={t}><img src={portrait(t, p)} alt={UNITS[t].label} />{n}</span>)}</span>
          {fighters.length > 0 && <><button className="btn small" aria-pressed={aim?.k === "attack"} onClick={() => setAim({ k: "attack" })}>Attack</button><button className="btn small" aria-pressed={aim?.k === "guard"} onClick={() => setAim({ k: "guard" })}>Guard</button></>}
          {foot.length > 0 && <button className="btn small" aria-pressed={aim?.k === "ambush"} onClick={() => setAim({ k: "ambush" })}>Hide</button>}
          {fighters.length > 0 && <button className="btn small" onClick={() => give({ do: "retreat", units: ids(fighters) })}>Pull back</button>}
          {galley && foot.length > 0 && <button className="btn small" aria-pressed={aim?.k === "ferry"} onClick={() => setAim({ k: "ferry" })}>Ferry</button>}
          {swimmers.length > 0 && <button className="btn small" aria-pressed={aim?.k === "swim"} onClick={() => setAim({ k: "swim" })}>Swim</button>}
          {thieves.length > 0 && (["steal", "spy", "sabotage"] as const).map((k) => <button key={k} className="btn small" aria-pressed={aim?.k === k} onClick={() => setAim({ k })}>{k === "sabotage" ? "Set a fire" : cap(k)}</button>)}
          {workers.length > 0 && <><button className="btn small" aria-pressed={aim?.k === "chains"} disabled={!sim.has(p, "blacksmith")} title={sim.has(p, "blacksmith") ? "" : "Needs a blacksmith"} onClick={() => setAim({ k: "chains" })}>Lay chains</button><button className="btn small" aria-pressed={aim?.k === "road"} onClick={() => setAim({ k: "road" })}>Pave road</button></>}
          <button className="icon-btn" aria-label="Clear selection" onClick={() => setSel([])}><Icon name="close" size={15} /></button>
        </div>}
      </div>
    </div>
  );
}
