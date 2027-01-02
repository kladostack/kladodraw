import type { ReactNode } from "react";
import type { Storage } from "../api";

export type { Storage };

const icon = (shapes: ReactNode) => (
  <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {shapes}
  </svg>
);

const STORAGES: readonly { storage: Storage; label: string; hint: string; icon: ReactNode }[] = [
  {
    storage: "folder",
    label: "This computer",
    hint: "Keep drawings in a folder on this computer",
    icon: icon(<path d="M4 5h16v11H4zM9 20h6M12 16v4" />),
  },
  {
    storage: "drive",
    label: "Google Drive",
    hint: "Keep drawings in your Google Drive",
    icon: icon(<path d="M7 18.5a4.25 4.25 0 0 1-.4-8.5 5.75 5.75 0 0 1 11-.5 4.5 4.5 0 0 1-.6 9z" />),
  },
];

export const labelOf = (storage: Storage) => STORAGES.find((known) => known.storage === storage)!.label;

interface Props {
  storage: Storage;
  onSwitch: (storage: Storage) => void;
}

/** Chooses where the drawings are. Everything else shows only that place. */
export const StorageSwitch = ({ storage: current, onSwitch }: Props) => (
  <div className="storage-switch" role="radiogroup" aria-label="Where drawings are kept">
    {STORAGES.map(({ storage, label, hint, icon }) => (
      <button
        key={storage}
        type="button"
        role="radio"
        aria-checked={storage === current}
        aria-label={label}
        title={hint}
        onClick={() => storage !== current && onSwitch(storage)}
      >
        {icon}
        <span>{label}</span>
      </button>
    ))}
  </div>
);
