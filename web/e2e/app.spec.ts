import fs from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { canvas, drawing, drawRectangle, expect, rectangle, saved, test } from "./app";
import { zip } from "./zip";

test("choose a folder, draw, restart, and continue", async ({ app, page }) => {
  await page.goto(await app.start());
  expect(page.url()).not.toContain("token");

  const dialog = page.getByRole("dialog", { name: "Choose a folder for your drawings" });
  await expect(dialog.getByRole("textbox", { name: "Folder" })).toHaveValue(app.home);
  await dialog.getByRole("textbox", { name: "Folder" }).fill(app.folder);
  await dialog.getByRole("button", { name: "Use this folder" }).click();
  await expect(dialog.getByRole("alert")).toHaveText("This folder does not exist.");
  await dialog.getByRole("button", { name: "Create this folder" }).click();
  await page.getByRole("button", { name: "New drawing" }).click();

  await drawRectangle(page, 400, 250);
  await expect.poll(() => app.shapes("Untitled").length).toBe(1);
  await app.stop();

  await page.goto(await app.start());
  await expect(page.getByTitle("Show all drawings")).toContainText("Untitled");
  await drawRectangle(page, 700, 450);
  await expect.poll(() => app.shapes("Untitled").length).toBe(2);
  await saved(page);
});

test("Ctrl+S saves at once", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  await drawRectangle(page, 400, 250);
  await page.keyboard.press("ControlOrMeta+s");
  await expect.poll(() => app.shapes("Plan").length, { timeout: 700 }).toBe(1);
});

test("rename, list, and switch drawings", async ({ app, page }) => {
  app.prepare({ One: drawing(rectangle("a")), Two: drawing() }, "One.kladodraw");
  await page.goto(await app.start());
  await page.getByTitle("Show all drawings").click();
  await page.getByRole("button", { name: "Rename One" }).click();
  const name = page.getByRole("textbox", { name: "Name" });
  await name.fill("Two");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByRole("alert")).toHaveText("A drawing with this name already exists.");
  await name.fill("Three");
  await page.getByRole("button", { name: "Rename" }).click();
  await expect(page.getByTitle("Show all drawings")).toContainText("Three");

  await drawRectangle(page, 600, 500); // saving continues under the new name
  await expect.poll(() => app.shapes("Three").length).toBe(2);
  await page.getByTitle("Show all drawings").click();
  await page.getByRole("button", { name: /^Two/ }).click();
  await drawRectangle(page, 400, 250);
  await expect.poll(() => app.shapes("Two").length).toBe(1);
  expect(app.titles()).toEqual(["Three.kladodraw", "Two.kladodraw"]);
});

test("find a drawing in a long list", async ({ app, page }) => {
  const titles = Array.from({ length: 60 }, (_, index) => `Sketch ${index + 1}`);
  app.prepare(Object.fromEntries(["Café network plan", "Garden", ...titles].map((title) => [title, drawing()])), "Garden.kladodraw");
  await page.goto(await app.start());
  await page.getByTitle("Show all drawings").click();
  const dialog = page.getByRole("dialog", { name: "Drawings on this computer" });
  const rows = dialog.getByRole("list", { name: "Drawings" }).getByRole("listitem");
  await expect(rows).toHaveCount(62);
  await expect(dialog.getByRole("button", { name: "New drawing" })).toBeInViewport({ ratio: 1 });
  const before = await dialog.boundingBox();
  const search = dialog.getByRole("searchbox", { name: "Search drawings" });
  await expect(search).toBeFocused();
  await page.keyboard.type("nothing like this");
  await expect(rows).toHaveCount(0);
  await expect(dialog.getByRole("status")).toHaveText("No drawing has this name.");
  expect(await dialog.boundingBox()).toEqual(before);
  await search.fill("PLAN cafe");
  await expect(rows).toHaveCount(1);
  await rows.getByRole("button", { name: /^Café network plan/ }).click();
  await expect(page).toHaveTitle("Café network plan - Kladodraw");
});

