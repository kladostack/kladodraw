import { useEffect, useState } from "react";
import { api } from "../api";
import type { Backup } from "../api";
import type { BackupReason } from "../autosave";
import { Modal } from "./Modal";

const REASONS: Record<BackupReason, string> = {
  opened: "Before your changes",
  removed: "Before shapes were removed somewhere else",
  conflict: "Other version of a conflict",
  merge: "Before merging a second file",
  copy: "Second file that was merged",
  restore: "Before restoring a backup",
};

interface Props {
  name: string;
  title: string;
  onCopy: (content: string) => Promise<void>;
  onRestore: (content: string) => Promise<void>;
  onClose: () => void;
}

export const BackupsDialog = ({ name, title, onCopy, onRestore, onClose }: Props) => {
  const [backups, setBackups] = useState<Backup[] | null>(null);
  const [error, setError] = useState("");
  const [isWorking, setWorking] = useState(false);

  useEffect(() => {
    api.backups(name).then(setBackups, (failure: Error) => setError(failure.message));
  }, [name]);

  const use = async (id: string, action: (content: string) => Promise<void>) => {
    setWorking(true);
    setError("");
    try {
      await action(await api.backup(name, id));
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : "Something went wrong.");
      setWorking(false);
    }
  };

  return (
    <Modal title={`Backups of ${title}`} onClose={onClose}>
      <p>The current version is backed up before a backup replaces it.</p>
      {error && <p role="alert">{error}</p>}
      {backups?.length === 0 && <p>There are no backups of this drawing yet.</p>}
      <ul className="rows backups" aria-label="Backups">
        {backups?.map(({ id, time, reason }) => (
          <li key={id}>
            <div>
              <time dateTime={time}>{new Date(time).toLocaleString()}</time>
              <span>{REASONS[reason]}</span>
            </div>
            <button type="button" className="plain" disabled={isWorking} onClick={() => void use(id, onCopy)}>
              Open as a copy
            </button>
            <button type="button" className="plain" disabled={isWorking} onClick={() => void use(id, onRestore)}>
              Restore
            </button>
          </li>
        ))}
      </ul>
    </Modal>
  );
};
