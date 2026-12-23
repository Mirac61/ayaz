import { LanguageDescription, LanguageSupport } from "@codemirror/language";
import { extOf } from "./ext";
import { legacy, legacyLanguages, type Loader } from "./legacy";
import { typst } from "./typst";
import { packServerFor } from "./packs";
import { userServerFor } from "./userServers";

export { setUserServers, userServerCommand, type UserServer } from "./userServers";

// Extension → highlighter package and language server, one row per language: adding one is one line here.
// Packages load lazily so a Go file never pulls in the Java parser (ADR-0015). lsp: [LSP languageId, server name];
// the server name's command lives in app/lsp.go.
const cpp: Loader = () => import("@codemirror/lang-cpp").then((m) => m.cpp());
const js =
  (opts: { jsx?: boolean; typescript?: boolean }): Loader =>
  () =>
    import("@codemirror/lang-javascript").then((m) => m.javascript(opts));
const jsPlain = js({});
const python: Loader = () => import("@codemirror/lang-python").then((m) => m.python());
const yaml: Loader = () => import("@codemirror/lang-yaml").then((m) => m.yaml());
const html: Loader = () => import("@codemirror/lang-html").then((m) => m.html());
const csharp = legacy(() => import("@codemirror/legacy-modes/mode/clike").then((m) => m.csharp));
const xml: Loader = () => import("@codemirror/lang-xml").then((m) => m.xml());
const sql: Loader = () => import("@codemirror/lang-sql").then((m) => m.sql());
const php: Loader = () => import("@codemirror/lang-php").then((m) => m.php());
const vue: Loader = () => import("@codemirror/lang-vue").then((m) => m.vue());
const svelte: Loader = () => import("codemirror-lang-svelte").then((m) => m.svelte());
const elixir: Loader = () => import("codemirror-lang-elixir").then((m) => m.elixir());
const hcl: Loader = () => import("codemirror-lang-hcl").then((m) => m.hcl());
const nim: Loader = () => import("./nim").then((m) => new LanguageSupport(m.nim));
const shell = legacy(() => import("@codemirror/legacy-modes/mode/shell").then((m) => m.shell));
const latex = legacy(() => import("@codemirror/legacy-modes/mode/stex").then((m) => m.stex));
const typ: Loader = async () => new LanguageSupport(typst);
// id: the LSP languageId of a language whose server comes from a language pack.
const langs: Record<string, { load: Loader; lsp?: [string, string]; id?: string }> = {
  go: { load: () => import("@codemirror/lang-go").then((m) => m.go()), lsp: ["go", "gopls"] },
  c: { load: cpp, lsp: ["c", "clangd"] },
  h: { load: cpp, lsp: ["c", "clangd"] },
  cc: { load: cpp, lsp: ["cpp", "clangd"] },
  cpp: { load: cpp, lsp: ["cpp", "clangd"] },
  cxx: { load: cpp, lsp: ["cpp", "clangd"] },
  hh: { load: cpp, lsp: ["cpp", "clangd"] },
  hpp: { load: cpp, lsp: ["cpp", "clangd"] },
  hxx: { load: cpp, lsp: ["cpp", "clangd"] },
  js: { load: jsPlain, lsp: ["javascript", "ts"] },
  mjs: { load: jsPlain, lsp: ["javascript", "ts"] },
  jsx: { load: js({ jsx: true }), lsp: ["javascriptreact", "ts"] },
  ts: { load: js({ typescript: true }), lsp: ["typescript", "ts"] },
  tsx: { load: js({ typescript: true, jsx: true }), lsp: ["typescriptreact", "ts"] },
  html: { load: html, lsp: ["html", "html"] },
  htm: { load: html, lsp: ["html", "html"] },
  cshtml: { load: html },
  razor: { load: html },
  css: { load: () => import("@codemirror/lang-css").then((m) => m.css()), lsp: ["css", "css"] },
  json: { load: () => import("@codemirror/lang-json").then((m) => m.json()), lsp: ["json", "json"] },
  java: { load: () => import("@codemirror/lang-java").then((m) => m.java()), lsp: ["java", "jdtls"] },
  py: { load: python, id: "python" },
  pyi: { load: python, id: "python" },
  pyw: { load: python, id: "python" },
  rs: { load: () => import("@codemirror/lang-rust").then((m) => m.rust()), lsp: ["rust", "rust-analyzer"] },
  yaml: { load: yaml, lsp: ["yaml", "yaml"] },
  yml: { load: yaml, lsp: ["yaml", "yaml"] },
  toml: { load: legacy(() => import("@codemirror/legacy-modes/mode/toml").then((m) => m.toml)), lsp: ["toml", "taplo"] },
  sh: { load: shell },
  bash: { load: shell },
  zsh: { load: shell },
  sql: { load: sql },
  xml: { load: xml },
  axaml: { load: xml },
  xaml: { load: xml },
  csproj: { load: xml },
  props: { load: xml },
  targets: { load: xml },
  slnx: { load: xml },
  cs: { load: csharp, lsp: ["csharp", "roslyn"] },
  svg: { load: xml },
  php: { load: php },
  vue: { load: vue, lsp: ["vue", "vue"] },
  svelte: { load: svelte, lsp: ["svelte", "svelte"] },
  ex: { load: elixir, lsp: ["elixir", "elixir"] },
  exs: { load: elixir, lsp: ["elixir", "elixir"] },
  nim: { load: nim, lsp: ["nim", "nim"] },
  nims: { load: nim, lsp: ["nim", "nim"] },
  nimble: { load: nim, lsp: ["nim", "nim"] },
  tf: { load: hcl, lsp: ["terraform", "terraform"] },
  tfvars: { load: hcl, lsp: ["terraform-vars", "terraform"] },
  // Non-Terraform HCL: colour only, terraform-ls must not see these files.
  hcl: { load: hcl },
  lua: {
    load: legacy(() => import("@codemirror/legacy-modes/mode/lua").then((m) => m.lua)),
    lsp: ["lua", "lua-language-server"],
  },
  dockerfile: {
    load: legacy(() => import("@codemirror/legacy-modes/mode/dockerfile").then((m) => m.dockerFile)),
    lsp: ["dockerfile", "dockerfile"],
  },
  containerfile: {
    load: legacy(() => import("@codemirror/legacy-modes/mode/dockerfile").then((m) => m.dockerFile)),
    lsp: ["dockerfile", "dockerfile"],
  },
  typ: { load: typ, lsp: ["typst", "tinymist"] },
  tex: { load: latex, lsp: ["latex", "texlab"] },
  md: {
    // GFM (Q7)
    load: () => import("@codemirror/lang-markdown").then((m) => m.markdown({ base: m.markdownLanguage, codeLanguages })),
    // link completion and broken-link diagnostics
    lsp: ["markdown", "marksman"],
  },
};

