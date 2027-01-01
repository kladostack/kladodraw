import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent, ReactNode } from "react";
import { DefaultSidebar, Kladodraw, MainMenu, useHandleLibrary } from "@kladodraw/kladodraw";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { api } from "../api";
import type { StorageState, StorageStatus, Theme } from "../api";
import { Autosave } from "../autosave";
import type { Conflict, SaveStatus } from "../autosave";
import { fingerprintOf, hasShapes, linkOf, serializeDrawing, withLink } from "../drawing";
import type { parseDrawing, Scene } from "../drawing";
import type { Icon } from "../icons/icon-set";
import { findCopies } from "../sync/copies";
import { OpenDrawingSync } from "../sync/open-drawing";
import { SideBar } from "./SideBar";
import { CustomIcons } from "../icons/CustomIcons";
import { toPageLink } from "../link";
import { LinkDialog } from "./LinkDialog";
import { titleOf } from "../names";
import { ICON_TYPE, placeIcon } from "../icons/place";

export interface OpenDrawing {
  /** Changes when another file is opened, and stays when this one is renamed. */
  id: number;
  name: string;
  revision: string;
  content: string;
  parsed: ReturnType<typeof parseDrawing>;
  status: StorageStatus;
}

export type MenuAction = "drawings" | "new" | "import" | "rename" | "link" | "backups" | "copy" | "about";

/** `when` limits an entry to drawings that can be changed, or only be viewed. */
const MENU: readonly { action: MenuAction; label: string; when?: "editable" | "read-only" }[] = [
  { action: "drawings", label: "Drawings" },
  { action: "new", label: "New drawing" },
  { action: "import", label: "Import a file" },
  { action: "rename", label: "Rename", when: "editable" },
  { action: "link", label: "Link to a page", when: "editable" },
  { action: "backups", label: "Backups", when: "editable" },
  { action: "copy", label: "Save a copy", when: "read-only" },
];

const STATUS_LABELS: Record<SaveStatus["kind"], string> = {
  saved: "Saved",
  saving: "Saving",
  merged: "Merged",
  failed: "Not saved",
  blocked: "Not saved",
};

/** What the storage reports about changes that are saved on this computer. */
const STORAGE: Record<StorageState, { label?: string; text?: string; action?: "sign-in" | "copy" }> = {
  "": {},
  waiting: { label: "Uploading" },
  offline: { label: "Offline. Saved on this computer" },
  "sign-in": {
    label: "Saved on this computer",
    text: "Google Drive needs you to sign in again. Until then your changes are kept on this computer.",
    action: "sign-in",
  },
  full: {
    label: "Saved on this computer",
    text: "Your Google Drive is full. Your changes are kept on this computer, and are uploaded when there is space again.",
  },
  "no-access": {
    label: "Saved on this computer",
    text: "You may no longer change this drawing. Your latest changes are only on this computer.",
    action: "copy",
  },
  failed: {
    label: "Saved on this computer",
    text: "Your latest changes could not be uploaded. They are kept on this computer, and Kladodraw tries again.",
  },
};

const CHECK_INTERVAL = 2000;
/** Sync tools need a while anyway, so their second files are looked for less often. */
const CHECKS_PER_COPY_SEARCH = 5;

const conflictText = ({ conflicts, settings, isCopy }: Conflict) => {
  const things = [
    ...(conflicts ? [conflicts === 1 ? "1 shape" : `${conflicts} shapes`] : []),
    ...settings.map((setting) => `the ${setting}`),
  ];
  const what = things.join(" and ");
  const subject = what[0].toUpperCase() + what.slice(1);
  if (!isCopy) {
    const verb = things.length === 1 && conflicts <= 1 ? "was" : "were";
    return `${subject} ${verb} also changed somewhere else. Your version was kept.`;
  }
  const kept = [
    conflicts > 0 && "The newest version of each shape was kept.",
    settings.length > 0 && `This drawing kept its own ${settings.join(" and ")}.`,
  ];
  return `${subject} differed between the two files. ${kept.filter(Boolean).join(" ")}`;
};

