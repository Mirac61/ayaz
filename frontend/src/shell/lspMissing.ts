/** True the first time `lang` is reported missing; remembers it in `told`. */
export function firstMissing(told: Set<string>, lang: string): boolean {
  if (told.has(lang)) {
    return false;
  }
  told.add(lang);
  return true;
}

interface MissingToast {
  warn(text: string, duration: number, action?: { label: string; run(): void }): void;
}

// The warning for a server that is not installed: with an "Install" button when one command of a package tool does it
// and that tool is there, else the advice as text. `install` runs the command; `alive` is false once the window is gone.
export function warnMissing(
  notify: MissingToast,
  s: { lang: string; command: string },
  hint: string,
  how: { tool: string; cmd: string } | null,
  hasTool: (name: string) => Promise<boolean>,
  install: (lang: string, cmd: string) => void,
  alive: () => boolean = () => true,
): void {
  const text = `${s.command} not found in PATH, no language features from it. Install: ${hint}`;
  if (!how) {
    return notify.warn(text, 4500);
  }
  void hasTool(how.tool).then(
    (has) => {
      if (!alive()) {
        return;
      }
      if (has) {
        // in a terminal you can watch; when it ends the server is looked for again
        notify.warn(text, 12000, { label: "Install", run: () => install(s.lang, how.cmd) });
      } else {
        notify.warn(`${text} (needs ${how.tool}, which is not in PATH)`, 4500);
      }
    },
    () => alive() && notify.warn(text, 4500),
  );
}
