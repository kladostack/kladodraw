import { serializeAsJSON } from "@kladodraw/kladodraw";
import { getAutoCurvePoints } from "@kladodraw/kladodraw/element/autoCurve";
import { getGlobalFixedPointForBindableElement } from "@kladodraw/kladodraw/element/binding";
import { mergeDrawings } from "./merge";
import type { Merged } from "./merge";
import { SaveLog } from "./save-log";
import { readSide } from "./side";

type Shape = Record<string, any> & { id: string };

let nonce = 100;
const shape = (id: string, x = 0, more: object = {}): Shape => ({
  id, type: "rectangle", x, y: 0, width: 100, height: 100, angle: 0, version: 1, versionNonce: nonce++, seed: 1,
  updated: 1, index: `a${id.charCodeAt(0) % 10}`, boundElements: [], groupIds: [], ...more,
});
/** From the right edge of one box to the left edge of the other. */
const line = (id: string, from: string, to: string, more: object = {}): Shape =>
  shape(id, 100, {
    type: "arrow", y: 50, width: 200, height: 0, points: [[0, 0], [200, 0]], attachToShapes: true,
    startBinding: { elementId: from, focus: 0, gap: 1, fixedPoint: [1, 0.5] },
    endBinding: { elementId: to, focus: 0, gap: 1, fixedPoint: [0, 0.5] },
    ...more,
  });
const label = (id: string, containerId: string, more: object = {}) =>
  shape(id, 30, { type: "text", y: 40, width: 40, height: 20, text: "Hi", originalText: "Hi", fontSize: 16, fontFamily: 5, lineHeight: 1.25, containerId, ...more });

const edit = (drawing: Shape[], id: string, change: object) =>
  drawing.map((item) => (item.id === id ? { ...item, ...change, version: item.version + 1, versionNonce: nonce++, updated: item.updated + 1 } : item));
const remove = (drawing: Shape[], ...ids: string[]) => drawing.filter(({ id }) => !ids.includes(id));

const side = (elements: Shape[], more: object = {}) =>
  readSide(JSON.stringify({ type: "kladodraw", version: 2, elements: elements.map((item) => structuredClone(item)), ...more }));
const merge = (base: Shape[] | null, mine: Shape[], theirs: Shape[]) =>
  mergeDrawings(base && side(base), side(mine), side(theirs));

const live = ({ drawing }: Merged) => drawing.elements.filter(({ isDeleted }) => !isDeleted);
const ids = (merged: Merged) => live(merged).map(({ id }) => id).sort();
const get = (merged: Merged, id: string) => live(merged).find((item) => item.id === id) as any;

const expectAttached = (merged: Merged, id: string) => {
  const arrow = get(merged, id);
  const last = arrow.points.at(-1);
  for (const [binding, x, y] of [
    [arrow.startBinding, arrow.x, arrow.y],
    [arrow.endBinding, arrow.x + last[0], arrow.y + last[1]],
  ]) {
    const target = get(merged, binding.elementId);
    const spot = getGlobalFixedPointForBindableElement(binding.fixedPoint, target);
    expect(x).toBeCloseTo(spot[0], 1);
    expect(y).toBeCloseTo(spot[1], 1);
    expect(target.boundElements.map((item: Shape) => item.id)).toContain(id);
  }
};

