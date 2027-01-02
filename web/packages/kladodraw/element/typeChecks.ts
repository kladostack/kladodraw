import { ROUNDNESS } from "../constants";
import type { AppState, ElementOrToolType } from "../types";
import type { MarkNonNullable } from "../utility-types";
import { assertNever } from "../utils";
import type { Bounds } from "./bounds";
import type {
  KladodrawElement,
  KladodrawTextElement,
  KladodrawEmbeddableElement,
  KladodrawLinearElement,
  KladodrawBindableElement,
  KladodrawFreeDrawElement,
  InitializedKladodrawImageElement,
  KladodrawImageElement,
  KladodrawTextElementWithContainer,
  KladodrawTextContainer,
  KladodrawFrameElement,
  RoundnessType,
  KladodrawFrameLikeElement,
  KladodrawElementType,
  KladodrawIframeElement,
  KladodrawIframeLikeElement,
  KladodrawMagicFrameElement,
  KladodrawArrowElement,
  KladodrawElbowArrowElement,
  PointBinding,
  FixedPointBinding,
  KladodrawFlowchartNodeElement,
} from "./types";

export const isInitializedImageElement = (
  element: KladodrawElement | null,
): element is InitializedKladodrawImageElement => {
  return !!element && element.type === "image" && !!element.fileId;
};

export const isImageElement = (
  element: KladodrawElement | null,
): element is KladodrawImageElement => {
  return !!element && element.type === "image";
};

export const isEmbeddableElement = (
  element: KladodrawElement | null | undefined,
): element is KladodrawEmbeddableElement => {
  return !!element && element.type === "embeddable";
};

export const isIframeElement = (
  element: KladodrawElement | null,
): element is KladodrawIframeElement => {
  return !!element && element.type === "iframe";
};

export const isIframeLikeElement = (
  element: KladodrawElement | null,
): element is KladodrawIframeLikeElement => {
  return (
    !!element && (element.type === "iframe" || element.type === "embeddable")
  );
};

export const isTextElement = (
  element: KladodrawElement | null,
): element is KladodrawTextElement => {
  return element != null && element.type === "text";
};

export const isFrameElement = (
  element: KladodrawElement | null,
): element is KladodrawFrameElement => {
  return element != null && element.type === "frame";
};

export const isMagicFrameElement = (
  element: KladodrawElement | null,
): element is KladodrawMagicFrameElement => {
  return element != null && element.type === "magicframe";
};

export const isFrameLikeElement = (
  element: KladodrawElement | null,
): element is KladodrawFrameLikeElement => {
  return (
    element != null &&
    (element.type === "frame" || element.type === "magicframe")
  );
};

export const isFreeDrawElement = (
  element?: KladodrawElement | null,
): element is KladodrawFreeDrawElement => {
  return element != null && isFreeDrawElementType(element.type);
};

export const isFreeDrawElementType = (
  elementType: KladodrawElementType,
): boolean => {
  return elementType === "freedraw";
};

export const isLinearElement = (
  element?: KladodrawElement | null,
): element is KladodrawLinearElement => {
  return element != null && isLinearElementType(element.type);
};

export const isArrowElement = (
  element?: KladodrawElement | null,
): element is KladodrawArrowElement => {
  return element != null && element.type === "arrow";
};

export const isElbowArrow = (
  element?: KladodrawElement,
): element is KladodrawElbowArrowElement => {
  return isArrowElement(element) && element.elbowed;
};

export const isLinearElementType = (
  elementType: ElementOrToolType,
): boolean => {
  return (
    elementType === "arrow" || elementType === "line" // || elementType === "freedraw"
  );
};

export const isBindingElement = (
  element?: KladodrawElement | null,
  includeLocked = true,
): element is KladodrawLinearElement => {
  return (
    element != null &&
    (!element.locked || includeLocked === true) &&
    attachesToShapes(element)
  );
};

export const attachesToShapes = (element: KladodrawElement): boolean =>
  isLinearElement(element) && (element.attachToShapes ?? true);

/** Whether a new element of this tool attaches to shapes. */
export const isBindingTool = (
  tool: ElementOrToolType,
  chosen: AppState["currentItemAttach"],
): boolean =>
  (tool === "arrow" || tool === "line") && (chosen?.[tool] ?? true);

export const isBindableElement = (
  element: KladodrawElement | null | undefined,
  includeLocked = true,
): element is KladodrawBindableElement => {
  return (
    element != null &&
    (!element.locked || includeLocked === true) &&
    (element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse" ||
      element.type === "image" ||
      element.type === "iframe" ||
      element.type === "embeddable" ||
      element.type === "frame" ||
      element.type === "magicframe" ||
      (element.type === "text" && !element.containerId))
  );
};

export const isRectanguloidElement = (
  element?: KladodrawElement | null,
): element is KladodrawBindableElement => {
  return (
    element != null &&
    (element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "image" ||
      element.type === "iframe" ||
      element.type === "embeddable" ||
      element.type === "frame" ||
      element.type === "magicframe" ||
      (element.type === "text" && !element.containerId))
  );
};

