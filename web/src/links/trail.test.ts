import { isFull, MAX_STEPS, renameIn } from "./trail";
import type { Step } from "./trail";

const step = (name: string, storage: Step["storage"] = "folder"): Step => ({ name, storage, view: { scrollX: 1, scrollY: 2, zoom: 1 } });

it("holds ten steps", () => {
  const steps = Array.from({ length: MAX_STEPS }, (_, index) => step(String(index)));
  expect(MAX_STEPS).toBe(10);
  expect(isFull(steps.slice(1))).toBe(false);
  expect(isFull(steps)).toBe(true);
});

it("follows a renamed drawing, and not the one with the same name in the other place", () => {
  const trail = renameIn([step("a"), step("a", "drive"), step("b"), step("a")], "folder", "a", "c");
  expect(trail.map(({ name }) => name)).toEqual(["c", "a", "b", "c"]);
  expect(trail[0].view).toEqual({ scrollX: 1, scrollY: 2, zoom: 1 });
});
