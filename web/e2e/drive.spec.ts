import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import type { Page } from "@playwright/test";
import { App, canvas, chooseFromMenu, drawing, drawRectangle, expect, placesIn, rectangle, shape, test as base } from "./app";
import { fakeGoogle } from "./build";

/** Drives the fake Google. See internal/google/fake/server. */
class Google {
  private process: ChildProcess | null = null;
  address = "";

  async start() {
    this.process = spawn(fakeGoogle, { stdio: ["ignore", "pipe", "ignore"] });
    this.address = await new Promise((resolve) =>
      this.process!.stdout!.once("data", (chunk) => resolve(String(chunk).trim())),
    );
  }

  stop() {
    this.process?.kill();
  }

  async do(action: string, ...values: string[]) {
    const response = await fetch(`${this.address}/control/${action}`, { method: "POST", body: JSON.stringify(values) });
    return (await response.json()) as string;
  }

  async shapes(id: string) {
    return (JSON.parse(await this.do("content", id)).elements as { id: string; isDeleted?: boolean }[]).filter(
      ({ isDeleted }) => !isDeleted,
    );
  }

  /** A drawing of the second person, shared with the first one. */
  async share(content: string, canEdit = true) {
    const id = await this.do("put", "second", "Plan.kladodraw", content);
    await this.do("share", id, "first", String(canEdit));
    return id;
  }
}

const test = base.extend<{ google: Google; friend: App }>({
  google: async ({}, use) => {
    const google = new Google();
    await google.start();
    await use(google);
    google.stop();
  },
  friend: async ({}, use) => {
    const friend = new App();
    await use(friend);
    await friend.stop();
    fs.rmSync(friend.home, { recursive: true, force: true });
  },
});

test.setTimeout(60_000);

const box = (id: string, x: number) => ({ ...rectangle(id, x), backgroundColor: "#a5d8ff" });
const label = (page: Page) => page.getByTitle("Show all drawings").getByRole("status");
const drawings = (page: Page) => page.getByRole("dialog", { name: "Drawings in Google Drive" });

const switchTo = (page: Page, storage: "This computer" | "Google Drive") =>
  page.getByRole("radio", { name: storage }).click();

const signIn = async (page: Page) => {
  await switchTo(page, "Google Drive");
  await page.getByRole("button", { name: "Sign in with Google" }).click();
};

const connect = async (page: Page, app: App, google: Google, account = "first") => {
  app.google = google.address;
  await google.do("account", account);
  await page.goto(await app.start());
  await signIn(page);
  await expect(drawings(page)).toContainText(`Signed in as ${account}@example.com`);
};

const pick = async (page: Page, google: Google, id: string, account = "first") => {
  await google.do("account", account);
  await google.do("pick", id);
  await drawings(page).getByRole("button", { name: "Open from Google Drive" }).click();
  await expect(page.getByRole("dialog")).toHaveCount(0);
  await expect(canvas(page)).toBeVisible();
};

test("connect, draw, restart, and continue", async ({ app, google, page, context }) => {
  await connect(page, app, google);
  const tab = context.pages().find((other) => other !== page)!;
  await expect(tab.getByText("Google Drive is connected.")).toBeVisible();
  expect(tab.url()).not.toContain("code");

  await drawings(page).getByRole("button", { name: "New drawing" }).click();
  await expect(canvas(page)).toBeVisible();
  await drawRectangle(page, 300, 300);
  await expect.poll(() => google.do("find", "Untitled.kladodraw")).not.toBe("");
  const id = await google.do("find", "Untitled.kladodraw");
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 15_000 }).toBe(1);
  await expect(label(page)).toHaveText("Saved");

  await app.stop();
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await expect(page).toHaveTitle("Untitled - Kladodraw");
});

test("two people change one drawing, and both sets of changes remain", async ({ app, friend, google, page, context }) => {
  const id = await google.share(drawing(box("a", 0), box("b", 200)));
  await connect(page, app, google);
  await pick(page, google, id);
  const second = await context.newPage();
  await connect(second, friend, google, "second");
  await pick(second, google, id, "second");

  await Promise.all([drawRectangle(page, 300, 150), drawRectangle(second, 700, 520)]);
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 40_000 }).toBe(4);
  await expect(label(page)).toHaveText("Saved", { timeout: 15_000 });
  await expect(label(second)).toHaveText("Saved", { timeout: 15_000 });
  expect(await google.shapes(id)).toHaveLength(4);
});

