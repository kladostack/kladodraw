import fs from "node:fs";
import type { Page } from "@playwright/test";
import { chooseFromMenu, drawing, expect, placesIn, rectangle, saved, shape, test } from "./app";

test.use({ viewport: { width: 1440, height: 900 } });
test.setTimeout(60_000);

const ORANGE = "#f76707";
const GREEN = "#2f9e44";

const dialog = (page: Page) => page.locator("dialog"); // the engine has other elements with this role
const title = (page: Page) => page.getByTitle("Show all drawings");
const border = (page: Page) => page.locator(".link-layer path");
const view = (page: Page) => page.locator(".link-layer g").getAttribute("transform");
const back = (page: Page) => page.getByRole("button", { name: /^Back to (?!the first)/ });
const backToFirst = (page: Page) => page.getByRole("button", { name: /^Back to the first drawing/ });

const linkTo = async (page: Page, at: readonly [number, number], name: string) => {
  await chooseFromMenu(page, at, "Link to a drawing");
  await dialog(page).getByRole("button", { name: new RegExp(`^${name}`) }).click();
  await expect(dialog(page)).toHaveCount(0);
};

test("link an object, follow it, and come back to the same place", async ({ app, page }) => {
  const shapes = [shape("rectangle", "box", 0, 0, 200, 100), shape("ellipse", "orange", 300, 0, 200, 100, { strokeColor: "#f08c00" })];
  app.prepare({ Main: drawing(...shapes), Large: drawing(shape("rectangle", "large", -3000, -2000, 6000, 4000)) }, "Main.kladodraw");
  await page.goto(await app.start());
  const at = await placesIn(page, shapes);

  await chooseFromMenu(page, at(100, 20), "Link to a drawing");
  await expect(dialog(page).getByRole("listitem")).toHaveCount(1); // the open one is left out
  await dialog(page).getByRole("button", { name: /^Large/ }).click();
  await linkTo(page, at(400, 15), "Large");
  await page.mouse.click(...at(250, 300));
  await expect.poll(() => app.shapes("Main").filter(({ type }) => type === "text").map(({ text }) => text)).toEqual(["Large", "Large"]);
  const now = app.shapes("Main");
  for (const { id, x, y, width, height } of shapes) {
    expect(now.find((item) => item.id === id)).toMatchObject({ x, y, width, height, customData: { linkedDrawing: { name: "Large.kladodraw" } } });
  }

  const before = fs.readFileSync(app.file("Main"), "utf8");
  await page.mouse.move(...at(20, 20));
  await expect(page.getByRole("tooltip")).toHaveText("Large");
  await expect(border(page)).toHaveAttribute("stroke", ORANGE);
  await page.mouse.move(...at(400, 15));
  await expect(border(page)).toHaveAttribute("stroke", GREEN);
  await page.mouse.move(...at(250, 300));
  await expect(page.getByRole("tooltip")).toHaveCount(0);

  // the place to come back to
  await page.mouse.wheel(60, 90);
  const moved = (x: number, y: number) => [at(x, y)[0] - 60, at(x, y)[1] - 90] as const;
  await page.mouse.move(...moved(20, 20));
  await expect(border(page)).toHaveCount(1);
  const place = await view(page);
  await page.mouse.click(...moved(100, 50));
  await expect(title(page)).toContainText("Large");
  await expect(page.getByRole("button", { name: "Reset zoom" })).not.toHaveText("100%"); // it fits the screen
  await expect(back(page)).toHaveCSS("border-color", "rgb(247, 103, 7)");
  await expect(backToFirst(page)).toHaveCount(0);

  await back(page).click();
  await expect(title(page)).toContainText("Main");
  await page.mouse.move(...moved(20, 20));
  await expect(border(page)).toHaveCount(1);
  expect(await view(page)).toBe(place);
  await expect(back(page)).toHaveCount(0);
  await page.waitForTimeout(1500); // longer than the autosave delay
  expect(fs.readFileSync(app.file("Main"), "utf8")).toBe(before); // hovering and following change nothing
});

test("create a linked drawing, rename its text, and link again when it is gone", async ({ app, page }) => {
  const shapes = [shape("rectangle", "box", 0, 0, 240, 120)];
  app.prepare({ Main: drawing(...shapes), Spare: drawing(rectangle("a")) }, "Main.kladodraw");
  await page.goto(await app.start());
  const at = await placesIn(page, shapes);

  await chooseFromMenu(page, at(30, 20), "Create and link a new drawing");
  const name = dialog(page).getByRole("textbox", { name: "Name" });
  await name.fill("Spare");
  await dialog(page).getByRole("button", { name: "Create and link" }).click();
  await expect(dialog(page).getByRole("alert")).toHaveText("A drawing with this name already exists.");
  expect(app.shapes("Spare")).toHaveLength(1);
  await name.fill("Detail");
  await dialog(page).getByRole("button", { name: "Create and link" }).click();
  await expect(dialog(page)).toHaveCount(0);
  await expect(title(page)).toContainText("Main"); // stays here
  expect(app.titles()).toContain("Detail.kladodraw");

  await chooseFromMenu(page, at(30, 20), "Edit link text");
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.type("My words");
  await page.keyboard.press("Escape");
  await page.mouse.click(...at(120, 300));
  const words = () => app.shapes("Main").find(({ type }) => type === "text")?.text;
  await expect.poll(words).toBe("My words");

  fs.rmSync(app.file("Detail"));
  await page.mouse.click(...at(120, 60));
  await expect(dialog(page).getByRole("alert")).toContainText("may have been renamed, deleted, or moved");
  await expect(title(page)).toContainText("Main");
  await dialog(page).getByRole("button", { name: "Choose a drawing" }).click();
  await dialog(page).getByRole("button", { name: /^Spare/ }).click();
  const linked = () => app.shapes("Main").find(({ id }) => id === "box")!.customData?.linkedDrawing?.name;
  await expect.poll(linked).toBe("Spare.kladodraw");
  expect(words()).toBe("My words");

  await chooseFromMenu(page, at(30, 20), "Remove drawing link");
  await expect.poll(linked).toBeUndefined();
  expect(words()).toBe("My words");
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(linked).toBe("Spare.kladodraw");
});

