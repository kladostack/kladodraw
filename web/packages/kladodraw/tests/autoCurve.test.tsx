import React from "react";
import { pointFrom } from "@kladodraw/math";
import type { LocalPoint } from "@kladodraw/math";
import { Kladodraw } from "../index";
import { actionFlipVertical } from "../actions/actionFlip";
import { actionChangeAutoCurve } from "../actions/actionProperties";
import { getAutoCurvePoints } from "../element/autoCurve";
import type { KladodrawLinearElement } from "../element/types";
import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { act, render, screen } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const setAutoCurve = (value: boolean) =>
  act(() =>
    h.app.actionManager.executeAction(actionChangeAutoCurve, "ui", value),
  );

const curve = (
  to: [number, number],
  start?: [number, number],
  end?: [number, number],
) => {
  const at = (fixedPoint?: [number, number]) =>
    fixedPoint ? { elementId: "a", focus: 0, gap: 1, fixedPoint } : null;
  return getAutoCurvePoints({
    points: [pointFrom<LocalPoint>(0, 0), pointFrom<LocalPoint>(...to)],
    angle: 0 as any,
    startBinding: at(start),
    endBinding: at(end),
  });
};

const draw = (type: "line" | "arrow", to: [number, number]) => {
  UI.clickTool(type);
  mouse.reset();
  mouse.downAt(104, 50);
  mouse.moveTo(150, 70);
  mouse.moveTo(...to);
  mouse.upAt(...to);
  return h.elements[h.elements.length - 1].id;
};

const line = (id: string) =>
  h.elements.find((element) => element.id === id) as KladodrawLinearElement;

const boxes = () => {
  const box = { type: "rectangle", width: 100, height: 100 } as const;
  const left = API.createElement({ ...box, x: 0, y: 0 });
  const right = API.createElement({ ...box, x: 300, y: 300 });
  API.setElements([left, right]);
  return [left.id, right.id];
};

describe("auto curve points", () => {
  it("are straight for ends at the same height", () => {
    curve([200, 0]).forEach(([, y]) => expect(y).toBeCloseTo(0));
  });

  it("spread apart between sides that face each other", () => {
    // from the right side: first down or up, then to the right
    const [, down] = curve([200, 200], [1, 0.5], [0, 0.5]);
    expect(down[1]).toBeGreaterThan(down[0]);
    const [, up] = curve([200, -200], [1, 0.5], [0, 0.5]);
    expect(-up[1]).toBeGreaterThan(up[0]);
    // from the bottom: first to the right, then down
    const [, right] = curve([200, 200], [0.5, 1], [0.5, 0]);
    expect(right[0]).toBeGreaterThan(right[1]);
  });

  it("go around the outside between neighbouring sides", () => {
    // from the bottom to the left side: first down, then to the right
    const [, point] = curve([200, 200], [0.5, 1], [0, 0.5]);
    expect(point[1]).toBeGreaterThan(point[0]);
  });

  it("look the same while drawing, before the start is attached", () => {
    expect(curve([300, 200])).toEqual(curve([300, 200], [1, 0.5], [0, 0.5]));
    expect(curve([0, 200])).toEqual(curve([0, 200], [0.5, 1], [0.5, 0]));
  });

  it("go around the outside when both ends are on the same side", () => {
    expect(curve([0, 200], [1, 0.5], [1, 0.5])[2][0]).toBeGreaterThan(20);
    expect(curve([0, 200], [0, 0.5], [0, 0.5])[2][0]).toBeLessThan(-20);
  });

  it("have a limited height", () => {
    const [x, y] = curve([3000, 3000])[2];
    expect(Math.hypot(x - 1500, y - 1500)).toBeCloseTo(120);
  });
});

