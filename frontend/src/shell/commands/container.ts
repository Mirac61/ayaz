// Dev containers (app/container.go): open this folder in the container its devcontainer.json describes.
import { backend } from "../../core/backend";
import type { Command } from "../../core/commands";
import { isRemoteMode } from "../../core/nativeBridge";
import { notify } from "../../core/notifications";
import { errText, type Ctx } from "./context";

const TOAST = "container";

export function containerCommands({ ws, fail, setPicker }: Ctx): Command[] {
  const report = (e: unknown) => {
    notify.dismissKey(TOAST);
    fail(errText(e));
  };
  const start = async (config: string, hash: string, rebuild: boolean) => {
    const progress = (text: string) => notify.add({ text, kind: "info", duration: 0, key: TOAST, quiet: true });
    progress("Starting the dev container… (Dev container: Cancel start)");
    const off = backend.onContainerOutput((line) => progress(`Dev container: ${line.slice(0, 160)}`));
    try {
      const warnings = await backend.containerOpen(ws.id, config, hash, rebuild);
      notify.dismissKey(TOAST);
      warnings.forEach((w) => notify.warn(w, 0));
    } catch (e) {
      report(e);
    } finally {
      off();
    }
  };
  const open = async (config: string, rebuild: boolean) => {
    const plan = await backend.containerInspect(ws.id, config);
    if (plan.trusted && !rebuild) {
      return start(config, plan.hash, false);
    }
    const go = rebuild ? "Rebuild and start (what is only inside the container is lost)" : "Start the container";
    setPicker({
      title: config,
      footer: "Enter on the first row starts, Esc cancels. Asked again when the files change.",
      query: async () => [go, ...plan.lines].map((label) => ({ label })),
      pick: (it) => void (it.label === go && start(config, plan.hash, rebuild)),
    });
  };
  const run = (rebuild: boolean) => async () => {
    if (isRemoteMode()) {
      return fail("Not available in a remote window");
    }
    try {
      const configs = await backend.containerConfigs(ws.id);
      if (!configs.length) {
        return fail("No devcontainer.json in this folder");
      }
      if (configs.length === 1) {
        return await open(configs[0], rebuild);
      }
      setPicker({
        title: "Which dev container?",
        query: async (q) => configs.filter((c) => c.includes(q)).map((label) => ({ label })),
        pick: (it) => void open(it.label, rebuild).catch(report),
      });
    } catch (e) {
      report(e);
    }
  };
  return [
    { id: "container.open", title: "Dev container: Open this folder", run: run(false) },
    { id: "container.rebuild", title: "Dev container: Rebuild and open", run: run(true) },
    { id: "container.cancel", title: "Dev container: Cancel start", run: () => backend.containerCancel().catch(report) },
  ];
}
