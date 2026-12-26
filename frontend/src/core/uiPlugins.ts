// UI plugins (internal/uiplugins). A plugin's script never runs in the app's window: it runs in a sandboxed frame inside
// a second sandboxed frame. The outer one is ours and its `frame-src 'none'` stops the plugin from navigating its own
// frame away (which would send data out past its CSP). Both have an opaque origin, so no bindings, no storage of the
// app, and Wails drops native messages from child frames. It talks to the app over one MessagePort.
//
// shortcut: WebRTC and DNS prefetch are not covered by a CSP. The constructors are removed, a determined script could
// get fresh ones from a frame of its own; consent and review of the source are what stands against that.

export interface UIPlugin {
  id: string;
  name: string;
  version: string;
  description: string;
  permissions: string[] | null;
  hash: string;
  js: string;
  css: string;
  error: string;
  allowed: boolean;
  styles: boolean;
}

export interface UIHost {
  // Palette commands of one plugin; replaces what it registered before. Returns their removal.
  commands(cmds: { id: string; title: string; run(): void }[]): () => void;
  read(): { path: string; text: string; selection: string } | null;
  replaceSelection(text: string): void;
  toast(text: string): void;
}

export interface UIStatusItem {
  plugin: string;
  text: string;
  run(): void;
}

let items: readonly UIStatusItem[] = [];
const listeners = new Set<() => void>();
export const uiStatus = {
  get: () => items,
  subscribe(f: () => void) {
    listeners.add(f);
    return () => void listeners.delete(f);
  },
};
const setStatus = (plugin: string, item?: UIStatusItem) => {
  items = [...items.filter((i) => i.plugin !== plugin), ...(item ? [item] : [])];
  listeners.forEach((f) => f());
};

const CSP = `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; frame-src 'none'"><meta http-equiv="x-dns-prefetch-control" content="off">`;

// Runs in the inner frame, before the plugin. It is sent as source text, so it may use nothing from this module.
function bootstrap() {
  addEventListener("message", function init(e: MessageEvent) {
    if (e.source !== parent || !e.ports[0]) {
      return;
    }
    removeEventListener("message", init);
    const port = e.ports[0];
    const { code, theme } = e.data as { code: string; theme: string };
    for (const k of ["RTCPeerConnection", "webkitRTCPeerConnection", "RTCDataChannel", "WebTransport"]) {
      try {
        Object.defineProperty(window, k, { value: undefined, configurable: false });
      } catch {
        // not there in this engine
      }
    }
    const runs = new Map<string, () => unknown>();
    const waits = new Map<number, { ok(v: unknown): void; no(e: Error): void }>();
    let n = 0;
    const post = (m: object) => port.postMessage(m);
    const call = (method: string, arg?: string) =>
      new Promise((ok, no) => {
        waits.set(++n, { ok, no });
        post({ type: "call", n, method, arg });
      });
    port.onmessage = (m: MessageEvent) => {
      const d = m.data as { type: string; id: string; n: number; value: unknown; error?: string };
      if (d.type === "run") {
        void runs.get(d.id)?.();
      } else if (d.type === "reply") {
        const w = waits.get(d.n);
        waits.delete(d.n);
        if (d.error) {
          w?.no(new Error(d.error));
        } else {
          w?.ok(d.value);
        }
      }
    };
    (window as unknown as { ayaz: object }).ayaz = Object.freeze({
      addCommand(id: string, title: string, run: () => unknown) {
        runs.set(id, run);
        post({ type: "command", id, title });
      },
      setStatus: (text: string, command?: string) => post({ type: "status", text, command }),
      toast: (text: string) => post({ type: "toast", text }),
      showPanel: () => post({ type: "panel", open: true }),
      hidePanel: () => post({ type: "panel", open: false }),
      read: () => call("read"),
      replaceSelection: (text: string) => call("replaceSelection", text),
      load: () => call("load"),
      save: (text: string) => call("save", text),
    });
    addEventListener("keydown", (k) => {
      if (k.key === "Escape") {
        post({ type: "panel", open: false });
      }
    });
    const style = document.createElement("style");
    style.textContent = theme;
    document.head.append(style);
    const script = document.createElement("script");
    script.textContent = code;
    document.body.append(script);
  });
}

