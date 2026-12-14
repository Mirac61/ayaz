import { useEffect, useRef, useState, type ReactNode } from "react";
import { FileSearch, FolderOpen, GitBranch, SquareTerminal, TextSearch } from "lucide-react";
import { backend } from "../core/backend";
import { AyazLogo } from "./AyazLogo";
import { recentFolders } from "./folders";
import { KeyBinding } from "./KeyBinding";
import { ago, branchText } from "./startPage";
import "./startHub.css";

const short = (p: string) => p.replace(/^(?:\/Users\/|\/home\/|[A-Za-z]:\\Users\\)[^/\\]+/, "~");

// A menu, list or dialog that is open closes with Esc.
const POPUP = ".ui-backdrop, [role=menu], [role=listbox], [role=dialog]";
// Only a shown one: the scratch terminal stays mounted, hidden, after it is closed.
const openPopup = () => [...document.querySelectorAll(POPUP)].some((el) => el.getClientRects().length > 0);
// Where Esc belongs to something else.
const OWN_ESC = "input, textarea, select, [contenteditable], [role=dialog], [role=menu], [role=listbox], .cm-editor, .xterm";

interface Props {
  name: string;
  root: string;
  branch: string;
  changes: number;
  files: string[]; // recently opened files, newest first
  covered?: boolean;
  keys(command: string): string | undefined;
  run(command: string, arg?: string): void;
  switchTo(root: string): void;
  // The first-start question about the keys; absent once it is answered.
  keysQuestion?: { choose(vim: boolean): void; later(): void };
}

// What an empty window shows: where you are (folder, branch, changes), the first things to do, the folders and files
// you were in last. Mouse shortcuts to the same commands the keys run; the keys are printed next to each.
export function StartHub({ name, root, branch, changes, files, covered, keys, run, switchTo, keysQuestion }: Props) {
  // Branch and age of the other recent folders, one `git status` each; a folder that is gone just has no detail.
  const others = recentFolders()
    .filter((f) => f.root !== root)
    .slice(0, 4);
  const [detail, setDetail] = useState<Record<string, string>>({});
  useEffect(() => {
    let live = true;
    for (const f of others) {
      backend.folderSummary(f.root).then(
        (s) => live && setDetail((d) => ({ ...d, [f.root]: s.repo ? branchText(s) : "" })),
        () => {},
      );
    }
    return () => {
      live = false;
    };
  }, [others.map((f) => f.root).join("\n")]);

  // Esc puts the keys question off, wherever the focus is (it starts in the tree), unless something else owns the key:
  // a field, a dialog, the editor, the terminal or an open menu (its own listener comes after this one).
  const laterRef = useRef(keysQuestion?.later);
  laterRef.current = keysQuestion?.later;
  const asking = !!keysQuestion && !covered;
  useEffect(() => {
    if (!asking) {
      return;
    }
    const onKey = (e: KeyboardEvent) => {
      const target = e.target instanceof Element ? e.target : null;
      if (e.key === "Escape" && !e.defaultPrevented && !e.isComposing && !target?.closest(OWN_ESC) && !openPopup()) {
        laterRef.current?.();
      }
    };
    // capture: the file tree, where the focus starts, takes Esc for itself before it reaches the window
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, [asking]);

  const key = (command: string) => {
    const k = keys(command);
    return k && <KeyBinding keys={k} />;
  };
  const action = (command: string, what: string, icon: ReactNode) => (
    <button
      key={command}
      type="button"
      className="hub-row"
      tabIndex={-1}
      onMouseDown={(e) => e.preventDefault()}
      onClick={() => run(command)}
    >
      <span className="hub-icon">{icon}</span>
      <span className="hub-what">{what}</span>
      {key(command)}
    </button>
  );

  return (
    <div className={covered ? "pane-empty covered" : "pane-empty"} aria-hidden={covered || undefined}>
      <div className="hub">
        <header className="hub-head">
          <AyazLogo size={40} className="pane-empty-logo" />
          <div className="hub-title">
            <div className="pane-empty-name">{name}</div>
            <div className="hub-sub" title={root}>
              {branch ? (
                <>
                  <GitBranch aria-hidden />
                  <span>{branch}</span>
                  <span className="hub-dot">·</span>
                  <span>{changes ? `${changes} changed` : "clean"}</span>
                </>
              ) : (
                <span>{short(root)}</span>
              )}
            </div>
          </div>
        </header>

        {keysQuestion && (
          <section className="hub-ask" aria-labelledby="hub-ask-title">
            <div id="hub-ask-title" className="hub-ask-title">
              Which keys do you want?
            </div>
            <p className="hub-ask-text">Vim keys, or standard keys as in VS Code. You can change this later in Settings.</p>
            <div className="hub-ask-buttons">
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => keysQuestion.choose(true)}>
                Vim keys
              </button>
              <button type="button" onMouseDown={(e) => e.preventDefault()} onClick={() => keysQuestion.choose(false)}>
                Standard keys
              </button>
              <button
                type="button"
                className="hub-ask-later"
                onMouseDown={(e) => e.preventDefault()}
                onClick={keysQuestion.later}
              >
                Later
              </button>
            </div>
          </section>
        )}

        <section className="hub-section">
          {action("folder.switch", "Switch project", <FolderOpen />)}
          {action("find.files", "Go to file", <FileSearch />)}
          {action("find.grep", "Search in files", <TextSearch />)}
          {action("term.panel", "Terminal", <SquareTerminal />)}
          <div className="hub-more">
            <span>Command palette</span>
            {key("find.commands")}
            <span>File tree</span>
            {key("tree.focus")}
          </div>
        </section>

        {others.length > 0 && (
          <section className="hub-section">
            <div className="label">Recent projects</div>
            {others.map((f) => (
              <button
                key={f.root}
                type="button"
                className="hub-row hub-project"
                tabIndex={-1}
                title={f.root}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => switchTo(f.root)}
              >
                <span className="hub-what">{f.name}</span>
                <span className="hub-meta">{[detail[f.root], ago(f.at)].filter(Boolean).join(" · ")}</span>
              </button>
            ))}
          </section>
        )}

        {files.length > 0 && (
          <section className="hub-section">
            <div className="label">Recent files</div>
            {files.map((p, i) => (
              <button
                key={p}
                type="button"
                className={i ? "pane-empty-file" : "pane-empty-file first"}
                tabIndex={-1}
                title={p}
                onMouseDown={(e) => e.preventDefault()}
                onClick={() => run("file.open", p)}
              >
                <span className="dir">{p.slice(0, p.lastIndexOf("/") + 1)}</span>
                {p.slice(p.lastIndexOf("/") + 1)}
              </button>
            ))}
          </section>
        )}
      </div>
    </div>
  );
}
