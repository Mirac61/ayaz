// Language-server commands: references, hover, rename, code actions, symbols and diagnostics.
import { createElement, type ReactNode } from "react";
import { ArrowUpDown, Pencil, Sparkles, SquareFunction, Variable, WandSparkles, Wrench } from "lucide-react";
import { nextDiagnostic, previousDiagnostic } from "@codemirror/lint";
import { jumpToDefinition } from "@codemirror/lsp-client";
import type { EditorView } from "@codemirror/view";
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import type { Loc } from "../../core/quickfix";
import { copilot } from "../../editor/copilot";
import { clearBlame } from "../../editor/blame";
import { startCopilotSignIn } from "../CopilotDialog";
import { diagnosticsFor } from "../../editor/diagnostics";
import {
  callHierarchy,
  canRename,
  applyCodeAction,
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
  type WorkspaceEdit,
} from "../../editor/lsp";
import { symbolIcon } from "../../theme/icons";
import type { Item, PickerSource } from "../Picker";
import { colorLines, previewFile, previewWorkspaceEdit } from "../preview";
import { errText, LIMIT, onView, SHOWN, type Ctx } from "./context";
import type { QuickfixTools } from "./quickfix";

const ALLOWED_ACTION_PREFIXES = ["quickfix", "refactor", "source.organizeImports", "source.fixAll"];
const EXCLUDED_ACTION_KINDS = new Set(["refactor.extract.toNewFile"]);

function isRefactorAction(action: CodeAction): boolean {
  const kind = action.kind ?? "";
  if (EXCLUDED_ACTION_KINDS.has(kind)) {
    return false;
  }
  const cmd = action.command?.command ?? "";
  if (!action.edit && !action.data && cmd.startsWith("gopls.")) {
    return false;
  }
  if (kind) {
    return ALLOWED_ACTION_PREFIXES.some((prefix) => kind === prefix || kind.startsWith(`${prefix}.`));
  }
  return Boolean(action.edit);
}

