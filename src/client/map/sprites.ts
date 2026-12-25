import type { BuildingType, UnitType } from "../../engine/types.ts";
import { INK, TINCTURES, drawShield } from "./palette.ts";

type C = CanvasRenderingContext2D;
const SKIN = "#e7c39c", STEEL = "#c9d1d3", STEEL_D = "#7f8b8f", WOOD = "#8a6238", WOOD_D = "#5a3e22", HORSE = "#6d4a32";

const poly = (c: C, pts: number[], fill?: string, stroke = true) => {
  c.beginPath();
  for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, pts[i], pts[i + 1]);
  c.closePath();
  if (fill) { c.fillStyle = fill; c.fill(); }
  if (stroke) c.stroke();
};
const disc = (c: C, x: number, y: number, r: number, fill: string, stroke = true) => {
  c.beginPath(); c.arc(x, y, r, 0, 7); c.fillStyle = fill; c.fill();
  if (stroke) c.stroke();
};
const line = (c: C, pts: number[], color: string, width: number) => {
  c.save(); c.strokeStyle = color; c.lineWidth = width; c.beginPath();
  for (let i = 0; i < pts.length; i += 2) (i ? c.lineTo : c.moveTo).call(c, pts[i], pts[i + 1]);
  c.stroke(); c.restore();
};
/** A stick or blade: dark edge first, color on top. */
const rod = (c: C, pts: number[], color: string, width: number) => { line(c, pts, INK, width + 3); line(c, pts, color, width); };

/** Figures are drawn in a 64 x 64 box, feet at y = 58, facing right. */
const FIGURES: Record<UnitType, (c: C, p: number) => void> = {
  villager(c, p) {
    const t = TINCTURES[p];
    rod(c, [44, 54, 50, 24], WOOD, 2.5);
    poly(c, [43, 26, 57, 22, 55, 30], STEEL_D);
    poly(c, [22, 57, 25, 33, 41, 33, 44, 57], t.main);
    c.fillStyle = t.dark; c.fillRect(24, 45, 18, 4);
    disc(c, 33, 25, 8.5, SKIN);
    poly(c, [22, 21, 33, 12, 45, 21], "#d8bd7a");
  },
  scout(c, p) {
    horse(c, "#a5794f", null);
    rider(c, p, false);
    rod(c, [44, 34, 44, 6], WOOD, 2);
    poly(c, [44, 6, 60, 11, 44, 17], TINCTURES[p].main);
  },
  spearman(c, p) {
    const t = TINCTURES[p];
    rod(c, [47, 58, 47, 5], WOOD, 2.8);
    poly(c, [47, -1, 51.5, 9, 47, 13, 42.5, 9], STEEL);
    poly(c, [20, 57, 23, 32, 41, 32, 44, 57], t.dark);
    disc(c, 33, 24, 8.5, SKIN);
    c.beginPath(); c.arc(33, 23, 9.5, Math.PI, 0); c.closePath(); c.fillStyle = STEEL; c.fill(); c.stroke();
    drawShield(c, p, 12, 31, 21, 25, 2.5);
  },
  archer(c, p) {
    const t = TINCTURES[p];
    poly(c, [20, 57, 23, 33, 40, 33, 43, 57], t.main);
    c.fillStyle = WOOD_D; c.fillRect(22, 46, 20, 3.5);
    disc(c, 32, 25, 8, SKIN);
    c.beginPath(); c.moveTo(21, 32); c.quadraticCurveTo(20, 12, 34, 13); c.quadraticCurveTo(38, 14, 39, 19); c.quadraticCurveTo(29, 18, 29, 34); c.closePath(); c.fillStyle = t.dark; c.fill(); c.stroke();
    c.save(); c.lineWidth = 6; c.beginPath(); c.arc(38, 37, 19, -1.25, 1.25); c.stroke(); c.strokeStyle = "#c08a4d"; c.lineWidth = 3; c.stroke(); c.restore();
    line(c, [44, 19, 40, 37, 44, 55], "#f1ead6", 1.5);
    rod(c, [32, 37, 60, 37], "#e9dcb8", 1.5);
  },
  knight(c, p) {
    horse(c, HORSE, p);
    rider(c, p, true);
    rod(c, [22, 41, 66, 24], "#e6d9b8", 3);
    drawShield(c, p, 21, 25, 13, 16, 2);
  },
  ram(c, p) {
    const t = TINCTURES[p];
    rod(c, [6, 42, 62, 42], WOOD, 7);
    c.fillStyle = STEEL_D; c.beginPath(); c.rect(56, 36, 8, 12); c.fill(); c.stroke();
    poly(c, [8, 34, 20, 14, 46, 14, 56, 34], t.main);
    line(c, [20, 14, 16, 34], t.dark, 3); line(c, [33, 14, 32, 34], t.dark, 3); line(c, [46, 14, 48, 34], t.dark, 3);
    for (const x of [18, 46]) { disc(c, x, 51, 7.5, WOOD); disc(c, x, 51, 2.4, INK, false); }
  },
  fisher(c, p) {
    rod(c, [32, 42, 32, 10], WOOD, 2.5);
    poly(c, [34, 12, 54, 34, 34, 36], TINCTURES[p].main);
    c.beginPath(); c.moveTo(8, 40); c.lineTo(58, 40); c.quadraticCurveTo(52, 56, 40, 56); c.lineTo(22, 56); c.quadraticCurveTo(12, 54, 8, 40); c.closePath(); c.fillStyle = WOOD; c.fill(); c.stroke();
  },
  galley(c, p) {
    const t = TINCTURES[p];
    for (let i = 0; i < 5; i++) rod(c, [14 + i * 9, 48, 9 + i * 9, 62], "#d8bd7a", 1.6);
    rod(c, [32, 44, 32, 0], WOOD, 3);
    c.beginPath(); c.moveTo(13, 6); c.quadraticCurveTo(32, 1, 53, 6); c.quadraticCurveTo(60, 20, 53, 34); c.quadraticCurveTo(33, 28, 13, 34); c.quadraticCurveTo(20, 20, 13, 6); c.closePath(); c.fillStyle = t.main; c.fill(); c.stroke();
    c.save(); c.clip(); c.fillStyle = t.mark; for (const x of [21, 37, 51]) c.fillRect(x, 0, 6, 36); c.restore();
    c.beginPath(); c.moveTo(0, 34); c.quadraticCurveTo(8, 42, 14, 42); c.lineTo(52, 42); c.quadraticCurveTo(62, 40, 66, 30); c.quadraticCurveTo(66, 54, 50, 56); c.lineTo(14, 56); c.quadraticCurveTo(2, 52, 0, 34); c.closePath(); c.fillStyle = WOOD; c.fill(); c.stroke();
    line(c, [10, 48, 56, 48], t.main, 3);
  },
};