describe("merge", () => {
  const base = [shape("a"), shape("b", 300), shape("c", 600)];

  it("keeps shapes from both sides", () => {
    const merged = merge(base, [...base, shape("d")], [...base, shape("e")]);
    expect(ids(merged)).toEqual(["a", "b", "c", "d", "e"]);
    expect(merged).toMatchObject({ conflicts: 0, differsFromMine: true, differsFromTheirs: true });
  });

  it("has nothing to do for equal versions", () => {
    expect(merge(base, base, base)).toMatchObject({ conflicts: 0, differsFromMine: false, differsFromTheirs: false });
  });

  it("has nothing to save when only the other side changed", () => {
    const merged = merge(base, base, edit(base, "a", { x: 50 }));
    expect(merged).toMatchObject({ conflicts: 0, differsFromMine: true, differsFromTheirs: false });
    expect(get(merged, "a").x).toBe(50);
  });

  it("leaves a deleted shape deleted, whoever deleted it", () => {
    expect(ids(merge(base, remove(base, "a"), base))).toEqual(["b", "c"]);
    expect(ids(merge(base, base, remove(base, "a")))).toEqual(["b", "c"]);
    expect(ids(merge(base, remove(base, "a"), remove(base, "b")))).toEqual(["c"]);
  });

  it("keeps a deleted shape that the other side edited", () => {
    const edited = edit(base, "a", { strokeColor: "#ff0000" });
    for (const merged of [merge(base, remove(base, "a"), edited), merge(base, edited, remove(base, "a"))]) {
      expect(get(merged, "a").strokeColor).toBe("#ff0000");
      expect(merged.conflicts).toBe(1);
    }
  });

  it("keeps mine when both sides changed one shape", () => {
    const merged = merge(base, edit(base, "a", { x: 10 }), edit(base, "a", { x: 20 }));
    expect(get(merged, "a").x).toBe(10);
    expect(merged.conflicts).toBe(1);
  });

  it("brings a label back together with its shape", () => {
    const labelled = [shape("a", 0, { boundElements: [{ id: "t", type: "text" }] }), label("t", "a")];
    const merged = merge(labelled, [], edit(labelled, "a", { strokeColor: "#ff0000" }));
    expect(ids(merged)).toEqual(["a", "t"]);
    const other = merge(labelled, edit(labelled, "t", { text: "New", originalText: "New" }), []);
    expect(ids(other)).toEqual(["a", "t"]);
    expect(get(other, "t").containerId).toBe("a");
  });

  it("moves a label that was edited on one side with its shape", () => {
    const labelled = [shape("a", 0, { boundElements: [{ id: "t", type: "text" }] }), label("t", "a")];
    const moved = edit(edit(labelled, "a", { x: 500 }), "t", { x: 530 });
    const typed = edit(labelled, "t", { text: "Hello", originalText: "Hello", width: 60, x: 20 });
    for (const merged of [merge(labelled, moved, typed), merge(labelled, typed, moved)]) {
      const text = get(merged, "t");
      expect(text.originalText).toBe("Hello");
      expect(text.x).toBeGreaterThan(500);
      expect(text.x + text.width).toBeLessThan(600);
      expect(merged.conflicts).toBe(0);
    }
  });

  it("keeps the newest version of each shape without a common base", () => {
    const merged = merge(null, [shape("a", 1, { updated: 5 }), shape("b", 1)], [shape("a", 2), shape("b", 2, { updated: 5 }), shape("c")]);
    expect([get(merged, "a").x, get(merged, "b").x]).toEqual([1, 2]);
    expect(ids(merged)).toEqual(["a", "b", "c"]);
    expect(merged.conflicts).toBe(2);
  });
});

