import { Color } from "three";

/**
 * The office is a drawing: ink on paper. Colour belongs to people, and the accent is kept for
 * whatever needs you.
 */
export const TONES = ["paper", "ink", "accent", "own"] as const;
export type Tone = (typeof TONES)[number];

export const PAPER = "#ffffff";
const COLORS: Record<Tone, string> = {
  paper: PAPER,
  ink: "#0d0c12",
  accent: "#8757ef",
  own: PAPER,
};

/** Sweatshirts. No purple here: that one means "look at this". */
export const SWEATSHIRTS = [
  "#ff5c39",
  "#2f9bff",
  "#ffb31f",
  "#12a38f",
  "#ff7fb5",
  "#86c440",
  "#c8713f",
  "#35c4dc",
  "#d9304f",
  "#f0dc32",
] as const;

/** Employees get their colour in the order they are hired, so neighbours never match. */
export const sweatshirt = (number: number): string =>
  SWEATSHIRTS[(number - 1) % SWEATSHIRTS.length] ?? SWEATSHIRTS[0];

/** Shared by every material. */
export const inkUniforms = {
  uTones: { value: TONES.map((tone) => new Color(COLORS[tone])) },
  /** Device pixels per CSS pixel. */
  uScale: { value: 1 },
};