test("follow ten links, and go back one by one or to the first", async ({ app, page }) => {
  const step = (index: number) =>
    drawing(shape("rectangle", "box", 0, 0, 200, 100, { customData: { linkedDrawing: { name: `Step ${index + 1}.kladodraw` } } }));
  app.prepare(Object.fromEntries(Array.from({ length: 12 }, (_, index) => [`Step ${index}`, step(index)])), "Step 0.kladodraw");
  await page.goto(await app.start());
  const follow = async () => {
    await page.waitForTimeout(400); // the shapes are fitted after the drawing loaded
    await chooseFromMenu(page, [720, 450], "Open linked drawing");
  };
  await expect(title(page)).toContainText("Step 0");
  for (let index = 1; index <= 10; index++) {
    await follow();
    await expect(title(page)).toContainText(`Step ${index}`);
    await expect(backToFirst(page)).toHaveCount(index > 1 ? 1 : 0);
  }
  await follow();
  await expect(page.getByText("You followed 10 links. Go back first")).toBeVisible();
  await expect(title(page)).toContainText("Step 10");

  await back(page).click();
  await expect(title(page)).toContainText("Step 9");
  // A step that is gone is left out, and the others still work.
  fs.rmSync(app.file("Step 8"));
  await back(page).click();
  await expect(page.getByText(/Step 8 is not here any more/)).toBeVisible();
  await page.keyboard.press("Escape");
  await back(page).click();
  await expect(title(page)).toContainText("Step 7");
  await backToFirst(page).click();
  await expect(title(page)).toContainText("Step 0");
  await expect(back(page)).toHaveCount(0);
});

test("every kind of object can be linked, and nothing moves", async ({ app, page }) => {
  const svg = `data:image/svg+xml;base64,${Buffer.from('<svg xmlns="http://www.w3.org/2000/svg" width="80" height="80"><rect width="80" height="80" fill="#48c"/></svg>').toString("base64")}`;
  const points = [[0, 0], [75, 50], [150, 100]];
  const text = { text: "Words", originalText: "Words", fontSize: 20, fontFamily: 5, lineHeight: 1.25, textAlign: "left", verticalAlign: "top" };
  const shapes = [
    shape("diamond", "diamond", 0, 0, 160, 120),
    shape("image", "icon", 250, 0, 80, 80, { fileId: "f", status: "saved" }),
    shape("line", "line", 420, 0, 150, 100, { points }),
    shape("arrow", "arrow", 650, 0, 150, 100, { points, endArrowhead: "arrow" }),
    shape("freedraw", "freedraw", 0, 250, 150, 100, { points, pressures: [], simulatePressure: true }),
    shape("text", "text", 250, 250, 60, 25, text),
    shape("frame", "frame", 420, 250, 150, 120, { name: "Frame" }),
    shape("rectangle", "one", 650, 250, 60, 60, { groupIds: ["g"] }),
    shape("ellipse", "two", 740, 290, 60, 60, { groupIds: ["g"] }),
  ];
  const content = { type: "kladodraw", version: 2, elements: shapes, files: { f: { id: "f", mimeType: "image/svg+xml", dataURL: svg, created: 1 } } };
  app.prepare({ Main: JSON.stringify(content), Other: drawing(rectangle("a")) }, "Main.kladodraw");
  await page.goto(await app.start());
  const at = await placesIn(page, shapes);
  const spots: Record<string, readonly [number, number]> = {
    diamond: [80, 20], icon: [40, 20], line: [75, 50], arrow: [30, 20], freedraw: [75, 50], text: [30, 12], frame: [0, 60], one: [30, 0],
  };
  for (const [id, [dx, dy]] of Object.entries(spots)) {
    const { x, y } = shapes.find((item) => item.id === id)!;
    await linkTo(page, at(x + dx, y + dy), "Other");
    await page.keyboard.press("Escape");
    await page.mouse.click(...at(400, -120));
    await page.mouse.move(...at(x + dx, y + dy));
    await expect(page.getByRole("tooltip"), id).toHaveText("Other");
  }
  await page.keyboard.press("ControlOrMeta+s");
  const isLinked = ({ customData }: Record<string, any>) => !!customData?.linkedDrawing && customData.linkedDrawing.part !== "label";
  await expect.poll(() => app.shapes("Main").filter(isLinked).length).toBe(shapes.length); // both members of the group
  const now = app.shapes("Main");
  for (const { id, x, y } of shapes) {
    expect(now.find((item) => item.id === id), id).toMatchObject({ x, y });
  }
  await saved(page);
  await page.reload();
  await expect(title(page)).toContainText("Main");
  await page.waitForTimeout(1500);
  expect(app.shapes("Main")).toEqual(now);
});
