import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, test, vi } from "vitest";
import "../theme/tokens.css";
import "./shell.css";
import { Blocks } from "./AgentPanel";

// The panel sets the body text; the answer's Markdown has to stand above it, not drown in it.
test("an answer's Markdown reads as structure: heading above the text, indented list, ruled quote and rule", async () => {
  const host = document.body.appendChild(document.createElement("aside"));
  host.className = "agent-panel";
  const body = host.appendChild(document.createElement("div"));
  body.className = "agent-text";
  const root = createRoot(body);
  root.render(
    createElement(Blocks, {
      text: "# Result\n\n- one\n  - two\n\n1. first\n\n> careful\n\n---\n\nThe **end** is near",
    }),
  );

  try {
    await vi.waitFor(() => expect(body.querySelector(".agent-heading")).not.toBeNull());
    const size = (el: Element) => parseFloat(getComputedStyle(el).fontSize);
    const heading = body.querySelector<HTMLElement>(".agent-heading")!;
    const paras = body.querySelectorAll<HTMLElement>("p");
    const para = paras[paras.length - 1];
    expect(size(heading)).toBeGreaterThan(size(para));
    expect(getComputedStyle(heading).fontWeight).toBe("600");
    // the first heading has no room above it: an answer starts at its first line
    expect(getComputedStyle(heading).marginTop).toBe("0px");

    const list = body.querySelector<HTMLElement>("ul.agent-list-block")!;
    const nested = list.querySelectorAll<HTMLElement>("li")[1];
    expect(getComputedStyle(list).paddingLeft).toBe("18px");
    expect(getComputedStyle(nested).marginLeft).toBe("14px");

    const quote = body.querySelector<HTMLElement>("blockquote.agent-quote")!;
    expect(getComputedStyle(quote).borderLeftWidth).toBe("2px");

    const rule = body.querySelector<HTMLElement>("hr.agent-rule")!;
    expect(getComputedStyle(rule).borderTopWidth).toBe("1px");

    const bold = body.querySelector<HTMLElement>("strong")!;
    expect(getComputedStyle(bold).fontWeight).toBe("600");
  } finally {
    root.unmount();
    host.remove();
  }
});
