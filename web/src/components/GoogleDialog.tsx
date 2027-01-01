import { useEffect, useRef, useState } from "react";
import { api } from "../api";
import { Modal } from "./Modal";

/** Why the user visits Google: for the first time, for a file, or to sign in again. */
export type GoogleVisit = "connect" | "pick" | "again";

const TEXTS: Record<GoogleVisit, { title: string; text: string }> = {
  connect: {
    title: "Sign in to Google Drive",
    text: "Sign in to your Google account in the new tab, and allow the access to your drawings.",
  },
  pick: {
    title: "Open from Google Drive",
    text: "Pick a drawing in the new tab. Google may ask you to allow the access again.",
  },
  again: { title: "Sign in again", text: "Sign in to the same Google account in the new tab." },
};

const CHECK_INTERVAL = 1000;

interface Props {
  visit: GoogleVisit;
  /** Null when the browser did not allow a new tab. */
  tab: Window | null;
  onDone: (drawing?: string) => void;
  onClose: () => void;
}

/** Waits here while the user is on the pages of Google. */
export const GoogleDialog = ({ visit, tab, onDone, onClose }: Props) => {
  const [link, setLink] = useState("");
  const [error, setError] = useState("");
  const latest = useRef(onDone);
  latest.current = onDone;
  const started = useRef(false);
  const isOver = useRef(false);

  useEffect(() => {
    if (!started.current) {
      started.current = true;
      api.signIn(visit === "pick").then(
        (next) => {
          setLink(next);
          if (tab) {
            tab.location.href = next;
          }
        },
        (failure: Error) => {
          tab?.close();
          setError(failure.message);
        },
      );
    }
  }, [visit, tab]);

  useEffect(() => {
    if (!link || error) {
      return;
    }
    const check = async () => {
      const answer = (await api.google().catch(() => null))?.visit;
      if (isOver.current || !answer || answer.state === "waiting") {
        return;
      }
      if (answer.state === "failed") {
        setError(answer.message ?? "This did not work.");
      } else {
        isOver.current = true;
        latest.current(answer.drawing);
      }
    };
    const timer = setInterval(() => void check(), CHECK_INTERVAL);
    return () => clearInterval(timer);
  }, [link, error]);

  const { title, text } = TEXTS[visit];
  return (
    <Modal title={title} onClose={onClose}>
      {error ? <p role="alert">{error}</p> : <p>{text}</p>}
      <footer>
        {link && !error && (
          <a href={link} target="_blank" rel="noopener noreferrer">
            Open the page of Google again
          </a>
        )}
        <button type="button" onClick={onClose}>
          {error ? "Close" : "Cancel"}
        </button>
      </footer>
    </Modal>
  );
};
