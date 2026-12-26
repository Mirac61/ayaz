import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import * as Dialog from "@radix-ui/react-dialog";
import { Space } from "lucide-react";
import { backend } from "../core/backend";
import { isMac } from "../core/keymap";
import {
  applyFont,
  isVim,
  restoreThemeOverride,
  setThemeOverride,
  settings,
  themeList,
  themeOverride,
  themeSpecs,
  DEFAULTS,
} from "../core/settings";
import { resolveTheme, synVar, themeVars } from "../theme/themes";
import { AyazLogo } from "./AyazLogo";
import { onTitlebarDoubleClick, WindowControls } from "./WindowControls";
import { FONT_SIZE, initialSetup, SETUP_FONTS, SETUP_THEMES, type SetupChoice } from "./onboarding";
import "./onboardingPage.css";

interface Props {
  // The choice is written first (only what differs from start); the page closes only when that worked.
  finish(choice: SetupChoice, start: SetupChoice): Promise<void>;
  // Esc or "Skip for now": nothing is written and the page comes back at the next start.
  later(): void;
  // Where the focus goes when the page is gone (the file tree or the open file).
  restoreFocus(): void;
}

const MOD = isMac ? "⌘" : "Ctrl";

// The first start: one page over the window with the few settings someone coming from another editor changes first,
// in the manner of Zed's onboarding. Rows on hairlines as on the Settings page.
export function OnboardingPage({ finish, later, restoreFocus }: Props) {
  // what the page opened with: Finish writes only the fields that differ, so a settings.json edited meanwhile keeps the rest
  const [start] = useState<SetupChoice>(() => initialSetup(settings(), isVim()));
  const [choice, setChoice] = useState(start);
  const [busy, setBusy] = useState(false);
  const set = (part: Partial<SetupChoice>) => setChoice((c) => ({ ...c, ...part }));
  // Picking VS Code turns Vim off once, as someone coming from VS Code expects; the switch stays free after that.
  const vimTouched = useRef(false);
  // With "themeFollowsSystem" the window paints themeDark/themeLight, so a pick here would not stick: leave it to Settings.
  const followsSystem = settings().themeFollowsSystem;

  // The window wears the picked theme at once, as the theme picker does. Leaving with Skip puts the old one back; after
  // Finish settings.json names the new one, so the override goes and the file wins.
  const before = useRef(themeOverride());
  useEffect(() => () => restoreThemeOverride(settings().onboarded ? "" : before.current), []);
  const pickPreset = (preset: SetupChoice["preset"]) => {
    // only a change to VS Code counts, not a click on the one already chosen
    if (preset === "vscode" && preset !== choice.preset && !vimTouched.current) {
      vimTouched.current = true;
      set({ preset, vim: false });
    } else {
      set({ preset });
    }
  };
  // The editor wears the picked font and size at once too; leaving puts back what settings.json says (after Finish that is the pick).
  useEffect(() => {
    applyFont(choice.font, choice.fontSize);
  }, [choice.font, choice.fontSize]);
  useEffect(() => () => applyFont(), []);
  const pickTheme = (theme: string) => {
    set({ theme });
    setThemeOverride(theme);
  };

  const done = () => {
    if (!busy) {
      setBusy(true);
      // the caller reports a failed save itself; the page stays open
      void finish(choice, start)
        .catch(() => {})
        .finally(() => setBusy(false));
    }
  };

  const labels = new Map(themeList().map((t) => [t.id, t.label]));
  const fonts = useInstalledFonts(choice.font);
  const tools = useAgentTools();

  return (
    <Dialog.Root open onOpenChange={(open) => !open && later()}>
      <Dialog.Portal>
        <Dialog.Overlay className="setup-backdrop" />
        <Dialog.Content
          className="setup"
          aria-describedby={undefined}
          // the chosen theme, not a button in the band, takes the focus
          onOpenAutoFocus={(e) => {
            e.preventDefault();
            (e.currentTarget as HTMLElement).querySelector<HTMLElement>('[role="radio"][tabindex="0"]')?.focus();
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
          <header className="setup-band" onDoubleClick={onTitlebarDoubleClick}>
            <span className="setup-band-title">
              <AyazLogo size={14} />
              Welcome
            </span>
            <span className="setup-band-actions">
              <button type="button" className="setup-btn" onClick={later}>
                Skip for now <kbd>esc</kbd>
              </button>
              <button type="button" className="setup-btn save" onClick={done} disabled={busy}>
                Finish setup <kbd>{MOD}↵</kbd>
              </button>
            </span>
            <WindowControls />
          </header>

          <div className="setup-scroll">
            {/* the page grows with the picked size, so the choice shows at once */}
            <div className="setup-sheet" style={{ zoom: String(choice.fontSize / DEFAULTS.fontSize) }}>
              <div className="setup-hero">
                <AyazLogo size={46} />
                <div>
                  <Dialog.Title className="setup-name">Welcome to Ayaz</Dialog.Title>
                  <p className="setup-tagline">make it yours in a minute · everything lands in settings.json</p>
                </div>
              </div>

              <h2 className="setup-label">
                Theme <span>{followsSystem ? "follows the system, set in Settings" : "the window follows as you pick"}</span>
              </h2>
              {!followsSystem && (
                <Radios
                  className="setup-themes"
                  label="Theme"
                  columns={3}
                  value={choice.theme}
                  options={SETUP_THEMES.map((id) => ({
                    id,
                    label: labels.get(id) ?? id,
                    body: (
                      <>
                        <ThemeSample theme={id} />
                        <span className="setup-theme-name">
                          {labels.get(id) ?? id}
                          {id === SETUP_THEMES[0] && <span>default</span>}
                        </span>
                      </>
                    ),
                  }))}
                  onPick={pickTheme}
                />
              )}

              <h2 className="setup-label">Keys</h2>
              <div className="setup-group">
                <Row label="Shortcuts" hint="Files, search and panels open with the keys you already know.">
                  <Radios
                    className="setup-seg"
                    label="Shortcuts"
                    value={choice.preset}
                    options={[
                      { id: "vscode", label: "VS Code" },
                      { id: "default", label: "Ayaz" },
                    ]}
                    onPick={(preset) => pickPreset(preset as SetupChoice["preset"])}
                  />
                </Row>
                <Row
                  label="Vim mode"
                  hint={
                    <>
                      Modal editing as in Neovim, Space is the leader:{" "}
                      <kbd>
                        <SpaceKey /> f f
                      </kbd>{" "}
                      opens a file, <kbd>:w</kbd> saves.
                    </>
                  }
                >
                  <Switch
                    label="Vim mode"
                    on={choice.vim}
                    toggle={() => {
                      vimTouched.current = true;
                      set({ vim: !choice.vim });
                    }}
                  />
                </Row>
              </div>

              <h2 className="setup-label">Editor</h2>
              <div className="setup-group">
                <Row label="Font" hint="Coding fonts found on this computer. Built-in keeps the Nerd Font icons.">
                  <select
                    className="setup-select"
                    aria-label="Font"
                    value={choice.font}
                    onChange={(e) => set({ font: e.target.value })}
                  >
                    <option value="">Built-in</option>
                    {fonts.map((f) => (
                      <option key={f} value={f}>
                        {f}
                      </option>
                    ))}
                  </select>
                </Row>
                <Row
                  label="Font size"
                  hint={
                    <>
                      Editor and terminal. <kbd>{MOD} =</kbd> and <kbd>{MOD} -</kbd> zoom on top of it.
                    </>
                  }
                >
                  <span className="setup-step" role="group" aria-label="Font size">
                    <button
                      type="button"
                      aria-label="Smaller"
                      disabled={choice.fontSize <= FONT_SIZE.min}
                      onClick={() => set({ fontSize: choice.fontSize - 1 })}
                    >
                      −
                    </button>
                    <output aria-live="polite">{choice.fontSize}</output>
                    <button
                      type="button"
                      aria-label="Larger"
                      disabled={choice.fontSize >= FONT_SIZE.max}
                      onClick={() => set({ fontSize: choice.fontSize + 1 })}
                    >
                      +
                    </button>
                  </span>
                </Row>
                <Row label="Format on save" hint="gofmt, prettier and friends run when you save. Go and C format anyway.">
                  <Switch
                    label="Format on save"
                    on={choice.formatOnSave}
                    toggle={() => set({ formatOnSave: !choice.formatOnSave })}
                  />
                </Row>
              </div>

              <h2 className="setup-label">Coding agent</h2>
              <div className="setup-group">
                <Row
                  label="Agents"
                  hint={
                    choice.preset === "vscode" ? (
                      // the VS Code preset has no chord for the agent: the palette is where VS Code users look
                      <>
                        Claude and OpenCode both work, nothing to pick. Run <i>Agent: ask</i> or <i>Agent: choose which agent</i>{" "}
                        from the command palette <kbd>{MOD} ⇧ P</kbd>.
                      </>
                    ) : (
                      <>
                        Claude and OpenCode both work, nothing to pick. Open the panel with{" "}
                        <kbd>
                          <SpaceKey /> I
                        </kbd>{" "}
                        and switch with{" "}
                        <kbd>
                          <SpaceKey /> I a
                        </kbd>
                        .
                      </>
                    )
                  }
                >
                  <span className="setup-status">
                    <AgentStatus name="Claude" tool="npx" tools={tools} />
                    <AgentStatus name="OpenCode" tool="opencode" tools={tools} />
                  </span>
                </Row>
              </div>

              <p className="setup-after">
                Change any of this later in Settings <kbd>{MOD} ,</kbd>
              </p>
            </div>
          </div>
        </Dialog.Content>
      </Dialog.Portal>
    </Dialog.Root>
  );
}

// Space as the start page and the pickers draw it (KeyBinding.tsx)
const SpaceKey = () => <Space role="img" aria-label="Space" />;

function Row({ label, hint, children }: { label: string; hint: ReactNode; children: ReactNode }) {
  return (
    <div className="setup-row">
      <div className="setup-copy">
        <div className="setup-row-label">{label}</div>
        <div className="setup-hint">{hint}</div>
      </div>
      {children}
    </div>
  );
}

function Switch({ label, on, toggle }: { label: string; on: boolean; toggle(): void }) {
  return (
    <button type="button" role="switch" aria-label={label} aria-checked={on} className="setup-switch" onClick={toggle}>
      <span />
    </button>
  );
}

// One choice out of a few: arrow keys move it, only the chosen option is in the Tab order.
function Radios({
  className,
  label,
  columns = 1,
  value,
  options,
  onPick,
}: {
  className: string;
  label: string;
  // a grid: Up and Down move a whole row
  columns?: number;
  value: string;
  options: { id: string; label: string; body?: ReactNode }[];
  onPick(id: string): void;
}) {
  // a value none of the options has (a custom theme or agent) leaves the first one reachable by Tab
  const tabbable = options.some((o) => o.id === value) ? value : options[0].id;
  const move = (e: KeyboardEvent<HTMLButtonElement>, at: number) => {
    const steps: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, ArrowDown: columns, ArrowUp: -columns };
    const step = steps[e.key] ?? 0;
    if (!step) {
      return;
    }
    e.preventDefault();
    const i = (at + step + options.length) % options.length;
    onPick(options[i].id);
    (e.currentTarget.parentElement?.children[i] as HTMLElement | undefined)?.focus();
  };
  return (
    <div className={className} role="radiogroup" aria-label={label}>
      {options.map((o, i) => (
        <button
          key={o.id}
          type="button"
          role="radio"
          aria-checked={o.id === value}
          aria-label={o.body ? o.label : undefined}
          className={o.id === value ? "on" : undefined}
          tabIndex={o.id === tabbable ? 0 : -1}
          onClick={() => onPick(o.id)}
          onKeyDown={(e) => move(e, i)}
        >
          {o.body ?? o.label}
        </button>
      ))}
    </div>
  );
}

// A few lines of Go in the theme's own colours: its variables are set on this box only.
function ThemeSample({ theme }: { theme: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    try {
      themeVars(resolveTheme(theme, themeSpecs()), false, ref.current!.style);
    } catch {
      /* a theme that cannot paint keeps the window's colours */
    }
  }, [theme]);
  const c = (k: Parameters<typeof synVar>[0]) => ({ color: `var(${synVar(k)})` });
  return (
    <div ref={ref} className="setup-sample" aria-hidden>
      <div>
        <i>1</i>
        <span style={c("keyword")}>func</span> <span style={c("fn")}>main</span>
        <span style={c("punct")}>() {"{"}</span>
      </div>
      <div>
        <i>2</i>
        {"  "}
        <span style={{ ...c("comment"), fontStyle: "italic" }}>{"// read the city"}</span>
      </div>
      <div>
        <i>3</i>
        {"  "}fmt.<span style={c("fn")}>Println</span>
        <span style={c("punct")}>(</span>
        <span style={c("string")}>&quot;Berlin&quot;</span>
        <span style={c("punct")}>)</span>
      </div>
    </div>
  );
}

