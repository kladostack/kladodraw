import fs from "node:fs";
import path from "node:path";
import { getDefaultAppState } from "@kladodraw/kladodraw/appState";
import { restore } from "@kladodraw/kladodraw";
import { EMPTY_DRAWING, importDrawing, parseDrawing, serializeDrawing } from "./drawing";
import { UnreadableDrawing } from "./unreadable";
import type { Scene } from "./drawing";
import { ORIGINAL_EXTENSIONS, toCurrentName } from "./compat/original-format";

const rectangle = { id: "a", type: "rectangle", x: 1, y: 2, width: 30, height: 40, version: 3, versionNonce: 5 };

const reopen = (content: string) => {
  const { data, unknown } = parseDrawing(content);
  const restored = restore(data as any, null, null);
  const scene = { ...restored, appState: { ...getDefaultAppState(), ...restored.appState } } as unknown as Scene;
  return JSON.parse(serializeDrawing(scene, unknown));
};

describe("drawing files", () => {
  it("keeps the shapes, and names the type and source", () => {
    const saved = reopen(JSON.stringify({ type: "kladodraw", version: 2, elements: [rectangle] }));
    expect(saved).toMatchObject({ type: "kladodraw", version: 2, elements: [{ id: "a", x: 1, y: 2, width: 30, height: 40 }] });
  });

  it("opens the empty drawing", () => {
    expect(reopen(EMPTY_DRAWING).elements).toEqual([]);
  });

  it("keeps everything that a newer version added", () => {
    const saved = reopen(
      JSON.stringify({
        type: "kladodraw",
        version: 9,
        later: { x: 1 },
        elements: [
          { ...rectangle, glow: 7 },
          { id: "b", type: "hologram", fileId: "f1" },
        ],
        appState: { viewBackgroundColor: "#abcdef", mood: "calm" },
        files: { f1: { id: "f1", dataURL: "data:," }, f2: { id: "f2", dataURL: "data:," } },
      }),
    );
    expect(saved).toMatchObject({
      version: 9,
      later: { x: 1 },
      appState: { viewBackgroundColor: "#abcdef", mood: "calm" },
    });
    expect(saved.elements).toMatchObject([{ id: "a", glow: 7 }, { id: "b", type: "hologram" }]);
    expect(Object.keys(saved.files)).toEqual(["f1"]);
  });

  it.each([
    "",
    "{",
    "null",
    "[]",
    `{"type":"other","elements":[]}`,
    `{"type":"kladodraw"}`,
    `{"type":"kladodraw","elements":{}}`,
    `{"type":"kladodraw","elements":[null]}`,
    `{"type":"kladodraw","elements":[],"files":[]}`,
  ])("reports %j as unreadable", (content) => {
    expect(() => parseDrawing(content)).toThrow(UnreadableDrawing);
  });
});

describe("importing files of the original project", () => {
  const original = ORIGINAL_EXTENSIONS[0].slice(1);
  const fixture = (name: string) => {
    const file = path.resolve(import.meta.dirname, "../packages/kladodraw/tests/fixtures", name);
    return new File([fs.readFileSync(file)], name, { type: name.endsWith("png") ? "image/png" : "image/svg+xml" });
  };

  it("knows its type", () => {
    expect(toCurrentName(original)).toBe("kladodraw");
  });

  it("opens a drawing, and keeps unknown fields", async () => {
    const content = JSON.stringify({ type: original, version: 2, later: 1, elements: [rectangle] });
    const file = new File([content], `a${ORIGINAL_EXTENSIONS[0]}`);
    file.text = async () => content; // missing in jsdom
    const imported = JSON.parse(await importDrawing(file));
    expect(imported).toEqual({ type: "kladodraw", version: 2, later: 1, elements: [rectangle] });
  });

  it.each(["smiley_embedded_v2.png", "test_embedded_v1.png"])("opens the drawing inside %s", async (name) => {
    const imported = JSON.parse(await importDrawing(fixture(name)));
    expect(imported.type).toBe("kladodraw");
    expect(imported.elements.length).toBeGreaterThan(0);
  });

  it("reports an image without a drawing", async () => {
    await expect(importDrawing(fixture("smiley.png"))).rejects.toThrow(UnreadableDrawing);
  });
});
