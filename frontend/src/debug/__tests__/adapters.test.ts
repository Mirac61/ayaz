import { expect, test } from "vitest";
import { dotnetAdapter, dotnetDll, goAdapter, lldbAdapter, pickAdapter, pythonAdapter } from "../adapters";

test("pickAdapter returns goAdapter for .go files with package directory as target", () => {
  const root = pickAdapter("main.go");
  expect(root.adapter.id).toBe("go");
  expect(root.adapter.binary).toBe("dlv");
  expect(root.adapter.adapterId).toBe("go");
  expect(root.target).toBe("");

  const sub = pickAdapter("pkg/server/server.go");
  expect(sub.adapter.id).toBe("go");
  expect(sub.target).toBe("pkg/server");
});

test("pickAdapter falls back to goAdapter for null, empty, or unknown extensions", () => {
  expect(pickAdapter(null)).toEqual({ adapter: goAdapter, target: "" });
  expect(pickAdapter("")).toEqual({ adapter: goAdapter, target: "" });
  expect(pickAdapter("README.md")).toEqual({ adapter: goAdapter, target: "" });
  expect(pickAdapter("test.txt")).toEqual({ adapter: goAdapter, target: "" });
});

test("goAdapter launch generates correct arguments", () => {
  expect(goAdapter.launch("/root/pkg/server", "/root")).toEqual({
    mode: "debug",
    program: "/root/pkg/server",
    cwd: "/root",
    console: "integratedTerminal",
  });
});

test("pickAdapter returns pythonAdapter for .py files with exact file as target", () => {
  const file = pickAdapter("script.py");
  expect(file.adapter.id).toBe("python");
  expect(file.adapter.binary).toBe("debugpy");
  expect(file.adapter.adapterId).toBe("python");
  expect(file.target).toBe("script.py");

  const nested = pickAdapter("src/app/main.py");
  expect(nested.adapter.id).toBe("python");
  expect(nested.target).toBe("src/app/main.py");
});

test("pythonAdapter launch generates correct arguments", () => {
  expect(pythonAdapter.launch("/root/script.py", "/root")).toEqual({
    request: "launch",
    program: "/root/script.py",
    cwd: "/root",
    console: "integratedTerminal",
  });
});

test("pickAdapter returns lldbAdapter for Rust (.rs) and C/C++ (.c, .cpp)", () => {
  const rs = pickAdapter("src/main.rs");
  expect(rs.adapter.id).toBe("lldb");
  expect(rs.adapter.binary).toBe("lldb-dap");
  expect(rs.adapter.adapterId).toBe("lldb-dap");
  expect(rs.target).toBe("target/debug");

  const c = pickAdapter("src/main.c");
  expect(c.adapter.id).toBe("lldb");
  expect(c.target).toBe("main");

  const cpp = pickAdapter("server.cpp");
  expect(cpp.adapter.id).toBe("lldb");
  expect(cpp.target).toBe("server");
});

test("lldbAdapter launch generates correct arguments", () => {
  expect(lldbAdapter.launch("/root/target/debug", "/root")).toEqual({
    request: "launch",
    program: "/root/target/debug",
    cwd: "/root",
    console: "integratedTerminal",
  });
});

test("pickAdapter maps C# and its markup files to coreclr", () => {
  for (const f of ["Web/Program.cs", "a.axaml", "a.razor"]) {
    expect(pickAdapter(f).adapter.id, f).toBe("coreclr");
  }
});

test("dotnetDll builds the bin path from the project file", () => {
  const fw = "<Project><PropertyGroup><TargetFramework>net10.0</TargetFramework></PropertyGroup></Project>";
  expect(dotnetDll("Web/Web.csproj", fw)).toBe("Web/bin/Debug/net10.0/Web.dll");
  expect(dotnetDll("Web/Web.csproj", "<TargetFrameworks>net10.0;net8.0</TargetFrameworks>")).toBe(
    "Web/bin/Debug/net10.0/Web.dll",
  );
  expect(dotnetDll("Web/Web.csproj", fw + "<AssemblyName>Site</AssemblyName>")).toBe("Web/bin/Debug/net10.0/Site.dll");
  expect(dotnetDll("App.csproj", fw)).toBe("bin/Debug/net10.0/App.dll");
  expect(() => dotnetDll("Web/Web.csproj", "<Project/>")).toThrow("No TargetFramework in Web/Web.csproj");
});

test("dotnetAdapter.resolve walks up to the csproj and checks the build exists", async () => {
  const tree: Record<string, { name: string; dir: boolean }[]> = {
    "Web/Pages": [{ name: "Index.cshtml.cs", dir: false }],
    Web: [{ name: "Web.csproj", dir: false }],
    "Web/bin/Debug/net10.0": [{ name: "Web.dll", dir: false }],
    "": [{ name: "Web", dir: true }],
  };
  const io = {
    list: async (d: string) => tree[d] ?? Promise.reject(new Error("nope")),
    read: async () => "<TargetFramework>net10.0</TargetFramework>",
  };
  expect(await dotnetAdapter.resolve!("Web/Pages/Index.cshtml.cs", io)).toBe("Web/bin/Debug/net10.0/Web.dll");
  delete tree["Web/bin/Debug/net10.0"];
  await expect(dotnetAdapter.resolve!("Web/Pages/Index.cshtml.cs", io)).rejects.toThrow("run dotnet build first");
  await expect(dotnetAdapter.resolve!("Other/a.cs", io)).rejects.toThrow("No .csproj above Other/a.cs");
});

test("dotnetAdapter.launch runs in the project folder with Development env", () => {
  const l = dotnetAdapter.launch("/r/Web/bin/Debug/net10.0/Web.dll", "/r") as any;
  expect(l.cwd).toBe("/r/Web");
  expect(l.env.ASPNETCORE_ENVIRONMENT).toBe("Development");
});

test("dotnetDll: an unclosed TargetFramework followed by many spaces stays fast", () => {
  const t0 = Date.now();
  expect(() => dotnetDll("a.csproj", `<!-- <TargetFramework>${" ".repeat(20000)} -->`)).toThrow("No TargetFramework");
  expect(Date.now() - t0).toBeLessThan(500);
});

test("dotnetDll: a commented-out TargetFramework is ignored, an unclosed comment runs to the end", () => {
  const fw = "<!-- <TargetFramework>net8.0</TargetFramework> --><TargetFramework>net10.0</TargetFramework>";
  expect(dotnetDll("Web/Web.csproj", fw)).toBe("Web/bin/Debug/net10.0/Web.dll");
  expect(() => dotnetDll("a.csproj", "<!-- <TargetFramework>net8.0</TargetFramework>")).toThrow("No TargetFramework");
});
