import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import "../theme/tokens.css";
import "./shell.css";
import "./settingsPage.css";
import "./themeGallery.css";
import "./packCatalog.css";
import { backend, type CatalogPack, type PackProgress } from "../core/backend";
import { PackCatalog } from "./PackCatalog";

afterEach(() => {
  vi.restoreAllMocks();
  document.body.replaceChildren();
});

const theme = (id: string, version = "1.0.0"): CatalogPack => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  version,
  author: "Mirac61",
  description: "a theme",
  kind: "themes",
  file: { url: `https://example.test/themes/${id}/theme.json`, sha256: "abc", size: 800 },
  preview: { url: `https://example.test/themes/${id}/preview.png`, sha256: "def", size: 1500 },
});

const icon = (id: string): CatalogPack => ({
  id,
  name: id[0].toUpperCase() + id.slice(1),
  version: "2.0.0",
  author: "Mirac61",
  description: "an icon pack",
  kind: "icons",
  file: { url: `https://example.test/icons/${id}/icons.json`, sha256: "abc", size: 10500 },
  preview: null,
});

const themePack = (id: string, version = "1.0.0") => ({
  id,
  name: id,
  version,
  author: "Mirac61",
  description: "",
  problem: "",
  json: "{}",
});

function render(
  catalog: { themes: CatalogPack[]; icons: CatalogPack[] },
  extra: {
    themes?: ReturnType<typeof themePack>[];
    selected?: string;
    onSelect?: (row: CatalogPack) => void;
    onInstalled?: (kind: "themes" | "icons") => void;
    onRemoved?: (id: string) => void;
  } = {},
) {
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, ...catalog });
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const props = {
    themes: extra.themes ?? [],
    icons: [],
    selected: extra.selected ?? "",
    onSelect: extra.onSelect ?? vi.fn(),
    onInstalled: extra.onInstalled ?? vi.fn(),
    onRemoved: extra.onRemoved ?? vi.fn(),
  };
  root.render(createElement(PackCatalog, props));
  return { host, root, ...props };
}

const rows = (host: HTMLElement) => [...host.querySelectorAll<HTMLElement>(".pc-row")];
const rowNamed = async (host: HTMLElement, name: string): Promise<HTMLElement> =>
  vi.waitFor(() => {
    const el = rows(host).find((c) => c.textContent?.includes(name));
    expect(el, `row ${name}`).toBeDefined();
    return el!;
  });

test("lists both kinds of the catalogue and marks what is installed", async () => {
  const { host } = render(
    { themes: [theme("nord"), theme("dracula")], icons: [icon("devicons")] },
    { themes: [themePack("nord")] },
  );

  const nord = await rowNamed(host, "Nord");
  expect(nord.textContent).toContain("Installed");
  expect(nord.querySelector(".pc-install")).toBeNull();

  const dracula = await rowNamed(host, "Dracula");
  expect(dracula.querySelector(".pc-install")).not.toBeNull();
  expect(dracula.getAttribute("data-state")).toBe("install");

  // The kind chips switch the list, so both kinds are reachable from one page.
  const iconsTab = [...host.querySelectorAll<HTMLButtonElement>(".pc-kind")].find((b) => b.textContent?.includes("Icons"))!;
  iconsTab.click();
  const devicons = await rowNamed(host, "Devicons");
  expect(devicons.querySelector(".pc-install")).not.toBeNull();
  expect(rows(host)).toHaveLength(1);
});

test("a click on a row hands the pack to the preview", async () => {
  const onSelect = vi.fn();
  const { host } = render({ themes: [theme("nord")], icons: [] }, { onSelect });
  const nord = await rowNamed(host, "Nord");
  nord.click();
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "nord", kind: "themes" }));

  // Enter does the same, so the list works without a mouse.
  onSelect.mockClear();
  nord.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));
  expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ id: "nord" }));
});

test("marks the selected row", async () => {
  const { host } = render({ themes: [theme("nord"), theme("dracula")], icons: [] }, { selected: "dracula" });
  const dracula = await rowNamed(host, "Dracula");
  expect(dracula.getAttribute("aria-selected")).toBe("true");
});

test("offers an update when the installed version is older", async () => {
  const { host } = render({ themes: [theme("nord", "1.1.0")], icons: [] }, { themes: [themePack("nord", "1.0.0")] });
  const nord = await rowNamed(host, "Nord");
  expect(nord.getAttribute("data-state")).toBe("update");
  expect(nord.querySelector(".pc-install")?.getAttribute("aria-label")).toContain("Update");
});

