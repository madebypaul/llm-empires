/** Players bring all the color; the ground stays quiet so allegiance reads at a glance. */
export interface Tincture { name: string; main: string; dark: string; light: string; mark: string; pattern: "chevron" | "bend" | "pale" | "fess" }

export const TINCTURES: Tincture[] = [
  { name: "red", main: "#e0452f", dark: "#8f2417", light: "#ff8a72", mark: "#ffe9d6", pattern: "chevron" },
  { name: "blue", main: "#4a86e8", dark: "#234e9c", light: "#9cc1ff", mark: "#e8f1ff", pattern: "pale" },
  { name: "gold", main: "#f0b92b", dark: "#94690a", light: "#ffdf83", mark: "#4a3405", pattern: "bend" },
  { name: "white", main: "#f4f1e8", dark: "#8d8b83", light: "#ffffff", mark: "#2c3f45", pattern: "fess" },
];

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

export function drawShield(c: CanvasRenderingContext2D, p: number, x: number, y: number, w: number, h: number, line = 1.5) {
  const t = TINCTURES[p];
  c.save();
  c.beginPath();
  shieldPath(c, x, y, w, h);
  c.fillStyle = t.main;
  c.fill();
  c.clip();
  c.fillStyle = t.mark;
  c.beginPath();
  if (t.pattern === "pale") c.rect(x + w * 0.38, y, w * 0.24, h);
  else if (t.pattern === "fess") c.rect(x, y + h * 0.3, w, h * 0.22);
  else if (t.pattern === "bend") { c.moveTo(x - 1, y - 1); c.lineTo(x + w * 0.3, y - 1); c.lineTo(x + w + 1, y + h * 0.62); c.lineTo(x + w + 1, y + h * 0.92); c.closePath(); }
  else { c.moveTo(x, y + h * 0.62); c.lineTo(x + w / 2, y + h * 0.3); c.lineTo(x + w, y + h * 0.62); c.lineTo(x + w, y + h * 0.86); c.lineTo(x + w / 2, y + h * 0.54); c.lineTo(x, y + h * 0.86); c.closePath(); }
  c.fill();
  c.restore();
  c.beginPath();
  shieldPath(c, x, y, w, h);
  c.strokeStyle = INK;
  c.lineWidth = line;
  c.stroke();
}
