import fs from "node:fs";
import type { Page } from "@playwright/test";
import { canvas, drawing, drawRectangle, expect, rectangle, test } from "./app";
import type { App } from "./app";

test.setTimeout(60_000);

const box = (id: string, x: number, more: object = {}) => ({ ...rectangle(id, x), backgroundColor: "#a5d8ff", ...more });
const ids = (app: App, title = "Plan") => (app.shapes(title) as { id?: string }[]).map(({ id }) => id).sort();
const find = (app: App, id: string) => (app.shapes("Plan") as any[]).find((shape) => shape.id === id);
const status = (page: Page) => page.getByTitle("Show all drawings").getByRole("status");
const conflict = (page: Page) => page.getByRole("status", { name: "Conflict", exact: true });
const copyBar = (page: Page) => page.getByRole("status", { name: "Conflicted copy" });

/** Where a shape is on the screen. The view is centered on what was opened. */
const middle = async (page: Page, app: App, id: string) => {
  const shapes = app.shapes("Plan") as any[];
  const area = (await canvas(page).boundingBox())!;
  const left = Math.min(...shapes.map(({ x }) => x));
  const right = Math.max(...shapes.map(({ x, width }) => x + width));
  const top = Math.min(...shapes.map(({ y }) => y));
  const bottom = Math.max(...shapes.map(({ y, height }) => y + height));
  const shape = shapes.find((item) => item.id === id);
  return {
    x: area.x + area.width / 2 + shape.x + shape.width / 2 - (left + right) / 2,
    y: area.y + area.height / 2 + shape.y + shape.height / 2 - (top + bottom) / 2,
  };
};

const drag = async (page: Page, from: { x: number; y: number }, dx: number, dy: number) => {
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(from.x + dx / 2, from.y + dy / 2, { steps: 5 });
  await page.mouse.move(from.x + dx, from.y + dy, { steps: 5 });
  await page.mouse.up();
};

const openBoth = async (app: App, other: App, page: Page, second: Page, content: string) => {
  app.prepare({ Plan: content }, "Plan.kladodraw");
  other.prepare({}, "Plan.kladodraw");
  await Promise.all([page.goto(await app.start()), second.goto(await other.start())]);
  await Promise.all([expect(canvas(page)).toBeVisible(), expect(canvas(second)).toBeVisible()]);
};

test("two copies draw and delete in one drawing", async ({ app, other, context, page }) => {
  const second = await context.newPage();
  await openBoth(app, other, page, second, drawing(box("a", 0), box("b", 200), box("c", 400)));
  const [a, c] = [await middle(page, app, "a"), await middle(second, app, "c")];

  // At the same time, so both saves meet.
  await page.mouse.click(a.x, a.y);
  await second.mouse.click(c.x, c.y);
  await Promise.all([page.keyboard.press("Delete"), second.keyboard.press("Delete")]);
  await Promise.all([drawRectangle(page, 300, 150), drawRectangle(second, 700, 520)]);
  await expect.poll(() => ids(app).length, { timeout: 15_000 }).toBe(3);
  expect(ids(app)).toContain("b");
  await page.waitForTimeout(5000);
  expect(ids(app)).toHaveLength(3);
  expect(ids(app)).not.toContain("a");
  expect(ids(app)).not.toContain("c");
  await expect(conflict(page)).toBeHidden();
  await expect(conflict(second)).toBeHidden();

  // Undo only takes back what was done here.
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ids(app).length, { timeout: 10_000 }).toBe(2);
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => ids(app), { timeout: 10_000 }).toContain("a");
  expect(ids(app)).not.toContain("c");
});

