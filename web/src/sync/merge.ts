import { bumpVersion, isLinearElement } from "@kladodraw/kladodraw";
import { isAutoCurve } from "@kladodraw/kladodraw/element/autoCurve";
import { getGlobalFixedPointForBindableElement } from "@kladodraw/kladodraw/element/binding";
import { updateElbowArrowPoints } from "@kladodraw/kladodraw/element/elbowArrow";
import { LinearElementEditor } from "@kladodraw/kladodraw/element/linearElementEditor";
import { redrawTextBoundingBox } from "@kladodraw/kladodraw/element/textElement";
import { isBindableElement, isElbowArrow, isTextElement } from "@kladodraw/kladodraw/element/typeChecks";
import type { KladodrawElement, KladodrawLinearElement } from "@kladodraw/kladodraw/element/types";
import { pointDistance } from "@kladodraw/math";
import type { Unknown } from "../drawing";
import { changedFields, isSame, isSameShape } from "./compare";
import { SAVED_SETTINGS } from "./side";
import type { Settings, Side } from "./side";

export interface Merged {
  /** Holds shapes that are deleted now too, so that undo can bring them back. */
  drawing: Side;
  /** How many shapes differ on both sides. */
  conflicts: number;
  /** What both sides changed for the whole drawing. */
  settings: DrawingSetting[];
  differsFromMine: boolean;
  differsFromTheirs: boolean;
}

/** Settings that are worth a message when only one version can stay. */
export type DrawingSetting = "background" | "link";

type Shapes = Map<string, KladodrawElement>;

const ENDS = ["startBinding", "endBinding"] as const;
const LINE_GEOMETRY = new Set([
  "x", "y", "width", "height", "points", "startBinding", "endBinding", "fixedSegments", "startIsSpecial", "endIsSpecial",
]);
const LABEL_GEOMETRY = new Set(["x", "y", "width", "height", "angle", "text"]);
const TOLERANCE = 0.5;

const byId = (elements: readonly KladodrawElement[]): Shapes =>
  new Map(elements.filter(({ isDeleted }) => !isDeleted).map((element) => [element.id, element]));

const spotOf = (binding: KladodrawLinearElement["startBinding"]) =>
  (binding as { fixedPoint?: [number, number] } | null)?.fixedPoint;

const pointsOf = (line: KladodrawLinearElement, shapes: Shapes) =>
  LinearElementEditor.getPointsGlobalCoordinates(line as any, shapes as any);

/**
 * Tells whether a line or a label only followed the shape it belongs to. That is
 * no change by the user, so it never causes a conflict.
 */
const onlyFollowed = (now: KladodrawElement, before: KladodrawElement, shapes: Shapes, shapesBefore: Shapes) => {
  const leftFrame = before.frameId && !now.frameId && !shapes.has(before.frameId);
  const fields = changedFields(now, before).filter((field) => !(leftFrame && field === "frameId"));
  if (fields.length === 0) {
    return true;
  }
  if (isTextElement(now) && isTextElement(before)) {
    return before.containerId !== null && fields.every((field) => LABEL_GEOMETRY.has(field));
  }
  if (!isLinearElement(now) || !isLinearElement(before) || !fields.every((field) => LINE_GEOMETRY.has(field))) {
    return false;
  }
  const isAttached = ENDS.map((end) => {
    const spot = before[end];
    const spotNow = now[end];
    if (!spot || !spotNow) {
      return { was: !!spot, same: !spotNow && (!spot || !shapes.has(spot.elementId)) };
    }
    const [from, to] = [spotOf(spot), spotOf(spotNow)];
    const same =
      spot.elementId === spotNow.elementId &&
      (!from || !to || (Math.abs(from[0] - to[0]) < 1e-4 && Math.abs(from[1] - to[1]) < 1e-4));
    return { was: true, same };
  });
  if (!isAttached.every(({ same }) => same) || !isAttached.some(({ was }) => was)) {
    return false;
  }
  const points = pointsOf(now, shapes);
  const pointsBefore = pointsOf(before, shapesBefore);
  const stayed = (index: number, indexBefore = index) =>
    pointDistance(points[index], pointsBefore[indexBefore]) < TOLERANCE;
  const last = points.length - 1;
  const lastBefore = pointsBefore.length - 1;
  if ((!isAttached[0].was && !stayed(0)) || (!isAttached[1].was && !stayed(last, lastBefore))) {
    return false;
  }
  if (isElbowArrow(now)) {
    // Its corners are calculated, except for the parts that the user fixed.
    const fixed = (line: KladodrawElement) => (line as any).fixedSegments?.length ?? 0;
    return fixed(now) === fixed(before);
  }
  if (isAutoCurve(now)) {
    return true; // the points between the ends are calculated
  }
  return last === lastBefore && points.every((_point, index) => index === 0 || index === last || stayed(index));
};

