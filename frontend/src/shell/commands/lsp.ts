// Language-server commands: references, hover, rename, code actions, symbols and diagnostics.
import { nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import type { EditorView } from "@codemirror/view";
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import type { Loc } from "../../core/quickfix";
import { notify } from "../../core/notifications";
import { copilot } from "../../editor/copilot";
import { diagnosticsFor } from "../../editor/diagnostics";
import {
  callHierarchy,
  codeActions,
  documentSymbols,
  hasLsp,
  noServer,
  references,
  renameAt,
  resolveAction,
  runCommand,
  showHover,
  uriPath,
  workspaceSymbols,
  type CodeAction,
  type Sym,
} from "../../editor/lsp";
import { symbolIcon } from "../../theme/icons";
import type { Item, PickerSource } from "../Picker";
import { previewFile } from "../preview";
import { errText, LIMIT, onView, SHOWN, type Ctx } from "./context";
import type { QuickfixTools } from "./quickfix";

// @codemirror/lint selects the whole range, which puts Vim in visual mode; nvim's ]d lands on its start.
const toDiagnostic = (cmd: (v: EditorView) => boolean) => (v: EditorView) => {
  if (!cmd(v)) {
    return false;
  }
  v.dispatch({ selection: { anchor: v.state.selection.main.from } });
  return true;
};

export function lspCommands(c: Ctx, q: QuickfixTools): Command[] {
  const { ws, ed, files, say, info, fail, setPicker, prompt } = c;

  // Symbols in a picker. rank: fuzzy-rank by name here (a file's symbols); else the server already matched (project).
  // Items map to their symbol, so two symbols with one name (two `init`) both stay pickable.
  const symbolPicker = (title: string, load: (q: string) => Promise<Sym[]>, rank: boolean): PickerSource => {
    const sym = new WeakMap<Item, Sym>();
    const item = (s: Sym, positions: number[] = []): Item => {
      const it = { label: s.name, positions, icon: symbolIcon(s.kind), hint: rank ? s.container : `${s.path}:${s.line}` };
      sym.set(it, s);
      return it;
    };
    return {
      title,
      async query(query) {
        const all = await load(query);
        if (!rank || !query.trim()) {
          return all.slice(0, SHOWN).map((s) => item(s));
        }
        const byName = new Map<string, Sym[]>();
        for (const s of all) {
          byName.set(s.name, [...(byName.get(s.name) ?? []), s]);
        }
        const ms = await backend.rank([...byName.keys()], query, LIMIT);
        return ms.flatMap((m) => byName.get(m.path)!.map((s) => item(s, m.positions ?? [])));
      },
      pick: (it) => {
        const s = sym.get(it);
        if (s) {
          void ed.openAt(s.path, s.line, s.col);
        }
      },
      preview: async (it) => {
        const s = sym.get(it);
        return s ? previewFile(files, s.path, s.line) : null;
      },
    };
  };

  const calls = async (dir: "incoming" | "outgoing") => {
    const v = ed.activeView();
    const locs = v && (await callHierarchy(v, ws.root, dir).catch((e) => void fail(errText(e))));
    if (locs === undefined) {
      return;
    } // failed, already said
    if (locs === null) {
      return fail(noServer(ws.id, ed.current()?.path));
    }
    if (!locs.length) {
      return info?.(`No ${dir} calls`);
    }
    q.set(dir === "incoming" ? "Incoming calls" : "Outgoing calls", await q.withText(locs));
  };

  return [
    {
      id: "lsp.references",
      title: "References (gr)",
      async run() {
        const v = ed.activeView();
        const locs = v && (await references(v, ws.root));
        if (!locs) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        q.set("References", await q.withText(locs));
      },
    },
    {
      id: "lsp.incomingCalls",
      title: "Incoming calls (callers of the function)",
      run: () => calls("incoming"),
    },
    {
      id: "lsp.outgoingCalls",
      title: "Outgoing calls (functions it calls)",
      run: () => calls("outgoing"),
    },
    {
      id: "lsp.hover",
      title: "Hover info (K)",
      async run() {
        const v = ed.activeView();
        const r = v && (await showHover(v));
        if (r === null) {
          fail(noServer(ws.id, ed.current()?.path));
        } else if (!r) {
          info?.("No hover info here");
        }
      },
    },
    {
      id: "lsp.rename",
      title: "Rename symbol",
      run() {
        const v = ed.activeView();
        if (!v || !hasLsp(v)) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        const w = v.state.wordAt(v.state.selection.main.head);
        if (!w) {
          return fail("No symbol under the cursor");
        }
        prompt("Rename to", v.state.sliceDoc(w.from, w.to), async (name) => {
          const paths = await ed.applyEdit((await renameAt(v, name)) ?? {});
          say(paths.length ? `Renamed in ${paths.length} files` : "Nothing to rename");
        });
      },
    },
    {
      id: "lsp.codeAction",
      title: "Code actions",
      async run() {
        const v = ed.activeView();
        const actions = v && (await codeActions(v, ws.id));
        if (!actions) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        if (!actions.length) {
          return info?.("No code actions here");
        }
        const byItem = new WeakMap<Item, CodeAction>();
        setPicker({
          title: "Code actions",
          async query(query) {
            const items = actions.map((a) => {
              const it = { label: a.title, hint: a.kind };
              byItem.set(it, a);
              return it;
            });
            return items.filter((it) => !query || it.label.toLowerCase().includes(query.toLowerCase()));
          },
          async pick(it) {
            try {
              const a = await resolveAction(v, byItem.get(it)!);
              if (a.edit) {
                await ed.applyEdit(a.edit);
              }
              if (a.command) {
                await runCommand(v, a.command);
              }
            } catch (e) {
              fail(errText(e));
            }
          },
        });
      },
    },
    {
      id: "lsp.symbols",
      title: "Symbols in file",
      async run() {
        const v = ed.activeView();
        const syms = v && (await documentSymbols(v, ws.root));
        if (!syms) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        setPicker(symbolPicker("Symbols in file", async () => syms, true));
      },
    },
    {
      id: "lsp.workspaceSymbols",
      title: "Symbols in project",
      run() {
        const v = ed.activeView();
        if (!v || !hasLsp(v)) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        setPicker(
          symbolPicker(
            "Symbols in project",
            async (query) => (query.trim() ? ((await workspaceSymbols(v, ws.root, query)) ?? []) : []),
            false,
          ),
        );
      },
    },
    {
      id: "lsp.diagnostics",
      title: "Diagnostics in the folder",
      run() {
        const severity = ["", "error", "warning", "info", "hint"];
        const locs = diagnosticsFor(ws.id)
          .all()
          .flatMap((d): Loc[] => {
            const path = uriPath(ws.root, d.uri);
            if (path === null || path.startsWith("/")) {
              return [];
            }
            const text = `${severity[d.severity] ?? ""}: ${d.message.split("\n")[0]}`;
            return [{ path, line: d.line + 1, col: d.character, len: 0, text }];
          });
        if (!locs.length) {
          return info?.("No diagnostics");
        }
        q.set("Diagnostics", locs, false, false);
      },
    },
    {
      id: "lsp.format",
      title: "Format document",
      async run() {
        try {
          const used = await ed.format(true);
          if (used === "none") {
            return fail("No formatter available for this file");
          }
          if (used === "skipped") {
            return say("Skipped formatting (document changed)");
          }
          say("Formatted");
        } catch (e) {
          fail(errText(e));
        }
      },
    },
    {
      id: "copilot.signIn",
      title: "Copilot: Sign In",
      async run() {
        if (copilot.signingIn) {
          return fail("Copilot: a sign-in is already running");
        }
        const key = "copilot.signIn";
        try {
          await copilot.signIn(c.ws.id, c.ws.root, (code, url) => {
            // only GitHub pages are opened from what a server says
            if (url.startsWith("https://github.com/")) {
              void backend.openURL(url).catch(() => {});
            }
            // the system clipboard, not the page's: it works without focus and says when it fails
            const copy = () =>
              backend.copy(code).then(
                () => true,
                () => false,
              );
            const show = (copied: boolean) =>
              notify.add({
                text: `Copilot: enter the code ${code} at ${url}${copied ? " (it is copied)" : ""}.`,
                kind: "info",
                duration: 0,
                key,
                action: {
                  label: "Copy code",
                  run: () =>
                    void copy().then((ok) => {
                      if (!ok) {
                        fail("Copilot: copying the code failed");
                      }
                    }),
                },
              });
            void copy().then((ok) => {
              if (!ok) {
                fail("Copilot: copying the code failed"); // the sign-in goes on: the code can be typed by hand
              }
              show(ok);
            });
          });
          say("Copilot: signed in");
        } catch (e) {
          fail(errText(e));
        } finally {
          notify.dismissKey(key);
        }
      },
    },
    {
      id: "copilot.signOut",
      title: "Copilot: Sign Out",
      async run() {
        try {
          await copilot.signOut(c.ws.id, c.ws.root);
          say("Copilot: signed out");
        } catch (e) {
          fail(errText(e));
        }
      },
    },
    {
      id: "lsp.nextDiagnostic",
      title: "Next diagnostic (]d)",
      run: () => onView(c, toDiagnostic(nextDiagnostic), "No diagnostics in this file"),
    },
    {
      id: "lsp.prevDiagnostic",
      title: "Previous diagnostic ([d)",
      run: () => onView(c, toDiagnostic(previousDiagnostic), "No diagnostics in this file"),
    },
  ];
}
