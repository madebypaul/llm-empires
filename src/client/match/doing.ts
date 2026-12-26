import { arrives, buildLeft, whither } from "../../agents/ahead.ts";
import { clock } from "../../engine/chronicle.ts";
import { BUILDINGS, UNITS, isBoat } from "../../engine/rules.ts";
import { N, type Unit, type World } from "../../engine/types.ts";

const HERS = ["Agnes", "Maud", "Edith", "Alice", "Joan", "Isolde", "Matilda", "Cecily", "Rohese", "Emma", "Avice", "Hilda", "Sabina", "Ysmay", "Beatrix", "Mabel", "Gunnora", "Linnet", "Philippa", "Tamsin"];
const HIS = ["Wat", "Hugh", "Osbert", "Piers", "Godwin", "Ralf", "Thomas", "Aldous", "Simon", "Bertram", "Giles", "Edmund", "Harald", "Ivo", "Jory", "Kenelm", "Leofric", "Miles", "Odo", "Roland", "Tobias", "Wilf", "Anselm", "Cuthbert"];
/** Everybody has a name, and keeps it for the whole match. */
export const nameOf = (id: number, woman: boolean) => (woman ? HERS : HIS)[(id * 7 + (id >> 3)) % (woman ? HERS : HIS).length];

const RICH: Record<string, string> = { stone: "Quarrying stone", iron: "Digging iron ore", gold: "Mining gold", wood: "Felling a tree" };
const a = (s: string) => `${/^[aeiou]/.test(s) ? "an" : "a"} ${s}`;
const home = (w: World, p: number, x: number, y: number) => w.buildings.filter((b) => b.owner === p).sort((s, t) => Math.hypot(s.x - x, s.y - y) - Math.hypot(t.x - x, t.y - y))[0];
const later = (s: number) => (s > 12 ? `, there in ${s < 90 ? `${Math.round(s / 5) * 5} seconds` : `${Math.round(s / 60)} minutes`}` : "");

/** The same as an onlooker from another empire can tell: what they see, and nothing of why. */
export const seen = (u: Unit) => (u.target && u.cd > 0 ? "Fighting" : Math.hypot(u.x - u.px, u.y - u.py) > 0.004 ? "On the move" : "Standing about");

/** What somebody is doing right now, in plain words. */
export function doing(w: World, u: Unit, names: string[]): string {
  const o = u.order, moving = Math.hypot(u.x - u.px, u.y - u.py) > 0.004, foe = u.target ? w.units.find((q) => q.id === u.target) : undefined;
  if (u.aboard) return "Below deck, waiting to land";
  if (u.flee > w.tick) return "Running for shelter";
  if (foe && u.cd > 0) return `Fighting ${foe.owner >= 0 ? `${names[foe.owner]}’s ` : ""}${UNITS[foe.type].label}`;
  if (u.target && u.cd > 0) { const b = w.buildings.find((q) => q.id === u.target); if (b) return `Breaking into ${names[b.owner]}’s ${BUILDINGS[b.type].label}`; }
  switch (o.k) {
    case "gather": {
      const node = w.node[o.tile], load = Math.floor(u.carry);
      if (o.back) return load ? `Carrying ${load} ${u.carryRes} home` : "Walking home";
      if (moving) return o.farm ? "Walking to the field" : o.res === "food" ? "Off to pick berries" : `Walking out for ${o.res}`;
      return o.farm ? "Working the field" : node === N.berries ? "Picking berries" : RICH[o.res] ?? `Gathering ${o.res}`;
    }
    case "fish": return o.back ? `Bringing ${Math.floor(u.carry)} food to the dock` : moving ? "Rowing out to the fish" : "Hauling in the nets";
    case "build": {
      const b = w.buildings.find((q) => q.id === o.id); if (!b) return "Putting the tools away";
      const label = BUILDINGS[b.type].label, fix = b.done >= b.need, left = buildLeft(w, b);
      if (moving) return `Walking over to ${fix ? "mend" : "build"} ${a(label)}`;
      return fix ? `Mending the ${label}` : `Building ${a(label)}${left ? `, done in ${clock(left)}` : ""}`;
    }
    case "pave": return moving ? "Walking to the new road" : "Paving a road";
    case "lay": return moving ? "Carrying chains" : "Laying chains across the way";
    case "attack": { const to = whither(w, u.owner, o.x, o.y); return !moving ? "Holding the field" : `Marching ${to === "home" ? "home" : names.includes(to) ? `on ${to}` : `to ${to}`}${later(arrives(u))}`; }
    case "guard": return moving ? "Walking to the post" : "Standing guard";
    case "ambush": return u.hidden ? "Hiding in ambush" : "Creeping into hiding";
    case "retreat": return "Falling back";
    case "steal": return o.home ? "Slipping home with the loot" : moving ? `Sneaking up on ${names[o.to]}` : `Robbing ${names[o.to]}`;
    case "spy": return o.home ? "Bringing home what was seen" : moving ? `Sneaking up on ${names[o.to]}` : `Spying on ${names[o.to]}`;
    case "sabotage": return o.home ? "Getting away" : moving ? `Sneaking up on ${names[o.to]} with a torch` : `Setting a fire at ${names[o.to]}’s`;
    case "board": return "Boarding a ship";
    case "ferry": return o.phase === "load" ? "Taking people aboard" : "Sailing across";
    case "move": { const to = whither(w, u.owner, o.x, o.y); return !moving ? "Waiting" : `${isBoat(u.type) ? "Sailing" : u.type === "scout" || u.type === "knight" ? "Riding" : "Walking"} ${to === "home" ? "home" : `toward ${to}`}${later(arrives(u))}`; }
    case "idle": { if (moving) return "Stretching their legs"; const b = home(w, u.owner, u.x, u.y); return u.type === "villager" ? "Nothing to do, waiting for work" : isBoat(u.type) ? "At anchor" : b && Math.hypot(b.x - u.x, b.y - u.y) < 9 ? "Keeping watch at home" : "Waiting for orders"; }
  }
}