/** Three lists that only gain and lose items. */
const mergeLinks = (
  base: KladodrawElement["boundElements"],
  mine: KladodrawElement["boundElements"],
  theirs: KladodrawElement["boundElements"],
) => {
  const has = (list: KladodrawElement["boundElements"], id: string) => !!list?.some((item) => item.id === id);
  return [
    ...(mine ?? []).filter(({ id }) => has(theirs, id) || !has(base, id)),
    ...(theirs ?? []).filter(({ id }) => !has(mine, id) && !has(base, id)),
  ];
};

/**
 * Merges two versions that both come from `base`. Without a base nobody knows
 * what was deleted, so everything is kept and the newest version of a shape wins.
 */
export const mergeDrawings = (base: Side | null, mine: Side, theirs: Side): Merged => {
  const old = byId(base?.elements ?? []);
  const ours = byId(mine.elements);
  const others = byId(theirs.elements);
  const result: Shapes = new Map();
  const conflicts = new Set<string>();

  for (const id of new Set([...ours.keys(), ...others.keys()])) {
    const b = old.get(id);
    const m = ours.get(id);
    const t = others.get(id);
    if (m && t) {
      result.set(id, pick(b, m, t));
    } else if (!b) {
      result.set(id, (m ?? t)!);
    } else {
      // Deleted on one side. It stays deleted, unless the other side edited it.
      const rest = (m ?? t)!;
      if (!onlyFollowed(rest, b, m ? ours : others, old)) {
        conflicts.add(id);
        result.set(id, rest);
      }
    }
  }

  function pick(b: KladodrawElement | undefined, m: KladodrawElement, t: KladodrawElement) {
    if (!changedFields(m, t).length) {
      return combine(m, b, m, t);
    }
    if (!base) {
      conflicts.add(m.id);
      return combine(t.updated > m.updated ? t : m, b, m, t);
    }
    if (b) {
      const isMineUnchanged = m.versionNonce === b.versionNonce && m.version === b.version;
      if (isMineUnchanged || !changedFields(m, b).length) {
        return combine(t, b, m, t);
      }
      if (!changedFields(t, b).length || onlyFollowed(t, b, others, old)) {
        return combine(m, b, m, t);
      }
      if (onlyFollowed(m, b, ours, old)) {
        return combine(t, b, m, t);
      }
    }
    conflicts.add(m.id);
    return combine(m, b, m, t);
  }

  /** Adds what other shapes changed on it to the version that was picked. */
  function combine(picked: KladodrawElement, b: KladodrawElement | undefined, m: KladodrawElement, t: KladodrawElement) {
    const index = b && m.index === b.index ? t.index : m.index;
    const boundElements = mergeLinks(b?.boundElements ?? null, m.boundElements, t.boundElements);
    const merged = { ...picked, index, boundElements } as KladodrawElement;
    return [m, t].find((side) => isSameShape(side, merged)) ?? merged;
  }

  /** A copy that can be changed. The versions of both sides stay as they are. */
  const own = <T extends KladodrawElement>(element: T): T => {
    const current = result.get(element.id) as T;
    if (current !== ours.get(element.id) && current !== others.get(element.id)) {
      return current;
    }
    const copy = { ...current };
    result.set(element.id, copy);
    return copy;
  };

  /** Shapes that come from one side together already fit to each other. */
  const fitTogether = (...elements: (KladodrawElement | undefined)[]) =>
    [ours, others].some((side) =>
      elements.every((element) => {
        const original = element && side.get(element.id);
        return !element || (original && !changedFields(original, element).length);
      }),
    );

  // A shape and its label are deleted together, so they come back together.
  for (const id of conflicts) {
    const element = result.get(id)!;
    const side = ours.has(id) ? ours : others;
    const partners = isTextElement(element)
      ? [element.containerId]
      : (element.boundElements ?? []).filter(({ type }) => type === "text").map((item) => item.id);
    for (const partner of partners) {
      const lost = partner && !result.has(partner) && side.get(partner);
      if (lost && !(side === ours ? others : ours).has(id)) {
        result.set(lost.id, lost);
      }
    }
  }

  for (const element of [...result.values()]) {
    if (element.frameId && !result.has(element.frameId)) {
      (own(element) as any).frameId = null;
    }
    const before = old.get(element.id);
    // Its frame was deleted on one side and kept because of the other.
    if (before?.frameId && !element.frameId && result.has(before.frameId) && !fitTogether(element, result.get(before.frameId))) {
      (own(element) as any).frameId = before.frameId;
    }
    if (isTextElement(element) && element.containerId && !result.has(element.containerId)) {
      (own(element) as any).containerId = null;
    }
    if (isLinearElement(element)) {
      for (const end of ENDS) {
        const binding = element[end];
        const bindingBefore = before && isLinearElement(before) ? before[end] : null;
        if (binding && !result.has(binding.elementId)) {
          (own(element) as any)[end] = null;
        } else if (!binding && bindingBefore) {
          // The line was detached only because its shape was deleted.
          const shape = result.get(bindingBefore.elementId);
          const from = [ours, others].find((side) => side.get(element.id) && !changedFields(side.get(element.id)!, element).length);
          if (shape && from && !from.has(shape.id)) {
            (own(element) as any)[end] = bindingBefore;
          }
        }
      }
    }
  }

  // Both ends of every link have to know each other.
  for (const element of [...result.values()]) {
    const gone = (element.boundElements ?? []).filter(({ id }) => !result.has(id) && (ours.has(id) || others.has(id)));
    if (gone.length) {
      const changed = own(element) as any;
      changed.boundElements = changed.boundElements.filter((item: { id: string }) => !gone.some(({ id }) => id === item.id));
    }
    const targets = isTextElement(element)
      ? [element.containerId]
      : isLinearElement(element)
        ? [element.startBinding?.elementId, element.endBinding?.elementId]
        : [];
    for (const target of targets) {
      const shape = target && result.get(target);
      if (shape && !shape.boundElements?.some(({ id }) => id === element.id)) {
        (own(shape) as any).boundElements = [
          ...(result.get(shape.id)!.boundElements ?? []),
          { id: element.id, type: isTextElement(element) ? "text" : "arrow" },
        ];
      }
    }
  }

  const map = result as any;
  const placeLabel = (label: KladodrawElement) => {
    const container = isTextElement(label) && label.containerId && result.get(label.containerId);
    if (container) {
      redrawTextBoundingBox(own(label) as any, own(container), map, false);
    }
  };
  const labels = [...result.values()].filter((element) => {
    const container = isTextElement(element) && element.containerId && result.get(element.containerId);
    return container && !fitTogether(element, container);
  });
  const isOnLine = (label: KladodrawElement) => isLinearElement(result.get((label as any).containerId));
  labels.filter((label) => !isOnLine(label)).forEach(placeLabel);

  // The place of an end on its shape wins over where the line was.
  const placedAgain = new Set<string>();
  for (const line of [...result.values()]) {
    if (!isLinearElement(line)) {
      continue;
    }
    const shapes = ENDS.map((end) => line[end] && result.get(line[end]!.elementId));
    if (!shapes.some(Boolean) || fitTogether(line, ...shapes.map((shape) => shape ?? undefined))) {
      continue;
    }
    const points = pointsOf(line, result);
    const moved = ENDS.flatMap((end, side) => {
      const shape = shapes[side];
      const spot = spotOf(line[end]);
      const index = side === 0 ? 0 : points.length - 1;
      if (!shape || !spot || !isBindableElement(shape)) {
        return [];
      }
      const target = getGlobalFixedPointForBindableElement(spot, shape);
      return pointDistance(points[index], target) < 0.01
        ? []
        : [{ index, point: LinearElementEditor.pointFromAbsoluteCoords(line as any, target, map) }];
    });
    if (!moved.length) {
      continue;
    }
    const changed = own(line);
    placedAgain.add(line.id);
    if (isElbowArrow(changed)) {
      const at = (index: number) => moved.find((item) => item.index === index)?.point ?? changed.points[index];
      Object.assign(
        changed,
        updateElbowArrowPoints({ ...changed }, map, { points: [at(0), at(changed.points.length - 1)] }),
      );
    } else {
      LinearElementEditor.movePoints(changed as any, moved);
    }
  }
  [...result.values()]
    .filter((element) => isTextElement(element) && element.containerId && isOnLine(element))
    .filter((label) => labels.some(({ id }) => id === label.id) || placedAgain.has((label as any).containerId))
    .forEach(placeLabel);

  let differsFromMine = false;
  let differsFromTheirs = result.size !== others.size;
  const elements: KladodrawElement[] = [];
  for (const element of result.values()) {
    const m = ours.get(element.id);
    const t = others.get(element.id);
    const isMine = !!m && isSameShape(m, element);
    differsFromMine ||= !isMine;
    differsFromTheirs ||= !t || !isSameShape(t, element);
    // The canvas only notices a change that has a higher version.
    const highest = Math.max(m?.version ?? 0, t?.version ?? 0);
    elements.push(
      isMine ? m : element === t && t.version > (m?.version ?? 0) ? t : bumpVersion({ ...element }, highest),
    );
  }
  for (const element of mine.elements) {
    if (!result.has(element.id)) {
      const isNew = !element.isDeleted;
      differsFromMine ||= isNew;
      elements.push(isNew ? bumpVersion({ ...element, isDeleted: true }) : element);
    }
  }
  // A shape that both sides or the other side brought back replaces a deleted one.
  const deletedVersion = new Map(mine.elements.filter(({ isDeleted }) => isDeleted).map(({ id, version }) => [id, version]));
  elements.forEach((element, position) => {
    const version = element.isDeleted ? undefined : deletedVersion.get(element.id);
    if (version !== undefined && element.version <= version) {
      elements[position] = bumpVersion({ ...element }, version);
    }
  });

  const settings = {} as Record<string, unknown>;
  const both: DrawingSetting[] = [];
  for (const key of SAVED_SETTINGS) {
    const [m, t] = [mine.settings[key], theirs.settings[key]];
    const useTheirs = !!base && isSame(m, base.settings[key]);
    settings[key] = useTheirs ? t : m;
    if (key === "viewBackgroundColor" && !useTheirs && m !== t && (!base || t !== base.settings[key])) {
      both.push("background");
    }
    differsFromMine ||= !isSame(settings[key], m);
    differsFromTheirs ||= !isSame(settings[key], t);
  }

  const unknown = mergeUnknown(base?.unknown, mine.unknown, theirs.unknown, conflicts);
  const link = theirs.unknown.document.link;
  if (link && link !== unknown.document.link && (!base || link !== base.unknown.document.link)) {
    both.push("link");
  }
  return {
    drawing: {
      elements: inOrder(elements),
      settings: settings as unknown as Settings,
      files: { ...theirs.files, ...mine.files },
      unknown,
    },
    conflicts: conflicts.size,
    settings: both,
    differsFromMine: differsFromMine || !isSame(unknown, mine.unknown),
    differsFromTheirs: differsFromTheirs || !isSame(unknown, theirs.unknown),
  };
};

