import { userEvent } from "vitest/browser";
import { createElement } from "react";
import { createRoot } from "react-dom/client";
import { afterEach, expect, test, vi } from "vitest";
import { Picker, type PickerSource } from "../Picker";
import { exItems } from "../exList";
import type { Preview } from "../preview";

let cleanup: (() => void) | null = null;
afterEach(() => {
  cleanup?.();
  cleanup = null;
});

// Project search resolves at once with [] and streams its hits through update: Enter must pick from those.
test("Enter picks the cursor row of a streamed list", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  const source: PickerSource = {
    title: "Search",
    initial: "TODO",
    query(q, update) {
      if (q) {
        setTimeout(() => update([{ label: "a.go:1: TODO" }, { label: "b.go:2: TODO" }]), 10);
      }
      return Promise.resolve([]);
    },
    pick,
  };
  const root = createRoot(host);
  root.render(createElement(Picker, { source, onClose() {} }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(host.querySelectorAll(".picker-item").length).toBe(2));
  const key = (k: string) =>
    host.querySelector(".picker-input")!.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true }));
  key("ArrowDown");
  await vi.waitFor(() => expect(host.querySelector('[aria-selected="true"]')?.textContent).toContain("b.go"));
  key("Enter");
  await vi.waitFor(() => expect(pick).toHaveBeenCalledWith(expect.objectContaining({ label: "b.go:2: TODO" }), 1, false));
});

// A rename prompt opens on the old path: the folder stays, the name is selected, so typing replaces it.
test("an initial path selects the basename", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const source: PickerSource = {
    title: "Rename",
    initial: "src/old.ts",
    selectInitial: "basename",
    query: () => Promise.resolve([]),
    pick() {},
  };
  const root = createRoot(host);
  root.render(createElement(Picker, { source, onClose() {} }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(host.querySelector(".picker-input")).not.toBeNull());
  const input = host.querySelector<HTMLInputElement>(".picker-input")!;
  await vi.waitFor(() => expect(input.value).toBe("src/old.ts"));
  await vi.waitFor(() => expect(document.activeElement).toBe(input));
  await vi.waitFor(() => {
    expect(input.selectionStart).toBe(4);
    expect(input.selectionEnd).toBe(10);
  });
});

// Cmd/Ctrl+Enter before the first answer arrived must still reach pick as "side".
test("an early Cmd+Enter keeps its modifier", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  const source: PickerSource = {
    title: "Early",
    query: () => new Promise((r) => setTimeout(() => r([{ label: "only" }]), 300)),
    pick,
  };
  const root = createRoot(host);
  root.render(createElement(Picker, { source, onClose() {} }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(host.querySelector(".picker-input")).not.toBeNull());
  host
    .querySelector(".picker-input")!
    .dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", metaKey: true, bubbles: true }));
  await vi.waitFor(() => expect(pick).toHaveBeenCalledWith(expect.objectContaining({ label: "only" }), 0, true));
});

test("an option's accessible name keeps the shortcut", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(Picker, {
      source: {
        title: "Commands",
        query: async () => [{ label: "Switch project", binding: "␣ f p" }, { label: "Open folder" }],
        pick: () => {},
      },
      onClose() {},
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(host.querySelectorAll('[role="option"]').length).toBe(2));
  const labels = [...host.querySelectorAll('[role="option"]')].map((el) => el.getAttribute("aria-label"));
  expect(labels).toEqual(["Switch project (␣ f p)", "Open folder"]);
});

// The command line opens on ":": selecting it would make the first typed "%" replace the colon, leaving ex mode.
test("typing % after the command line's : keeps the prefix and its completion", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(Picker, {
      source: {
        title: "Commands",
        initial: ":",
        query: async (q) => exItems(q),
        pick() {},
      },
      onClose() {},
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };

  await vi.waitFor(() => expect(host.querySelector(".picker-input")).not.toBeNull());
  const input = host.querySelector<HTMLInputElement>(".picker-input")!;
  await vi.waitFor(() => expect(document.activeElement).toBe(input));
  expect(input.value).toBe(":");
  await userEvent.keyboard("%");
  await vi.waitFor(() => expect(input.value).toBe(":%"));
  const labels = [...host.querySelectorAll('[role="option"]')].map((el) => el.getAttribute("aria-label"));
  expect(labels).toContain(":%s/");
});

test("picking an incomplete ex template fills the input instead of closing and running", async () => {
  const onPick = vi.fn();
  const onClose = vi.fn();
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(Picker, {
      source: {
        title: "Commands",
        initial: ":",
        query: async (q) => exItems(q),
        pick: (it) => onPick(it.label),
      },
      onClose,
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };

  await vi.waitFor(() => expect(host.querySelectorAll('[role="option"]').length).toBeGreaterThan(0));
  const subOption = Array.from(host.querySelectorAll<HTMLElement>('[role="option"]')).find(
    (el) => el.getAttribute("aria-label") === ":%s/",
  );
  expect(subOption).toBeDefined();
  subOption!.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }));

  const input = host.querySelector<HTMLInputElement>("input.picker-input")!;
  await vi.waitFor(() => expect(input.value).toBe(":%s/"));
  expect(onPick).not.toHaveBeenCalled();
  expect(onClose).not.toHaveBeenCalled();

  await userEvent.keyboard("old/new/g{Enter}");
  expect(onPick).toHaveBeenCalledWith(":%s/old/new/g");
  expect(onClose).toHaveBeenCalledTimes(1);
});

