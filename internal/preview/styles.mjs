// The app's global styles for the preview page, and the /@fs URLs Vite serves them under.
import fs from "node:fs";
import path from "node:path";

// Vite wants /@fs/<absolute path>: a POSIX path already starts with /, a Windows drive (C:/…) does not.
export const fsUrl = (file) => "/@fs/" + file.replace(/^\//, "");

// A lone component misses the app's global styles: walk the imports from the app's entry and take every stylesheet.
// shortcut: imports found by regex and styles applied app-wide, switch to Vite's module graph if this picks up wrong files
export async function globalStyles(root, server) {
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
      styles.push(fsUrl(file));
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