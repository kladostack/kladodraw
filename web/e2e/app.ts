import { spawn } from "node:child_process";
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, test as base } from "@playwright/test";
import type { BrowserContext, Page } from "@playwright/test";
import { binary } from "./build";

/** The app with its own settings and an empty folder for drawings. */
export class App {
  readonly home = fs.mkdtempSync(path.join(os.tmpdir(), "kladodraw-e2e-"));
  readonly folder: string;
  private process: ChildProcess | null = null;
  link = "";
  /** The address of a fake Google. Without it, Google Drive is not offered. */
  google = "";
  version = "";
  /** The address of a stand-in for GitHub. */
  updates = "";
  keychain = path.join(this.home, "keychain");

  /** Give it the folder of another copy to share it. */
  constructor(folder?: string) {
    this.folder = folder ?? path.join(this.home, "Drawings");
  }

  /** Runs without flags, as from the app icon, with a stand-in for the browser. */
  async startWithBrowser(program = binary) {
    const tools = path.join(this.home, "tools");
    const links = path.join(this.home, "links");
    fs.mkdirSync(tools, { recursive: true });
    fs.writeFileSync(links, "");
    for (const name of ["xdg-open", "open"]) {
      fs.writeFileSync(path.join(tools, name), `#!/bin/sh\necho "$1" >> "${links}"\n`, { mode: 0o755 });
    }
    const started = this.run([], program, { PATH: `${tools}:${process.env.PATH}` });
    const run = { output: "", exited: new Promise<void>((resolve) => started.once("exit", () => resolve())) };
    started.stdout!.on("data", (chunk) => (run.output += chunk));
    const opened = async () => {
      // A running copy of another build gets a few seconds to save and stop first.
      await expect.poll(() => fs.readFileSync(links, "utf8"), { timeout: 15_000 }).toContain("\n");
      return fs.readFileSync(links, "utf8").trim();
    };
    return { ...run, log: () => run.output, process: started, link: await opened() };
  }

  private run(flags: string[], program = binary, env: NodeJS.ProcessEnv = {}) {
    return spawn(program, flags, {
      env: {
        ...process.env,
        ...env,
        HOME: this.home,
        USERPROFILE: this.home,
        XDG_CONFIG_HOME: path.join(this.home, "config"),
        // In capitals. With two spellings on Windows, Node keeps the first one in sort order.
        APPDATA: path.join(this.home, "config"),
        KLADODRAW_TEST_GOOGLE: this.google,
        KLADODRAW_TEST_KEYCHAIN: this.keychain,
        KLADODRAW_TEST_VERSION: this.version,
        KLADODRAW_TEST_UPDATES: this.updates,
      },
      stdio: ["ignore", "pipe", "inherit"],
    });
  }

  async start() {
    fs.mkdirSync(path.join(this.home, "keychain"), { recursive: true });
    this.process = this.run(["--no-browser"]);
    let output = "";
    this.link = await new Promise((resolve, reject) => {
      this.process!.once("exit", () => reject(new Error("The app stopped.")));
      this.process!.stdout!.on("data", (chunk) => {
        output += chunk;
        const link = output.match(/http:\S+(?=\s)/);
        if (link) {
          resolve(link[0]);
        }
      });
    });
    return this.link;
  }

  async stop() {
    const running = this.process;
    this.process = null;
    if (running && running.exitCode === null) {
      const exited = new Promise((resolve) => running.once("exit", resolve));
      running.kill("SIGINT");
      await exited;
    }
  }

  file(title: string) {
    return path.join(this.folder, `${title}.kladodraw`);
  }

  shapes(title: string): { type: string; text?: string; [more: string]: any }[] {
    return JSON.parse(fs.readFileSync(this.file(title), "utf8")).elements;
  }

  titles() {
    return fs.readdirSync(this.folder).sort();
  }

  /** Starts with the folder already chosen. */
  prepare(drawings: Record<string, string> = {}, lastDrawing = "") {
    const config = process.platform === "darwin" ? "Library/Application Support" : "config";
    const settings = path.join(this.home, config, "kladodraw");
    fs.mkdirSync(settings, { recursive: true });
    fs.mkdirSync(this.folder, { recursive: true });
    fs.writeFileSync(path.join(settings, "config.json"), JSON.stringify({ folder: this.folder, lastDrawing }));
    for (const [title, content] of Object.entries(drawings)) {
      fs.writeFileSync(this.file(title), content);
    }
  }
}

