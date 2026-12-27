import { create } from "zustand";
import type { ThemeName } from "./ink/theme.ts";

const THEME_KEY = "agent-factory:theme";

interface View {
  /** The office you are in. */
  officeId: string | null;
  /** Whose file is open. */
  personId: string | null;
  theme: ThemeName;
}

/** What you are looking at. */
export const useView = create<View>(() => ({
  officeId: null,
  personId: null,
  theme: firstTheme(),
}));

function firstTheme(): ThemeName {
  const saved = localStorage.getItem(THEME_KEY);
  if (saved === "day" || saved === "night") return saved;
  return matchMedia("(prefers-color-scheme: dark)").matches ? "night" : "day";
}

export function setTheme(theme: ThemeName): void {
  localStorage.setItem(THEME_KEY, theme);
  useView.setState({ theme });
}

export const openFile = (personId: string | null) => useView.setState({ personId });
export const visitOffice = (officeId: string) => useView.setState({ officeId, personId: null });
