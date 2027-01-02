import { highlightFor } from "./highlight";

const [orange, green] = ["#f76707", "#2f9e44"];

it.each([
  ["#1e1e1e", orange], ["#e03131", orange], ["#1971c2", orange], ["#2f9e44", orange], ["#fff", orange],
  ["transparent", orange], [null, orange],
  ["#f08c00", green], ["#fd7e14", green], ["#f80", green], ["#FF8800AA", green], ["orange", green],
])("for the border %s it is %s", (border, highlight) => {
  expect(highlightFor(border)).toBe(highlight);
});
