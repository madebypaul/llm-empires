import { RES } from "../../engine/rules.ts";
import type { Res, Stock } from "../../engine/types.ts";

/** One shape and one color per resource. */
export const Ore = ({ r }: { r: Res }) => (
  <svg className="ore" width="16" height="16" viewBox="0 0 16 16" aria-hidden="true">
    {r === "food" && <><circle cx="8" cy="9.2" r="5.8" fill="#e8694f" /><path d="M8 4q0-3 3.5-3" stroke="#a8d98c" strokeWidth="1.8" fill="none" strokeLinecap="round" /></>}
    {r === "wood" && <><rect x="1" y="4.5" width="13" height="7.5" rx="3.7" fill="#b57c45" /><circle cx="11.2" cy="8.2" r="2.5" fill="#f0d3a0" /></>}
    {r === "stone" && <path d="M2 12 3.5 5.5 9 2.5 13.5 6 14.5 12z" fill="#d8d2c8" />}
    {r === "iron" && <path d="M4.5 4h7l3.5 8H1z" fill="#9db4cc" />}
    {r === "gold" && <><circle cx="8" cy="8" r="6" fill="#ffd27a" /><circle cx="8" cy="8" r="3.4" fill="none" stroke="#a8742a" strokeWidth="1.3" /></>}
  </svg>
);
export const Cost = ({ cost, have }: { cost: Partial<Stock>; have?: Stock }) => (
  <span className="cost">{RES.filter((r) => cost[r]).map((r) => <span key={r} title={r} className={have && have[r] < cost[r]! ? "short" : ""}><Ore r={r} /><span className="sr">{r} </span>{cost[r]}</span>)}</span>
);