test("opening a drawing does not change its file", async ({ app, page }) => {
  const content = drawing(rectangle("a"));
  app.prepare({ Plan: content }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await page.mouse.move(300, 300);
  await page.waitForTimeout(2000); // longer than the autosave delay
  expect(fs.readFileSync(app.file("Plan"), "utf8")).toBe(content);
});

test("a file that cannot be read is reported and left as it is", async ({ app, page }) => {
  app.prepare({ Broken: `{"type":"klado` }, "Broken.kladodraw");
  await page.goto(await app.start());
  await expect(page.getByRole("alert")).toContainText("It was left as it is.");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Drawings on this computer" })).toBeVisible();
  expect(fs.readFileSync(app.file("Broken"), "utf8")).toBe(`{"type":"klado`);
});

test("changes made after the app stopped are not lost silently", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await app.stop();
  await drawRectangle(page, 400, 250);
  await expect(page.getByRole("alert")).toContainText("Kladodraw is not running.");
  const waiting = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download my version" }).click();
  const download = await waiting;
  expect(download.suggestedFilename()).toBe("Plan.kladodraw");
  expect(JSON.parse(fs.readFileSync(await download.path(), "utf8")).elements.length).toBe(1);
});

test("a dropped or imported drawing opens as a new one", async ({ app, page }) => {
  app.prepare({ Plan: drawing(rectangle("a")) }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  const data = await page.evaluateHandle((content) => {
    const transfer = new DataTransfer();
    transfer.items.add(new File([content], "Dropped.kladodraw"));
    return transfer;
  }, drawing(rectangle("b"), rectangle("c", 200)));
  await canvas(page).dispatchEvent("drop", { dataTransfer: data });
  await expect(page.getByTitle("Show all drawings")).toContainText("Dropped");
  expect(app.shapes("Dropped").length).toBe(2);

  await page.getByTestId("main-menu-trigger").click();
  const chooser = page.waitForEvent("filechooser");
  await page.getByText("Import a file").click();
  await (await chooser).setFiles({ name: "Plan.json", mimeType: "application/json", buffer: Buffer.from(drawing()) });
  await expect(page.getByTitle("Show all drawings")).toContainText("Plan 2");
  expect(app.shapes("Plan").length).toBe(1);
});

test("the page needs the start link", async ({ app, page }) => {
  app.prepare();
  await page.goto((await app.start()).split("#")[0]);
  await expect(page.getByRole("alert")).toContainText("open the link that it printed");
});

test("theme and shape library survive a restart", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.emulateMedia({ colorScheme: "light" });
  await page.goto(await app.start());
  await drawRectangle(page, 400, 250);
  await page.keyboard.press("Alt+Shift+d");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await canvas(page).click({ button: "right", position: { x: 400, y: 290 } });
  await page.getByText("Add to library").click();
  await saved(page);
  await page.waitForTimeout(500);
  await app.stop();
  await page.goto(await app.start());
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Library" }).click();
  await expect(page.locator(".library-unit__active")).toHaveCount(1);
});

