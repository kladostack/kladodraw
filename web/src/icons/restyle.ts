import { CaptureUpdateAction, newElementWith } from "@kladodraw/kladodraw";
import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { AppState, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { toFile } from "./place";
import { isSameStyle, redraw, shapeIconOf, styleOf } from "./shape-icon";

const isStale = (element: KladodrawElement) => {
  if (element.type !== "image" || element.isDeleted) {
    return false;
  }
  const shape = shapeIconOf(element);
  return !!shape && (shape.file !== element.fileId || !isSameStyle(styleOf(element), shape.shown));
};

/** Draws an icon made from shapes again after its stroke or background changed. */
export const keepIconsDrawn = (editor: KladodrawImperativeAPI): (() => void) => {
  let checked: readonly KladodrawElement[] | null = null;
  let isDrawing = false;
  let isStopped = false;
  /** The engine forgets to reset its own state after a right click. */
  let isPointerDown = false;
  /** Pictures that hold no readable shapes. They stay as they are. */
  const broken = new Set<string>();

  const drawNext = async () => {
    if (isPointerDown) {
      checked = null; // looked at again when the pointer is up
      return false;
    }
    const element = editor.getSceneElements().find((candidate) => isStale(candidate) && !broken.has(candidate.id));
    const shape = element && shapeIconOf(element);
    if (!element || !shape || element.type !== "image") {
      return false;
    }
    const file = element.fileId && editor.getFiles()[element.fileId];
    const style = styleOf(element);
    try {
      if (!file) {
        throw new Error("The picture is missing.");
      }
      const picture = await redraw(file.dataURL, shape, style);
      const next = await toFile(picture.dataURL);
      await editor.loadFiles([next]);
      if (isStopped) {
        return false;
      }
      editor.updateScene({
        // The copies of an icon that changed together share the new picture.
        elements: editor.getSceneElementsIncludingDeleted().map((other) =>
          other.type === "image" && other.fileId === element.fileId && isStale(other) && isSameStyle(styleOf(other), style)
            ? newElementWith(other, { fileId: next.id, customData: { ...other.customData, shapeIcon: { ...picture.shape, file: next.id } } })
            : other,
        ),
        // The change of the property is the step to undo.
        captureUpdate: CaptureUpdateAction.NEVER,
      });
    } catch {
      broken.add(element.id);
    }
    return true;
  };

  const check = async (elements: readonly KladodrawElement[], appState: AppState) => {
    if (elements === checked || isDrawing || appState.isLoading || appState.viewModeEnabled || isPointerDown) {
      return;
    }
    checked = elements;
    if (!elements.some(isStale)) {
      return;
    }
    isDrawing = true;
    try {
      while (!isStopped && (await drawNext())) {
        // one picture at a time, so that drawing stays smooth
      }
    } finally {
      isDrawing = false;
    }
  };

  const onPointer = ({ type }: PointerEvent) => {
    isPointerDown = type === "pointerdown";
    if (!isPointerDown) {
      // after the engine finished the drag
      setTimeout(() => !isStopped && void check(editor.getSceneElementsIncludingDeleted(), editor.getAppState()));
    }
  };
  const events = ["pointerdown", "pointerup", "pointercancel"] as const;
  events.forEach((name) => window.addEventListener(name, onPointer, true));
  const stop = editor.onChange((elements, appState) => void check(elements, appState));
  return () => {
    isStopped = true;
    stop();
    events.forEach((name) => window.removeEventListener(name, onPointer, true));
  };
};
