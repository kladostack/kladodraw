import { useCallback, useEffect, useRef, useState } from "react";
import { api, ApiError, setPlace, whenReplaced } from "./api";
import type { AppState, Theme } from "./api";
import type { Autosave } from "./autosave";
import { AboutDialog } from "./components/AboutDialog";
import { BackupsDialog } from "./components/BackupsDialog";
import { DrawingsDialog } from "./components/DrawingsDialog";
import { Editor } from "./components/Editor";
import type { MenuAction, OpenDrawing } from "./components/Editor";
import { FolderDialog } from "./components/FolderDialog";
import { DisconnectDialog } from "./components/DisconnectDialog";
import { GoogleDialog } from "./components/GoogleDialog";
import type { GoogleVisit } from "./components/GoogleDialog";
import { Modal } from "./components/Modal";
import { SignInDialog } from "./components/SignInDialog";
import { StorageSwitch } from "./components/StorageSwitch";
import type { Storage } from "./components/StorageSwitch";
import { RenameDialog } from "./components/RenameDialog";
import { ORIGINAL_EXTENSIONS } from "./compat/original-format";
import { EMPTY_DRAWING, importDrawing, parseDrawing } from "./drawing";
import type { Scene } from "./drawing";
import { isFull, renameIn } from "./links/trail";
import type { Step, Trail, View } from "./links/trail";
import { createUnder, nameOf, titleFromFile, titleOf } from "./names";

type Dialog =
  | { kind: "folder" | "drawings" | "link" | "backups" | "about" }
  | { kind: "disconnect"; isSwitching?: boolean }
  | { kind: "sign-in"; account: string }
  | { kind: "google"; visit: GoogleVisit; tab: Window | null }
  | { kind: "rename"; name: string }
  | { kind: "message"; title: string; text: string };

const IMPORT_TYPES = [".kladodraw", ...ORIGINAL_EXTENSIONS, ".json", ".png", ".svg"].join(",");

const preferredTheme = (): Theme => (matchMedia("(prefers-color-scheme: dark)").matches ? "dark" : "light");

const pickFile = () =>
  new Promise<File>((resolve) => {
    const input = document.createElement("input");
    input.type = "file";
    input.accept = IMPORT_TYPES;
    input.onchange = () => input.files?.[0] && resolve(input.files[0]);
    input.click();
  });

let nextId = 1;

