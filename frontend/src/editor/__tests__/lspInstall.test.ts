import { beforeEach, expect, test, vi } from "vitest";

// A stream that records itself; its onclose is what the Go side's "server missing" ends with.
const streams: { onclose?: () => void; closed: boolean }[] = [];
let status: ((s: { lang: string; state: string; command: string }) => void) | undefined;
vi.mock("../../core/backend", () => ({
  backend: {
    stream: () => {
      const s = {
        closed: false,
        readyState: 0,
        binaryType: "",
        send() {},
        close() {
          s.closed = true;
        },
      };
      streams.push(s);
      return s;
    },
    onLspStatus: (_ws: string, fn: typeof status) => {
      status = fn;
      return () => {};
    },
  },
}));

import { installableServers, installCommand, installHint, lspExtension, retryServer } from "../lsp";
import { warnMissing } from "../../shell/lspMissing";
import { loadSettings, parseSettings } from "../../core/settings";
import { setUserServers } from "../../lang/registry";
import { setLanguagePacks } from "../../lang/packs";
import { NATIVE_PACKS } from "../../lang/__tests__/nativePacks";
import { PYTHON_PACK } from "../../lang/__tests__/pythonPack";

setLanguagePacks([PYTHON_PACK, ...NATIVE_PACKS]);

beforeEach(() => {
  streams.length = 0;
  setUserServers({});
});

test("installCommand: only the entries that are one command of a package tool get a button", () => {
  expect(installCommand("gopls")).toEqual({ tool: "go", cmd: "go install golang.org/x/tools/gopls@latest" });
  expect(installCommand("ts")).toEqual({ tool: "npm", cmd: "npm i -g --prefix ~/.local typescript-language-server typescript" });
  expect(installCommand("rust-analyzer")).toEqual({ tool: "rustup", cmd: "rustup component add rust-analyzer" });
  expect(installCommand("roslyn")?.tool).toBe("dotnet");
  // per-platform advice, free text and unknown servers: nothing to run
  for (const s of ["clangd", "marksman", "netcoredbg", "elixir", "terraform", "tinymist", "nope", "constructor", "__proto__"]) {
    expect(installCommand(s)).toBeNull();
  }
  // a command is exactly what the hint says, so the button never runs something the toast does not show
  for (const s of ["gopls", "ts", "html", "yaml", "pyright", "rust-analyzer", "vue", "svelte", "nim", "dockerfile"]) {
    expect(installCommand(s)?.cmd).toBe(installHint(s));
  }
});

// A distro's npm keeps its global folder for root, and the install terminal cannot ask for sudo: EACCES.
test("installHint: npm servers go to ~/.local, except on Windows", () => {
  for (const p of ["darwin", "linux-arch", "linux-debian", "linux-fedora", "linux"] as const) {
    expect(installHint("yaml", p)).toBe("npm i -g --prefix ~/.local yaml-language-server");
  }
  expect(installHint("yaml", "windows")).toBe("npm i -g yaml-language-server");
  expect(installHint("gopls", "linux")).toBe("go install golang.org/x/tools/gopls@latest");
});

test("installHint: pnpm and bun instead of npm, as settings.json says", () => {
  const pnpm = 'env PATH="$HOME/.local/bin:$PATH" pnpm add -g --config.global-bin-dir="$HOME/.local/bin"';
  expect(installHint("pyright", "linux", "pnpm")).toBe(`${pnpm} pyright`);
  // needs a flat node_modules, or the server dies on start
  expect(installHint("yaml", "linux", "pnpm")).toBe(`${pnpm} --config.node-linker=hoisted yaml-language-server`);
  expect(installHint("yaml", "darwin", "bun")).toBe("bun add -g yaml-language-server");
  expect(installHint("yaml", "windows", "pnpm")).toBe("pnpm add -g yaml-language-server");
  expect(installHint("yaml", "windows", "bun")).toBe("bun add -g yaml-language-server");
  expect(installHint("gopls", "linux", "bun")).toBe("go install golang.org/x/tools/gopls@latest");

  expect(parseSettings("{}").packageManager).toBe("npm");
  expect(() => parseSettings('{"packageManager": "yarn"}')).toThrow("packageManager");
  loadSettings('{"packageManager": "pnpm"}');
  // the button checks for pnpm itself, not for "env"
  expect(installCommand("yaml")).toEqual({ tool: "pnpm", cmd: installHint("yaml") });
  loadSettings('{"packageManager": "bun"}');
  expect(installCommand("yaml")).toEqual({ tool: "bun", cmd: "bun add -g yaml-language-server" });
  loadSettings("");
});

