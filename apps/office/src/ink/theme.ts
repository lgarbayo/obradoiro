import { Color } from "three";

/**
 * The office is a drawing: ink on paper. Colour belongs to people, and the accent is kept for
 * whatever needs you.
 */
export const TONES = ["paper", "ink", "accent", "own", "floor"] as const;
export type Tone = (typeof TONES)[number];

export type ThemeName = "day" | "night";

export interface Theme {
  paper: string;
  ink: string;
  accent: string;
  floor: string;
  /** What is around the office. */
  page: string;
  /** How dark the strokes in the shadows are, from 0 to 1. */
  hatch: number;
}

export const THEMES: Record<ThemeName, Theme> = {
  day: {
    paper: "#ffffff",
    ink: "#0d0c12",
    accent: "#8757ef",
    floor: "#ffffff",
    page: "#ffffff",
    hatch: 0.42,
  },
  night: {
    paper: "#1b1924",
    ink: "#f6f3ec",
    accent: "#a585ff",
    floor: "#15131c",
    page: "#121018",
    hatch: 0.2,
  },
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

/** Shared by every material, so changing the theme is changing these values. */
export const inkUniforms = {
  uTones: { value: TONES.map(() => new Color()) },
  uHatch: { value: 0 },
  /** Device pixels per CSS pixel. */
  uScale: { value: 1 },
};

export function applyTheme(name: ThemeName): void {
  const theme = THEMES[name];
  const colors: Record<Tone, string> = { ...theme, own: theme.paper };
  TONES.forEach((tone, i) => {
    inkUniforms.uTones.value[i]?.set(colors[tone]);
  });
  inkUniforms.uHatch.value = theme.hatch;
}
