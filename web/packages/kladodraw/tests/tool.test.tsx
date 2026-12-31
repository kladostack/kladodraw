import React from "react";
import { Kladodraw } from "../index";
import type { KladodrawImperativeAPI } from "../types";
import { resolvablePromise } from "../utils";
import { act, render } from "./test-utils";
import { Pointer } from "./helpers/ui";

describe("setActiveTool()", () => {
  const h = window.h;

  let kladodrawAPI: KladodrawImperativeAPI;

  const mouse = new Pointer("mouse");

  beforeEach(async () => {
    const kladodrawAPIPromise = resolvablePromise<KladodrawImperativeAPI>();
    await render(
      <Kladodraw
        kladodrawAPI={(api) => kladodrawAPIPromise.resolve(api as any)}
      />,
    );
    kladodrawAPI = await kladodrawAPIPromise;
  });

  it("should expose setActiveTool on package API", () => {
    expect(kladodrawAPI.setActiveTool).toBeDefined();
    expect(kladodrawAPI.setActiveTool).toBe(h.app.setActiveTool);
  });

  it("should set the active tool type", async () => {
    expect(h.state.activeTool.type).toBe("selection");
    act(() => {
      kladodrawAPI.setActiveTool({ type: "rectangle" });
    });
    expect(h.state.activeTool.type).toBe("rectangle");

    mouse.down(10, 10);
    mouse.up(20, 20);

    expect(h.state.activeTool.type).toBe("selection");
  });

  it("should support tool locking", async () => {
    expect(h.state.activeTool.type).toBe("selection");
    act(() => {
      kladodrawAPI.setActiveTool({ type: "rectangle", locked: true });
    });
    expect(h.state.activeTool.type).toBe("rectangle");

    mouse.down(10, 10);
    mouse.up(20, 20);

    expect(h.state.activeTool.type).toBe("rectangle");
  });

  it("should set custom tool", async () => {
    expect(h.state.activeTool.type).toBe("selection");
    act(() => {
      kladodrawAPI.setActiveTool({ type: "custom", customType: "comment" });
    });
    expect(h.state.activeTool.type).toBe("custom");
    expect(h.state.activeTool.customType).toBe("comment");
  });
});