function horse(c: C, coat: string, p: number | null) {
  for (const [x, lean] of [[16, -4], [24, 3], [42, -3], [50, 5]]) rod(c, [x, 46, x + lean, 60], coat, 4);
  c.beginPath(); c.moveTo(10, 40); c.quadraticCurveTo(12, 32, 24, 34); c.lineTo(42, 34); c.lineTo(52, 18); c.lineTo(57, 14); c.lineTo(66, 24); c.lineTo(63, 29); c.lineTo(57, 27); c.lineTo(54, 46); c.quadraticCurveTo(34, 52, 14, 49); c.closePath();
  c.fillStyle = coat; c.fill(); c.stroke();
  rod(c, [10, 40, 3, 52], coat, 3);
  if (p !== null) {
    const t = TINCTURES[p];
    poly(c, [12, 36, 30, 34, 31, 56, 24, 53, 18, 57, 11, 53], t.main);
    poly(c, [40, 35, 50, 24, 56, 30, 55, 55, 48, 52, 41, 56], t.main);
    line(c, [13, 47, 30, 47], t.mark, 3); line(c, [42, 47, 55, 47], t.mark, 3);
  }
}

function rider(c: C, p: number, helm: boolean) {
  const t = TINCTURES[p];
  poly(c, [25, 41, 27, 20, 40, 20, 42, 41], helm ? STEEL : t.main);
  if (helm) {
    c.beginPath(); c.rect(26, 4, 15, 16); c.fillStyle = STEEL; c.fill(); c.stroke();
    c.fillStyle = INK; c.fillRect(32, 10, 9, 2.6);
    c.beginPath(); c.moveTo(33, 4); c.quadraticCurveTo(20, -6, 15, 7); c.quadraticCurveTo(24, 3, 33, 4); c.closePath(); c.fillStyle = t.main; c.fill(); c.stroke();
  } else { disc(c, 34, 13, 7.5, SKIN); c.beginPath(); c.arc(34, 12, 8.4, Math.PI, 0); c.closePath(); c.fillStyle = t.dark; c.fill(); c.stroke(); }
}

