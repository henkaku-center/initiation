import { expect, it } from "vitest";
import { heroDisplayProgress, heroProgress } from "@/lib/portal/heroProgress";

it("uses sticky travel even if the browser toolbar changes the viewport", () => {
  expect(heroProgress(-535, 2070, 1000)).toBe(.5);
  expect(heroProgress(-620, 2240, 1000)).toBe(.5);
});

it("clamps overscroll and skips motion when there is no sticky travel", () => {
  expect(heroProgress(50, 2240, 1000)).toBe(0);
  expect(heroProgress(-5000, 2240, 1000)).toBe(1);
  expect(heroProgress(-500, 1000, 1000)).toBe(0);
});

it("holds for 420ms after assembly and limits only the initial visual catch-up", () => {
  expect(heroDisplayProgress(.7, 420, 0)).toBe(0);
  expect(heroDisplayProgress(.7, 600, .15)).toBeCloseTo(.18);
  expect(heroDisplayProgress(.1, 600, .15)).toBe(.1);
  expect(heroDisplayProgress(.7, 1120, .68)).toBe(.7);
  expect(heroDisplayProgress(0, 600, .15)).toBe(0);
  expect(heroDisplayProgress(1, 50, 0)).toBe(1);
});

it("does not skip the approach after a stalled animation frame", () => {
  expect(heroDisplayProgress(.7, 1800, 0)).toBeCloseTo(.05);
  expect(heroDisplayProgress(.7, 1900, .05)).toBeCloseTo(.1);
});