// TODO: Remove this when proper distance calculation is introduced
// @see binding.ts:distanceToBindableElement()
export const isRectangularElement = (
  element?: KladodrawElement | null,
): element is KladodrawBindableElement => {
  return (
    element != null &&
    (element.type === "rectangle" ||
      element.type === "image" ||
      element.type === "text" ||
      element.type === "iframe" ||
      element.type === "embeddable" ||
      element.type === "frame" ||
      element.type === "magicframe" ||
      element.type === "freedraw")
  );
};

export const isTextBindableContainer = (
  element: KladodrawElement | null,
  includeLocked = true,
): element is KladodrawTextContainer => {
  return (
    element != null &&
    (!element.locked || includeLocked === true) &&
    (element.type === "rectangle" ||
      element.type === "diamond" ||
      element.type === "ellipse" ||
      isArrowElement(element))
  );
};

export const isKladodrawElement = (
  element: any,
): element is KladodrawElement => {
  const type: KladodrawElementType | undefined = element?.type;
  if (!type) {
    return false;
  }
  switch (type) {
    case "text":
    case "diamond":
    case "rectangle":
    case "iframe":
    case "embeddable":
    case "ellipse":
    case "arrow":
    case "freedraw":
    case "line":
    case "frame":
    case "magicframe":
    case "image":
    case "selection": {
      return true;
    }
    default: {
      assertNever(type, null);
      return false;
    }
  }
};

export const isFlowchartNodeElement = (
  element: KladodrawElement,
): element is KladodrawFlowchartNodeElement => {
  return (
    element.type === "rectangle" ||
    element.type === "ellipse" ||
    element.type === "diamond"
  );
};

export const hasBoundTextElement = (
  element: KladodrawElement | null,
): element is MarkNonNullable<KladodrawBindableElement, "boundElements"> => {
  return (
    isTextBindableContainer(element) &&
    !!element.boundElements?.some(({ type }) => type === "text")
  );
};

export const isBoundToContainer = (
  element: KladodrawElement | null,
): element is KladodrawTextElementWithContainer => {
  return (
    element !== null &&
    "containerId" in element &&
    element.containerId !== null &&
    isTextElement(element)
  );
};

export const isUsingAdaptiveRadius = (type: string) =>
  type === "rectangle" ||
  type === "embeddable" ||
  type === "iframe" ||
  type === "image";

export const isUsingProportionalRadius = (type: string) =>
  type === "line" || type === "arrow" || type === "diamond";

export const canApplyRoundnessTypeToElement = (
  roundnessType: RoundnessType,
  element: KladodrawElement,
) => {
  if (
    (roundnessType === ROUNDNESS.ADAPTIVE_RADIUS ||
      // if legacy roundness, it can be applied to elements that currently
      // use adaptive radius
      roundnessType === ROUNDNESS.LEGACY) &&
    isUsingAdaptiveRadius(element.type)
  ) {
    return true;
  }
  if (
    roundnessType === ROUNDNESS.PROPORTIONAL_RADIUS &&
    isUsingProportionalRadius(element.type)
  ) {
    return true;
  }

  return false;
};

export const getDefaultRoundnessTypeForElement = (
  element: KladodrawElement,
) => {
  if (isUsingProportionalRadius(element.type)) {
    return {
      type: ROUNDNESS.PROPORTIONAL_RADIUS,
    };
  }

  if (isUsingAdaptiveRadius(element.type)) {
    return {
      type: ROUNDNESS.ADAPTIVE_RADIUS,
    };
  }

  return null;
};

export const isFixedPointBinding = (
  binding: PointBinding | FixedPointBinding,
): binding is FixedPointBinding => {
  return (
    Object.hasOwn(binding, "fixedPoint") &&
    (binding as FixedPointBinding).fixedPoint != null
  );
};

// TODO: Move this to @kladodraw/math
export const isBounds = (box: unknown): box is Bounds =>
  Array.isArray(box) &&
  box.length === 4 &&
  typeof box[0] === "number" &&
  typeof box[1] === "number" &&
  typeof box[2] === "number" &&
  typeof box[3] === "number";

/**
 * Whether an SVG image keeps its colors in the dark theme. It is saved in
 * `customData`, which every version of the file format keeps.
 */
export const keepsColors = (element: KladodrawElement) =>
  element.type === "image" && element.customData?.keepColors === true;

/**
 * An image that the host made from several shapes. The host draws it again when
 * its stroke or background changes.
 */
export const isShapeIcon = (element: KladodrawElement) =>
  element.type === "image" && !!element.customData?.shapeIcon;

/** The type that decides which properties an element offers. */
export const styleTypeOf = (element: KladodrawElement) =>
  isShapeIcon(element) ? "rectangle" : element.type;
