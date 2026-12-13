import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, test } from "vitest";
import { blocks, Blocks, inline, linkedFile, segments } from "../AgentPanel";
import { agentName } from "../commands/agent";

test("segments: text and code blocks, also a block that is still streaming", () => {
  expect(segments("Try:\n\n```go\nfunc a() {}\n```\nDone")).toEqual([
    { code: false, lang: "", body: "Try:\n\n" },
    { code: true, lang: "go", body: "func a() {}" },
    { code: false, lang: "", body: "\nDone" },
  ]);
  // the closing fence has not arrived yet
  expect(segments("```ts\nconst a = 1")).toEqual([{ code: true, lang: "ts", body: "const a = 1" }]);
  expect(segments("plain")).toEqual([{ code: false, lang: "", body: "plain" }]);
});

test("segments: a trailing space, an info string and CRLF still make a code block", () => {
  // Agents like to add a title to the fence; the language is the first word of the info string.
  expect(segments('```js title="a.js"\nconst a = 1\n```')).toEqual([{ code: true, lang: "js", body: "const a = 1" }]);
  expect(segments("```go \nfunc a() {}\n```")).toEqual([{ code: true, lang: "go", body: "func a() {}" }]);
  expect(segments("```mermaid\r\nflowchart LR\r\nA-->B\r\n```")).toEqual([
    { code: true, lang: "mermaid", body: "flowchart LR\nA-->B" },
  ]);
});

test("blocks: headings, lists (nested and mixed), quotes, rules and paragraphs that keep their line breaks", () => {
  expect(blocks("## Plan\n\n- one\n  - two\n- three\n\n1. first\n2. second")).toEqual([
    { kind: "h", level: 2, text: "Plan" },
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "one", depth: 0 },
        { text: "two", depth: 1 },
        { text: "three", depth: 0 },
      ],
    },
    {
      kind: "list",
      ordered: true,
      items: [
        { text: "first", depth: 0 },
        { text: "second", depth: 0 },
      ],
    },
  ]);
  expect(blocks("> note\n> more\n\ntext\nnext line")).toEqual([
    { kind: "quote", text: "note\nmore" },
    { kind: "p", text: "text\nnext line" },
  ]);
  expect(blocks("a\n\n---\n\n***")).toEqual([{ kind: "p", text: "a" }, { kind: "rule" }, { kind: "rule" }]);
  expect(blocks("   \n\n")).toEqual([]);
  // a rule is not a bullet, and "#1" is not a heading
  expect(blocks("---")).toEqual([{ kind: "rule" }]);
  expect(blocks("#1 priority")).toEqual([{ kind: "p", text: "#1 priority" }]);
});

test("blocks: a blank line between list items keeps one list, the next non-list line ends it", () => {
  expect(blocks("1. Install\n\n2. Run")).toEqual([
    {
      kind: "list",
      ordered: true,
      items: [
        { text: "Install", depth: 0 },
        { text: "Run", depth: 0 },
      ],
    },
  ]);
  expect(blocks("- a\n\n- b")).toEqual([
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "a", depth: 0 },
        { text: "b", depth: 0 },
      ],
    },
  ]);
  expect(blocks("- a\n\ntext")).toEqual([
    { kind: "list", ordered: false, items: [{ text: "a", depth: 0 }] },
    { kind: "p", text: "text" },
  ]);
  expect(blocks("- a\n\n## H")).toEqual([
    { kind: "list", ordered: false, items: [{ text: "a", depth: 0 }] },
    { kind: "h", level: 2, text: "H" },
  ]);
  expect(blocks("- a\n\n1. b")).toEqual([
    { kind: "list", ordered: false, items: [{ text: "a", depth: 0 }] },
    { kind: "list", ordered: true, items: [{ text: "b", depth: 0 }] },
  ]);
  // A hard-wrapped item stays one item; the continuation line is not a paragraph that ends the list.
  expect(blocks("- one thing\n  that wraps\n- next")).toEqual([
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "one thing that wraps", depth: 0 },
        { text: "next", depth: 0 },
      ],
    },
  ]);
});