test("offline changes survive a restart and are merged", async ({ app, google, page }) => {
  const id = await google.share(drawing(box("a", 0), box("b", 200)));
  await connect(page, app, google);
  await pick(page, google, id);

  await google.do("offline", "true");
  await drawRectangle(page, 300, 150);
  await expect(label(page)).toHaveText("Offline. Saved on this computer", { timeout: 15_000 });
  await app.stop();
  // Meanwhile the other person deletes a shape and adds one.
  await google.do("save", id, drawing(box("a", 0), box("c", 400)));

  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await expect(label(page)).toHaveText("Offline. Saved on this computer", { timeout: 15_000 });
  await google.do("offline", "false");
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 40_000 }).toBe(3);
  const ids = (await google.shapes(id)).map((shape) => shape.id);
  expect(ids).toEqual(expect.arrayContaining(["a", "c"]));
  expect(ids).not.toContain("b");
  await expect(label(page)).toHaveText("Saved", { timeout: 15_000 });
});

test("a revoked sign-in keeps the changes until the user signs in again", async ({ app, google, page }) => {
  const id = await google.share(drawing(box("a", 0)));
  await connect(page, app, google);
  await pick(page, google, id);
  await google.do("revoke");
  await drawRectangle(page, 300, 150);
  const notice = page.getByRole("status", { name: "Storage" });
  await expect(notice).toContainText("sign in again", { timeout: 15_000 });
  expect(await google.shapes(id)).toHaveLength(1);

  // Another account is refused.
  await google.do("account", "second");
  await notice.getByRole("button", { name: "Sign in again" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign in again" });
  await expect(dialog.getByRole("alert")).toContainText("another Google account");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();

  await google.do("account", "first");
  await notice.getByRole("button", { name: "Sign in again" }).click();
  await expect(notice).toBeHidden({ timeout: 15_000 });
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 15_000 }).toBe(2);
});

test("a drawing that may only be viewed cannot be changed", async ({ app, google, page }) => {
  const id = await google.share(drawing(box("a", 0)), false);
  await connect(page, app, google);
  await pick(page, google, id);
  await expect(label(page)).toHaveText("View only");
  await expect(page.getByTestId("toolbar-rectangle")).toHaveCount(0);
  await page.getByTestId("main-menu-trigger").click();
  await expect(page.getByText("Backups", { exact: true })).toHaveCount(0);
  await page.getByText("Save a copy", { exact: true }).click();
  await expect(page).toHaveTitle("Plan copy - Kladodraw");
  await expect(label(page)).not.toHaveText("View only");
});

test("signing out warns about changes that are only here", async ({ app, google, page }) => {
  const id = await google.share(drawing(box("a", 0)));
  await connect(page, app, google);
  await pick(page, google, id);
  await google.do("offline", "true");
  await drawRectangle(page, 300, 150);
  await expect(label(page)).toHaveText("Offline. Saved on this computer", { timeout: 15_000 });
  await label(page).click();
  await expect(drawings(page).getByText("Not uploaded yet")).toBeVisible();
  await drawings(page).getByRole("button", { name: "Sign out" }).click();
  const dialog = page.getByRole("dialog", { name: "Sign out of Google Drive" });
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await expect(dialog.getByRole("alert")).toContainText("Some changes are not in Google Drive yet.");
  // The keyboard still belongs to the dialog, and not to the canvas behind it.
  await page.keyboard.press("Escape");
  await expect(dialog).toBeHidden();
  await label(page).click();
  await drawings(page).getByRole("button", { name: "Sign out" }).click();
  await dialog.getByRole("button", { name: "Sign out" }).click();
  await dialog.getByRole("button", { name: "Sign out anyway" }).click();
  await expect(page.getByRole("dialog", { name: "Choose a folder for your drawings" })).toBeVisible();
  expect(fs.readdirSync(app.keychain)).toEqual([]);

  // The same account brings the changes back.
  await google.do("offline", "false");
  await signIn(page);
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 15_000 }).toBe(2);
});

test("a refused access and a missing keychain are explained", async ({ app, google, page }) => {
  app.google = google.address;
  app.keychain = "";
  await google.do("denied", "true");
  await page.goto(await app.start());
  await signIn(page);
  const dialog = page.getByRole("dialog", { name: "Sign in to Google Drive" });
  await expect(dialog.getByRole("alert")).toContainText("the access was not allowed");
  await dialog.getByRole("button", { name: "Close", exact: true }).last().click();
  await google.do("denied", "false");
  await signIn(page);
  await expect(drawings(page)).toContainText("has no keychain");
});