// Dockerfile / Containerfile may have no extension or variants like Dockerfile.dev, *.dockerfile.
const known = (k: string) => Object.prototype.hasOwnProperty.call(langs, k); // not "constructor", "toString", ...
const entryOf = (path: string) => {
  const k = keyOf(path);
  return known(k) ? langs[k] : undefined;
};
const keyOf = (path: string) => {
  if (path.startsWith("docs://")) {
    return "md";
  }
  const ext = extOf(path);
  if (ext && known(ext)) {
    return ext;
  }
  const name = path.slice(path.lastIndexOf("/") + 1).toLowerCase();
  if (known(name)) {
    return name;
  }
  if (
    name.startsWith("dockerfile.") ||
    name.endsWith(".dockerfile") ||
    name.startsWith("containerfile.") ||
    name.endsWith(".containerfile")
  ) {
    return "dockerfile";
  }
  return ext || name;
};
export const loadLanguage = (path: string): Promise<LanguageSupport | null> => entryOf(path)?.load() ?? Promise.resolve(null);

export const serverFor = (path: string): [lang: string, server: string] | undefined => {
  const ext = extOf(path);
  return (ext ? (userServerFor(ext) ?? packServerFor(ext)) : undefined) ?? entryOf(path)?.lsp;
};

export const languageIdFor = (path: string): string | undefined => serverFor(path)?.[0] ?? entryOf(path)?.id;

const names: Record<string, string[]> = {
  go: ["golang"],
  js: ["javascript"],
  ts: ["typescript"],
  cpp: ["c++"],
  cs: ["csharp", "c#"],
  md: ["markdown"],
  py: ["python"],
  rs: ["rust"],
  sh: ["shell"],
  yml: ["yaml"],
  typ: ["typst"],
  tex: ["latex"],
  toml: ["toml"],
  lua: ["lua"],
  dockerfile: ["docker", "containerfile"],
  ex: ["elixir"],
  tf: ["terraform"],
};

export const curatedKeys = Object.keys(langs);
for (const { name, keys, load } of legacyLanguages) {
  for (const key of keys) {
    langs[key] ??= { load };
  }
  const first = keys.find((k) => langs[k]?.load === load);
  if (first && name !== first) {
    names[first] = [...(names[first] ?? []), name];
  }
}

// Fenced code blocks in Markdown: info string → language. One entry per loader, so c/h/cc/cpp/hpp share one parser.
const byLoader = new Map<() => Promise<LanguageSupport>, string[]>();
for (const [ext, { load }] of Object.entries(langs)) {
  byLoader.set(load, [...(byLoader.get(load) ?? []), ext]);
}
export const codeLanguages: LanguageDescription[] = [...byLoader].map(([load, exts]) =>
  LanguageDescription.of({ name: exts[0], alias: [...exts, ...exts.flatMap((e) => names[e] ?? [])], load }),
);
