import { hashElementsVersion, loadFromBlob, serializeAsJSON } from "@kladodraw/kladodraw";
import { toCurrentName } from "@kladodraw/compat";
import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { AppState, BinaryFiles, KladodrawInitialDataState } from "@kladodraw/kladodraw/types";
import { UnreadableDrawing } from "./unreadable";

type Json = Record<string, unknown>;

export interface Scene {
  elements: readonly KladodrawElement[];
  appState: AppState;
  files: BinaryFiles;
}

/** What this version does not understand. It is written back on every save. */
export interface Unknown {
  document: Json;
  appState: Json;
  elements: Json[];
  files: Json;
}

const DOCUMENT_KEYS = new Set(["type", "source", "elements", "appState", "files"]);
const APP_STATE_KEYS = new Set(["gridSize", "gridStep", "gridModeEnabled", "viewBackgroundColor"]);
// "draw" and "selection" come from very old files and are handled by the engine.
const ELEMENT_TYPES = new Set([
  "arrow", "diamond", "draw", "ellipse", "embeddable", "frame", "freedraw", "iframe",
  "image", "line", "magicframe", "rectangle", "selection", "text",
]);

const isObject = (value: unknown): value is Json =>
  typeof value === "object" && value !== null && !Array.isArray(value);

const without = (value: Json, known: Set<string>): Json =>
  Object.fromEntries(Object.entries(value).filter(([key]) => !known.has(key)));

const parseDocument = (content: string) => {
  let document: unknown;
  try {
    document = JSON.parse(content);
  } catch {
    throw new UnreadableDrawing();
  }
  const valid =
    isObject(document) &&
    toCurrentName(document.type) === "kladodraw" &&
    Array.isArray(document.elements) &&
    document.elements.every(isObject) &&
    (document.appState == null || isObject(document.appState)) &&
    (document.files == null || isObject(document.files));
  if (!valid) {
    throw new UnreadableDrawing();
  }
  return document as Json & { elements: Json[]; appState?: Json; files?: Json };
};

export const parseDrawing = (content: string): { data: KladodrawInitialDataState; unknown: Unknown } => {
  const document = parseDocument(content);
  const appState = document.appState ?? {};
  const files = document.files ?? {};
  const isKnown = (element: Json) => ELEMENT_TYPES.has(element.type as string);
  const elements = document.elements.filter((element) => !isKnown(element));
  return {
    data: { elements: document.elements.filter(isKnown), appState, files } as unknown as KladodrawInitialDataState,
    unknown: {
      document: without(document, DOCUMENT_KEYS),
      appState: without(appState, APP_STATE_KEYS),
      elements,
      files: Object.fromEntries(
        elements
          .map((element) => element.fileId as string)
          .filter((id) => id in files)
          .map((id) => [id, files[id]]),
      ),
    },
  };
};

export const serializeDrawing = ({ elements, appState, files }: Scene, unknown: Unknown): string => {
  const content = serializeAsJSON(elements, appState, files, "local");
  const { link } = unknown.document;
  // Most drawings hold nothing else, and parsing a large one again takes time.
  const nothingElse =
    Object.keys(unknown.document).every((key) => key === "version" || key === "link") &&
    !Object.keys(unknown.appState).length &&
    !unknown.elements.length;
  if (nothingElse) {
    return link === undefined ? content : content.replace("{", () => `{\n  "link": ${JSON.stringify(link)},`);
  }
  const document = JSON.parse(content);
  return JSON.stringify(
    {
      ...document,
      ...unknown.document,
      elements: [...document.elements, ...unknown.elements],
      appState: { ...unknown.appState, ...document.appState },
      files: { ...unknown.files, ...document.files },
    },
    null,
    2,
  );
};

export const EMPTY_DRAWING = JSON.stringify(
  { type: "kladodraw", version: 2, source: "kladodraw", elements: [], appState: {}, files: {} },
  null,
  2,
);

/** The page that a drawing belongs to. Older versions keep it as an unknown field. */
export const linkOf = ({ document: { link } }: Unknown) => (typeof link === "string" ? link : "");

export const withLink = (unknown: Unknown, link: string): Unknown => {
  const { link: _, ...document } = unknown.document;
  return { ...unknown, document: link ? { ...document, link } : document };
};

/** Changes whenever something that is saved changes. */
export const fingerprintOf = ({ elements, appState, files }: Scene) =>
  [
    hashElementsVersion(elements),
    elements.length,
    Object.keys(files).length,
    appState.viewBackgroundColor,
    appState.gridSize,
    appState.gridStep,
    appState.gridModeEnabled,
  ].join("|");

/** Reads a drawing file, or an exported image that holds its drawing. */
export const importDrawing = async (file: File): Promise<string> => {
  if (/\.(png|svg)$/i.test(file.name)) {
    try {
      const { elements, appState, files } = await loadFromBlob(file, null, null);
      return serializeAsJSON(elements, appState, files, "local");
    } catch {
      throw new UnreadableDrawing();
    }
  }
  return JSON.stringify({ ...parseDocument(await file.text()), type: "kladodraw" }, null, 2);
};

export const hasShapes = (content: string) => (JSON.parse(content).elements?.length ?? 0) > 0;
