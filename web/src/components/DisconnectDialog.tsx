import { useState } from "react";
import { ApiError } from "../api";
import { Modal } from "./Modal";

interface Props {
  onDisconnect: (force: boolean) => Promise<void>;
  onClose: () => void;
}

export const DisconnectDialog = ({ onDisconnect, onClose }: Props) => {
  const [isBusy, setBusy] = useState(false);
  const [error, setError] = useState<Error | null>(null);
  const isWaiting = error instanceof ApiError && error.code === "waiting";

  const disconnect = async () => {
    if (isBusy) {
      return;
    }
    setBusy(true);
    try {
      await onDisconnect(isWaiting);
    } catch (failure) {
      setError(failure as Error);
      setBusy(false);
    }
  };

  return (
    <Modal title="Disconnect Google Drive" onClose={isBusy ? undefined : onClose}>
      <p>
        Kladodraw forgets the sign-in and removes its copies from this computer. Your files in Google Drive stay as they
        are.
      </p>
      <p>
        Google still lists Kladodraw as an app with access. You can remove that{" "}
        <a href="https://myaccount.google.com/connections" target="_blank" rel="noopener noreferrer">
          in your Google account
        </a>
        , which also ends the sign-in on your other computers.
      </p>
      {error && (
        <p role="alert" className="warning">
          {error.message}
          {isWaiting && " They stay on this computer, and are uploaded when you connect the same account again."}
        </p>
      )}
      <footer>
        <button type="button" disabled={isBusy} onClick={onClose}>
          Cancel
        </button>
        {/* Not disabled, because it would lose the focus. Then keys reach the canvas. */}
        <button type="button" className="primary" aria-disabled={isBusy} onClick={() => void disconnect()}>
          {isBusy ? "Uploading the last changes" : isWaiting ? "Disconnect anyway" : "Disconnect"}
        </button>
      </footer>
    </Modal>
  );
};
