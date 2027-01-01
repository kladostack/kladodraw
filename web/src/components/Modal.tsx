import { useEffect, useRef } from "react";
import type { ReactNode } from "react";

interface Props {
  title: string;
  children: ReactNode;
  /** For a long list. */
  isLarge?: boolean;
  /** Leave it out when the user has to make a choice first. */
  onClose?: () => void;
}

export const Modal = ({ title, children, isLarge, onClose }: Props) => {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dialog = ref.current!;
    dialog.showModal();
    return () => dialog.close();
  }, []);

  return (
    <dialog
      ref={ref}
      className={isLarge ? "modal large" : "modal"}
      aria-label={title}
      // The browser turns Escape into "cancel", so no key listener is needed.
      onCancel={(event) => {
        event.preventDefault();
        onClose?.();
      }}
      // Keep keys typed here away from the shortcuts of the canvas.
      onKeyDown={(event) => event.stopPropagation()}
    >
      <header>
        <h2>{title}</h2>
        {onClose && (
          <button type="button" className="plain" aria-label="Close" onClick={onClose}>
            ×
          </button>
        )}
      </header>
      {children}
    </dialog>
  );
};
