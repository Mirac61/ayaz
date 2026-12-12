// Browser viewer for local pages (dev servers): an address bar over an <iframe>. Tab path: "browser://localhost:3000/x".
// A server that isn't up yet gets a waiting screen that retries and offers the dev servers that do answer.
// shortcut: iframe only, so no devtools, no back/forward (a cross-origin frame hides its history); the tab follows the
// address bar, so a port changed there stays until the tab is closed;
// upgrade to a native WKWebView if pages beyond localhost are ever needed.
import { registerViewer, BROWSER, type ViewContext, type ViewHandle } from "../core/viewers";
import "./browser.css";

const LOCAL = new Set(["localhost", "127.0.0.1", "[::1]"]);
// Ports dev servers use, scanned when the one asked for is silent.
const DEV_PORTS: [port: number, name: string][] = [
  [3000, "Next, Node"],
  [3001, "Node"],
  [4200, "Angular"],
  [4321, "Astro"],
  [5000, "Flask"],
  [5173, "Vite"],
  [8000, "Django, Python"],
  [8080, "Go, Java"],
  [8888, "Jupyter"],
];
const RETRY_MS = 2000;
const PROBE_MS = 1200;

// The URL for what was typed ("3000", "localhost:3000/x", "http://127.0.0.1:8080"), null unless it is a local http(s) address.
export function localUrl(text: string): string | null {
  const t = text.trim();
  if (!t) {
    return null;
  }
  const full = /^https?:\/\//i.test(t) ? t : /^\d+$/.test(t) ? `http://localhost:${t}` : `http://${t}`;
  try {
    const u = new URL(full);
    return LOCAL.has(u.hostname) ? u.href : null;
  } catch {
    return null;
  }
}

// The address as the tab spells it: https keeps its scheme, so reopening the tab does not fall back to http.
export const tabAddress = (url: string) => (url.startsWith("https://") ? url : url.slice(url.indexOf("//") + 2));

// Whether something answers there. no-cors: any HTTP answer counts, the body stays unreadable; only a refused connection fails.
const answers = (url: string) =>
  fetch(url, { mode: "no-cors", cache: "no-store", signal: AbortSignal.timeout(PROBE_MS) }).then(
    () => true,
    () => false,
  );

const el = <T extends HTMLElement = HTMLElement>(tag: string, className: string, props: Partial<T> = {}) =>
  Object.assign(document.createElement(tag), { className }, props) as T;

