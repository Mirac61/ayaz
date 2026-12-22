// Live Preview: one component of a Vite project in an <iframe>, served by the project's own Vite (app/preview.go).
// Tab path: "component://src/Button.tsx". Saving updates the page through Vite itself, so there is no reload here.
import { registerViewer, COMPONENT, type ViewContext, type ViewHandle } from "../core/viewers";
import { errText } from "../shell/commands/context";
import "./component.css";

const el = <T extends HTMLElement = HTMLElement>(tag: string, className: string, props: Partial<T> = {}) =>
  Object.assign(document.createElement(tag), { className }, props) as T;

export function mountComponent(parent: HTMLElement, ctx: ViewContext): ViewHandle {
  const box = el<HTMLDivElement>("div", "component-preview", { tabIndex: 0 });
  const message = el("div", "component-preview-message");
  message.setAttribute("role", "status");
  const retry = el<HTMLButtonElement>("button", "component-preview-retry", { type: "button", textContent: "Retry" });
  const frame = el<HTMLIFrameElement>("iframe", "component-preview-frame", { title: "Live Preview" });
  // As in the browser viewer: another origin, so the page can't reach the app.
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-same-origin");

  let state: "starting" | "failed" | "ready" = "starting";
  let disposed = false;
  const show = (next: typeof state, text = "") => {
    state = next;
    message.textContent = text;
    message.hidden = next === "ready";
    retry.hidden = next !== "failed";
    frame.hidden = next !== "ready";
    ctx.onStatus();
  };

  const start = async () => {
    show("starting", "Starting…");
    try {
      const url = await ctx.startPreview!();
      if (!disposed) {
        frame.src = url;
        show("ready");
      }
    } catch (e) {
      if (!disposed) {
        show("failed", errText(e));
      }
    }
  };
  retry.addEventListener("click", () => {
    // the button hides itself, the keyboard stays in the pane
    box.focus();
    void start();
  });

  box.append(message, retry, frame);
  parent.append(box);
  void start();

  return {
    focus: () => (state === "failed" ? retry.focus() : box.focus()),
    dispose: () => {
      disposed = true;
      box.remove();
    },
    status: () => `live preview: ${state}`,
  };
}

registerViewer({ id: "component-preview", exts: [], scheme: COMPONENT, mount: mountComponent });
