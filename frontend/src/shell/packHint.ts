// A language without its pack has colors only: say so once per device, with the way to the pack.
import { hasPackFor } from "../lang/packs";
import { extOf } from "../lang/ext";

const OFFERS = [
  { id: "python", name: "Python", extensions: ["py", "pyi", "pyw"], gives: "language server, formatter, debugger or tests" },
  { id: "rust", name: "Rust", extensions: ["rs"], gives: "language server or debugger" },
  {
    id: "cpp",
    name: "C/C++",
    extensions: ["c", "h", "cc", "cpp", "cxx", "hh", "hpp", "hxx"],
    gives: "language server, formatter or debugger",
  },
  { id: "java", name: "Java", extensions: ["java"], gives: "language server" },
  { id: "csharp", name: "C#", extensions: ["cs"], gives: "language server or debugger" },
];

interface Toast {
  warn(text: string, duration: number, action: { label: string; run(): void }): void;
}

export function offerPack(path: string, notify: Toast, open: () => void): void {
  const ext = extOf(path);
  const offer = OFFERS.find((o) => o.extensions.includes(ext));
  const key = offer && `ayaz.packHint.${offer.id}`;
  if (!offer || !key || hasPackFor(ext) || localStorage.getItem(key)) {
    return;
  }
  localStorage.setItem(key, "1");
  notify.warn(`${offer.name} is now a language pack. Without it there are colors only: no ${offer.gives}.`, 0, {
    label: `Get the ${offer.name} pack`,
    run: open,
  });
}

// Settings is a window of its own on the same origin, so localStorage carries the wish for a section over to it.
export const PANEL_KEY = "ayaz.settingsPanel";

export const requestLanguagesPanel = () => localStorage.setItem(PANEL_KEY, "languages");

export const languagesPanelRequested = () => localStorage.getItem(PANEL_KEY) === "languages";

export const clearPanelRequest = () => localStorage.removeItem(PANEL_KEY);
