import { describe, expect, test } from "vitest";
import { arrange, type Label } from "../src/office/labels.ts";

const PHONE = 390;
const speech = (x: number, y = 300): Label => ({ x, y, width: 230, height: 20, isSpeech: true });
const name = (x: number, y = 300): Label => ({ x, y, width: 132, height: 20, isSpeech: false });
const place = (label: Label, width = PHONE) => arrange([label], width)[0];

test("with room to spare, words start over whoever says them and names are centred", () => {
  expect(place(speech(100))).toMatchObject({ left: 100, right: 330, bottom: 300 });
  expect(place(name(200))).toMatchObject({ left: 134, right: 266, bottom: 300 });
});

describe.each([
  ["words", speech],
  ["names", name],
])("%s", (_, label) => {
  test("are whole and over the head wherever it is in the window", () => {
    for (let x = 6; x <= PHONE - 6; x++) {
      const box = place(label(x));
      expect(box?.left).toBeGreaterThanOrEqual(6);
      expect(box?.right).toBeLessThanOrEqual(PHONE - 6);
      expect(box?.left).toBeLessThanOrEqual(x);
      expect(box?.right).toBeGreaterThanOrEqual(x);
    }
  });

  test("leave the window with whoever leaves it", () => {
    expect(place(label(-300))?.right).toBeLessThan(0);
    expect(place(label(PHONE + 300))?.left).toBeGreaterThan(PHONE);
  });

  test("do not jump while somebody walks across the window", () => {
    for (let x = -300; x < PHONE + 300; x++) {
      const step = (place(label(x + 1))?.left ?? Number.NaN) - (place(label(x))?.left ?? 0);
      expect(step).toBeGreaterThanOrEqual(0);
      expect(step).toBeLessThanOrEqual(1);
    }
  });
});

test("something wider than the window starts where it can be read", () => {
  expect(place(speech(100), 200)?.left).toBe(6);
});

test("the ones behind move up when they would cover a closer one", () => {
  const [front, behind] = arrange([speech(100, 300), name(250, 290)], PHONE);
  expect(front?.bottom).toBe(300);
  expect(behind?.bottom).toBeLessThan(front?.top ?? 0);
});

test("and stay when there is nothing under them", () => {
  // The words start at 200, so the name on the left is free, though not if they were centred.
  const [, left] = arrange([speech(200, 300), name(120, 295)], 1200);
  expect(left?.bottom).toBe(295);
});