test("a folder and Google Drive with the same name stay apart", async ({ app, google, page }) => {
  app.prepare({ Plan: drawing(box("folder", 0)) }, "Plan.kladodraw");
  const id = await google.share(drawing(box("drive", 0)));
  app.google = google.address;
  await page.goto(await app.start());
  await expect(canvas(page)).toBeVisible();
  await signIn(page);
  await expect(drawings(page)).toContainText("Signed in as");
  await pick(page, google, id);
  await page.waitForTimeout(3000);
  await switchTo(page, "This computer");
  const folder = page.getByRole("dialog", { name: "Drawings on this computer" });
  await expect(folder).not.toContainText("example.com");
  await folder.getByRole("button", { name: /^Plan/ }).click();
  await page.waitForTimeout(3000);
  expect(app.shapes("Plan")).toHaveLength(1);
  expect((app.shapes("Plan") as { id?: string }[])[0].id).toBe("folder");
  expect((await google.shapes(id)).map((shape) => shape.id)).toEqual(["drive"]);
  expect(fs.existsSync(path.join(app.home, "keychain"))).toBe(true);
});

test("a narrow window shows the status and every button", async ({ app, google, page }) => {
  await page.setViewportSize({ width: 390, height: 760 });
  const id = await google.share(drawing(box("a", 0)));
  await connect(page, app, google);
  await pick(page, google, id);
  await expect(label(page)).toHaveText("Saved", { timeout: 15_000 });
  await google.do("offline", "true");
  // A trial click fails when something else covers the button.
  await label(page).click({ trial: true });
  await label(page).click();
  for (const name of ["Open from Google Drive", "Sign out"]) {
    const button = drawings(page).getByRole("button", { name });
    await expect(button).toBeInViewport({ ratio: 1 });
    await button.click({ trial: true });
  }
  await page.keyboard.press("Escape");
  await page.getByRole("radio", { name: "This computer" }).click({ trial: true });
});

test("a sign-in that is over matters only for Google Drive", async ({ app, google, page }) => {
  app.prepare({ Plan: drawing(box("folder", 0)) }, "Plan.kladodraw");
  app.google = google.address;
  app.keychain = ""; // so that the sign-in ends with the app
  await google.do("account", "first");
  await page.goto(await app.start());
  await signIn(page);
  await drawings(page).getByRole("button", { name: "New drawing" }).click();
  await expect(canvas(page)).toBeVisible();
  await app.stop();

  await page.goto(await app.start());
  const notice = page.getByRole("status", { name: "Storage" });
  await expect(notice).toContainText("sign in again", { timeout: 15_000 });
  await label(page).click();
  await expect(drawings(page)).toContainText("Not signed in");
  await expect(drawings(page)).not.toContainText("Signed in as");
  await page.keyboard.press("Escape");

  // The folder knows nothing about Google.
  await switchTo(page, "This computer");
  await page.getByRole("dialog", { name: "Drawings on this computer" }).getByRole("button", { name: /^Plan/ }).click();
  await expect(canvas(page)).toBeVisible();
  await page.waitForTimeout(3000); // longer than the time between two checks
  await expect(notice).toHaveCount(0);

  // Cancelling stays here, and another account can take over.
  await switchTo(page, "Google Drive");
  const dialog = page.getByRole("dialog", { name: "Use Google Drive" });
  await expect(dialog).toContainText("first@example.com");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page.getByRole("radio", { name: "This computer" })).toBeChecked();
  await switchTo(page, "Google Drive");
  await dialog.getByRole("button", { name: "Use another account" }).click();
  const signOut = page.getByRole("dialog", { name: "Sign out of Google Drive" });
  await signOut.getByRole("button", { name: "Sign out" }).click();
  await signOut.getByRole("button", { name: "Sign out anyway" }).or(dialog).first().waitFor();
  if (await signOut.isVisible()) {
    await signOut.getByRole("button", { name: "Sign out anyway" }).click();
  }
  await google.do("account", "second");
  await dialog.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(drawings(page)).toContainText("Signed in as second@example.com");
});