const wall = (c: C, x: number, y: number, w: number, h: number, fill = "#d9d2bd") => { c.fillStyle = fill; c.beginPath(); c.rect(x, y, w, h); c.fill(); c.stroke(); c.fillStyle = "rgba(16,36,42,.16)"; c.fillRect(x + w * 0.62, y, w * 0.38, h); };
const gable = (c: C, x: number, y: number, w: number, h: number, p: number) => { const t = TINCTURES[p]; poly(c, [x - 4, y, x + w * 0.24, y - h, x + w * 0.76, y - h, x + w + 4, y], t.main); c.save(); c.globalAlpha = 0.5; poly(c, [x + w * 0.62, y, x + w * 0.62, y - h, x + w * 0.76, y - h, x + w + 4, y], t.dark, false); c.restore(); };
const door = (c: C, x: number, y: number, w: number, h: number) => { c.fillStyle = WOOD_D; c.beginPath(); c.moveTo(x, y); c.lineTo(x, y - h * 0.6); c.quadraticCurveTo(x + w / 2, y - h * 1.2, x + w, y - h * 0.6); c.lineTo(x + w, y); c.closePath(); c.fill(); c.stroke(); };
const crenel = (c: C, x: number, y: number, w: number, fill = "#d9d2bd") => { const n = Math.max(2, Math.round(w / 12)), s = w / (n * 2 - 1); c.fillStyle = fill; for (let i = 0; i < n; i++) { c.beginPath(); c.rect(x + i * s * 2, y - 6, s, 7); c.fill(); c.stroke(); } };
const flag = (c: C, x: number, y: number, p: number, h = 26) => { rod(c, [x, y, x, y - h], WOOD, 2); poly(c, [x + 1, y - h, x + 20, y - h + 5, x + 1, y - h + 11], TINCTURES[p].main); };

