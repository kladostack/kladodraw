import React from "react";
import { CaptureUpdateAction, Kladodraw } from "../index";
import { actionChangeKeepColors } from "../actions/actionProperties";
import { restoreElements } from "../data/restore";
import { keepsColors } from "../element/typeChecks";
import { API } from "./helpers/api";
import { Keyboard } from "./helpers/ui";
import { act, render } from "./test-utils";

const { h } = window;

describe("keeping the colors of an SVG image", () => {
  beforeEach(async () => {
    await render(<Kladodraw handleKeyboardGlobally={true} />);
  });

  it("is off, and survives a save when chosen, as one step to undo", () => {
    const image = { ...API.createElement({ type: "image", x: 0, y: 0, width: 80, height: 80 }), customData: { other: 1 } };
    API.updateScene({ elements: [image], captureUpdate: CaptureUpdateAction.IMMEDIATELY });
    API.setSelectedElements([image]);
    expect(keepsColors(h.elements[0])).toBe(false);
    act(() => h.app.actionManager.executeAction(actionChangeKeepColors, "ui", true));
    expect(keepsColors(h.elements[0])).toBe(true);
    expect(h.elements[0].customData).toEqual({ other: 1, keepColors: true });
    expect(keepsColors(restoreElements(h.elements, null)[0])).toBe(true);
    Keyboard.undo();
    expect(h.elements[0].isDeleted).toBe(false);
    expect(keepsColors(h.elements[0])).toBe(false);
  });
});
