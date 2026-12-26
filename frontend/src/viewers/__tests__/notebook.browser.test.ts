import { expect, test } from "vitest";
import { renderNotebook } from "../notebook";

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
