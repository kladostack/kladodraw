import { useState } from "react";
import { titleOf } from "../names";
import { Modal } from "./Modal";

interface Props {
  name: string;
  onRename: (title: string) => Promise<void>;
  onClose: () => void;
}

export const RenameDialog = ({ name, onRename, onClose }: Props) => {
  const [title, setTitle] = useState(titleOf(name));
  const [error, setError] = useState("");

  return (
    <Modal title="Rename drawing" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          onRename(title).catch((failure: Error) => setError(failure.message));
        }}
      >
        <label>
          Name
          <input value={title} onChange={(event) => setTitle(event.target.value)} autoFocus />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="submit" className="primary" disabled={!title.trim()}>
            Rename
          </button>
        </footer>
      </form>
    </Modal>
  );
};
