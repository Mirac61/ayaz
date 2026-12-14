// The command palette and the key list: what is registered, what was used last, and the ex lines mixed into them.
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { baseKeymap, isMac, type Binding } from "../../core/keymap";
import type { ProjectTask } from "../../core/projectTasks";
import { isVim, settings } from "../../core/settings";
import { isEx } from "../../editor/vim/setup";
import { commandIcon } from "../../theme/icons";
import { paletteKey, splitTitle } from "../commandText";
import { exItems, rememberEx } from "../exList";
import { recentCommands, rememberCommand } from "../recentCommands";
import type { Item } from "../Picker";
import { LIMIT, type Ctx } from "./context";

// A fresh install: the commands the palette offers before anything has been used.
const STARTER = [
  "find.files",
  "find.grep",
  "git.status",
  "term.split",
  "theme.switch",
  "keymap.show",
  "settings.open",
  "view.zen",
];

// The registry and the keymap are the Workbench's, so the palette reads them through here.
export interface PaletteOps {
  commands: { list(): Command[] };
  bindingsRef: { current: Binding[] | null };
  loadTasks(): Promise<ProjectTask[]>;
  runTask(t: ProjectTask): void;
}

export function paletteCommands({ ed, run, setPicker }: Ctx, ops: PaletteOps): Command[] {
  const { bindingsRef, commands, loadTasks, runTask } = ops;
  return [
    {
      id: "view.cmdline",
      title: "Open command line (:)",
      run: () => run("find.commands", ":"),
    },
    {
      id: "find.commands",
      title: "Command palette",
      run: (a) => {
        const taskList = loadTasks();
        setPicker({
          title: "Commands",
          initial: a,
          footer: "Enter runs · type : for a Vim command · Esc closes",
          async query(q) {
            // ":" lists ex lines; with two or more characters the commands match too ("Terminal in a tab" runs it).
            const colon = q.startsWith(":");
            if (colon && q.slice(1).trim().length < 2) {
              return exItems(q);
            }
            if (colon) {
              q = q.slice(1);
            }
            const cs = commands.list();
            const byTitle = new Map(cs.map((c) => [c.title, c]));
            // The palette shows the same bindings as the Commands page: a key keymap.json removed stays out.
            const defaults = baseKeymap(settings().keymapPreset);
            // The project's tasks sit among the commands as "Task: name".
            const tasks = new Map((await taskList).map((t) => [`Task: ${t.name}`, t]));
            const titles = [...byTitle.keys(), ...tasks.keys()];
            // Nothing typed: the commands you used last come first.
            const recent = recentCommands().filter((t) => titles.includes(t));
            const ms = q.trim()
              ? await backend.rank(titles, q, LIMIT)
              : // Nothing typed: the last few, or a fixed starter set on a fresh install; typing searches them all.
                (recent.length
                  ? recent
                  : STARTER.map((id) => cs.find((c) => c.id === id)?.title ?? "").filter((t) => titles.includes(t))
                )
                  .slice(0, 8)
                  .map((path) => ({ path, positions: [] }));
            const found = ms.map((m): Item => {
              const t = tasks.get(m.path);
              if (t) {
                return { label: m.path, positions: m.positions ?? [], icon: commandIcon("task.run"), hint: t.cmd };
              }
              const cmd = byTitle.get(m.path)!;
              // The match positions count into the full title; the name is its start, so they still fit.
              return {
                id: cmd.id,
                label: splitTitle(cmd.title).name,
                positions: m.positions ?? [],
                icon: commandIcon(cmd.id),
                binding: paletteKey(cmd.title, cmd.id, bindingsRef.current ?? [], defaults, isMac, isVim()),
              };
            });
            // A line that reads as an ex command ("w", "%s/a/b/") runs as one: first when it looks like one, else last.
            if (!q.trim()) {
              return found;
            }
            if (colon) {
              return isEx(q.trim()) ? [...exItems(`:${q}`), ...found] : [...found, ...exItems(`:${q}`)];
            }
            const ex: Item = { label: `:${q.trim()}`, hint: "ex" };
            return isEx(q.trim()) ? [ex, ...found] : [...found, ex];
          },
          pick: (it) => {
            if (it.label.startsWith(":")) {
              rememberEx(it.label.slice(1));
              return ed.ex(it.label.slice(1));
            }
            const cmd = commands.list().find((x) => x.id === it.id);
            rememberCommand(cmd?.title ?? it.label);
            const t = it.label.startsWith("Task: ") && taskList.then((l) => l.find((x) => `Task: ${x.name}` === it.label));
            if (t) {
              return void t.then((x) => x && runTask(x));
            }
            if (cmd) {
              run(cmd.id);
            }
          },
        });
      },
    },
    {
      id: "keymap.show",
      title: "Show all key bindings (:keymap)",
      run: () => {
        const bs = bindingsRef.current ?? [];
        const title = (id: string) => commands.list().find((c) => c.id === id)?.title ?? id;
        const row = (b: Binding) => `${b.keys}  ${title(b.command)}`;
        setPicker({
          title: "Keys",
          async query(q) {
            const rows = bs.map(row);
            const ms = q.trim() ? await backend.rank(rows, q, LIMIT) : rows.map((path) => ({ path, positions: [] }));
            return ms.map((m) => ({ label: m.path, positions: m.positions ?? [] }));
          },
          pick: (it) => {
            const b = bs.find((x) => row(x) === it.label);
            if (b) {
              run(b.command, b.arg);
            }
          },
        });
      },
    },
  ];
}
