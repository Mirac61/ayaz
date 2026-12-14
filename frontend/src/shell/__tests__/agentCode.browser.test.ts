import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../../theme/tokens.css";
import "../shell.css";
import { Code } from "../AgentPanel";

const mount = (lang: string, body: string) => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(createElement(Code, { lang, body }));
  return {
    figure: () => host.querySelector<HTMLElement>("figure.agent-code")!,
    done: () => {
      root.unmount();
      host.remove();
    },
  };
};

test("a ```mermaid fence in an answer is drawn as a picture, with the language and copy above it", async () => {
  const { figure, done } = mount("mermaid", "graph TD\n  A[Start] --> B[End]");
  try {
    await vi.waitFor(() => expect(figure().querySelector(".agent-diagram")).not.toBeNull(), { timeout: 15000 });
    const img = figure().querySelector<HTMLImageElement>(".agent-diagram")!;
    const src = decodeURIComponent(img.src);
    expect(src).toContain("<svg");
    expect(src).toContain("Start");
    expect(img.getAttribute("width")).toMatch(/^\d+$/);
    // no source under the picture, but the fence's own header stays
    expect(figure().querySelector("pre")).toBeNull();
    expect(figure().querySelector("figcaption span")?.textContent).toBe("mermaid");
    expect(figure().querySelector("figcaption button")).not.toBeNull();
  } finally {
    done();
  }
});

test("a broken diagram fence keeps its source and shows the error under it", async () => {
  const { figure, done } = mount("mermaid", "not a diagram at all");
  try {
    await vi.waitFor(() => expect(figure().querySelector(".agent-diagram-error")).not.toBeNull(), { timeout: 15000 });
    expect(figure().querySelector("pre")?.textContent).toContain("not a diagram");
    expect(figure().querySelector(".agent-diagram")).toBeNull();
  } finally {
    done();
  }
});

test("an ordinary fence stays code, no diagram is drawn for it", async () => {
  const { figure, done } = mount("go", "func a() {}");
  try {
    await vi.waitFor(() => expect(figure().querySelector("pre")).not.toBeNull());
    expect(figure().querySelector("pre")?.textContent).toContain("func a() {}");
    // long enough for a diagram attempt that must not happen
    await new Promise((r) => setTimeout(r, 400));
    expect(figure().querySelector(".agent-diagram")).toBeNull();
    expect(figure().querySelector(".agent-diagram-error")).toBeNull();
  } finally {
    done();
  }
});
