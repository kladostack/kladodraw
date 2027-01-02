import React from "react";
import { vi } from "vitest";
import { Kladodraw } from "../index";
import {
  actionChangeBackgroundColor,
  actionChangeRoundness,
  actionChangeStrokeColor,
  actionChangeStrokeWidth,
} from "../actions/actionProperties";
import type { KladodrawElement } from "../element/types";
import { API } from "./helpers/api";
import { act, fireEvent, GlobalTestState, render, screen } from "./test-utils";

const { h } = window;

const image = (customData?: object) =>
  ({ ...API.createElement({ type: "image", x: 0, y: 0, width: 200, height: 100 }), customData }) as KladodrawElement;
const icon = () => image({ shapeIcon: { outer: "a", shown: {} } });
const run = (action: any, value: any) => act(() => h.app.actionManager.executeAction(action, "ui", value));

describe("an image that the host made from shapes", () => {
  it("offers the properties of a shape, and a normal image does not", async () => {
    await render(<Kladodraw />);
    for (const [element, count] of [[icon(), 1], [image(), 0]] as const) {
      API.setElements([element]);
      API.setSelectedElements([element]);
      for (const name of ["Stroke", "Background", "Stroke width", "Stroke style", "Sloppiness"]) {
        expect(screen.queryAllByText(name), name).toHaveLength(count);
      }
      expect(screen.queryAllByText("Edges")).toHaveLength(1 - count);
    }
  });

  it("takes them over, except for the edges", async () => {
    await render(<Kladodraw />);
    const [element, plain] = [icon(), image()];
    API.setElements([element, plain]);
    API.setSelectedElements([element, plain]);
    run(actionChangeStrokeColor, { currentItemStrokeColor: "#ff0000" });
    run(actionChangeBackgroundColor, { currentItemBackgroundColor: "#00ff00" });
    run(actionChangeStrokeWidth, 4);
    run(actionChangeRoundness, "sharp");
    expect(h.elements[0]).toMatchObject({ strokeColor: "#ff0000", backgroundColor: "#00ff00", strokeWidth: 4, roundness: element.roundness });
    expect(element.roundness).not.toBeNull();
    expect(h.elements[1].roundness).toBeNull();
    expect(h.elements[1].strokeColor).toBe(plain.strokeColor);
  });
});

it("a menu entry of the host can be unavailable, with a reason", async () => {
  const onSelect = vi.fn();
  await render(<Kladodraw getElementMenuItems={() => [{ text: "Host entry", onSelect, disabledReason: "Not now" }]} />);
  API.setAppState({ height: 1000, width: 1000 });
  API.setElements([API.createElement({ type: "rectangle", x: 0, y: 0, width: 200, height: 100 })]);
  fireEvent.contextMenu(GlobalTestState.interactiveCanvas, { button: 2, clientX: 100, clientY: 50 });
  const entry = screen.getByRole("button", { name: "Host entry" });
  expect(entry.getAttribute("aria-disabled")).toBe("true");
  expect(entry.title).toBe("Not now");
  fireEvent.click(entry);
  expect(onSelect).not.toHaveBeenCalled();
  expect(screen.queryByText("Host entry")).not.toBeNull();
});
