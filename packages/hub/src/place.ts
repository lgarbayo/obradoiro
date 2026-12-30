import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * This runs from the repository, or from the package that is made out of it. There everything is in
 * one file, next to the built office, and it is started in another way.
 */
const here = import.meta.dirname;
const isPackage = !import.meta.filename.endsWith(".ts");
const root = isPackage ? here : join(here, "..", "..", "..");

/** The built office. */
export const OFFICE_DIR = isPackage ? join(root, "office") : join(root, "apps", "office", "dist");

/** What to type in a terminal to run this. */
export function command(args = ""): string {
  if (isPackage) return `npx obradoiro ${args}`.trimEnd();
  return args ? `npm start -- ${args}` : "npm start";
}

export const version = (): string =>
  JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
