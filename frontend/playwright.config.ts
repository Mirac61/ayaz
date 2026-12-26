import { defineConfig } from "@playwright/test";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

// The server gets a fresh copy of testdata/e2e-ws, so tests can write to it. Workers load this file too, only the main process copies.
// The copy is committed in a repository one level up: the git gutter has a HEAD, and the tree no .git folder.
// One folder per checkout: the wipe below runs before the port check, so another worktree's start would empty a running suite.
const own = createHash("sha1").update(process.cwd()).digest("hex").slice(0, 8);
const repo = join(tmpdir(), `ayaz-e2e-${own}`);
export const e2eWorkspace = join(repo, "ayaz-e2e-ws");
export const e2eConfig = join(tmpdir(), `ayaz-e2e-config-${own}`); // settings.json (only "onboarded") and keymap.json
export const e2eCache = join(tmpdir(), `ayaz-e2e-cache-${own}`); // swaps (hot exit), not the user's
if (!process.env.TEST_WORKER_INDEX) {
  rmSync(repo, { recursive: true, force: true });
  rmSync(e2eConfig, { recursive: true, force: true });
  rmSync(e2eCache, { recursive: true, force: true });
  cpSync("../testdata/e2e-ws", e2eWorkspace, { recursive: true });
  // the first-start page covers the window until settings.json says it was answered; config.spec tests that page itself
  mkdirSync(e2eConfig, { recursive: true });
  writeFileSync(join(e2eConfig, "settings.json"), '{"onboarded": true}');
  const git = (...args: string[]) => execFileSync("git", ["-C", repo, ...args]);
  git("init", "-q", "-b", "main");
  git("add", ".");
  git("-c", "user.name=e2e", "-c", "user.email=e2e@ayaz", "commit", "-q", "-m", "e2e");
}

const e2eToken = process.env.AYAZ_SERVER_TOKEN || "e2e-server-token";

// E2E against the Wails server build (no native window), in WebKit. Build it first: `task build:server`.
export default defineConfig({
  testDir: "e2e",
  // pdf.spec and terminal.spec each timed out once under load and never again in 7 runs (3 with all cores busy);
  // a retry shows such a run as "flaky" instead of failing the gate.
  retries: 1,
  // CI: the default "dot" reporter showed nothing for 10 minutes before the job was cancelled; "list" names the test that hangs.
  reporter: process.env.CI ? "list" : "line",
  globalTimeout: process.env.CI ? 15 * 60_000 : 0,
  // The tests share one server: after the first failures the rest fail too, each for 30 s plus a retry. Stop early.
  maxFailures: process.env.CI ? 3 : 0,
  use: {
    browserName: "webkit",
    baseURL: "http://127.0.0.1:34115",
    storageState: {
      cookies: [
        {
          name: "ayaz_token_34115",
          value: e2eToken,
          domain: "127.0.0.1",
          path: "/",
          expires: -1,
          httpOnly: true,
          secure: false,
          sameSite: "Strict",
        },
      ],
      origins: [],
    },
  },
  // A saved config reaches every page of the shared server, so config.spec runs alone, after the rest.
  // swap.spec too: its unsaved files are offered back in every page that opens the folder meanwhile.
  projects: [
    { name: "main", testIgnore: /(config|settings|swap|debug|merge)\.spec/ },
    { name: "config", testMatch: /config\.spec/, dependencies: ["main"] },
    // writes settings.json too
    { name: "settings", testMatch: /settings\.spec/, dependencies: ["config"] },
    { name: "swap", testMatch: /swap\.spec/, dependencies: ["settings"] },
    // Opt-in (AYAZ_DEBUG_E2E=1), and it adds a folder to the workspace, so it goes last.
    { name: "debug", testMatch: /debug\.spec/, dependencies: ["swap"] },
    // Leaves the repository mid-merge while it runs, so nothing else runs beside it.
    { name: "merge", testMatch: /merge\.spec/, dependencies: ["debug"] },
  ],
  webServer: {
    command: `../bin/ayaz-server --workspace ${e2eWorkspace}`,
    url: `http://127.0.0.1:34115/?token=${e2eToken}`,
    env: {
      WAILS_SERVER_HOST: "127.0.0.1",
      WAILS_SERVER_PORT: "34115",
      AYAZ_SERVER_TOKEN: e2eToken,
      AYAZ_CONFIG_DIR: e2eConfig,
      AYAZ_CACHE_DIR: e2eCache,
    },
    reuseExistingServer: false,
  },
});
