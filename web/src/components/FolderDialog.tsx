import { useEffect, useState } from "react";
import { api, ApiError } from "../api";
import type { AppState, FolderList, GoogleState } from "../api";
import { Modal } from "./Modal";

interface Props {
  current: string;
  missing?: string;
  onChosen: (state: AppState) => void;
  onConnect: () => void;
  onUseDrive: () => void;
  onClose?: () => void;
}

const lastPart = (path: string) => path.split(/[/\\]/).filter(Boolean).pop() ?? path;

export const FolderDialog = ({ current, missing, onChosen, onConnect, onUseDrive, onClose }: Props) => {
  const [path, setPath] = useState("");
  const [list, setList] = useState<FolderList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);

  const [google, setGoogle] = useState<GoogleState | null>(null);

  useEffect(() => {
    api.google().then(setGoogle, () => {}); // folders work without it
  }, []);

  const browse = async (next: string) => {
    try {
      const result = await api.folders(next);
      setList(result);
      setPath(result.path);
      setError(null);
    } catch (failure) {
      setError(failure as ApiError);
    }
  };

  useEffect(() => {
    void browse(current);
  }, [current]);

  const choose = async (create: boolean) => {
    try {
      onChosen(await api.chooseFolder(path.trim(), create));
    } catch (failure) {
      setError(failure as ApiError);
    }
  };

  return (
    <Modal title="Choose a folder for your drawings" onClose={onClose}>
      {missing && (
        <p className="warning">
          The folder <strong>{missing}</strong> cannot be opened. Connect it and start again, or choose another one.
        </p>
      )}
      <form
        onSubmit={(event) => {
          event.preventDefault();
          void choose(false);
        }}
      >
        <label>
          Folder
          <input value={path} onChange={(event) => setPath(event.target.value)} spellCheck={false} autoFocus />
        </label>
        <ul className="rows" aria-label="Folders">
          {list?.parent && (
            <li>
              <button type="button" onClick={() => void browse(list.parent)}>
                ↑ Parent folder
              </button>
            </li>
          )}
          {list?.folders.map((folder) => (
            <li key={folder}>
              <button type="button" onClick={() => void browse(folder)}>
                {lastPart(folder)}
              </button>
            </li>
          ))}
        </ul>
        {error && <p role="alert">{error.message}</p>}
        <footer>
          {error?.code === "no-such-folder" && (
            <button type="button" onClick={() => void choose(true)}>
              Create this folder
            </button>
          )}
          <button type="submit" className="primary" disabled={!path.trim()}>
            Use this folder
          </button>
        </footer>
      </form>
      {google?.available && (
        <section className="other-place">
          {google.problem ? (
            <p className="warning">{google.problem}</p>
          ) : (
            <p>
              {google.account
                ? `Google Drive is connected as ${google.account}.`
                : "Or keep your drawings in Google Drive. Kladodraw can only see the files that you create or open with it."}
            </p>
          )}
          {!google.problem && (
            <button type="button" onClick={google.account ? onUseDrive : onConnect}>
              {google.account ? "Use Google Drive" : "Connect Google Drive"}
            </button>
          )}
        </section>
      )}
    </Modal>
  );
};
