// Commands on files: save, open, create, rename, trash, paths, links and local history.
import { Text } from "@codemirror/state";
import { backend } from "../../core/backend";
import { diff, isDirty, lf } from "../../core/buffers";
import type { Command } from "../../core/commands";
import { revealLabel } from "../../core/keymap";
import { isRemoteMode } from "../../core/nativeBridge";
import { browsable, resolveLink } from "../../editor/mdlive";
import { fileIcon, folderIcon } from "../../theme/icons";
import { setTreeDropHandler } from "../dnd";
import { bang, errText, inTree, type Ctx } from "./context";
import { SETTINGS, settingsDraft } from "../pages";

// "5 min ago" for the history picker.
function ago(t: number): string {
  const s = Math.round((Date.now() - t) / 1000);
  if (s < 60) {
    return `${s} s ago`;
  }
  if (s < 3600) {
    return `${Math.round(s / 60)} min ago`;
  }
  if (s < 86400) {
    return `${Math.round(s / 3600)} h ago`;
  }
  return `${Math.round(s / 86400)} d ago`;
}

const dirOf = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), 0));

// A path for a confirmation title: cut at the front, so the file's name and the question after it stay readable.
const tail = (p: string) => (p.length > 40 ? "…" + p.slice(-39) : p);

export function fileCommands({ ws, files, ed, tree, say, fail, setPicker, prompt, closePane, showFileCard }: Ctx): Command[] {
  const save = async (force: boolean) => {
    // the Settings tab saves itself: it is no buffer
    if (ed.currentTab(ed.active) === SETTINGS) {
      return settingsDraft.save();
    }
    const paneId = ed.active;
    const b = ed.current();
    if (!b) {
      return (fail("No file name"), false);
    }
    try {
      await ed.format(false, paneId, b); // no-op without a language server (Q25: on for Go)
      ed.cleanup(paneId, b);
      await ed.buffers.save(b, force);
      say(`"${b.path}" written`);
      ed.emit();
      return true;
    } catch (e) {
      fail(
        /changed on disk/.test(errText(e))
          ? `"${b.path}" changed on disk since it was read. :w! overwrites, :e! reloads`
          : errText(e),
      );
      return false;
    }
  };

  // File commands act on the tree's row while the tree has focus, else on the active buffer.
  const target = () => {
    if (inTree()) {
      return tree.current?.selected() ?? null;
    }
    const b = ed.current();
    return b && !b.path.startsWith("/") ? { path: b.path, dir: false } : null; // not a library file outside the folder
  };
  const unsavedUnder = (path: string) => ed.buffers.dirty().find((b) => b.path === path || b.path.startsWith(path + "/"));

  // op refused because "to" exists: ask, then move the old "to" to the trash (recoverable) and run op again.
  const orReplace = async (from: string, to: string, op: () => Promise<void>, isDir = false) => {
    try {
      return await op();
    } catch (e) {
      const f = from.toLowerCase(),
        t = to.toLowerCase();
      // a folder collision, a case-only rename (macOS sees the source itself), a folder holding the source or one inside it must never be trashed
      if (isDir || !/already exists/.test(errText(e)) || f === t || f.startsWith(t + "/") || t.startsWith(f + "/")) {
        throw e;
      }
      if (files.list) {
        const slash = to.lastIndexOf("/");
        const dir = slash === -1 ? "" : to.slice(0, slash);
        const base = (slash === -1 ? to : to.slice(slash + 1)).toLowerCase();
        const entries = await files.list(dir).catch(() => null);
        if (!entries || entries.some((x) => x.dir && x.name.toLowerCase() === base)) {
          throw e;
        }
      }
    }
    const d = unsavedUnder(to);
    if (d) {
      return fail(`"${d.path}" has unsaved changes: save first (:w)`);
    }
    const back = inTree();
    setPicker({
      title: `"${tail(to)}" already exists. Replace it?`,
      footer: "Enter confirms, Esc cancels",
      query: async () => [{ label: "Replace (the old one goes to the trash)", icon: fileIcon(to) }],
      pick: () =>
        void files
          .trash(to)
          .then(() => ed.moved(to, null))
          .then(op)
          .then(
            () => back && tree.current?.focus(),
            (e) => fail(errText(e)),
          ),
    });
  };

  const rename = async (from: string, to: string, verb: string, isDir = false) => {
    if (to === from) {
      return;
    }
    const d = unsavedUnder(from);
    if (d) {
      return fail(`"${d.path}" has unsaved changes: save first (:w)`);
    }
    await orReplace(
      from,
      to,
      async () => {
        await files.rename(from, to);
        await ed.moved(from, to);
        await tree.current?.reveal(to);
        say(`${verb} to "${to}"`);
      },
      isDir,
    );
  };
  setTreeDropHandler((from, dir, isDir) => {
    const base = from.slice(from.lastIndexOf("/") + 1);
    void rename(from, dir ? `${dir}/${base}` : base, "Moved", isDir).catch((e) => fail(errText(e)));
  });

  return [
    { id: "file.save", title: "Save file (:w)", run: (a) => save(bang(a).force) },
    {
      id: "file.saveClose",
      title: "Save and close pane (:wq)",
      run: async (a) => {
        const pane = ed.active; // the pane to close, not whatever is active after the save (formatting can take a moment)
        if (await save(bang(a).force)) {
          await closePane(bang(a).force, pane);
        }
      },
    },
    {
      id: "file.open",
      title: "Open file (:e)",
      async run(a) {
        const { force, rest } = bang(a);
        if (rest) {
          if (force && ed.hasUnnamedText()) {
            ed.replace(ed.active); // :e! drops it
          }
          return ed.open(rest.replace(/^\.\//, ""));
        }
        const b = ed.current();
        if (!b) {
          return;
        }
        if (isDirty(b) && !force) {
          return fail("No write since last change (add ! to override)");
        }
        await ed.reload();
      },
    },
    {
      id: "file.new",
      title: "New file or folder",
      // arg "dir" (the + menu's "New folder"): the name is a folder without the trailing /.
      run(arg) {
        const t = target();
        const dir = t ? (t.dir ? t.path : dirOf(t.path)) : "";
        const at = dir ? `${dir}/` : "";
        prompt(
          `New ${arg === "dir" ? "folder" : "file"} in ${at || "./"}${arg === "dir" ? "" : " · end with / for a folder"}`,
          at,
          async (path) => {
            if (arg === "dir" && !path.endsWith("/")) {
              path += "/";
            }
            const isDir = path.endsWith("/");
            const p = path.replace(/\/+$/, "").replace(/^\.\//, "");
            await files.create(p, isDir);
            await tree.current?.reveal(p);
            if (!isDir) {
              await ed.open(p);
            }
            say(`Created "${p}${isDir ? "/" : ""}"`);
          },
        );
      },
    },
    {
      id: "file.rename",
      title: "Rename or move file",
      run() {
        const t = target();
        if (!t) {
          return fail("No file to rename");
        }
        const d = unsavedUnder(t.path);
        if (d) {
          return fail(`"${d.path}" has unsaved changes: save first (:w)`);
        }
        prompt(`Rename "${t.path}" to`, t.path, (to) => rename(t.path, to, "Renamed", t.dir));
      },
    },
    {
      id: "file.duplicate",
      title: "Duplicate file",
      run() {
        const t = target();
        if (!t) {
          return fail("No file to duplicate");
        }
        if (t.dir) {
          return fail("Only files can be duplicated");
        }
        const d = unsavedUnder(t.path);
        if (d) {
          return fail(`"${d.path}" has unsaved changes: save first (:w)`);
        }
        prompt(`Duplicate "${t.path}" as`, t.path, async (to) => {
          if (to === t.path) {
            return;
          }
          await orReplace(t.path, to, async () => {
            await files.duplicate(t.path, to);
            await tree.current?.reveal(to);
            say(`Duplicated to "${to}"`);
          });
        });
      },
    },
    {
      id: "file.trash",
      title: "Move file to trash",
      run() {
        const t = target();
        if (!t) {
          return fail("No file to delete");
        }
        const d = unsavedUnder(t.path);
        if (d) {
          return fail(`"${d.path}" has unsaved changes: save first (:w)`);
        }
        const back = inTree();
        setPicker({
          title: `Move "${tail(t.path + (t.dir ? "/" : ""))}" to the trash?`,
          footer: "Enter confirms, Esc cancels",
          query: async () => [{ label: "Move to trash", icon: t.dir ? folderIcon(false) : fileIcon(t.path) }],
          pick: () =>
            void files.trash(t.path).then(
              async () => {
                await ed.moved(t.path, null);
                say(`"${t.path}" moved to the trash`);
                if (back) {
                  tree.current?.focus();
                }
              },
              (e) => fail(errText(e)),
            ),
        });
      },
    },
    {
      id: "file.copyPath",
      title: "Copy relative path",
      async run() {
        const t = target();
        if (!t) {
          return fail("No file");
        }
        await backend.copy(t.path);
        say(`Copied "${t.path}"`);
      },
    },
    {
      id: "file.copyPathLine",
      title: "Copy relative path:line of the cursor",
      async run() {
        const b = ed.current(),
          line = ed.cursorLine();
        if (!b || line === null) {
          return fail("No file open");
        }
        await backend.copy(`${b.path}:${line}`);
        say(`Copied "${b.path}:${line}"`);
      },
    },
    {
      id: "file.copyAbsPath",
      title: "Copy absolute path",
      async run() {
        const t = target();
        if (!t) {
          return fail("No file");
        }
        await backend.copy(`${ws.root}/${t.path}`);
        say(`Copied "${ws.root}/${t.path}"`);
      },
    },
    {
      id: "file.reveal",
      title: revealLabel(),
      async run() {
        if (isRemoteMode()) {
          return fail("Not available in remote mode");
        }
        const t = target();
        if (!t) {
          return fail("No file");
        }
        await files.reveal(t.path);
      },
    },
    {
      id: "tree.revealCurrent",
      title: "Show current file in tree",
      async run() {
        const b = ed.current();
        if (!b || b.path.startsWith("/")) {
          return fail("No file from this folder");
        }
        await tree.current?.reveal(b.path);
        tree.current?.focus();
      },
    },
    {
      id: "link.browser",
      title: "Open link in browser (gx)",
      async run() {
        const t = ed.linkAtCursor();
        if (!t || !browsable(t)) {
          return fail("No URL under the cursor");
        }
        await backend.openURL(t);
      },
    },
    {
      id: "link.file",
      title: "Go to linked file (gf)",
      async run() {
        const b = ed.current(),
          t = ed.linkAtCursor();
        const p = b && t ? resolveLink(b.path, t) : null;
        if (!p) {
          return fail("No relative file link under the cursor");
        }
        await ed.open(p);
      },
    },
    {
      id: "file.history",
      title: "Local history: diff against or restore an earlier save",
      async run() {
        const b = ed.current();
        if (!b) {
          return fail("No file");
        }
        const versions = await files.history(b.path);
        if (!versions.length) {
          return fail(`No earlier saves of "${b.path}" yet`);
        }
        const when = (t: number) => new Date(t).toLocaleString();
        setPicker({
          title: `History of ${b.path}`,
          query: async () => versions.map((v) => ({ label: when(v.time), hint: `${ago(v.time)} · ${v.size} B` })),
          footer: "Enter diff · Cmd/Ctrl+Enter restore as unsaved changes",
          pick: (_it, i, restore) =>
            void files
              .historyText(b.path, versions[i].time)
              .then(async (text) => {
                if (ed.current() !== b) {
                  return;
                }
                // Buffers hold LF only, so a CRLF save is normalized before it is compared or restored.
                const old = lf(text);
                if (restore) {
                  // Nothing is written to disk: the old text is an edit like any other, `u` undoes it.
                  const change = diff(b.state.doc.toString(), old);
                  if (change.from === change.to && !change.insert) {
                    return say("Already identical to that save");
                  }
                  await ed.edit(b.path, [change]);
                  say(`Restored the save before ${when(versions[i].time)}: unsaved, u undoes it`);
                  return;
                }
                ed.diffWith(Text.of(old.split("\n")));
                say(`Diff against the save before ${when(versions[i].time)}, <Space>gd closes it`);
              })
              .catch((e) => fail(errText(e))),
        });
      },
    },
    {
      id: "file.info",
      title: "File info: language, position, indentation",
      run: () => showFileCard(),
    },
    {
      id: "file.saveAll",
      title: "Save all files (:wa)",
      run: async (a) => {
        const force = bang(a).force;
        try {
          if (settingsDraft.dirty && !(await settingsDraft.save())) {
            return fail("Settings could not be saved: see the Settings tab");
          }
          let count = 0;
          for (const b of ed.buffers.dirty()) {
            await ed.buffers.save(b, force);
            say(`"${b.path}" written`);
            count++;
          }
          if (count > 0) {
            ed.emit();
          }
          if (settingsDraft.dirty) {
            return fail("Settings still have unsaved changes: see the Settings tab");
          }
          if (count === 0) {
            say("All files saved");
          }
        } catch (e) {
          fail(errText(e));
        }
      },
    },
  ];
}