test("a shape that both moved keeps one place, and the other version is a backup", async ({ app, other, context, page }) => {
  const second = await context.newPage();
  await openBoth(app, other, page, second, drawing(box("a", 0), box("b", 300)));
  const a = await middle(page, app, "a");
  await Promise.all([drag(page, a, 0, -150), drag(second, a, 0, 150)]);

  const count = async () => (await conflict(page).count()) + (await conflict(second).count());
  await expect.poll(count, { timeout: 15_000 }).toBe(1);
  const winner = (await conflict(page).isVisible()) ? page : second;
  await expect(conflict(winner)).toContainText("1 shape was also changed somewhere else. Your version was kept.");
  await expect.poll(() => Math.abs(find(app, "a").y)).toBe(150);
  const y = find(app, "a").y;
  expect(y).toBe(winner === page ? -150 : 150);

  await winner.getByRole("button", { name: "Show backups" }).click();
  const dialog = winner.getByRole("dialog", { name: "Backups of Plan" });
  const otherVersion = dialog.getByRole("listitem").filter({ hasText: "Other version of a conflict" });
  await expect(otherVersion).toHaveCount(1);
  await otherVersion.getByRole("button", { name: "Restore" }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(() => find(app, "a").y).toBe(-y);
  await winner.getByRole("button", { name: "Dismiss" }).click();
  await expect(conflict(winner)).toBeHidden();

  await winner.getByTestId("main-menu-trigger").click();
  await winner.getByText("Backups", { exact: true }).click();
  await expect(dialog.getByText("Before restoring a backup")).toBeVisible();
  await dialog.getByRole("button", { name: "Open as a copy" }).first().click();
  await expect(winner.getByTitle("Show all drawings")).toContainText("Plan backup");
  expect((app.shapes("Plan backup") as any[]).find(({ id }) => id === "a").y).toBe(y);
});

test("a line stays attached when one copy moves its shape and the other changes the line", async ({ app, other, context, page }) => {
  const second = await context.newPage();
  const bound = [{ id: "l", type: "arrow" }];
  const arrow = {
    ...rectangle("l", 100), type: "arrow", y: 40, width: 300, height: 0, points: [[0, 0], [300, 0]], strokeWidth: 4, attachToShapes: true,
    startBinding: { elementId: "a", focus: 0, gap: 1, fixedPoint: [1, 0.5] },
    endBinding: { elementId: "b", focus: 0, gap: 1, fixedPoint: [0, 0.5] },
  };
  await openBoth(app, other, page, second, drawing(box("a", 0, { boundElements: bound }), box("b", 400, { boundElements: bound }), arrow));
  const [b, l] = [await middle(page, app, "b"), await middle(second, app, "l")];
  await second.mouse.click(l.x, l.y);
  await Promise.all([
    drag(page, b, 0, 160),
    second.getByTitle("Dashed", { exact: true }).click(),
  ]);
  await expect.poll(() => [find(app, "b").y, find(app, "l").strokeStyle], { timeout: 15_000 }).toEqual([160, "dashed"]);
  const line = find(app, "l");
  const end = line.points.at(-1);
  expect(line.x + end[0]).toBeCloseTo(400, 0);
  expect(line.y + end[1]).toBeCloseTo(200, 0);
  expect(line.endBinding.elementId).toBe("b");
  await expect(conflict(page)).toBeHidden();
  await expect(conflict(second)).toBeHidden();
});

test("a second file of a sync tool is offered and merged", async ({ app, page }) => {
  const copy = "Plan (conflicted copy 2026-01-01)";
  app.prepare({ Plan: drawing(box("a", 0)), [copy]: drawing(box("a", 0), box("b", 200)), "Plan (1)": drawing(box("z", 0)) }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(copyBar(page)).toContainText(copy, { timeout: 10_000 });
  await page.setViewportSize({ width: 420, height: 700 });
  await copyBar(page).getByRole("button", { name: "Not now" }).click();
  await expect(copyBar(page)).toBeHidden();
  expect(ids(app)).toEqual(["a"]);

  await page.reload();
  await copyBar(page).getByRole("button", { name: "Merge" }).click();
  await expect.poll(() => ids(app)).toEqual(["a", "b"]);
  await expect(copyBar(page)).toBeHidden();
  expect(app.titles()).toEqual(["Plan (1).kladodraw", "Plan.kladodraw"]);
  await expect(status(page)).toHaveText("Saved", { timeout: 8000 });
});

test("a file that is cut off or gone is left alone until it is back", async ({ app, page }) => {
  app.prepare({ Plan: drawing(box("a", 0)) }, "Plan.kladodraw");
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  fs.writeFileSync(app.file("Plan"), `{"type":"klado`);
  await drawRectangle(page, 300, 150);
  await expect(page.getByRole("alert")).toContainText("Your latest changes are not saved.", { timeout: 10_000 });
  expect(fs.readFileSync(app.file("Plan"), "utf8")).toBe(`{"type":"klado`);
  fs.writeFileSync(app.file("Plan"), drawing(box("a", 0), box("b", 200)));
  await expect.poll(() => ids(app).length, { timeout: 10_000 }).toBe(3);
  await expect(page.getByRole("alert")).toBeHidden();
});

test("an image from one copy shows in the other, and both keep it", async ({ app, other, context, page }) => {
  const second = await context.newPage();
  await openBoth(app, other, page, second, drawing(box("a", 0), box("b", 400)));
  const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="100" height="80"><rect width="100" height="80" fill="#ff0000"/></svg>';
  const image = { ...rectangle("i", 200), type: "image", fileId: "red", status: "saved", scale: [1, 1], customData: { keepColors: true } };
  const file = { id: "red", mimeType: "image/svg+xml", created: 1, dataURL: `data:image/svg+xml;base64,${Buffer.from(svg).toString("base64")}` };
  const b = await middle(second, app, "b");
  const content = JSON.parse(fs.readFileSync(app.file("Plan"), "utf8"));
  // Both see the image arrive while one of them moves a shape.
  fs.writeFileSync(app.file("Plan"), JSON.stringify({ ...content, elements: [...content.elements, image], files: { red: file } }));
  await drag(second, b, 0, 100);
  await expect.poll(() => [find(app, "b").y, !!find(app, "i")], { timeout: 15_000 }).toEqual([100, true]);

  const area = (await canvas(page).boundingBox())!;
  const redAt = (target: Page) =>
    target.locator("canvas.static").evaluate((element, [x, y]) => {
      const drawn = element as HTMLCanvasElement;
      const scale = drawn.width / drawn.clientWidth;
      return [...drawn.getContext("2d")!.getImageData(x * scale, y * scale, 1, 1).data].slice(0, 3);
    }, [area.width / 2, area.height / 2]);
  await expect.poll(() => redAt(page), { timeout: 10_000 }).toEqual([255, 0, 0]);
  await expect.poll(() => redAt(second), { timeout: 10_000 }).toEqual([255, 0, 0]);
  const saved = JSON.parse(fs.readFileSync(app.file("Plan"), "utf8"));
  expect(saved.files.red.mimeType).toBe("image/svg+xml");
  expect(find(app, "i").customData).toEqual({ keepColors: true });
});

test("backups work in a narrow window", async ({ app, page }) => {
  app.prepare({ Plan: drawing(box("a", 0)) }, "Plan.kladodraw");
  await page.setViewportSize({ width: 380, height: 700 });
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await page.keyboard.press("ControlOrMeta+a");
  await page.keyboard.press("Delete");
  await expect.poll(() => ids(app)).toEqual([]);
  const openDialog = async () => {
    await page.getByTestId("main-menu-trigger").click();
    await page.getByText("Backups", { exact: true }).click();
  };
  await openDialog();
  await page.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => ids(app)).toEqual(["a"]);
  await expect(page.getByRole("dialog")).toBeHidden();
  await openDialog();
  await page.getByRole("listitem").filter({ hasText: "Before your changes" }).getByRole("button", { name: "Open as a copy" }).click();
  await expect.poll(() => app.titles()).toEqual(["Plan backup.kladodraw", "Plan.kladodraw"]);
  expect(ids(app, "Plan backup")).toEqual(["a"]);
});
