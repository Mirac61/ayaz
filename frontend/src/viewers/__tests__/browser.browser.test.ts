import { afterEach, expect, test, vi } from "vitest";
import type { ViewContext } from "../../core/viewers";
import { mountBrowser } from "../browser";
import "../../theme/tokens.css";
import "../browser.css";

const mounted: { dispose(): void }[] = [];
afterEach(() => {
  for (const handle of mounted.splice(0)) {
    handle.dispose(); // a waiting viewer keeps retrying; leave none behind
  }
  vi.unstubAllGlobals();
  document.body.replaceChildren();
});

function mount(url = "localhost:3000/", openURL?: (u: string) => void) {
  const onNavigate = vi.fn();
  const host = document.createElement("div");
  document.body.append(host);
  const handle = mountBrowser(host, { url, onStatus: () => {}, onNavigate, openURL } satisfies ViewContext);
  mounted.push(handle);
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

test("an https address keeps its scheme, so the tab does not fall back to http", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(""))),
  );
  const { host, onNavigate } = mount("https://localhost:5173");
  const frame = host.querySelector<HTMLIFrameElement>("iframe")!;

  await vi.waitFor(() => expect(frame.src).toBe("https://localhost:5173/"));
  expect(onNavigate).not.toHaveBeenCalled(); // the tab was opened with exactly this address
});

test("a dead port is retried alone instead of rescanning every dev port", async () => {
  const fetchMock = vi.fn((_url: string) => Promise.reject(new Error("refused")));
  vi.stubGlobal("fetch", fetchMock);
  const { host, handle } = mount("localhost:3999/");

  await vi.waitFor(() => expect(handle.status()).toBe("waiting for the server"));
  const surveyed = fetchMock.mock.calls.length; // the address itself plus the nine dev ports
  expect(surveyed).toBe(10);
  expect(host.querySelector(".browser-waiting-title")?.textContent).toBe("No answer from localhost:3999");

  await vi.waitFor(() => expect(fetchMock.mock.calls.length).toBeGreaterThan(surveyed), { timeout: 4000 });
  const retried = fetchMock.mock.calls.slice(surveyed).map(([url]) => String(url));
  expect(retried.every((url) => url === "http://localhost:3999/")).toBe(true);
});

test("an address outside localhost leaves the bar on the page that is still there", async () => {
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
  expect(input.value).toBe("http://localhost:3000/"); // no stale text that Reload would then ignore
});

test("Load anyway sets the frame even when the probe fails", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.reject(new Error("refused"))),
  );
  const { host, handle } = mount("localhost:3999/");
  const frame = host.querySelector<HTMLIFrameElement>("iframe")!;

  await vi.waitFor(() => expect(handle.status()).toBe("waiting for the server"));
  const anyway = host.querySelector<HTMLButtonElement>(".browser-anyway")!;
  expect(anyway.tabIndex).toBe(0); // reachable by keyboard, not mouse-only
  anyway.click();

  expect(frame.src).toBe("http://localhost:3999/");
  expect(handle.status()).toBe("http://localhost:3999/");
});

test("popups stay blocked in the sandbox; logins go through the system browser button", async () => {
  vi.stubGlobal(
    "fetch",
    vi.fn(() => Promise.resolve(new Response(""))),
  );
  const openURL = vi.fn();
  const { host, handle } = mount("localhost:3000/", openURL);
  const sandbox = host.querySelector("iframe")!.getAttribute("sandbox") ?? "";
  expect(sandbox).not.toContain("allow-popups"); // neither popups nor the escape hatch

  const btn = host.querySelector<HTMLButtonElement>('button[title^="Open in the system browser"]')!;
  expect(btn.title).toContain("logins"); // the button tells where a login window works
  await vi.waitFor(() => expect(handle.status()).toBe("http://localhost:3000/"));
  btn.click();
  expect(openURL).toHaveBeenCalledWith("http://localhost:3000/");
});
