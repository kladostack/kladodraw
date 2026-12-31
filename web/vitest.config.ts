import { defineConfig } from "vitest/config";
import { alias } from "./aliases";

// These tests unpack whole fonts. Next to the others they run into timeouts.
const FONT_TESTS = "packages/kladodraw/tests/scene/export.test.ts";

const project = (name: string, include: string[], groupOrder: number, exclude: string[] = []) => ({
  extends: true as const,
  test: { name, include, exclude: ["**/node_modules/**", ...exclude], sequence: { groupOrder } },
});

export default defineConfig({
  resolve: { alias },
  test: {
    // the engine's tests rely on hooks that run in parallel
    sequence: { hooks: "parallel" },
    setupFiles: ["./packages/setupTests.ts"],
    globals: true,
    environment: "jsdom",
    pool: "forks",
    maxWorkers: "40%",
    projects: [
      project("app", ["src/**/*.test.{ts,tsx}"], 0),
      project("engine", ["packages/**/*.test.{ts,tsx}"], 0, [FONT_TESTS]),
      project("engine-fonts", [FONT_TESTS], 1),
    ],
  },
});
