import { afterAll, beforeAll, expect, test } from "vitest";

// Node modules through a variable import, as in core/__tests__/tasks.test.ts: the app's tsconfig has no Node types.
declare const process: { env: Record<string, string> };
const node = (m: string) => import(/* @vite-ignore */ m);
const { spawn } = await node("node:child_process");
const { default: fs } = await node("node:fs");
const { default: http } = await node("node:http");
const { default: os } = await node("node:os");
const { default: path } = await node("node:path");

const { fileURLToPath } = await node("node:url");
const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, "../../../../internal/preview/preview.mjs");
const modules = path.resolve(here, "../../../node_modules");

const files: Record<string, string> = {
  "package.json": `{"type":"module","dependencies":{"react":"*","react-dom":"*"}}`,
  "index.html": `<div id="root"></div><script type="module" src="/src/main.tsx"></script>`,
  "src/main.tsx": `import "./theme";`,
  "src/theme.ts": `import "./brand.css";`,
  "src/brand.css": `button { color: red; }`,
  // Vite's own host check would answer first; without it only the script's check is left
  "vite.config.js": `export default { server: { allowedHosts: true } };`,
  "src/Two.tsx": `export function Tabs() { return null; }\nexport function Panel() { return null; }`,
  "src/List.tsx": `function Tabs() {}\nfunction Panel() {}\nexport { Tabs, Panel as Side };`,
  "src/Button.tsx": `export default function Button() { return <button>Save</button>; }`,
};

let tmp: string;
let root: string;
let server: any;
let url: URL;
let before: unknown;

const snapshot = () =>
  fs
    .readdirSync(root, { recursive: true, encoding: "utf8" })
    .filter((f: string) => !f.startsWith("node_modules") && fs.statSync(path.join(root, f)).isFile())
    .sort()
    .map((f: string) => [f, fs.readFileSync(path.join(root, f), "utf8")]);

// http.get, because fetch does not let a test set the Host header.
const get = (target: string, host = url.host) =>
  new Promise<{ status: number; body: string }>((resolve, reject) => {
    http
      .get({ host: "127.0.0.1", port: url.port, path: target, headers: { host } }, (res: any) => {
        let body = "";
        res.on("data", (d: string) => (body += d));
        res.on("end", () => resolve({ status: res.statusCode!, body }));
      })
      .on("error", reject);
  });
const page = (file: string) => get(`${url.pathname}?file=${encodeURIComponent(file)}`);
const entry = (file: string) =>
  get(`/@id/virtual:ayaz-preview/${btoa(file).replace(/=/g, "").replace(/\+/g, "-").replace(/\//g, "_")}.js`);

beforeAll(async () => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), "ayaz-preview-test-"));
  root = path.join(tmp, "app");
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(root, name)), { recursive: true });
    fs.writeFileSync(path.join(root, name), text);
  }
  fs.symlinkSync(modules, path.join(root, "node_modules"));
  fs.writeFileSync(path.join(tmp, "Outside.tsx"), "export default () => null;");
  fs.symlinkSync(path.join(tmp, "Outside.tsx"), path.join(root, "src/Link.tsx"));

  before = snapshot();
  // TMPDIR: the Vite cache lands in this test's folder, where it can be checked and is removed with it
  server = spawn("node", [script, root], { env: { ...process.env, TMPDIR: tmp } });
  url = await new Promise<URL>((resolve, reject) => {
    let log = "";
    const read = (d: string) => {
      log += d;
      const ready = /READY (\S+)/.exec(log)?.[1];
      if (ready) {
        resolve(new URL(ready));
      }
    };
    server.stdout.on("data", read);
    server.stderr.on("data", read);
    server.on("exit", () => reject(new Error(log)));
  });
}, 30_000);

afterAll(() => {
  server?.kill();
  fs.rmSync(tmp, { recursive: true, force: true });
});

test("serves the page and the component on 127.0.0.1, leaving the project unchanged", async () => {
  expect(url.hostname).toBe("127.0.0.1");
  const html = await page("src/Button.tsx");
  expect(html.status).toBe(200);
  expect(html.body).toContain("ayaz-root");
  const virtual = await entry("src/Button.tsx");
  expect(virtual.body).toContain("Button.tsx");
  // loaded only by a file that the app's entry imports
  expect(virtual.body).toContain("brand.css");
  const module = await get("/src/Button.tsx");
  expect(module.status).toBe(200);
  expect(module.body).toContain("Save");
  expect(snapshot()).toEqual(before);
  expect(fs.existsSync(path.join(tmp, "ayaz-preview"))).toBe(true);
});

test("refuses files outside the root, also through a symlink", async () => {
  expect((await page("../Outside.tsx")).status).toBe(404);
  expect((await page("src/Link.tsx")).status).toBe(404);
  expect((await entry("src/Link.tsx")).body).not.toContain("Outside");
});

test("without a default export, takes the first one in the source", async () => {
  expect((await entry("src/Two.tsx")).body).toContain(`["Tabs","Panel"]`);
  expect((await entry("src/List.tsx")).body).toContain(`["Tabs","Side"]`);
  expect((await entry("src/Button.tsx")).body).toContain("mod.default ??");
});

test("survives a request that is no URL", async () => {
  expect((await get("//")).status).toBeGreaterThanOrEqual(400);
  expect((await page("src/Button.tsx")).status).toBe(200);
});

test("refuses a foreign Host header", async () => {
  const bad = `evil.example:${url.port}`;
  expect(await get(`${url.pathname}?file=src/Button.tsx`, bad)).toEqual({ status: 403, body: "forbidden host" });
  expect((await get("/src/Button.tsx", bad)).status).toBe(403);
});

test("exits when its stdin closes", async () => {
  const gone = new Promise((resolve) => server.on("exit", resolve));
  server.stdin.end();
  await gone;
});

test("never leaves the port to Vite, which takes 5173 before version 8", async () => {
  // a stand-in for Vite that only reports the port the script asked for
  const fake = path.join(tmp, "fake");
  const vite = path.join(fake, "node_modules/vite");
  fs.mkdirSync(vite, { recursive: true });
  fs.writeFileSync(path.join(fake, "package.json"), "{}");
  fs.writeFileSync(
    path.join(vite, "package.json"),
    `{"type":"module","exports":{".":"./index.js","./package.json":"./package.json"}}`,
  );
  fs.writeFileSync(
    path.join(vite, "index.js"),
    `export async function createServer(config) {
      return {
        config: { server: {} },
        httpServer: { address: () => ({ address: "127.0.0.1", port: 1 }) },
        listen: async () => console.log("PORT " + config.server.port),
      };
    }`,
  );
  const child = spawn("node", [script, fake]);
  const port = await new Promise<number>((resolve, reject) => {
    let log = "";
    child.stdout.on("data", (d: string) => {
      log += d;
      const found = /PORT (\d+)/.exec(log)?.[1];
      if (found) {
        resolve(Number(found));
      }
    });
    child.on("exit", () => reject(new Error(log)));
  });
  child.kill();
  expect(port).toBeGreaterThan(0);
});
