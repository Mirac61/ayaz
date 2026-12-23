import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { page, userEvent } from "vitest/browser";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
import "../settingsPage.css";
import { backend, type InstalledLanguage } from "../../core/backend";
import { LanguagePacks } from "../LanguagePacks";

const offer = {
  id: "python",
  name: "Python",
  version: "1.1.0",
  author: "Tester",
  description: "a test pack",
  kind: "languages",
  file: { url: "u", sha256: "s", size: 1 },
  preview: null,
};
const commands = [
  { label: "Language server", command: "pyright-langserver --stdio" },
  { label: "Install formatter (windows)", command: "winget install astral-sh.ruff " + "x".repeat(300) },
  { label: "Install debugger (all)", command: "pip install debugpy" },
];
const pack = (name: string, version: string, problem = ""): InstalledLanguage => ({
  id: "python",
  name,
  version,
  problem,
  languageIds: {},
  extensions: ["py"],
  languageId: "python",
  server: "pyright",
  serverCommand: "pyright-langserver --stdio",
  formatter: "",
  debugger: "",
  tests: "",
  install: {},
});
const have = (version: string): InstalledLanguage[] => [pack("Python", version)];

const installed = vi.fn(async (): Promise<InstalledLanguage[]> => []);
const install = vi.fn(async () => {});
const remove = vi.fn(async () => {});
const hosts: ReturnType<typeof createRoot>[] = [];

beforeEach(() => {
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, themes: [], icons: [], languages: [offer], plugins: [] });
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  installed.mockReset().mockResolvedValue([]);
  install.mockClear();
  remove.mockClear();
  vi.spyOn(backend, "installedLanguages").mockImplementation(installed);
  vi.spyOn(backend, "installLanguagePack").mockImplementation(install);
  vi.spyOn(backend, "removeLanguagePack").mockImplementation(remove);
  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python",
    version: "1.1.0",
    sha256: "shown-sha",
    commands,
  });
});

afterEach(() => {
  hosts.splice(0).forEach((r) => r.unmount());
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const mount = () => {
  const root = createRoot(document.body.appendChild(document.createElement("div")));
  hosts.push(root);
  root.render(createElement(LanguagePacks));
};
const dialog = () => document.querySelector<HTMLDialogElement>("dialog[open]");
const button = (name: string, root: ParentNode = document) =>
  vi.waitFor(() => {
    const b = Array.from(root.querySelectorAll("button")).find((el) => el.textContent === name);
    expect(b, `button ${name}`).toBeTruthy();
    return b!;
  });
const open = async (name: string) => {
  await userEvent.click(await button(name));
  return vi.waitFor(() => {
    expect(dialog()).not.toBeNull();
    return dialog()!;
  });
};

test("the dialog shows every command; Cancel and Esc install nothing", async () => {
  mount();
  const shown = await open("Install");
  for (const c of commands) {
    expect(shown.textContent).toContain(c.label);
    expect(shown.textContent).toContain(c.command);
  }
  expect(shown.scrollWidth).toBeLessThanOrEqual(shown.clientWidth);
  // The focused Cancel must not scroll the title away.
  expect(shown.scrollTop).toBe(0);
  const title = shown.querySelector("h2")!.getBoundingClientRect();
  expect(title.top).toBeGreaterThanOrEqual(shown.getBoundingClientRect().top);
  expect(document.activeElement?.textContent).toBe("Cancel");
  await userEvent.click(await button("Cancel", shown));
  await vi.waitFor(() => expect(dialog()).toBeNull());

  await open("Install");
  await userEvent.keyboard("{Escape}");
  await vi.waitFor(() => expect(dialog()).toBeNull());
  expect(install).not.toHaveBeenCalled();
});

const note = () => document.querySelector('[role="alert"]')?.textContent ?? "";

test("a refused preview says why and leaves the button usable", async () => {
  vi.spyOn(backend, "previewLanguagePack").mockRejectedValue(new Error("sha256 does not match"));
  mount();
  const b = await button("Install");
  await userEvent.click(b);
  await vi.waitFor(() => expect(note()).toContain("sha256 does not match"));
  expect(dialog()).toBeNull();
  await vi.waitFor(() => expect(b.disabled).toBe(false));
  expect(install).not.toHaveBeenCalled();
});

test("a failed install says why", async () => {
  install.mockRejectedValueOnce(new Error("disk full"));
  mount();
  await userEvent.click(await button("Install", await open("Install")));
  await vi.waitFor(() => expect(note()).toContain("disk full"));
  await vi.waitFor(async () => expect((await button("Install")).disabled).toBe(false));
});

test("offline, an installed pack stays removable and Retry reads the catalogue again", async () => {
  const read = vi.spyOn(backend, "packCatalog").mockRejectedValueOnce(new Error("offline"));
  installed.mockResolvedValue(have("1.1.0"));
  mount();
  await vi.waitFor(() => expect(note()).toContain("offline"));
  await button("Remove");
  await userEvent.click(await button("Retry"));
  await vi.waitFor(() => expect(note()).toBe(""));
  expect(read).toHaveBeenCalledTimes(2);
});

test("a broken installed pack shows its problem and offers Update and Remove", async () => {
  installed.mockResolvedValue([pack("", "", "unknown field")]);
  mount();
  await button("Update");
  await button("Remove");
  expect(document.querySelector("[data-language]")?.textContent).toContain("unknown field");
});

test("a long name leaves the commands visible", async () => {
  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python ".repeat(400),
    version: "1.1.0",
    sha256: "shown-sha",
    commands,
  });
  mount();
  const shown = await open("Install");
  expect(shown.querySelector("dl")!.clientHeight).toBeGreaterThanOrEqual(150);
});

test("in the default window all eight Python commands show without scrolling", async () => {
  await page.viewport(1200, 800);
  vi.spyOn(backend, "previewLanguagePack").mockResolvedValue({
    id: "python",
    name: "Python",
    version: "1.1.0",
    sha256: "shown-sha",
    commands: Array.from({ length: 8 }, (_, i) => ({ label: `Command ${i}`, command: "pip install debugpy" })),
  });
  mount();
  const list = (await open("Install")).querySelector("dl")!;
  expect(list.scrollHeight).toBeLessThanOrEqual(list.clientHeight);
});

test("confirming installs the shown file", async () => {
  mount();
  const shown = await open("Install");
  installed.mockResolvedValue(have("1.1.0"));
  await userEvent.click(await button("Install", shown));
  await vi.waitFor(() => expect(install).toHaveBeenCalledWith("python", "shown-sha"));
  await button("Remove");
  expect(document.querySelector("[data-language]")?.textContent).toContain("Installed v1.1.0");
});

test("an older version offers Update through the same dialog, and Remove asks first", async () => {
  installed.mockResolvedValue(have("1.0.0"));
  mount();
  const update = await open("Update");
  expect(update.textContent).toContain(commands[0].command);
  expect(update.querySelector("h2")?.textContent).toBe("Update Python 1.1.0?");
  await userEvent.click(await button("Cancel", update));

  const ask = await open("Remove");
  expect(remove).not.toHaveBeenCalled();
  installed.mockResolvedValue([]);
  await userEvent.click(await button("Remove", ask));
  await vi.waitFor(() => expect(remove).toHaveBeenCalledWith("python"));
  await button("Install");
});
