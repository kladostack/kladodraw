import { zip } from "../../e2e/zip";
import { asIconSet, pickFiles, readIcons } from "./icon-set";
import { cleanSvg } from "./svg";
import { listZip } from "./zip";
import type { SourceFile } from "./zip";

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="48" height="24"><rect width="48" height="24"/></svg>`;

const source = (path: string, content = SVG): SourceFile => ({
  path,
  size: content.length,
  read: async () => new TextEncoder().encode(content),
});

/** The Blob of the test environment has no streams, the one of Node.js has. */
const blob = async (data: Uint8Array) => {
  const { Blob } = await import("node:buffer");
  return new Blob([data]) as unknown as globalThis.Blob;
};

describe("choosing files", () => {
  it("keeps one file per icon, SVG first and then the largest", () => {
    const picked = pickFiles(
      [
        "Set/Storage/16/Big-Box_16.svg", "Set/Storage/64/Big-Box_64.svg", "Set/Storage/64/Big-Box_64@5x.png",
        "Set/Storage/PNG/Small_Box_32.png", "Set/Storage/PNG/Small_Box_48.png", "Set/Compute/Big-Box_64.svg",
        "__MACOSX/Set/Storage/64/._Big-Box_64.svg", "Set/.hidden.svg", "Set/readme.txt",
      ].map((path) => source(path)),
    );
    expect(picked.map(({ file, name, category }) => [file.path, name, category])).toEqual([
      ["Set/Storage/64/Big-Box_64.svg", "Big Box", "Storage"],
      ["Set/Storage/PNG/Small_Box_48.png", "Small Box", "Storage"],
      ["Set/Compute/Big-Box_64.svg", "Big Box", "Compute"],
    ]);
  });

  it("reads the size, and counts files that are damaged", async () => {
    const { icons, skipped } = await readIcons([source("b.svg"), source("a.svg", "<svg"), source("c.png", "no image")]);
    expect(skipped).toBe(2);
    expect(icons).toMatchObject([{ name: "b", category: "", width: 48, height: 24 }]);
    expect(atob(icons[0].dataURL.split(",")[1])).toBe(SVG);
  });
});

describe("cleaning SVG", () => {
  it("leaves a harmless file exactly as it is", () => {
    const text = `<?xml version="1.0"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="10px" height="10"><defs><path id="a"/></defs><use xlink:href="#a" fill="url(#b)"/></svg>`;
    expect(cleanSvg(text)).toEqual({ text, width: 10, height: 10 });
  });

  it.each([
    `<script>alert(1)</script>`,
    `<foreignObject><p xmlns="http://www.w3.org/1999/xhtml">x</p></foreignObject>`,
    `<rect onload="alert(1)"/>`,
    `<image href="https://example.com/a.png"/>`,
    `<image xlink:href="//example.com/a.png"/>`,
    `<a href="javascript:alert(1)"><rect/></a>`,
    `<style>@import "https://example.com/a.css";</style>`,
    `<style>rect { fill: url('https://example.com/a') }</style>`,
    `<rect style="fill:url(https://example.com/a)"/>`,
  ])("removes %s", (part) => {
    const text = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="1" height="1">${part}</svg>`;
    expect(cleanSvg(text)!.text).not.toMatch(/alert|example\.com|xhtml/);
  });

  it("takes a missing size from the view box", () => {
    const result = cleanSvg(`<svg xmlns="http://www.w3.org/2000/svg" width="100%" viewBox="0 0 30 60"/>`)!;
    expect(result).toMatchObject({ width: 30, height: 60 });
    expect(result.text).toContain(`width="30"`);
    expect(result.text).toContain(`height="60"`);
  });

  it("rejects what is not an SVG image", () => {
    expect(cleanSvg("<html/>")).toBeNull();
    expect(cleanSvg("plain text")).toBeNull();
  });
});

describe("reading a ZIP file", () => {
  it("lists and unpacks the files", async () => {
    const files = await listZip(await blob(zip({ "a/b.svg": SVG, "c.svg": SVG.repeat(500) })));
    expect(files.map(({ path }) => path)).toEqual(["a/b.svg", "c.svg"]);
    expect(new TextDecoder().decode(await files[1].read())).toBe(SVG.repeat(500));
  });

  it("stops when a file unpacks to more than it announced", async () => {
    const data = zip({ "a.svg": "x".repeat(100_000) });
    data.writeUInt32LE(10, data.length - 22 - 46 - 5 + 24);
    const [file] = await listZip(await blob(data));
    expect(file.size).toBe(10);
    await expect(file.read()).rejects.toThrow("cannot be read");
  });

  it("reports a damaged file", async () => {
    await expect(listZip(await blob(new Uint8Array(100)))).rejects.toThrow("cannot be read");
    const data = zip({ "a.svg": SVG });
    await expect(listZip(await blob(data.subarray(20)))).rejects.toThrow("cannot be read");
  });
});

it("ignores a saved set that it cannot read", () => {
  expect(asIconSet("a", null)).toBeNull();
  expect(asIconSet("a", { name: "A" })).toBeNull();
  expect(asIconSet("a", { name: "A", icons: [null, { dataURL: "https://example.com/a.png" }] })?.icons).toEqual([]);
});
