import { EditorView } from "@codemirror/view";
import { useSyncExternalStore, type ReactNode } from "react";
import type { UpdateInfo } from "../core/backend";
import type { Binding } from "../core/keymap";
import { remoteInfo } from "../core/nativeBridge";
import { isVim, proseOn, settings } from "../core/settings";
import type { UpdateProgress, UpdateState } from "../core/updater";
import { copilot } from "../editor/copilot";
import { copilotItem } from "./copilotItem";
import { proseLanguage } from "../editor/prose";
import { extOf } from "../lang/ext";
import { serverFor } from "../lang/registry";
import { Seg } from "../ui/ui";
import type { AgentStatus } from "./agent";
import type { DebugStatus } from "./debugger";
import { copyLabel, type DropCopies } from "./dropCopies";
import type { Editors } from "./editors";
import { StatuslineGit } from "./StatuslineGit";
import { useStatus } from "./status";
import { uiStatus } from "../core/uiPlugins";

interface Props {
  space: number; // the workspace shown
  spaces: number[]; // all there are, listed once there is more than one
  bindings: Binding[];
  run(id: string, arg?: string): Promise<void>;
  ed: Editors;
  branch: string;
  changes: number;
  upstream: { ahead: number; behind: number };
  debug: DebugStatus;
  agentStatus: AgentStatus;
  copying: DropCopies;
  updateState: UpdateState;
  updateInfo: UpdateInfo | null;
  updateProgress: UpdateProgress | null;
  diag: { errors: number; warnings: number };
  lspMissing: ReadonlySet<string>;
  card: boolean;
  onChanges(): void;
  onUpdate(): void;
}

const MODE_LABELS: Record<string, string> = {
  standard: "STANDARD",
  normal: "NORMAL",
  insert: "INSERT",
  visual: "VISUAL",
  replace: "REPLACE",
  terminal: "TERM",
  read: "READ",
  view: "VIEW",
};