test("Blocks: draws headings, list markers, bold and code, quotes and rules as structure", () => {
  const html = renderToStaticMarkup(
    createElement(Blocks, { text: "## Plan\n\n- use `gofmt`\n\n**Done** here\n\n> careful\n\n---" }),
  );
  expect(html).toContain('class="agent-heading h2"');
  expect(html).toContain('class="agent-list-block"');
  expect(html).toContain("<code>gofmt</code>");
  expect(html).toContain("<strong>Done</strong>");
  expect(html).toContain('class="agent-quote"');
  expect(html).toContain('class="agent-rule"');
});

test("Blocks: italic, links and bold across a line break render; unsafe links stay as written", () => {
  const html = renderToStaticMarkup(
    createElement(Blocks, {
      text: "*soft* and [docs](https://example.com) and [mail](mailto:a@b.c)\n\n[x](javascript:alert(1))\n\n**bold\nacross**",
    }),
  );
  expect(html).toContain("<em>soft</em>");
  expect(html).toContain('<a href="https://example.com">docs</a>');
  expect(html).toContain('<a href="mailto:a@b.c">mail</a>');
  expect(html).not.toContain('href="javascript:');
  expect(html).toContain("[x](javascript:alert(1))");
  expect(html).toContain("<strong>bold\nacross</strong>");
  // arithmetic is not emphasis
  expect(renderToStaticMarkup(createElement(Blocks, { text: "2 * 3 * 4" }))).toContain("2 * 3 * 4");
});

test("Blocks: headings are semantic h2 to h4; nesting indents past the third level", () => {
  const html = renderToStaticMarkup(createElement(Blocks, { text: "# One\n\n## Two\n\n### Three\n\n#### Four" }));
  expect(html).toContain('<h2 class="agent-heading h1">');
  expect(html).toContain('<h3 class="agent-heading h2">');
  expect(html).toContain('<h4 class="agent-heading h3">');
  expect(blocks("- a\n        - deep")).toEqual([
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "a", depth: 0 },
        { text: "deep", depth: 4 },
      ],
    },
  ]);
});

test("blocks: an ordered list keeps the number it starts with", () => {
  // the agent often answers with the second half of a list: 3. and 4. are 3. and 4., not 1. and 2.
  expect(blocks("3. Resume\n4. Finish")).toEqual([
    {
      kind: "list",
      ordered: true,
      start: 3,
      items: [
        { text: "Resume", depth: 0 },
        { text: "Finish", depth: 0 },
      ],
    },
  ]);
  // a list that goes on after a code block continues where it stopped
  const after = segments("1. One\n2. Two\n\n```sh\necho hi\n```\n\n3. Three");
  expect(blocks(after[2].body.trim())).toEqual([{ kind: "list", ordered: true, start: 3, items: [{ text: "Three", depth: 0 }] }]);
  expect(renderToStaticMarkup(createElement(Blocks, { text: "3. Resume\n4. Finish" }))).toContain(
    '<ol class="agent-list-block" start="3">',
  );
});

test("blocks: a tab is an indentation step, so a tab-indented item is a child", () => {
  expect(blocks("- parent\n\t- child")).toEqual([
    {
      kind: "list",
      ordered: false,
      items: [
        { text: "parent", depth: 0 },
        { text: "child", depth: 2 },
      ],
    },
  ]);
});

test("blocks: a nested item stays in its list; only a top-level marker change starts a new one", () => {
  expect(blocks("1. Parent\n  - child\n2. Next")).toEqual([
    {
      kind: "list",
      ordered: true,
      items: [
        { text: "Parent", depth: 0 },
        { text: "child", depth: 1, ordered: false },
        { text: "Next", depth: 0 },
      ],
    },
  ]);
});

test("Blocks: emphasis parses its inside, a code span keeps its text literal", () => {
  expect(renderToStaticMarkup(createElement(Blocks, { text: "**`foo`**" }))).toContain("<strong><code>foo</code></strong>");
  expect(renderToStaticMarkup(createElement(Blocks, { text: "`**bar**`" }))).toContain("<code>**bar**</code>");
});

