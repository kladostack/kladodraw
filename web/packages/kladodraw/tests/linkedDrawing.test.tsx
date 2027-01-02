import React from "react";
import { vi } from "vitest";
import { Kladodraw } from "../index";
import { restoreElements } from "../data/restore";
import {
  getLinkAtPoint,
  getLinkDecoration,
  getLinkedDrawing,
  getLinkedObjects,
} from "../element/linkedDrawing";
import type { NonDeletedKladodrawElement } from "../element/types";
import { arrayToMap } from "../utils";
import { API } from "./helpers/api";
import { fireEvent, GlobalTestState, render, screen } from "./test-utils";

const link = (name = "Other.kladodraw", more: object = {}) => ({ linkedDrawing: { name, ...more } });
const shape = (id: string, x: number, more: object = {}) =>
  ({ ...API.createElement({ type: "rectangle", id, x, y: 0, width: 200, height: 100 }), ...more }) as NonDeletedKladodrawElement;
const text = (id: string, x: number, more: object = {}) =>
  ({ ...API.createElement({ type: "text", id, x, y: 40, text: "words" }), width: 60, height: 20, ...more }) as NonDeletedKladodrawElement;

const at = (elements: NonDeletedKladodrawElement[], x: number, y: number) => {
  const hit = getLinkAtPoint(elements, arrayToMap(elements) as any, x, y, 1);
  return hit && [hit.object.name, hit.text?.id ?? null];
};

describe("linked drawings", () => {
  it("are found anywhere inside an object, and on its text", () => {
    const elements = [shape("a", 0, { customData: link() }), text("free", 70)];
    expect(at(elements, 10, 10)).toEqual(["Other.kladodraw", null]);
    expect(at(elements, 203, 50)).toEqual(["Other.kladodraw", null]); // on the border
    expect(at(elements, 100, 50)).toEqual(["Other.kladodraw", "free"]);
    expect(at(elements, 250, 50)).toBeNull();
  });

  it("are hidden below a filled shape, and not below an empty one", () => {
    const linked = shape("a", 0, { customData: link() });
    expect(at([linked, shape("b", 0)], 10, 10)).not.toBeNull();
    expect(at([linked, shape("b", 0, { backgroundColor: "#ff0000" })], 10, 10)).toBeNull();
  });

  it("leave the label of another shape alone", () => {
    const inner = { ...shape("b", 50), width: 100, height: 60, boundElements: [{ type: "text", id: "label" }] } as NonDeletedKladodrawElement;
    const elements = [shape("a", 0, { customData: link() }), inner, text("label", 70, { containerId: "b" })];
    const { texts } = getLinkDecoration(elements, elements, arrayToMap(elements) as any);
    expect([...texts]).toEqual([]);
  });

  it("belong to a whole group, with its own text below", () => {
    const group = { groupIds: ["g"] };
    const elements = [
      shape("a", 0, { ...group, customData: link("Other.kladodraw", { part: "group" }) }),
      shape("b", 300, { ...group, customData: link("Other.kladodraw", { part: "group" }) }),
      text("label", 220, { ...group, y: 120, customData: link("Other.kladodraw", { part: "label" }) }),
    ];
    expect(getLinkedObjects(elements)).toMatchObject([{ isGroup: true, members: [{ id: "a" }, { id: "b" }] }]);
    expect(at(elements, 250, 50)).toEqual(["Other.kladodraw", null]); // between the members
    expect(at(elements, 240, 130)).toEqual(["Other.kladodraw", "label"]);
  });

  it("survive a save, and a damaged one is no link", () => {
    const [restored] = restoreElements([shape("a", 0, { customData: link("A.kladodraw", { storage: "drive" }) })], null);
    expect(getLinkedDrawing(restored)).toEqual({ name: "A.kladodraw", storage: "drive" });
    for (const damaged of [null, "A", {}, { name: 1 }, { name: "" }]) {
      expect(getLinkedDrawing(shape("a", 0, { customData: { linkedDrawing: damaged } }))).toBeNull();
    }
    expect(getLinkedDrawing(shape("a", 0, { customData: link("A", { storage: "else" }) }))).toEqual({ name: "A" });
  });
});

describe("menu entries of the host", () => {
  const openMenu = async (getElementMenuItems?: any) => {
    await render(<Kladodraw getElementMenuItems={getElementMenuItems} />);
    API.setAppState({ height: 1000, width: 1000 });
    API.setElements([shape("a", 0)]);
    fireEvent.contextMenu(GlobalTestState.interactiveCanvas, { button: 2, clientX: 100, clientY: 50 });
  };

  it("show inside a shape without a background, and run", async () => {
    const onSelect = vi.fn();
    const items = vi.fn(() => [{ text: "Host entry", onSelect }]);
    await openMenu(items);
    expect(items).toHaveBeenCalledWith(expect.objectContaining({ id: "a" }), { x: 100, y: 50 });
    fireEvent.click(screen.getByText("Host entry"));
    expect(onSelect).toHaveBeenCalledOnce();
    expect(screen.queryByText("Host entry")).toBeNull();
  });

  it("are not needed, and the canvas menu opens there as before", async () => {
    await openMenu();
    expect(document.querySelector(".context-menu")).not.toBeNull();
    expect(window.h.state.selectedElementIds).toEqual({});
  });
});
