import { RoughGenerator } from "roughjs/bin/generator";
import type { Drawable } from "roughjs/bin/core";
import { pointFrom } from "@kladodraw/math";
import type { GlobalPoint } from "@kladodraw/math";
import { isPointOnShape } from "@kladodraw/utils/collision";
import { getFreeDrawSvgPath } from "../renderer/renderElement";
import { ShapeCache } from "../scene/ShapeCache";
import { getCornerRadius, getElementShape, isPathALoop } from "../shapes";
import { isTransparent } from "../utils";
import { getCommonBounds, getDiamondPoints, getElementBounds } from "./bounds";
import type {
  ElementsMap,
  KladodrawElement,
  KladodrawTextElement,
  NonDeletedKladodrawElement,
} from "./types";

/**
 * A link from an object to another drawing of the host. It is kept in
 * `customData`, which every version of the file format keeps.
 */
export type LinkedDrawing = {
  /** the file name of the other drawing */
  name: string;
  /** where the host keeps the other drawing, unless it is the same place */
  storage?: "folder" | "drive";
  /**
   * - group: the link belongs to the whole outermost group
   * - label: a text that was added for an object which cannot hold text
   */
  part?: "group" | "label";
};

export type LinkedObject = {
  name: string;
  storage?: LinkedDrawing["storage"];
  isGroup: boolean;
  members: NonDeletedKladodrawElement[];
};

export type LinkHit = {
  object: LinkedObject;
  /** set when the point is on text that works as the link */
  text: KladodrawTextElement | null;
};

type Bounds = readonly [number, number, number, number];

const HIT_TOLERANCE = 6;
const GROUP_PADDING = 8;

export const getLinkedDrawing = (
  element: KladodrawElement,
): LinkedDrawing | null => {
  const link = element.customData?.linkedDrawing;
  if (typeof link?.name !== "string" || !link.name) {
    return null;
  }
  const { storage, ...rest } = link;
  return storage === "folder" || storage === "drive" ? link : rest;
};

const outermostGroup = (element: KladodrawElement) =>
  element.groupIds[element.groupIds.length - 1];

/** Every linked object, from back to front. */
export const getLinkedObjects = (
  elements: Iterable<NonDeletedKladodrawElement>,
): LinkedObject[] => {
  const objects: LinkedObject[] = [];
  const groups = new Map<string, LinkedObject>();
  for (const element of elements) {
    const link = element.customData && getLinkedDrawing(element);
    if (!link || link.part === "label" || element.isDeleted) {
      continue;
    }
    const group = link.part === "group" && outermostGroup(element);
    const key = group && `${group}:${link.storage ?? ""}:${link.name}`;
    const known = key && groups.get(key);
    if (known) {
      known.members.push(element);
      continue;
    }
    const object = {
      name: link.name,
      storage: link.storage,
      isGroup: !!group,
      members: [element],
    };
    objects.push(object);
    if (key) {
      groups.set(key, object);
    }
  }
  return objects;
};

const boundsOf = (object: LinkedObject, elementsMap: ElementsMap): Bounds => {
  if (!object.isGroup) {
    return getElementBounds(object.members[0], elementsMap);
  }
  const [x1, y1, x2, y2] = getCommonBounds(object.members, elementsMap);
  return [
    x1 - GROUP_PADDING,
    y1 - GROUP_PADDING,
    x2 + GROUP_PADDING,
    y2 + GROUP_PADDING,
  ];
};

const isInBounds = (
  x: number,
  y: number,
  [x1, y1, x2, y2]: Bounds,
  tolerance = 0,
) =>
  x >= x1 - tolerance &&
  x <= x2 + tolerance &&
  y >= y1 - tolerance &&
  y <= y2 + tolerance;

