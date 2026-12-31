import { useEffect, useState } from "react";
import { api } from "../api";
import type { Drawing, GoogleState } from "../api";
import { titleOf } from "../names";
import { Modal } from "./Modal";

interface Props {
  place: string;
  isDrive: boolean;
  onPick: () => void;
  onDisconnect: () => void;
  open: string | null;
  onOpen: (name: string) => void;
  onRename: (name: string) => void;
  onNew: () => void;
  onChangeFolder: () => void;
  onClose?: () => void;
}

export const DrawingsDialog = (props: Props) => {
  const [drawings, setDrawings] = useState<Drawing[] | null>(null);
  const [google, setGoogle] = useState<GoogleState | null>(null);
  const [error, setError] = useState("");
  const { place, isDrive, open, onOpen, onRename, onNew, onChangeFolder, onClose } = props;

  useEffect(() => {
    api.list().then(setDrawings, (failure: Error) => setError(failure.message));
    if (isDrive) {
      api.google().then(setGoogle, () => {}); // only for the hint below
    }
  }, [isDrive]);

  return (
    <Modal title="Drawings" onClose={onClose}>
      <div className="place">
        <p className="folder">{place}</p>
        {isDrive && (
          <button type="button" onClick={props.onDisconnect}>
            Disconnect
          </button>
        )}
      </div>
      {google && !google.remembered && (
        <p className="warning">
          This computer has no keychain that Kladodraw can use. The sign-in to Google Drive lasts until Kladodraw stops.
        </p>
      )}
      {!drawings && !error && <p>Loading the drawings</p>}
      {error && <p role="alert">{error}</p>}
      {drawings?.length === 0 && (
        <p>
          {isDrive
            ? "There are no drawings here yet. To see one that is in Google Drive already, open it from there once."
            : "There are no drawings in this folder yet."}
        </p>
      )}
      <ul className="rows" aria-label="Drawings">
        {drawings?.map(({ name, modified, waiting }) => (
          <li key={name}>
            <button type="button" aria-current={name === open} onClick={() => onOpen(name)}>
              <span>{titleOf(name)}</span>
              <span className="details">
                {waiting && <em>Not uploaded yet</em>}
                <time dateTime={modified}>{new Date(modified).toLocaleString()}</time>
              </span>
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
        {isDrive && (
          <button type="button" onClick={props.onPick}>
            Open from Google Drive
          </button>
        )}
        <button type="button" className="primary" onClick={onNew}>
          New drawing
        </button>
      </footer>
    </Modal>
  );
};
