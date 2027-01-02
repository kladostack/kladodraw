import fs from "node:fs";
import type { Page } from "@playwright/test";
import { canvas, chooseFromMenu, drawing, expect, placesIn, saved, shape, test } from "./app";
import type { App } from "./app";
import { zip } from "./zip";

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(60_000);

const CONVERT = "Convert to a custom icon";

const shapes = [
  shape("rectangle", "square", 0, 0, 300, 300, { boundElements: [{ id: "arrow", type: "arrow" }] }),
  shape("ellipse", "circle", 30, 110, 80, 80, { backgroundColor: "#a5d8ff", fillStyle: "solid" }),
  shape("line", "red", 20, 250, 260, 0, { strokeColor: "#e03131", points: [[0, 0], [260, 0]] }),
  shape("arrow", "arrow", 310, 150, 190, 0, { points: [[0, 0], [190, 0]], startBinding: { elementId: "square", focus: 0, gap: 10 } }),
  shape("rectangle", "a", 0, 400, 100, 100),
  shape("ellipse", "in-a", 30, 430, 40, 40),
  shape("rectangle", "b", 200, 400, 100, 100),
  shape("ellipse", "in-b", 230, 430, 40, 40),
];

const panel = (page: Page) => page.getByRole("region", { name: "Custom Icons" });
const dialog = (page: Page) => page.locator("dialog"); // the engine has other elements with this role
const icons = (app: App) => app.shapes("Main").filter(({ customData }) => customData?.shapeIcon);
/** The picture of an icon, without the shapes that it holds. */
const pictureOf = (app: App, { fileId }: Record<string, any>) => {
  const { files } = JSON.parse(fs.readFileSync(app.file("Main"), "utf8"));
  return Buffer.from(files[fileId].dataURL.split(",")[1], "base64").toString().replace(/<metadata>.*<\/metadata>/s, "");
};

const open = async (app: App, page: Page) => {
  app.prepare({ Main: drawing(...shapes) }, "Main.kladodraw");
  await page.goto(await app.start());
  const at = await placesIn(page, shapes);
  const select = async (x1: number, y1: number, x2: number, y2: number) => {
    await page.mouse.click(...at(420, -60)); // nothing is selected
    await page.mouse.move(...at(x1, y1));
    await page.mouse.down();
    await page.mouse.move(...at((x1 + x2) / 2, (y1 + y2) / 2));
    await page.mouse.move(...at(x2, y2));
    await page.mouse.up();
  };
  const convert = async (name: string, section?: string) => {
    await dialog(page).getByRole("textbox", { name: "Name" }).fill(name);
    if (section) {
      await dialog(page).getByRole("combobox", { name: "Section" }).selectOption({ label: section });
    }
    await dialog(page).getByRole("button", { name: "Convert", exact: true }).click();
  };
  return { at, select, convert };
};

const loadSet = async (page: Page) => {
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64"><rect width="64" height="64"/></svg>';
  await panel(page).getByTestId("icon-files").setInputFiles({
    name: "Cloud.zip",
    mimeType: "application/zip",
    buffer: zip({ "Cloud/Compute/Server.svg": svg, "Cloud/Storage/Disk.svg": svg }),
  });
  await expect(panel(page).getByRole("heading", { name: "Cloud" })).toBeVisible();
};