/** Whether the point is inside the outline, also when the shape is not filled. */
const isInside = (element: KladodrawElement, x: number, y: number) => {
  const { width, height, angle } = element;
  const centerX = element.x + width / 2;
  const centerY = element.y + height / 2;
  const [cos, sin] = [Math.cos(-angle), Math.sin(-angle)];
  const dx = (x - centerX) * cos - (y - centerY) * sin;
  const dy = (x - centerX) * sin + (y - centerY) * cos;
  const [relativeX, relativeY] = [
    Math.abs(dx) / (width / 2 || 1),
    Math.abs(dy) / (height / 2 || 1),
  ];
  switch (element.type) {
    case "diamond":
      return relativeX + relativeY <= 1;
    case "ellipse":
      return relativeX ** 2 + relativeY ** 2 <= 1;
    case "arrow":
      return false;
    case "line":
    case "freedraw":
      return isPathALoop(element.points);
    default:
      return relativeX <= 1 && relativeY <= 1;
  }
};

/** Whether the point is inside the element or on its border. */
export const isPointOnElement = (
  element: KladodrawElement,
  x: number,
  y: number,
  elementsMap: ElementsMap,
  tolerance = 0,
) =>
  isInBounds(x, y, getElementBounds(element, elementsMap), tolerance) &&
  (isInside(element, x, y) ||
    isPointOnShape(
      pointFrom<GlobalPoint>(x, y),
      getElementShape<GlobalPoint>(element, elementsMap),
      tolerance,
    ));

const isOnObject = (
  object: LinkedObject,
  x: number,
  y: number,
  elementsMap: ElementsMap,
  tolerance: number,
) =>
  object.isGroup
    ? isInBounds(x, y, boundsOf(object, elementsMap), tolerance)
    : isPointOnElement(object.members[0], x, y, elementsMap, tolerance);

/** The object that a text leads to, if the text works as its link. */
export const getObjectOfText = (
  text: KladodrawTextElement,
  objects: readonly LinkedObject[],
  elementsMap: ElementsMap,
): LinkedObject | null => {
  const link = getLinkedDrawing(text);
  if (link?.part === "label") {
    const group = outermostGroup(text);
    const owner = objects.find(
      ({ name, members }) =>
        name === link.name &&
        !!group &&
        members.some((member) => outermostGroup(member) === group),
    );
    return (
      owner ?? {
        name: link.name,
        storage: link.storage,
        isGroup: false,
        members: [text as NonDeletedKladodrawElement],
      }
    );
  }
  const owner = objects.find(({ members }) =>
    members.some(({ id }) => id === text.id || id === text.containerId),
  );
  if (owner) {
    return owner;
  }
  // the label of another shape belongs to that shape
  if (text.containerId && elementsMap.has(text.containerId)) {
    return null;
  }
  const x = text.x + text.width / 2;
  const y = text.y + text.height / 2;
  for (let index = objects.length - 1; index >= 0; index--) {
    if (isOnObject(objects[index], x, y, elementsMap, 0)) {
      return objects[index];
    }
  }
  return null;
};

const isSolid = (element: KladodrawElement) =>
  element.type === "image" ||
  (element.type !== "text" && !isTransparent(element.backgroundColor));

const isText = (element: KladodrawElement): element is KladodrawTextElement =>
  element.type === "text";

