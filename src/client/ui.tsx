import { useId, useSyncExternalStore, type CSSProperties, type ReactNode } from "react";
import { tell, type Part } from "../engine/chronicle.ts";
import type { GameEvent } from "../engine/types.ts";
import { TINCTURES } from "./map/palette.ts";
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
        {t.pattern === "pale" && <path d="M9.5 0h6v29h-6z" fill={t.mark} />}
        {t.pattern === "fess" && <path d="M0 9h25v6.5H0z" fill={t.mark} />}
        {t.pattern === "bend" && <path d="M0 0h7.5L25 17v9z" fill={t.mark} />}
        {t.pattern === "chevron" && <path d="M0 18.5 12.5 9 25 18.5v7L12.5 16 0 25.5z" fill={t.mark} />}
      </g>
      <path d="M1.5 1.5h22v12.6q0 8.8-11 13.4q-11-4.6-11-13.4z" fill="none" stroke="#0b2027" strokeWidth="2" />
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

export const Tell = ({ e, names }: { e: GameEvent; names: string[] }) => <Parts parts={tell(e)} names={names} />;

const PATHS: Record<string, string> = {
  play: "M7 4.5v15l12-7.5z", pause: "M6.5 5h4v14h-4zM13.5 5h4v14h-4z", back: "M14.5 5 7.5 12l7 7", close: "M6 6l12 12M18 6 6 18",
  plus: "M12 5v14M5 12h14", minus: "M5 12h14", eye: "M2.5 12q9.5-12 19 0q-9.5 12-19 0zM12 9.2a2.8 2.8 0 1 0 .01 0", target: "M12 3v4M12 17v4M3 12h4M17 12h4M12 8a4 4 0 1 0 .01 0", send: "M4 12h15M13 6l6 6-6 6",
};
export const Icon = ({ name, size = 18 }: { name: keyof typeof PATHS | string; size?: number }) => (
  <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" fill={name === "play" || name === "pause" ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[name]} /></svg>
);