// The check itself runs after every test. This one uses what loads extra files.
test("fonts, export, and dialogs contact nothing except localhost", async ({ app, page }) => {
  const text = (id: string, fontFamily: number, value: string, y: number) => ({
    ...rectangle(id), type: "text", y, text: value, originalText: value, fontFamily, fontSize: 28,
  });
  app.prepare(
    {
      Plan: drawing(
        ...[1, 2, 3, 5, 6, 7, 8, 9].map((family, i) => text(`t${family}`, family, `Hello ${family}`, i * 50)),
        text("cjk", 5, "你好 こんにちは", 500),
        { ...rectangle("e", 400), type: "embeddable", link: "https://www.youtube.com/watch?v=gkGMXY0wekg" },
      ),
    },
    "Plan.kladodraw",
  );
  // The system dialog for saving cannot be used in a test. This saves to a
  // private folder of the browser instead.
  await page.addInitScript(() => {
    (window as any).showSaveFilePicker = async () =>
      (await navigator.storage.getDirectory()).getFileHandle("export.svg", { create: true });
  });
  const fonts: string[] = [];
  page.on("response", (response) => response.url().endsWith(".woff2") && fonts.push(response.url()));
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await expect.poll(() => fonts.some((url) => url.includes("Xiaolai")) && fonts.some((url) => url.includes("Excalifont"))).toBe(true);

  await page.keyboard.press("ControlOrMeta+Shift+e");
  await page.getByRole("button", { name: "Export to SVG" }).click();
  const exported = () =>
    page.evaluate(async () => {
      const folder = await navigator.storage.getDirectory();
      const handle = await folder.getFileHandle("export.svg").catch(() => null);
      return handle ? (await handle.getFile()).text() : "";
    });
  await expect.poll(exported, { timeout: 15_000 }).toContain("data:font/woff2");
  // Only the letters in use are embedded. The whole fonts are over 10 MB.
  expect((await exported()).length).toBeLessThan(300_000);
  await page.locator(".Modal__background").click({ position: { x: 5, y: 5 } });

  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Library" }).click();
  await page.keyboard.press("Shift+?");
  await expect(page.locator(".HelpDialog")).toBeVisible();
  await expect(page.locator(".HelpDialog a")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("main-menu-trigger").click();
  await page.getByText("About", { exact: true }).click();
  await expect(page.locator(".notices")).toContainText("SIL OPEN FONT LICENSE");
});

test("GitHub is asked for updates only after a click", async ({ app, page }) => {
  let asked = 0;
  const github = createServer((_request, response) => {
    asked++;
    response.end(JSON.stringify({ tag_name: "v1.3.0" }));
  });
  await new Promise<void>((resolve) => github.listen(0, "127.0.0.1", resolve));
  app.version = "1.2.0";
  app.updates = `http://127.0.0.1:${(github.address() as AddressInfo).port}/`;
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  await page.getByTestId("main-menu-trigger").click();
  await page.getByText("About", { exact: true }).click();
  const about = page.getByRole("dialog", { name: "About Kladodraw" });
  await expect(about).toContainText("Version 1.2.0");
  await expect(about.locator(".notices")).toContainText("MIT License");
  expect(asked).toBe(0);
  await about.getByRole("button", { name: "Check for updates" }).click();
  await expect(about.getByRole("status")).toContainText("Kladodraw v1.3.0 is available.");
  await expect(about.getByRole("link")).toHaveAttribute("href", "https://github.com/kladostack/kladodraw/releases/tag/v1.3.0");
  expect(asked).toBe(1);
  github.closeAllConnections();
  await new Promise((resolve) => github.close(resolve));
  await about.getByRole("button", { name: "Check for updates" }).click();
  await expect(about.getByRole("status")).toContainText("GitHub could not be reached.");
});

test("load icons from a ZIP file, drag one to the drawing, and restart", async ({ app, page }) => {
  const icon = (color: string) =>
    `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="32"><rect width="64" height="32" fill="${color}"/></svg>`;
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Custom Icons" }).click();
  const panel = page.getByRole("region", { name: "Custom Icons" });
  await expect(panel).toContainText("Load your own icons");
  await panel.getByTestId("icon-files").setInputFiles({
    name: "Shapes.zip",
    mimeType: "application/zip",
    buffer: zip({ "Red/64/Box_64.svg": icon("red"), "Blue/64/Box_64.svg": icon("blue"), "Blue/64/Bar_64.svg": icon("navy") }),
  });
  await expect(panel.getByRole("heading", { name: "Shapes" })).toBeVisible();
  await panel.getByText("Red").click();
  await expect(panel.getByRole("button", { name: "Box" })).toHaveCount(1);
  await panel.getByRole("searchbox").fill("blue bar");
  const bar = panel.getByRole("button", { name: "Bar" });
  await bar.click(); // shows the properties and adds nothing
  await expect(page.locator(".App-menu__left")).toContainText("Opacity");
  await expect(page.locator(".App-menu__left")).not.toContainText("Stroke");
  await canvas(page).click({ position: { x: 500, y: 500 } });
  await page.waitForTimeout(1500); // longer than the autosave delay
  expect(app.shapes("Plan")).toHaveLength(0);
  // two taps of a pen, a few pixels apart
  const pen = await page.context().newCDPSession(page);
  const { x, y } = (await bar.boundingBox())!;
  for (const shift of [12, 20]) {
    for (const type of ["mousePressed", "mouseReleased"] as const) {
      await pen.send("Input.dispatchMouseEvent", { type, x: x + shift, y: y + shift, button: "left", clickCount: 1, pointerType: "pen" });
    }
  }
  await expect.poll(() => app.shapes("Plan")).toMatchObject([{ type: "image", width: 80, height: 40 }]);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => app.shapes("Plan")).toHaveLength(0);
  await bar.dragTo(canvas(page), { targetPosition: { x: 500, y: 400 } });
  await expect.poll(() => app.shapes("Plan")).toMatchObject([{ type: "image", width: 80, height: 40 }]);
  const pixel = () =>
    page.evaluate(() => {
      const picture = document.querySelector<HTMLCanvasElement>("canvas.static")!;
      const scale = picture.width / picture.clientWidth;
      return [...picture.getContext("2d")!.getImageData(500 * scale, 400 * scale, 1, 1).data];
    });
  await page.keyboard.press("Alt+Shift+d");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect.poll(pixel).toEqual([0, 0, 128, 255]); // the dark theme then changes it
  await page.getByText("Keep colors in dark mode").click();
  await expect.poll(pixel).not.toEqual([0, 0, 128, 255]);
  await expect.poll(() => app.shapes("Plan")).toMatchObject([{ customData: { keepColors: true } }]);
  await page.keyboard.press("Delete");
  await expect.poll(() => app.shapes("Plan").length).toBe(0);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => app.shapes("Plan").length).toBe(1);
  await saved(page);
  await app.stop();

  // The drawing holds its own copy, so it does not need the set.
  await page.goto(await app.start());
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Custom Icons" }).click();
  page.once("dialog", (question) => void question.accept());
  await panel.getByRole("button", { name: "Remove Shapes" }).click();
  await expect(panel).toContainText("Load your own icons");
  expect(Object.keys(JSON.parse(fs.readFileSync(app.file("Plan"), "utf8")).files)).toHaveLength(1);
});

