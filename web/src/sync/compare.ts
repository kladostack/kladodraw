import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";

/** Equal once saved, so a missing value is the same as an undefined one. */
export const isSame = (a: any, b: any): boolean => {
  if (a === b) {
    return true;
  }
  if (typeof a !== "object" || typeof b !== "object" || !a || !b || Array.isArray(a) !== Array.isArray(b)) {
    return false;
  }
  if (Array.isArray(a)) {
    return a.length === b.length && a.every((value, index) => isSame(value, b[index]));
  }
  for (const key in a) {
    if (!isSame(a[key], b[key])) {
      return false;
    }
  }
  for (const key in b) {
    if (b[key] !== undefined && a[key] === undefined) {
      return false;
    }
  }
  return true;
};

/** These change without the user changing the shape. */
const BOOKKEEPING = new Set(["version", "versionNonce", "updated", "status", "lastCommittedPoint"]);
/** These are merged on their own, because other shapes change them. */
const SHARED = new Set(["index", "boundElements"]);

/** The fields that the user changed. */
export const changedFields = (a: KladodrawElement, b: KladodrawElement): string[] => {
  const changed: string[] = [];
  const left = a as any;
  const right = b as any;
  for (const key in left) {
    if (!BOOKKEEPING.has(key) && !SHARED.has(key) && !isSame(left[key], right[key])) {
      changed.push(key);
    }
  }
  for (const key in right) {
    if (left[key] === undefined && right[key] !== undefined && !BOOKKEEPING.has(key) && !SHARED.has(key) && !(key in left)) {
      changed.push(key);
    }
  }
  return changed;
};

const links = (element: KladodrawElement) => (element.boundElements ?? []).map(({ id }) => id).sort();

export const isSameShape = (a: KladodrawElement, b: KladodrawElement) =>
  a === b || (a.index === b.index && isSame(links(a), links(b)) && changedFields(a, b).length === 0);
