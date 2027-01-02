import { convertToKladodrawElements } from "@kladodraw/kladodraw";
import { dataURLToString } from "@kladodraw/kladodraw/data/blob";
import type { NonDeletedKladodrawElement } from "@kladodraw/kladodraw/element/types";
import { findOuter, PADDING, rebind, redraw, styleOf, toPictures } from "./shape-icon";
import type { IconStyle, Picture } from "./shape-icon";

type Shape = NonDeletedKladodrawElement;

beforeAll(() => {
  // The test environment writes this attribute twice, and browsers do not.
  const write = XMLSerializer.prototype.serializeToString;
  vi.spyOn(XMLSerializer.prototype, "serializeToString").mockImplementation(function (this: XMLSerializer, node) {
    return write.call(this, node).replace(/^(<svg xmlns="[^"]+"[^>]*?) xmlns="[^"]+"/, "$1");
  });
});
afterAll(() => vi.restoreAllMocks());

const make = (type: string, id: string, x: number, y: number, width: number, height: number, more: object = {}) => {
  const [element] = convertToKladodrawElements([{ type, id, x, y, width, height, ...more } as any], { regenerateIds: false });
  return element as Shape;
};
const line = (id: string, x: number, y: number, points: number[][], more: object = {}) =>
  ({ ...make("line", id, x, y, 10, 10, more), points, width: Math.max(...points.map(([at]) => at)), height: Math.max(...points.map(([, at]) => at)) }) as unknown as Shape;

const square = make("rectangle", "square", 0, 0, 300, 300);
const inner = [
  make("ellipse", "circle", 30, 30, 80, 80, { backgroundColor: "#a5d8ff" }),
  line("red", 20, 200, [[0, 0], [200, 0]], { strokeColor: "#e03131" }),
];

describe("finding the outer shape", () => {
  const outerOf = (...shapes: Shape[]) => findOuter(shapes)?.id ?? null;
  const triangle = [[0, 0], [300, 0], [150, 300], [0, 0]];

  it("accepts a shape that holds everything, in any order", () => {
    expect(outerOf(...inner, square)).toBe("square");
    expect(outerOf(square, make("rectangle", "over", -8, 10, 50, 50))).toBe("square"); // drawn by hand
    expect(outerOf(line("triangle", 0, 0, triangle), make("ellipse", "dot", 130, 50, 40, 40))).toBe("triangle");
  });

  it("refuses shapes that are not held by one", () => {
    expect(outerOf(square)).toBeNull();
    expect(outerOf(...inner)).toBeNull();
    expect(outerOf(square, make("rectangle", "beside", 400, 0, 300, 300))).toBeNull();
    expect(outerOf(square, make("rectangle", "half", 250, 0, 100, 100))).toBeNull();
    expect(outerOf(square, make("frame", "frame", 10, 10, 50, 50, { children: [] }))).toBeNull();
  });

  it("looks at the outline, and not at the box around it", () => {
    const corner = make("rectangle", "corner", 0, 0, 40, 40);
    expect(outerOf(make("ellipse", "ellipse", 0, 0, 300, 300), corner)).toBeNull();
    expect(outerOf(make("diamond", "diamond", 0, 0, 300, 300), corner)).toBeNull();
    expect(outerOf(line("triangle", 0, 0, triangle), make("rectangle", "corner", 0, 240, 40, 40))).toBeNull();
    expect(outerOf(line("open", 0, 0, triangle.slice(0, 3)), make("ellipse", "dot", 130, 50, 40, 40))).toBeNull();
  });
});

describe("the picture of an icon", () => {
  const svgOf = ({ dataURL }: Picture) => dataURLToString(dataURL as any).replace(/<metadata>[\s\S]*<\/metadata>/, "");
  const pictures = () => toPictures([square, ...inner], square, {});
  const change = async (picture: Picture, style: Partial<IconStyle>) =>
    redraw(picture.dataURL, picture.shape, { ...picture.shape.shown, ...style });

  it("keeps its colors, and its size on the canvas", async () => {
    const { canvas } = await pictures();
    expect(canvas).toMatchObject({ width: 300 + 2 * PADDING, height: 300 + 2 * PADDING, shape: { outer: "square", shown: styleOf(square) } });
    expect(svgOf(canvas)).toContain("#e03131");
    expect(svgOf(canvas)).toContain("#a5d8ff");
  });

  it("is stored in the size of a native shape, with its proportions", async () => {
    const { stored } = await pictures();
    expect([stored.width, stored.height]).toEqual([80 + 2 * PADDING, 80 + 2 * PADDING]);
    const wide = make("rectangle", "wide", 0, 0, 1400, 400);
    const picture = (await toPictures([wide, make("ellipse", "dot", 50, 50, 50, 50)], wide, {})).stored;
    expect([picture.width, picture.height]).toEqual([140 + 2 * PADDING, 40 + 2 * PADDING]);
    expect(picture.shape.shown.strokeWidth).toBe(1); // not fainter
  });

  it("changes every line, and fills the outer shape only", async () => {
    const { canvas } = await pictures();
    const stroke = svgOf(await change(canvas, { strokeColor: "#2f9e44" }));
    expect(stroke).not.toContain("#e03131");
    expect(stroke).toContain("#2f9e44");
    const filled = svgOf(await change(canvas, { backgroundColor: "#ffec99", fillStyle: "solid" }));
    expect(filled.match(/#ffec99/g)).toHaveLength(1);
    expect(filled).toContain("#a5d8ff");
    expect(filled).toContain("#e03131");
  });

  it("gets its first look back with the first values", async () => {
    const { canvas } = await pictures();
    const green = await change(canvas, { strokeColor: "#2f9e44", roughness: 2 });
    expect([green.width, green.height]).toEqual([canvas.width, canvas.height]);
    const again = await redraw(green.dataURL, green.shape, canvas.shape.shown);
    expect(again.dataURL).toBe(canvas.dataURL); // the same file for every copy
  });

  it("holds no link to a drawing or a page", async () => {
    const linked = { ...inner[0], link: "https://example.com", customData: { linkedDrawing: { name: "Secret.kladodraw" } } } as Shape;
    const { canvas } = await toPictures([square, linked], square, {});
    const source = await change(canvas, {});
    const { decodeSvgBase64Payload } = await import("@kladodraw/kladodraw/scene/export");
    const shapes = decodeSvgBase64Payload({ svg: dataURLToString(source.dataURL as any) });
    expect(shapes).not.toContain("Secret");
    expect(shapes).not.toContain("example.com");
  });

  it("refuses a picture that is too large, or that holds no shapes", async () => {
    const id = "photo" as any;
    const photo = { ...make("image", "photo", 10, 10, 50, 50, { fileId: id }), status: "saved" } as unknown as Shape;
    const dataURL = `data:image/png;base64,${"A".repeat(1_500_000)}` as any;
    await expect(toPictures([square, photo], square, { [id]: { id, mimeType: "image/png", dataURL, created: 1 } })).rejects.toThrow("larger than 1 MB");
    const { canvas } = await pictures();
    await expect(redraw(canvas.dataURL, { ...canvas.shape, outer: "gone" }, canvas.shape.shown)).rejects.toThrow();
    await expect(async () => redraw(`data:image/svg+xml;base64,${btoa("<svg/>")}`, canvas.shape, canvas.shape.shown)).rejects.toThrow();
  });
});

it("moves an arrow to the icon, and lets go of an inner shape", () => {
  const binding = (elementId: string) => ({ elementId, focus: 0, gap: 10, fixedPoint: [1, 0.5] });
  const arrow = { ...line("arrow", 310, 150, [[0, 0], [100, 0]]), type: "arrow", startBinding: binding("square"), endBinding: binding("circle") };
  const icon = make("rectangle", "icon", -PADDING, -PADDING, 300 + 2 * PADDING, 300 + 2 * PADDING);
  const next = rebind(arrow as any, new Set(["square", "circle"]), square, icon);
  expect(next.endBinding).toBeNull();
  expect(next.startBinding).toMatchObject({ elementId: "icon", gap: 10 - PADDING });
  // still the right edge of the square, and not the one of the picture
  expect((next.startBinding as any).fixedPoint[0] * icon.width + icon.x).toBeCloseTo(300);
});
