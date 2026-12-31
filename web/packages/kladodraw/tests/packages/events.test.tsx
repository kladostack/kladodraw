import React from "react";
import { vi } from "vitest";
import { Kladodraw, CaptureUpdateAction } from "../../index";
import type { KladodrawImperativeAPI } from "../../types";
import { resolvablePromise } from "../../utils";
import { render } from "../test-utils";
import { Pointer } from "../helpers/ui";
import { API } from "../helpers/api";

describe("event callbacks", () => {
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

  it("should trigger onChange on render", async () => {
    const onChange = vi.fn();

    const origBackgroundColor = h.state.viewBackgroundColor;
    kladodrawAPI.onChange(onChange);
    API.updateScene({
      appState: { viewBackgroundColor: "red" },
      captureUpdate: CaptureUpdateAction.IMMEDIATELY,
    });
    expect(onChange).toHaveBeenCalledWith(
      // elements
      [],
      // appState
      expect.objectContaining({
        viewBackgroundColor: "red",
      }),
      // files
      {},
    );
    expect(onChange.mock?.lastCall?.[1].viewBackgroundColor).not.toBe(
      origBackgroundColor,
    );
  });

  it("should trigger onPointerDown/onPointerUp on canvas pointerDown/pointerUp", async () => {
    const onPointerDown = vi.fn();
    const onPointerUp = vi.fn();

    kladodrawAPI.onPointerDown(onPointerDown);
    kladodrawAPI.onPointerUp(onPointerUp);

    mouse.downAt(100);
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(onPointerUp).not.toHaveBeenCalled();
    mouse.up();
    expect(onPointerDown).toHaveBeenCalledTimes(1);
    expect(onPointerUp).toHaveBeenCalledTimes(1);
  });
});
