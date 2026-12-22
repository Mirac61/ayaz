import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import { backend, type CatalogPack } from "../../core/backend";
import { PluginList } from "../PluginList";

const offer = (id: string, sha256: string): CatalogPack => ({
  id,
  name: id,
  version: "1.0.0",
  author: "a",
  description: `${id} text`,
  kind: "plugins",
  file: { url: "u", sha256, size: 1 },
  preview: null,
});

let cleanup = () => {};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(PluginList));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

const catalogue = (plugins: CatalogPack[]) => ({ version: 1, themes: [], icons: [], languages: [], plugins });

const button = (host: HTMLElement, label: string) =>
  vi.waitFor(() => {
    const el = [...host.querySelectorAll("button")].find((b) => (b.getAttribute("aria-label") ?? b.textContent) === label);
    expect(el, label).toBeTruthy();
    return el!;
  });
const labels = (host: HTMLElement) => [...host.querySelectorAll("li button")].map((b) => b.getAttribute("aria-label"));

test("install asks first, says what a plugin may do and lists it afterwards", async () => {
  let have: Record<string, string> = {};
  vi.spyOn(backend, "plugins").mockImplementation(async () => Object.keys(have));
  vi.spyOn(backend, "pluginSums").mockImplementation(async () => have);
  vi.spyOn(backend, "packCatalog").mockResolvedValue(catalogue([offer("wordcount", "new")]));
  const install = vi.spyOn(backend, "installPack").mockImplementation(async () => void (have = { wordcount: "new" }));
  const host = mount();
  await userEvent.click(await button(host, "Install wordcount"));
  expect(host.querySelector("dialog")!.textContent).toContain("can replace it. It gets no files and no network");
  expect(host.querySelector("dialog")!.textContent).not.toContain("is replaced");
  await userEvent.keyboard("{Enter}"); // Cancel has the focus
  expect(install).not.toHaveBeenCalled();
  await userEvent.click(await button(host, "Install wordcount"));
  await userEvent.click(await button(host, "Install"));
  expect(install).toHaveBeenCalledWith("plugins", "wordcount");
  await vi.waitFor(() => expect(labels(host)).toEqual(["Remove wordcount"]));
  expect(document.activeElement).toBe(await button(host, "Reload"));
});

test("Update is offered only for a file that differs, and says it is replaced", async () => {
  vi.spyOn(backend, "plugins").mockResolvedValue(["same", "other"]);
  vi.spyOn(backend, "pluginSums").mockResolvedValue({ same: "a", other: "old" });
  vi.spyOn(backend, "packCatalog").mockResolvedValue(catalogue([offer("same", "a"), offer("other", "b")]));
  vi.spyOn(backend, "installPack").mockRejectedValue(new Error("the sha256 does not match"));
  const host = mount();
  await userEvent.click(await button(host, "Update other"));
  expect(labels(host)).toEqual(["Update other", "Remove other", "Remove same"]);
  expect(host.querySelector("dialog")!.textContent).toContain("The plugin file you have is replaced");
  await userEvent.click(await button(host, "Update"));
  await vi.waitFor(() =>
    expect(host.querySelector('li [role="alert"]')?.closest("li")!.textContent).toContain("Command “Plugin: other”"),
  );
  expect(host.querySelector('li [role="alert"]')!.textContent).toContain("sha256");
});

test("without the catalogue the installed plugins can still be removed, and Retry reads it again", async () => {
  vi.spyOn(backend, "plugins").mockResolvedValue(["mine"]);
  vi.spyOn(backend, "pluginSums").mockResolvedValue({ mine: "a" });
  vi.spyOn(backend, "packCatalog")
    .mockRejectedValueOnce(new Error("offline"))
    .mockResolvedValue(catalogue([offer("extra", "b")]));
  const remove = vi.spyOn(backend, "removePlugin").mockResolvedValue();
  vi.spyOn(backend, "reloadPlugins").mockRejectedValueOnce(new Error("folder gone"));
  const host = mount();
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')!.textContent).toContain("offline"));
  await userEvent.click(await button(host, "Remove mine"));
  await userEvent.click(await button(host, "Remove"));
  expect(remove).toHaveBeenCalledWith("mine");
  await userEvent.click(await button(host, "Reload"));
  await vi.waitFor(() => expect(host.querySelector('[role="alert"]')!.textContent).toContain("folder gone"));
  await userEvent.click(await button(host, "Retry"));
  await button(host, "Install extra");
  expect(host.querySelector('[role="alert"]')).toBeNull();
});