export const App = () => {
  const [state, setState] = useState<AppState | null>(null);
  const stateRef = useRef<AppState | null>(null);
  const [drawing, setDrawing] = useState<OpenDrawing | null>(null);
  const [theme, setTheme] = useState<Theme>(preferredTheme);
  const [dialog, setDialog] = useState<Dialog | null>(null);
  const [fatal, setFatal] = useState("");
  const autosave = useRef<Autosave<Scene> | null>(null);
  const drawingRef = useRef<OpenDrawing | null>(null);

  const show = useCallback((next: OpenDrawing | null) => {
    drawingRef.current = next;
    setDrawing(next);
  }, []);

  const report = useCallback((error: unknown) => {
    const text = error instanceof Error ? error.message : "Something went wrong.";
    setDialog({ kind: "message", title: "This did not work", text });
  }, []);

  /** Saves the open drawing. Rejects when leaving it now would lose changes. */
  const settle = useCallback(async () => {
    if (autosave.current && !(await autosave.current.flush())) {
      throw new Error("The open drawing has changes that are not saved. Solve that first.");
    }
  }, []);

  const load = useCallback(
    async (name: string, trail: Trail = [], view?: OpenDrawing["view"]) => {
      const { content, revision, state: stored, readOnly } = await api.read(name);
      const parsed = parseDrawing(content);
      show({ id: nextId++, name, revision, content, parsed, status: { state: stored, readOnly }, trail, view });
      setDialog(null);
      await api.updateSettings({ lastDrawing: name });
    },
    [show],
  );

  const open = useCallback(
    async (name: string) => {
      await settle();
      await load(name);
    },
    [load, settle],
  );

  /** Changes where the drawings are, for a link that leads to the other place. */
  const selectStorage = useCallback(async (storage: Storage) => {
    const next = storage === "drive" ? await api.useDrive() : await api.chooseFolder(stateRef.current!.folder, false);
    setPlace(next.placeId);
    stateRef.current = next;
    setState(next);
  }, []);

  const isMoving = useRef(false);
  /** One move at a time, because a second click can come while a drawing loads. */
  const move = useCallback(
    async (to: Omit<Step, "view">, trail: Trail, view: OpenDrawing["view"], here: View) => {
      if (isMoving.current) {
        return;
      }
      isMoving.current = true;
      try {
        await settle();
        const { storage } = stateRef.current!;
        if (to.storage === storage) {
          await load(to.name, trail, view);
          return;
        }
        // Nothing changes when the drawing cannot be opened there.
        await api.checkIn(to.storage, to.name);
        await settle();
        const from = drawingRef.current!;
        // The open drawing belongs to the old place, so it must not save to the new one.
        autosave.current?.stop();
        show(null);
        try {
          await selectStorage(to.storage);
          await load(to.name, trail, view);
        } catch (error) {
          await selectStorage(storage);
          await load(from.name, from.trail, here);
          throw new Error(error instanceof Error ? error.message : "The linked drawing could not be opened.");
        }
      } catch (error) {
        if (!drawingRef.current) {
          report(error); // not even the earlier drawing opened, so the list follows
          return;
        }
        throw error;
      } finally {
        isMoving.current = false;
      }
    },
    [load, report, settle, show, selectStorage],
  );

  const follow = async (to: Omit<Step, "view">, here: View) => {
    const { name, trail } = drawingRef.current!;
    if (!isFull(trail)) {
      await move(to, [...trail, { name, storage: stateRef.current!.storage, view: here }], "fit", here);
    }
  };

  const goBack = async (index: number, here: View) => {
    const { trail } = drawingRef.current!;
    const { name, view } = trail[index];
    await move(trail[index], trail.slice(0, index), view, here).catch((error) => {
      if (error instanceof ApiError && error.code === "not-found") {
        const current = drawingRef.current!;
        show({ ...current, trail: current.trail.filter((_, step) => step !== index) });
        report(new Error(`${titleOf(name)} is not here any more. It may have been renamed, deleted, or moved to another place.`));
      } else {
        throw error;
      }
    });
  };

  const createFrom = useCallback(
    async (title: string, content: string) => {
      await settle();
      await load((await createUnder(title, content)).name);
    },
    [load, settle],
  );

  const keepCopy = useCallback(async () => {
    const content = autosave.current?.content();
    if (content) {
      await load((await createUnder(`${titleOf(drawingRef.current!.name)} copy`, content)).name);
    }
  }, [load]);

  const importFile = useCallback(
    async (file: File) => createFrom(titleFromFile(file.name), await importDrawing(file)),
    [createFrom],
  );

  const enter = useCallback(
    async (next: AppState) => {
      // The open drawing belongs to the old place, so it must not save to the new one.
      autosave.current?.stop();
      show(null);
      setPlace(next.placeId);
      stateRef.current = next;
      setState(next);
      if (!next.place) {
        setDialog({ kind: "folder" });
        return;
      }
      const drawings = await api.list();
      if (drawings.some(({ name }) => name === next.lastDrawing)) {
        try {
          await load(next.lastDrawing);
          return;
        } catch (error) {
          report(error);
        }
      }
      setDialog((shown) => shown?.kind === "message" ? shown : { kind: "drawings" });
    },
    [load, report, show],
  );

  useEffect(() => {
    whenReplaced(async () => {
      await settle();
      setFatal("Another version of Kladodraw was started and opens in its own tab. Your drawing is saved. You can close this tab.");
    });
  }, [settle]);

  const started = useRef(false);
  useEffect(() => {
    if (started.current) {
      return;
    }
    started.current = true;
    api
      .state()
      .then((next) => {
        if (next.theme) {
          setTheme(next.theme);
        }
        return enter(next);
      })
      .catch((error: ApiError) => {
        setFatal(
          error.code === "token"
            ? "This page is not connected to the running app. Start Kladodraw again, or open the link that it printed."
            : error.message,
        );
      });
  }, [enter]);

  const onMenu = useCallback(
    (action: MenuAction) => {
      const actions: Record<MenuAction, () => void> = {
        drawings: () => setDialog({ kind: "drawings" }),
        link: () => setDialog({ kind: "link" }),
        backups: () => setDialog({ kind: "backups" }),
        about: () => setDialog({ kind: "about" }),
        rename: () => setDialog({ kind: "rename", name: drawingRef.current!.name }),
        new: () => void createFrom("Untitled", EMPTY_DRAWING).catch(report),
        import: () => void pickFile().then(importFile).catch(report),
        copy: () => void keepCopy().catch(report),
      };
      actions[action]();
    },
    [createFrom, importFile, keepCopy, report],
  );

  /** Call it from a click, or the browser blocks the new tab. */
  const visitGoogle = useCallback(
    (visit: GoogleVisit) => setDialog({ kind: "google", visit, tab: window.open("about:blank") }),
    [],
  );

  const leaveGoogle = async (visit: GoogleVisit, name?: string) => {
    if (visit === "connect") {
      await settle();
      await enter(await api.useDrive());
    } else if (visit === "pick" && name) {
      await open(name);
    } else {
      setDialog(null);
    }
  };

  const switchStorage = async (next: Storage) => {
    await settle();
    if (next === "folder") {
      if (state?.folder) {
        await enter(await api.chooseFolder(state.folder, false));
      } else {
        setDialog({ kind: "folder" });
      }
      return;
    }
    const { available, account, problem } = await api.google();
    if (!available) {
      throw new Error("This copy of Kladodraw was built without Google Drive.");
    }
    if (problem) {
      throw new Error(problem);
    }
    if (account) {
      try {
        await enter(await api.useDrive());
        return;
      } catch (error) {
        if (!(error instanceof ApiError && error.code === "sign-in")) {
          throw error;
        }
      }
    }
    setDialog({ kind: "sign-in", account });
  };

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const command = (event.ctrlKey || event.metaKey) && !event.shiftKey && !event.altKey;
      if (command && event.key === "s") {
        event.preventDefault();
        void autosave.current?.flush();
      } else if (command && event.key === "o" && drawingRef.current) {
        event.preventDefault();
        setDialog({ kind: "drawings" });
      }
    };
    const onHide = () => document.visibilityState === "hidden" && void autosave.current?.flush();
    const onLeave = (event: BeforeUnloadEvent) => {
      if (autosave.current?.isDirty()) {
        void autosave.current.flush();
        event.preventDefault();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    document.addEventListener("visibilitychange", onHide);
    window.addEventListener("beforeunload", onLeave);
    return () => {
      window.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("visibilitychange", onHide);
      window.removeEventListener("beforeunload", onLeave);
    };
  }, []);

  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  useEffect(() => {
    document.title = drawing ? `${titleOf(drawing.name)} - Kladodraw` : "Kladodraw";
  }, [drawing]);

  const changeTheme = useCallback((next: Theme) => {
    setTheme(next);
    void api.updateSettings({ theme: next }).catch(() => {}); // only a preference
  }, []);

  const rename = async (from: string, title: string) => {
    const to = nameOf(title);
    const isOpen = drawingRef.current?.name === from;
    if (to !== from) {
      if (isOpen) {
        await settle(); // so that no save runs under the old name
      }
      await api.rename(from, to);
      if (isOpen) {
        show({ ...drawingRef.current!, name: to });
        await api.updateSettings({ lastDrawing: to });
      }
      if (drawingRef.current) {
        show({ ...drawingRef.current, trail: renameIn(drawingRef.current.trail, stateRef.current!.storage, from, to) });
      }
    }
    setDialog(isOpen ? null : { kind: "drawings" });
  };

  const restore = async (content: string) => {
    if (!(await autosave.current?.restore(content))) {
      throw new Error("The backup could not be restored. Solve the problem with the open drawing first.");
    }
    setDialog(null);
  };

  if (fatal) {
    return <Modal title="Kladodraw">{<p role="alert">{fatal}</p>}</Modal>;
  }

  // With no drawing behind it, closing a dialog leads to the list of drawings.
  const close = () => setDialog(drawing ? null : { kind: "drawings" });

  const storageSwitch = (
    <StorageSwitch storage={state?.storage ?? "folder"} onSwitch={(next) => void switchStorage(next).catch(report)} />
  );

  return (
    <>
      {drawing && (
        <Editor
          key={drawing.id}
          drawing={drawing}
          title={titleOf(drawing.name)}
          theme={theme}
          currentName={() => drawingRef.current?.name ?? drawing.name}
          autosaveRef={autosave}
          onTheme={changeTheme}
          onMenu={onMenu}
          onSceneFile={(file) => void importFile(file).catch(report)}
          onKeepCopy={() => void keepCopy().catch(report)}
          onSignIn={() => visitGoogle("again")}
          storageSwitch={storageSwitch}
          onError={report}
          storage={state?.storage ?? "folder"}
          onFollow={follow}
          onBack={goBack}
          isLinkOpen={dialog?.kind === "link"}
          onCloseLink={() => setDialog(null)}
        />
      )}
      {dialog?.kind === "folder" && (
        <FolderDialog
          current={state?.folder ?? ""}
          missing={state?.savedFolder}
          onChosen={(next) => {
            setDialog(null);
            void enter(next).catch(report);
          }}
          storageSwitch={drawing ? undefined : storageSwitch}
          onClose={state?.place ? close : undefined}
        />
      )}
      {dialog?.kind === "sign-in" && (
        <SignInDialog
          account={dialog.account}
          onSignIn={() => visitGoogle("connect")}
          onOtherAccount={() => setDialog({ kind: "disconnect", isSwitching: true })}
          onClose={state?.place ? close : () => setDialog({ kind: "folder" })}
        />
      )}
      {dialog?.kind === "google" && (
        <GoogleDialog
          visit={dialog.visit}
          tab={dialog.tab}
          onDone={(name) => void leaveGoogle(dialog.visit, name).catch(report)}
          onClose={state?.place ? close : () => setDialog({ kind: "folder" })}
        />
      )}
      {dialog?.kind === "disconnect" && (
        <DisconnectDialog
          onDisconnect={async (force) => {
            await settle();
            const next = await api.disconnect(force);
            setDialog(null);
            await enter(next);
            if (dialog.isSwitching) {
              setDialog({ kind: "sign-in", account: "" });
            }
          }}
          onClose={state?.place ? close : () => setDialog({ kind: "folder" })}
        />
      )}
      {dialog?.kind === "drawings" && (
        <DrawingsDialog
          place={state?.place ?? ""}
          isDrive={state?.storage === "drive"}
          onPick={() => visitGoogle("pick")}
          onSignIn={() => visitGoogle("again")}
          onSignOut={() => setDialog({ kind: "disconnect" })}
          storageSwitch={drawing ? undefined : storageSwitch}
          open={drawing?.name ?? null}
          onOpen={(name) => void (name === drawing?.name ? close() : open(name).catch(report))}
          onRename={(name) => setDialog({ kind: "rename", name })}
          onNew={() => onMenu("new")}
          onChangeFolder={() => void settle().then(() => setDialog({ kind: "folder" }), report)}
          onClose={drawing ? close : undefined}
        />
      )}
      {dialog?.kind === "rename" && (
        <RenameDialog name={dialog.name} onRename={(title) => rename(dialog.name, title)} onClose={close} />
      )}
      {dialog?.kind === "backups" && drawing && (
        <BackupsDialog
          name={drawing.name}
          title={titleOf(drawing.name)}
          onCopy={(content) => createFrom(`${titleOf(drawing.name)} backup`, content)}
          onRestore={restore}
          onClose={close}
        />
      )}
      {dialog?.kind === "about" && <AboutDialog version={state?.version ?? ""} onClose={close} />}
      {dialog?.kind === "message" && (
        <Modal title={dialog.title} onClose={close}>
          <p role="alert">{dialog.text}</p>
        </Modal>
      )}
    </>
  );
};
