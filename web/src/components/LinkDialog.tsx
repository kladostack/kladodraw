import { useState } from "react";
import type { FormEvent } from "react";
import { toPageLink } from "../link";
import { Modal } from "./Modal";

interface Props {
  link: string;
  onSave: (link: string) => void;
  onClose: () => void;
}

export const LinkDialog = ({ link, onSave, onClose }: Props) => {
  const [text, setText] = useState(link);
  const [error, setError] = useState("");
  const page = link && toPageLink(link);

  const submit = (event: FormEvent) => {
    event.preventDefault();
    const next = text.trim() && toPageLink(text);
    if (next === null) {
      setError("Enter the address of a page, such as https://example.com/page.");
    } else {
      onSave(next);
    }
  };

  return (
    <Modal title="Link of this drawing" onClose={onClose}>
      <form onSubmit={submit}>
        <label>
          Page that this drawing belongs to
          <input
            autoFocus
            value={text}
            placeholder="https://example.com/page"
            onChange={(event) => setText(event.target.value)}
          />
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          {page && (
            <a href={page} target="_blank" rel="noopener noreferrer">
              Open the page
            </a>
          )}
          {link && (
            <button type="button" onClick={() => onSave("")}>
              Remove link
            </button>
          )}
          <button type="submit" className="primary">
            Save
          </button>
        </footer>
      </form>
    </Modal>
  );
};