test("an attached line follows a shape, also after a restart", async ({ app, page }) => {
  const filled = { backgroundColor: "#ffc9c9" };
  app.prepare({ Plan: drawing({ ...rectangle("a"), ...filled }, { ...rectangle("b", 400), ...filled }) }, "Plan.kladodraw");
  const at = (x: number, y: number) => {
    const { width, height } = page.viewportSize()!; // the drawing opens in the middle
    return [width / 2 + x - 250, height / 2 + y - 40] as const;
  };
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move(...to, { steps: 10 });
    await page.mouse.up();
  };
  const line = () => app.shapes("Plan").find(({ type }) => type === "line") as any;

  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await page.waitForTimeout(500);
  await page.getByTestId("toolbar-line").locator("..").click();
  await drag(at(106, 40), at(394, 40));
  await expect.poll(() => line()).toMatchObject({ startBinding: { elementId: "a" }, endBinding: { elementId: "b" } });
  await page.mouse.click(...at(250, 250));
  await drag(at(450, 40), at(450, 190));
  await expect.poll(() => line().points[1][1]).toBeGreaterThan(80);
  await saved(page);
  await app.stop();

  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await page.waitForTimeout(500);
  const before = line().points[1][0];
  const shape = app.shapes("Plan").find(({ id }: any) => id === "b") as any;
  expect(shape.boundElements).toHaveLength(1);
  // the view is centred on the whole drawing again: 0 to 500, and 0 to 230
  const { width, height } = page.viewportSize()!;
  const now = (x: number, y: number) => [width / 2 + x - 250, height / 2 + y - 115] as const;
  await drag(now(450, 190), now(530, 190));
  await expect.poll(() => line().points[1][0]).toBeGreaterThan(before + 60);
});

test("drag tools from the toolbar, and click to see properties", async ({ app, page }) => {
  // The system dialog cannot be used in a test. The normal file input can.
  await page.addInitScript(() => delete (window as any).showOpenFilePicker);
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  const tool = (name: string) => page.getByTestId(`toolbar-${name}`).locator("..");
  const properties = page.locator(".App-menu__left");
  await tool("rectangle").click();
  await expect(properties).toContainText("Stroke");
  await canvas(page).click({ position: { x: 500, y: 300 } });
  await tool("rectangle").dragTo(canvas(page), { targetPosition: { x: 500, y: 300 } });
  await expect.poll(() => app.shapes("Plan")).toMatchObject([{ type: "rectangle", width: 140, height: 80 }]);

  const chooser = page.waitForEvent("filechooser");
  await tool("image").click();
  const pixel = "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==";
  await (await chooser).setFiles({ name: "dot.png", mimeType: "image/png", buffer: Buffer.from(pixel, "base64") });
  await expect.poll(() => app.shapes("Plan").map(({ type }) => type)).toEqual(["rectangle", "image"]);

  await expect(properties).toContainText("Opacity"); // it is selected

  await tool("text").click();
  await canvas(page).click({ position: { x: 500, y: 650 } });
  await page.keyboard.type("Hello");
  await page.keyboard.press("Escape");
  await expect.poll(() => app.shapes("Plan")).toMatchObject([{}, {}, { type: "text", text: "Hello" }]);
});