const EXTRACT_FN_PATTERNS = [
  /\bfunc\s+(?:\([^)]*\)\s+)?([A-Za-z_]\w*)\s*\(/g,
  /\bfunction\s+([A-Za-z_$][\w$]*)\s*\(/g,
  /\bfn\s+([A-Za-z_]\w*)\s*[<(]/g,
  /\bdef\s+([A-Za-z_]\w*)\s*\(/g,
];

const EXTRACT_VAR_PATTERNS = [/^\s*([A-Za-z_]\w*)\s*:=/gm, /\b(?:const|let|var)\s+([A-Za-z_$][\w$]*)\s*=/g];

type RangeEdit = {
  range: { start: { line: number; character: number }; end: { line: number; character: number } };
  newText: string;
};

function collectRangeEdits(edit: WorkspaceEdit): RangeEdit[] {
  const out: RangeEdit[] = [];
  if (edit.changes) {
    for (const edits of Object.values(edit.changes)) {
      out.push(...edits);
    }
  }
  if (edit.documentChanges) {
    for (const change of edit.documentChanges) {
      if ("edits" in change) {
        out.push(...change.edits);
      }
    }
  }
  return out;
}

function sliceRange(lines: string[], range: RangeEdit["range"]): string {
  const startLine = Math.max(0, Math.min(range.start.line, lines.length));
  const endLine = Math.max(startLine, Math.min(range.end.line, lines.length));
  if (startLine === endLine) {
    return (lines[startLine] ?? "").slice(range.start.character, range.end.character);
  }
  const parts = [(lines[startLine] ?? "").slice(range.start.character)];
  for (let i = startLine + 1; i < endLine; i++) {
    parts.push(lines[i] ?? "");
  }
  parts.push((lines[endLine] ?? "").slice(0, range.end.character));
  return parts.join("\n");
}

function declaredNames(text: string, patterns: RegExp[]): string[] {
  const names: string[] = [];
  for (const re of patterns) {
    for (const m of text.matchAll(re)) {
      if (m[1]) {
        names.push(m[1]);
      }
    }
  }
  return names;
}

function extractPlaceholder(action: CodeAction, edit: WorkspaceEdit, originalDoc: string): string | null {
  const kind = action.kind ?? "";
  if (!kind.startsWith("refactor.extract")) {
    return null;
  }
  const title = action.title.toLowerCase();
  const isVar =
    kind.includes("variable") || kind.includes("constant") || title.includes("variable") || title.includes("constant");
  const patterns = isVar ? EXTRACT_VAR_PATTERNS : EXTRACT_FN_PATTERNS;
  const lines = originalDoc.split("\n");
  for (const e of collectRangeEdits(edit)) {
    const existing = new Set(declaredNames(sliceRange(lines, e.range), patterns));
    for (const name of declaredNames(e.newText, patterns)) {
      if (!existing.has(name)) {
        return name;
      }
    }
  }
  return null;
}

const IDENT_START = /[\p{L}_$]/u;
const IDENT_PART = /[\p{L}\p{N}_$]/u;

function isMemberName(text: string, at: number): boolean {
  let k = at - 1;
  while (k >= 0 && /\s/.test(text[k])) {
    k--;
  }
  if (k < 0) {
    return false;
  }
  if (text[k] === ".") {
    return text[k - 1] !== ".";
  }
  return (text[k] === ">" && text[k - 1] === "-") || (text[k] === ":" && text[k - 1] === ":");
}

// A field/struct key or label (`T{name: 1}`, `{ name: 1 }`, `name:`), not a Go short declaration (`name :=`).
function isKeyName(text: string, start: number, end: number): boolean {
  let a = end;
  while (a < text.length && (text[a] === " " || text[a] === "\t")) {
    a++;
  }
  if (text[a] !== ":" || text[a + 1] === ":" || text[a + 1] === "=") {
    return false;
  }
  let b = start - 1;
  while (b >= 0 && /\s/.test(text[b])) {
    b--;
  }
  return b < 0 || "{,;".includes(text[b]);
}

// Rename whole identifier tokens introduced by the extraction edit, never strings, comments, field names, member
// accesses or lines that already existed in the edit's original range. The replacement is copied literally.
function renameIdentifierInCode(text: string, from: string, to: string, uri: string, preserved: ReadonlySet<string>): string {
  const name = uri.split(/[?#]/)[0].split("/").pop() ?? "";
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  const hashComments = ["py", "rb", "sh", "bash", "zsh", "yml", "yaml", "toml", "pl"].includes(ext);
  const rawBacktick = ext === "go";
  let out = "";
  let i = 0;
  while (i < text.length) {
    const c = text[i],
      next = text[i + 1];
    if (c === "/" && next === "/") {
      const end = text.indexOf("\n", i + 2);
      const stop = end < 0 ? text.length : end;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === "/" && next === "*") {
      const end = text.indexOf("*/", i + 2);
      const stop = end < 0 ? text.length : end + 2;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (hashComments && c === "#") {
      const end = text.indexOf("\n", i + 1);
      const stop = end < 0 ? text.length : end;
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (c === '"' || c === "'" || c === "`") {
      let j = i + 1;
      while (j < text.length) {
        const ch = text[j];
        if (ch === "\\" && !(c === "`" && rawBacktick)) {
          j += 2;
          continue;
        }
        if (ch === c) {
          j++;
          break;
        }
        j++;
      }
      const stop = Math.min(j, text.length);
      out += text.slice(i, stop);
      i = stop;
      continue;
    }
    if (IDENT_START.test(c)) {
      let j = i + 1;
      while (j < text.length && IDENT_PART.test(text[j])) {
        j++;
      }
      const token = text.slice(i, j);
      let generated = false;
      if (token === from && !isMemberName(text, i) && !isKeyName(text, i, j)) {
        const lineStart = text.lastIndexOf("\n", i - 1) + 1;
        const lineEndNl = text.indexOf("\n", j);
        const lineEnd = lineEndNl < 0 ? text.length : lineEndNl;
        generated = !preserved.has(text.slice(lineStart, lineEnd).trim());
      }
      out += generated ? to : token;
      i = j;
      continue;
    }
    out += c;
    i++;
  }
  return out;
}

function renameEditPlaceholder(edit: WorkspaceEdit, from: string, to: string, originalDoc: string): WorkspaceEdit {
  if (from === to) {
    return edit;
  }
  const lines = originalDoc.split("\n");
  const mapEdits = <T extends RangeEdit>(edits: T[], uri: string) =>
    edits.map((e) => {
      const preserved = new Set(
        sliceRange(lines, e.range)
          .split("\n")
          .map((l) => l.trim())
          .filter(Boolean),
      );
      return { ...e, newText: renameIdentifierInCode(e.newText, from, to, uri, preserved) };
    });
  return {
    ...(edit.changes
      ? {
          changes: Object.fromEntries(Object.entries(edit.changes).map(([uri, edits]) => [uri, mapEdits(edits, uri)])),
        }
      : {}),
    ...(edit.documentChanges
      ? {
          documentChanges: edit.documentChanges.map((c) =>
            "edits" in c ? { ...c, edits: mapEdits(c.edits, c.textDocument.uri) } : c,
          ),
        }
      : {}),
  };
}

function refactorIcon(action: CodeAction): ReactNode {
  const kind = action.kind ?? "";
  const title = action.title.toLowerCase();
  if (kind.startsWith("quickfix")) {
    return createElement(Wrench);
  }
  if (kind.startsWith("source.organizeImports") || title.includes("import")) {
    return createElement(ArrowUpDown);
  }
  if (title.includes("function") || title.includes("method")) {
    return createElement(SquareFunction);
  }
  if (kind.startsWith("refactor.extract") || title.includes("variable") || title.includes("const") || title.includes("inline")) {
    return createElement(Variable);
  }
  if (kind.startsWith("refactor")) {
    return createElement(WandSparkles);
  }
  return createElement(Sparkles);
}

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
        const filled = await q.withText(locs);
        const w = v.state.wordAt(v.state.selection.main.head);
        const title = w ? `References: ${v.state.sliceDoc(w.from, w.to)}` : "References";
        q.set(title, filled);
        if (filled.length) {
          setPicker(q.picker());
        }
      },
    },
    {
      id: "lsp.definition",
      title: "Go to definition (gd)",
      run() {
        const v = ed.activeView();
        if (!v || !hasLsp(v)) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        if (!jumpToDefinition(v)) {
          return fail("Definition lookup is not available here");
        }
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
        if (typeof v.dispatch === "function") {
          clearBlame(v);
        }
        prompt("Rename to", v.state.sliceDoc(w.from, w.to), async (name) => {
          const paths = await ed.applyEdit((await renameAt(v, name)) ?? {});
          say(paths.length ? `Renamed in ${paths.length} files` : "Nothing to rename");
        });
      },
    },
    {
      id: "lsp.codeAction",
      title: "Refactor / code actions",
      async run() {
        const v = ed.activeView();
        if (!v) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        let actions: CodeAction[] | null;
        let renameable = false;
        try {
          [actions, renameable] = await Promise.all([codeActions(v, ws.id), canRename(v)]);
        } catch (e) {
          return fail(errText(e));
        }
        if (!actions) {
          return fail(noServer(ws.id, ed.current()?.path));
        }
        const filteredActions = actions.filter(isRefactorAction);
        const word = v.state.wordAt(v.state.selection.main.head);
        const original = renameable && word ? word : null;
        if (!filteredActions.length && !original) {
          return info?.("No code actions here");
        }
        if (typeof v.dispatch === "function") {
          clearBlame(v);
        }
        const byItem = new WeakMap<Item, CodeAction>();
        const resolved = new WeakMap<Item, CodeAction>();
        const path = ed.current()?.path ?? "";
        const oldName = original ? v.state.sliceDoc(original.from, original.to) : "";
        const renameSource = (): PickerSource | null => {
          if (!original) {
            return null;
          }
          return {
            title: "Inline rename",
            initial: oldName,
            selectInitial: "all",
            placeholder: "Type a new name",
            footer: "Enter rename",
            footerRight: "Esc cancel",
            async query(query) {
              const name = query.trim();
              return name && name !== oldName ? [{ id: name, label: `Rename to ${name}` }] : [];
            },
            async pick(item) {
              const name = item.id;
              if (!name) {
                return;
              }
              try {
                const edit = await renameAt(v, name);
                if (edit === null) {
                  return fail(noServer(ws.id, path));
                }
                const changed = await ed.applyEdit(edit);
                say(changed.length ? `Renamed in ${changed.length} files` : "Nothing to rename");
              } catch (e) {
                fail(errText(e));
              }
            },
          };
        };
        let refCount: number | null = null;
        let closed = false;
        let activeQuery = "";
        let activeUpdate: ((items: Item[]) => void) | null = null;
        const renameHint = () => (refCount && refCount > 0 ? `F2 · ${refCount} ${refCount === 1 ? "ref" : "refs"}` : "F2");
        const buildItems = (query: string) => {
          const items = filteredActions.map((a) => {
            const it: Item = { label: a.title, svg: refactorIcon(a), hint: a.kind?.split(".")[0] };
            byItem.set(it, a);
            return it;
          });
          if (original) {
            items.splice(Math.min(1, items.length), 0, {
              id: "inline-rename",
              label: `Rename symbol (${oldName})`,
              svg: createElement(Pencil),
              hint: renameHint(),
            });
          }
          const q = query.toLowerCase();
          return items.filter((it) => !q || it.label.toLowerCase().includes(q));
        };
        if (original) {
          void Promise.resolve(references(v, ws.root))
            .then((locs) => {
              if (closed || !locs) {
                return;
              }
              refCount = locs.length;
              activeUpdate?.(buildItems(activeQuery));
            })
            .catch(() => {});
        }
        setPicker({
          title: "Refactor",
          placeholder: "Filter actions...",
          unit: ["action", "actions"],
          footer: "Enter apply · ↑↓ select · Ctrl+D / Ctrl+U scroll preview",
          footerRight: "Esc cancel",
          close() {
            closed = true;
          },
          key: {
            match: (e) => e.key === "F2" && !e.ctrlKey && !e.metaKey && !e.altKey,
            run() {
              const source = renameSource();
              if (source) {
                setPicker(source);
              }
            },
          },
          async query(query, update) {
            activeQuery = query;
            activeUpdate = update;
            return buildItems(query);
          },
          async pick(it) {
            if (it.id === "inline-rename") {
              const source = renameSource();
              if (source) {
                setPicker(source);
              }
              return;
            }
            const action = byItem.get(it);
            if (!action) {
              return;
            }
            try {
              const ready = resolved.get(it) ?? (await resolveAction(v, action));
              const originalDoc = v.state.doc.toString();
              const placeholder = ready.edit ? extractPlaceholder(ready, ready.edit, originalDoc) : null;
              if (ready.edit && placeholder) {
                const baseEdit = ready.edit;
                const validIdent = /^[A-Za-z_$][\w$]*$/;
                setPicker({
                  title: action.title,
                  initial: placeholder,
                  selectInitial: "all",
                  placeholder: "Type a name",
                  footer: "Enter apply",
                  footerRight: "Esc cancel",
                  async query(query) {
                    const name = query.trim();
                    return validIdent.test(name) ? [{ id: name, label: `${action.title} as ${name}` }] : [];
                  },
                  async preview(item) {
                    const name = item.id ?? placeholder;
                    return previewWorkspaceEdit(
                      ws.root,
                      path,
                      originalDoc,
                      renameEditPlaceholder(baseEdit, placeholder, name, originalDoc),
                    );
                  },
                  async pick(item) {
                    const name = item.id?.trim();
                    if (!name || !validIdent.test(name)) {
                      return;
                    }
                    try {
                      await ed.applyEdit(renameEditPlaceholder(baseEdit, placeholder, name, originalDoc));
                      if (ready.command) {
                        await runCommand(v, ready.command);
                      }
                    } catch (e) {
                      fail(errText(e));
                    }
                  },
                });
                return;
              }
              await applyCodeAction(v, ready, (edit) => ed.applyEdit(edit));
            } catch (e) {
              fail(errText(e));
            }
          },
          async preview(it) {
            if (it.id === "inline-rename" && original) {
              const doc = v.state.doc;
              const line = doc.lineAt(original.from).number;
              const first = Math.max(1, line - 4);
              const last = Math.min(doc.lines, line + 8);
              const lines = Array.from({ length: last - first + 1 }, (_, i) => doc.line(first + i).text);
              const text = lines.join("\n");
              return {
                title: refCount ? `${path} · ${refCount} ${refCount === 1 ? "ref" : "refs"}` : path,
                badge: "preview",
                text,
                first,
                line,
                more: last < doc.lines,
                spans: await colorLines(path, text),
              };
            }
            const action = byItem.get(it);
            if (!action) {
              return null;
            }
            try {
              const ready = await resolveAction(v, action);
              resolved.set(it, ready);
              return ready.edit
                ? previewWorkspaceEdit(ws.root, path, v.state.doc.toString(), ready.edit)
                : {
                    title: action.title,
                    badge: "preview",
                    text: "This action has no text edit preview.",
                    first: 1,
                    more: false,
                    spans: null,
                  };
            } catch (e) {
              fail(errText(e));
              return {
                title: action.title,
                badge: "preview",
                text: "Could not load preview.",
                first: 1,
                more: false,
                spans: null,
              };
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
        await startCopilotSignIn(c.ws.id, c.ws.root, { say, fail });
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
