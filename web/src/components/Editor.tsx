import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type { DragEvent } from "react";
import { DefaultSidebar, Kladodraw, MainMenu, useHandleLibrary } from "@kladodraw/kladodraw";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { api } from "../api";
import type { Theme } from "../api";
import { Autosave } from "../autosave";
import type { SaveStatus } from "../autosave";
import { fingerprintOf, serializeDrawing } from "../drawing";
import type { parseDrawing, Scene } from "../drawing";
import type { Icon } from "../icons/icon-set";
import { SideBar } from "./SideBar";
import { CustomIcons } from "../icons/CustomIcons";
import { ICON_TYPE, placeIcon } from "../icons/place";

export interface OpenDrawing {
  /** Changes when another file is opened, and stays when this one is renamed. */
  id: number;
  name: string;
  revision: string;
  parsed: ReturnType<typeof parseDrawing>;
}

export type MenuAction = "drawings" | "new" | "import" | "rename" | "about";

const MENU: readonly { action: MenuAction; label: string }[] = [
  { action: "drawings", label: "Drawings" },
  { action: "new", label: "New drawing" },
  { action: "import", label: "Import a file" },
  { action: "rename", label: "Rename" },
];

const STATUS_LABELS: Record<SaveStatus["kind"], string> = {
  saved: "Saved",
  saving: "Saving",
  failed: "Not saved",
  conflict: "Not saved",
};

const UI_OPTIONS = {
  // Files are opened and saved by this app, not by the engine.
  canvasActions: { loadScene: false, saveToActiveFile: false },
  // From this width on, an open panel moves the toolbar aside.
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
  onDiscard: () => void;
}

export const Editor = (props: Props) => {
  const { drawing, title, theme, autosaveRef, onMenu } = props;
  const [editor, setEditor] = useState<KladodrawImperativeAPI | null>(null);
  const [status, setStatus] = useState<SaveStatus>({ kind: "saved" });
  const draggedIcon = useRef<Icon | null>(null);
  const latest = useRef(props);
  latest.current = props;
  const shownTheme = useRef(theme);

  useEffect(() => {
    const { parsed, revision } = drawing;
    const autosave = new Autosave<Scene>({
      revision,
      fingerprint: fingerprintOf,
      serialize: (scene) => serializeDrawing(scene, parsed.unknown),
      write: (content, base) => api.write(latest.current.currentName(), content, base),
      onStatus: setStatus,
    });
    autosaveRef.current = autosave;
    return () => {
      autosave.stop();
      if (autosaveRef.current === autosave) {
        autosaveRef.current = null;
      }
    };
  }, [drawing.id, autosaveRef]); // eslint-disable-line react-hooks/exhaustive-deps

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
        {MENU.map(({ action, label }) => (
          <MainMenu.Item key={action} onSelect={() => onMenu(action)}>
            {label}
          </MainMenu.Item>
        ))}
        <MainMenu.Separator />
        <MainMenu.DefaultItems.Export />
        <MainMenu.DefaultItems.SaveAsImage />
        <MainMenu.DefaultItems.SearchMenu />
        <MainMenu.DefaultItems.Help />
        <MainMenu.DefaultItems.ClearCanvas />
        <MainMenu.Separator />
        <MainMenu.DefaultItems.ToggleTheme />
        <MainMenu.DefaultItems.ChangeCanvasBackground />
        <MainMenu.Separator />
        <MainMenu.Item onSelect={() => onMenu("about")}>About</MainMenu.Item>
      </MainMenu>
    ),
    [onMenu],
  );

  const onDragIcon = useCallback((icon: Icon) => {
    draggedIcon.current = icon;
  }, []);

  /** Icons are handled here. Everything else that is dropped goes to the engine. */
  const onDrop = (event: DragEvent) => {
    if (!event.dataTransfer.types.includes(ICON_TYPE)) {
      return;
    }
    event.preventDefault();
    event.stopPropagation();
    const icon = draggedIcon.current;
    draggedIcon.current = null;
    if (editor && icon && event.target instanceof HTMLCanvasElement) {
      // so that the keyboard works on the new icon and not on the list
      event.currentTarget.querySelector<HTMLElement>(".kladodraw")?.focus();
      placeIcon(editor, icon, event).catch(() => editor.setToast({ message: "The icon could not be added." }));
    }
  };

  const problem = status.kind === "failed" || status.kind === "conflict" ? status : null;

  return (
    <div className="editor">
      {problem && (
        <div className="banner" role="alert">
          <span>{problem.message} Your latest changes are not saved.</span>
          {problem.kind === "failed" ? (
            <button type="button" onClick={() => void autosaveRef.current?.flush()}>
              Try again
            </button>
          ) : (
            <button type="button" onClick={props.onKeepCopy}>
              Save mine as a copy
            </button>
          )}
          {problem.kind === "conflict" && problem.code === "changed" && (
            <button type="button" onClick={props.onDiscard}>
              Discard mine and load the other
            </button>
          )}
          <button type="button" onClick={() => download(title, autosaveRef.current?.content())}>
            Download my version
          </button>
        </div>
      )}
      <div className="workspace">
        <div className="canvas" onDropCapture={onDrop}>
          <Kladodraw
            {...callbacks}
            kladodrawAPI={setEditor}
            name={title}
            UIOptions={UI_OPTIONS}
            validateEmbeddable={false}
            aiEnabled={false}
            addByDragOnly
            handleKeyboardGlobally
            autoFocus
          >
            {menu}
            <DefaultSidebar docked showTitle />
            {editor && <CustomIcons editor={editor} onDrag={onDragIcon} />}
          </Kladodraw>
          <button type="button" className="title" title="Show all drawings" onClick={() => onMenu("drawings")}>
            <strong>{title}</strong>
            <span className="status" data-status={status.kind} role="status">
              {STATUS_LABELS[status.kind]}
            </span>
          </button>
        </div>
        {editor && <SideBar editor={editor} />}
      </div>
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
