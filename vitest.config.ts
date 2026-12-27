import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    include: ["packages/*/test/**/*.test.ts", "apps/*/test/**/*.test.ts"],
    // SQLite is still experimental in Node 22, and says so every time.
    execArgv: ["--disable-warning=ExperimentalWarning"],
  },
});
