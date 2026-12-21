// Git in the buffer: hunks in the gutter and the diff against HEAD.
import { backend, type Files } from "../../core/backend";
import type { LogCommit } from "../../../bindings/github.com/Mirac61/ayaz/internal/git";
import type { Command } from "../../core/commands";
import { Text } from "@codemirror/state";
import { getCM } from "@replit/codemirror-vim";
import { ago, blameText, showBlame } from "../../editor/blame";
import { moveConflict, resolveAll, resolveConflict, type Pick } from "../../editor/conflicts";
import { hunkPatch, moveHunk, previewHunk, resetHunk } from "../../editor/gitgutter";
import { diffSide, isDirty, lf, parseRev, type Buffer } from "../../core/buffers";
import type { Item } from "../Picker";
import { DEFAULTS, loadSettings, parseSettings } from "../../core/settings";
import { writeSettings } from "../../core/settingsJsonc";
import { errText, onView, type Ctx } from "./context";

// What a commit in a list offers besides its diff: the full hash to the clipboard, or its page on origin.
export type CommitAction = "copy" | "open";

export async function commitAction(
  files: Files,
  say: (text: string) => void,
  fail: (text: string) => void,
  action: CommitAction,
  commit: { hash: string; short: string },
) {
  try {
    if (action === "copy") {
      await backend.copy(commit.hash);
      say(`Copied the hash of ${commit.short}`);
    } else {
      await backend.openURL(await files.gitCommitURL(commit.hash));
    }
  } catch (e) {
    fail(errText(e));
  }
}

// The URL of <Space>go/<Space>gy: a commit's file links to its commit (the file exists only there), a working file to its line.
export const browseURL = (
  files: { gitBrowseURL: Files["gitBrowseURL"]; gitCommitURL: Files["gitCommitURL"] },
  path: string,
  line: number,
  permalink: boolean,
) => {
  const rev = parseRev(path)?.rev;
  return rev ? files.gitCommitURL(rev.replace(/\^$/, "")) : files.gitBrowseURL(diffSide(path)?.real ?? path, line, permalink);
};

