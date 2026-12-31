import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import type { KladodrawImperativeAPI } from "@kladodraw/kladodraw/types";
import { CUSTOM_ICONS } from "../icons/CustomIcons";

const icon = (shapes: ReactNode) => (
  <svg
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
    aria-hidden="true"
  >
    {shapes}
  </svg>
);

const help = icon(
  <>
    <circle cx="12" cy="12" r="8.5" />
    <path d="M9.75 9.75a2.25 2.25 0 1 1 3.3 2c-.7.4-1.05.9-1.05 1.75M12 16.5v.01" />
  </>,
);

const PANELS = [
  {
    name: "default",
    tab: "library",
    label: "Library",
    icon: icon(<path d="M12 6.5C10 5 7 4.5 3.5 5v13.5c3.5-.5 6.5 0 8.5 1.5 2-1.5 5-2 8.5-1.5V5C17 4.5 14 5 12 6.5zm0 0V20" />),
  },
  {
    name: CUSTOM_ICONS,
    tab: undefined,
    label: "Custom Icons",
    icon: icon(
      <>
        <rect x="4" y="4" width="6.5" height="6.5" rx="1.5" />
        <circle cx="16.75" cy="7.25" r="3.25" />
        <path d="M7.25 13.5 10.5 20H4zM16.75 13.25 20 16.75l-3.25 3.5-3.25-3.5z" />
      </>,
    ),
  },
];

/** Finding text opens in the same panel as the library, as another tab. */
const idOf = ({ name, tab = "" }: { name: string; tab?: string }) => `${name}/${tab}`;

/** A strip of icons at the right edge. Each one opens its panel beside it. */
export const SideBar = ({ editor }: { editor: KladodrawImperativeAPI }) => {
  const [open, setOpen] = useState<string>();
  const [hidden, setHidden] = useState(false);

  useEffect(
    () =>
      editor.onChange((_elements, { openSidebar, viewModeEnabled, zenModeEnabled }) => {
        setOpen(openSidebar ? idOf(openSidebar) : undefined);
        setHidden(viewModeEnabled || zenModeEnabled);
      }),
    [editor],
  );

  // The engine leaves an open panel alone when a "sidebar-trigger" is clicked.
  return (
    <nav className="side-bar sidebar-trigger" aria-label="Panels" hidden={hidden}>
      {PANELS.map(({ name, tab, label, icon }) => (
        <button
          key={name}
          type="button"
          title={label}
          aria-label={label}
          aria-pressed={open === idOf({ name, tab })}
          onClick={() => editor.toggleSidebar({ name, tab })}
        >
          {icon}
        </button>
      ))}
      <button
        type="button"
        className="side-bar-end"
        title="Help"
        aria-label="Help"
        onClick={() => editor.updateScene({ appState: { openDialog: { name: "help" } } })}
      >
        {help}
      </button>
    </nav>
  );
};
