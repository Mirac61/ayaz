import { useSyncExternalStore } from "react";
import { backend, reconnectManager } from "../core/backend";
import { remoteInfo } from "../core/nativeBridge";

interface Props {
  host?: string;
}

export function ReconnectBanner({ host }: Props) {
  const connState = useSyncExternalStore(
    (cb) => reconnectManager.subscribe(cb),
    () => reconnectManager.getState(),
  );

  if (connState === "connected") {
    return null;
  }

  const targetHost = host ?? (remoteInfo()?.host || (typeof location !== "undefined" ? location.host : "remote"));

  if (connState === "reconnecting") {
    return (
      <div className="reconnect-banner" role="status" aria-live="polite">
        <span>Reconnecting to {targetHost}…</span>
      </div>
    );
  }

  return (
    <div className="reconnect-banner disconnected" role="alert">
      <span>Disconnected from {targetHost}</span>
      <div className="reconnect-banner-actions">
        <button type="button" onClick={() => reconnectManager.retryNow()}>
          Reconnect
        </button>
        <button type="button" onClick={() => void backend.closeWindow()}>
          Close
        </button>
      </div>
    </div>
  );
}
