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
