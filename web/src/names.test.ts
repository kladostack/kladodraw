import { copiesOf, matchesSearch, titleFromFile } from "./names";

it.each([
  ["Plan.kladodraw", "Plan"],
  ["Plan v1.2.json", "Plan v1.2"],
  ["Plan.kladodraw.png", "Plan"],
  ["a:b?.svg", "a-b-"],
  [".png", "Untitled"],
])("names the import of %s %s", (file, title) => {
  expect(titleFromFile(file)).toBe(title);
});

describe("second files of sync tools", () => {
  it.each([
    ["Plan (conflicted copy 2026-01-01)", true],
    ["Plan (Someone's conflicted copy 2026-01-01)", true],
    ["Plan.sync-conflict-20260101-101112-ABCDEFG", true],
    ["Plan_conflict-20260101-101112", true],
    ["Plan (1)", false],
    ["Plan-LAPTOP-12AB", false],
  ])("%s is one", (title, isCertain) => {
    const name = `${title}.kladodraw`;
    expect(copiesOf("Plan.kladodraw", ["Plan.kladodraw", name])).toEqual([{ name, isCertain }]);
  });

  it.each(["Plan 2", "Plan copy", "Plan (Copy)", "Plan-v2", "Plan-2026", "Planner (1)", "plan (1)"])("%s is not", (title) => {
    expect(copiesOf("Plan.kladodraw", [`${title}.kladodraw`])).toEqual([]);
  });
});

it.each([
  ["", true],
  ["  ", true],
  ["plan", true],
  ["net CAFE ", true],
  ["cafe\u0301", true],
  ["cafe garden", false],
])("searches for %j", (search, isFound) => {
  expect(matchesSearch("Café network plan", search)).toBe(isFound);
});
