import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fsUrl, globalStyles } from "./styles.mjs";

test("fsUrl keeps POSIX paths and prefixes Windows drives", () => {
  assert.equal(fsUrl("/home/u/p/a.css"), "/@fs/home/u/p/a.css");
  assert.equal(fsUrl("C:/p/a.css"), "/@fs/C:/p/a.css");
});

test("globalStyles walks the entry imports once per stylesheet", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ayaz-styles-"));
  try {
    fs.mkdirSync(path.join(root, "src"));
    fs.writeFileSync(path.join(root, "index.html"), '<script type="module" src="/src/main.js"></script>');
    fs.writeFileSync(path.join(root, "src", "main.js"), 'import "./app.css";\nimport "./util.js";\n');
    fs.writeFileSync(path.join(root, "src", "util.js"), 'import "./app.css";\n');
    fs.writeFileSync(path.join(root, "src", "app.css"), "body { margin: 0; }");
    const server = {
      pluginContainer: {
        resolveId: async (spec, file) => ({ id: path.resolve(path.dirname(file), spec) }),
      },
    };
    assert.deepEqual(await globalStyles(root, server), ["/@fs" + path.join(root, "src", "app.css")]);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test("globalStyles without an entry script finds nothing", async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ayaz-styles-"));
  try {
    fs.writeFileSync(path.join(root, "index.html"), "<body>no module script</body>");
    assert.deepEqual(await globalStyles(root, {}), []);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});