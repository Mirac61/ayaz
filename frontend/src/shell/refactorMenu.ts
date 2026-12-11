// The editor's right-click menu: IntelliJ's refactor group, but every entry runs a command (ADR-0010).
import { AlignLeft, CornerUpLeft, ListChecks, Pencil, Scissors, Wand2 } from "lucide-react";
import type { MenuItem } from "../ui/ui";

export function refactorMenu(hasServer: boolean, run: (id: string, arg?: string) => void): MenuItem[] {
  const items: MenuItem[] = [];
  if (hasServer) {
    items.push(
      { label: "Refactor", heading: true },
      { label: "Rename symbol…", icon: Pencil, hint: "<Space>cr", run: () => run("lsp.rename") },
      { label: "Extract…", icon: Scissors, hint: "<Space>ce", run: () => run("lsp.codeAction", "refactor.extract") },
      { label: "Inline…", icon: CornerUpLeft, run: () => run("lsp.codeAction", "refactor.inline") },
      { label: "Rewrite…", icon: Wand2, run: () => run("lsp.codeAction", "refactor.rewrite") },
      { label: "All code actions…", icon: ListChecks, hint: "<Space>ca", run: () => run("lsp.codeAction") },
      { separator: true, label: "-" },
    );
  }
  items.push({ label: "Format document", icon: AlignLeft, hint: "<Space>cf", run: () => run("lsp.format") });
  return items;
}
