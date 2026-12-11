// The editor's right-click menu: IntelliJ's refactor submenu, but every entry runs a command (ADR-0010).
import type { MenuItem } from "../ui/ui";

export function refactorMenu(hasServer: boolean, run: (id: string, arg?: string) => void): MenuItem[] {
  const items: MenuItem[] = [];
  if (hasServer) {
    items.push({
      label: "Refactor",
      submenu: [
        { label: "Rename symbol…", hint: "<Space>cr", run: () => run("lsp.rename") },
        { label: "Extract…", hint: "<Space>ce", run: () => run("lsp.codeAction", "refactor.extract") },
        { label: "Inline…", run: () => run("lsp.codeAction", "refactor.inline") },
        { label: "Rewrite…", run: () => run("lsp.codeAction", "refactor.rewrite") },
        { separator: true, label: "-" },
        { label: "All code actions…", hint: "<Space>ca", run: () => run("lsp.codeAction") },
      ],
    });
  }
  items.push({ label: "Format document", hint: "<Space>cf", run: () => run("lsp.format") });
  return items;
}