// Whether the agents' programs are on the PATH: Claude's adapter runs through npx, OpenCode is its own binary.
function useAgentTools(): Record<string, boolean | undefined> {
  const [found, setFound] = useState<Record<string, boolean | undefined>>({});
  useEffect(() => {
    let live = true;
    for (const tool of ["npx", "opencode"]) {
      void backend.hasTool(tool).then(
        (ok) => live && setFound((f) => ({ ...f, [tool]: ok })),
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, []);
  return found;
}

function AgentStatus({ name, tool, tools }: { name: string; tool: string; tools: Record<string, boolean | undefined> }) {
  if (tools[tool] === undefined) {
    return null;
  }
  const ok = tools[tool];
  const missing = tool === "npx" ? "needs Node.js" : "not installed";
  return (
    <span className={ok ? "setup-ok" : "setup-warn"}>
      {name}: {ok ? "ready" : missing}
    </span>
  );
}

// shortcut: the canvas width test sees only fonts WebKit lets pages use; a font it hides is not offered here but can
// still go into settings.json by name.
function useInstalledFonts(current: string): string[] {
  const [fonts] = useState(() => {
    // the first family name of each font that this computer has
    const found = SETUP_FONTS.map((names) => names.find(fontInstalled)).filter((f): f is string => !!f);
    return current && !found.includes(current) ? [...found, current] : found;
  });
  return fonts;
}

function fontInstalled(name: string): boolean {
  const ctx = document.createElement("canvas").getContext("2d");
  if (!ctx) {
    return false;
  }
  const sample = "mmmmmmmmmmlli10O@#";
  // against two fallbacks: a font that happens to match one of them in width still differs from the other
  return ["monospace", "serif"].some((fallback) => {
    ctx.font = `72px ${fallback}`;
    const without = ctx.measureText(sample).width;
    ctx.font = `72px "${name}", ${fallback}`;
    return ctx.measureText(sample).width !== without;
  });
}
