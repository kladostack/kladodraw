import { defineConfig } from "vitest/config";
import { alias } from "./aliases";

// These tests unpack whole fonts or sort 20,000 items. Next to the others they
// run into timeouts.
const HEAVY_TESTS = [
  "packages/kladodraw/tests/scene/export.test.ts",
  "packages/kladodraw/tests/fractionalIndex.test.ts",
];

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
      project("engine", ["packages/**/*.test.{ts,tsx}"], 0, HEAVY_TESTS),
      project("engine-heavy", HEAVY_TESTS, 1),
    ],
  },
});
