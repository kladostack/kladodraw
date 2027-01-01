import { useEffect, useMemo, useRef, useState } from "react";
import type { ChangeEvent, DragEvent, KeyboardEvent } from "react";
import { Sidebar, useDoubleTap } from "@kladodraw/kladodraw";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { api } from "../api";
import { asIconSet, loadIcons } from "./icon-set";
import type { Icon, IconSet } from "./icon-set";
import { ICON_TYPE } from "./place";

export const CUSTOM_ICONS = "custom-icons";
const TITLE = "Custom Icons";

/** A set can hold thousands of icons, so they are shown in parts. */
const PAGE = 120;

const messageOf = (error: unknown) => (error instanceof Error ? error.message : "Something went wrong.");

const fetchSets = async () => {
  const sets = await Promise.all((await api.iconSets()).map(async (id) => asIconSet(id, await api.iconSet(id))));
  return {
    sets: sets.filter((set) => set !== null).sort((a, b) => a.name.localeCompare(b.name)),
    unreadable: sets.some((set) => set === null),
  };
};

const byCategory = (icons: Icon[]) => {
  const groups = new Map<string, Icon[]>();
  for (const icon of icons) {
    const group = groups.get(icon.category);
    if (group) {
      group.push(icon);
    } else {
      groups.set(icon.category, [icon]);
    }
  }
  return [...groups];
};

interface Picking {
  picked: Icon | null;
  onPick: (icon: Icon) => void;
  onDrag: (icon: Icon) => void;
}

const Grid = ({ icons, picked, onPick, onDrag }: { icons: Icon[] } & Picking) => {
  const [shown, setShown] = useState(PAGE);
  return (
    <>
      <div className="icon-grid">
        {icons.slice(0, shown).map((icon, index) => (
          <button
            key={index}
            type="button"
            title={icon.name}
            aria-label={icon.name}
            aria-pressed={icon === picked}
            draggable
            onClick={() => onPick(icon)}
            onDragStart={(event: DragEvent) => {
              event.dataTransfer.setData(ICON_TYPE, "");
              event.dataTransfer.effectAllowed = "copy";
              onDrag(icon);
            }}
          >
            <img src={icon.dataURL} alt="" draggable={false} />
          </button>
        ))}
      </div>
      {icons.length > shown && (
        <button type="button" className="more" onClick={() => setShown(shown + PAGE)}>
          Show more
        </button>
      )}
    </>
  );
};

/** The icons are only created when the category is open. */
const Category = ({ name, icons, ...picking }: { name: string; icons: Icon[] } & Picking) => {
  const [open, setOpen] = useState(false);
  return (
    <details onToggle={(event) => setOpen(event.currentTarget.open)}>
      <summary>
        {name || "Other"} <small>{icons.length}</small>
      </summary>
      {open && <Grid icons={icons} {...picking} />}
    </details>
  );
};

