import { afterEach, expect, test, vi } from "vitest";
import type { ViewContext } from "../core/viewers";
import { mountBrowser } from "./browser";
import "../theme/tokens.css";
import "./browser.css";

afterEach(() => {
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount(url = "localhost:3000/") {
  const onNavigate = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const handle = mountBrowser(host, { url, onStatus: () => {}, onNavigate } satisfies ViewContext);
  return { host, handle, onNavigate };
}

test("another address in the bar loads that page and tells the tab about it", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(""))),
  );
  const { host, onNavigate } = mount();
  const input = host.querySelector<HTMLInputElement>(".browser-field input")!;
  const frame = host.querySelector<HTMLIFrameElement>("iframe")!;

  await vi.waitFor(() => expect(frame.src).toBe("http://localhost:3000/"));
  expect(onNavigate).not.toHaveBeenCalled(); // the tab already knows the address it was opened with

  input.value = "localhost:8000/";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(frame.src).toBe("http://localhost:8000/"));
  expect(onNavigate).toHaveBeenCalledWith("localhost:8000/");
});

test("an address outside localhost leaves the tab where it was", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(""))),
  );
  const { host, handle } = mount();
  const input = host.querySelector<HTMLInputElement>(".browser-field input")!;

  await vi.waitFor(() => expect(handle.status()).toBe("http://localhost:3000/"));

  input.value = "example.com";
  input.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true }));

  await vi.waitFor(() => expect(handle.status()).toBe("only local addresses"));
});
