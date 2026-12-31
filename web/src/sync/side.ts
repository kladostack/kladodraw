import { restoreAppState, restoreElements } from "@kladodraw/kladodraw";
import type { KladodrawElement } from "@kladodraw/kladodraw/element/types";
import type { AppState, BinaryFiles } from "@kladodraw/kladodraw/types";
import { parseDrawing } from "../drawing";
import type { Unknown } from "../drawing";

export const SAVED_SETTINGS = ["viewBackgroundColor", "gridSize", "gridStep", "gridModeEnabled"] as const;

export type Settings = Pick<AppState, (typeof SAVED_SETTINGS)[number]>;

/** One version of a drawing, as the canvas would hold it. */
export interface Side {
  /** The open drawing also holds its deleted shapes. */
  elements: readonly KladodrawElement[];
  settings: Settings;
  files: BinaryFiles;
  unknown: Unknown;
}

export const settingsOf = (appState: Settings): Settings =>
  Object.fromEntries(SAVED_SETTINGS.map((key) => [key, appState[key]])) as unknown as Settings;

export const readSide = (content: string): Side => {
  const { data, unknown } = parseDrawing(content);
  return {
    elements: restoreElements(data.elements, null, { repairBindings: true }).filter(({ isDeleted }) => !isDeleted),
    settings: settingsOf(restoreAppState(data.appState, null)),
    files: data.files ?? {},
    unknown,
  };
};
