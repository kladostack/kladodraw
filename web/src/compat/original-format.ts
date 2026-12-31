/**
 * Opens files and clipboard contents from Excalidraw, the project this drawing
 * engine is based on. This is the only module that knows its names. It only
 * reads them. Everything we write uses our own names.
 */
const CURRENT_NAMES: ReadonlyMap<unknown, string> = new Map([
  ["excalidraw", "kladodraw"],
  ["excalidrawlib", "kladodrawlib"],
  ["excalidraw/clipboard", "kladodraw/clipboard"],
  ["excalidraw-api/clipboard", "kladodraw-api/clipboard"],
  ["application/vnd.excalidraw+json", "application/vnd.kladodraw+json"],
  ["application/vnd.excalidrawlib+json", "application/vnd.kladodrawlib+json"],
]);

/** Translates a data type or media type. Any other value is returned as is. */
export const toCurrentName = <T>(name: T): T | string =>
  CURRENT_NAMES.get(name) ?? name;

export const toCurrentFileName = (name: string) =>
  name.replace(/\.excalidraw(lib)?$/i, ".kladodraw$1");

export const toCurrentSvgPayload = (svg: string) =>
  svg.replace(
    "payload-type:application/vnd.excalidraw+json",
    "payload-type:application/vnd.kladodraw+json",
  );

/** File extensions to offer in a file dialog, besides our own. */
export const ORIGINAL_EXTENSIONS = [".excalidraw"];
