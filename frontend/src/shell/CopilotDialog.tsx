import { Check, Copy, ExternalLink, KeyRound, X } from "lucide-react";
import { useEffect, useRef, useSyncExternalStore } from "react";
import { backend } from "../core/backend";
import { copilot, SIGN_IN_CANCELLED } from "../editor/copilot";
import { errText } from "./commands/context";

// Starts the Copilot device flow, copies the one-time code to the system clipboard and opens the modal dialog
// without stealing window focus before the user sees the code.
export async function startCopilotSignIn(
  ws: string,
  root: string,
  hooks: { say(msg: string): void; fail(msg: string): void },
): Promise<void> {
  if (copilot.signingIn) {
    if (copilot.info.code) {
      copilot.openDialog();
      return;
    }
    hooks.fail("Copilot: a sign-in is already running");
    return;
  }
  try {
    await copilot.signIn(ws, root, (code) => {
      copilot.openDialog();
      void backend.copy(code).then(
        () => copilot.setCopied(true),
        () => {
          copilot.setCopied(false);
          hooks.fail("Copilot: copying the code failed");
        },
      );
    });
    hooks.say("Copilot: signed in");
  } catch (e) {
    const msg = errText(e);
    if (msg !== SIGN_IN_CANCELLED) {
      hooks.fail(msg);
    }
  } finally {
    copilot.closeDialog();
  }
}

export function CopilotDialog({ onFail }: { onFail?(msg: string): void }) {
  const view = useSyncExternalStore(copilot.subscribe, copilot.getView);
  const openBtnRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!view.dialogOpen || !view.code) {
      return;
    }
    const prev = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    openBtnRef.current?.focus();
    return () => {
      if (prev?.isConnected) {
        prev.focus();
      }
    };
  }, [view.dialogOpen, view.code]);

  useEffect(() => {
    if (!view.dialogOpen || !view.code) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        copilot.closeDialog();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [view.dialogOpen, view.code]);

  if (!view.dialogOpen || !view.code) {
    return null;
  }

  const copyCode = async () => {
    try {
      await backend.copy(view.code!);
      copilot.setCopied(true);
    } catch {
      copilot.setCopied(false);
      onFail?.("Copilot: copying the code failed");
    }
  };

  const openGitHub = () => {
    void copyCode();
    if (view.url.startsWith("https://github.com/")) {
      void backend.openURL(view.url).catch(() => {});
    }
  };

  return (
    <div className="picker-backdrop update-dialog-backdrop" onClick={() => copilot.closeDialog()}>
      <div
        className="update-dialog copilot-dialog"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-label="Sign in to GitHub Copilot"
      >
        <div className="update-dialog-header">
          <div className="update-dialog-title-row">
            <div className="copilot-dialog-icon" aria-hidden="true">
              <KeyRound size={15} />
            </div>
            <div className="update-dialog-title-group">
              <div className="update-dialog-title">Sign in to GitHub Copilot</div>
              <div className="update-dialog-version-badge">
                <span>github.com/login/device</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            className="update-dialog-close"
            onClick={() => copilot.closeDialog()}
            aria-label="Hide dialog"
            title="Hide (Esc)"
          >
            <X size={14} aria-hidden="true" />
          </button>
        </div>

        <div className="update-dialog-body copilot-dialog-body">
          <p className="copilot-dialog-lead">Enter this one-time device code on GitHub to authorize Copilot in Ayaz:</p>
          <div className="copilot-code-box">
            <code className="copilot-code-value" aria-label="Device code">
              {view.code}
            </code>
            <button type="button" className="copilot-copy-btn" onClick={() => void copyCode()}>
              {view.copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
              <span>{view.copied ? "Copied" : "Copy code"}</span>
            </button>
          </div>
        </div>

        <div className="update-dialog-status-card copilot-waiting-card">
          <span className="status-dot copilot-waiting-dot" aria-hidden="true" />
          <div className="status-text">
            <span className="status-title">Waiting for authorization on GitHub…</span>
            <span className="status-desc">
              {view.copied
                ? "The code is in your clipboard. Paste it on GitHub — this dialog closes automatically once confirmed."
                : "Copy the code above and paste it on GitHub — this dialog closes automatically once confirmed."}
            </span>
          </div>
        </div>

        <div className="update-dialog-actions">
          <button type="button" className="update-btn secondary" onClick={() => copilot.cancelSignIn()}>
            Cancel
          </button>
          <button ref={openBtnRef} type="button" className="update-btn primary copilot-open-btn" onClick={openGitHub}>
            <span>Copy &amp; Open GitHub</span>
            <ExternalLink size={13} aria-hidden="true" />
          </button>
        </div>
      </div>
    </div>
  );
}