test("installCommand: a server settings.json points at another program gets no button", () => {
  setUserServers({ gopls: { command: "/opt/mygopls", extensions: ["go"] } });
  expect(installCommand("gopls")).toBeNull();
  // arguments alone keep it
  setUserServers({ gopls: { command: "gopls -remote=auto", extensions: ["go"] } });
  expect(installCommand("gopls")?.tool).toBe("go");
});

test("retryServer: connects a missing server again, and only one that has a client", () => {
  expect(retryServer("w1", "gopls")).toBe(false);

  lspExtension("w1", "/r", "main.go");
  expect(streams).toHaveLength(1);
  // the server is missing: Go says so and ends the stream, and nothing reconnects on its own
  status?.({ lang: "gopls", state: "missing", command: "gopls" });
  streams[0].onclose?.();
  expect(streams).toHaveLength(1);

  // installed: forgotten as missing, a new stream starts
  expect(retryServer("w1", "gopls")).toBe(true);
  expect(streams).toHaveLength(2);

  // and the usual reconnect after a lost connection works again (it is not "missing" any more)
  vi.useFakeTimers();
  streams[1].onclose?.();
  vi.advanceTimersByTime(1500);
  vi.useRealTimers();
  expect(streams).toHaveLength(3);
});

test("installCommand: every server in the table is either a button or advice, nothing else", () => {
  const button = [
    "gopls",
    "dlv",
    "ts",
    "html",
    "css",
    "json",
    "yaml",
    "roslyn",
    "dockerfile",
    "vue",
    "svelte",
    "nim",
    "prettier",
    "copilot",
  ];
  const all = installableServers();
  expect(all.length).toBeGreaterThan(28);
  // a new entry with a package-tool command has to be listed here on purpose
  expect(all.filter((s) => installCommand(s)).sort()).toEqual(button.sort());
  for (const s of all) {
    const how = installCommand(s);
    if (how) {
      // one plain command: no "or", no prose, starts with its tool
      expect(how.cmd).toMatch(/^[\w.@/:=~ -]+$/);
      expect(how.cmd.startsWith(`${how.tool} `)).toBe(true);
    }
  }
});

test("warnMissing: the Install button runs exactly the table's command; no tool or no command gives text only", async () => {
  const warns: { text: string; action?: { label: string; run(): void } }[] = [];
  const notify = {
    warn: (text: string, _d: number, action?: { label: string; run(): void }) => void warns.push({ text, action }),
  };
  const install = vi.fn();
  const s = { lang: "gopls", command: "gopls" };
  const how = installCommand("gopls");

  warnMissing(notify, s, installHint("gopls"), how, async (t) => t === "go", install);
  await vi.waitFor(() => expect(warns).toHaveLength(1));
  expect(warns[0].action?.label).toBe("Install");
  warns[0].action?.run();
  expect(install).toHaveBeenCalledWith("gopls", "go install golang.org/x/tools/gopls@latest");

  warns.length = 0;
  warnMissing(notify, s, installHint("gopls"), how, async () => false, install);
  await vi.waitFor(() => expect(warns).toHaveLength(1));
  expect(warns[0].action).toBeUndefined();
  expect(warns[0].text).toContain("needs go, which is not in PATH");

  warns.length = 0;
  warnMissing(
    notify,
    { lang: "clangd", command: "clangd" },
    installHint("clangd"),
    installCommand("clangd"),
    async () => true,
    install,
  );
  expect(warns).toHaveLength(1);
  expect(warns[0].action).toBeUndefined();

  // the window went away before the PATH check came back
  warns.length = 0;
  warnMissing(
    notify,
    s,
    installHint("gopls"),
    how,
    async () => true,
    install,
    () => false,
  );
  await new Promise((r) => setTimeout(r, 10));
  expect(warns).toHaveLength(0);
});

test("retryServer: an old stream that is still open is closed and silenced, so only one connection stays", () => {
  lspExtension("w2", "/r", "main.go");
  expect(streams).toHaveLength(1);
  status?.({ lang: "gopls", state: "missing", command: "gopls" });

  // the status event came before the stream's close
  const old = streams[0];
  expect(retryServer("w2", "gopls")).toBe(true);
  expect(old.closed).toBe(true);
  expect(old.onclose).toBeNull();
  expect(streams).toHaveLength(2);

  // a late close of the old stream (if the socket still delivers it) starts nothing
  vi.useFakeTimers();
  old.onclose?.();
  vi.advanceTimersByTime(40_000);
  vi.useRealTimers();
  expect(streams).toHaveLength(2);
});
