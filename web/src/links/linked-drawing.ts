import { CaptureUpdateAction, getCommonBounds, newElementWith } from "@kladodraw/kladodraw";
import { getLinkAtPoint, getLinkedDrawing, getLinkedObjects, getObjectOfText } from "@kladodraw/kladodraw/element/linkedDrawing";
import type { LinkedDrawing, LinkHit } from "@kladodraw/kladodraw/element/linkedDrawing";
import { newTextElement } from "@kladodraw/kladodraw/element/newElement";
import { getBoundTextMaxHeight, redrawTextBoundingBox } from "@kladodraw/kladodraw/element/textElement";
import { isTextBindableContainer } from "@kladodraw/kladodraw/element/typeChecks";
import type {
  ElementsMap, KladodrawElement, KladodrawTextElement, KladodrawTextElementWithContainer, NonDeletedKladodrawElement,
} from "@kladodraw/kladodraw/element/types";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { arrayToMap, getFontString } from "@kladodraw/kladodraw/utils";
import type { Storage } from "../api";
import { titleOf } from "../names";

/** What a link is put on. The ids stay valid while a dialog is open. */
export interface Target {
  ids: readonly string[];
  isGroup: boolean;
  /** The file name of the linked drawing, or "" without a link. */
  name: string;
  /** Where the linked drawing is, unless it is the same place. */
  storage?: Storage;
  /** The text that works as the link, if there is one. */
  textId: string | null;
}

const FONT_SIZES = [20, 16, 12];
const LABEL_GAP = 8;

const outermostGroup = ({ groupIds }: KladodrawElement) => groupIds[groupIds.length - 1];
const isText = (element: KladodrawElement): element is KladodrawTextElement => element.type === "text";

const textOf = (elements: readonly NonDeletedKladodrawElement[], map: ElementsMap, ids: readonly string[]) => {
  const objects = getLinkedObjects(elements);
  return elements.find(
    (element): element is NonDeletedKladodrawElement & KladodrawTextElement =>
      isText(element) && !!getObjectOfText(element, objects, map)?.members.some(({ id }) => ids.includes(id)),
  );
};

export const toTarget = ({ object, text }: LinkHit): Target => ({
  ids: object.members.map(({ id }) => id),
  isGroup: object.isGroup,
  name: object.name,
  storage: object.storage,
  textId: text?.id ?? null,
});

/** The object that belongs to a right click on this element. */
export const targetAt = (
  editor: KladodrawImperativeAPI,
  element: NonDeletedKladodrawElement,
  point: { x: number; y: number },
): Target => {
  const elements = editor.getSceneElements();
  const map = arrayToMap(elements) as unknown as ElementsMap;
  const hit = getLinkAtPoint(elements, map, point.x, point.y, editor.getAppState().zoom.value);
  if (hit) {
    const target = toTarget(hit);
    return { ...target, textId: target.textId ?? textOf(elements, map, target.ids)?.id ?? null };
  }
  const container = isText(element) && element.containerId ? map.get(element.containerId) ?? element : element;
  const group = outermostGroup(container);
  const members = group ? elements.filter((member) => outermostGroup(member) === group) : [];
  // An object in the group that has its own link keeps it.
  const isGroup = members.length > 1 && !members.some(getLinkedDrawing);
  const shapes = isGroup ? members.filter((member) => !isText(member) || !member.containerId) : [container];
  return { ids: shapes.map(({ id }) => id), isGroup, name: "", textId: null };
};

const withLinkTo = <T extends KladodrawElement>(element: T, link: LinkedDrawing | null): T => {
  const { linkedDrawing: _, ...rest } = element.customData ?? {};
  const customData = link ? { ...rest, linkedDrawing: link } : rest;
  return newElementWith(element, { customData } as any);
};

const apply = (editor: KladodrawImperativeAPI, changed: readonly KladodrawElement[], addedAfter = "", added: readonly KladodrawElement[] = []) => {
  const changes = new Map(changed.map((element) => [element.id, element]));
  editor.updateScene({
    elements: editor.getSceneElementsIncludingDeleted().flatMap((element) => {
      const next = changes.get(element.id) ?? element;
      return element.id === addedAfter ? [next, ...added] : [next];
    }),
    captureUpdate: CaptureUpdateAction.IMMEDIATELY,
  });
};

/** The text of a link, for an object that cannot hold text. */
export const labelBelow = (
  editor: KladodrawImperativeAPI,
  link: LinkedDrawing,
  members: readonly KladodrawElement[],
  { gap = LABEL_GAP, ...place }: { gap?: number; frameId: string | null; groupIds: readonly string[] },
) => {
  const { currentItemFontFamily: fontFamily, currentItemStrokeColor: strokeColor } = editor.getAppState();
  const [x1, , x2, y2] = getCommonBounds(members);
  return withLinkTo(
    newTextElement({
      ...place, fontFamily, strokeColor, text: titleOf(link.name), x: (x1 + x2) / 2, y: y2 + gap, textAlign: "center",
    }),
    { ...link, part: "label" },
  );
};

