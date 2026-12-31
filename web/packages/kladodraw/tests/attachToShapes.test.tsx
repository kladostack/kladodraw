import React from "react";
import { pointFrom } from "@kladodraw/math";
import type { LocalPoint } from "@kladodraw/math";
import { Kladodraw } from "../index";
import { actionFlipHorizontal } from "../actions/actionFlip";
import { actionChangeAttachToShapes } from "../actions/actionProperties";
import { restoreElements } from "../data/restore";
import type { KladodrawLinearElement } from "../element/types";
import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { act, fireEvent, render, screen } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const attach = (value: boolean) =>
  act(() => h.app.actionManager.executeAction(actionChangeAttachToShapes, "ui", value));

/** Two boxes, 100 wide, with a gap of 200 between them. */
const twoBoxes = () => {
  const box = { type: "rectangle", y: 0, width: 100, height: 100 } as const;
  const left = API.createElement({ ...box, x: 0 });
  const right = API.createElement({ ...box, x: 300 });
  API.setElements([left, right]);
  return [left.id, right.id];
};

const checkbox = () =>
  screen.getByText("Attach to shapes").parentElement!.querySelector("button")!;
const byId = (id: string) => h.elements.find((element) => element.id === id)!;

const drawLine = (type: "line" | "arrow", from = 104, to = 296) => {
  UI.clickTool(type);
  mouse.reset();
  mouse.downAt(from, 50);
  mouse.moveTo((from + to) / 2, 55);
  mouse.moveTo(to, 50);
  mouse.upAt(to, 50);
  return h.elements[h.elements.length - 1].id;
};

const line = (id: string) => byId(id) as KladodrawLinearElement;

const ends = (id: string) => {
  const { x, y, points } = line(id);
  const [dx, dy] = points[points.length - 1];
  return [x + points[0][0], y + points[0][1], x + dx, y + dy];
};

const drag = (id: string, dx: number, dy: number) => {
  const { x, y } = byId(id);
  API.setSelectedElements([byId(id)]);
  mouse.reset();
  mouse.downAt(x + 50, y + 1);
  for (let step = 1; step <= 20; step++) {
    mouse.moveTo(x + 50 + (dx * step) / 20, y + 1 + (dy * step) / 20);
  }
  mouse.upAt(x + 50 + dx, y + 1 + dy);
};