export function gitCommands(c: Ctx): Command[] {
  const blame = async () => {
    const v = c.ed.activeView(),
      buf = c.ed.current();
    if (!v || !buf || buf.path.startsWith("/")) {
      return;
    }
    const line = v.state.doc.lineAt(v.state.selection.main.head).number;
    const info = await c.files.gitBlame(buf.path, line, isDirty(buf) ? v.state.doc.toString() : "");
    if (!info) {
      return c.say("No git history for this file");
    }
    showBlame(v, blameText(info));
  };

  // A list of commits for the open file: Enter diffs the buffer against the file as that commit had it.
  const pickCommit = (b: Buffer, title: string, commits: LogCommit[]) => {
    const items = commits.map((m) => ({ label: m.subject, hint: `${m.short} · ${m.author} · ${ago(m.time)}` }));
    // the row the cursor is on, for the keys that act on it
    let row = 0,
      action: CommitAction = "copy";
    c.setPicker({
      title,
      query: async () => items,
      footer: "Enter diff against the working text · <C-y> copy hash · <C-o> open on origin",
      cursor: (it) => void (row = it ? Math.max(0, items.indexOf(it as (typeof items)[number])) : 0),
      key: {
        match: (e) => {
          if (!e.ctrlKey || e.metaKey || e.altKey || (e.key !== "y" && e.key !== "o")) {
            return false;
          }
          action = e.key === "y" ? "copy" : "open";
          return true;
        },
        run: () => void commitAction(c.files, c.say, c.fail, action, commits[row]),
      },
      pick: (_it, i) =>
        void c.files
          .gitFileAt(b.path, commits[i].hash)
          .then((old) => {
            if (c.ed.current() !== b) {
              return;
            }
            if (!old.tracked) {
              return c.fail(`${b.path} did not exist at ${commits[i].short} (renamed since?)`);
            }
            c.ed.diffWith(Text.of(old.text.replace(/\r\n/g, "\n").split("\n")));
            c.say(`Diff against ${commits[i].short}, <Space>gd closes it`);
          })
          .catch((e) => c.fail(errText(e))),
    });
  };

  const historyFile = () => {
    const b = c.ed.current();
    return b && !b.path.startsWith("/") && !b.path.includes("://") ? b : null;
  };

  // <Space>gH lists the commits that touched the file.
  const fileHistory = async () => {
    const b = historyFile();
    if (!b) {
      return c.fail("No file in this folder");
    }
    const commits = await c.files.gitFileLog(b.path);
    if (!commits.length) {
      return c.fail(`No commits for "${b.path}" yet`);
    }
    pickCommit(b, `Git history of ${b.path}`, commits);
  };

  // <Space>gR lists the commits that changed the selected lines, or the cursor's line.
  const lineHistory = async () => {
    const b = historyFile(),
      v = c.ed.activeView();
    if (!b || !v) {
      return c.fail("No file in this folder");
    }
    // read before the first await: the selection and Vim's mode are those of the key press
    const doc = v.state.doc,
      { from, to } = v.state.selection.main,
      end = doc.lineAt(to),
      // a cursor after the last line break sits on a synthetic empty line that git does not have; a file
      // without a final line break has no synthetic line, so its last line counts
      lastLine = doc.line(doc.lines).length > 0 ? doc.lines : doc.lines - 1,
      clamp = (n: number) => Math.max(1, Math.min(n, lastLine)),
      first = clamp(doc.lineAt(from).number);
    // a selection that ends at a line's start does not include that line; Vim's V does, even when it is empty
    const last = clamp(!getCM(v)?.state.vim?.visualLine && to > from && end.from === to ? end.number - 1 : end.number);
    // shortcut: git counts committed lines; map the buffer's lines through the diff if asking with edits is common
    const committed = await c.files.gitHead(b.path);
    if (committed.tracked && doc.toString() !== lf(committed.text)) {
      return c.fail("Commit your changes first: line numbers must match the committed file");
    }
    const commits = await c.files.gitLineLog(b.path, first, last);
    const lines = first === last ? `line ${first}` : `lines ${first} to ${last}`;
    if (!commits.length) {
      return c.fail(`No commits for ${lines} of "${b.path}"`);
    }
    pickCommit(b, `Git history of ${b.path}, ${lines}`, commits);
  };

  // <Space>go opens the cursor line on origin's web view, <Space>gy copies a permalink to it (the commit, not the branch).
  const link = async (permalink: boolean) => {
    const b = c.ed.current(),
      line = c.ed.cursorLine();
    if (!b || line === null || b.path.startsWith("/")) {
      return c.fail("No file in this folder");
    }
    let url: string;
    try {
      url = await browseURL(c.files, b.path, line, permalink);
    } catch (e) {
      return c.fail(errText(e));
    }
    if (permalink) {
      await backend.copy(url);
      c.say(`Copied the link to ${b.path}:${line}`);
    } else {
      await backend.openURL(url);
    }
  };

  // <Space>hs stages the hunk under the cursor (the buffer's text, saved or not), <Space>hu takes a staged one out.
  const stage = async (unstage: boolean) => {
    const v = c.ed.activeView(),
      buf = c.ed.current();
    if (!v || !buf || buf.path.startsWith("/")) {
      return;
    }
    const hunk = hunkPatch(v, unstage);
    if (!hunk) {
      return c.say(unstage ? "No staged change on this line" : "No unstaged change on this line");
    }
    await c.files.gitApplyHunk(buf.path, hunk, unstage);
    c.ed.gitChanged();
    c.say(unstage ? "Hunk unstaged" : "Hunk staged");
  };

  // Merge conflicts: take one side of the block under the cursor.
  const take = (pick: Pick) => () => onView(c, (v) => resolveConflict(v, pick), "The cursor is not in a merge conflict");
  const none = "No merge conflict in this file";

  return [
    {
      id: "git.nextHunk",
      title: "Next git hunk (]c)",
      run: () => onView(c, (v) => moveHunk(v, 1), "No git changes in this file"),
    },
    {
      id: "git.prevHunk",
      title: "Previous git hunk ([c)",
      run: () => onView(c, (v) => moveHunk(v, -1), "No git changes in this file"),
    },
    { id: "git.previewHunk", title: "Preview git hunk", run: () => onView(c, previewHunk, "No git change on this line") },
    { id: "git.resetHunk", title: "Reset git hunk", run: () => onView(c, resetHunk, "No git change on this line") },
    { id: "git.stageHunk", title: "Stage git hunk (<Space>hs)", run: () => stage(false).catch((e) => c.fail(errText(e))) },
    { id: "git.unstageHunk", title: "Unstage git hunk (<Space>hu)", run: () => stage(true).catch((e) => c.fail(errText(e))) },
    { id: "git.conflictOurs", title: "Merge conflict: take ours (<Space>mo)", run: take("ours") },
    { id: "git.conflictTheirs", title: "Merge conflict: take theirs (<Space>mt)", run: take("theirs") },
    { id: "git.conflictBoth", title: "Merge conflict: take both (<Space>mb)", run: take("both") },
    {
      id: "git.conflictAllOurs",
      title: "Merge conflicts: take ours in the whole file",
      run: () => onView(c, (v) => resolveAll(v, "ours"), none),
    },
    {
      id: "git.conflictAllTheirs",
      title: "Merge conflicts: take theirs in the whole file",
      run: () => onView(c, (v) => resolveAll(v, "theirs"), none),
    },
    { id: "git.nextConflict", title: "Next merge conflict (]x)", run: () => onView(c, (v) => moveConflict(v, 1), none) },
    { id: "git.prevConflict", title: "Previous merge conflict ([x)", run: () => onView(c, (v) => moveConflict(v, -1), none) },
    { id: "git.blame", title: "Git blame of this line (<Space>gb)", run: () => blame().catch((e) => c.fail(errText(e))) },
    {
      id: "git.fileHistory",
      title: "Git history of this file: diff against a commit (<Space>gH)",
      run: () => fileHistory().catch((e) => c.fail(errText(e))),
    },
    {
      id: "git.lineHistory",
      title: "Git history of these lines (<Space>gR)",
      run: () => lineHistory().catch((e) => c.fail(errText(e))),
    },
    {
      id: "git.toggleInlineBlame",
      title: "Toggle inline blame (<Space>ub)",
      // written to settings.json, so the settings page shows the same switch
      async run() {
        try {
          // creates the explained file if there is none
          await backend.configFolder();
          const text = await backend.settings();
          const on = !(text.trim() ? parseSettings(text) : DEFAULTS).inlineBlame;
          const next = writeSettings(text, { inlineBlame: on || undefined });
          parseSettings(next);
          await backend.saveSettings(text, next);
          loadSettings(next);
          c.ed.settingsChanged();
          c.say(on ? "Inline blame on" : "Inline blame off");
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.diff",
      title: "Toggle diff against HEAD (<Space>gd)",
      run: async () => {
        if (!(await c.ed.toggleDiff())) {
          c.fail("This file has no version at HEAD to compare with");
        }
      },
    },
    {
      id: "git.stageFile",
      title: "Stage active file (<Space>ga)",
      run: async () => {
        const buf = c.ed.current();
        if (!buf || buf.path.startsWith("/")) {
          return c.fail("No file open");
        }
        try {
          await c.files.gitStageFile(buf.path);
          c.ed.gitChanged();
          c.say(`Staged ${buf.path}`);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.unstageFile",
      title: "Unstage active file (<Space>gu)",
      run: async () => {
        const buf = c.ed.current();
        if (!buf || buf.path.startsWith("/")) {
          return c.fail("No file open");
        }
        try {
          await c.files.gitUnstageFile(buf.path);
          c.ed.gitChanged();
          c.say(`Unstaged ${buf.path}`);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.discardFile",
      title: "Discard changes in active file",
      run: async () => {
        const buf = c.ed.current();
        if (!buf || buf.path.startsWith("/")) {
          return c.fail("No file open");
        }
        try {
          await c.files.gitDiscardFile(buf.path);
          c.ed.gitChanged();
          c.say(`Discarded changes in ${buf.path}`);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.stageAll",
      title: "Stage all changes (<Space>gA)",
      run: async () => {
        try {
          await c.files.gitStageAll();
          c.ed.gitChanged();
          c.say("Staged all changes");
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.unstageAll",
      title: "Unstage all changes (<Space>gU)",
      run: async () => {
        try {
          await c.files.gitUnstageAll();
          c.ed.gitChanged();
          c.say("Unstaged all changes");
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.commit",
      title: "Git commit (<Space>gc, :Gcommit)",
      run: (arg) => {
        const doCommit = async (msg: string) => {
          const trimmed = msg.trim();
          if (!trimmed) {
            return c.fail("Commit message cannot be empty");
          }
          try {
            await c.files.gitCommit(trimmed);
            c.ed.gitChanged();
            c.say(`Committed: ${trimmed.split("\n")[0]}`);
          } catch (e) {
            c.fail(errText(e));
          }
        };
        const raw = arg?.trim();
        if (raw) {
          const msg = raw.startsWith("-m ") ? raw.slice(3).replace(/^["']|["']$/g, "") : raw;
          void doCommit(msg);
        } else {
          c.prompt("Git commit message", "", doCommit);
        }
      },
    },
    {
      id: "git.diffSplit",
      title: "Diff split against HEAD (<Space>gD, :Gvdiffsplit)",
      run: async () => {
        const buf = c.ed.current();
        if (!buf) {
          return c.fail("No file open");
        }
        const path = diffSide(buf.path)?.real ?? buf.path;
        if (path.startsWith("/")) {
          return c.fail("Cannot diff absolute paths");
        }
        try {
          await c.ed.diffSplit(path);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.diffIndex",
      title: "Diff split against the index (<Space>gI, :Gdiffindex)",
      run: async () => {
        const buf = c.ed.current();
        if (!buf) {
          return c.fail("No file open");
        }
        const path = diffSide(buf.path)?.real ?? buf.path;
        if (path.startsWith("/")) {
          return c.fail("Cannot diff absolute paths");
        }
        try {
          await c.ed.diffIndex(path);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.mergeView",
      title: "Merge view: ours, result, theirs (<Space>mv, :Gmerge)",
      run: async () => {
        const buf = c.ed.current();
        if (!buf) {
          return c.fail("No file open");
        }
        const path = diffSide(buf.path)?.real ?? buf.path;
        if (path.startsWith("/")) {
          return c.fail("Cannot diff absolute paths");
        }
        try {
          await c.ed.mergeView(path);
        } catch (e) {
          c.fail(errText(e));
        }
      },
    },
    {
      id: "git.push",
      title: "Git push to remote (<Space>gp, :Gpush)",
      run: async () => {
        try {
          c.say("Git: pushing to remote…");
          await c.files.gitPush();
          c.ed.gitChanged();
          c.say("Git: push succeeded");
        } catch (e) {
          c.fail(`Git push failed: ${errText(e)}`);
        }
      },
    },
    { id: "git.browse", title: "Open this line on GitHub (<Space>go)", run: () => link(false) },
    { id: "git.copyLink", title: "Copy a permalink to this line (<Space>gy)", run: () => link(true) },
    {
      id: "git.pull",
      title: "Git pull from remote (<Space>gl, :Gpull)",
      run: async () => {
        try {
          c.say("Git: pulling from remote…");
          await c.files.gitPull();
          c.ed.gitChanged();
          c.say("Git: pull succeeded");
        } catch (e) {
          c.fail(`Git pull failed: ${errText(e)}`);
        }
      },
    },
    {
      id: "git.fetch",
      title: "Git fetch from remote (<Space>gf, :Gfetch)",
      run: async () => {
        try {
          c.say("Git: fetching from remote…");
          await c.files.gitFetch();
          c.ed.gitChanged();
          c.say("Git: fetch succeeded");
        } catch (e) {
          c.fail(`Git fetch failed: ${errText(e)}`);
        }
      },
    },
    {
      id: "git.branch",
      title: "Git switch branch",
      run: async () => {
        let branches: { name: string; remote: boolean; merged: boolean }[], current: string;
        try {
          const [rawList, branch] = await Promise.all([
            c.files.gitBranchList
              ? c.files.gitBranchList()
              : c.files.gitBranches().then((ns) => (ns ?? []).map((name) => ({ name, remote: false, merged: false }))),
            c.files.gitBranch(),
          ]);
          branches = rawList ?? [];
          current = branch ?? "";
        } catch (e) {
          return c.fail(errText(e));
        }
        const names = () => branches.map((b) => b.name);
        // Typing a name no branch has offers to create it.
        const creates = new Map<string, string>();
        c.setPicker({
          title: "Switch or create branch",
          start: Math.max(0, names().indexOf(current)), // the list opens on the branch you are on
          filters: [
            { id: "all", label: "All" },
            { id: "local", label: "Local" },
            { id: "open", label: "Open" },
            { id: "merged", label: "Merged" },
          ],
          query: async (q, _update, filter = "all") => {
            const t = q.trim();
            const found: Item[] = branches
              .filter((b) => {
                if (filter === "local" && b.remote) {
                  return false;
                }
                if (filter === "open" && b.merged) {
                  return false;
                }
                if (filter === "merged" && !b.merged) {
                  return false;
                }
                return b.name.toLowerCase().includes(t.toLowerCase());
              })
              .map((b) => {
                const tags: string[] = [];
                if (b.name === current) {
                  tags.push("current");
                }
                if (b.remote) {
                  tags.push("remote");
                }
                if (b.merged) {
                  tags.push("merged");
                }
                const canDelete = !b.remote && b.merged && b.name !== current && !!c.files.gitDeleteBranch;
                return {
                  label: b.name,
                  hint: tags.length ? tags.join(" · ") : undefined,
                  action: canDelete
                    ? {
                        label: "Delete",
                        title: `Delete merged branch ${b.name}`,
                        run: async () => {
                          try {
                            await c.files.gitDeleteBranch!(b.name);
                            branches = branches.filter((item) => item.name !== b.name);
                            c.ed.gitChanged();
                            c.say(`Deleted branch ${b.name}`);
                          } catch (e) {
                            c.fail(`Git delete branch failed: ${errText(e)}`);
                          }
                        },
                      }
                    : undefined,
                };
              });
            creates.clear();
            if (t && !names().includes(t)) {
              creates.set(`Create branch ${t}`, t);
              found.push({ label: `Create branch ${t}`, hint: "new" });
            }
            return found;
          },
          pick: async (it) => {
            const name = creates.get(it.label);
            try {
              if (name) {
                await c.files.gitCreateBranch(name);
              } else {
                await c.files.gitCheckout(it.label);
              }
              c.ed.gitChanged();
              c.say(`Switched to ${name ?? it.label}`);
            } catch (e) {
              c.fail(`Git switch failed: ${errText(e)}`);
            }
          },
        });
      },
    },
    {
      id: "git.rebase",
      title: "Git rebase (<Space>grb, :Grebase)",
      run: async () => {
        try {
          c.say("Git: rebasing…");
          await c.files.gitRebase();
          c.ed.gitChanged();
          c.say("Git: rebase succeeded");
        } catch (e) {
          c.fail(`Git rebase failed: ${errText(e)}`);
        }
      },
    },
  ];
}
