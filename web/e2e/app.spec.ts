import fs from "node:fs";
import { canvas, drawing, drawRectangle, expect, rectangle, saved, test } from "./app";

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
  await page.keyboard.press("Control+s");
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

test("opening a drawing does not change its file", async ({ app, page }) => {
  const content = drawing(rectangle("a"));
  app.prepare({ Plan: content }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await page.mouse.move(300, 300);
  await page.waitForTimeout(2000); // longer than the autosave delay
  expect(fs.readFileSync(app.file("Plan"), "utf8")).toBe(content);
});

test("a second window never overwrites the first", async ({ app, context, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  const link = await app.start();
  const second = await context.newPage();
  await page.goto(link);
  await second.goto(link);
  await expect(canvas(second)).toBeVisible();
  await page.bringToFront();
  await drawRectangle(page, 400, 250);
  await expect.poll(() => app.shapes("Plan").length).toBe(1);

  await second.bringToFront();
  await drawRectangle(second, 300, 200);
  await drawRectangle(second, 600, 400);
  await expect(second.getByRole("alert")).toContainText("changed somewhere else");
  expect(app.shapes("Plan").length).toBe(1);
  await second.getByRole("button", { name: "Save mine as a copy" }).click();
  await expect(second.getByTitle("Show all drawings")).toContainText("Plan copy");
  expect(app.shapes("Plan copy").length).toBe(2);
  expect(app.shapes("Plan").length).toBe(1);
});

test("a file that cannot be read is reported and left as it is", async ({ app, page }) => {
  app.prepare({ Broken: `{"type":"klado` }, "Broken.kladodraw");
  await page.goto(await app.start());
  await expect(page.getByRole("alert")).toContainText("It was left as it is.");
  await page.getByRole("button", { name: "Close" }).click();
  await expect(page.getByRole("dialog", { name: "Drawings" })).toBeVisible();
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
  await expect(page.getByRole("alert")).toContainText("Open the link that Kladodraw printed");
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
  await page.locator(".sidebar-trigger").click();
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

  await page.keyboard.press("Control+Shift+e");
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

  await page.locator(".sidebar-trigger").click();
  await page.keyboard.press("Shift+?");
  await expect(page.locator(".HelpDialog")).toBeVisible();
  await expect(page.locator(".HelpDialog a")).toHaveCount(0);
  await page.keyboard.press("Escape");
  await page.getByTestId("main-menu-trigger").click();
  await page.getByText("About", { exact: true }).click();
  await expect(page.locator(".notices")).toContainText("SIL OPEN FONT LICENSE");
});