/** Adds the link, or points an existing one to another drawing. Name the storage when it is the other one. */
export const setLink = async (editor: KladodrawImperativeAPI, target: Target, name: string, storage?: Storage) => {
  const link: LinkedDrawing = { name, ...(storage && { storage }) };
  const title = titleOf(name);
  const fontFamily = editor.getAppState().currentItemFontFamily;
  // Measured with another font, the text would get a wrong size.
  await document.fonts.load(getFontString({ fontSize: FONT_SIZES[0], fontFamily }), title).catch(() => {});

  const elements = editor.getSceneElements();
  const map = arrayToMap(elements) as unknown as ElementsMap;
  const members = elements.filter(({ id }) => target.ids.includes(id));
  if (!members.length) {
    return;
  }
  const changed = members.map((member) => withLinkTo(member, { ...link, ...(target.isGroup ? { part: "group" as const } : {}) }));
  const nextMap = arrayToMap(elements.map((element) => changed.find(({ id }) => id === element.id) ?? element)) as unknown as ElementsMap;

  const text = textOf([...nextMap.values()] as NonDeletedKladodrawElement[], nextMap, target.ids)
    ?? (target.textId ? (elements.find(({ id }) => id === target.textId) as KladodrawTextElement | undefined) : undefined);
  if (text) {
    const current = changed.find(({ id }) => id === text.id) ?? text;
    const isLabel = getLinkedDrawing(text)?.part === "label";
    const next = (isLabel ? withLinkTo(current, { ...link, part: "label" }) : { ...current }) as KladodrawTextElement;
    // A name that the user wrote stays.
    const isOldTitle = !!target.name && text.originalText === titleOf(target.name);
    if (isOldTitle) {
      Object.assign(next, newElementWith(next, { originalText: title, text: title }));
      redrawTextBoundingBox(next, text.containerId ? nextMap.get(text.containerId) ?? null : null, nextMap, false);
    }
    const isChanged = isOldTitle || isLabel;
    apply(editor, isChanged ? [...changed.filter(({ id }) => id !== next.id), next] : changed);
    return;
  }

  const last = changed[changed.length - 1];
  const style = {
    text: title,
    fontFamily,
    strokeColor: editor.getAppState().currentItemStrokeColor,
    frameId: last.frameId,
  };
  if (!target.isGroup && isTextBindableContainer(last)) {
    const sizes = FONT_SIZES.map((fontSize) => {
      const container = { ...last }; // every size is tried on its own copy
      const label = newTextElement({
        ...style, fontSize, x: 0, y: 0, textAlign: "center", verticalAlign: "middle",
        containerId: container.id, groupIds: container.groupIds,
      });
      (container as any).boundElements = [...(container.boundElements ?? []), { type: "text", id: label.id }];
      const before = [container.width, container.height];
      const room = getBoundTextMaxHeight(container, label as KladodrawTextElementWithContainer);
      const scene = new Map(nextMap).set(container.id, container as any).set(label.id, label as any) as unknown as ElementsMap;
      redrawTextBoundingBox(label, container, scene, false);
      const fits = container.type === "arrow" || (label.height <= room && container.width === before[0] && container.height === before[1]);
      return { container, label, fits };
    });
    // The shape only grows when even the smallest text does not fit.
    const { container, label } = sizes.find(({ fits }) => fits) ?? sizes[sizes.length - 1];
    apply(editor, [container], container.id, [label]);
    return;
  }

  if (last.type === "frame" || last.type === "magicframe") {
    const label = newTextElement({ ...style, x: last.x + LABEL_GAP, y: last.y + LABEL_GAP, frameId: last.id });
    apply(editor, changed, last.id, [label]);
    return;
  }

  // This object cannot hold text, so the text goes below it and moves with it.
  const group = crypto.randomUUID();
  const hasGroup = members[0].groupIds.length > 0;
  const groupIds = target.isGroup ? [outermostGroup(last)] : hasGroup ? last.groupIds : [group];
  const label = labelBelow(editor, link, members, { gap: target.isGroup ? 2 * LABEL_GAP : LABEL_GAP, frameId: last.frameId, groupIds });
  apply(editor, hasGroup ? changed : changed.map((member) => newElementWith(member, { groupIds })), last.id, [label]);
};

/** The text stays as normal text. */
export const removeLink = (editor: KladodrawImperativeAPI, { ids, textId }: Target) =>
  apply(
    editor,
    editor
      .getSceneElements()
      .filter((element) => getLinkedDrawing(element) && (ids.includes(element.id) || element.id === textId))
      .map((element) => withLinkTo(element, null)),
  );

/** What the user typed on the object, as a name for its new drawing. */
export const wordsOn = (editor: KladodrawImperativeAPI, { ids }: Target) => {
  const texts = (editor.getSceneElements() as readonly KladodrawElement[]).filter(isText);
  const text = texts.find(({ id, containerId }) => ids.includes(id) || (containerId && ids.includes(containerId)));
  return text?.originalText.replace(/\s+/g, " ") ?? "";
};
