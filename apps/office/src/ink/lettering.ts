import type { Parts } from "./parts.ts";
import type { Tone } from "./theme.ts";

/** Pixel letters, five wide and seven tall. */
const GLYPHS: Record<string, string> = {
  A: ".###. #...# #...# ##### #...# #...# #...#",
  B: "####. #...# #...# ####. #...# #...# ####.",
  C: ".#### #.... #.... #.... #.... #.... .####",
  D: "####. #...# #...# #...# #...# #...# ####.",
  E: "##### #.... #.... ####. #.... #.... #####",
  F: "##### #.... #.... ####. #.... #.... #....",
  G: ".#### #.... #.... #.### #...# #...# .####",
  H: "#...# #...# #...# ##### #...# #...# #...#",
  I: "##### ..#.. ..#.. ..#.. ..#.. ..#.. #####",
  K: "#...# #..#. #.#.. ##... #.#.. #..#. #...#",
  L: "#.... #.... #.... #.... #.... #.... #####",
  M: "#...# ##.## #.#.# #.#.# #...# #...# #...#",
  N: "#...# ##..# #.#.# #..## #...# #...# #...#",
  O: ".###. #...# #...# #...# #...# #...# .###.",
  P: "####. #...# #...# ####. #.... #.... #....",
  R: "####. #...# #...# ####. #.#.. #..#. #...#",
  S: ".#### #.... #.... .###. ....# ....# ####.",
  T: "##### ..#.. ..#.. ..#.. ..#.. ..#.. ..#..",
  U: "#...# #...# #...# #...# #...# #...# .###.",
  V: "#...# #...# #...# #...# #...# .#.#. ..#..",
  W: "#...# #...# #...# #.#.# #.#.# ##.## #...#",
  X: "#...# #...# .#.#. ..#.. .#.#. #...# #...#",
  Y: "#...# #...# .#.#. ..#.. ..#.. ..#.. ..#..",
};

export interface Lettering {
  /** Height of the letters. */
  size: number;
  /** The left end of the baseline. */
  at: [x: number, y: number, z: number];
  depth: number;
  tone?: Tone;
  /** Text runs to the east; "z" makes it run to the north, to read it on the west wall. */
  along?: "x" | "z";
}

export const widthOf = (text: string, size: number) => ((text.length * 6 - 1) * size) / 7;

/** Builds letters out of blocks, one block per run of pixels. */
export function letter(parts: Parts, text: string, options: Lettering): Parts {
  const { size, at, depth, tone = "ink", along = "x" } = options;
  const pixel = size / 7;
  return parts.join(() => {
    [...text].forEach((character, i) => {
      GLYPHS[character]?.split(" ").forEach((row, line) => {
        for (const run of row.matchAll(/#+/g)) {
          const length = run[0].length * pixel;
          const start = (i * 6 + run.index) * pixel + length / 2;
          const y = at[1] + (6 - line) * pixel;
          if (along === "x") parts.box([length, pixel, depth], [at[0] + start, y, at[2]], tone);
          else parts.box([depth, pixel, length], [at[0], y, at[2] - start], tone);
        }
      });
    });
  });
}
