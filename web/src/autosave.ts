import { ApiError } from "./api";
import type { DrawingSetting } from "./sync/merge";
import { UnreadableDrawing } from "./unreadable";

const DELAY = 800;
const MAX_WAIT = 5000;
const RETRY_DELAY = 3000;
/** How soon to look again when a change from outside has to wait for the user. */
const BUSY_DELAY = 500;
/** How long the status tells that something was merged. */
const MERGED_SHOWN = 4000;
/** Other copies may save just before this one. Then it merges and tries again. */
const MAX_TRIES = 5;
/** Sync tools remove or cut off a file for a moment while they replace it. */
const MISSES_ALLOWED = 1;

export type SaveStatus =
  | { kind: "saved" }
  | { kind: "saving" }
  /** Changes from somewhere else are in the drawing now, and all is saved. */
  | { kind: "merged" }
  | { kind: "failed"; message: string; code?: string }
  /** The file is gone or cannot be read. Saving waits until it is back. */
  | { kind: "blocked"; code: "not-found" | "unreadable"; message: string; unsaved: boolean };

/** What merging another version into the open drawing leads to. */
export interface Outcome<Scene> {
  conflicts: number;
  settings: DrawingSetting[];
  /** Shapes that were added and saved here are gone there. */
  losesMine: boolean;
  differsFromMine: boolean;
  differsFromTheirs: boolean;
  /** Shows the result, and returns it. */
  apply: () => Scene;
}

export interface Conflict {
  conflicts: number;
  settings: DrawingSetting[];
  /** With a second file of a sync tool, and not with a change in the open one. */
  isCopy: boolean;
}

/** Why a backup is made. The app keeps these names in its backup files. */
export type BackupReason = "opened" | "removed" | "conflict" | "merge" | "copy" | "restore";

interface Version {
  content: string;
  revision: string;
}

interface Options<Scene> extends Version {
  fingerprint: (scene: Scene) => string;
  serialize: (scene: Scene) => string;
  write: (content: string, base: string) => Promise<string>;
  /** Reads what replaced the version `known`. It names a base when this copy of the
   * page cannot know the last common version, as after working offline. */
  readNewer: (known: string) => Promise<Version & { base: string | null }>;
  readRevision: () => Promise<string>;
  backup: (reason: BackupReason, content: string) => Promise<unknown>;
  /** Merges into what is open now. `base` is null when no common version is known. */
  merge: (base: string | null, theirs: string) => Outcome<Scene>;
  /** Replaces what is open now, and returns it. */
  replace: (content: string) => Scene;
  /** True while a hand is on a shape, so nothing may change below it. */
  isBusy: () => boolean;
  /** Runs before a save. What it returns runs when the save worked. */
  onSave?: (scene: Scene) => () => void;
  onOpened?: (scene: Scene) => void;
  onStatus: (status: SaveStatus) => void;
  onConflict: (conflict: Conflict) => void;
}

/**
 * Saves one open drawing, and brings in what others change in its file. `change`
 * runs for every frame while drawing, so it only remembers the scene. The real
 * work waits for a pause.
 */
export class Autosave<Scene> {
  private scene: Scene | null = null;
  private saved: string | null = null;
  private revision: string;
  /** The last version that this copy and the file had in common. */
  private base: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private mergedTimer: ReturnType<typeof setTimeout> | null = null;
  private waitingSince = 0;
  private running: Promise<unknown> | null = null;
  private status: SaveStatus = { kind: "saved" };
  private stopped = false;
  private hasMerged = false;
  private hasOpeningBackup = false;
  private backedUp = "";
  private misses = 0;

  constructor(private readonly options: Options<Scene>) {
    this.revision = options.revision;
    this.base = options.content;
  }

