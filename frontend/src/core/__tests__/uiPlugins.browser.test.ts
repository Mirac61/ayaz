// The sandbox is the security boundary of UI plugins, so it is checked in a real engine.
import { afterEach, expect, test, vi } from "vitest";
import { uiPlugins, uiStatus, type UIHost, type UIPlugin } from "../uiPlugins";

const plugin = (js: string, more: Partial<UIPlugin> = {}): UIPlugin => ({
  id: "demo",
  name: "Demo",
  version: "1",
  description: "",
  permissions: [],
  hash: "h",
  js,
  css: "",
  error: "",
  allowed: true,
  styles: false,
  ...more,
});

let stop = () => {};
afterEach(() => stop());

function run(p: UIPlugin) {
  const toasts: string[] = [];
  const host: UIHost = {
    commands: vi.fn(() => () => {}),
    read: () => ({ path: "a.txt", text: "secret", selection: "" }),
    replaceSelection: vi.fn(),
    toast: (t) => void toasts.push(t),
  };
  const ui = uiPlugins(host);
  stop = ui.stop;
  ui.set([p]);
  return { toasts, host, ui };
}

// Every way out reports itself with a toast; "done" comes last, after the attempts had time to happen.
const escapes = `
(async () => {
  const say = (t) => ayaz.toast(t);
  const blocked = [];
  addEventListener("securitypolicyviolation", (e) => blocked.push(e.effectiveDirective));
  try { parent.parent.document.body; say("LEAK parent"); } catch {}
  try { top.location.href; say("LEAK top"); } catch {}
  try { localStorage.getItem("x"); say("LEAK storage"); } catch {}
  try { await fetch("${location.origin}/"); say("LEAK fetch"); } catch {}
  const img = new Image();
  img.src = "${location.origin}/favicon.ico?x=1";
  if (window.open("${location.origin}/")) say("LEAK open");
  if (window.RTCPeerConnection) say("LEAK webrtc");
  try { await ayaz.read(); say("LEAK read"); } catch {}
  try { await ayaz.replaceSelection("x"); say("LEAK write"); } catch {}
  setTimeout(() => {
    for (const d of ["connect-src", "img-src"]) if (!blocked.includes(d)) say("LEAK " + d);
    say("done");
  }, 500);
})();`;

test("a plugin cannot reach the app, the network or the editor without the right", async () => {
  const { toasts, host } = run(plugin(escapes));
  await vi.waitFor(() => expect(toasts).toContain("Demo: done"), { timeout: 5000 });
  expect(toasts.filter((t) => t.includes("LEAK"))).toEqual([]);
  expect(host.replaceSelection).not.toHaveBeenCalled();
});

test.each([
  `location.href = "${location.origin}/?leak"`,
  `parent.location = "${location.origin}/?leak"; 0`,
  `location.href = "data:text/html,<p>gone</p>"`,
])("a plugin cannot navigate its frame away: %s", async (away) => {
  // After a blocked navigation the script is still there to answer.
  const { toasts } = run(plugin(`try { ${away} } catch {} setTimeout(() => ayaz.toast("still here"), 800);`));
  await vi.waitFor(() => expect(toasts).toContain("Demo: still here"), { timeout: 5000 });
});

test("rights, commands, status and removal", async () => {
  const { toasts, host, ui } = run(
    plugin(
      `ayaz.addCommand("go", "Go", () => {}); ayaz.setStatus("ok", "go");
       ayaz.read().then((f) => ayaz.toast(f.text));`,
      { permissions: ["editor:read"], css: ".x{color:red}" },
    ),
  );
  await vi.waitFor(() => expect(toasts).toContain("Demo: secret"), { timeout: 5000 });
  expect(vi.mocked(host.commands).mock.lastCall?.[0].map((c) => c.id)).toEqual(["demo", "demo.go"]);
  expect(uiStatus.get().map((i) => i.text)).toEqual(["ok"]);

  const style = () => document.querySelector<HTMLStyleElement>("style[data-ui-plugin]");
  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "dialog");
  await vi.waitFor(() => expect(style()?.disabled).toBe(true));
  dialog.remove();
  await vi.waitFor(() => expect(style()?.disabled).toBe(false));

  ui.set([]);
  expect(style()).toBeNull();
  expect(document.querySelector(".ui-panel")).toBeNull();
  expect(uiStatus.get()).toEqual([]);
});

test("plugin css cannot hide a dialog from the guard", async () => {
  run(plugin("", { css: '[role="dialog"] { display: none !important; }' }));
  const style = () => document.querySelector<HTMLStyleElement>("style[data-ui-plugin]");
  expect(style()?.disabled).toBe(false);

  const dialog = document.body.appendChild(document.createElement("div"));
  dialog.setAttribute("role", "dialog");
  await vi.waitFor(() => expect(style()?.disabled).toBe(true));

  dialog.remove();
  await vi.waitFor(() => expect(style()?.disabled).toBe(false));
});
