import { useEffect, useState } from "react";
import { api } from "../api";
import type { Drawing } from "../api";
import { titleOf } from "../names";
import { Modal } from "./Modal";

interface Props {
  folder: string;
  open: string | null;
  onOpen: (name: string) => void;
  onRename: (name: string) => void;
  onNew: () => void;
  onChangeFolder: () => void;
  onClose?: () => void;
}

export const DrawingsDialog = ({ folder, open, onOpen, onRename, onNew, onChangeFolder, onClose }: Props) => {
  const [drawings, setDrawings] = useState<Drawing[] | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    api.list().then(setDrawings, (failure: Error) => setError(failure.message));
  }, []);

  return (
    <Modal title="Drawings" onClose={onClose}>
      <p className="folder">{folder}</p>
      {error && <p role="alert">{error}</p>}
      {drawings?.length === 0 && <p>There are no drawings in this folder yet.</p>}
      <ul className="rows" aria-label="Drawings">
        {drawings?.map(({ name, modified }) => (
          <li key={name}>
            <button type="button" aria-current={name === open} onClick={() => onOpen(name)}>
              <span>{titleOf(name)}</span>
              <time dateTime={modified}>{new Date(modified).toLocaleString()}</time>
            </button>
            <button type="button" className="plain" aria-label={`Rename ${titleOf(name)}`} onClick={() => onRename(name)}>
              Rename
            </button>
          </li>
        ))}
      </ul>
      <footer>
        <button type="button" onClick={onChangeFolder}>
          Change folder
        </button>
        <button type="button" className="primary" onClick={onNew}>
          New drawing
        </button>
      </footer>
    </Modal>
  );
};
