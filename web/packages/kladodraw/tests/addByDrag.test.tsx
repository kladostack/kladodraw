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

  it.each(["rectangle", "line", "arrow"] as const)(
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

  it("asks for a file when the image tool is clicked, and adds it in the middle", async () => {
    const open = vi.spyOn(filesystem, "fileOpen").mockResolvedValue(await API.loadFile("./fixtures/deer.png"));
    // the test environment cannot read images
    const read = vi.spyOn(h.app as any, "initializeImage").mockResolvedValue(null);
    await act(async () => UI.clickTool("image"));
    expect(open).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(alive()).toMatchObject([{ type: "image" }]));
    expect(h.state.selectedElementIds).toEqual({ [alive()[0].id]: true });
    expect(h.state.activeTool.type).toBe("selection");
    open.mockRestore();
    read.mockRestore();
  });

  it("asks again after the file dialog was cancelled, also with a locked tool", async () => {
    const open = vi.spyOn(filesystem, "fileOpen").mockRejectedValue(new DOMException("cancelled", "AbortError"));
    API.setAppState({ activeTool: { ...h.state.activeTool, locked: true } });
    for (const times of [1, 2]) {
      await act(async () => UI.clickTool("image"));
      expect(open).toHaveBeenCalledTimes(times);
      expect(h.state.activeTool.type).toBe("selection");
    }
    expect(alive()).toHaveLength(0);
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

  describe("a library item", () => {
    let now = 0;
    let items: Element[];
    const tap = (item: Element, pause: number) => {
      now += pause;
      fireEvent.click(item);
    };

    beforeEach(async () => {
      vi.spyOn(performance, "now").mockImplementation(() => now);
      await act(async () => {
        await h.app.library.setLibrary(
          ["one", "two"].map((id) => ({ id, status: "unpublished", created: 1, elements: [box()] })),
        );
        h.app.toggleSidebar({ name: "default", tab: "library" });
      });
      items = await waitFor(() => {
        const found = [...document.querySelectorAll(".library-unit__active .library-unit__dragger")];
        expect(found).toHaveLength(2);
        return found;
      });
    });
    afterEach(() => void vi.restoreAllMocks());

    it("is not added with a click, slow clicks, or clicks on two items", () => {
      tap(items[0], 1000);
      tap(items[0], 600);
      tap(items[1], 100);
      expect(alive()).toHaveLength(0);
    });

    it("is added once with two or three quick taps, as one step to undo", () => {
      tap(items[0], 1000);
      tap(items[0], 200);
      tap(items[0], 200);
      expect(alive()).toMatchObject([{ type: "rectangle" }]);
      Keyboard.undo();
      expect(alive()).toHaveLength(0);
    });

    it("does not hide the one that was added before", () => {
      // the panel closes here, and would move the middle
      act(() => void h.app.toggleSidebar({ name: null }));
      act(() => h.app.onInsertElements([box()]));
      act(() => h.app.onInsertElements([box()]));
      const [first, second] = alive();
      expect([second.x - first.x, second.y - first.y]).toEqual([20, 20]);
    });
  });

  it("adds nothing when dropped on the toolbar, in view mode, or for an unknown tool", async () => {
    await drop("rectangle", 400, 20, screen.getByTestId("toolbar-rectangle"));
    await drop("eraser", 400, 300);
    await drop("image", 400, 300);
    API.setAppState({ viewModeEnabled: true });
    await drop("rectangle", 400, 300);
    expect(alive()).toHaveLength(0);
  });

  it("marks only the tools that add something as draggable", () => {
    const draggable = (tool: string) => screen.getByTestId(`toolbar-${tool}`).closest("label")!.draggable;
    expect(["rectangle", "arrow", "line"].every(draggable)).toBe(true);
    expect(["selection", "freedraw", "text", "eraser", "image"].some(draggable)).toBe(false);
  });
});