test("installs a pack and shows the download progress", async () => {
  let report: ((p: PackProgress) => void) | null = null;
  vi.spyOn(backend, "onPackProgress").mockImplementation((fn) => {
    report = fn;
    return () => {};
  });
  let finish: () => void = () => {};
  vi.spyOn(backend, "installPack").mockImplementation(
    () =>
      new Promise<void>((resolve) => {
        finish = resolve;
      }),
  );
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, themes: [theme("nord")], icons: [] });
  const onInstalled = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(PackCatalog, {
      themes: [],
      icons: [],
      selected: "",
      onSelect: vi.fn(),
      onInstalled,
      onRemoved: vi.fn(),
    }),
  );

  const nord = await rowNamed(host, "Nord");
  nord.querySelector<HTMLButtonElement>(".pc-install")!.click();

  await vi.waitFor(() => {
    expect(backend.installPack).toHaveBeenCalledWith("themes", "nord");
    expect(report, "a progress subscription").not.toBeNull();
  });
  report!({ kind: "themes", id: "nord", written: 400, total: 800 });

  await vi.waitFor(() => {
    const bar = host.querySelector<HTMLElement>(".pc-progress");
    expect(bar).not.toBeNull();
    expect(bar!.getAttribute("aria-valuenow")).toBe("50");
    expect(bar!.textContent).toContain("50%");
  });

  finish();
  await vi.waitFor(() => expect(onInstalled).toHaveBeenCalledWith("themes"));
});

test("a failed install says why and keeps the button", async () => {
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, themes: [theme("nord")], icons: [] });
  vi.spyOn(backend, "installPack").mockRejectedValue(new Error("the sha256 does not match the catalogue"));
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(PackCatalog, {
      themes: [],
      icons: [],
      selected: "",
      onSelect: vi.fn(),
      onInstalled: vi.fn(),
      onRemoved: vi.fn(),
    }),
  );

  const nord = await rowNamed(host, "Nord");
  nord.querySelector<HTMLButtonElement>(".pc-install")!.click();

  await vi.waitFor(() => {
    expect(nord.querySelector(".tg-problem")?.textContent).toContain("sha256");
    expect(nord.querySelector<HTMLButtonElement>(".pc-install")!.disabled).toBe(false);
  });
});

test("removes an installed pack through the backend", async () => {
  vi.spyOn(backend, "removeThemePack").mockResolvedValue();
  const onInstalled = vi.fn();
  const onRemoved = vi.fn();
  const { host } = render({ themes: [theme("nord")], icons: [] }, { themes: [themePack("nord")], onInstalled, onRemoved });

  const nord = await rowNamed(host, "Nord");
  nord.querySelector<HTMLButtonElement>(".pc-remove")!.click();

  await vi.waitFor(() => {
    expect(backend.removeThemePack).toHaveBeenCalledWith("nord");
    expect(onRemoved).toHaveBeenCalledWith("nord");
    expect(onInstalled).toHaveBeenCalledWith("themes");
  });
});

test("a catalogue that cannot be read says so and offers a retry", async () => {
  const read = vi
    .spyOn(backend, "packCatalog")
    .mockRejectedValueOnce(new Error("network is unreachable"))
    .mockResolvedValue({ version: 1, themes: [theme("nord")], icons: [] });
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(PackCatalog, {
      themes: [],
      icons: [],
      selected: "",
      onSelect: vi.fn(),
      onInstalled: vi.fn(),
      onRemoved: vi.fn(),
    }),
  );

  await vi.waitFor(() => expect(host.querySelector(".pc-error")?.textContent).toContain("network is unreachable"));
  host.querySelector<HTMLButtonElement>(".pc-error button")!.click();
  await rowNamed(host, "Nord");
  expect(read).toHaveBeenCalledTimes(2);
  expect(host.querySelector(".pc-error")).toBeNull();
});

test("a search narrows the list", async () => {
  const { host } = render({ themes: [theme("nord"), theme("dracula")], icons: [] });
  await rowNamed(host, "Nord");
  const search = host.querySelector<HTMLInputElement>(".pc-search input")!;
  // A controlled input only hears about a value when the native setter is used, not through `input.value =`.
  const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!;
  setValue.call(search, "drac");
  search.dispatchEvent(new Event("input", { bubbles: true }));
  await vi.waitFor(() => {
    expect(rows(host)).toHaveLength(1);
    expect(rows(host)[0].textContent).toContain("Dracula");
  });
});
