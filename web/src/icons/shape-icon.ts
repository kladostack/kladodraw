import { exportToSvg, getCommonBounds, newElementWith, serializeAsJSON } from "@kladodraw/kladodraw";
import { dataURLToString } from "@kladodraw/kladodraw/data/blob";
import { LinearElementEditor } from "@kladodraw/kladodraw/element/linearElementEditor";
import { getLinkedDrawing } from "@kladodraw/kladodraw/element/linkedDrawing";
import type {
  ElementsMap, KladodrawElbowArrowElement, KladodrawElement, KladodrawLinearElement, NonDeletedKladodrawElement,
} from "@kladodraw/kladodraw/element/types";
import { decodeSvgBase64Payload, encodeSvgBase64Payload } from "@kladodraw/kladodraw/scene/export";
import { getSelectedElements } from "@kladodraw/kladodraw/scene/selection";
import { getElementShape, isPathALoop } from "@kladodraw/kladodraw/shapes";
import type { BinaryFiles, DataURL, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { arrayToMap } from "@kladodraw/kladodraw/utils";
import { pointFrom } from "@kladodraw/math";
import type { GlobalPoint } from "@kladodraw/math";
import { isPointInShape, isPointOnShape } from "@kladodraw/utils/collision";
import { MAX_ICON_BYTES, svgDataURL } from "./icon-set";
import { cleanSvg } from "./svg";

type Shapes = readonly NonDeletedKladodrawElement[];

/** How each property of the icon reaches the shapes in it. */
const PROPERTIES = {
  strokeColor: ({ type }: KladodrawElement) => type !== "image",
  backgroundColor: (shape: KladodrawElement, outer: string) => shape.id === outer,
  fillStyle: (shape: KladodrawElement, outer: string) => shape.id === outer,
  strokeWidth: ({ type }: KladodrawElement) => type !== "image" && type !== "text",
  strokeStyle: ({ type }: KladodrawElement) => type !== "image" && type !== "text",
  roughness: ({ type }: KladodrawElement) => type !== "image" && type !== "text",
} as const;

const KEYS = Object.keys(PROPERTIES) as (keyof typeof PROPERTIES)[];

export type IconStyle = Pick<KladodrawElement, keyof typeof PROPERTIES>;

/** Kept in `customData` of the image, and with the icon in its set. */
export interface ShapeIcon {
  /** The id of the outer shape, within the picture. */
  outer: string;
  /** What the picture shows. The fields of the image hold what the user chose. */
  shown: IconStyle;
  /** The file of that picture. An undo can bring back this record without its file. */
  file?: string;
}

export interface Picture {
  dataURL: string;
  width: number;
  height: number;
  shape: ShapeIcon;
}

/** Room for thick and hand-drawn borders, which reach over the edge. */
export const PADDING = 6;
/** What the outer shape of a stored icon fits in, like a dropped rectangle. */
const STORED_SIZE = { width: 140, height: 80 };
/** How far a shape may reach over the border of the outer shape. */
const TOLERANCE = 10;
const OUTER_TYPES = new Set(["rectangle", "diamond", "ellipse", "line"]);
const DEFAULT_RADIUS = 32;

export const ONE_OUTER_SHAPE = "One outer shape has to hold everything else";

export const styleOf = (element: KladodrawElement) =>
  Object.fromEntries(KEYS.map((key) => [key, element[key]])) as unknown as IconStyle;

export const isSameStyle = (a: IconStyle, b: IconStyle) => KEYS.every((key) => a[key] === b[key]);

export const shapeIconOf = (element: KladodrawElement): ShapeIcon | null => {
  const shape = element.type === "image" && element.customData?.shapeIcon;
  return typeof shape?.outer === "string" && shape.shown ? shape : null;
};

/** The text below an object with a link. It is not a part of the object. */
const isLinkLabel = (element: KladodrawElement) => getLinkedDrawing(element)?.part === "label";

/** What a right click on this element works on. The click selects an unselected element first. */
export const selectionAt = (editor: KladodrawImperativeAPI, clicked: NonDeletedKladodrawElement): Shapes => {
  const elements = editor.getSceneElements();
  const appState = editor.getAppState();
  const element = (clicked.type === "text" && elements.find(({ id }) => id === clicked.containerId)) || clicked;
  const options = { includeBoundTextElement: true };
  if (appState.selectedElementIds[element.id]) {
    return getSelectedElements(elements, appState, options) as Shapes;
  }
  const group = element.groupIds.at(-1);
  const ids = elements.filter((other) => other.id === element.id || (group && other.groupIds.at(-1) === group)).map(({ id }) => [id, true as const]);
  return getSelectedElements(elements, { selectedElementIds: Object.fromEntries(ids) }, options) as Shapes;
};

const outlinePoints = (element: KladodrawElement, map: ElementsMap): readonly (readonly [number, number])[] => {
  if (element.type === "line" || element.type === "arrow" || element.type === "freedraw") {
    return LinearElementEditor.getPointsGlobalCoordinates(element as KladodrawLinearElement as any, map);
  }
  const { x, y, width, height, angle } = element;
  const [centerX, centerY] = [x + width / 2, y + height / 2];
  const turned = (dx: number, dy: number) =>
    [centerX + dx * Math.cos(angle) - dy * Math.sin(angle), centerY + dx * Math.sin(angle) + dy * Math.cos(angle)] as const;
  switch (element.type) {
    case "ellipse":
      return Array.from({ length: 16 }, (_, index) => (index * Math.PI) / 8).map((at) =>
        turned((Math.cos(at) * width) / 2, (Math.sin(at) * height) / 2),
      );
    case "diamond":
      return [turned(0, -height / 2), turned(width / 2, 0), turned(0, height / 2), turned(-width / 2, 0)];
    default:
      return [turned(-width / 2, -height / 2), turned(width / 2, -height / 2), turned(width / 2, height / 2), turned(-width / 2, height / 2)];
  }
};

/** The shape that holds all others, or null. */
export const findOuter = (shapes: Shapes): NonDeletedKladodrawElement | null => {
  const members = shapes.filter((shape) => !isLinkLabel(shape));
  if (members.length < 2 || members.some(({ type }) => type === "frame" || type === "magicframe")) {
    return null;
  }
  const map = arrayToMap(members) as unknown as ElementsMap;
  const [left, top, right, bottom] = getCommonBounds(members);
  const candidates = members
    .filter((shape) => OUTER_TYPES.has(shape.type) && (shape.type !== "line" || isPathALoop(shape.points)))
    .map((shape) => ({ shape, bounds: getCommonBounds([shape]) }))
    .filter(
      ({ bounds: [x1, y1, x2, y2] }) =>
        x1 - TOLERANCE <= left && y1 - TOLERANCE <= top && x2 + TOLERANCE >= right && y2 + TOLERANCE >= bottom,
    )
    .sort(({ bounds: a }, { bounds: b }) => (b[2] - b[0]) * (b[3] - b[1]) - (a[2] - a[0]) * (a[3] - a[1]));
  const holdsAll = (outer: KladodrawElement) => {
    // An unfilled line counts as open, and the area matters here.
    const area = getElementShape<GlobalPoint>({ ...outer, backgroundColor: "#000000" }, map);
    return members.every(
      (shape) =>
        shape.id === outer.id ||
        (shape.type === "text" && shape.containerId && map.has(shape.containerId)) ||
        outlinePoints(shape, map).every(([x, y]) => {
          const point = pointFrom<GlobalPoint>(x, y);
          return isPointInShape(point, area) || isPointOnShape(point, area, TOLERANCE);
        }),
    );
  };
  return candidates.find(({ shape }) => holdsAll(shape))?.shape ?? null;
};

const scaled = (shape: KladodrawElement, scale: number): KladodrawElement => {
  const at = ([x, y]: readonly [number, number]) => [x * scale, y * scale];
  const { roundness } = shape;
  return {
    ...shape,
    x: shape.x * scale,
    y: shape.y * scale,
    width: shape.width * scale,
    height: shape.height * scale,
    // A thinner line would hardly be seen.
    strokeWidth: Math.max(1, Math.round(shape.strokeWidth * scale * 100) / 100),
    ...(roundness?.type === 3 && { roundness: { ...roundness, value: (roundness.value ?? DEFAULT_RADIUS) * scale } }),
    ...("points" in shape && { points: shape.points.map(at) }),
    ...("fontSize" in shape && { fontSize: shape.fontSize * scale }),
    ...("fixedSegments" in shape && {
      fixedSegments: (shape as KladodrawElbowArrowElement).fixedSegments?.map((part) => ({ ...part, start: at(part.start), end: at(part.end) })) ?? null,
    }),
  } as unknown as KladodrawElement;
};

/** Draws the shapes that a picture holds, in this style. */
const draw = async (source: string, outerId: string, style?: IconStyle): Promise<Picture> => {
  const { elements, files } = JSON.parse(source) as { elements: NonDeletedKladodrawElement[]; files: BinaryFiles };
  const outer = elements.find(({ id }) => id === outerId);
  if (!outer) {
    throw new Error("The picture does not hold its shapes.");
  }
  const original = styleOf(outer);
  const shown = style ?? original;
  const changed = KEYS.filter((key) => shown[key] !== original[key]);
  const styled = elements.map((shape) => ({
    ...shape,
    ...Object.fromEntries(changed.filter((key) => PROPERTIES[key](shape, outerId)).map((key) => [key, shown[key]])),
  })) as NonDeletedKladodrawElement[];

  const svg = await exportToSvg({
    elements: styled,
    files,
    appState: { exportBackground: false, exportWithDarkMode: false },
    exportPadding: PADDING,
  });
  // A rougher line can have other bounds. The picture keeps its place and size.
  const [x1, y1, x2, y2] = getCommonBounds(elements);
  const [styledX, styledY] = getCommonBounds(styled);
  const [width, height] = [x2 - x1 + 2 * PADDING, y2 - y1 + 2 * PADDING];
  svg.setAttribute("viewBox", [x1 - styledX, y1 - styledY, width, height].join(" "));
  svg.setAttribute("width", String(width));
  svg.setAttribute("height", String(height));
  encodeSvgBase64Payload({ metadataElement: svg.querySelector("metadata")!, payload: source });

  const clean = cleanSvg(new XMLSerializer().serializeToString(svg));
  if (!clean) {
    throw new Error("The shapes could not be drawn as an icon.");
  }
  if (clean.text.length > MAX_ICON_BYTES) {
    throw new Error("This icon would be larger than 1 MB. Leave out large pictures.");
  }
  return { dataURL: svgDataURL(clean.text), width, height, shape: { outer: outerId, shown } };
};

/** One picture for the canvas at the same size, and one for the icon set. */
export const toPictures = async (shapes: Shapes, outer: KladodrawElement, files: BinaryFiles) => {
  const members = shapes
    .filter((shape) => !isLinkLabel(shape))
    .map((shape) => {
      const { linkedDrawing: _, ...customData } = shape.customData ?? {};
      return { ...shape, customData, link: null, frameId: null, groupIds: [] };
    });
  const [x1, y1, x2, y2] = getCommonBounds([outer]);
  const scale = Math.min(STORED_SIZE.width / (x2 - x1), STORED_SIZE.height / (y2 - y1));
  const source = (elements: readonly KladodrawElement[]) => serializeAsJSON(elements, {}, files, "local");
  const [canvas, stored] = await Promise.all([
    draw(source(members), outer.id),
    draw(source(members.map((shape) => scaled(shape, scale))), outer.id),
  ]);
  return { canvas, stored };
};

/** The same shapes in another style. */
export const redraw = (dataURL: string, { outer }: ShapeIcon, style: IconStyle) =>
  draw(decodeSvgBase64Payload({ svg: dataURLToString(dataURL as DataURL) }), outer, style);

/** Moves the end of an arrow from the outer shape to the icon, and lets go of the other shapes. */
export const rebind = (
  arrow: KladodrawLinearElement,
  removed: ReadonlySet<string>,
  outer: KladodrawElement,
  icon: KladodrawElement,
): KladodrawLinearElement => {
  const next = (binding: KladodrawLinearElement["startBinding"]) => {
    if (!binding || !removed.has(binding.elementId)) {
      return binding;
    }
    if (binding.elementId !== outer.id) {
      return null;
    }
    const moved = { ...binding, elementId: icon.id, gap: Math.max(1, binding.gap - PADDING) };
    const fixed = "fixedPoint" in binding ? (binding.fixedPoint as [number, number] | null) : null;
    if (!fixed) {
      return moved;
    }
    const dx = (fixed[0] - 0.5) * outer.width;
    const dy = (fixed[1] - 0.5) * outer.height;
    const [cos, sin] = [Math.cos(outer.angle), Math.sin(outer.angle)];
    const x = outer.x + outer.width / 2 + dx * cos - dy * sin;
    const y = outer.y + outer.height / 2 + dx * sin + dy * cos;
    return { ...moved, fixedPoint: [(x - icon.x) / icon.width, (y - icon.y) / icon.height] };
  };
  return newElementWith(arrow, { startBinding: next(arrow.startBinding), endBinding: next(arrow.endBinding) } as any);
};
