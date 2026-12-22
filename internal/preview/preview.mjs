// Serves one component of a Vite project with that project's own Vite, without changing the project.
// Usage: node preview.mjs <project dir>  →  http://127.0.0.1:<port>/__ayaz_preview?file=src/X.tsx&props={...}
import { createHash } from "node:crypto";
import fs from "node:fs";
import { createRequire } from "node:module";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";

const root = fs.realpathSync(process.argv[2]);
const require = createRequire(path.join(root, "package.json"));
// Vite's ESM entry: require.resolve("vite") would pick the CJS one in Vite 5, which has no named exports.
const viteJson = require.resolve("vite/package.json");
let viteMain = require(viteJson).exports["."];
viteMain = viteMain.import ?? viteMain;
const { createServer } = await import(pathToFileURL(path.join(path.dirname(viteJson), viteMain.default ?? viteMain)).href);
const pkg = require("./package.json");
const deps = { ...pkg.dependencies, ...pkg.devDependencies };

const PAGE = "/__ayaz_preview";
const ID = "virtual:ayaz-preview/";

// A lone component misses the app's global styles: walk the imports from the app's entry and take every stylesheet.
// shortcut: imports found by regex and styles applied app-wide, switch to Vite's module graph if this picks up wrong files
async function globalStyles(server) {
  const read = (f) => (fs.existsSync(f) ? fs.readFileSync(f, "utf8") : "");
  const tags = read(path.join(root, "index.html")).match(/<script[^>]*>/g) ?? [];
  const src = /src="\/?([^"]+)"/.exec(tags.find((t) => t.includes('type="module"')) ?? "")?.[1];
  const seen = new Set();
  const styles = [];
  const walk = async (file) => {
    if (seen.has(file)) {
      return;
    }
    seen.add(file);
    if (/\.(css|scss|sass|less)$/.test(file)) {
      styles.push("/@fs" + file);
      return;
    }
    if (!/\.([cm]?[jt]sx?|vue)$/.test(file) || file.includes("/node_modules/")) {
      return;
    }
    for (const [, spec] of read(file).matchAll(/(?:\bfrom\s*|\bimport\s*\(?\s*)["']([^"'\n]+)["']/g)) {
      const id = (await (server.environments?.client ?? server).pluginContainer.resolveId(spec, file))?.id;
      if (id && path.isAbsolute(id)) {
        await walk(id.split("?")[0]);
      }
    }
  };
  if (src) {
    await walk(path.join(root, src));
  }
  return styles;
}

async function entry(file, server) {
  const styles = (await globalStyles(server)).map((s) => `import ${JSON.stringify(s)};`);
  const head = [...styles, `import * as mod from ${JSON.stringify("/" + file)};`];
  // The module namespace is sorted by name, so "the first export" has to come from the source.
  const exported = /^export\s+(?:(?:async\s+)?(?:function|const|let|class)\s+(\w+)|\{([^}]*)\})/gm;
  const names = [...fs.readFileSync(path.join(root, file), "utf8").matchAll(exported)].flatMap(
    // "export { A, B as C }" exports A and C
    (m) => (m[1] ? [m[1]] : m[2].split(",").map((n) => n.trim().split(/\s+as\s+/).pop()).filter(Boolean)),
  );
  const pick = `const q = new URLSearchParams(location.search);
const ordered = [...${JSON.stringify(names)}.map((n) => mod[n]), ...Object.values(mod)];
const C = q.get("export") ? mod[q.get("export")] : mod.default ?? ordered.find((v) => typeof v === "function");
const props = JSON.parse(q.get("props") || "{}");
const fail = (e) => window.__ayazError(e);
if (!C) {
  throw new Error("no component exported");
}`;
  if (file.endsWith(".vue")) {
    return [...head, `import { createApp } from "vue";`, pick,
      // Vue says which props a component needs: ask for them instead of mounting into errors
      `const sample = (t) => new Map([[String, ""], [Number, 0], [Boolean, false], [Array, []]]).get([t].flat()[0]) ?? {};
const missing = Object.entries(C.props ?? {}).filter(([name, p]) => p?.required && !(name in props));
if (missing.length) {
  window.__ayazNeeds(Object.fromEntries(missing.map(([name, p]) => [name, sample(p.type)])));
  // nothing is mounted that a save could update: start over, the prop may be optional by now
  import.meta.hot?.on("vite:afterUpdate", () => location.reload());
} else {
  const app = createApp(C, props);
  app.config.errorHandler = fail;
  app.config.warnHandler = fail;
  app.mount("#ayaz-root");
  window.__ayazNeeds(null);
}`].join("\n");
  }
  return [...head, `import { createElement } from "react";`, `import { createRoot } from "react-dom/client";`, pick,
    `createRoot(document.getElementById("ayaz-root"), { onUncaughtError: fail, onCaughtError: fail }).render(createElement(C, props));`].join("\n");
}

