import { describe, expect, it } from "vitest";
import { firstMet } from "../src/client/map/land.ts";
import { SIZE } from "../src/engine/rules.ts";

const flat = () => 0;
/** An eye to the south, looking down and north at a spot on level ground. */
const eye = { x: 50.5, y: 20, z: 80 };

describe("what the pointer is on", () => {
  const tree = 60 * SIZE + 50, wood = (tile: number) => (tile === tree ? 2.6 : 0);
  it("is the tree when its crown hides the ground behind", () => {
    // The crown at z 60.5 covers ground up to about three tiles behind it.
    expect(firstMet(eye, { x: 50.5, y: 0, z: 58.4 }, flat, wood)).toEqual([50.5, 60.5]);
  });
  it("is the tree when its foot is clicked", () => { expect(firstMet(eye, { x: 50.5, y: 0, z: 60.5 }, flat, wood)).toEqual([50.5, 60.5]); });
  it("is the ground when the view passes over, beside or in front of the tree", () => {
    for (const spot of [{ x: 50.5, y: 0, z: 50 }, { x: 53.5, y: 0, z: 58.4 }, { x: 50.5, y: 0, z: 63 }]) expect(firstMet(eye, spot, flat, wood)).toBeNull();
  });
  it("follows hills and stays on the map", () => {
    expect(firstMet({ x: 50.5, y: 26, z: 80 }, { x: 50.5, y: 6, z: 58.4 }, () => 6, wood)).toEqual([50.5, 60.5]);
    expect(firstMet({ x: 2, y: 20, z: SIZE + 20 }, { x: 2, y: 0, z: SIZE + 3 }, flat, () => 9)).toBeNull();
  });
});
