import { useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api } from "../api";
import type { Drawing, GoogleState } from "../api";
import { matchesSearch, titleOf } from "../names";
import { Modal } from "./Modal";

interface Props {
  place: string;
  isDrive: boolean;
  onPick: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
  /** Shown while no drawing is open, because the one of the editor is not there. */
  storageSwitch?: ReactNode;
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
  const [search, setSearch] = useState("");
  const found = drawings?.filter(({ name }) => matchesSearch(titleOf(name), search));
  const { place, isDrive, open, onOpen, onRename, onNew, onChangeFolder, onClose } = props;

  useEffect(() => {
    api.list().then(setDrawings, (failure: Error) => setError(failure.message));
    if (isDrive) {
      api.google().then(setGoogle, () => {}); // only for the hint below
    }
  }, [isDrive]);

  return (
    <Modal title={isDrive ? "Drawings in Google Drive" : "Drawings on this computer"} isLarge onClose={onClose}>
      {props.storageSwitch}
      <div className="place">
        {!isDrive && (
          <>
            <p className="folder">{place}</p>
            <button type="button" onClick={onChangeFolder}>
              Change folder
            </button>
          </>
        )}
        {isDrive && google && (
          <>
            <p className="folder">
              {google.signedOut ? "Not signed in. Last account: " : "Signed in as "}
              {google.account}
            </p>
            {google.signedOut && (
              <button type="button" className="primary" onClick={props.onSignIn}>
                Sign in again
              </button>
            )}
            <button type="button" onClick={props.onSignOut}>
              {google.signedOut ? "Remove account" : "Sign out"}
            </button>
          </>
        )}
      </div>
      {google && !google.signedOut && !google.remembered && (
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
      {!!drawings?.length && (
        <input
          type="search"
          placeholder="Search drawings"
          aria-label="Search drawings"
          value={search}
          onChange={(event) => setSearch(event.target.value)}
          autoFocus
        />
      )}
      {!!drawings?.length && !found?.length && <p role="status">No drawing has this name.</p>}
      <ul className="rows" aria-label="Drawings">
        {found?.map(({ name, modified, waiting }) => (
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
