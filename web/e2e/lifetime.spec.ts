import fs from "node:fs";
import path from "node:path";
import type { ChildProcess } from "node:child_process";
import { binary } from "./build";
import { drawing, drawRectangle, expect, test } from "./app";

test.skip(process.platform === "win32", "the stand-in for the browser is a shell script");

const isRunning = (app: ChildProcess) => app.exitCode === null && app.signalCode === null;
/** Longer than the time that the app waits for a reload. */
const LATER = 7000;

const runningFile = (home: string) => {
  const config = process.platform === "darwin" ? "Library/Application Support" : "config";
  return path.join(home, config, "kladodraw", "running.json");
};

test("the app stops after its last tab, and the drawing is saved", async ({ app, context }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  const started = await app.startWithBrowser();
  const [first, second] = [await context.newPage(), await context.newPage()];
  await first.goto(started.link);
  await second.goto(started.link);
  await expect(first.getByTitle("Show all drawings")).toContainText("Plan");
  await expect(second.getByTitle("Show all drawings")).toContainText("Plan");
  expect(JSON.parse(fs.readFileSync(runningFile(app.home), "utf8"))).toEqual({ port: Number(new URL(started.link).port) });
  // the app icon sends the output to a log
  expect(started.log()).toContain("Kladodraw is running");
  expect(started.log()).not.toContain("token");

  await second.close({ runBeforeUnload: true });
  await first.reload();
  await first.waitForTimeout(LATER);
  expect(isRunning(started.process)).toBe(true);

  await drawRectangle(first, 400, 250);
  await expect.poll(() => app.shapes("Plan").length).toBe(1);
  await first.close({ runBeforeUnload: true });
  await started.exited;
  expect(started.process.exitCode).toBe(0);
  expect(app.shapes("Plan")).toHaveLength(1);
  expect(fs.existsSync(runningFile(app.home))).toBe(false);
});

test("a second start opens the running copy", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  // left by a copy that could not clean up
  fs.writeFileSync(runningFile(app.home), '{"port":1}');
  const first = await app.startWithBrowser();
  try {
    const second = await app.startWithBrowser();
    await second.exited;
    expect(second.link).toBe(first.link);
    expect(second.log()).toContain("already running");
    expect(second.log()).not.toContain("token");
    await page.goto(second.link);
    await expect(page.getByTitle("Show all drawings")).toContainText("Plan");
  } finally {
    first.process.kill("SIGINT");
    await first.exited;
  }
});

test("without a browser of its own, the app runs until it is stopped", async ({ app, page }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  const link = await app.start();
  await page.goto(link);
  await expect(page.getByTitle("Show all drawings")).toContainText("Plan");
  await page.goto("about:blank");
  await page.waitForTimeout(LATER);
  await page.goto(link);
  await expect(page.getByTitle("Show all drawings")).toContainText("Plan");
});

test("a new version takes over, after the old one has saved", async ({ app, context }) => {
  app.prepare({ Plan: drawing() }, "Plan.kladodraw");
  const old = await app.startWithBrowser();
  const page = await context.newPage();
  await page.goto(old.link);
  await expect(page.getByTitle("Show all drawings")).toContainText("Plan");
  await drawRectangle(page, 400, 250);

  const update = path.join(app.home, "update");
  fs.copyFileSync(binary, update);
  fs.appendFileSync(update, "another build");
  const next = await app.startWithBrowser(update);
  try {
    await old.exited;
    expect(next.link).not.toBe(old.link);
    expect(app.shapes("Plan")).toHaveLength(1);
    await expect(page.getByRole("alert")).toContainText("You can close this tab");
    await page.goto(next.link);
    await expect(page.getByTitle("Show all drawings")).toContainText("Plan");
  } finally {
    next.process.kill("SIGINT");
    await next.exited;
  }
});
