import { expect, test } from "vitest";
import { mountNotebook, renderNotebook } from "../notebook";

const evil = '<img src=x onerror="window.pwned=1"><script>window.pwned=1</script><style>body{display:none}</style>';

test("shows cells and outputs, and runs nothing from the file", async () => {
  const page = renderNotebook(
    JSON.stringify({
      cells: [
        { cell_type: "markdown", source: ["# Title\n", evil] },
        {
          cell_type: "code",
          execution_count: 3,
          source: "print(1)",
          outputs: [
            { output_type: "stream", text: ["1\n"] },
            { output_type: "display_data", data: { "text/html": evil } },
            { output_type: "display_data", data: { "image/svg+xml": "<svg onload='window.pwned=1'/>" } },
            { output_type: "error", traceback: ["\u001b[31mBoom\u001b[0m"] },
          ],
        },
      ],
    }),
  )!;
  document.body.append(page);
  await new Promise((r) => setTimeout(r, 100));
  expect((window as unknown as { pwned?: number }).pwned).toBeUndefined();
  expect(page.querySelector("script, style, [onerror]")).toBeNull();
  expect(page.querySelector("h1")?.textContent).toBe("Title");
  expect(page.textContent).toContain("[3]print(1)1\n");
  expect(page.querySelector(".nb-error")?.textContent).toBe("Boom");
  page.remove();
});

test("text that is not a notebook is left to show as text", () => {
  expect(renderNotebook("{ broken")).toBeNull();
  expect(renderNotebook('{"a": 1}')).toBeNull();
});

test("mounts interactive notebook with CodeMirror cells, outline, and save", async () => {
  const host = document.createElement("div");
  document.body.append(host);
  let saved = "";
  let savedMtime = 0;
  const initial = JSON.stringify({
    cells: [
      { cell_type: "markdown", id: "m1", source: ["# Intro\n"] },
      { cell_type: "code", id: "c1", execution_count: null, source: ["x = 1\n"], outputs: [] },
    ],
    metadata: { kernelspec: { language: "python", name: "python3" } },
    nbformat: 4,
    nbformat_minor: 5,
  });

  const handle = mountNotebook(host, {
    url: "/fs/ws/demo.ipynb",
    path: "demo.ipynb",
    wsId: "ws",
    onStatus: () => {},
    readText: async () => ({ content: initial, mtime: 42 }),
    writeText: async (content, mtime) => {
      saved = content;
      savedMtime = mtime;
      return 43;
    },
  });

  await new Promise((r) => setTimeout(r, 80));
  expect(host.querySelectorAll(".nb-cell").length).toBe(2);
  expect(host.querySelector(".cm-editor")).not.toBeNull();
  expect(handle.status()).toContain("2 cells");

  const waitForButton = async (match: (b: HTMLButtonElement) => boolean) => {
    const end = Date.now() + 2000;
    while (Date.now() < end) {
      const found = [...host.querySelectorAll("button")].find(match);
      if (found) {
        return found;
      }
      await new Promise((r) => setTimeout(r, 20));
    }
    throw new Error("Timed out waiting for button");
  };

  // Toggle outline drawer (wait for lazy React toolbar chunk)
  const outlineBtn = await waitForButton((b) => b.textContent === "Outline");
  outlineBtn.click();
  expect(host.querySelector(".nb-outline-item")?.textContent).toBe("Intro");

  // Add a code cell
  const addCodeBtn = await waitForButton((b) => b.getAttribute("aria-label") === "Add code cell (b)");
  addCodeBtn.click();
  expect(host.querySelectorAll(".nb-cell").length).toBe(3);
  expect(handle.status()).toContain("modified");

  // Save notebook
  const saveBtn = await waitForButton((b) => !!b.textContent?.includes("Save"));
  saveBtn.click();
  await new Promise((r) => setTimeout(r, 80));
  expect(savedMtime).toBe(42);
  expect(JSON.parse(saved).cells).toHaveLength(3);
  expect(handle.status()).not.toContain("modified");

  handle.dispose();
  host.remove();
});

test("renders inline and display KaTeX math while leaving code untouched", () => {
  const page = renderNotebook(
    JSON.stringify({
      cells: [
        {
          cell_type: "markdown",
          source: ["Inline $E = mc^2$ and code `$not_math$`\n\n$$\\int_0^1 x^2 \\, dx = \\frac{1}{3}$$\n"],
        },
      ],
    }),
  )!;
  document.body.append(page);
  expect(page.querySelectorAll(".katex").length).toBe(2);
  expect(page.querySelector("code")?.textContent).toBe("$not_math$");
  page.remove();
});
