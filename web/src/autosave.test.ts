import { ApiError } from "./api";
import { Autosave } from "./autosave";
import type { SaveStatus } from "./autosave";

const setup = (write: (content: string, base: string) => Promise<string>) => {
  const statuses: SaveStatus["kind"][] = [];
  const spy = vi.fn(write);
  const autosave = new Autosave<string>({
    revision: "r0",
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

  it.each(["changed", "not-found"])("stops saving after the conflict %s, and keeps the content", async (code) => {
    const { autosave, write, statuses } = setup(async () => {
      throw new ApiError(code, "conflict");
    });
    autosave.change("a");
    autosave.change("b");
    expect(await autosave.flush()).toBe(false);
    autosave.change("c");
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await autosave.flush()).toBe(false);
    expect(write).toHaveBeenCalledTimes(1);
    expect(statuses.at(-1)).toBe("conflict");
    expect(autosave.content()).toBe("c");
  });
});
