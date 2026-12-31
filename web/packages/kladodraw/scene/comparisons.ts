import type { ElementOrToolType } from "../types";

export const hasBackground = (type: ElementOrToolType) =>
  type === "rectangle" ||
  type === "iframe" ||
  type === "embeddable" ||
  type === "ellipse" ||
  type === "diamond" ||
  type === "line" ||
  type === "freedraw";

export const hasStrokeColor = (type: ElementOrToolType) =>
  type !== "image" &&
  type !== "frame" &&
  type !== "magicframe" &&
  type !== "custom";

export const hasStrokeWidth = (type: ElementOrToolType) =>
  type === "rectangle" ||
  type === "iframe" ||
  type === "embeddable" ||
  type === "ellipse" ||
  type === "diamond" ||
  type === "freedraw" ||
  type === "arrow" ||
  type === "line";

export const hasStrokeStyle = (type: ElementOrToolType) =>
  type === "rectangle" ||
  type === "iframe" ||
  type === "embeddable" ||
  type === "ellipse" ||
  type === "diamond" ||
  type === "arrow" ||
  type === "line";

export const canChangeRoundness = (type: ElementOrToolType) =>
  type === "rectangle" ||
  type === "iframe" ||
  type === "embeddable" ||
  type === "line" ||
  type === "diamond" ||
  type === "image";

export const toolIsArrow = (type: ElementOrToolType) => type === "arrow";

export const canHaveArrowheads = (type: ElementOrToolType) => type === "arrow";

/** The host app shows the properties of an icon with this tool. */
export const isIconTool = (tool: {
  type: string;
  customType: string | null;
}) => tool.type === "custom" && tool.customType === "icon";

const DRAGGABLE_TOOLS = [
  "rectangle",
  "diamond",
  "ellipse",
  "arrow",
  "line",
  "image",
] as const;

export type DraggableTool = typeof DRAGGABLE_TOOLS[number];

/** Whether the tool can be dragged from the toolbar to the canvas. */
export const isDraggableTool = (tool: string): tool is DraggableTool =>
  (DRAGGABLE_TOOLS as readonly string[]).includes(tool);