describe("attached lines", () => {
  const link = [{ id: "l", type: "arrow" }];
  const base = [shape("a", 0, { boundElements: link }), shape("b", 300, { boundElements: link }), line("l", "a", "b")];
  /** What the canvas does when a shape is moved. */
  const moved = edit(edit(base, "b", { x: 400, y: 80 }), "l", { width: 300, height: 80, points: [[0, 0], [300, 80]] });

  it.each([
    ["color", { strokeColor: "#ff0000" }],
    ["custom data", { customData: { note: "mine" } }],
  ])("stay attached when one side moves the shape and the other changes the %s", (_name, change) => {
    const changed = edit(base, "l", change);
    for (const merged of [merge(base, moved, changed), merge(base, changed, moved)]) {
      expect(merged.conflicts).toBe(0);
      expect(get(merged, "l")).toMatchObject({ ...change, attachToShapes: true });
      expect(get(merged, "b").x).toBe(400);
      expectAttached(merged, "l");
    }
  });

  it("follow both shapes when each side moved one", () => {
    const left = edit(edit(base, "a", { x: -200 }), "l", { x: -100, width: 400, points: [[0, 0], [400, 0]] });
    const merged = merge(base, left, moved);
    expect(merged.conflicts).toBe(0);
    expect([get(merged, "a").x, get(merged, "b").x]).toEqual([-200, 400]);
    expectAttached(merged, "l");
  });

  it("follow when the line was attached to another place meanwhile", () => {
    const again = edit(base, "l", {
      points: [[0, 0], [250, -50]], width: 250, height: 50,
      endBinding: { elementId: "b", focus: 0, gap: 1, fixedPoint: [0.5, 0] },
    });
    const merged = merge(base, moved, again);
    expect(get(merged, "l").endBinding.fixedPoint).toEqual([0.5, 0]);
    expectAttached(merged, "l");
  });

  it("follow when a line was added while the shape was moved", () => {
    const boxes = [shape("a"), shape("b", 300)];
    const merged = merge(boxes, edit(boxes, "b", { x: 700 }), base);
    expect(merged.conflicts).toBe(0);
    expectAttached(merged, "l");
  });

  it("keep elbow arrows whole", () => {
    const elbow = base.map((item) => (item.id === "l" ? { ...item, elbowed: true, fixedSegments: null, startIsSpecial: null, endIsSpecial: null } : item));
    const boxMoved = edit(edit(elbow, "b", { x: 400, y: 80 }), "l", { width: 300, height: 80, points: [[0, 0], [150, 0], [150, 80], [300, 80]] });
    const merged = merge(elbow, edit(elbow, "l", { strokeColor: "#ff0000" }), boxMoved);
    expect(merged.conflicts).toBe(0);
    expect(get(merged, "l").strokeColor).toBe("#ff0000");
    expectAttached(merged, "l");
    const { points } = get(merged, "l");
    points.slice(1).forEach((point: number[], index: number) => {
      expect(Math.min(Math.abs(point[0] - points[index][0]), Math.abs(point[1] - points[index][1]))).toBeCloseTo(0, 3);
    });
  });

  it("let go of a shape that stays deleted", () => {
    const deleted = edit(remove(base, "b"), "l", { endBinding: null });
    const merged = merge(base, deleted, edit(base, "l", { strokeColor: "#ff0000" }));
    expect(ids(merged)).toEqual(["a", "l"]);
    expect(get(merged, "l")).toMatchObject({ endBinding: null, strokeColor: "#ff0000" });
    expect(merged.conflicts).toBe(0);
  });

  it("stay attached to a deleted shape that came back", () => {
    const deleted = edit(remove(base, "b"), "l", { endBinding: null });
    for (const merged of [merge(base, deleted, moved), merge(base, moved, deleted), merge(base, deleted, edit(base, "b", { opacity: 50 }))]) {
      expect(ids(merged)).toEqual(["a", "b", "l"]);
      expectAttached(merged, "l");
    }
  });
});

describe("images and what is not known", () => {
  const image = (id: string) => shape(id, 0, { type: "image", fileId: `file-${id}`, status: "saved", scale: [1, 1], customData: { keepColors: true } });
  const file = (id: string) => ({ [`file-${id}`]: { id: `file-${id}`, mimeType: "image/svg+xml", dataURL: "data:image/svg+xml;base64,PHN2Zy8+", created: 1 } });

  it("keeps the images of both sides, and all they need", () => {
    const merged = mergeDrawings(side([]), side([image("a")], { files: file("a") }), side([image("b")], { files: file("b") }));
    expect(Object.keys(merged.drawing.files).sort()).toEqual(["file-a", "file-b"]);
    expect(get(merged, "b").customData).toEqual({ keepColors: true });
    const saved = JSON.parse(serializeAsJSON(merged.drawing.elements, {}, merged.drawing.files, "local"));
    expect(Object.keys(saved.files)).toHaveLength(2);
  });

  it("merges fields and shapes from a newer version", () => {
    const base = side([], { future: 1, elements: [{ id: "x", type: "hologram", v: 1 }] });
    const mine = side([], { future: 1, elements: [{ id: "x", type: "hologram", v: 1 }, { id: "y", type: "hologram" }] });
    const theirs = side([], { future: 2, elements: [{ id: "x", type: "hologram", v: 2 }] });
    const { unknown } = mergeDrawings(base, mine, theirs).drawing;
    expect(unknown.document.future).toBe(2);
    expect(unknown.elements).toEqual([{ id: "x", type: "hologram", v: 2 }, { id: "y", type: "hologram" }]);
  });

  it("merges the background", () => {
    const color = (viewBackgroundColor: string) => side([], { appState: { viewBackgroundColor } });
    expect(mergeDrawings(color("#fff"), color("#fff"), color("#eee")).drawing.settings.viewBackgroundColor).toBe("#eee");
    expect(mergeDrawings(color("#fff"), color("#ddd"), color("#eee"))).toMatchObject({ settings: ["background"], conflicts: 0 });
  });
});

