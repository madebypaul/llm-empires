import type { GameEvent, Track, World } from "./types.ts";

/**
 * A whole world in one compact string. Maps are run-length coded, units become a table, and the
 * event list stays outside because it only ever grows: a snapshot says how many of them it includes.
 */
export interface Snapshot { tick: number; events: number; world: string }

const b64 = (bytes: number[]) => {
  let s = "";
  for (let i = 0; i < bytes.length; i += 8192) s += String.fromCharCode(...bytes.slice(i, i + 8192));
  return btoa(s);
};
const varint = (out: number[], v: number) => { while (v > 127) { out.push((v & 127) | 128); v = Math.floor(v / 128); } out.push(v); };
const reader = (text: string) => {
  const s = atob(text);
  let i = 0;
  return {
    more: () => i < s.length,
    next: () => { let v = 0, m = 1; for (;;) { const b = s.charCodeAt(i++); v += (b & 127) * m; if (b < 128) return v; m *= 128; } },
  };
};

const packTiles = (a: Uint8Array | Uint16Array) => {
  const out: number[] = [];
  for (let i = 0; i < a.length;) {
    let n = 1;
    while (i + n < a.length && a[i + n] === a[i]) n++;
    varint(out, a[i]); varint(out, n);
    i += n;
  }
  return b64(out);
};
const unpackTiles = <A extends Uint8Array | Uint16Array>(text: string, into: A): A => {
  const r = reader(text);
  for (let i = 0; r.more();) { const v = r.next(), n = r.next(); into.fill(v, i, i + n); i += n; }
  return into;
};

/** Slowly changing whole numbers, such as a graph's samples. */
const packSeries = (a: number[]) => {
  const out: number[] = [];
  let last = 0;
  for (const v of a) { const d = v - last; varint(out, d >= 0 ? d * 2 : -d * 2 - 1); last = v; }
  return b64(out);
};
const unpackSeries = (text: string) => {
  const r = reader(text), out: number[] = [];
  let v = 0;
  while (r.more()) { const d = r.next(); v += d % 2 ? -(d + 1) / 2 : d / 2; out.push(v); }
  return out;
};

interface Table { keys: string[]; rows: unknown[][] }
const table = (list: object[]): Table => {
  const keys = list.length ? Object.keys(list[0]) : [];
  return { keys, rows: list.map((o) => keys.map((k) => (o as Record<string, unknown>)[k])) };
};
const untable = (t: Table) => t.rows.map((r) => Object.fromEntries(t.keys.map((k, i) => [k, r[i]])));

export function packWorld(w: World): Snapshot {
  const { events, fx: _, terrain, node, amount, road, block, vis, units, players, ...rest } = w;
  return {
    tick: w.tick, events: events.length,
    world: JSON.stringify({
      ...rest, size: terrain.length,
      terrain: packTiles(terrain), node: packTiles(node), amount: packTiles(amount), road: packTiles(road), block: packTiles(block),
      vis: vis.map(packTiles), units: table(units),
      players: players.map((p) => ({ ...p, track: Object.fromEntries(Object.entries(p.track).map(([k, v]) => [k, packSeries(v)])) })),
    }),
  };
}

/** `events` may hold more than the snapshot knew of; the later ones are left out. */
export function unpackWorld(s: Snapshot, events: GameEvent[]): World {
  if (events.length < s.events) throw new Error("The snapshot is missing part of its history");
  const { size, ...o } = JSON.parse(s.world);
  const bytes = (t: string) => unpackTiles(t, new Uint8Array(size));
  return {
    ...o, fx: [], events: events.slice(0, s.events),
    terrain: bytes(o.terrain), node: bytes(o.node), amount: unpackTiles(o.amount, new Uint16Array(size)), road: bytes(o.road), block: bytes(o.block),
    vis: o.vis.map(bytes), units: untable(o.units),
    players: o.players.map((p: { track: Record<string, string> }) => ({ ...p, track: Object.fromEntries(Object.entries(p.track).map(([k, v]) => [k, unpackSeries(v)])) as Track })),
  } as World;
}