test("turn shapes into one icon, restyle it, and undo", async ({ app, page }) => {
  const { at, select } = await open(app, page);
  await select(-40, -40, 305, 330);
  await chooseFromMenu(page, at(150, 30), CONVERT);
  await expect(dialog(page).getByRole("button", { name: "Convert", exact: true })).toBeDisabled(); // a name is needed
  await dialog(page).getByRole("textbox", { name: "Name" }).fill("Puzzle box");
  await page.keyboard.press("Enter");
  await expect(dialog(page)).toHaveCount(0);

  await expect.poll(() => icons(app)).toMatchObject([{ type: "image", x: -6, y: -6, width: 312, height: 312 }]);
  const [icon] = icons(app);
  const ids = () => app.shapes("Main").map(({ id }) => id);
  expect(ids()).not.toContain("circle");
  expect(app.shapes("Main").find(({ id }) => id === "arrow")).toMatchObject({ x: 310, startBinding: { elementId: icon.id } });
  expect(pictureOf(app, icon)).toMatch(/#a5d8ff[^]*#e03131/);

  await page.getByTestId("color-top-pick-#ffec99").click();
  await expect.poll(() => pictureOf(app, icons(app)[0])).toMatch(/#ffec99[^]*#a5d8ff/); // only the outer shape
  await page.getByTestId("color-top-pick-#2f9e44").click();
  await expect.poll(() => pictureOf(app, icons(app)[0])).toContain("#2f9e44");
  expect(pictureOf(app, icons(app)[0])).not.toContain("#e03131");
  await page.getByTitle("Dashed").click({ force: true });
  await expect.poll(() => pictureOf(app, icons(app)[0])).toContain("stroke-dasharray");
  expect(icons(app)[0]).toMatchObject({ x: -6, width: 312, strokeColor: "#2f9e44", backgroundColor: "#ffec99", strokeStyle: "dashed" });
  // Only the pictures in use are kept.
  expect(Object.keys(JSON.parse(fs.readFileSync(app.file("Main"), "utf8")).files)).toHaveLength(1);

  for (let step = 0; step < 3; step++) {
    await page.keyboard.press("ControlOrMeta+z");
  }
  await expect.poll(() => icons(app)[0]?.fileId).toBe(icon.fileId);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(ids).toEqual(expect.arrayContaining(shapes.map(({ id }) => id)));
  expect(icons(app)).toHaveLength(0);
});

test("find a made icon by its name, drop it in a native size, and restart", async ({ app, page }) => {
  const { at, select, convert } = await open(app, page);
  await select(-40, -40, 305, 330);
  await chooseFromMenu(page, at(150, 30), CONVERT);
  await convert("Puzzle box");
  await expect(dialog(page)).toHaveCount(0);
  await page.mouse.click(...at(420, -60));
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Custom Icons" }).click();
  await panel(page).getByRole("searchbox").fill("puzzle");
  const tile = panel(page).getByRole("button", { name: "Puzzle box" });
  await tile.dragTo(canvas(page), { targetPosition: { x: 200, y: 300 } });
  // the square is 80 wide, with room for its border
  await expect.poll(() => icons(app).map(({ width, height }) => [Math.round(width), Math.round(height)])).toEqual([[312, 312], [92, 92]]);

  // A copy changes alone.
  await page.keyboard.press("ControlOrMeta+d");
  await page.getByTestId("color-top-pick-#e03131").click();
  await expect.poll(() => new Set(icons(app).slice(1).map(({ fileId }) => fileId)).size).toBe(2);

  await page.keyboard.press("Alt+Shift+d");
  await expect(page.locator("html")).toHaveAttribute("data-theme", "dark");
  await expect(tile.locator("img")).toHaveCSS("filter", /invert/); // dark lines on a dark panel cannot be seen
  await saved(page);
  await app.stop();
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  const before = icons(app);
  await page.waitForTimeout(1500); // longer than the autosave delay
  expect(icons(app)).toEqual(before); // nothing is drawn again without a reason
});

test("only shapes inside one outer shape can be converted", async ({ app, page }) => {
  const { at, select } = await open(app, page);
  await select(-40, 385, 330, 520);
  await page.mouse.click(...at(50, 405), { button: "right" });
  const entry = page.locator(".context-menu").getByRole("button", { name: CONVERT });
  await expect(entry).toHaveAttribute("aria-disabled", "true");
  await expect(entry).toHaveAttribute("title", "One outer shape has to hold everything else");
  await entry.click({ force: true });
  await expect(dialog(page)).toHaveCount(0);
  await page.keyboard.press("Escape");

  await page.mouse.click(...at(420, -60));
  await page.mouse.click(...at(50, 405), { button: "right" });
  await expect(page.locator(".context-menu")).toBeVisible();
  await expect(entry).toHaveCount(0); // one shape alone is no icon
});

test("a made icon goes to a section, and stays when its set is loaded again", async ({ app, page }) => {
  const { at, select, convert } = await open(app, page);
  await page.getByRole("navigation", { name: "Panels" }).getByRole("button", { name: "Custom Icons" }).click();
  await loadSet(page);
  await select(-40, 385, 130, 520);
  await chooseFromMenu(page, at(50, 405), CONVERT);
  await convert("disk", "Storage");
  await expect(dialog(page).getByRole("alert")).toHaveText("This section already has an icon with this name.");
  expect(icons(app)).toHaveLength(0);
  await convert("Dot box", "Storage");
  await expect(dialog(page)).toHaveCount(0);

  await loadSet(page);
  await panel(page).getByRole("searchbox").fill("storage");
  await expect(panel(page).getByRole("button", { name: "Disk" })).toHaveCount(1);
  await expect(panel(page).getByRole("button", { name: "Dot box" })).toHaveCount(1);
});