test("Blocks: a link destination may hold balanced parentheses, a space still ends it", () => {
  const html = renderToStaticMarkup(
    createElement(Blocks, { text: "[entry](https://en.wikipedia.org/wiki/Function_(mathematics))" }),
  );
  expect(html).toContain('<a href="https://en.wikipedia.org/wiki/Function_(mathematics)">entry</a>');
  // an unbalanced or broken destination is no link
  expect(renderToStaticMarkup(createElement(Blocks, { text: "[a](https://x/(y)" }))).toContain("[a](https://x/(y)");
});

test("blocks: a row over dashes becomes a table; the alignment comes from the dashes", () => {
  expect(blocks("| Datei | Tool |\n| --- | ---: |\n| a.mmd | Mermaid |\n| b.puml | PlantUML |")).toEqual([
    {
      kind: "table",
      head: ["Datei", "Tool"],
      align: [undefined, "right"],
      rows: [
        ["a.mmd", "Mermaid"],
        ["b.puml", "PlantUML"],
      ],
    },
  ]);
  expect(blocks("| a | b | c |\n| :--- | :---: | --- |\n| 1 | 2 |")).toEqual([
    { kind: "table", head: ["a", "b", "c"], align: ["left", "center", undefined], rows: [["1", "2", ""]] },
  ]);
  // the count has to match, and a lone dashes line is a rule, not a table
  expect(blocks("| a | b |\n| --- |\n| 1 | 2 |")).toEqual([{ kind: "p", text: "| a | b |\n| --- |\n| 1 | 2 |" }]);
  expect(blocks("text\n---")).toEqual([{ kind: "p", text: "text" }, { kind: "rule" }]);
  // the table ends at the line without a pipe; an escaped pipe stays in its cell
  expect(blocks("| a | b |\n| --- | --- |\n| x \\| y | 2 |\nafter")).toEqual([
    { kind: "table", head: ["a", "b"], align: [undefined, undefined], rows: [["x | y", "2"]] },
    { kind: "p", text: "after" },
  ]);
});

test("Blocks: a table draws its header, cells and alignment; pipes alone stay a paragraph", () => {
  const html = renderToStaticMarkup(createElement(Blocks, { text: "| File | Count |\n| --- | ---: |\n| a.md | **3** |" }));
  expect(html).toContain('<table class="agent-table">');
  expect(html).toContain("<th>File</th>");
  expect(html).toContain("text-align:right");
  expect(html).toContain("<td>a.md</td>");
  expect(html).toContain("><strong>3</strong></td>");
  expect(html).not.toContain("| File |");
  expect(renderToStaticMarkup(createElement(Blocks, { text: "a | b\nnot a table" }))).toContain("a | b");
});

test("inline: a line of repeated brackets stays linear", () => {
  const text = "[".repeat(100_000);
  const at = performance.now();
  const tokens = inline(text);
  expect(performance.now() - at).toBeLessThan(1000);
  expect(tokens).toEqual([{ kind: "text", text }]);
});

test("agentName: a preset by its name, else the command's first word", () => {
  expect(agentName("opencode acp")).toBe("OpenCode");
  expect(agentName("my-agent --acp")).toBe("my-agent");
});

test("turns: one per question, tool calls before the text, indexes kept", async () => {
  const { turns } = await import("../AgentPanel");
  const t = turns([
    { kind: "user", text: "a" },
    { kind: "agent", text: "x" },
    { kind: "tool", call: { toolCallId: "1" } },
    { kind: "user", text: "b" },
  ]);
  expect(t.map((x) => x.map((i) => i.n))).toEqual([[0, 2, 1], [3]]);
});

test("linkedFile: a dropped path becomes the agent's link, typed by its extension", () => {
  expect(linkedFile("/Users/me/Documents/board_setup.pdf")).toEqual({
    uri: "file:///Users/me/Documents/board_setup.pdf",
    name: "board_setup.pdf",
    mimeType: "application/pdf",
  });
  // spaces and umlauts survive the file:// address
  expect(linkedFile("/Users/me/Meine Übung.md")).toEqual({
    uri: "file:///Users/me/Meine%20%C3%9Cbung.md",
    name: "Meine Übung.md",
    mimeType: "text/markdown",
  });
  // an unknown type is no claim
  expect(linkedFile("/tmp/x.weird")).toEqual({ uri: "file:///tmp/x.weird", name: "x.weird" });
});