// Runs in the outer frame: builds the inner one and hands it the port and the code.
function relay(inner: string) {
  addEventListener("message", function init(e: MessageEvent) {
    if (e.source !== parent || !e.ports[0]) {
      return;
    }
    removeEventListener("message", init);
    const f = document.createElement("iframe");
    f.setAttribute("sandbox", "allow-scripts");
    f.srcdoc = inner;
    f.addEventListener("load", () => f.contentWindow?.postMessage(e.data, "*", [e.ports[0]]), { once: true });
    document.body.append(f);
  });
}

const page = (body: string) => `<!doctype html><html><head><meta charset="utf-8">${CSP}</head><body>${body}</body></html>`;
const inner = () => page(`<script>(${bootstrap.toString()})()</script>`);
export const frameDoc = () =>
  page(
    `<style>html,body,iframe{margin:0;padding:0;border:0;width:100%;height:100%;display:block}</style>` +
      `<script>(${relay.toString()})(${JSON.stringify(inner()).replace(/</g, "\\u003c")})</script>`,
  );

// The panel looks like the app: the colours and font the app has right now.
function theme(panel: Element): string {
  const s = getComputedStyle(document.body);
  return `html{color-scheme:${getComputedStyle(document.documentElement).colorScheme};background:${getComputedStyle(panel).backgroundColor}}body{margin:8px;color:${s.color};font:${s.fontSize} ${s.fontFamily}}`;
}

const text = (v: unknown, max: number) => (typeof v === "string" ? v.slice(0, max) : "");
const validCommand = /^[a-z0-9-]{1,40}$/;
const MAX_STORE = 64 << 10;

function start(p: UIPlugin, host: UIHost): () => void {
  const panel = document.createElement("div");
  panel.className = "ui-panel";
  panel.setAttribute("role", "complementary");
  panel.setAttribute("aria-label", `Plugin ${p.name}`);
  panel.hidden = true;
  const head = document.createElement("div");
  head.className = "ui-panel-head";
  head.textContent = p.name;
  const close = document.createElement("button");
  close.type = "button";
  close.textContent = "✕";
  close.setAttribute("aria-label", "Close");
  close.onclick = () => void (panel.hidden = true);
  head.append(close);
  const frame = document.createElement("iframe");
  frame.setAttribute("sandbox", "allow-scripts");
  frame.title = p.name;
  panel.append(head, frame);

  const channel = new MessageChannel();
  const port = channel.port1;
  const has = (right: string) => (p.permissions ?? []).includes(right);
  const commands = new Map<string, string>();
  let drop = () => {};
  const publish = () => {
    drop();
    drop = host.commands([
      { id: p.id, title: `Plugin: ${p.name}: Show panel`, run: () => void (panel.hidden = false) },
      ...[...commands].map(([id, title]) => ({
        id: `${p.id}.${id}`,
        title: `Plugin: ${p.name}: ${title}`,
        run: () => port.postMessage({ type: "run", id }),
      })),
    ]);
  };

  const call = (method: unknown, arg: unknown): unknown => {
    if (method === "load") {
      return localStorage.getItem(`ayaz.ui.${p.id}`);
    }
    if (method === "save") {
      if (typeof arg !== "string" || arg.length > MAX_STORE) {
        throw new Error("save takes a string of at most 64 KB");
      }
      return localStorage.setItem(`ayaz.ui.${p.id}`, arg);
    }
    if (method === "read") {
      if (!has("editor:read")) {
        throw new Error("plugin.json does not ask for editor:read");
      }
      return host.read();
    }
    if (method === "replaceSelection") {
      if (!has("editor:write")) {
        throw new Error("plugin.json does not ask for editor:write");
      }
      if (typeof arg !== "string") {
        throw new Error("replaceSelection takes a string");
      }
      return host.replaceSelection(arg);
    }
    throw new Error("unknown call");
  };

  port.onmessage = (e: MessageEvent) => {
    const d = (e.data ?? {}) as Record<string, unknown>;
    switch (d.type) {
      case "command": {
        const id = text(d.id, 41);
        const title = text(d.title, 80);
        if (validCommand.test(id) && title && (commands.has(id) || commands.size < 30)) {
          commands.set(id, title);
          publish();
        }
        return;
      }
      case "status": {
        const label = text(d.text, 40);
        const command = text(d.command, 40);
        return setStatus(
          p.id,
          label
            ? {
                plugin: p.id,
                text: label,
                run: () => (command ? port.postMessage({ type: "run", id: command }) : void (panel.hidden = false)),
              }
            : undefined,
        );
      }
      case "toast":
        return host.toast(`${p.name}: ${text(d.text, 300)}`);
      case "panel":
        return void (panel.hidden = d.open !== true);
      case "call":
        try {
          return port.postMessage({ type: "reply", n: d.n, value: call(d.method, d.arg) });
        } catch (err) {
          return port.postMessage({ type: "reply", n: d.n, error: err instanceof Error ? err.message : String(err) });
        }
    }
  };

  frame.addEventListener(
    "load",
    () => frame.contentWindow?.postMessage({ code: p.js, theme: theme(panel) }, "*", [channel.port2]),
    {
      once: true,
    },
  );
  frame.srcdoc = frameDoc();
  document.body.append(panel);
  publish();

  return () => {
    port.close();
    drop();
    setStatus(p.id);
    panel.remove();
  };
}