/** Collects everything that would leave this machine, blocked or not. */
const watchNetwork = async (context: BrowserContext, foreign: string[]) => {
  context.on("request", (request) => {
    const url = new URL(request.url());
    if (!["data:", "blob:"].includes(url.protocol) && url.hostname !== "127.0.0.1") {
      foreign.push(request.url());
    }
  });
  await context.exposeBinding("reportViolation", (_source, violation: string) => foreign.push(violation));
  await context.addInitScript(() => {
    document.addEventListener("securitypolicyviolation", (event) =>
      (window as any).reportViolation(`${event.violatedDirective} blocked ${event.blockedURI}`),
    );
  });
};

const useApp = async (app: App, use: (app: App) => Promise<void>) => {
  await use(app);
  await app.stop();
  fs.rmSync(app.home, { recursive: true, force: true });
};

export const test = base.extend<{ app: App; other: App; localOnly: string[] }>({
  app: async ({}, use) => useApp(new App(), use),
  /** A second running copy on the same folder. */
  other: async ({ app }, use) => useApp(new App(app.folder), use),
  localOnly: [
    async ({ context }, use) => {
      const foreign: string[] = [];
      await watchNetwork(context, foreign);
      await use(foreign);
      expect(foreign, "requests that leave this machine").toEqual([]);
    },
    { auto: true },
  ],
});

export { expect };

export const canvas = (page: Page) => page.locator("canvas.interactive");
export const saved = (page: Page) => expect(page.getByRole("status").getByText("Saved", { exact: true })).toBeVisible();

export const drawRectangle = async (page: Page, x: number, y: number) => {
  await page.getByTestId("toolbar-rectangle").locator("..").click();
  await page.mouse.move(x, y);
  await page.mouse.down();
  await page.mouse.move(x + 60, y + 40, { steps: 4 });
  await page.mouse.move(x + 120, y + 80, { steps: 4 });
  await page.mouse.up();
};

export const rectangle = (id: string, x = 0) => ({
  id, type: "rectangle", x, y: 0, width: 100, height: 80, version: 1, versionNonce: 1, seed: 1,
});

interface Shape {
  id: string;
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  [more: string]: any;
}

export const shape = (type: string, id: string, x: number, y: number, width: number, height: number, more: object = {}): Shape => ({
  ...rectangle(id, x), type, y, width, height, strokeColor: "#1e1e1e", backgroundColor: "transparent", ...more,
});

/** From drawing coordinates to the page, for a drawing that was just opened. */
export const placesIn = async (page: Page, shapes: Shape[]) => {
  await expect(canvas(page)).toBeVisible();
  await page.waitForTimeout(500); // the editor centers the shapes after it loaded
  const box = (await canvas(page).boundingBox())!;
  const middle = (start: "x" | "y", size: "width" | "height") =>
    (Math.min(...shapes.map((item) => item[start])) + Math.max(...shapes.map((item) => item[start] + item[size]))) / 2;
  // They are centered in the window, and the panel buttons cover a part of it.
  const [left, top] = [page.viewportSize()!.width / 2 - middle("x", "width"), box.y + box.height / 2 - middle("y", "height")];
  return (x: number, y: number) => [left + x, top + y] as const;
};

/** Opens the menu of an object, and chooses an entry. */
export const chooseFromMenu = async (page: Page, [x, y]: readonly [number, number], entry: string) => {
  await page.mouse.click(x, y, { button: "right" });
  await page.locator(".context-menu").getByRole("button", { name: entry, exact: true }).click();
};

export const drawing = (...elements: object[]) => JSON.stringify({ type: "kladodraw", version: 2, elements });

/** The dialog takes the focus a moment after it appears, and needs it for Escape. */
export const closeHelp = async (page: Page) => {
  await expect(page.locator(".Modal__content")).toBeFocused();
  await page.keyboard.press("Escape");
  await expect(page.locator(".HelpDialog")).toHaveCount(0);
};
