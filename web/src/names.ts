import { api, ApiError, EXTENSION } from "./api";

export const titleOf = (name: string) => name.slice(0, -EXTENSION.length);
export const nameOf = (title: string) => title.trim() + EXTENSION;

/** Turns the name of an imported file into one that works on every system. */
export const titleFromFile = (fileName: string) =>
  fileName
    .replace(/(\.kladodraw)?\.\w+$/i, "")
    .replace(/[<>:"/\\|?*]/g, "-")
    .replace(/^[.\s]+|[.\s]+$/g, "")
    .slice(0, 80) || "Untitled";

/** Creates a drawing under a free name, such as "Untitled 2". */
export const createUnder = async (title: string, content: string) => {
  for (let number = 1; ; number++) {
    const name = nameOf(number === 1 ? title : `${title} ${number}`);
    try {
      return { name, revision: await api.create(name, content) };
    } catch (error) {
      if (!(error instanceof ApiError && error.code === "exists")) {
        throw error;
      }
    }
  }
};

/** How sync tools name the second file when both sides changed a drawing. */
const COPY_NAMES: readonly { ending: RegExp; isCertain: boolean }[] = [
  { ending: / \([^()]*conflicted copy[^()]*\)$/i, isCertain: true },
  { ending: / \([^()]*case conflict[^()]*\)$/i, isCertain: true },
  { ending: /_conflict-\d{8}-\d{6}$/, isCertain: true },
  { ending: /\.sync-conflict-\d{8}-\d{6}(-[A-Z0-9]+)?$/, isCertain: true },
  // People use these names too.
  { ending: / \(\d+\)$/, isCertain: false },
  { ending: /-(?=[A-Z0-9-]*[A-Z])[A-Z0-9]{3,}(-[A-Z0-9]+)*$/, isCertain: false },
];

/** Files that look like a second version of this drawing. */
export const copiesOf = (name: string, names: readonly string[]) =>
  names.flatMap((candidate) => {
    const kind = COPY_NAMES.find(({ ending }) => titleOf(candidate).replace(ending, "") === titleOf(name));
    return candidate !== name && kind ? [{ name: candidate, isCertain: kind.isCertain }] : [];
  });

/** Ignores case and accents. Some systems also store an accent as its own letter. */
const plain = (text: string) => text.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();

/** Whether a title has every word of the search, in any order. */
export const matchesSearch = (title: string, search: string) => {
  const text = plain(title);
  return plain(search).split(/\s+/).every((word) => text.includes(word));
};