describe("auto curve", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Kladodraw handleKeyboardGlobally={true} />);
    API.setAppState({ height: 1000, width: 1000 });
  });

  it.each(["line", "arrow"] as const)("is off for a new %s", (type) => {
    const id = draw(type, [300, 300]);
    expect(line(id).autoCurve).toBeUndefined();
    expect(line(id).points).toHaveLength(2);
  });

  it.each(["line", "arrow"] as const)("curves a selected %s and back", (type) => {
    const id = draw(type, [300, 300]);
    const end = line(id).points[1];
    setAutoCurve(true);
    expect(line(id).points).toHaveLength(5);
    expect(line(id).points[4]).toEqual(end);
    expect(line(id).roundness).not.toBeNull();
    setAutoCurve(false);
    expect(line(id).points).toHaveLength(2);
    Keyboard.undo();
    expect(line(id).points).toHaveLength(5);
  });

  it("is kept for the next one, also while it is drawn", () => {
    boxes();
    UI.clickTool("arrow");
    setAutoCurve(true);
    const id = draw("arrow", [296, 350]);
    expect(line(id)).toMatchObject({ autoCurve: true, elbowed: false });
    expect(line(id).points).toHaveLength(5);
    expect(line(id).endBinding).not.toBeNull();
  });

  it("follows a shape that is moved", () => {
    const [, right] = boxes();
    const id = draw("arrow", [296, 350]);
    setAutoCurve(true);
    const before = line(id).points;
    API.setSelectedElements([h.elements.find((item) => item.id === right)!]);
    mouse.reset();
    mouse.downAt(350, 301);
    for (let step = 1; step <= 10; step++) {
      mouse.moveTo(350 + step * 10, 301 + step * 10);
    }
    mouse.upAt(450, 401);
    const { points } = line(id);
    expect(points).toHaveLength(5);
    expect(points[4][0] - before[4][0]).toBeCloseTo(100, 0);
    expect(points[4][1] - before[4][1]).toBeCloseTo(100, 0);
    expect(points).toEqual(getAutoCurvePoints(line(id)));
  });

  it("turns an elbow arrow into a curve", () => {
    boxes();
    UI.clickTool("arrow");
    UI.clickOnTestId("elbow-arrow");
    const id = draw("arrow", [296, 350]);
    expect(line(id)).toMatchObject({ elbowed: true });
    setAutoCurve(true);
    expect(line(id)).toMatchObject({ elbowed: false, autoCurve: true });
    expect(line(id).points).toHaveLength(5);
  });

  it("turns off the arrow types, and only the ends can be dragged", () => {
    const id = draw("arrow", [300, 300]);
    const isDisabled = () =>
      screen.getByTestId("sharp-arrow").closest("fieldset")!.disabled;
    expect(isDisabled()).toBe(false);
    setAutoCurve(true);
    expect(isDisabled()).toBe(true);
    const { x, y, points } = line(id);
    mouse.reset();
    // The app prefers an end to the resize handle beside it, once it is hovered.
    mouse.moveTo(x + points[4][0], y + points[4][1]);
    mouse.downAt(x + points[4][0], y + points[4][1]);
    mouse.moveTo(350, 320);
    mouse.moveTo(400, 350);
    mouse.upAt(400, 350);
    expect(line(id).points).toHaveLength(5);
    expect(line(id).x + line(id).points[4][0]).toBeCloseTo(400, 0);
  });

  const dragPoint = (id: string, index: number, dx: number, dy: number) => {
    const { x, y, points } = line(id);
    const [fromX, fromY] = [x + points[index][0], y + points[index][1]];
    mouse.reset();
    mouse.moveTo(fromX, fromY);
    mouse.downAt(fromX, fromY);
    mouse.moveTo(fromX + dx / 2, fromY + dy / 2);
    mouse.moveTo(fromX + dx, fromY + dy);
    mouse.upAt(fromX + dx, fromY + dy);
  };

  it("can be bent to both sides, and keeps the bend", () => {
    const [, right] = boxes();
    const id = draw("arrow", [296, 350]);
    setAutoCurve(true);
    const [first, , automatic, , last] = line(id).points;
    // away from the straight line, and through it to the other side
    dragPoint(id, 2, -40, 40);
    const outside = line(id).curveBend!;
    expect(line(id).points[2][1] - automatic[1]).toBeGreaterThan(20);
    expect(line(id).points[0]).toEqual(first);
    expect(line(id).points[4]).toEqual(last);
    dragPoint(id, 2, 150, -150);
    expect(Math.sign(line(id).curveBend!)).toBe(-Math.sign(outside));

    const bend = line(id).curveBend;
    API.setSelectedElements([h.elements.find((item) => item.id === right)!]);
    mouse.reset();
    mouse.downAt(350, 301);
    mouse.moveTo(400, 200);
    mouse.moveTo(450, 101);
    mouse.upAt(450, 101);
    expect(line(id).curveBend).toBe(bend);
    expect(line(id).points).toEqual(getAutoCurvePoints(line(id)));

    Keyboard.undo();
    Keyboard.undo();
    expect(line(id).curveBend).toBe(outside);
  });

  it("starts with the automatic bend when it is turned on again", () => {
    const id = draw("line", [300, 300]);
    setAutoCurve(true);
    const automatic = line(id).points;
    dragPoint(id, 2, 60, -60);
    expect(line(id).points).not.toEqual(automatic);
    setAutoCurve(false);
    setAutoCurve(true);
    expect(line(id).points).toEqual(automatic);
  });

  it("bends a line between ends at the same height, and mirrors it", () => {
    const id = draw("line", [404, 50]);
    setAutoCurve(true);
    dragPoint(id, 2, 0, 60);
    expect(line(id).points[2][1]).toBeCloseTo(60, 0);
    act(() => h.app.actionManager.executeAction(actionFlipVertical));
    const { points } = line(id);
    expect(points[2][1] - points[0][1]).toBeCloseTo(-60, 0);
  });

  it("leaves a closed line alone", () => {
    const shape = API.createElement({
      type: "line",
      points: [
        pointFrom<LocalPoint>(0, 0),
        pointFrom<LocalPoint>(100, 0),
        pointFrom<LocalPoint>(100, 100),
        pointFrom<LocalPoint>(0, 0),
      ],
    });
    API.setElements([shape]);
    API.setSelectedElements([shape]);
    setAutoCurve(true);
    expect(line(shape.id).points).toHaveLength(4);
  });
});
