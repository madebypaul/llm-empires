/** Players bring all the color; the ground stays quiet so allegiance reads at a glance. Sixteen hues are too many to tell apart alone, so neighbours in hue carry different charges. */
export type Charge = "chevron" | "bend" | "pale" | "fess" | "cross" | "saltire" | "quarter" | "chief";
export interface Tincture { name: string; main: string; dark: string; light: string; mark: string; pattern: Charge }

export const TINCTURES: Tincture[] = [
  { name: "red", main: "#e0452f", dark: "#8f2417", light: "#ff8a72", mark: "#ffe9d6", pattern: "chevron" },
  { name: "blue", main: "#3f7fe6", dark: "#1f4a96", light: "#9cc1ff", mark: "#e8f1ff", pattern: "pale" },
  { name: "gold", main: "#f3bd2c", dark: "#94690a", light: "#ffdf83", mark: "#4a3405", pattern: "bend" },
  { name: "white", main: "#f4f1e8", dark: "#8d8b83", light: "#ffffff", mark: "#2c3f45", pattern: "fess" },
  { name: "violet", main: "#8b4fd9", dark: "#4d2587", light: "#c8a2ff", mark: "#f6e9ff", pattern: "cross" },
  { name: "turquoise", main: "#1cc4b4", dark: "#0b6d66", light: "#8ff0e4", mark: "#06403c", pattern: "saltire" },
  { name: "orange", main: "#f5821f", dark: "#9a4a08", light: "#ffbd80", mark: "#40200a", pattern: "quarter" },
  { name: "pink", main: "#ff9ccf", dark: "#b0527f", light: "#ffd0e8", mark: "#7a1f4d", pattern: "chief" },
  { name: "black", main: "#33303a", dark: "#17151b", light: "#a9a4b5", mark: "#f0d58a", pattern: "chevron" },
  { name: "lime", main: "#b8ea2f", dark: "#5f7f0c", light: "#e0ff8c", mark: "#2d3d05", pattern: "pale" },
  { name: "wine", main: "#8c1740", dark: "#4d0a22", light: "#e2668f", mark: "#ffd9a8", pattern: "bend" },
  { name: "sky", main: "#8ad4ff", dark: "#3b82ab", light: "#c9ecff", mark: "#123f5e", pattern: "fess" },
  { name: "brown", main: "#8a5a35", dark: "#4b2e18", light: "#d9a679", mark: "#fbe7c4", pattern: "cross" },
  { name: "navy", main: "#27348f", dark: "#121a52", light: "#8a97ec", mark: "#ffd76b", pattern: "saltire" },
  { name: "magenta", main: "#e026b4", dark: "#86106a", light: "#ff8fe0", mark: "#fff0fb", pattern: "quarter" },
  { name: "grey", main: "#8b9096", dark: "#4b4f55", light: "#cfd4da", mark: "#6e1510", pattern: "chief" },
];

/** A charge as an outline in a box of 25 by 29, shared by the page and the map. */
export const CHARGES: Record<Charge, string> = {
  pale: "M9.5 0h6v29h-6z", fess: "M0 9h25v6.5H0z", bend: "M0 0h7.5L25 17v9z", chevron: "M0 18.5 12.5 9 25 18.5v7L12.5 16 0 25.5z",
  cross: "M10 0h5v9h10v5H15v15h-5V14H0V9h10z", saltire: "M0 0h5L12.5 9.500 20 0h5v3L15.500 13 25 25v4h-3.500L12.500 17 3.500 29H0v-4L9.500 13 0 3z",
  quarter: "M0 0h12.500v13H0zM12.500 13H25v16H12.500z", chief: "M0 0h25v9H0z",
};

export const INK = "#10242a";

/** Heater shield outline in a box from 0,0 to w,h. */
export function shieldPath(c: CanvasRenderingContext2D | Path2D, x: number, y: number, w: number, h: number) {
  c.moveTo(x, y);
  c.lineTo(x + w, y);
  c.lineTo(x + w, y + h * 0.48);
  c.quadraticCurveTo(x + w, y + h * 0.82, x + w / 2, y + h);
  c.quadraticCurveTo(x, y + h * 0.82, x, y + h * 0.48);
  c.closePath();
}

const paths = new Map<Charge, Path2D>();
export function drawShield(c: CanvasRenderingContext2D, p: number, x: number, y: number, w: number, h: number, line = 1.5) {
  const t = TINCTURES[p];
  if (!paths.has(t.pattern)) paths.set(t.pattern, new Path2D(CHARGES[t.pattern]));
  c.save();
  c.beginPath();
  shieldPath(c, x, y, w, h);
  c.fillStyle = t.main;
  c.fill();
  c.clip();
  c.translate(x, y); c.scale(w / 25, h / 29);
  c.fillStyle = t.mark;
  c.fill(paths.get(t.pattern)!);
  c.restore();
  c.beginPath();
  shieldPath(c, x, y, w, h);
  c.strokeStyle = INK;
  c.lineWidth = line;
  c.stroke();
}
