import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { Side } from "./side";

/**
 * Remembers what the saves of this session replaced. A sync tool can put a file
 * in place that was made before it had seen those saves. Without this, shapes
 * missing there would look deleted.
 */
export class SaveLog {
  private count = 0;
  private last: Map<string, number>;
  private readonly replaced = new Map<string, number>();
  private readonly added = new Map<string, number>();

  constructor(elements: readonly KladodrawElement[]) {
    this.last = this.versionsOf(elements);
  }

  /** Takes the state now, and returns what to call when it was saved. */
  prepare(elements: readonly KladodrawElement[]) {
    const next = this.versionsOf(elements);
    return () => {
      this.count++;
      for (const [id, nonce] of this.last) {
        if (next.get(id) !== nonce) {
          this.replaced.set(`${id} ${nonce}`, this.count);
        }
      }
      for (const id of next.keys()) {
        if (!this.last.has(id)) {
          this.added.set(id, this.count);
        }
      }
      this.last = next;
    };
  }

  /** Continues from a version that came from somewhere else. */
  accept(elements: readonly KladodrawElement[]) {
    this.last = this.versionsOf(elements);
  }

  /** Fills in what the other side had not seen yet, so it does not count as a change. */
  complete(base: Side, theirs: Side): Side {
    const known = new Map(base.elements.map((element) => [element.id, element]));
    let since = Infinity;
    const elements: KladodrawElement[] = [];
    for (const element of theirs.elements) {
      const replaced = this.replaced.get(`${element.id} ${element.versionNonce}`);
      const current = known.get(element.id);
      if (replaced === undefined || current?.versionNonce === element.versionNonce) {
        elements.push(element);
        continue;
      }
      since = Math.min(since, replaced);
      if (current) {
        elements.push(current);
      }
    }
    if (since === Infinity) {
      return theirs;
    }
    const present = new Set(theirs.elements.map(({ id }) => id));
    const unseen = base.elements.filter(({ id }) => !present.has(id) && (this.added.get(id) ?? 0) >= since);
    return { ...theirs, elements: [...elements, ...unseen], files: { ...base.files, ...theirs.files } };
  }

  /** Tells whether shapes that were added and saved here are missing there. */
  isMissingAdded(theirs: Side) {
    const present = new Set(theirs.elements.map(({ id }) => id));
    return [...this.added.keys()].some((id) => this.last.has(id) && !present.has(id));
  }

  private versionsOf(elements: readonly KladodrawElement[]) {
    return new Map(elements.filter(({ isDeleted }) => !isDeleted).map(({ id, versionNonce }) => [id, versionNonce]));
  }
}
