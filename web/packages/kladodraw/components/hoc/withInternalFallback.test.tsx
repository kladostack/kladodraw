import React from "react";
import { render, queryAllByTestId } from "../../tests/test-utils";
import { Kladodraw, MainMenu } from "../../index";

describe("Test internal component fallback rendering", () => {
  it("should render only one menu per kladodraw instance (custom menu first scenario)", async () => {
    const { container } = await render(
      <div>
        <Kladodraw>
          <MainMenu>test</MainMenu>
        </Kladodraw>
        <Kladodraw />
      </div>,
    );

    expect(queryAllByTestId(container, "main-menu-trigger")?.length).toBe(2);

    const excalContainers = container.querySelectorAll<HTMLDivElement>(
      ".kladodraw-container",
    );

    expect(
      queryAllByTestId(excalContainers[0], "main-menu-trigger")?.length,
    ).toBe(1);
    expect(
      queryAllByTestId(excalContainers[1], "main-menu-trigger")?.length,
    ).toBe(1);
  });

  it("should render only one menu per kladodraw instance (default menu first scenario)", async () => {
    const { container } = await render(
      <div>
        <Kladodraw />
        <Kladodraw>
          <MainMenu>test</MainMenu>
        </Kladodraw>
      </div>,
    );

    expect(queryAllByTestId(container, "main-menu-trigger")?.length).toBe(2);

    const excalContainers = container.querySelectorAll<HTMLDivElement>(
      ".kladodraw-container",
    );

    expect(
      queryAllByTestId(excalContainers[0], "main-menu-trigger")?.length,
    ).toBe(1);
    expect(
      queryAllByTestId(excalContainers[1], "main-menu-trigger")?.length,
    ).toBe(1);
  });

  it("should render only one menu per kladodraw instance (two custom menus scenario)", async () => {
    const { container } = await render(
      <div>
        <Kladodraw>
          <MainMenu>test</MainMenu>
        </Kladodraw>
        <Kladodraw>
          <MainMenu>test</MainMenu>
        </Kladodraw>
      </div>,
    );

    expect(queryAllByTestId(container, "main-menu-trigger")?.length).toBe(2);

    const excalContainers = container.querySelectorAll<HTMLDivElement>(
      ".kladodraw-container",
    );

    expect(
      queryAllByTestId(excalContainers[0], "main-menu-trigger")?.length,
    ).toBe(1);
    expect(
      queryAllByTestId(excalContainers[1], "main-menu-trigger")?.length,
    ).toBe(1);
  });

  it("should render only one menu per kladodraw instance (two default menus scenario)", async () => {
    const { container } = await render(
      <div>
        <Kladodraw />
        <Kladodraw />
      </div>,
    );

    expect(queryAllByTestId(container, "main-menu-trigger")?.length).toBe(2);

    const excalContainers = container.querySelectorAll<HTMLDivElement>(
      ".kladodraw-container",
    );

    expect(
      queryAllByTestId(excalContainers[0], "main-menu-trigger")?.length,
    ).toBe(1);
    expect(
      queryAllByTestId(excalContainers[1], "main-menu-trigger")?.length,
    ).toBe(1);
  });
});
