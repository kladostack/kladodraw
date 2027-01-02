import { useEffect, useReducer, useRef } from "react";
import type { RefObject } from "react";
import { getCommonBounds, viewportCoordsToSceneCoords } from "@kladodraw/kladodraw";
import { getLinkAtPoint, getLinkedObjects, getLinkOutline } from "@kladodraw/kladodraw/element/linkedDrawing";
import type { LinkedObject } from "@kladodraw/kladodraw/element/linkedDrawing";
import type { ElementsMap } from "@kladodraw/kladodraw/element/types";
import type { AppState, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { arrayToMap } from "@kladodraw/kladodraw/utils";
import type { Storage } from "../api";
import { labelOf } from "../components/StorageSwitch";
import { titleOf } from "../names";
import { highlightFor } from "./highlight";
import { toTarget } from "./linked-drawing";
import type { Target } from "./linked-drawing";

interface Props {
  editor: KladodrawImperativeAPI;
  /** The element around the canvas. */
  area: RefObject<HTMLDivElement | null>;
  storage: Storage;
  onFollow: (target: Target) => void;
}

const LONGEST_CLICK_MOVE = 5;
const EXTRA_WIDTH = 1.5;

const isIdle = (state: AppState) =>
  (state.activeTool.type === "selection" || state.viewModeEnabled) &&
  !state.editingTextElement && !state.editingLinearElement && !state.croppingElementId && !state.contextMenu;

const sceneOf = (editor: KladodrawImperativeAPI) => {
  const elements = editor.getSceneElements();
  return { elements, map: arrayToMap(elements) as unknown as ElementsMap };
};

const linkAt = (editor: KladodrawImperativeAPI, event: PointerEvent) => {
  const state = editor.getAppState();
  if (!isIdle(state) || !(event.target instanceof HTMLCanvasElement)) {
    return null;
  }
  const { x, y } = viewportCoordsToSceneCoords(event, state);
  const { elements, map } = sceneOf(editor);
  return getLinkAtPoint(elements, map, x, y, state.zoom.value);
};

/**
 * Shows the link under the pointer, and opens it with a click on its text. It is
 * drawn above the canvas, so hovering never draws the drawing again.
 */
export const LinkLayer = ({ editor, area, storage, onFollow }: Props) => {
  const [, render] = useReducer((count: number) => count + 1, 0);
  const hovered = useRef<string | null>(null);
  const shown = useRef<LinkedObject[]>([]);
  const follow = useRef(onFollow);
  follow.current = onFollow;

  useEffect(() => {
    const element = area.current!;
    let frame = 0;
    let moved: PointerEvent | null = null;
    let pressed: { x: number; y: number; textId: string } | null = null;

    const update = () => {
      frame = 0;
      if (moved && !moved.buttons) {
        const hit = linkAt(editor, moved);
        hovered.current = hit?.object.members[0].id ?? null;
        element.toggleAttribute("data-over-link", !!hit?.text);
      }
      const { selectedElementIds } = editor.getAppState();
      const before = shown.current.length;
      shown.current = getLinkedObjects(editor.getSceneElements()).filter(({ members }) =>
        members.some(({ id }) => id === hovered.current || selectedElementIds[id]),
      );
      if (before || shown.current.length) {
        render();
      }
    };
    const schedule = () => {
      frame ||= requestAnimationFrame(update);
    };
    const onMove = (event: PointerEvent) => {
      moved = event;
      schedule();
    };
    const onLeave = () => {
      moved = null;
      hovered.current = null;
      element.removeAttribute("data-over-link");
      schedule();
    };
    const onDown = (event: PointerEvent) => {
      const isPlain = event.button === 0 && event.isPrimary && !event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey;
      const hit = isPlain ? linkAt(editor, event) : null;
      pressed = hit?.text ? { x: event.clientX, y: event.clientY, textId: hit.text.id } : null;
    };
    const onUp = (event: PointerEvent) => {
      const start = pressed;
      pressed = null;
      if (!start || Math.hypot(event.clientX - start.x, event.clientY - start.y) > LONGEST_CLICK_MOVE) {
        return;
      }
      const hit = linkAt(editor, event);
      if (hit?.text?.id === start.textId) {
        setTimeout(() => follow.current(toTarget(hit))); // after the editor finished the click
      }
    };

    const stop = editor.onChange(schedule);
    element.addEventListener("pointermove", onMove, true);
    element.addEventListener("pointerleave", onLeave);
    element.addEventListener("pointerdown", onDown, true);
    element.addEventListener("pointerup", onUp, true);
    return () => {
      stop();
      cancelAnimationFrame(frame);
      element.removeEventListener("pointermove", onMove, true);
      element.removeEventListener("pointerleave", onLeave);
      element.removeEventListener("pointerdown", onDown, true);
      element.removeEventListener("pointerup", onUp, true);
    };
  }, [editor, area]);

  if (!shown.current.length) {
    return null;
  }
  const { scrollX, scrollY, zoom } = editor.getAppState();
  const { map } = sceneOf(editor);
  const hoveredObject = shown.current.find(({ members }) => members.some(({ id }) => id === hovered.current));
  const [x1, y1, x2] = hoveredObject ? getCommonBounds(hoveredObject.members) : [0, 0, 0];

  return (
    <>
      <svg className="link-layer" aria-hidden="true">
        <g transform={`scale(${zoom.value}) translate(${scrollX} ${scrollY})`}>
          {shown.current.map((object) => {
            const { path, angle, x, y, center, strokeWidth, strokeColor } = getLinkOutline(object, map);
            return (
              <path
                key={object.members[0].id}
                d={path}
                transform={`translate(${x} ${y}) rotate(${angle} ${center[0]} ${center[1]})`}
                stroke={highlightFor(strokeColor)}
                strokeWidth={strokeWidth + EXTRA_WIDTH}
              />
            );
          })}
        </g>
      </svg>
      {hoveredObject && (
        <div
          className="link-name"
          role="tooltip"
          style={{
            left: ((x1 + x2) / 2 + scrollX) * zoom.value,
            top: Math.max(30, (y1 + scrollY) * zoom.value - 8),
          }}
        >
          {titleOf(hoveredObject.name)}
          {(hoveredObject.storage ?? storage) !== storage && <span> in {labelOf(hoveredObject.storage!)}</span>}
        </div>
      )}
    </>
  );
};
