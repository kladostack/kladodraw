import React from "react";
import { vi } from "vitest";
import { Kladodraw } from "../index";
import { MIME_TYPES } from "../constants";
import * as filesystem from "../data/filesystem";
import type { KladodrawLinearElement } from "../element/types";
import { API } from "./helpers/api";
import { Keyboard, Pointer, UI } from "./helpers/ui";
import { act, fireEvent, GlobalTestState, render, screen, waitFor } from "./test-utils";

const { h } = window;
const mouse = new Pointer("mouse");

const box = () => API.createElement({ type: "rectangle", x: 0, y: 0, width: 100, height: 100, backgroundColor: "red" });
const alive = () => h.elements.filter(({ isDeleted }) => !isDeleted);

const drop = async (tool: string, clientX: number, clientY: number, target: Element = GlobalTestState.interactiveCanvas) => {
  const event = new MouseEvent("drop", { bubbles: true, cancelable: true, clientX, clientY });
  Object.defineProperty(event, "dataTransfer", {
    value: { types: [MIME_TYPES.kladodrawTool], getData: (type: string) => (type === MIME_TYPES.kladodrawTool ? tool : "") },
  });
  await act(async () => void fireEvent(target, event));
};

describe("adding by drag only", () => {
  beforeEach(async () => {
    localStorage.clear();
    await render(<Kladodraw addByDragOnly handleKeyboardGlobally={true} />);
    API.setAppState({ height: 1000, width: 1000 });
    mouse.reset();
  });

  it.each(["rectangle", "diamond", "ellipse", "line", "arrow"] as const)(
    "a click with the %s tool adds nothing and keeps the tool",
    (tool) => {
      UI.clickTool(tool);
      mouse.clickAt(300, 300);
      expect(alive()).toHaveLength(0);
      expect(h.state.multiElement).toBeNull();
      expect(h.state.newElement).toBeNull();
      expect(h.state.editingTextElement).toBeNull();
      expect(h.state.activeTool.type).toBe(tool);
      Keyboard.undo();
      expect(alive()).toHaveLength(0);
    },
  );

  it.each(["rectangle", "line", "arrow", "image"] as const)(
    "a click with the %s tool on a shape selects the shape",
    (tool) => {
      const shape = box();
      API.setElements([shape]);
      UI.clickTool(tool);
      mouse.clickAt(50, 50);
      expect(alive()).toHaveLength(1);
      expect(h.state.selectedElementIds).toEqual({ [shape.id]: true });
      expect(h.state.activeTool.type).toBe("selection");
    },
  );

  it("still draws when dragging on the canvas", () => {
    UI.clickTool("rectangle");
    mouse.downAt(200, 200);
    mouse.moveTo(300, 260);
    mouse.upAt(300, 260);
    expect(alive()).toMatchObject([{ type: "rectangle", width: 100, height: 60 }]);
  });

  it("does not ask for a file when the image tool is clicked", () => {
    const open = vi.spyOn(filesystem, "fileOpen").mockResolvedValue(undefined as any);
    UI.clickTool("image");
    expect(open).not.toHaveBeenCalled();
    expect(h.state.activeTool.type).toBe("image");
    open.mockRestore();
  });

  it.each(["rectangle", "diamond", "ellipse", "line", "arrow"] as const)(
    "adds a %s where it is dropped, as one step to undo",
    async (tool) => {
      API.setAppState({ currentItemStrokeColor: "#e03131" });
      await drop(tool, 400, 300);
      const [element] = alive();
      expect(element).toMatchObject({ type: tool, strokeColor: "#e03131" });
      expect(element.x + element.width / 2).toBe(400);
      expect(element.y + element.height / 2).toBe(300);
      expect(h.state.selectedElementIds).toEqual({ [element.id]: true });
      Keyboard.undo();
      expect(alive()).toHaveLength(0);
      Keyboard.redo();
      expect(alive()).toHaveLength(1);
    },
  );

  it("attaches a dropped line to the shapes at its ends", async () => {
    const [left, right] = [box(), { ...box(), x: 240 }];
    API.setElements([left, right]);
    await drop("line", 170, 50);
    const line = alive()[2] as KladodrawLinearElement;
    expect(line.startBinding?.elementId).toBe(left.id);
    expect(line.endBinding?.elementId).toBe(right.id);
  });

  it("adds text with a click, not by dragging the tool", async () => {
    await drop("text", 400, 300);
    expect(alive()).toHaveLength(0);
    UI.clickTool("text");
    mouse.clickAt(400, 300);
    expect(h.state.editingTextElement).toMatchObject({ type: "text" });
  });

  it("does not add a library item with a click", async () => {
    await act(async () => {
      await h.app.library.setLibrary([{ id: "item", status: "unpublished", created: 1, elements: [box()] }]);
      h.app.toggleSidebar({ name: "default", tab: "library" });
    });
    const item = await waitFor(() => {
      const found = document.querySelector(".library-unit__active .library-unit__dragger");
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(item);
    expect(alive()).toHaveLength(0);
  });

  it("adds nothing when dropped on the toolbar, in view mode, or for an unknown tool", async () => {
    await drop("rectangle", 400, 20, screen.getByTestId("toolbar-rectangle"));
    await drop("eraser", 400, 300);
    API.setAppState({ viewModeEnabled: true });
    await drop("rectangle", 400, 300);
    expect(alive()).toHaveLength(0);
  });

  it("marks only the tools that add something as draggable", () => {
    const draggable = (tool: string) => screen.getByTestId(`toolbar-${tool}`).closest("label")!.draggable;
    expect(["rectangle", "arrow", "line", "image"].every(draggable)).toBe(true);
    expect(["selection", "freedraw", "text", "eraser"].some(draggable)).toBe(false);
  });
});
