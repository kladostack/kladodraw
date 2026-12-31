import { api } from "../api";
import { copiesOf } from "../names";

/** Drawings that were read already, by name and time of the change. */
const known = new Map<string, Set<string>>();

/** Finds the second files that a sync tool made of a drawing. */
export const findCopies = async (name: string, shapes: () => readonly { id: string }[]): Promise<string[]> => {
  const drawings = await api.list();
  const found: string[] = [];
  for (const copy of copiesOf(name, drawings.map((drawing) => drawing.name))) {
    if (copy.isCertain) {
      found.push(copy.name);
      continue;
    }
    // The name alone does not tell, so both have to share shapes.
    const key = `${copy.name} ${drawings.find((drawing) => drawing.name === copy.name)!.modified}`;
    let ids = known.get(key);
    if (!ids) {
      ids = await idsIn(copy.name);
      known.set(key, ids);
    }
    if (shapes().some(({ id }) => ids.has(id))) {
      found.push(copy.name);
    }
  }
  return found;
};

const idsIn = async (name: string) => {
  try {
    const { elements } = JSON.parse((await api.read(name)).content);
    return new Set<string>(elements.map((element: { id: string }) => element.id));
  } catch {
    return new Set<string>();
  }
};
