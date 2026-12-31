import { ApiError } from "./api";
import { Autosave } from "./autosave";
import type { SaveStatus } from "./autosave";
import { UnreadableDrawing } from "./unreadable";

const setup = (write: (content: string, base: string) => Promise<string>) => {
  const statuses: SaveStatus["kind"][] = [];
  const spy = vi.fn(write);
  const autosave = new Autosave<string>({
    revision: "r0",
    content: "a",
    readNewer: async () => ({ content: "a", revision: "r0", base: null }),
    readRevision: async () => "r0",
    backup: async () => {},
    merge: () => {
      throw new Error("Nothing to merge.");
    },
    replace: (content) => content,
    isBusy: () => false,
    onConflict: () => {},
    fingerprint: (scene) => scene,
    serialize: (scene) => scene,
    write: spy,
    onStatus: ({ kind }) => statuses.push(kind),
  });
  return { autosave, write: spy, statuses };
};

describe("Autosave", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("does not save a drawing that was only opened", async () => {
    const { autosave, write } = setup(async () => "r1");
    autosave.change("a");
    autosave.change("a");
    await vi.advanceTimersByTimeAsync(10_000);
    expect(write).not.toHaveBeenCalled();
  });

  it("saves once after a pause, and builds on the last version", async () => {
    let revision = 0;
    const { autosave, write } = setup(async () => `r${++revision}`);
    autosave.change("a");
    autosave.change("ab");
    autosave.change("abc");
    await vi.advanceTimersByTimeAsync(1000);
    autosave.change("abcd");
    await vi.advanceTimersByTimeAsync(1000);
    expect(write.mock.calls).toEqual([
      ["abc", "r0"],
      ["abcd", "r1"],
    ]);
    expect(autosave.isDirty()).toBe(false);
  });

  it("saves during long drawing without a pause", async () => {
    const { autosave, write } = setup(async () => "r1");
    autosave.change("0");
    for (let i = 1; i <= 60; i++) {
      autosave.change(String(i));
      await vi.advanceTimersByTimeAsync(100);
    }
    expect(write).toHaveBeenCalledTimes(1);
  });

  it("never runs two saves at once, and saves what was drawn meanwhile", async () => {
    let finish = (_revision: string) => {};
    const { autosave, write } = setup(() => new Promise((resolve) => (finish = resolve)));
    autosave.change("a");
    autosave.change("b");
    const first = autosave.flush();
    await vi.advanceTimersByTimeAsync(0);
    autosave.change("c");
    const second = autosave.flush();
    expect(write).toHaveBeenCalledTimes(1);
    finish("r1");
    await vi.advanceTimersByTimeAsync(0);
    finish("r2");
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(write.mock.calls).toEqual([
      ["b", "r0"],
      ["c", "r1"],
    ]);
  });

  it("tries again after a failure", async () => {
    let works = false;
    const { autosave, write, statuses } = setup(async () => {
      if (!works) {
        throw new ApiError("offline", "Kladodraw is not running.");
      }
      return "r1";
    });
    autosave.change("a");
    autosave.change("b");
    expect(await autosave.flush()).toBe(false);
    expect(autosave.isDirty()).toBe(true);
    works = true;
    await vi.advanceTimersByTimeAsync(3000);
    expect(write).toHaveBeenLastCalledWith("b", "r0");
    expect(statuses).toEqual(["saving", "failed", "saving", "saved"]);
  });

  it("stops saving when the file is gone, and continues when it is back", async () => {
    let exists = false;
    const { autosave, write, statuses } = setup(async () => {
      if (!exists) {
        throw new ApiError("not-found", "gone");
      }
      return "r1";
    });
    autosave.change("a");
    autosave.change("b");
    expect(await autosave.flush()).toBe(false);
    autosave.change("c");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await autosave.flush()).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toBe("blocked");
    expect(autosave.content()).toBe("c");
    exists = true;
    await autosave.poll();
    await vi.advanceTimersByTimeAsync(1000);
    expect(write).toHaveBeenLastCalledWith("c", "r0");
    expect(statuses.at(-1)).toBe("saved");
  });
});

/** A file that several copies share. A drawing is a list of letters. */
class SharedFile {
  content = "a";
  number = 0;
  backups: string[] = [];
  busy = false;
  shown = "";
  conflicts = 0;
  /** The storage names it after working offline. */
  givenBase: string | null = null;
  mergedWith: (string | null)[] = [];

  save(content: string) {
    this.content = content;
    return `r${++this.number}`;
  }

