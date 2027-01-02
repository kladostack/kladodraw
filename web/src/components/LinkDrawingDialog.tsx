import { useCallback, useEffect, useState } from "react";
import type { ReactNode } from "react";
import { api, ApiError } from "../api";
import type { Drawing, Storage } from "../api";
import { EMPTY_DRAWING } from "../drawing";
import { matchesSearch, nameOf, titleOf } from "../names";
import { Modal } from "./Modal";
import { StorageSwitch } from "./StorageSwitch";

interface PlaceProps {
  /** Where the other drawing is. It can differ from the open one. */
  storage: Storage;
  onStorage: (storage: Storage) => void;
  onSignIn: () => void;
  onClose: () => void;
}

const toApiError = (error: unknown) =>
  error instanceof ApiError ? error : new ApiError("failed", error instanceof Error ? error.message : "Something went wrong.");

const useDrawings = (storage: Storage) => {
  const [result, setResult] = useState<{ storage: Storage; drawings?: Drawing[]; isOffline?: boolean; error?: ApiError } | null>(null);
  const [tries, setTries] = useState(0);
  useEffect(() => {
    let isCurrent = true;
    setResult(null);
    api.listIn(storage).then(
      (answer) => isCurrent && setResult({ storage, ...answer }),
      (error) => isCurrent && setResult({ storage, error: toApiError(error) }),
    );
    return () => {
      isCurrent = false; // the user switched, so a late answer is for the other place
    };
  }, [storage, tries]);
  const retry = useCallback(() => setTries((count) => count + 1), []);
  // right after a switch, the last answer is still the one of the other place
  return { ...(result?.storage === storage ? result : {}), retry };
};

/** Says why a place cannot be used, and what helps. */
const PlaceProblem = ({ error, onSignIn, onRetry }: { error: ApiError; onSignIn: () => void; onRetry?: () => void }) =>
  error.code === "sign-in" ? (
    <div className="place-problem">
      <p>Sign in to Google Drive to link to a drawing there. The open drawing stays where it is.</p>
      <button type="button" className="primary" onClick={onSignIn}>
        Sign in with Google
      </button>
    </div>
  ) : (
    <div className="place-problem">
      <p role="alert">{error.message}</p>
      {onRetry && (
        <button type="button" onClick={onRetry}>
          Try again
        </button>
      )}
    </div>
  );

interface ChooseProps extends PlaceProps {
  /** The open drawing, which is left out. Empty for the other place. */
  open: string;
  onChoose: (name: string) => void;
  onPick: () => void;
}

export const ChooseDrawingDialog = ({ open, storage, onStorage, onSignIn, onPick, onChoose, onClose }: ChooseProps) => {
  const { drawings: all, isOffline, error, retry } = useDrawings(storage);
  const [search, setSearch] = useState("");
  const drawings = all?.filter(({ name }) => name !== open);
  const found = drawings?.filter(({ name }) => matchesSearch(titleOf(name), search));

  let hint: ReactNode = null;
  if (isOffline) {
    hint = <p role="status">Google Drive cannot be reached now. These are the drawings that are known on this computer.</p>;
  } else if (drawings?.length === 0) {
    hint = <p>There is no other drawing here yet.</p>;
  }

  return (
    <Modal title="Link to a drawing" onClose={onClose}>
      <StorageSwitch storage={storage} onSwitch={onStorage} />
      {!all && !error && <p role="status">Loading the drawings</p>}
      {error && <PlaceProblem error={error} onSignIn={onSignIn} onRetry={retry} />}
      {hint}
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
        {found?.map(({ name, modified }) => (
          <li key={name}>
            <button type="button" onClick={() => onChoose(name)}>
              <span>{titleOf(name)}</span>
              <span className="details">
                <time dateTime={modified}>{new Date(modified).toLocaleString()}</time>
              </span>
            </button>
          </li>
        ))}
      </ul>
      {storage === "drive" && all && !isOffline && (
        <footer>
          <button type="button" onClick={onPick}>
            Pick another one from Google Drive
          </button>
        </footer>
      )}
    </Modal>
  );
};

interface CreateProps extends PlaceProps {
  title: string;
  onCreated: (name: string) => void;
}

export const CreateLinkedDialog = ({ title: suggested, storage, onStorage, onSignIn, onCreated, onClose }: CreateProps) => {
  const { drawings, error: placeError, retry } = useDrawings(storage);
  const [title, setTitle] = useState(suggested);
  const [error, setError] = useState<ApiError | null>(null);
  const [isCreating, setCreating] = useState(false);

  useEffect(() => setError(null), [storage]);

  const create = async () => {
    setCreating(true);
    setError(null);
    try {
      const name = nameOf(title);
      await api.createIn(storage, name, EMPTY_DRAWING);
      onCreated(name);
    } catch (failure) {
      setError(toApiError(failure));
      setCreating(false);
    }
  };

  return (
    <Modal title="Create and link a new drawing" onClose={onClose}>
      <StorageSwitch storage={storage} onSwitch={(next) => !isCreating && onStorage(next)} />
      {placeError ? (
        <PlaceProblem error={placeError} onSignIn={onSignIn} onRetry={retry} />
      ) : (
        <form
          onSubmit={(event) => {
            event.preventDefault();
            void create();
          }}
        >
          <label>
            Name
            <input value={title} onChange={(event) => setTitle(event.target.value)} onFocus={(event) => event.target.select()} autoFocus />
          </label>
          {error && <PlaceProblem error={error} onSignIn={onSignIn} />}
          <footer>
            <button type="submit" className="primary" disabled={!title.trim() || isCreating || !drawings}>
              Create and link
            </button>
          </footer>
        </form>
      )}
    </Modal>
  );
};
