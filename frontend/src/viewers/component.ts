// Live Preview: one component of a Vite project in an <iframe>, served by the project's own Vite (app/preview.go).
// Tab path: "component://src/Button.tsx". Saving updates the page through Vite itself, so there is no reload here.
import { registerViewer, COMPONENT, type ViewContext, type ViewHandle } from "../core/viewers";
import { errText } from "../shell/commands/context";
import { withProps } from "./componentProps";
import "./component.css";

const el = <T extends HTMLElement = HTMLElement>(tag: string, className: string, props: Partial<T> = {}) =>
  Object.assign(document.createElement(tag), { className }, props) as T;

// The props last applied for a file (the key is its URL), so closing and opening its tab keeps them. Not written to disk.
const typed = new Map<string, string>();
// the color behind every preview; empty lets the theme show through
const BACKGROUND = "ayaz.preview.background";

export function mountComponent(parent: HTMLElement, ctx: ViewContext): ViewHandle {
  const box = el<HTMLDivElement>("div", "component-preview", { tabIndex: 0 });
  const message = el("div", "component-preview-message");
  message.setAttribute("role", "status");
  const retry = el<HTMLButtonElement>("button", "component-preview-retry", { type: "button", textContent: "Retry" });
  const frame = el<HTMLIFrameElement>("iframe", "component-preview-frame", { title: "Live Preview" });
  // As in the browser viewer: another origin, so the page can't reach the app.
  frame.setAttribute("sandbox", "allow-scripts allow-forms allow-modals allow-same-origin");

  frame.style.background = localStorage.getItem(BACKGROUND) ?? "";

  const props = el("div", "component-preview-props");
  const field = el<HTMLInputElement>("input", "", { spellcheck: false, placeholder: '{"label": "Save"}  ↵' });
  field.setAttribute("aria-label", "Props as JSON");
  // macOS would turn the quotes of the JSON into typographic ones
  field.setAttribute("autocorrect", "off");
  field.value = typed.get(ctx.url) ?? "";
  props.hidden = !field.value;
  const invalid = el("div", "component-preview-invalid");
  invalid.setAttribute("role", "alert");
  const needs = el("div", "component-preview-needs", { hidden: true });
  needs.setAttribute("role", "status");
  props.append(needs, field, invalid);
  // the page without props, once the server answers
  let page = "";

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
        page = url;
        frame.src = withProps(url, typed.get(ctx.url) ?? "");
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

  const apply = () => {
    let next: string;
    try {
      // without a server yet, only check the text; the start takes it from the map
      next = withProps(page || "http://localhost/", field.value);
    } catch (e) {
      invalid.textContent = errText(e);
      return;
    }
    invalid.textContent = "";
    needs.hidden = true;
    typed.set(ctx.url, field.value);
    if (page) {
      frame.src = next;
    }
  };
  field.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.isComposing) {
      e.preventDefault();
      apply();
    } else if (e.key === "Escape") {
      box.focus();
    } else if (e.metaKey || e.ctrlKey) {
      // the app's own shortcuts
      return;
    }
    // plain keys are text here, not commands
    e.stopPropagation();
  });

  // the page tells how tall the component is; only our own frame is listened to
  const measured = (e: MessageEvent) => {
    if (e.source !== frame.contentWindow) {
      return;
    }
    const data = e.data as { ayazPreviewHeight?: unknown; ayazPreviewNeeds?: unknown } | null;
    const height = data?.ayazPreviewHeight;
    if (typeof height === "number" && Number.isFinite(height)) {
      ctx.onHeight?.(height + props.offsetHeight);
    }
    const missing = data?.ayazPreviewNeeds;
    if (missing === null) {
      needs.hidden = true;
    } else if (typeof missing === "object") {
      // the field opens with a skeleton to fill in; the focus stays where it is
      const names = Object.keys(missing);
      needs.textContent = names.length ? `Needs props: ${names.join(", ")}` : "Does this component need props?";
      // opened once: a field the user closed stays closed while errors repeat
      if (needs.hidden) {
        needs.hidden = false;
        props.hidden = false;
      }
      if (!field.value && names.length) {
        field.value = JSON.stringify(missing);
      }
    }
  };
  addEventListener("message", measured);
  box.append(props, message, retry, frame);
  parent.append(box);
  void start();

  return {
    focus: () => (state === "failed" ? retry.focus() : box.focus()),
    dispose: () => {
      disposed = true;
      removeEventListener("message", measured);
      box.remove();
    },
    status: () => (state === "ready" ? "" : `live preview: ${state}`),
    background: (color) => {
      if (color !== undefined) {
        localStorage.setItem(BACKGROUND, color);
        frame.style.background = color;
      }
      return localStorage.getItem(BACKGROUND) ?? "";
    },
    props: (toggle) => {
      if (toggle) {
        props.hidden = !props.hidden;
        (props.hidden ? box : field).focus();
      }
      return !props.hidden;
    },
  };
}

registerViewer({ id: "component-preview", exts: [], scheme: COMPONENT, mount: mountComponent });