export function mountBrowser(parent: HTMLElement, ctx: ViewContext): ViewHandle {
  // The box takes the focus, not the iframe: keys in a page never reach the app, so only a click hands the keyboard to the page.
  const box = el<HTMLDivElement>("div", "browser-viewer", { tabIndex: 0 });
  const bar = el("div", "browser-bar");
  // Nerd Font glyphs as CSS content, like the other icon buttons (ui/ui.css).
  const button = (label: string, glyph: string, run: () => void) => {
    const b = el<HTMLButtonElement>("button", "ui-icon", { type: "button", title: label, tabIndex: -1 });
    b.dataset.glyph = glyph;
    b.setAttribute("aria-label", label);
    b.addEventListener("click", run);
    return b;
  };
  const field = el("label", "browser-field");
  field.append(el("span", "browser-lock"));
  const address = el<HTMLInputElement>("input", "", { type: "text", spellcheck: false });
  address.setAttribute("aria-label", "Address");
  field.append(address);
  const progress = el("div", "browser-progress");
  const frame = el<HTMLIFrameElement>("iframe", "", { title: "Browser" });
  // Other ports are other origins, so the page can't reach the app; it keeps its own storage and cookies.
  // Popups stay blocked: a login or OAuth window belongs in the system browser, not in the app's web view.
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-same-origin");
  const waiting = el("div", "browser-waiting");
  waiting.hidden = true;

  const first = localUrl(ctx.url);
  let current = "",
    told = first ? tabAddress(first) : ctx.url, // the address the tab already knows, so it is only told about real moves
    scanned = "", // the dead address whose open ports are already on the waiting screen
    state: "loading" | "up" | "down" | "invalid" = "loading",
    gen = 0,
    timer = 0;
  const show = (s: typeof state) => {
    state = s;
    box.dataset.state = s;
    if (s === "loading") {
      box.dataset.busy = "";
    } else if (s !== "up") {
      delete box.dataset.busy;
    }
    waiting.hidden = s !== "down" && s !== "invalid";
    ctx.onStatus();
  };

  // The waiting screen: what is missing, and the servers that do answer, one click away.
  const drawWaiting = (url: string | null, found: [number, string][]) => {
    const host = url ? new URL(url).host : "";
    const title = el("div", "browser-waiting-title", {
      textContent: url ? `No answer from ${host}` : "Only local addresses work here",
    });
    const hint = el("div", "browser-waiting-hint", {
      textContent: url ? "Start the dev server, this page loads by itself." : "localhost, 127.0.0.1 and [::1]",
    });
    const chips = found.map(([port, name]) => {
      const c = el<HTMLButtonElement>("button", "browser-chip", { type: "button", tabIndex: -1 });
      c.append(el("b", "", { textContent: `:${port}` }), el("span", "", { textContent: name }));
      c.addEventListener("click", () => load(`localhost:${port}`));
      return c;
    });
    // The probe can be wrong (a CSP that forbids the fetch, a page that answers slowly): the page decides itself.
    // Tabbable, unlike the bar's icon buttons: on the waiting screen it is the way forward by keyboard.
    const anyway = el<HTMLButtonElement>("button", "browser-anyway", {
      type: "button",
      textContent: "Load anyway",
    });
    anyway.addEventListener("click", () => url && loadAnyway(url));
    waiting.replaceChildren(
      el("span", "browser-waiting-icon"),
      title,
      hint,
      ...(chips.length ? [el("div", "browser-waiting-label", { textContent: "Running now" }), el("div", "browser-chips")] : []),
      ...(url ? [anyway] : []),
    );
    waiting.querySelector(".browser-chips")?.append(...chips);
  };

  // Points the frame at the address without waiting for the probe; a page that loads shows, a dead one keeps the
  // browser's own error page.
  function loadAnyway(url: string) {
    clearTimeout(timer);
    gen++;
    current = url;
    address.value = url;
    show("up");
    frame.src = url;
  }

  const scan = async (host: string, mine: string) => {
    const hits = await Promise.all(
      DEV_PORTS.map(async ([port, name]) =>
        (await answers(`http://${host}:${port}/`)) ? ([port, name] as [number, string]) : null,
      ),
    );
    return hits.filter((h): h is [number, string] => !!h && `${h[0]}` !== mine);
  };

  async function load(text: string) {
    clearTimeout(timer);
    const my = ++gen;
    const url = localUrl(text);
    if (!url) {
      scanned = "";
      address.value = current; // the bar keeps the page that is still there, not the text that was refused
      drawWaiting(null, []);
      return show("invalid");
    }
    current = url;
    address.value = url;
    // Tell the tab about a move at once, so it carries the new port even while the page is still starting up.
    const next = tabAddress(url);
    if (next !== told) {
      told = next;
      ctx.onNavigate?.(next);
    }
    show("loading");
    if (await answers(url)) {
      if (my !== gen) {
        return;
      }
      scanned = ""; // a server that went away again gets a fresh port scan
      show("up");
      frame.src = url; // the frame's load event clears the progress line, when the page is there
      return;
    }
    if (my !== gen) {
      return;
    }
    // Scan once per dead address: retrying every 2 s needs no new port survey, and a survey of nine ports per
    // retry would keep knocking on dev servers that were not asked for.
    if (scanned !== url) {
      const u = new URL(url);
      const ports = await scan(u.hostname, u.port);
      if (my !== gen) {
        return;
      }
      scanned = url;
      drawWaiting(url, ports);
    }
    show("down");
    timer = window.setTimeout(() => void load(url), RETRY_MS);
  }

  const reload = () => void load(current || address.value);
  bar.append(
    button("Reload", "", reload),
    field,
    button("Open in the system browser (logins and popups work there)", "", () => {
      if (current) {
        ctx.openURL?.(current);
      }
    }),
  );
  address.addEventListener("keydown", (e) => {
    if (e.key === "Enter") {
      void load(address.value);
      box.focus();
    } else if (e.key === "Escape") {
      address.value = current;
      box.focus();
    }
    e.stopPropagation();
  });
  address.addEventListener("focus", () => address.select());
  frame.addEventListener("load", () => delete box.dataset.busy);
  box.append(bar, progress, frame, waiting);
  parent.append(box);
  void load(ctx.url);

  return {
    focus: () => (state === "down" || state === "invalid" ? address.focus() : box.focus()),
    dispose: () => {
      gen++;
      clearTimeout(timer);
      box.remove();
    },
    status: () => (state === "invalid" ? "only local addresses" : state === "down" ? "waiting for the server" : current),
    reload,
  };
}

registerViewer({ id: "browser", exts: [], scheme: BROWSER, mount: mountBrowser });
