import { useEffect, useState } from "react";
import { Modal } from "./Modal";

export const AboutDialog = ({ onClose }: { onClose: () => void }) => {
  const [notices, setNotices] = useState("");

  useEffect(() => {
    fetch("/THIRD_PARTY_NOTICES.txt")
      .then((response) => response.text())
      .then(setNotices, () => setNotices("The notices could not be loaded."));
  }, []);

  return (
    <Modal title="About Kladodraw" onClose={onClose}>
      <p>A local-first drawing app. Your drawings stay in the folder you choose.</p>
      <h3>Licenses</h3>
      <pre className="notices" tabIndex={0}>
        {notices}
      </pre>
    </Modal>
  );
};
