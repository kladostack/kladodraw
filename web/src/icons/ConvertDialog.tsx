import { useEffect, useState } from "react";
import { Modal } from "../components/Modal";
import type { Section } from "./convert";
import { fetchSets, SINGLE_FILES } from "./icon-set";

interface Props {
  onConvert: (name: string, section: Section) => Promise<void>;
  onClose: () => void;
}

const MY_ICONS: Section = { set: SINGLE_FILES.id, category: "" };

const fetchSections = async () =>
  (await fetchSets()).sets
    .map(({ id, name, icons }) => ({
      name,
      sections: [...new Set(icons.map(({ category }) => category))]
        .map((category): Section => ({ set: id, category }))
        .filter(({ set, category }) => set !== MY_ICONS.set || category),
    }))
    .filter(({ sections }) => sections.length);

export const ConvertDialog = ({ onConvert, onClose }: Props) => {
  const [name, setName] = useState("");
  const [sets, setSets] = useState<Awaited<ReturnType<typeof fetchSections>>>([]);
  const [section, setSection] = useState(JSON.stringify(MY_ICONS));
  const [error, setError] = useState("");
  const [isBusy, setBusy] = useState(false);

  useEffect(() => {
    fetchSections().then(setSets, (failure: Error) => setError(failure.message));
  }, []);

  return (
    <Modal title="Convert to a custom icon" onClose={onClose}>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          setBusy(true);
          setError("");
          onConvert(name.trim(), JSON.parse(section))
            .catch((failure: Error) => setError(failure.message))
            .finally(() => setBusy(false));
        }}
      >
        <label>
          Name
          <input value={name} onChange={(event) => setName(event.target.value)} autoFocus />
        </label>
        <label>
          Section
          <select value={section} onChange={(event) => setSection(event.target.value)}>
            <option value={JSON.stringify(MY_ICONS)}>{SINGLE_FILES.name}</option>
            {sets.map(({ name: title, sections }, index) => (
              <optgroup key={index} label={title}>
                {sections.map((choice) => (
                  <option key={choice.category} value={JSON.stringify(choice)}>
                    {choice.category || (sections.length > 1 ? "Other" : title)}
                  </option>
                ))}
              </optgroup>
            ))}
          </select>
        </label>
        {error && <p role="alert">{error}</p>}
        <footer>
          <button type="submit" className="primary" disabled={isBusy || !name.trim()}>
            Convert
          </button>
        </footer>
      </form>
    </Modal>
  );
};