const SetView = ({ set, query, onRemove, ...picking }: {
  set: IconSet;
  query: string;
  onRemove: () => void;
} & Picking) => {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  const found = useMemo(
    () =>
      set.icons.filter(({ name, category }) => {
        const text = `${name} ${category}`.toLowerCase();
        return words.every((word) => text.includes(word));
      }),
    [set, words.join(" ")], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const groups = useMemo(() => byCategory(set.icons), [set]);
  if (words.length && !found.length) {
    return null;
  }
  return (
    <section aria-label={set.name}>
      <header>
        <h3 title={set.name}>{set.name}</h3>
        <button type="button" aria-label={`Remove ${set.name}`} onClick={onRemove}>
          Remove
        </button>
      </header>
      {words.length || groups.length === 1 ? (
        <Grid key={words.join(" ")} icons={found} {...picking} />
      ) : (
        groups.map(([name, icons]) => <Category key={name} name={name} icons={icons} {...picking} />)
      )}
    </section>
  );
};

interface Props {
  editor: KladodrawImperativeAPI;
  onDrag: (icon: Icon) => void;
  /** Adds the icon in the middle of the canvas. */
  onAdd: (icon: Icon) => void;
}

const Panel = ({ editor, onDrag, onAdd }: Props) => {
  const isDoubleTap = useDoubleTap();
  const [picked, setPicked] = useState<Icon | null>(null);
  const [sets, setSets] = useState<IconSet[] | null>(null);
  const [query, setQuery] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const filesInput = useRef<HTMLInputElement>(null);
  const folderInput = useRef<HTMLInputElement>(null);

  const run = async (action: () => Promise<string | void>) => {
    setBusy(true);
    setMessage("");
    try {
      setMessage((await action()) ?? "");
    } catch (error) {
      setMessage(messageOf(error));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    const { sets, unreadable } = await fetchSets();
    setSets(sets);
    return unreadable ? "An icon set cannot be read. It was left as it is." : "";
  };

  useEffect(() => {
    void run(refresh);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Another tool or a selection takes the place of the icon.
  useEffect(
    () => editor.onChange((_elements, { activeTool }) => activeTool.type !== "custom" && setPicked(null)),
    [editor],
  );

  /** Shows the properties that the icon gets. The second tap adds it. */
  const pick = (icon: Icon) => {
    if (isDoubleTap(icon)) {
      onAdd(icon);
      return;
    }
    editor.setActiveTool({ type: "custom", customType: "icon" });
    setPicked(icon);
  };

  const onFiles = (event: ChangeEvent<HTMLInputElement>) => {
    const files = [...(event.target.files ?? [])];
    event.target.value = ""; // so that the same file can be chosen again
    if (!files.length) {
      return;
    }
    void run(async () => {
      const { sets: loaded, skipped } = await loadIcons(files, (await fetchSets()).sets);
      for (const { id, name, icons } of loaded) {
        await api.saveIconSet(id, { name, icons });
      }
      await refresh();
      return skipped ? `${skipped} files could not be read and were left out.` : "";
    });
  };

  const remove = (set: IconSet) => {
    if (window.confirm(`Remove the icon set "${set.name}"? Icons that are already in a drawing stay there.`)) {
      void run(async () => {
        await api.deleteIconSet(set.id);
        return refresh();
      });
    }
  };

  // Keep keys typed here away from the shortcuts of the canvas, but not Ctrl+S.
  const onKeyDown = (event: KeyboardEvent) => {
    if (!event.ctrlKey && !event.metaKey) {
      event.stopPropagation();
    }
  };

  return (
    <section className="icons" aria-label={TITLE} onKeyDown={onKeyDown}>
      <div className="icon-actions">
        <button type="button" disabled={busy || !sets} onClick={() => filesInput.current!.click()}>
          Load files
        </button>
        <button type="button" disabled={busy || !sets} onClick={() => folderInput.current!.click()}>
          Load a folder
        </button>
      </div>
      <input ref={filesInput} type="file" hidden multiple accept=".zip,.svg,.png" data-testid="icon-files" onChange={onFiles} />
      <input
        ref={(input) => {
          folderInput.current = input;
          input?.setAttribute("webkitdirectory", "");
        }}
        type="file"
        hidden
        data-testid="icon-folder"
        onChange={onFiles}
      />
      {busy && <p role="status">Loading…</p>}
      {message && <p role="alert">{message}</p>}
      {sets?.length === 0 && !busy && (
        <p>Load your own icons from a ZIP file, a folder, or single SVG and PNG files. They stay on this computer.</p>
      )}
      {!!sets?.length && (
        <>
          <input
            type="search"
            placeholder="Search icons"
            aria-label="Search icons"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
          />
          <div className="icon-sets">
            {sets.map((set) => (
              <SetView
                key={set.id}
                set={set}
                query={query}
                picked={picked}
                onPick={pick}
                onDrag={onDrag}
                onRemove={() => remove(set)}
              />
            ))}
          </div>
        </>
      )}
    </section>
  );
};

/** Opens beside the side bar, at the same place as the library. */
export const CustomIcons = (props: Props) => (
  <Sidebar name={CUSTOM_ICONS} docked>
    <Sidebar.Header>
      <h2 className="icons-title">{TITLE}</h2>
    </Sidebar.Header>
    <Panel {...props} />
  </Sidebar>
);
