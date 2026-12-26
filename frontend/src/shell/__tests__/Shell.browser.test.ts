import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { userEvent } from "vitest/browser";
import { afterEach, expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import { backend } from "../../core/backend";
import { isMac } from "../../core/keymap";
import { MARKET_EVENT } from "../marketWish";
import { SETTINGS_EVENT } from "../pages";
import { Shell } from "../Shell";

let cleanup = () => {};
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

function mount() {
  vi.spyOn(backend, "initialWorkspace").mockResolvedValue(null);
  vi.spyOn(backend, "background").mockResolvedValue("");
  vi.spyOn(backend, "setTitle").mockResolvedValue();
  vi.spyOn(backend, "onConfigChanged").mockReturnValue(() => {});
  vi.spyOn(backend, "onPackProgress").mockReturnValue(() => {});
  vi.spyOn(backend, "packCatalog").mockResolvedValue({ version: 1, themes: [], icons: [], languages: [], plugins: [] });
  vi.spyOn(backend, "themePacks").mockResolvedValue([]);
  vi.spyOn(backend, "iconPacks").mockResolvedValue([]);
  vi.spyOn(backend, "installedLanguages").mockResolvedValue([]);
  vi.spyOn(backend, "plugins").mockResolvedValue([]);
  vi.spyOn(backend, "pluginSums").mockResolvedValue({});
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(Shell));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  return host;
}

const find = (host: HTMLElement, query: string) =>
  vi.waitFor(() => {
    const el = host.querySelector<HTMLElement>(query);
    expect(el, query).not.toBeNull();
    return el!;
  });

test("without a folder the marketplace opens by shortcut, by x and by Get more, and Esc leads back", async () => {
  const host = mount();
  await find(host, ".welcome");
  const keys = [isMac ? "{Meta>}{Shift>}x{/Shift}{/Meta}" : "{Control>}{Shift>}x{/Shift}{/Control}", "x"];
  for (const key of keys) {
    (await find(host, ".welcome")).focus();
    await userEvent.keyboard(key);
    const search = await find(host, ".mk-search");
    await vi.waitFor(() => expect(document.activeElement).toBe(search));
    await userEvent.keyboard("{Escape}");
    await find(host, ".welcome");
  }
  window.dispatchEvent(new Event(MARKET_EVENT));
  await find(host, ".mk-search");
  // the window's chords work on this page too
  const settings = vi.fn();
  window.addEventListener(SETTINGS_EVENT, settings, { once: true });
  await userEvent.keyboard(isMac ? "{Meta>},{/Meta}" : "{Control>},{/Control}");
  expect(settings).toHaveBeenCalled();
});

test("a window the Marketplace menu item opened starts on the marketplace", async () => {
  const was = location.href;
  history.replaceState(null, "", "?new&market");
  try {
    const host = mount();
    await find(host, ".mk-search");
  } finally {
    history.replaceState(null, "", was);
  }
});