const inOrder = (elements: KladodrawElement[]) =>
  elements
    .map((element, position) => ({ element, position }))
    .sort((a, b) => {
      const [left, right] = [a.element.index, b.element.index];
      if (left && right && left !== right) {
        return left < right ? -1 : 1;
      }
      return left && right ? (a.element.id < b.element.id ? -1 : 1) : a.position - b.position;
    })
    .map(({ element }) => element);

type Json = Record<string, unknown>;

/** Merges what this version of the app does not know. Mine wins when both changed. */
const mergeUnknown = (base: Unknown | undefined, mine: Unknown, theirs: Unknown, conflicts: Set<string>): Unknown => {
  const mergeKeys = (b: Json, m: Json, t: Json, onBoth?: (key: string) => void): Json => {
    const merged: Json = {};
    for (const key of new Set([...Object.keys(m), ...Object.keys(t)])) {
      const isMineChanged = !base ? key in m : !isSame(m[key], b[key]);
      const isTheirsChanged = !base ? key in t : !isSame(t[key], b[key]);
      let value = isMineChanged ? m[key] : t[key];
      if (isMineChanged && isTheirsChanged && !isSame(m[key], t[key])) {
        value ??= t[key];
        onBoth?.(key);
      }
      if (value !== undefined) {
        merged[key] = value;
      }
    }
    return merged;
  };
  const list = (unknown: Unknown | undefined): Json =>
    Object.fromEntries((unknown?.elements ?? []).map((element, index) => [String(element.id ?? `#${index}`), element]));
  return {
    document: mergeKeys(base?.document ?? {}, mine.document, theirs.document),
    appState: mergeKeys(base?.appState ?? {}, mine.appState, theirs.appState),
    elements: Object.values(
      mergeKeys(list(base), list(mine), list(theirs), (id) => conflicts.add(id)),
    ) as Json[],
    files: { ...theirs.files, ...mine.files },
  };
};