/** The topmost link at a point of the scene. */
export const getLinkAtPoint = (
  elements: readonly NonDeletedKladodrawElement[],
  elementsMap: ElementsMap,
  x: number,
  y: number,
  zoom: number,
): LinkHit | null => {
  const objects = getLinkedObjects(elements);
  const hasLabels =
    !objects.length &&
    elements.some((element) => element.customData && getLinkedDrawing(element));
  if (!objects.length && !hasLabels) {
    return null;
  }
  const tolerance = HIT_TOLERANCE / zoom;
  const owners = new Map(
    objects.flatMap((object) =>
      object.members.map(({ id }) => [id, object] as const),
    ),
  );
  const textAt = (text: KladodrawElement | undefined): LinkHit | null => {
    if (!text || !isText(text) || !isPointOnElement(text, x, y, elementsMap)) {
      return null;
    }
    const object = getObjectOfText(text, objects, elementsMap);
    return object && { object, text };
  };

  for (let index = elements.length - 1; index >= 0; index--) {
    const element = elements[index];
    const hit = textAt(element);
    if (hit) {
      return hit;
    }
    const object = owners.get(element.id);
    if (object && isOnObject(object, x, y, elementsMap, tolerance)) {
      // a label can come before its shape in the list
      const label = element.boundElements?.find(({ type }) => type === "text");
      return (
        textAt(label && elementsMap.get(label.id)) ?? { object, text: null }
      );
    }
    if (isSolid(element) && isPointOnElement(element, x, y, elementsMap)) {
      return null;
    }
  }
  return null;
};

/** A closed path with its corners cut by this much, and rounded. */
const roundedPath = (
  corners: readonly (readonly [number, number])[],
  cutX: number,
  cutY: number,
  /** the engine rounds a diamond with a sharper curve than a rectangle */
  curve: "Q" | "C",
) => {
  const towards = (from: readonly number[], to: readonly number[]) =>
    `${from[0] + Math.sign(to[0] - from[0]) * cutX} ${
      from[1] + Math.sign(to[1] - from[1]) * cutY
    }`;
  const path = corners.map((corner, index) => {
    const previous = corners[(index + corners.length - 1) % corners.length];
    const next = corners[(index + 1) % corners.length];
    const [x, y] = corner;
    return `${index ? "L" : "M"} ${towards(
      corner,
      previous,
    )} ${curve} ${curve === "C" ? `${x} ${y} ` : ""}${x} ${y} ${towards(
      corner,
      next,
    )}`;
  });
  return `${path.join(" ")} Z`;
};

const rectanglePath = (width: number, height: number, radius: number) =>
  roundedPath(
    [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ],
    radius,
    radius,
    "Q",
  );

/** The area of an element from its own corner, or null for an open line. */
const getAreaPath = (element: KladodrawElement): string | null => {
  const { width, height } = element;
  switch (element.type) {
    case "line":
    case "arrow":
    case "freedraw":
      return null;
    case "ellipse":
      return `M 0 ${height / 2} a ${width / 2} ${height / 2} 0 1 0 ${width} 0 a ${
        width / 2
      } ${height / 2} 0 1 0 ${-width} 0 Z`;
    case "diamond": {
      const [topX, topY, rightX, rightY, bottomX, bottomY, leftX, leftY] =
        getDiamondPoints(element);
      const [cutX, cutY] = element.roundness
        ? [
            getCornerRadius(Math.abs(topX - leftX), element),
            getCornerRadius(Math.abs(rightY - topY), element),
          ]
        : [0, 0];
      return roundedPath(
        [
          [topX, topY],
          [rightX, rightY],
          [bottomX, bottomY],
          [leftX, leftY],
        ],
        cutX,
        cutY,
        "C",
      );
    }
    default:
      return rectanglePath(
        width,
        height,
        element.roundness
          ? getCornerRadius(Math.min(width, height), element)
          : 0,
      );
  }
};

export type LinkOutline = {
  path: string;
  /** degrees around `center`, after moving by `x` and `y` */
  angle: number;
  x: number;
  y: number;
  center: readonly [number, number];
  strokeWidth: number;
  strokeColor: string | null;
};

const generator = new RoughGenerator();