const UI_OPTIONS = {
  // Files are opened and saved by this app, not by the engine.
  canvasActions: { loadScene: false, saveToActiveFile: false },
  // From this width on, a panel stays open while the canvas is used.
  dockedSidebarBreakpoint: 1000,
};

const libraryAdapter = {
  load: async () => (await api.library()) as any,
  save: async (data: unknown) => void (await api.saveLibrary(data)),
};

interface Props {
  drawing: OpenDrawing;
  title: string;
  theme: Theme;
  /** Reads the current name, because a drawing can be renamed while open. */
  currentName: () => string;
  autosaveRef: { current: Autosave<Scene> | null };
  onTheme: (theme: Theme) => void;
  onMenu: (action: MenuAction) => void;
  onSceneFile: (file: File) => void;
  onKeepCopy: () => void;
  onSignIn: () => void;
  storageSwitch: ReactNode;
  onError: (error: unknown) => void;
  isLinkOpen: boolean;
  onCloseLink: () => void;
}

export const Editor = (props: Props) => {
  const { drawing, title, theme, autosaveRef, onMenu } = props;
  const [editor, setEditor] = useState<KladodrawImperativeAPI | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved" });
  const [storage, setStorage] = useState<StorageState>(drawing.status.state);
  const [isReadOnly, setReadOnly] = useState(drawing.status.readOnly);
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [copy, setCopy] = useState("");
  const [link, setLink] = useState(() => linkOf(drawing.parsed.unknown));
  const syncRef = useRef<OpenDrawingSync | null>(null);
  const [isMerging, setMerging] = useState(false);
  const postponed = useRef(new Set<string>());
  const editorRef = useRef<KladodrawImperativeAPI | null>(null);
  editorRef.current = editor;
  const canvasRef = useRef<HTMLDivElement>(null);
  const draggedIcon = useRef<Icon | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const shownTheme = useRef(theme);

  useEffect(() => {
    const { parsed, revision, content } = drawing;
    const name = () => latest.current.currentName();
    const sync = new OpenDrawingSync(() => editorRef.current, parsed.unknown, (unknown) => setLink(linkOf(unknown)));
    syncRef.current = sync;
    const autosave = new Autosave<Scene>({
      revision,
      content,
      fingerprint: (scene) => `${fingerprintOf(scene)}|${linkOf(sync.unknown)}`,
      serialize: (scene) => serializeDrawing(scene, sync.unknown),
      write: (next, base) => api.write(name(), next, base),
      readNewer: (known) => api.newer(name(), known),
      readRevision: async () => {
        const { revision: newest, state, readOnly } = await api.revision(name());
        setStorage(state);
        setReadOnly(readOnly);
        return newest;
      },
      backup: async (reason, version) => {
        // An empty drawing is not worth a place in the list.
        if (reason !== "opened" || hasShapes(version)) {
          await api.saveBackup(name(), reason, version);
        }
      },
      merge: sync.merge,
      replace: sync.replace,
      isBusy: sync.isBusy,
      onSave: sync.onSave,
      onOpened: sync.onOpened,
      onStatus: setStatus,
      onConflict: setConflict,
    });
    autosaveRef.current = autosave;

    let checks = 0;
    const check = async () => {
      await autosave.poll();
      if (checks++ % CHECKS_PER_COPY_SEARCH === 0) {
        const copies = await findCopies(name(), () => editorRef.current?.getSceneElements() ?? []).catch(() => []);
        if (autosaveRef.current === autosave) {
          setCopy(copies.find((candidate) => !postponed.current.has(candidate)) ?? "");
        }
      }
    };
    let isChecking = false;
    const checkOnce = () => {
      if (!isChecking) {
        isChecking = true;
        void check().finally(() => (isChecking = false));
      }
    };
    const timer = setInterval(checkOnce, CHECK_INTERVAL);
    const onShow = () => document.visibilityState === "visible" && checkOnce();
    document.addEventListener("visibilitychange", onShow);
    return () => {
      clearInterval(timer);
      document.removeEventListener("visibilitychange", onShow);
      autosave.stop();
      if (autosaveRef.current === autosave) {
        autosaveRef.current = null;
      }
    };
  }, [drawing.id, autosaveRef]); // eslint-disable-line react-hooks/exhaustive-deps

  const saveLink = (next: string) => {
    const sync = syncRef.current!;
    sync.unknown = withLink(sync.unknown, next);
    setLink(next);
    autosaveRef.current?.touch();
    props.onCloseLink();
  };

  const mergeCopy = async () => {
    setMerging(true);
    try {
      const { content, revision } = await api.read(copy);
      if (await autosaveRef.current?.mergeCopy(content)) {
        // Only the version that was merged is removed. A newer one stays.
        await api.remove(copy, revision);
        setCopy("");
      }
    } catch (error) {
      props.onError(error);
    } finally {
      setMerging(false);
    }
  };

  useHandleLibrary({ kladodrawAPI: editor, adapter: libraryAdapter, validateLibraryUrl: () => false });

  // The engine compares its props, so they stay the same between renders. Without
  // this every status change would render the whole editor again.
  const callbacks = useMemo(
    () => ({
      initialData: {
        ...drawing.parsed.data,
        appState: { ...drawing.parsed.data.appState, theme },
        scrollToContent: true,
      },
      onChange: (elements: Scene["elements"], appState: Scene["appState"], files: Scene["files"]) => {
        autosaveRef.current?.change({ elements, appState, files });
        if (appState.theme !== shownTheme.current) {
          shownTheme.current = appState.theme;
          latest.current.onTheme(appState.theme);
        }
      },
      onSceneFile: (file: File) => latest.current.onSceneFile(file),
    }),
    [drawing.id], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const menu = useMemo(
    () => (
      <MainMenu>
        {MENU.filter(({ when }) => !when || (when === "read-only") === isReadOnly).map(({ action, label }) => (
          <MainMenu.Item key={action} onSelect={() => onMenu(action)}>
            {label}
          </MainMenu.Item>
        ))}
        <MainMenu.Separator />
        <MainMenu.DefaultItems.Export />
        <MainMenu.DefaultItems.SaveAsImage />
        <MainMenu.DefaultItems.SearchMenu />
        <MainMenu.DefaultItems.Help />
        {!isReadOnly && <MainMenu.DefaultItems.ClearCanvas />}
        <MainMenu.Separator />
        <MainMenu.DefaultItems.ToggleTheme />
        {!isReadOnly && <MainMenu.DefaultItems.ChangeCanvasBackground />}
        <MainMenu.Separator />
        <MainMenu.Item onSelect={() => onMenu("about")}>About</MainMenu.Item>
      </MainMenu>
    ),
    [onMenu, isReadOnly],
  );

  const onDragIcon = useCallback((icon: Icon) => {
    draggedIcon.current = icon;
  }, []);

  const addIcon = useCallback(
    (icon: Icon, place: { clientX: number; clientY: number }) => {
      // so that the keyboard works on the new icon and not on the list
      canvasRef.current?.querySelector<HTMLElement>(".kladodraw")?.focus();
      placeIcon(editor!, icon, place).catch(() => editor!.setToast({ message: "The icon could not be added." }));
    },
    [editor],
  );

  /** Icons are handled here. Everything else that is dropped goes to the engine. */
  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(ICON_TYPE)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const icon = draggedIcon.current;
    draggedIcon.current = null;
    if (editor && icon && !isReadOnly && event.target instanceof HTMLCanvasElement) {
      addIcon(icon, event);
    }
  };

  const page = link && toPageLink(link);
  const problem = status.kind === "failed" || status.kind === "blocked" ? status : null;
  const isUnsaved = problem?.kind === "failed" || (problem?.kind === "blocked" && problem.unsaved);

  const canCopy = problem?.kind === "blocked" || problem?.code === "read-only";
  const notice = problem ? {} : STORAGE[storage];
  const label = status.kind === "saved" && isReadOnly ? "View only" : STATUS_LABELS[status.kind];

  return (
    <div className="editor">
      {notice.text && (
        <div className="banner" role="status" aria-label="Storage">
          <span>{notice.text}</span>
          {notice.action === "sign-in" && (
            <button type="button" onClick={props.onSignIn}>
              Sign in again
            </button>
          )}
          {notice.action === "copy" && (
            <button type="button" onClick={props.onKeepCopy}>
              Save mine as a copy
            </button>
          )}
        </div>
      )}
      {problem && (
        <div className="banner" role="alert">
          <span>
            {problem.message}
            {isUnsaved && " Your latest changes are not saved."}
          </span>
          {problem.kind === "failed" && (
            <button type="button" onClick={() => void autosaveRef.current?.flush()}>
              Try again
            </button>
          )}
          {canCopy && (
            <button type="button" onClick={props.onKeepCopy}>
              Save mine as a copy
            </button>
          )}
          <button type="button" onClick={() => download(title, autosaveRef.current?.content())}>
            Download my version
          </button>
        </div>
      )}
      {conflict && (
        <div className="banner" role="status" aria-label="Conflict">
          <span>{conflictText(conflict)}</span>
          <button type="button" onClick={() => onMenu("backups")}>
            Show backups
          </button>
          <button type="button" onClick={() => setConflict(null)}>
            Dismiss
          </button>
        </div>
      )}
      {copy && (
        <div className="banner" role="status" aria-label="Conflicted copy">
          <span>
            A sync tool made a second file of this drawing, <strong>{titleOf(copy)}</strong>.
          </span>
          <button type="button" disabled={isMerging} onClick={() => void mergeCopy()}>
            Merge
          </button>
          <button
            type="button"
            disabled={isMerging}
            onClick={() => {
              postponed.current.add(copy);
              setCopy("");
            }}
          >
            Not now
          </button>
        </div>
      )}
      <div className="workspace">
        <div className="canvas" ref={canvasRef} onDropCapture={onDrop}>
          <Kladodraw
            {...callbacks}
            kladodrawAPI={setEditor}
            name={title}
            UIOptions={UI_OPTIONS}
            validateEmbeddable={false}
            aiEnabled={false}
            addByDragOnly
            viewModeEnabled={isReadOnly || undefined}
            handleKeyboardGlobally
            autoFocus
          >
            {menu}
            <DefaultSidebar docked showTitle />
            {editor && !isReadOnly && (
              <CustomIcons
                editor={editor}
                onDrag={onDragIcon}
                onAdd={(icon) => addIcon(icon, editor.getInsertPosition())}
              />
            )}
          </Kladodraw>
          <div className="storage">{props.storageSwitch}</div>
          <div className="title">
            <button type="button" title="Show all drawings" onClick={() => onMenu("drawings")}>
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinejoin="round" aria-hidden="true">
                <path d="M3.5 18.5v-13h6l2 2.5h9v10.5z" />
              </svg>
              <strong>{title}</strong>
              <span className="status" data-status={status.kind} role="status">
                {(status.kind === "saved" && notice.label) || label}
              </span>
            </button>
            {page && (
              <a href={page} target="_blank" rel="noopener noreferrer" title={`Open ${page}`} aria-label="Open the linked page">
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <path d="M10 14a4 4 0 0 0 6 .4l3-3a4 4 0 0 0-5.7-5.7l-1 1M14 10a4 4 0 0 0-6-.4l-3 3a4 4 0 0 0 5.7 5.7l1-1" />
                </svg>
              </a>
            )}
          </div>
        </div>
        {editor && !isReadOnly && <SideBar editor={editor} />}
      </div>
      {props.isLinkOpen && <LinkDialog link={link} onSave={saveLink} onClose={props.onCloseLink} />}
    </div>
  );
};

/** Works without the app, because the browser saves the file itself. */
const download = (title: string, content: string | null | undefined) => {
  if (!content) {
    return;
  }
  const link = document.createElement("a");
  link.href = URL.createObjectURL(new Blob([content], { type: "application/json" }));
  link.download = `${title}.kladodraw`;
  link.click();
  URL.revokeObjectURL(link.href);
};
