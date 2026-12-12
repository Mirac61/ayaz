// The project's tasks: pick one to run in a terminal split, or run the last one again.
import type { Command } from "../../core/commands";
import type { ProjectTask } from "../../core/projectTasks";
import type { Ctx } from "./context";

// Running a task belongs to the Workbench (it opens the split and fills the quickfix list); the commands pick them.
export interface TaskOps {
  loadTasks(): Promise<ProjectTask[]>;
  runTask(t: ProjectTask, expand?: boolean, onText?: (text: string, done: boolean) => void, replay?: () => void): void;
  lastTask: { current: (() => void) | null };
}

export function taskCommands({ fail, setPicker }: Ctx, ops: TaskOps): Command[] {
  const { lastTask, loadTasks, runTask } = ops;
  return [
    {
      id: "task.run",
      title: "Run a task (settings.json, Makefile, Taskfile, .vscode/tasks.json)",
      async run() {
        const tasks = await loadTasks();
        if (!tasks.length) {
          return fail('No tasks yet: add "tasks" to settings.json (Cmd+,) a Makefile, Taskfile.yml or .vscode/tasks.json');
        }
        setPicker({
          title: "Run task",
          query: async (q) =>
            tasks.filter((t) => t.name.toLowerCase().includes(q.toLowerCase())).map((t) => ({ label: t.name, hint: t.cmd })),
          pick: (it) => runTask(tasks.find((t) => t.name === it.label)!),
        });
      },
    },
    {
      id: "task.last",
      title: "Run the last task again",
      run: () => (lastTask.current ? lastTask.current() : fail("No task run yet: <Space>rr")),
    },
  ];
}
