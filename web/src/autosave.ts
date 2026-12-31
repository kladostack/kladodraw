import { ApiError } from "./api";

const DELAY = 800;
const MAX_WAIT = 5000;
const RETRY_DELAY = 3000;

export type SaveStatus =
  | { kind: "saved" }
  | { kind: "saving" }
  | { kind: "failed"; message: string }
  /** Someone else changed or removed the file. Saving waits for the user. */
  | { kind: "conflict"; code: "changed" | "not-found"; message: string };

interface Options<Scene> {
  revision: string;
  fingerprint: (scene: Scene) => string;
  serialize: (scene: Scene) => string;
  write: (content: string, base: string) => Promise<string>;
  onStatus: (status: SaveStatus) => void;
}

/**
 * Saves one open drawing. `change` runs for every frame while drawing, so it
 * only remembers the scene. The real work waits for a pause.
 */
export class Autosave<Scene> {
  private scene: Scene | null = null;
  private saved: string | null = null;
  private revision: string;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private waitingSince = 0;
  private running: Promise<boolean> | null = null;
  private status: SaveStatus = { kind: "saved" };
  private stopped = false;

  constructor(private readonly options: Options<Scene>) {
    this.revision = options.revision;
  }

  change(scene: Scene) {
    this.scene = scene;
    if (this.stopped) {
      return;
    }
    if (this.saved === null) {
      // The first call only reports what was just opened.
      this.saved = this.options.fingerprint(scene);
      return;
    }
    if (this.status.kind === "conflict") {
      return;
    }
    const now = Date.now();
    this.waitingSince ||= now;
    this.schedule(Math.min(DELAY, Math.max(0, this.waitingSince + MAX_WAIT - now)));
  }

  isDirty() {
    return (
      this.running !== null ||
      (this.scene !== null && this.saved !== null && this.options.fingerprint(this.scene) !== this.saved)
    );
  }

  /** Saves now. Returns false when there are changes that could not be saved. */
  async flush(): Promise<boolean> {
    this.cancelTimer();
    while (this.running) {
      await this.running;
    }
    if (!this.isDirty()) {
      return true;
    }
    if (this.status.kind === "conflict") {
      return false;
    }
    this.running = this.save();
    const done = await this.running;
    // Something may have been drawn while the save was running.
    return done && this.isDirty() ? this.flush() : done;
  }

  /** The current content, for a copy when saving does not work. */
  content() {
    return this.scene && this.options.serialize(this.scene);
  }

  stop() {
    this.stopped = true;
    this.cancelTimer();
  }

  private async save(): Promise<boolean> {
    this.waitingSince = 0;
    const scene = this.scene!;
    const fingerprint = this.options.fingerprint(scene);
    this.setStatus({ kind: "saving" });
    try {
      this.revision = await this.options.write(this.options.serialize(scene), this.revision);
      this.saved = fingerprint;
      this.setStatus({ kind: "saved" });
      return true;
    } catch (error) {
      const message = error instanceof Error ? error.message : "The drawing could not be saved.";
      const code = error instanceof ApiError ? error.code : "";
      if (code === "changed" || code === "not-found") {
        this.setStatus({ kind: "conflict", code, message });
      } else {
        this.setStatus({ kind: "failed", message });
        this.schedule(RETRY_DELAY);
      }
      return false;
    } finally {
      this.running = null;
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
    this.status = status;
    this.options.onStatus(status);
  }
}