/** The border of an object as it is drawn, so that it can be drawn again on top. */
export const getLinkOutline = (
  object: LinkedObject,
  elementsMap: ElementsMap,
): LinkOutline => {
  if (object.isGroup) {
    const [x1, y1, x2, y2] = boundsOf(object, elementsMap);
    return {
      path: rectanglePath(x2 - x1, y2 - y1, GROUP_PADDING),
      angle: 0,
      x: x1,
      y: y1,
      center: [0, 0],
      strokeWidth: 1,
      strokeColor: null,
    };
  }
  const element = object.members[0];
  const [x1, y1, x2, y2] = getElementBounds(
    { ...element, angle: 0 as typeof element.angle },
    elementsMap,
  );
  const outline = {
    angle: (element.angle * 180) / Math.PI,
    x: element.x,
    y: element.y,
    center: [(x1 + x2) / 2 - element.x, (y1 + y2) / 2 - element.y] as const,
    strokeWidth: element.strokeWidth,
    strokeColor: element.strokeColor,
  };
  switch (element.type) {
    case "rectangle":
    case "diamond":
    case "ellipse":
    case "line":
    case "arrow": {
      const shape = ShapeCache.generateElementShape(element, null) as
        | Drawable
        | Drawable[];
      const path = [shape]
        .flat()
        .flatMap(({ sets }) => sets)
        .filter(({ type }) => type === "path")
        .map((set) => generator.opsToPath(set))
        .join(" ");
      return { ...outline, path };
    }
    case "freedraw":
      return { ...outline, path: getFreeDrawSvgPath(element), strokeWidth: 1 };
    default:
      return {
        ...outline,
        path: getAreaPath(element)!,
        strokeWidth: 1,
        strokeColor: null,
      };
  }
};

export type LinkDecoration = {
  /** text that is drawn as a link */
  texts: Set<KladodrawElement["id"]>;
  /** lines have no area to tint, so they are drawn weaker */
  dimmed: Set<KladodrawElement["id"]>;
  /** what to tint after an element was drawn */
  tints: Map<KladodrawElement["id"], LinkedObject>;
};

export const getLinkDecoration = (
  elements: Iterable<NonDeletedKladodrawElement>,
  visibleElements: readonly NonDeletedKladodrawElement[],
  elementsMap: ElementsMap,
): LinkDecoration => {
  const objects = getLinkedObjects(elements);
  const decoration: LinkDecoration = {
    texts: new Set(),
    dimmed: new Set(),
    tints: new Map(),
  };
  const visible = new Set(
    objects.length ? visibleElements.map(({ id }) => id) : [],
  );
  for (const object of objects) {
    const shown = object.members.filter(({ id }) => visible.has(id));
    const last = shown[shown.length - 1];
    if (!last) {
      continue;
    }
    if (object.isGroup || getAreaPath(last) !== null) {
      decoration.tints.set(last.id, object);
    } else {
      decoration.dimmed.add(last.id);
    }
  }
  // bound text is drawn with its container, so it counts as well
  for (const element of visibleElements) {
    if (
      isText(element) &&
      (objects.length || (element.customData && getLinkedDrawing(element))) &&
      getObjectOfText(element, objects, elementsMap)
    ) {
      decoration.texts.add(element.id);
    }
  }
  return decoration;
};

/** Reads as disabled in both themes. The dark theme inverts the canvas. */
const TINT = "rgba(90, 90, 90, 0.25)";

export const renderLinkTint = (
  object: LinkedObject,
  context: CanvasRenderingContext2D,
  elementsMap: ElementsMap,
  scroll: { scrollX: number; scrollY: number },
) => {
  context.save();
  context.fillStyle = TINT;
  if (object.isGroup) {
    const [x1, y1, x2, y2] = boundsOf(object, elementsMap);
    context.translate(x1 + scroll.scrollX, y1 + scroll.scrollY);
    context.fill(new Path2D(rectanglePath(x2 - x1, y2 - y1, GROUP_PADDING)));
  } else {
    const element = object.members[0];
    const { x, y, width, height, angle } = element;
    context.translate(
      x + width / 2 + scroll.scrollX,
      y + height / 2 + scroll.scrollY,
    );
    context.rotate(angle);
    context.translate(-width / 2, -height / 2);
    context.fill(new Path2D(getAreaPath(element)!));
  }
  context.restore();
};