  change(scene: Scene) {
    this.scene = scene;
    if (this.stopped) {
      return;
    }
    if (this.saved === null) {
      // The first call only reports what was just opened.
      this.saved = this.options.fingerprint(scene);
      this.options.onOpened?.(scene);
      return;
    }
    if (this.status.kind === "blocked") {
      return;
    }
    const now = Date.now();
    this.waitingSince ||= now;
    this.schedule(Math.min(DELAY, Math.max(0, this.waitingSince + MAX_WAIT - now)));
  }

  /** Call it when something outside of the canvas changed. */
  touch() {
    if (this.scene) {
      this.change(this.scene);
    }
  }

  isDirty() {
    return this.running !== null || this.hasChanges();
  }

  /** Saves now. Returns false when there are changes that could not be saved. */
  async flush(): Promise<boolean> {
    this.cancelTimer();
    while (this.running) {
      await this.running;
    }
    if (!this.hasChanges()) {
      return true;
    }
    if (this.status.kind === "blocked") {
      return false;
    }
    const done = await this.alone(() => this.save());
    // Something may have been drawn while the save was running.
    return done && this.isDirty() ? this.flush() : done;
  }

  /** Looks for a change from somewhere else. Call it every few seconds. */
  async poll() {
    if (this.stopped || this.running || this.saved === null) {
      return;
    }
    try {
      const revision = await this.options.readRevision();
      if (this.stopped || this.running) {
        return;
      }
      if (revision !== this.revision) {
        await this.alone(() => this.takeOutside());
      }
      this.misses = 0;
      if (this.status.kind === "blocked") {
        this.setStatus({ kind: "saved" });
      }
    } catch (error) {
      // Not reached means nothing about the file. The next save reports it.
      if (blockCode(error) && ++this.misses > MISSES_ALLOWED && !this.stopped) {
        this.report(error);
      }
      return;
    }
    if (this.hasChanges()) {
      // A change that was not saved yet has its own timer.
      if (this.saved === "") {
        await this.flush();
      } else if (this.timer === null) {
        this.schedule(DELAY);
      }
    } else if (this.hasMerged) {
      this.showMerged();
    }
  }

  /**
   * Merges a second file that a sync tool made of this drawing. Both versions are
   * backed up first. Returns true when the result is saved.
   */
  async mergeCopy(content: string): Promise<boolean> {
    return this.replaceWith(async () => {
      const { conflicts, settings } = this.options.merge(null, content);
      await this.options.backup("merge", this.base);
      await this.options.backup("copy", content);
      // Again, because something may have been drawn meanwhile.
      const outcome = this.options.merge(null, content);
      this.scene = outcome.apply();
      this.hasMerged = true;
      if (conflicts || settings.length) {
        this.options.onConflict({ conflicts, settings, isCopy: true });
      }
    });
  }

  /** Goes back to an earlier version, after a backup of the current one. */
  async restore(content: string): Promise<boolean> {
    return this.replaceWith(async () => {
      await this.options.backup("restore", this.base);
      this.scene = this.options.replace(content);
    });
  }

  /** The current content, for a copy when saving does not work. */
  content() {
    return this.scene && this.options.serialize(this.scene);
  }

  stop() {
    this.stopped = true;
    this.cancelTimer();
    if (this.mergedTimer !== null) {
      clearTimeout(this.mergedTimer);
    }
  }

  private async replaceWith(work: () => Promise<void>) {
    if (!(await this.flush())) {
      return false;
    }
    await this.alone(work);
    this.saved = "";
    return this.flush();
  }

  private hasChanges() {
    return this.scene !== null && this.saved !== null && this.options.fingerprint(this.scene) !== this.saved;
  }

  /** Runs one thing at a time, so a save never meets a merge. */
  private async alone<T>(work: () => Promise<T>): Promise<T> {
    while (this.running) {
      await this.running;
    }
    const run = work().finally(() => (this.running = null));
    this.running = run.catch(() => {});
    return run;
  }

