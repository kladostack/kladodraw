import { titleFromFile } from "./names";

it.each([
  ["Plan.kladodraw", "Plan"],
  ["Plan v1.2.json", "Plan v1.2"],
  ["Plan.kladodraw.png", "Plan"],
  ["a:b?.svg", "a-b-"],
  [".png", "Untitled"],
])("names the import of %s %s", (file, title) => {
  expect(titleFromFile(file)).toBe(title);
});
