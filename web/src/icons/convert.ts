import { CaptureUpdateAction, getCommonBounds, newElementWith } from "@kladodraw/kladodraw";
import { getLinkedDrawing } from "@kladodraw/kladodraw/element/linkedDrawing";
import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { api } from "../api";
import { labelBelow } from "../links/linked-drawing";
import { fetchSets, SINGLE_FILES } from "./icon-set";
import { newImage, toFile } from "./place";
import { findOuter, ONE_OUTER_SHAPE, PADDING, rebind, toPictures } from "./shape-icon";

/** A set and one of its folders. */
export interface Section {
  set: string;
  category: string;
}

const sameName = (a: string, b: string) => a.localeCompare(b, undefined, { sensitivity: "accent" }) === 0;

/** Saves the shapes as an icon, and puts the icon in their place. */
export const convertToIcon = async (
  editor: KladodrawImperativeAPI,
  ids: readonly string[],
  name: string,
  section: Section,
) => {
  const shapes = editor.getSceneElements().filter(({ id }) => ids.includes(id));
  const outer = findOuter(shapes);
  if (!outer) {
    throw new Error(ONE_OUTER_SHAPE);
  }
  const { canvas, stored } = await toPictures(shapes, outer, editor.getFiles());
  const file = await toFile(canvas.dataURL);
  await editor.loadFiles([file]);

  const { sets } = await fetchSets();
  const set = sets.find(({ id }) => id === section.set) ?? (section.set === SINGLE_FILES.id ? { ...SINGLE_FILES, icons: [] } : null);
  if (!set) {
    throw new Error("This section was removed. Choose another one.");
  }
  if (set.icons.some((icon) => icon.category === section.category && sameName(icon.name, name))) {
    throw new Error("This section already has an icon with this name.");
  }
  await api.saveIconSet(set.id, { name: set.name, icons: [...set.icons, { name, category: section.category, ...stored }] });

  // Another copy of the app can have changed the shapes in the meantime.
  const current = editor.getSceneElementsIncludingDeleted();
  const isUnchanged = shapes.every((shape) => current.some(({ id, version, isDeleted }) => id === shape.id && version === shape.version && !isDeleted));
  if (!isUnchanged) {
    return { isReplaced: false };
  }
  const removed = new Set(ids);
  const [x1, y1] = getCommonBounds(shapes.filter((shape) => getLinkedDrawing(shape)?.part !== "label"));
  // A group stays only when it also holds something else.
  const groupIds = outer.groupIds.filter((group) =>
    current.some(({ id, isDeleted, groupIds }) => !isDeleted && !removed.has(id) && groupIds.includes(group)),
  );
  const link = getLinkedDrawing(outer);
  const target = link && { name: link.name, ...(link.storage && { storage: link.storage }) };
  const linkGroup = target && !groupIds.length ? [crypto.randomUUID()] : groupIds;
  const image = newImage(file.id, {
    ...canvas,
    x: x1 - PADDING,
    y: y1 - PADDING,
    groupIds: linkGroup,
    frameId: outer.frameId,
    link: outer.link,
    customData: target ? { linkedDrawing: target } : {},
  });
  const arrows = current.filter(
    (element) =>
      !element.isDeleted &&
      !removed.has(element.id) &&
      element.type === "arrow" &&
      [element.startBinding, element.endBinding].some((binding) => binding && removed.has(binding.elementId)),
  );
  const attached = arrows
    .filter((arrow) => arrow.type === "arrow" && [arrow.startBinding, arrow.endBinding].some((binding) => binding?.elementId === outer.id))
    .map(({ id }) => ({ id, type: "arrow" as const }));
  const icon = { ...image, boundElements: attached } as KladodrawElement;
  const label = target && labelBelow(editor, target, [icon], { frameId: icon.frameId, groupIds: linkGroup });
  const last = current.findLastIndex(({ id }) => removed.has(id));
  editor.updateScene({
    elements: current.flatMap((element, index) => {
      const next = removed.has(element.id)
        ? newElementWith(element, { isDeleted: true })
        : arrows.includes(element)
          ? rebind(element as any, removed, outer, icon)
          : element;
      return index === last ? [next, icon, ...(label ? [label] : [])] : [next];
    }),
    appState: { selectedElementIds: { [icon.id]: true }, selectedGroupIds: {}, editingGroupId: null },
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
  return { isReplaced: true };
};