export function uiPlugins(host: UIHost) {
  const running = new Map<string, { hash: string; stop(): void }>();
  const styles = new Map<string, HTMLStyleElement>();
  // A plugin's style sheet must not be able to restyle what asks the user something, so it is off while a dialog is open.
  const isDialogVisible = (el: Element) => {
    if (el.closest("[hidden]")) {
      return false;
    }
    const style = window.getComputedStyle(el);
    return style.display !== "none" && style.visibility !== "hidden";
  };
  const guard = () => {
    // Disable plugin styles first so a plugin cannot hide a dialog from getComputedStyle.
    for (const s of styles.values()) {
      s.disabled = true;
    }
    const off = [...document.querySelectorAll('dialog[open], [role="dialog"], [role="alertdialog"]')].some(isDialogVisible);
    for (const s of styles.values()) {
      s.disabled = off;
    }
  };
  const watch = new MutationObserver(() => {
    if (styles.size) {
      guard();
    }
  });
  watch.observe(document.body, {
    subtree: true,
    childList: true,
    attributes: true,
    attributeFilter: ["open", "role", "hidden", "style", "class"],
  });

  const set = (list: UIPlugin[]) => {
    const wanted = new Map(list.filter((p) => p.allowed && !p.error).map((p) => [p.id, p]));
    for (const [id, r] of running) {
      if (wanted.get(id)?.hash !== r.hash) {
        r.stop();
        running.delete(id);
      }
    }
    for (const [id, p] of wanted) {
      if (running.has(id)) {
        continue;
      }
      const stopFrame = p.js ? start(p, host) : () => {};
      if (p.css) {
        const style = document.createElement("style");
        style.dataset.uiPlugin = id;
        style.textContent = p.css;
        document.head.append(style);
        styles.set(id, style);
      }
      running.set(id, {
        hash: p.hash,
        stop() {
          stopFrame();
          styles.get(id)?.remove();
          styles.delete(id);
        },
      });
    }
    guard();
  };

  return {
    set,
    stop() {
      set([]);
      watch.disconnect();
    },
  };
}
