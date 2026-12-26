// Commands of the window itself: quit, updates, What's new, the docs and the message history.
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { notify, type ToastKind } from "../../core/notifications";
import { updaterStore } from "../../core/updater";
import { bang, errText, type Ctx } from "./context";
import { settingsDraft } from "../pages";

// The window state these commands change lives in the Workbench.
export interface AppOps {
  quit(force: boolean): void;
  saveNow(): void;
  openDocs(docId: string | boolean): void;
  setShowUpdateDialog(v: boolean): void;
  setShowWhatsNew(v: boolean): void;
  setZen(updater: (zen: boolean) => boolean): void;
}

export function appCommands({ ed, say, fail, setPicker, run }: Ctx, ops: AppOps): Command[] {
  const { openDocs, quit, saveNow, setZen, setShowUpdateDialog, setShowWhatsNew } = ops;
  return [
    {
      id: "view.zen",
      title: "Toggle Zen mode (<Space>uz, :zen)",
      run() {
        setZen((z) => {
          const next = !z;
          say(next ? "Zen mode on (exit with <Space>uz)" : "Zen mode off");
          return next;
        });
      },
    },
    {
      id: "ayaz.checkForUpdates",
      title: "Ayaz: Check for updates (:checkupdate)",
      async run() {
        say("Checking for updates...");
        try {
          const res = await updaterStore.check(true);
          if (res && res.available) {
            setShowUpdateDialog(true);
            say(`Update v${res.latestVersion} available!`);
          } else {
            say(`Ayaz is up to date (v${res?.currentVersion || "0.5.0"})`);
          }
        } catch (e) {
          fail(`Update check failed: ${e instanceof Error ? e.message : String(e)}`);
        }
      },
    },
    { id: "ayaz.whatsNew", title: "What's new in Ayaz (Feature highlights)", run: () => setShowWhatsNew(true) },
    { id: "app.quit", title: "Close window (:qa)", run: (a) => quit(bang(a).force) },
    {
      id: "app.quitAllSave",
      title: "Save all and close window (:wqa)",
      run: async (a) => {
        const force = bang(a).force;
        try {
          if (!force && settingsDraft.dirty) {
            await settingsDraft.save();
          }
          for (const b of ed.buffers.dirty()) {
            await ed.buffers.save(b, force);
            say(`"${b.path}" written`);
          }
          ed.emit();
        } catch (e) {
          return fail(errText(e));
        }
        if (!force && ed.anyUnnamedText()) {
          return fail("Unsaved text in [No Name] (add ! to discard)");
        }
        if (!force && settingsDraft.dirty) {
          return fail("Unsaved changes in Settings (add ! to discard)");
        }
        saveNow();
        await backend.closeWindow();
      },
    },
    {
      id: "app.docs",
      title: "Docs (<F1>, :help, :help <topic>)",
      async run(a) {
        if (a) {
          const doc = (await import("../../docs/docsData")).findDoc(a);
          if (doc) {
            openDocs(doc.id);
          } else {
            run("app.docsTopics", a);
          }
        } else {
          openDocs(true);
        }
      },
    },
    {
      id: "app.docsTopics",
      title: "Docs: find topic",
      run: (a) =>
        setPicker({
          title: "Docs",
          initial: a,
          selectInitial: "all",
          placeholder: "Filter topics",
          async query(q) {
            const ql = q.toLowerCase();
            const { DOC_ITEMS } = await import("../../docs/docsData");
            return DOC_ITEMS.filter((d) => d.title.toLowerCase().includes(ql) || d.id.includes(ql)).map((d) => ({
              label: d.title,
              hint: d.id,
            }));
          },
          pick: (it) => openDocs(it.hint ?? true),
        }),
    },
    {
      id: "app.messages",
      title: "Message history (:messages)",
      run: () =>
        setPicker({
          title: "Messages",
          placeholder: "Filter messages",
          footer: "Enter copies the message",
          async query(q) {
            const ql = q.toLowerCase();
            const now = Date.now();
            return notify.history
              .filter((m) => m.text.toLowerCase().includes(ql))
              .map((m) => ({ label: m.text, icon: KIND_ICON[m.kind], hint: ago(now - m.timestamp) }));
          },
          pick: (it) =>
            void backend.copy(it.label).then(
              () => say("Message copied"),
              (e) => fail(errText(e)),
            ),
        }),
    },
  ];
}

// Nerd Font glyphs in the toasts' own colours (UI rules: no new colours).
const KIND_ICON: Record<ToastKind, [string, string]> = {
  info: ["\uf05a", "var(--accent)"],
  success: ["\uf058", "var(--git-add)"],
  warning: ["\uf071", "var(--warning)"],
  error: ["\uf057", "var(--error)"],
};

export function ago(ms: number): string {
  const s = Math.round(ms / 1000);
  if (s < 60) {
    return "just now";
  }
  const m = Math.round(s / 60);
  return m < 60 ? `${m} min ago` : `${Math.round(m / 60)} h ago`;
}