test("the preview pane renders a diff with gutter markers, preview badge, action unit and split footer", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const preview: Preview = {
    title: "src/a.ts · +1 −1",
    badge: "preview",
    text: "function run() {\nconst value = 1;\nconst result = 1;",
    first: 4,
    more: false,
    spans: [[["function run() {", ""]], [["const value = 1;", ""]], [["const result = 1;", ""]]],
    lineNumbers: [4, 5, 5],
    lineClasses: ["", "refactor-deleted", "refactor-added"],
    gutterLabels: ["4", "−", "+"],
    gutterClasses: ["", "refactor-marker deleted", "refactor-marker added"],
  };
  root.render(
    createElement(Picker, {
      source: {
        title: "Refactor",
        placeholder: "Filter actions...",
        unit: ["action", "actions"],
        footer: "Enter apply · ↑↓ select · Ctrl+D / Ctrl+U scroll preview",
        footerRight: "Esc cancel",
        query: async () => [
          { label: "Extract function...", icon: ["ƒ", "var(--fg-3)"] as [string, string], hint: "refactor" },
          { label: "Rename symbol (value)", icon: ["✎", "var(--fg-3)"] as [string, string], hint: "F2 · 4 refs" },
        ],
        pick() {},
        preview: async () => preview,
      },
      onClose() {},
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };

  await vi.waitFor(() => expect(host.querySelector(".picker-preview-title-text")?.textContent).toBe("src/a.ts · +1 −1"));
  expect(host.querySelector(".picker-head .picker-hint")?.textContent).toBe("2 actions");
  expect(host.querySelector(".picker-preview-badge")?.textContent).toBe("preview");
  expect(host.querySelector(".picker-code > div:first-child i")?.textContent).toBe("4");
  expect(host.querySelector(".picker-code .refactor-deleted i")?.textContent).toBe("−");
  expect(host.querySelector(".picker-code .refactor-added i")?.textContent).toBe("+");
  expect(host.querySelector(".picker-code .hit")).toBeNull();
  expect(host.querySelector(".picker-foot-right")?.textContent).toBe("Esc cancel");
});

test("a file preview marks only a real target line as hit, never every row", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  const preview = (line?: number): Preview => ({
    title: "src/a.ts",
    text: "one\ntwo\nthree",
    first: 1,
    ...(line === undefined ? {} : { line }),
    more: false,
    spans: null,
  });
  let current: Preview = preview();
  root.render(
    createElement(Picker, {
      source: {
        title: "Files",
        query: async () => [{ label: "First" }, { label: "Second" }],
        pick() {},
        preview: async (item) => {
          current = item.label === "Second" ? preview(2) : preview();
          return current;
        },
      },
      onClose() {},
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };

  await vi.waitFor(() => expect(host.querySelector(".picker-preview-title-text")?.textContent).toBe("src/a.ts"));
  expect(host.querySelectorAll(".picker-code .hit")).toHaveLength(0);

  const second = host.querySelectorAll(".picker-item")[1] as HTMLElement;
  second.dispatchEvent(new MouseEvent("mousemove", { clientX: 40, clientY: 60, bubbles: true }));
  await vi.waitFor(() => expect(current.line).toBe(2));
  await vi.waitFor(() => expect(host.querySelectorAll(".picker-code .hit")).toHaveLength(1));
  expect(host.querySelector(".picker-code .hit")?.textContent).toContain("two");
});

test("moving the mouse over a picker item switches selection and updates preview", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const root = createRoot(host);
  root.render(
    createElement(Picker, {
      source: {
        title: "Refactor",
        query: async () => [{ label: "First action" }, { label: "Second action" }],
        pick() {},
        preview: async (item) => ({
          title: `Preview: ${item.label}`,
          text: item.label,
          first: 1,
          more: false,
          spans: null,
        }),
      },
      onClose() {},
    }),
  );
  cleanup = () => {
    root.unmount();
    host.remove();
  };

  await vi.waitFor(() => expect(host.querySelector(".picker-preview-title-text")?.textContent).toBe("Preview: First action"));
  const second = host.querySelectorAll(".picker-item")[1] as HTMLElement;
  second.dispatchEvent(new MouseEvent("mousemove", { clientX: 40, clientY: 60, bubbles: true }));
  await vi.waitFor(() => expect(second.getAttribute("aria-selected")).toBe("true"));
  await vi.waitFor(() => expect(host.querySelector(".picker-preview-title-text")?.textContent).toBe("Preview: Second action"));
});

// Enter before the answer confirms the text as it was then: typing on must not change what runs.
test("keys typed after an early Enter don't change what is picked", async () => {
  const host = document.body.appendChild(document.createElement("div"));
  const pick = vi.fn();
  let answer = () => {};
  const source: PickerSource = {
    title: "Early",
    query: (q) =>
      new Promise((r) => {
        answer = () => r([{ label: q }]);
      }),
    pick,
  };
  const root = createRoot(host);
  root.render(createElement(Picker, { source, onClose() {} }));
  cleanup = () => {
    root.unmount();
    host.remove();
  };
  await vi.waitFor(() => expect(document.activeElement).toBe(host.querySelector(".picker-input")));
  await userEvent.keyboard("nu{Enter}:rnu");
  answer();
  await vi.waitFor(() => expect(pick).toHaveBeenCalledWith(expect.objectContaining({ label: "nu" }), 0, false));
});
