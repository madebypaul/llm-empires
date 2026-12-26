import { useId, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { tell, type Part } from "../engine/chronicle.ts";
import type { GameEvent } from "../engine/types.ts";
import { CHARGES, TINCTURES } from "./map/palette.ts";
import type { MatchStore } from "./store.ts";

export const useMatch = (s: MatchStore) => useSyncExternalStore(s.subscribe, s.snapshot);

/** A player's arms: color plus a charge, so allegiance never rests on hue alone. */
export function Shield({ p, size = 20 }: { p: number; size?: number }) {
  const id = useId();
  const t = TINCTURES[p] ?? TINCTURES[3];
  return (
    <svg className="shield" width={size} height={size * 1.16} viewBox="0 0 25 29" aria-hidden="true">
      <clipPath id={id}><path d="M1.5 1.5h22v12.6q0 8.8-11 13.4q-11-4.6-11-13.4z" /></clipPath>
      <g clipPath={`url(#${id})`}>
        <path d="M0 0h25v29H0z" fill={t.main} />
        <path d={CHARGES[t.pattern]} fill={t.mark} />
      </g>
      <path d="M1.5 1.5h22v12.6q0 8.8-11 13.4q-11-4.6-11-13.4z" fill="none" stroke="rgba(20,13,26,.85)" strokeWidth="2" />
    </svg>
  );
}

export const tint = (p: number) => ({ "--p": TINCTURES[p]?.main ?? "#fff", "--pl": TINCTURES[p]?.light ?? "#fff" }) as CSSProperties;

export function Name({ p, names }: { p: number; names: string[] }) {
  return <b className="name" style={tint(p)}>{names[p] ?? "?"}</b>;
}

export function Parts({ parts, names }: { parts: Part[]; names: string[] }) {
  return <>{parts.map((x, i): ReactNode => (typeof x === "string" ? x : <Name key={i} p={x.p} names={names} />))}</>;
}

/** With a store, someone playing reads only what their own side could know. */
export const Tell = ({ e, names, store }: { e: GameEvent; names: string[]; store?: MatchStore }) => <Parts parts={store ? store.tell(e) : tell(e)} names={names} />;

const PATHS: Record<string, string> = {
  play: "M7 4.5v15l12-7.5z", pause: "M8 5v14M16 5v14", back: "M14.5 5 7.5 12l7 7", close: "M6 6l12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14", minus: "M5 12h14", eye: "M2.5 12q9.5-12 19 0q-9.5 12-19 0zM12 9.2a2.8 2.8 0 1 0 .01 0", target: "M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 1 0 .01 0", send: "M4 12h15M13 6l6 6-6 6",
  health: "M12 20C6 15.5 3 12.3 3 8.7 3 6 5 4 7.5 4 9.4 4 11 5 12 6.7 13 5 14.6 4 16.5 4 19 4 21 6 21 8.7c0 3.6-3 6.8-9 11.3z",
  happiness: "M12 3a9 9 0 1 0 .01 0M8 14q4 4.4 8 0M9 9.2v.6M15 9.2v.6",
  wealth: "M4 8c0-1.7 3.6-3 8-3s8 1.3 8 3-3.6 3-8 3-8-1.3-8-3zM4 8v8c0 1.7 3.6 3 8 3s8-1.3 8-3V8M4 12c0 1.7 3.6 3 8 3s8-1.3 8-3",
  power: "M5 4l10.5 10.5M4 4v3l9 9M4 4h3l9 9M12.5 17.5l5-5M16 15l4.5 4.5",
  people: "M9 11a3.2 3.2 0 1 0-.01 0M3 19c0-3.4 2.6-5.6 6-5.6s6 2.2 6 5.6M16 5.3a3 3 0 0 1 0 5.6M17.5 13.8c2.2 .7 3.5 2.6 3.5 5.2",
  renown: "M4 17.500h16M4.5 14.5 3 7l5 3.500L12 5l4 5.500L21 7l-1.5 7.500z",
  peace: "M3 12l4-4 5 2 5-2 4 4-7 6.500q-2 1.6-4 0zM12 10l-3 3.2",
  tune: "M4 7h9M17 7h3M4 17h3M11 17h9M15 5v4M9 15v4", north: "M12 3l5 16-5-3.500L7 19z", talk: "M4 5h16v11h-9l-5 4v-4H4z", expand: "M4 9V4h5M20 9V4h-5M4 15v5h5M20 15v5h-5",
  home: "M4 11.500 12 5l8 6.500M6.500 10v9h11v-9M10.500 19v-5h3v5", whole: "M4 6l5-2 6 2 5-2v14l-5 2-6-2-5 2zM9 4v14M15 6v14", book: "M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3zM5 17a3 3 0 0 1 3-3h11", chart: "M4 19h16M6.500 16v-5M12 16V6M17.500 16v-8", blight: "M12 3c1 4 5 5.500 5 10a5 5 0 0 1-10 0c0-2 1-3 2-4 .5 1.500 1.500 2 2 2 .5-3 0-5 1-8z", copy: "M9 9h11v11H9zM5 15H4V4h11v1",
  walk: "M12.500 5.200a1.700 1.700 0 1 0-.01 0M9 21l2.500-6-2-3 1-5 3 2 3 1M11.500 15l3.500 6M10.500 7 7 9.500 6.500 13", up: "M12 19V5M6 11l6-6 6 6",
  month: "M12 4a8 8 0 1 0 .01 0M12 8v4l3 2",
};
export const Icon = ({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) => (
  <svg className="icon" width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill={name === "play" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);

/** Match time, with hours once there are any. */
export const hms = (seconds: number) => {
  const s = Math.max(0, Math.floor(seconds)), h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, two = (v: number) => String(v).padStart(2, "0");
  return h ? `${h}:${two(m)}:${two(s % 60)}` : `${m}:${two(s % 60)}`;
};
export const hours = (minutes: number) => (minutes % 60 ? `${minutes} minutes` : `${minutes / 60} hour${minutes === 60 ? "" : "s"}`);
export const whole = (v: number) => Math.round(v).toLocaleString("en-US");

/** A level from 0 to 100 as a hair-thin bar with its number. */
export function Level({ stat, value, label }: { stat: "health" | "happiness"; value: number; label?: boolean }) {
  return <span className={`level ${stat}${value < 35 ? " low" : ""}`} title={`${stat[0].toUpperCase()}${stat.slice(1)} ${Math.round(value)} of 100`}><Icon name={stat} size={15} />{label ? <em>{stat}</em> : <span className="sr">{stat}</span>}<i><i style={{ width: `${Math.max(0, Math.min(100, value))}%` }} /></i><b>{Math.round(value)}</b></span>;
}
