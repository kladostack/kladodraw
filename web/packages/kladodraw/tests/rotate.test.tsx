import React from "react";
import { render, unmountComponent } from "./test-utils";
import { reseed } from "../random";
import { UI } from "./helpers/ui";
import { Kladodraw } from "../index";
import { expect } from "vitest";

unmountComponent();

beforeEach(() => {
  localStorage.clear();
  reseed(7);
});

test("unselected bound arrow updates when rotating its target element", async () => {
  await render(<Kladodraw />);
  const rectangle = UI.createElement("rectangle", {
    width: 200,
    height: 100,
  });
  const arrow = UI.createElement("arrow", {
    x: -80,
    y: 50,
    width: 70,
    height: 0,
  });

  expect(arrow.endBinding?.elementId).toEqual(rectangle.id);

  UI.rotate(rectangle, [60, 36], { shift: true });

  expect(arrow.endBinding?.elementId).toEqual(rectangle.id);
  expect(arrow.x).toBeCloseTo(-80);
  expect(arrow.y).toBeCloseTo(50);
  // the end was 110 to the left of the center, and turned by 60 degrees
  expect(arrow.x + arrow.points[1][0]).toBeCloseTo(100 - 110 * 0.5, 1);
  expect(arrow.y + arrow.points[1][1]).toBeCloseTo(
    50 - 110 * Math.sin(Math.PI / 3),
    1,
  );
});

test("unselected bound arrows update when rotating their target elements", async () => {
  await render(<Kladodraw />);
  const ellipse = UI.createElement("ellipse", {
    x: 0,
    y: 80,
    width: 300,
    height: 120,
  });
  const ellipseArrow = UI.createElement("arrow", {
    position: 0,
    width: 40,
    height: 80,
  });
  const text = UI.createElement("text", {
    position: 220,
  });
  await UI.editText(text, "test");
  const textArrow = UI.createElement("arrow", {
    x: 360,
    y: 300,
    width: -100,
    height: -40,
  });

  expect(ellipseArrow.endBinding?.elementId).toEqual(ellipse.id);
  expect(textArrow.endBinding?.elementId).toEqual(text.id);

  /** Where a place next to a shape is after the shape moved and turned. */
  const follow = (
    shape: { x: number; y: number; width: number; height: number; angle: number },
    [x, y]: [number, number],
  ) => {
    const half = [shape.width / 2, shape.height / 2];
    const [dx, dy] = [x - shape.x - half[0], y - shape.y - half[1]];
    return () => {
      const [cos, sin] = [Math.cos(shape.angle), Math.sin(shape.angle)];
      return [
        shape.x + half[0] + dx * cos - dy * sin,
        shape.y + half[1] + dx * sin + dy * cos,
      ];
    };
  };
  const ellipseEnd = follow(ellipse, [40, 80]);
  const textEnd = follow(text, [260, 260]);

  UI.rotate([ellipse, text], [-82, 23], { shift: true });

  expect(ellipseArrow.endBinding?.elementId).toEqual(ellipse.id);
  expect(ellipseArrow.x).toEqual(0);
  expect(ellipseArrow.y).toEqual(0);
  expect(ellipseArrow.points[0]).toEqual([0, 0]);
  expect(ellipseArrow.points[1][0]).toBeCloseTo(ellipseEnd()[0], 1);
  expect(ellipseArrow.points[1][1]).toBeCloseTo(ellipseEnd()[1], 1);

  expect(textArrow.endBinding?.elementId).toEqual(text.id);
  expect(textArrow.x).toEqual(360);
  expect(textArrow.y).toEqual(300);
  expect(textArrow.points[0]).toEqual([0, 0]);
  expect(textArrow.points[1][0]).toBeCloseTo(textEnd()[0] - 360, 0);
  expect(textArrow.points[1][1]).toBeCloseTo(textEnd()[1] - 300, 0);
});
