import { expect, it } from "vitest";
import { zoomAmountForProgress } from "../../../../public/demo-assets/gateway/henkaku-typography/zoom.js";

const scale = (amount: number) => 5000 ** (amount ** 1.35);
const original = (p: number) => Math.min(1, (p - .18) / .8);

it("zooms from the first pixel and retraces the curve back to 1x", () => {
  const forward = Array.from({ length: 2001 }, (_, i) => zoomAmountForProgress(i / 2000));
  expect(forward[0]).toBe(0);
  expect(scale(forward[1]).toFixed(4)).not.toBe("1.0000");
  expect(scale(zoomAmountForProgress(.0405))).toBeGreaterThan(1.03);
  for (let i = 1960; i > 0; i--) {
    expect(forward[i]).toBeGreaterThan(forward[i - 1]);
    expect(zoomAmountForProgress((i - 1) / 2000)).toBe(forward[i - 1]);
  }
});

it("matches the original curve through second order at blackout and preserves the rest", () => {
  for (let i = 550; i <= 1000; i++) {
    expect(zoomAmountForProgress(i / 1000)).toBe(original(i / 1000));
  }
  const h = .00001;
  const at = zoomAmountForProgress(.55);
  const left = zoomAmountForProgress(.55 - h);
  expect((at - left) / h).toBeCloseTo(1 / .8, 7);
  expect((at - 2 * left + zoomAmountForProgress(.55 - 2 * h)) / h ** 2).toBeCloseTo(0, 3);
});

it("speeds up the demo approach without changing the blackout or reversing direction", () => {
  const demo = (p: number) => zoomAmountForProgress(p, true);
  expect(scale(demo(.1))).toBeGreaterThan(2.3);
  expect(scale(demo(.2))).toBeGreaterThan(3.8);
  expect(demo(0)).toBe(0);
  for (let i = 1; i <= 1000; i++) {
    const p = i / 1000;
    if (p < .55) expect(demo(p)).toBeGreaterThan(zoomAmountForProgress(p));
    else expect(demo(p)).toBe(zoomAmountForProgress(p));
    if (p <= .98) expect(demo(p)).toBeGreaterThan(demo(p - .001));
  }
});