const PAGE_HTML = (src) => `<!doctype html><html><head><meta charset="utf-8">
<script>
window.__ayazNeeds = (props) => parent.postMessage({ ayazPreviewNeeds: props }, "*");
window.__ayazError = (e) => {
  const out = document.getElementById("ayaz-error");
  out.textContent += String(e?.message ?? e) + "\\n";
  // without props the usual reason is that the component needs some: a quiet note, not an alarm
  if (!new URLSearchParams(location.search).get("props")) {
    out.style.color = "#8a8f98";
    window.__ayazNeeds({});
  }
};
addEventListener("error", (e) => __ayazError(e.error ?? e.message));
addEventListener("unhandledrejection", (e) => __ayazError(e.reason));
// The editor sizes its pane to the component. Only our two elements are measured: the body of a project may be as
// tall as the window, and the pane would grow with its own answer. shortcut: a modal (fixed, absolute) is not counted.
addEventListener("DOMContentLoaded", () => {
  const [root, error] = ["ayaz-root", "ayaz-error"].map((id) => document.getElementById(id));
  const sizes = new ResizeObserver(() => {
    const height = root.offsetHeight + (error.textContent ? error.offsetHeight + 32 : 0) + 16;
    parent.postMessage({ ayazPreviewHeight: height }, "*");
  });
  sizes.observe(root);
  sizes.observe(error);
});
</script></head><body><div id="ayaz-root" style="display:flow-root"></div>
<pre id="ayaz-error" style="color:#b91c1c;white-space:pre-wrap;margin:16px"></pre>
<script type="module" src="${src}"></script></body></html>`;

// The component's path relative to the root, or undefined. Real paths, so a symlink cannot lead outside.
function component(name) {
  try {
    const abs = fs.realpathSync(path.resolve(root, name));
    if (abs.startsWith(root + path.sep) && /\.(tsx|jsx|vue)$/.test(abs) && fs.statSync(abs).isFile()) {
      return path.relative(root, abs).split(path.sep).join("/");
    }
  } catch {
    // no such file
  }
}

let dev;
const plugin = {
  name: "ayaz-preview",
  resolveId: (id) => (id.startsWith(ID) ? "\0" + id : undefined),
  load(id) {
    if (!id.startsWith("\0" + ID)) {
      return;
    }
    // ".js" at the end so no framework plugin takes the virtual module for a component.
    const file = component(Buffer.from(id.slice(ID.length + 1, -3), "base64url").toString());
    if (file) {
      return entry(file, dev);
    }
  },
  configureServer(server) {
    dev = server;
    server.middlewares.use(async (req, res, next) => {
      // Every request, not only the page: a foreign Host is DNS rebinding and must not read any source.
      const { port } = server.httpServer.address();
      const host = req.headers.host ?? req.headers[":authority"];
      if (host !== `127.0.0.1:${port}` && host !== `localhost:${port}`) {
        res.statusCode = 403;
        return res.end("forbidden host");
      }
      // The request is handled inside a try: a throw here ("GET //" is no URL) would be unhandled and end the server.
      try {
        const url = new URL(req.url, "http://localhost");
        if (url.pathname !== PAGE) {
          return next();
        }
        const file = component(url.searchParams.get("file") ?? "");
        if (!file) {
          res.statusCode = 404;
          return res.end("no such component");
        }
        const src = `/@id/${ID}${Buffer.from(file).toString("base64url")}.js`;
        const html = await server.transformIndexHtml(req.url, PAGE_HTML(src));
        res.setHeader("Content-Type", "text/html");
        res.end(html);
      } catch (e) {
        next(e);
      }
    });
  },
};

// Vite before 8 takes port 0 for "unset" and grabs 5173, which the user's own dev server wants.
const freePort = await new Promise((resolve, reject) => {
  const probe = net.createServer().on("error", reject);
  probe.listen(0, "127.0.0.1", () => {
    const { port } = probe.address();
    probe.close(() => resolve(port));
  });
});

const server = await createServer({
  root,
  base: "/",
  plugins: [plugin],
  // Own cache outside the project, so a dev server the user already runs is not disturbed.
  cacheDir: path.join(os.tmpdir(), "ayaz-preview", createHash("sha1").update(root).digest("hex").slice(0, 12)),
  optimizeDeps: { include: deps.vue ? ["vue"] : ["react", "react-dom/client"] },
  server: { host: "127.0.0.1", port: freePort, strictPort: false, open: false },
});
await server.listen();
const scheme = server.config.server.https ? "https" : "http";
const { address, port } = server.httpServer.address();
console.log(`READY ${scheme}://${address}:${port}${PAGE}`);
// Ayaz holds our stdin: when it dies, even by a crash, the server must not stay behind.
process.stdin.on("end", () => process.exit()).resume();
