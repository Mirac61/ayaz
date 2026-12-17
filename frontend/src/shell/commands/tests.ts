// Test commands: the test at the cursor, the file or everything runs in a terminal split; what it reports goes to TestResults.
import type { Command } from "../../core/commands";
import { settings } from "../../core/settings";
import { testResults, type TestResults } from "../../core/testResults";
import { adapterFor, NOT_BUILT, testCommand, usesBuiltin, type Scope, type TestAt, type TestResult } from "../../core/tests";
import { testAt, testsIn } from "../../editor/tests";
import type { ProblemBase } from "../../core/tasks";
import type { Ctx } from "./context";

// The active workspace file, its view and the test at its cursor (if any); null outside the folder or in a head:// view.
export function cursorTest(c: Ctx) {
  const path = c.ed.activePath();
  const view = c.ed.activeView();
  return path && view ? { path, view, name: testAt(view.state, path, view.state.selection.main.head)?.name } : null;
}

const SCOPES: [Scope, string][] = [
  ["nearest", "the test at the cursor"],
  ["file", "the tests of this file"],
  ["all", "all tests"],
];

export function testCommands(c: Ctx, results: TestResults = testResults, templates = () => settings().tests): Command[] {
  // The built command, not the scope: <Space>rt repeats the same test from any file.
  let last: (() => void) | null = null;
  let runs = 0;
  const owner = new Map<string, number>(); // the run whose output a path's results show

  const start = (scope: Scope) => {
    const at = cursorTest(c);
    const adapter = at && adapterFor(at.path);
    if (!at || !adapter) {
      return c.fail("No test runner for this file type");
    }
    const { path, view } = at;
    let name: string | undefined;
    const declared = testsIn(view.state, path).map((t) => t.name);
    const names = scope === "file" ? declared : undefined;
    if (scope === "nearest") {
      name = at.name;
      if (!name) {
        return c.fail("No test at the cursor");
      }
    }
    const template = templates()[adapter.id];
    const launch = (found: Partial<TestAt>) => {
      let cmd: string;
      try {
        cmd = testCommand(adapter, scope, { file: path, name, names, ...found }, template);
      } catch (e) {
        c.fail((e as Error).message);
        return null;
      }
      const label = scope === "nearest" ? `Test ${name}` : scope === "file" ? `Test ${path}` : "Test all";
      // A Go test that fails at runtime prints `p_test.go:12`, not its folder; a JavaScript runner prints its paths
      // from the package folder it was started in. The quickfix list needs the workspace-relative path.
      const slash = path.lastIndexOf("/");
      // `go test -C <module>` prints the paths of a broken build relative to the module, so that folder comes first.
      const modDir = found.modDir ?? "";
      const problemBase: ProblemBase =
        adapter.id === "js"
          ? { cwd: found.pkgDir ?? "" }
          : adapter.id === "go"
            ? {
                ...(modDir ? { mod: modDir } : {}),
                ...(scope !== "all" && slash >= 0 ? { bare: path.slice(0, slash) } : {}),
              }
            : {};
      const run = () => {
        const id = ++runs;
        owner.set(path, id);
        // shortcut: keeps what scrolled out between callbacks, but the terminal's live callback is debounced, so output that
        // streams past its 10_000 lines without a pause loses its start; upgrade: throttle onLiveOutput in terminal.ts
        const seen = new Map<string, TestResult>();
        // seen while live: later packages can push the line out of the terminal before the run ends
        let notBuilt = false;
        c.task(
          { name: label, cmd },
          {
            // <Space>rl starts over: its own owner id and nothing left from this run
            replay: run,
            problemBase,
            onText: (text, done) => {
              if (owner.get(path) !== id) {
                return; // a newer run of this file took over
              }
              for (const r of adapter.parse(text)) {
                if (r.status === "fail" || seen.get(r.name)?.status !== "fail") {
                  seen.set(r.name, r);
                }
              }
              // shortcut: everything ran, so keep only the tests this file declares; a same-named test elsewhere still lands here
              const own = scope === "all" ? [...seen.values()].filter((r) => declared.includes(r.name)) : [...seen.values()];
              results.set(path, own, Date.now());
              const found = adapter.problem?.(text);
              notBuilt ||= found === NOT_BUILT;
              if (done) {
                const problem = notBuilt ? NOT_BUILT : found;
                if (problem) {
                  c.fail(problem);
                }
              }
            },
          },
        );
      };
      last = run;
      run();
      return run;
    };
    // A user template needs no detection; the built-in command needs the project to say which runner it has.
    if (adapter.detect && usesBuiltin(scope, template)) {
      let queued = 0;
      const prev = last;
      const pending = () => {
        queued++;
      };
      last = pending;
      void adapter.detect(path, c.files).then((found) => {
        const run = launch(found);
        if (!run) {
          if (last === pending) {
            last = prev;
          }
          return;
        }
        for (let i = 0; i < queued; i++) {
          run();
        }
      });
    } else {
      launch({});
    }
  };

  return [
    ...SCOPES.map(([scope, what]): Command => ({ id: `test.${scope}`, title: `Test: run ${what}`, run: () => start(scope) })),
    {
      id: "test.last",
      title: "Test: run the last test again",
      run: () => (last ? last() : c.fail("No test run yet: <Space>rn")),
    },
  ];
}
