import { bumpVersion, CaptureUpdateAction } from "@kladodraw/kladodraw";
import type { AppState, KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import type { Outcome } from "../autosave";
import type { Scene, Unknown } from "../drawing";
import { mergeDrawings } from "./merge";
import type { Merged } from "./merge";
import { SaveLog } from "./save-log";
import { readSide, settingsOf } from "./side";
import type { Side } from "./side";

/** Connects the canvas with versions of the drawing that come from elsewhere. */
export class OpenDrawingSync {
  private log: SaveLog | null = null;

  constructor(
    private readonly editor: () => KladodrawImperativeAPI | null,
    /** What this version of the app does not know. It changes with a merge. */
    public unknown: Unknown,
    private readonly onUnknown: (unknown: Unknown) => void,
  ) {}

  /** A change from outside must not get between a hand and its shape. */
  isBusy = () => {
    const state = this.editor()?.getAppState();
    return !state || isInUse(state);
  };

  /** Call it for every save, with the state that is being saved. */
  onSave = (scene: Scene) => {
    this.log ??= new SaveLog([]);
    return this.log.prepare(scene.elements);
  };

  onOpened = (scene: Scene) => {
    this.log = new SaveLog(scene.elements);
  };

  merge = (baseContent: string | null, content: string): Outcome<Scene> => {
    const raw = readSide(content);
    const base = baseContent === null ? null : readSide(baseContent);
    const theirs = base && this.log ? this.log.complete(base, raw) : raw;
    const merged = mergeDrawings(base, this.current(), theirs);
    return {
      conflicts: merged.conflicts,
      settings: merged.settings,
      losesMine: !!base && !!this.log?.isMissingAdded(theirs),
      differsFromMine: merged.differsFromMine,
      differsFromTheirs: merged.differsFromTheirs || theirs !== raw,
      apply: () => {
        const scene = this.apply(merged, CaptureUpdateAction.NEVER);
        if (base) {
          this.log?.accept(raw.elements);
        }
        return scene;
      },
    };
  };

  /** Puts an earlier version on the canvas, as a change that can be undone. */
  replace = (content: string): Scene => {
    const mine = this.current();
    const next = readSide(content);
    const versions = new Map(mine.elements.map(({ id, version }) => [id, version]));
    const kept = new Set(next.elements.map(({ id }) => id));
    // Higher versions, so that other copies take it for the change that it is.
    const elements = [
      ...next.elements.map((element) => bumpVersion(element, Math.max(element.version, versions.get(element.id) ?? 0))),
      ...mine.elements
        .filter(({ id }) => !kept.has(id))
        .map((element) => (element.isDeleted ? element : bumpVersion({ ...element, isDeleted: true }))),
    ];
    return this.apply({ drawing: { ...next, elements } }, CaptureUpdateAction.IMMEDIATELY);
  };

  private current(): Side {
    const editor = this.editor()!;
    return {
      elements: editor.getSceneElementsIncludingDeleted(),
      settings: settingsOf(editor.getAppState()),
      files: editor.getFiles(),
      unknown: this.unknown,
    };
  }

  private apply({ drawing }: Pick<Merged, "drawing">, captureUpdate: (typeof CaptureUpdateAction)["NEVER" | "IMMEDIATELY"]): Scene {
    const editor = this.editor()!;
    const { elements, settings, files, unknown } = drawing;
    this.unknown = unknown;
    this.onUnknown(unknown);
    editor.updateScene({ elements, appState: settings as AppState, captureUpdate });
    // After the shapes, because only images that are in use are decoded.
    editor.addFiles(Object.values(files));
    return {
      elements: editor.getSceneElementsIncludingDeleted(),
      // The state of the editor follows only with its next render.
      appState: { ...editor.getAppState(), ...settings },
      files: { ...files, ...editor.getFiles() },
    };
  }
}

const isInUse = (state: AppState) =>
  state.cursorButton === "down" ||
  !!(
    state.newElement ||
    state.multiElement ||
    state.resizingElement ||
    state.selectionElement ||
    state.editingTextElement ||
    state.editingFrame ||
    state.croppingElementId ||
    state.pendingImageElementId ||
    state.selectedElementsAreBeingDragged ||
    state.isResizing ||
    state.isRotating
  );
