import { useState } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Check } from "lucide-react";
import { isMac } from "../core/keymap";
import { AyazLogo } from "./AyazLogo";
import { initialChoice, KEY_CHOICES, type KeyChoice } from "./onboarding";
import { settings } from "../core/settings";
import "./startSetup.css";

interface Props {
  // The choice is written first; the page closes only when that worked.
  finish(choice: KeyChoice): Promise<void>;
  // Esc or "Skip for now": Vim stays on and the page comes back at the next start.
  later(): void;
  // Where the focus goes when the page is gone (the file tree or the open file).
  restoreFocus(): void;
}

const MOD = isMac ? "⌘" : "Ctrl";

// The first start: one page over the window where the keys are picked, in the manner of Zed's onboarding.
export function StartSetup({ finish, later, restoreFocus }: Props) {
  const [choice, setChoice] = useState<KeyChoice>(() => initialChoice(settings()));
  const [busy, setBusy] = useState(false);
  const done = () => {
    if (!busy) {
      setBusy(true);
      // the caller reports a failed save itself; the page stays open
      void finish(choice)
        .catch(() => {})
        .finally(() => setBusy(false));
    }
  };

  return (
    <Dialog.Root open onOpenChange={(open) => !open && later()}>
      <Dialog.Portal>
        <Dialog.Overlay className="setup-backdrop" />
        <Dialog.Content
          className="setup"
          aria-describedby={undefined}
          // the chosen tile, not "Finish setup" in the header, takes the focus
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="radio"][aria-checked="true"]')?.focus();
          }}
          // a toast is outside this tree: closing one must not count as leaving the page
          onPointerDownOutside={(e) => e.preventDefault()}
          onInteractOutside={(e) => e.preventDefault()}
          onCloseAutoFocus={(e) => {
            e.preventDefault();
            restoreFocus();
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
              e.preventDefault();
              done();
            }
          }}
        >
          <div className="setup-page">
            <header className="setup-head">
              <AyazLogo size={44} className="setup-logo" />
              <div className="setup-title">
                <Dialog.Title className="setup-name">Welcome to Ayaz</Dialog.Title>
                <div className="setup-tagline">A calm editor for code and text</div>
              </div>
              <button type="button" className="setup-finish" onClick={done} disabled={busy}>
                Finish setup <kbd>{MOD} ↵</kbd>
              </button>
            </header>

            <section className="setup-section" aria-labelledby="setup-keys">
              <h2 id="setup-keys" className="setup-label">
                Keys
              </h2>
              <div className="setup-tiles" role="radiogroup" aria-labelledby="setup-keys">
                {KEY_CHOICES.map((k) => (
                  <button
                    key={k.id}
                    type="button"
                    role="radio"
                    aria-checked={choice === k.id}
                    className={choice === k.id ? "setup-tile on" : "setup-tile"}
                    onClick={() => setChoice(k.id)}
                    onKeyDown={(e) => {
                      const step =
                        e.key === "ArrowRight" || e.key === "ArrowDown"
                          ? 1
                          : e.key === "ArrowLeft" || e.key === "ArrowUp"
                            ? -1
                            : 0;
                      if (step) {
                        e.preventDefault();
                        const next =
                          KEY_CHOICES[
                            (KEY_CHOICES.findIndex((c) => c.id === k.id) + step + KEY_CHOICES.length) % KEY_CHOICES.length
                          ];
                        setChoice(next.id);
                        (
                          e.currentTarget.parentElement?.querySelector(`[data-choice="${next.id}"]`) as HTMLElement | null
                        )?.focus();
                      }
                    }}
                    aria-labelledby={`setup-tile-${k.id}`}
                    data-choice={k.id}
                    tabIndex={choice === k.id ? 0 : -1}
                  >
                    <span className="setup-tile-head">
                      <span className="setup-tile-name" id={`setup-tile-${k.id}`}>
                        {k.name}
                      </span>
                      {choice === k.id && <Check aria-hidden />}
                    </span>
                    <span className="setup-tile-text">{k.text}</span>
                    <span className="setup-tile-keys">
                      {k.samples.map(([keys, what]) => (
                        <span key={what}>
                          <kbd>{keys.replace("Mod", MOD)}</kbd> {what}
                        </span>
                      ))}
                    </span>
                  </button>
                ))}
              </div>
              <p className="setup-note">You can change this later in Settings.</p>
            </section>

            <footer className="setup-foot">
              <button type="button" className="setup-later" onClick={later}>
                Skip for now <kbd>Esc</kbd>
              </button>
            </footer>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}