  open() {
    const statuses: SaveStatus[] = [];
    this.shown = this.content;
    const autosave = new Autosave<string>({
      revision: `r${this.number}`,
      content: this.content,
      fingerprint: (scene) => scene,
      serialize: (scene) => scene,
      readNewer: async () => ({ content: this.content, revision: `r${this.number}`, base: this.givenBase }),
      readRevision: async () => `r${this.number}`,
      write: async (content, base) => {
        if (base !== `r${this.number}`) {
          throw new ApiError("changed", "changed");
        }
        return this.save(content);
      },
      backup: async (reason, content) => void this.backups.push(`${reason} ${content}`),
      merge: (base, theirs) => {
        this.mergedWith.push(base);
        if (theirs === "?") {
          throw new UnreadableDrawing();
        }
        const merged = [...new Set([...theirs, ...this.shown])].sort().join("");
        return {
          conflicts: theirs.includes("!") ? 1 : 0,
          settings: [],
          losesMine: false,
          differsFromMine: merged !== this.shown,
          differsFromTheirs: merged !== theirs,
          apply: () => (this.shown = merged),
        };
      },
      replace: (content) => (this.shown = content),
      isBusy: () => this.busy,
      onStatus: (status) => statuses.push(status),
      onConflict: ({ conflicts }) => (this.conflicts += conflicts),
    });
    const draw = (scene: string) => autosave.change((this.shown = scene));
    draw(this.content);
    return { autosave, draw, statuses };
  }
}

describe("changes from somewhere else", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it("shows them without saving again", async () => {
    const file = new SharedFile();
    const { autosave, statuses } = file.open();
    file.save("ab");
    await autosave.poll();
    expect(file.shown).toBe("ab");
    expect(file.number).toBe(1);
    expect(statuses.at(-1)?.kind).toBe("merged");
    await vi.advanceTimersByTimeAsync(5000);
    expect(statuses.at(-1)?.kind).toBe("saved");
  });

  it("merges them before a save", async () => {
    const file = new SharedFile();
    const { autosave, draw } = file.open();
    file.save("ab");
    draw("ac");
    expect(await autosave.flush()).toBe(true);
    expect(file.content).toBe("abc");
    expect(file.backups).toEqual(["opened a"]);
  });

  it("waits while a shape is being moved", async () => {
    const file = new SharedFile();
    const { autosave, draw } = file.open();
    file.busy = true;
    file.save("ab");
    draw("ac");
    await vi.advanceTimersByTimeAsync(5000);
    expect([file.content, file.shown]).toEqual(["ab", "ac"]);
    expect(autosave.isDirty()).toBe(true);
    file.busy = false;
    await vi.advanceTimersByTimeAsync(1000);
    expect(file.content).toBe("abc");
  });

  it("backs up the other version before a conflict is saved", async () => {
    const file = new SharedFile();
    const { autosave, draw } = file.open();
    file.save("a!");
    draw("ac");
    await autosave.flush();
    expect(file.backups).toContain("conflict a!");
    expect(file.conflicts).toBe(1);
  });

  it("changes nothing when the backup of a conflict fails", async () => {
    const file = new SharedFile();
    file.backups.push = () => {
      throw new Error("disk full");
    };
    const { autosave, draw, statuses } = file.open();
    file.save("a!");
    draw("ac");
    expect(await autosave.flush()).toBe(false);
    expect([file.content, file.shown]).toEqual(["a!", "ac"]);
    expect(statuses.at(-1)?.kind).toBe("failed");
  });

  it("leaves a file alone that is only half there", async () => {
    const file = new SharedFile();
    const { autosave, draw, statuses } = file.open();
    file.save("?");
    draw("ac");
    expect(await autosave.flush()).toBe(false);
    expect(file.content).toBe("?");
    expect(statuses.at(-1)).toMatchObject({ kind: "blocked", code: "unreadable", unsaved: true });
    file.save("ab");
    await autosave.poll();
    await vi.advanceTimersByTimeAsync(1000);
    expect(file.content).toBe("abc");
  });

  it("merges with the base that the storage names, and always saves the result", async () => {
    const file = new SharedFile();
    const { autosave, draw } = file.open();
    draw("ab");
    await autosave.flush();
    file.save("ab");
    file.givenBase = "a";
    await autosave.poll();
    expect(file.mergedWith).toEqual(["a"]);
    // The result equals the other version, but the storage waits for it.
    expect(file.number).toBe(3);
    file.save("abc");
    file.givenBase = null;
    await autosave.poll();
    expect(file.mergedWith).toEqual(["a", "ab"]);
    expect(file.number).toBe(4);
  });

  it("restores a backup, and backs up what it replaces", async () => {
    const file = new SharedFile();
    const { autosave, draw } = file.open();
    draw("abc");
    expect(await autosave.restore("z")).toBe(true);
    expect(file.content).toBe("z");
    expect(file.backups).toEqual(["opened a", "restore abc"]);
  });

  it("backs up both files before it merges a second one", async () => {
    const file = new SharedFile();
    const { autosave } = file.open();
    expect(await autosave.mergeCopy("xy")).toBe(true);
    expect(file.content).toBe("axy");
    expect(file.backups.slice(0, 2)).toEqual(["merge a", "copy xy"]);
  });
});
