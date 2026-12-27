import { useState } from "react";
import { useAppUpdated } from "../appUpdate.js";
import { discardBlocked, dismissLost, retryBlocked, useSyncStatus } from "../offline.js";

const changes = (n: number) => `${n} ${n === 1 ? "change" : "changes"}`;

/** Says when work is only on this device, and why. Hidden when all is well. */
export default function StatusBanner() {
  const { pending, online, failing, blocked, lost } = useSyncStatus();
  const updated = useAppUpdated();
  const [confirming, setConfirming] = useState(false);

  let message: string | null = null;
  let actions = null;
  if (blocked) {
    message = `The server refused a change (${blocked}). ${changes(pending)} waiting on this device.`;
    actions = (
      <>
        <button type="button" className="link-button" onClick={retryBlocked}>
          Try again
        </button>
        <button
          type="button"
          className={`link-button${confirming ? " danger" : ""}`}
          onClick={() => {
            if (confirming) discardBlocked();
            setConfirming(!confirming);
          }}
        >
          {confirming ? "Confirm discard" : "Discard it"}
        </button>
      </>
    );
  } else if (!online) {
    message = pending
      ? `Offline. ${changes(pending)} saved on this device, will sync.`
      : "Offline. Showing what's saved on this device.";
  } else if (failing) {
    message = `The server is having trouble. ${changes(pending)} saved on this device, will retry.`;
  } else if (lost) {
    message = `${changes(lost)} couldn't be saved: that workout was deleted somewhere else.`;
    actions = (
      <button type="button" className="link-button" onClick={dismissLost}>
        OK
      </button>
    );
  } else if (updated) {
    message = "A new version is ready.";
    actions = (
      <button type="button" className="link-button" onClick={() => location.reload()}>
        Reload
      </button>
    );
  }

  return (
    <div role="status">
      {message && (
        <div className="status-banner">
          <span>{message}</span>
          {actions}
        </div>
      )}
    </div>
  );
}