/** Buildings are drawn with the footprint as 48 pixels per tile, rising above it. */
export const B = 48;
export const RISE = 34;
const HOUSES: Record<BuildingType, (c: C, p: number) => void> = {
  keep(c, p) {
    wall(c, 30, 30, 84, 92, "#cfc8b4"); crenel(c, 30, 30, 84, "#cfc8b4");
    for (const x of [6, 104]) { wall(c, x, 34, 34, 100); crenel(c, x, 34, 34); poly(c, [x - 5, 26, x + 17, -6, x + 39, 26], TINCTURES[p].main); }
    wall(c, 48, 4, 48, 60); crenel(c, 48, 4, 48); drawShield(c, p, 59, 20, 26, 32, 2.5);
    door(c, 58, 134, 28, 42); flag(c, 72, 0, p, 32);
    c.fillStyle = INK; for (const [x, y] of [[20, 62], [118, 62], [20, 92], [118, 92]]) c.fillRect(x, y, 5, 13);
  },
  village(c, p) {
    wall(c, 50, 30, 38, 28); gable(c, 50, 30, 38, 24, p); door(c, 64, 58, 9, 16);
    wall(c, 6, 54, 42, 32); gable(c, 6, 54, 42, 26, p); door(c, 20, 86, 11, 19);
    wall(c, 54, 66, 34, 24); gable(c, 54, 66, 34, 20, p); door(c, 65, 90, 10, 15);
  },
  farm(c, p) {
    c.fillStyle = "#a08a4e"; c.beginPath(); c.rect(3, 3, 90, 90); c.fill(); c.stroke();
    for (let i = 0; i < 6; i++) { line(c, [10, 13 + i * 14, 86, 13 + i * 14], i % 2 ? "#d9bc55" : "#c4a545", 7); line(c, [10, 17 + i * 14, 86, 17 + i * 14], "#7c6a38", 1.5); }
    flag(c, 10, 90, p, 24);
  },
  armory(c, p) {
    wall(c, 6, 36, 84, 52); gable(c, 6, 36, 84, 32, p); door(c, 38, 88, 20, 30);
    rod(c, [16, 74, 32, 50], STEEL, 2.6); rod(c, [32, 74, 16, 50], STEEL, 2.6); drawShield(c, p, 67, 50, 17, 21, 2);
  },
  blacksmith(c, p) {
    c.fillStyle = "#8d8f8a"; c.beginPath(); c.rect(66, -8, 17, 60); c.fill(); c.stroke();
    wall(c, 6, 40, 84, 48, "#b8ab93"); gable(c, 6, 40, 84, 28, p);
    c.fillStyle = "#2b2220"; c.beginPath(); c.rect(16, 54, 36, 34); c.fill(); c.stroke();
    c.fillStyle = "#ff8a3a"; c.beginPath(); c.moveTo(22, 87); c.quadraticCurveTo(24, 68, 33, 62); c.quadraticCurveTo(44, 72, 46, 87); c.closePath(); c.fill();
    c.fillStyle = "#ffd97a"; c.beginPath(); c.moveTo(28, 87); c.quadraticCurveTo(30, 76, 34, 72); c.quadraticCurveTo(40, 79, 41, 87); c.closePath(); c.fill();
    poly(c, [60, 78, 84, 78, 78, 84, 78, 89, 66, 89, 66, 84], STEEL_D);
  },
  hospital(c, p) {
    wall(c, 8, 38, 80, 50, "#eeeade"); gable(c, 8, 38, 80, 30, p); door(c, 40, 88, 16, 26);
    disc(c, 48, 22, 11, "#f7f4ea"); c.fillStyle = "#2f8a72"; c.fillRect(45, 14, 6, 16); c.fillRect(40, 19, 16, 6);
    c.fillStyle = "#2f8a72"; for (const x of [18, 68]) { c.beginPath(); c.rect(x, 54, 10, 13); c.fill(); c.stroke(); }
  },
  tower(c, p) {
    wall(c, 11, 0, 26, 44); wall(c, 6, -12, 36, 16); crenel(c, 6, -12, 36); flag(c, 24, -16, p, 22);
    c.fillStyle = INK; c.fillRect(22, 14, 4, 11);
  },
  dock(c, p) {
    c.fillStyle = "#a87c4a"; c.beginPath(); c.rect(4, 44, 88, 46); c.fill(); c.stroke();
    for (let i = 1; i < 6; i++) line(c, [4 + i * 14.6, 45, 4 + i * 14.6, 89], WOOD_D, 1.6);
    wall(c, 12, 26, 44, 32, "#c5ac84"); gable(c, 12, 26, 44, 22, p); door(c, 26, 58, 14, 20);
    rod(c, [72, 72, 72, 18], WOOD, 3.5); rod(c, [72, 20, 92, 30], WOOD, 3); line(c, [91, 30, 91, 50], INK, 1.5); flag(c, 72, 20, p, 20);
  },
};

const cache = new Map<string, HTMLCanvasElement>();
const make = (key: string, w: number, h: number, draw: (c: C) => void) => {
  let cv = cache.get(key);
  if (!cv) {
    cv = document.createElement("canvas");
    cv.width = Math.max(1, Math.ceil(w)); cv.height = Math.max(1, Math.ceil(h));
    const c = cv.getContext("2d")!;
    c.lineJoin = "round"; c.lineCap = "round"; c.strokeStyle = INK;
    draw(c);
    if (cache.size > 900) cache.clear();
    cache.set(key, cv);
  }
  return cv;
};

/** Sizes are bucketed so that zooming reuses crisp sprites instead of drawing vectors every frame. */
const bucket = (px: number) => [16, 22, 30, 40, 54, 72, 96, 128, 176][[16, 22, 30, 40, 54, 72, 96, 128, 176].findIndex((b) => b >= px)] ?? 176;

export function unitSprite(type: UnitType, p: number, face: number, px: number) {
  const b = bucket(px), k = b / 80;
  return make(`u${type}${p}${face}${b}`, b, b, (c) => {
    c.scale(k, k);
    if (face < 0) { c.translate(80, 0); c.scale(-1, 1); }
    c.translate(6, 14);
    c.lineWidth = b < 26 ? 4 : 2.8;
    FIGURES[type](c, p);
  });
}

/** Returned image covers the footprint plus RISE/48 of a tile above it and a small margin around. */
export function houseSprite(type: BuildingType, p: number, w: number, h: number, tilePx: number) {
  const b = bucket(tilePx), k = b / B;
  return make(`b${type}${p}${b}`, (w * B + 12) * k, (h * B + RISE + 6) * k, (c) => {
    c.scale(k, k); c.translate(6, RISE);
    c.lineWidth = b < 20 ? 3.4 : 2.4;
    HOUSES[type](c, p);
  });
}
