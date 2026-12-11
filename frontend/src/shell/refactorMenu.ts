// The editor's right-click menu: IntelliJ's refactor actions, but every entry runs a command (ADR-0010).
import { AlignLeft, CornerUpLeft, ListChecks, Pencil, Scissors, Wand2 } from "lucide-react";
import { isMac } from "../core/keymap";
import type { MenuItem } from "../ui/ui";
import { prettyKeys } from "./commandText";

export function refactorMenu(hasServer: boolean, run: (id: string, arg?: string) => void, mac = isMac): MenuItem[] {
  const key = (keys: string) => prettyKeys(keys, mac);
  const items: MenuItem[] = [];
  if (hasServer) {
    items.push(
      { label: "Rename symbol…", icon: Pencil, hint: key("<Space>cr"), run: () => run("lsp.rename") },
      {
        label: "Extract…",
        icon: Scissors,
        hint: key("<Space>ce"),
        run: () => run("lsp.codeAction", "refactor.extract"),
      },
      { label: "Inline…", icon: CornerUpLeft, run: () => run("lsp.codeAction", "refactor.inline") },
      { label: "Rewrite…", icon: Wand2, run: () => run("lsp.codeAction", "refactor.rewrite") },
      { label: "All code actions…", icon: ListChecks, hint: key("<Space>ca"), run: () => run("lsp.codeAction") },
      { separator: true, label: "-" },
    );
  }
  items.push({ label: "Format document", icon: AlignLeft, hint: key("<Space>cf"), run: () => run("lsp.format") });
  return items;
}