// The line under the editors: mode, git, diagnostics and the file card (<C-g>). It subscribes to the status itself,
// so a cursor move re-renders this and not the workbench around it.
export function Statusline(props: Props) {
  const status = useStatus();
  const fromPlugins = useSyncExternalStore(uiStatus.subscribe, uiStatus.get);
  const cop = useSyncExternalStore(copilot.subscribe, copilot.getInfo);
  const remote = remoteInfo();
  const go = (id: string, arg?: string) => () => void props.run(id, arg);
  const tip = (text: string, id: string) => {
    const keys = props.bindings.find((b) => b.command === id)?.keys;
    return keys ? `${text} (${keys})` : text;
  };
  const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

  const rawMode = status.mode || (isVim() ? "normal" : "standard");
  const modeKey = rawMode.trim().split(" ")[0].toLowerCase();
  const modeLabel = MODE_LABELS[modeKey] || rawMode.toUpperCase();
  const modeTip = isVim() ? `Vim mode: ${modeLabel}` : `Standard mode: ${modeLabel}`;
  const mode = (
    <>
      <span className={`mode ${modeKey}`} title={modeTip}>
        {modeLabel}
      </span>
      {status.recording !== undefined && (
        <span className="recording" title="Recording a macro: q stops it">
          recording @{status.recording}
        </span>
      )}
    </>
  );

  const branchEl = props.branch && (
    <Seg
      className={`branch ${props.changes > 0 ? "changed" : "clean"}`}
      title={tip(`Git branch: ${props.branch}, click to switch`, "git.branch")}
      onPress={go("git.branch")}
    >
      {props.branch}
    </Seg>
  );

  const ft = status.path && !status.path.startsWith("term://") && !status.path.startsWith("debug://") ? extOf(status.path) : "";
  const server = status.path && serverFor(status.path)?.[1];
  const missing = !!server && props.lspMissing.has(server);
  const proseSupported = !!(status.path && proseLanguage(status.path));
  const proseMissing = props.lspMissing.has("harper");
  const palette = go("find.commands");
  const diagnostics = (props.diag.errors > 0 || props.diag.warnings > 0) && (
    <Seg
      className="diag"
      onPress={go("lsp.diagnostics")}
      title={tip(`${plural(props.diag.errors, "error")}, ${plural(props.diag.warnings, "warning")}`, "lsp.diagnostics")}
    >
      <span className={props.diag.errors ? "e" : "e zero"}>{props.diag.errors}</span>
      <span className={props.diag.warnings ? "w" : "w zero"}>{props.diag.warnings}</span>
    </Seg>
  );
  const copy = copyLabel(props.copying);

  // The two corners under the editor area, fixed so they stay put when the focus moves. Left: mode and messages. Right: only what has something to say right now;
  // what merely describes the file is in the card (<C-g>).
  const line = (
    <div className="corners">
      {mode}
      {/* also alone when it is not the first: a blank one that was left is gone, and nothing else would show the switch */}
      {(props.spaces.length > 1 || props.space !== 1) && (
        <span className="spaces" role="group" aria-label="Workspaces">
          {props.spaces.map((n) => (
            <button
              key={n}
              type="button"
              aria-current={n === props.space || undefined}
              title={tip(`Workspace ${n}`, `workspace.goto${n}`)}
              onClick={go(`workspace.goto${n}`)}
            >
              {n}
            </button>
          ))}
        </span>
      )}
      {remote && (
        <span
          className="remote-badge"
          title={
            remote.container
              ? `Connected to container ${remote.host || "remote"}`
              : `Connected via SSH to ${remote.host || "remote"}`
          }
        >
          {remote.container ? "Container" : "SSH"} {remote.host || "remote"}
        </span>
      )}
      {branchEl}
      {props.branch && (
        <StatuslineGit
          changes={props.changes}
          ahead={props.upstream.ahead}
          behind={props.upstream.behind}
          onChanges={props.onChanges}
          onPush={go("git.push")}
          onPull={go("git.pull")}
        />
      )}
      <span className="meta">
        {props.debug !== "idle" && (
          <span className="debug" title="Debugger: <Space>dq stops it">
            DEBUG {props.debug}
          </span>
        )}
        {props.agentStatus !== "idle" && (
          <Seg className="lsp" onPress={go("agent.thread")} title="Agent: <Space>Ix stops it, <Space>It shows the thread">
            agent {props.agentStatus === "working" ? "working…" : props.agentStatus}
          </Seg>
        )}
        {copilotItem(settings().ghost, cop) && (
          <Seg
            className={cop.state === "not-installed" ? "lsp missing" : "lsp"}
            onPress={go(copilotItem(settings().ghost, cop)!.run)}
            title={copilotItem(settings().ghost, cop)!.tip}
          >
            {copilotItem(settings().ghost, cop)!.label}
          </Seg>
        )}
        {server && missing && (
          <Seg className="lsp missing" onPress={palette} title={`${server} not found in PATH`}>
            {server} missing
          </Seg>
        )}
        {proseOn() && proseSupported && (proseMissing || !!status.prose) && (
          <Seg
            className="lsp"
            onPress={go("prose.toggle")}
            title={proseMissing ? `harper-ls not found in PATH` : tip("Prose check (harper-ls)", "prose.toggle")}
          >
            {proseMissing ? "prose: not installed" : `prose ${status.prose}`}
          </Seg>
        )}
        {status.search && (
          <Seg className="search" title="Match under the cursor / all matches of the last search">
            [{status.search}]
          </Seg>
        )}
        {status.selected && (
          <Seg className="selected" title="Selection">
            {status.selected}
          </Seg>
        )}
        {status.blame && (
          <Seg className="blame" title={`Git blame: ${status.blame}`}>
            <span className="blame-text">{status.blame}</span>
          </Seg>
        )}
        {status.plain && <Seg title="A line over 20,000 characters: syntax highlighting is off for this file">plain text</Seg>}
        {status.info && <Seg className="info">{status.info}</Seg>}
        {fromPlugins.map((i) => (
          <Seg key={i.plugin} onPress={i.run} title={`Plugin ${i.plugin}`}>
            {i.text}
          </Seg>
        ))}
        {copy && <Seg title={copy.title}>⇣ Copying {copy.percent}%</Seg>}
        {props.updateState === "ready" ? (
          <Seg className="update-ready" onPress={props.onUpdate} title="Update ready! Click to restart Ayaz">
            ↻ Restart to update
          </Seg>
        ) : props.updateState === "downloading" ? (
          <Seg
            className="update-downloading"
            onPress={props.onUpdate}
            title={`Downloading update: ${props.updateProgress?.percent ?? 0}%`}
          >
            ↓ {props.updateProgress?.percent ?? 0}%
          </Seg>
        ) : props.updateInfo?.available ? (
          <Seg
            className="update-available"
            onPress={props.onUpdate}
            title={`Update available: v${props.updateInfo.latestVersion} (click to view)`}
          >
            ↑ v{props.updateInfo.latestVersion}
          </Seg>
        ) : null}
        {diagnostics}
      </span>
    </div>
  );

  const isTerm = status.path?.startsWith("term://") ?? false;
  const facts: [string, ReactNode][] = [["File", isTerm ? `terminal ${status.path!.slice(7)}` : (status.path ?? "[No Name]")]];
  if (status.scopes) {
    facts.push([
      "Inside",
      status.scopes.map((sc, i) => (
        <button
          key={i}
          type="button"
          className="breadcrumb-scope"
          title={`Jump to ${sc.text}`}
          onMouseDown={(e) => {
            e.preventDefault();
            const v = props.ed.activeView();
            if (v) {
              v.dispatch({ selection: { anchor: sc.at }, effects: EditorView.scrollIntoView(sc.at, { y: "center" }) });
              v.focus();
            }
          }}
        >
          {sc.text}
        </button>
      )),
    ]);
  }
  facts.push(["Position", <span className="location">{status.info || `${status.line}:${status.col}`}</span>]);
  if (ft) {
    facts.push(["Language", <span className="filetype">{ft}</span>]);
  }
  if (status.indent) {
    facts.push(["Indent", status.indent]);
  }
  if (status.eol) {
    facts.push(["Line endings", status.eol]);
  }
  if (status.words !== undefined) {
    facts.push(["Words", plural(status.words, "word")]);
  }
  if (server) {
    facts.push(["Language server", missing ? `${server} (not found in PATH)` : server]);
  }

  return (
    <>
      <footer className="statusline" data-position={`${status.line}:${status.col}`}>
        {line}
      </footer>
      {props.card && (
        <dl className="filecard" aria-label="File info">
          {facts.map(([k, v]) => (
            <div key={k}>
              <dt>{k}</dt>
              <dd>{v}</dd>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