for (const width of [1280, 950]) {
  test(`the side bar opens the library, icons, and help in a window ${width} wide`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 720 });
    // The system dialogs cannot be used in a test. The normal ones can.
    await page.addInitScript(() => {
      delete (window as any).showOpenFilePicker;
      delete (window as any).showSaveFilePicker;
    });
    app.prepare({ Plan: drawing() }, "Plan.kladodraw");
    await page.goto(await app.start());
    const button = (name: string) => page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name });
    const panel = page.locator(".sidebar");
    const box = async (locator = panel) => (await locator.boundingBox())!;
    const bar = await button("Library").boundingBox();

    await button("Library").click();
    await expect(panel.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    const place = await box();
    await button("Custom Icons").click();
    await expect(panel.getByRole("heading", { name: "Custom Icons" })).toBeVisible();
    expect(await box()).toEqual(place);
    expect(await button("Library").boundingBox()).toEqual(bar);
    await button("Library").click();

    const menu = panel.locator(".dropdown-menu-container");
    const openMenu = async () => {
      await panel.locator(".dropdown-menu-button").click();
      const inner = await box(menu);
      expect(inner.x).toBeGreaterThanOrEqual(place.x);
      expect(inner.x + inner.width).toBeLessThanOrEqual(place.x + place.width);
    };
    await openMenu();
    const chooser = page.waitForEvent("filechooser");
    await menu.getByText("Open").click();
    const item = { id: "item", status: "unpublished", created: 1, elements: [rectangle("a")] };
    const library = JSON.stringify({ type: "kladodrawlib", version: 2, source: "test", libraryItems: [item] });
    await (await chooser).setFiles({ name: "x.kladodrawlib", mimeType: "application/json", buffer: Buffer.from(library) });
    const items = panel.locator(".library-unit__active");
    await expect(items).toHaveCount(1);
    await items.dragTo(canvas(page), { targetPosition: { x: 350, y: 400 } });
    await expect.poll(() => app.shapes("Plan").length).toBe(1);

    // A selected shape is offered in the panel too, so select nothing.
    await canvas(page).click({ position: { x: 350, y: 600 } });
    // The panel closes by itself in a narrow window.
    if (!(await panel.count())) {
      await button("Library").click();
    }
    await openMenu();
    const saving = page.waitForEvent("download");
    await menu.getByText("Save to").click();
    expect(JSON.parse(fs.readFileSync(await (await saving).path(), "utf8")).libraryItems).toHaveLength(1);
    await openMenu();
    await menu.getByText("Reset library").click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await expect(items).toHaveCount(0);

    await page.keyboard.press("ControlOrMeta+f");
    await expect(panel.getByRole("heading", { name: "Find on canvas" })).toBeVisible();
    await button("Library").click();
    await expect(panel.getByRole("heading", { name: "Library", exact: true })).toBeVisible();
    await button("Library").click();
    await expect(panel).toHaveCount(0);
    await button("Help").click();
    await expect(page.locator(".HelpDialog")).toBeVisible();
    await page.keyboard.press("Escape");
    await expect(page.locator(".HelpDialog")).toHaveCount(0);
  });
}