test("links lead from this computer to Google Drive and back", async ({ app, google, page }) => {
  const shapes = [shape("rectangle", "box", 0, 0, 240, 120)];
  app.prepare({ Plan: drawing(...shapes) }, "Plan.kladodraw");
  app.google = google.address;
  await google.do("account", "first");
  await page.goto(await app.start());
  const at = await placesIn(page, shapes);
  const dialog = page.locator("dialog"); // the engine has other elements with this role
  const back = page.getByRole("button", { name: /^Back to/ });
  const inUse = (storage: string) => expect(page.getByRole("radio", { name: storage })).toBeChecked();

  // The sign-in starts from the dialog, and the open drawing stays.
  await chooseFromMenu(page, at(30, 20), "Create and link a new drawing");
  await dialog.getByRole("radio", { name: "Google Drive" }).click();
  await expect(dialog).toContainText("Sign in to Google Drive to link to a drawing there.");
  await dialog.getByRole("button", { name: "Sign in with Google" }).click();
  await dialog.getByRole("textbox", { name: "Name" }).fill("Cloud");
  await dialog.getByRole("button", { name: "Create and link" }).click();
  await expect(dialog).toHaveCount(0);
  await inUse("This computer");
  await expect.poll(() => (app.shapes("Plan")[0] as any).customData?.linkedDrawing).toEqual({ name: "Cloud.kladodraw", storage: "drive" });
  expect(app.titles()).toEqual(["Plan.kladodraw"]);
  await page.mouse.move(...at(30, 20));
  await expect(page.getByRole("tooltip")).toHaveText("Cloud in Google Drive");

  const open = () => chooseFromMenu(page, at(30, 20), "Open linked drawing");
  await open();
  await expect(page).toHaveTitle("Cloud - Kladodraw");
  await inUse("Google Drive");
  await drawRectangle(page, 500, 300);
  await back.click(); // the change is saved on the way
  await expect(page).toHaveTitle("Plan - Kladodraw");
  await inUse("This computer");
  // Google gets the file a moment later, and its content after that.
  await expect.poll(() => google.do("find", "Cloud.kladodraw")).not.toBe("");
  const id = await google.do("find", "Cloud.kladodraw");
  await expect.poll(async () => (await google.shapes(id).catch(() => [])).length, { timeout: 15_000 }).toBe(1);
  expect(app.shapes("Plan").map((item) => item.id)).toContain("box");

  // A sign-in that ended blocks nothing, and the link opens after a new one.
  await google.do("revoke");
  await expect(async () => {
    await page.keyboard.press("Escape");
    await chooseFromMenu(page, at(30, 20), "Link to another drawing");
    await expect(dialog).toContainText("Sign in to Google Drive to link", { timeout: 1000 });
  }).toPass({ timeout: 20_000 });
  await page.keyboard.press("Escape");
  await open();
  await expect(dialog).toContainText("Your open drawing stays as it is.");
  await dialog.getByRole("button", { name: "Cancel" }).click();
  await expect(page).toHaveTitle("Plan - Kladodraw");
  await inUse("This computer");
  await open();
  await dialog.getByRole("button", { name: "Sign in with Google" }).click();
  await expect(page).toHaveTitle("Cloud - Kladodraw", { timeout: 15_000 });
  await back.click();
  await expect(page).toHaveTitle("Plan - Kladodraw");

  await google.do("trash", id, "true");
  await expect(async () => {
    await open();
    await expect(dialog).toContainText("was not found in Google Drive", { timeout: 2000 });
  }).toPass({ timeout: 15_000 });
  await expect(page).toHaveTitle("Plan - Kladodraw");
});

test("a drawing that may only be viewed can follow links, and change none", async ({ app, google, page }) => {
  const linked = shape("rectangle", "box", 0, 0, 240, 120, { customData: { linkedDrawing: { name: "Here.kladodraw", storage: "folder" } } });
  app.prepare({ Here: drawing(rectangle("here")) });
  const id = await google.share(drawing(linked, shape("ellipse", "dot", 90, 30, 50, 50)), false);
  await connect(page, app, google);
  await pick(page, google, id);
  const at = await placesIn(page, [linked]);
  await page.mouse.click(...at(30, 20), { button: "right" });
  const menu = page.locator(".context-menu");
  await expect(menu.getByRole("button", { name: "Open linked drawing" })).toBeVisible();
  for (const entry of ["Remove drawing link", "Link to another drawing", "Convert to a custom icon"]) {
    await expect(menu.getByRole("button", { name: entry })).toHaveCount(0);
  }
  await menu.getByRole("button", { name: "Open linked drawing" }).click();
  await expect(page).toHaveTitle("Here - Kladodraw");
});

test("an icon made from shapes is uploaded with its picture", async ({ app, google, page }) => {
  const shapes = [shape("rectangle", "box", 0, 0, 200, 200), shape("ellipse", "dot", 50, 50, 50, 50)];
  const id = await google.share(drawing(...shapes));
  await connect(page, app, google);
  await pick(page, google, id);
  const at = await placesIn(page, shapes);
  await page.mouse.click(...at(-100, -50));
  await page.keyboard.press("ControlOrMeta+a");
  await chooseFromMenu(page, at(100, 20), "Convert to a custom icon");
  await page.locator("dialog").getByRole("textbox", { name: "Name" }).fill("Box");
  await page.keyboard.press("Enter");
  await expect.poll(async () => (await google.shapes(id)).length, { timeout: 20_000 }).toBe(1);
  await page.getByTestId("color-top-pick-#ffec99").click();
  await expect.poll(async () => {
    const { elements, files } = JSON.parse(await google.do("content", id));
    const icon = elements.find(({ type }: { type: string }) => type === "image");
    return Buffer.from(files[icon.fileId].dataURL.split(",")[1], "base64").toString().includes("#ffec99");
  }, { timeout: 20_000 }).toBe(true);
});