describe("attach to shapes", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Kladodraw handleKeyboardGlobally={true} />);
    API.setAppState({ height: 1000, width: 1000 });
  });

  it.each(["line", "arrow"] as const)("is on for a new %s", (type) => {
    twoBoxes();
    expect(line(drawLine(type)).endBinding).not.toBeNull();
    expect(checkbox().getAttribute("aria-checked")).toBe("true");
  });

  it("attaches a selected line, which then follows both shapes", () => {
    const [left, right] = twoBoxes();
    const id = drawLine("line");
    fireEvent.click(checkbox());
    expect(line(id).startBinding).toBeNull();
    fireEvent.click(checkbox());
    expect(line(id).startBinding?.elementId).toBe(left);
    expect(line(id).endBinding?.elementId).toBe(right);
    expect(ends(id)[0]).toBeCloseTo(101, 0);
    expect(ends(id)[2]).toBeCloseTo(299, 0);

    drag(right, 200, 0);
    expect(ends(id)[0]).toBeCloseTo(101, 0);
    expect(ends(id)[2]).toBeCloseTo(499, 0);
    drag(left, 60, 0);
    expect(ends(id)[0]).toBeCloseTo(161, 0);
  });

  it.each(["line", "arrow"] as const)("keeps the ends of a %s where they were attached", (type) => {
    const [left, right] = twoBoxes();
    UI.clickTool(type);
    attach(true);
    const id = drawLine(type);
    const [x1, y1, x2, y2] = ends(id);

    // below the left box, where a sliding end would move to another edge
    drag(right, -340, 300);
    [x1, y1, x2 - 340, y2 + 300].forEach((value, index) => expect(ends(id)[index]).toBeCloseTo(value, 0));
    drag(left, 500, 40);
    [x1 + 500, y1 + 40, x2 - 340, y2 + 300].forEach((value, index) => expect(ends(id)[index]).toBeCloseTo(value, 0));
  });

  it("keeps the place in proportion when a shape is resized or rotated", () => {
    const [, right] = twoBoxes();
    const id = drawLine("line");
    attach(true);
    UI.resize(byId(right) as any, "se", [100, 100]);
    expect(ends(id)[2]).toBeCloseTo(299, -1);
    expect(ends(id)[3]).toBeCloseTo(100, -1);
    const { x, y, width, height } = byId(right);
    UI.rotate(byId(right) as any, [width / 2 + 100, height / 2 + 16]); // a quarter turn
    expect(ends(id)[2]).toBeCloseTo(x + width / 2, -1);
    expect(ends(id)[3]).toBeCloseTo(y, -1);
  });

  it("does not jump after everything was flipped", () => {
    const [left, right] = twoBoxes();
    UI.clickTool("line");
    attach(true);
    const id = drawLine("line");
    API.setSelectedElements([byId(left), byId(right), byId(id)]);
    act(() => h.app.actionManager.executeAction(actionFlipHorizontal));
    const [x1, y1, x2, y2] = ends(id);
    drag(right, 0, 200);
    [x1, y1, x2, y2 + 200].forEach((value, index) => expect(Math.abs(ends(id)[index] - value)).toBeLessThan(2));
  });

  it("leaves one end alone while the other is moved", () => {
    twoBoxes();
    const id = drawLine("line");
    attach(true);
    const { startBinding } = line(id);
    const [x1, y1, x2, y2] = ends(id);
    mouse.reset();
    mouse.downAt(x2, y2);
    for (let step = 1; step <= 10; step++) {
      mouse.moveTo(x2 - step * 40, y2 + step * 20);
    }
    mouse.upAt(x2 - 400, y2 + 200);
    expect(line(id).endBinding).toBeNull();
    expect(line(id).startBinding).toEqual(startBinding);
    expect(ends(id)[0]).toBeCloseTo(x1, 0);
    expect(ends(id)[1]).toBeCloseTo(y1, 0);
  });

  it("fixes the ends of an older drawing where they are", () => {
    const [left, right] = twoBoxes();
    const id = drawLine("arrow");
    const old = JSON.parse(JSON.stringify(h.elements));
    const arrow = old.find((element: any) => element.id === id);
    delete arrow.startBinding.fixedPoint; // never had one
    arrow.endBinding.fixedPoint = [0.9, 0.9]; // moved by a version that does not know it
    const [x1, y1, x2, y2] = ends(id);
    API.setElements(restoreElements(old, null, { repairBindings: true }));
    expect(ends(id)).toEqual([x1, y1, x2, y2]);
    drag(right, 0, 300);
    drag(left, 0, -50);
    [x1, y1 - 50, x2, y2 + 300].forEach((value, index) => expect(ends(id)[index]).toBeCloseTo(value, 0));
  });

  it("keeps the choice for the next line only of the same type", () => {
    twoBoxes();
    UI.clickTool("line");
    attach(true);
    const id = drawLine("line");
    expect(line(id).attachToShapes).toBe(true);
    expect(line(id).startBinding).not.toBeNull();
    expect(line(id).endBinding).not.toBeNull();
    UI.clickTool("arrow");
    attach(false);
    const arrow = drawLine("arrow");
    expect(line(arrow).attachToShapes).toBe(false);
    expect(line(arrow).startBinding).toBeNull();
    expect(line(arrow).endBinding).toBeNull();
    expect(line(drawLine("line")).endBinding).not.toBeNull();
  });

  it("keeps an end exactly in the middle of a side", () => {
    const [, right] = twoBoxes();
    const id = drawLine("arrow", 100, 300);
    for (const dx of [40, -25, 60]) {
      drag(right, dx, 0);
    }
    expect(line(id).endBinding).toMatchObject({ fixedPoint: [0, 0.5] });
    expect(ends(id)[3]).toBe(50);
  });

  it("detaches both ends and leaves the shapes clean", () => {
    const [left, right] = twoBoxes();
    const id = drawLine("arrow");
    attach(false);
    expect(line(id).startBinding).toBeNull();
    expect(line(id).endBinding).toBeNull();
    expect(byId(left).boundElements).toEqual([]);
    expect(byId(right).boundElements).toEqual([]);
    const before = ends(id);
    drag(right, 100, 0);
    expect(ends(id)).toEqual(before);
  });

  it("can be undone and redone", () => {
    const [left] = twoBoxes();
    const id = drawLine("line");
    attach(false);
    Keyboard.undo();
    expect(line(id).startBinding?.elementId).toBe(left);
    expect(byId(left).boundElements).toEqual([{ id, type: "arrow" }]);
    Keyboard.redo();
    expect(line(id).startBinding).toBeNull();
    expect(line(id).attachToShapes).toBe(false);
    expect(byId(left).boundElements ?? []).toEqual([]);
  });

  it.each(["line", "arrow"] as const)("detaches a %s from a deleted shape, and attaches it again on undo", (type) => {
    const [left, right] = twoBoxes();
    const id = drawLine(type);
    attach(true);
    API.setSelectedElements([byId(right)]);
    Keyboard.keyPress("Delete");
    expect(line(id).endBinding).toBeNull();
    expect(line(id).startBinding?.elementId).toBe(left);
    Keyboard.undo();
    expect(line(id).endBinding?.elementId).toBe(right);
  });

  it("leaves a closed outline alone", () => {
    twoBoxes();
    const outline = API.createElement({
      type: "line",
      x: 104,
      y: 50,
      points: [[0, 0], [90, 0], [90, 90], [0, 0]].map(([x, y]) => pointFrom<LocalPoint>(x, y)),
    });
    API.updateScene({ elements: [...h.elements, outline] });
    API.setSelectedElements([outline]);
    attach(true);
    expect(line(outline.id).startBinding).toBeNull();
    expect(line(outline.id).endBinding).toBeNull();
  });

  it("survives a save, and drops what an unattached line carries", () => {
    twoBoxes();
    const id = drawLine("line");
    attach(true);
    const reopen = (elements: typeof h.elements) =>
      restoreElements(JSON.parse(JSON.stringify(elements)), null, { repairBindings: true })
        .find((element) => element.id === id) as KladodrawLinearElement;
    expect(reopen(h.elements)).toMatchObject({
      attachToShapes: true,
      startBinding: line(id).startBinding,
      endBinding: line(id).endBinding,
    });
    const old = h.elements.map((element) => ({ ...element, attachToShapes: false }));
    expect(reopen(old as typeof h.elements).startBinding).toBeNull();
  });
});
