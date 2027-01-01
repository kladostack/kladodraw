import { Modal } from "./Modal";

interface Props {
  /** The account of the last sign-in, or "". */
  account: string;
  onSignIn: () => void;
  onOtherAccount: () => void;
  onClose: () => void;
}

/** Comes before the first visit to Google, and when a sign-in is over. */
export const SignInDialog = ({ account, onSignIn, onOtherAccount, onClose }: Props) => (
  <Modal title="Use Google Drive" onClose={onClose}>
    {account ? (
      <p>
        The sign-in of <strong>{account}</strong> is over. Sign in again to use Google Drive.
      </p>
    ) : (
      <p>
        Sign in to keep your drawings in your own Google Drive. Kladodraw can only see the files that you create or open
        with it.
      </p>
    )}
    <p>Your drawings on this computer stay where they are.</p>
    <footer>
      {account && (
        <button type="button" onClick={onOtherAccount}>
          Use another account
        </button>
      )}
      <button type="button" onClick={onClose}>
        Cancel
      </button>
      <button type="button" className="primary" onClick={onSignIn}>
        Sign in with Google
      </button>
    </footer>
  </Modal>
);