for (const width of [1500, 1100, 800]) {
  test(`an open panel leaves the toolbar in place in a window ${width} wide`, async ({ app, page }) => {
    await page.setViewportSize({ width, height: 720 });
    app.prepare({ Plan: drawing(rectangle("a")) }, "Plan.kladodraw");
    await page.goto(await app.start());
    const eraser = page.getByTestId("toolbar-eraser").locator("..");
    const before = await eraser.boundingBox();
    for (const name of ["Library", "Custom Icons"]) {
      await page.getByRole("button", { name, exact: true }).click();
      await expect(page.locator(".sidebar")).toBeVisible();
      expect(await eraser.boundingBox()).toEqual(before);
      await eraser.click(); // not covered by the panel
      await page.getByTestId("toolbar-selection").locator("..").click();
    }
  });
}

test("the storage switch is never covered", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  await page.goto(await app.start());
  for (const width of [390, 600, 740, 775, 785, 800, 950, 970, 1100, 1310, 1330, 1500]) {
    await page.setViewportSize({ width, height: 700 });
    await page.reload();
    await expect(canvas(page)).toBeVisible();
    await page.keyboard.press("2"); // shows the properties
    for (const storage of ["This computer", "Google Drive"]) {
      // A trial click fails when something else covers the button.
      await page.getByRole("radio", { name: storage }).click({ trial: true });
    }
    await page.getByTitle("Show all drawings").click({ trial: true });
  }
});

test("a drawing links to a page", async ({ app, page }) => {
  await page.setViewportSize({ width: 800, height: 720 });
  app.prepare({ Plan: drawing(rectangle("a")) }, "Plan.kladodraw");
  await page.goto(await app.start());
  const open = async () => {
    await page.getByTestId("main-menu-trigger").click();
    await page.getByText("Link to a page").click();
  };
  const field = page.getByRole("textbox", { name: "Page that this drawing belongs to" });
  await open();
  await field.fill("javascript:alert(1)");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  await expect(page.getByRole("alert")).toContainText("Enter the address of a page");
  await field.fill("example.com/design");
  await page.getByRole("button", { name: "Save", exact: true }).click();
  const link = page.getByRole("link", { name: "Open the linked page" });
  await expect(link).toHaveAttribute("href", "https://example.com/design");
  const saved = () => JSON.parse(fs.readFileSync(app.file("Plan"), "utf8")).link;
  await expect.poll(saved).toBe("https://example.com/design");

  await page.reload();
  await expect(link).toBeVisible();
  await open();
  await expect(page.getByRole("link", { name: "Open the page" })).toBeVisible();
  await page.getByRole("button", { name: "Remove link" }).click();
  await expect(link).toBeHidden();
  await expect.poll(saved).toBeUndefined();
});

test("an automatic curve can be bent by its middle point", async ({ app, page }) => {
  await page.setViewportSize({ width: 1300, height: 800 });
  const box = (id: string, x: number, y: number) => ({ ...rectangle(id, x), y });
  app.prepare({ Plan: drawing(box("a", 0, 0), box("b", 400, 300)) }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  // The view is centered on the drawing, which is 500 wide and 380 high.
  const { width, height } = page.viewportSize()!;
  const at = (x: number, y: number) => [width / 2 - 250 + x, height / 2 - 190 + y] as const;
  const drag = async (from: readonly [number, number], to: readonly [number, number]) => {
    await page.mouse.move(...from);
    await page.mouse.down();
    await page.mouse.move((from[0] + to[0]) / 2, (from[1] + to[1]) / 2, { steps: 5 });
    await page.mouse.move(...to, { steps: 5 });
    await page.mouse.up();
  };
  await page.getByTestId("toolbar-arrow").locator("..").click();
  await page.getByText("Auto Curve").click();
  await expect(page.getByTestId("elbow-arrow")).toBeDisabled();
  await drag(at(104, 40), at(396, 340));
  const arrow = () => (app.shapes("Plan") as any[]).find(({ type }) => type === "arrow");
  await expect.poll(() => arrow()?.points.length).toBe(5);

  const { x, y, points } = arrow();
  await drag(at(x + points[2][0], y + points[2][1]), at(320, 90));
  await expect.poll(() => arrow().curveBend).toBeLessThan(-0.1);
  const [middleX, middleY] = [arrow().x + arrow().points[2][0], arrow().y + arrow().points[2][1]];
  // the middle only moves away from or toward the straight line
  expect(middleX - 250).toBeCloseTo(190 - middleY, -1);
  expect(arrow().startBinding.elementId).toBe("a");
  expect(arrow().endBinding.elementId).toBe("b");
});
