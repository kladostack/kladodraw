import { useEffect, useState } from "react";
import { api } from "../api";
import type { Update } from "../api";
import { Modal } from "./Modal";

type Check = { state: "idle" | "asking" } | { state: "failed"; message: string } | { state: "done"; update: Update };

const describe = (version: string, { latest, newer }: Update) => {
  if (!latest) {
    return "Nothing is released yet.";
  }
  if (newer) {
    return `Kladodraw ${latest} is available.`;
  }
  return version ? "You have the newest version." : `The newest release is ${latest}.`;
};

export const AboutDialog = ({ version, onClose }: { version: string; onClose: () => void }) => {
  const [notices, setNotices] = useState("");
  const [check, setCheck] = useState<Check>({ state: "idle" });

  useEffect(() => {
    fetch("/THIRD_PARTY_NOTICES.txt")
      .then((response) => response.text())
      .then(setNotices, () => setNotices("The notices could not be loaded."));
  }, []);

  const ask = () => {
    setCheck({ state: "asking" });
    api.checkForUpdates().then(
      (update) => setCheck({ state: "done", update }),
      (error: Error) => setCheck({ state: "failed", message: error.message }),
    );
  };

  return (
    <Modal title="About Kladodraw" onClose={onClose}>
      <p>A local-first drawing app. Your drawings stay in the folder you choose.</p>
      <p>{version ? `Version ${version}` : "Development build"}</p>
      <p>
        <button type="button" onClick={ask} disabled={check.state === "asking"}>
          Check for updates
        </button>
      </p>
      <p role="status" aria-label="Updates">
        {check.state === "asking" && "Asking GitHub"}
        {check.state === "failed" && check.message}
        {check.state === "done" && (
          <>
            {describe(version, check.update)}{" "}
            {check.update.latest && (
              <a href={check.update.link} target="_blank" rel="noopener noreferrer">
                Show it on GitHub
              </a>
            )}
          </>
        )}
      </p>
      <h3>Licenses</h3>
      <pre className="notices" tabIndex={0}>
        {notices}
      </pre>
    </Modal>
  );
};