  private async save(): Promise<boolean> {
    this.waitingSince = 0;
    this.setStatus({ kind: "saving" });
    try {
      if (!this.hasOpeningBackup) {
        this.hasOpeningBackup = true;
        // Only a convenience, so it never keeps a drawing from being saved.
        await this.options.backup("opened", this.base).catch(() => {});
      }
      for (let tries = 1; ; tries++) {
        try {
          await this.write();
          break;
        } catch (error) {
          if (!(error instanceof ApiError && error.code === "changed") || tries === MAX_TRIES) {
            throw error;
          }
        }
        if (!(await this.takeOutside())) {
          this.schedule(BUSY_DELAY);
          return false;
        }
        if (!this.hasChanges()) {
          break;
        }
      }
      if (this.hasMerged) {
        this.showMerged();
      } else {
        this.setStatus({ kind: "saved" });
      }
      return true;
    } catch (error) {
      this.report(error);
      return false;
    }
  }

  private async write() {
    const scene = this.scene!;
    const fingerprint = this.options.fingerprint(scene);
    const onSaved = this.options.onSave?.(scene);
    const content = this.options.serialize(scene);
    this.revision = await this.options.write(content, this.revision);
    this.base = content;
    this.saved = fingerprint;
    onSaved?.();
  }

  /** Merges the version in the file. Returns false when the user is busy now. */
  private async takeOutside(): Promise<boolean> {
    const { content, revision, base: givenBase } = await this.options.readNewer(this.revision);
    if (this.stopped || revision === this.revision) {
      return true;
    }
    if (this.options.isBusy()) {
      return false;
    }
    const base = givenBase ?? this.base;
    let outcome = this.options.merge(base, content);
    const { conflicts, settings, losesMine } = outcome;
    if ((conflicts || settings.length || losesMine) && this.backedUp !== revision) {
      if (conflicts || settings.length) {
        await this.options.backup("conflict", content);
      }
      if (losesMine) {
        await this.options.backup("removed", this.base);
      }
      this.backedUp = revision;
      if (this.options.isBusy()) {
        return false;
      }
      // Something may have been drawn meanwhile.
      outcome = this.options.merge(base, content);
    }
    this.scene = outcome.apply();
    this.revision = revision;
    this.base = content;
    // An empty fingerprint never matches, so the result is saved. With a given base
    // the storage waits for the result, even when it equals the other version.
    this.saved = outcome.differsFromTheirs || givenBase !== null ? "" : this.options.fingerprint(this.scene);
    this.hasMerged ||= outcome.differsFromMine;
    if (outcome.conflicts || outcome.settings.length) {
      this.options.onConflict({ conflicts: outcome.conflicts, settings: outcome.settings, isCopy: false });
    }
    return true;
  }

  private showMerged() {
    this.hasMerged = false;
    this.setStatus({ kind: "merged" });
    this.mergedTimer = setTimeout(() => {
      this.setStatus({ kind: "saved" });
    }, MERGED_SHOWN);
  }

  private report(error: unknown) {
    const message = error instanceof Error ? error.message : "The drawing could not be saved.";
    const code = blockCode(error);
    if (code) {
      this.setStatus({ kind: "blocked", code, message, unsaved: this.hasChanges() });
    } else {
      this.setStatus({ kind: "failed", message, code: error instanceof ApiError ? error.code : undefined });
      this.schedule(RETRY_DELAY);
    }
  }

  private schedule(delay: number) {
    this.cancelTimer();
    if (!this.stopped) {
      this.timer = setTimeout(() => void this.flush(), delay);
    }
  }

  private cancelTimer() {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }

  private setStatus(status: SaveStatus) {
    if (this.mergedTimer !== null) {
      clearTimeout(this.mergedTimer);
      this.mergedTimer = null;
    }
    this.status = status;
    this.options.onStatus(status);
  }
}

const blockCode = (error: unknown) => {
  if (error instanceof UnreadableDrawing) {
    return "unreadable";
  }
  return error instanceof ApiError && error.code === "not-found" ? "not-found" : null;
};