describe("later additions", () => {
  it("keep an automatic curve attached", () => {
    const boxes = [shape("a"), shape("b", 300, { y: 300 })];
    const curve = (toX: number, toY: number) => ({
      autoCurve: true, width: toX, height: toY,
      points: getAutoCurvePoints({ ...line("l", "a", "b"), points: [[0, 0], [toX, toY]] } as any),
    });
    const base = [...boxes, line("l", "a", "b", curve(200, 300))];
    const moved = edit(edit(base, "b", { x: 500, y: 100 }), "l", curve(400, 100));
    const merged = merge(base, edit(base, "l", { strokeColor: "#ff0000" }), moved);
    expect(merged.conflicts).toBe(0);
    expect(get(merged, "l").strokeColor).toBe("#ff0000");
    expect(get(merged, "l").points).toHaveLength(5);
    expectAttached(merged, "l");
  });

  it("keep the bend of a curve when its shape was moved on the other side", () => {
    const curve = (toX: number, toY: number, curveBend?: number) => ({
      autoCurve: true, curveBend, width: toX, height: toY,
      points: getAutoCurvePoints({ ...line("l", "a", "b"), curveBend, points: [[0, 0], [toX, toY]] } as any),
    });
    const base = [shape("a"), shape("b", 300, { y: 300 }), line("l", "a", "b", curve(200, 300))];
    const moved = edit(edit(base, "b", { x: 500, y: 100 }), "l", curve(400, 100));
    const bent = edit(base, "l", curve(200, 300, 0.4));
    for (const merged of [merge(base, moved, bent), merge(base, bent, moved)]) {
      expect(merged.conflicts).toBe(0);
      expect(get(merged, "l").curveBend).toBeCloseTo(0.4);
      expect(get(merged, "l").points[2][1]).toBeCloseTo(50 + 400 * 0.4, 0);
      expectAttached(merged, "l");
    }
  });

  it("merge the link of the drawing", () => {
    const link = (link?: string) => side([], link ? { link } : {});
    expect(mergeDrawings(link(), link(), link("https://example.com/b")).drawing.unknown.document.link).toBe("https://example.com/b");
    const both = mergeDrawings(link(), link("https://example.com/a"), link("https://example.com/b"));
    expect(both.drawing.unknown.document.link).toBe("https://example.com/a");
    expect(both.settings).toEqual(["link"]);
  });
});

describe("a file that was made before my last save", () => {
  const first = [shape("a"), shape("b", 300)];
  const second = [...edit(first, "a", { x: 50 }), shape("c")];
  const setup = () => {
    const log = new SaveLog(side(first).elements);
    log.prepare(side(second).elements)();
    return log;
  };

  it("does not undo that save", () => {
    const theirs = setup().complete(side(second), side([...first, shape("d")]));
    const merged = mergeDrawings(side(second), side(second), theirs);
    expect(ids(merged)).toEqual(["a", "b", "c", "d"]);
    expect(get(merged, "a").x).toBe(50);
    expect(merged.conflicts).toBe(0);
  });

  it("is not mistaken for one that deleted a shape after it", () => {
    const log = setup();
    const theirs = log.complete(side(second), side(remove(second, "c")));
    expect(ids(mergeDrawings(side(second), side(second), theirs))).toEqual(["a", "b"]);
    expect(log.isMissingAdded(theirs)).toBe(true);
  });
});
