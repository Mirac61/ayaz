import { EditorView } from "@codemirror/view";
import { Check, ChevronDown } from "lucide-react";
import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type CSSProperties,
  type ReactNode,
} from "react";
import { backend, type Info } from "../core/backend";
import { baseKeymap, isMac, mergeKeymap, parseUserKeymap, withLeader } from "../core/keymap";
import {
  PACKAGE_MANAGERS,
  availableThemes,
  DEFAULTS,
  GHOST_ENDPOINTS,
  GHOST_PROVIDERS,
  loadSettings,
  parseSettings,
  settings as currentSettings,
  systemIsDark,
  themeList,
  type MdElement,
} from "../core/settings";
import {
  AUTH_LABELS,
  changedValues,
  fromSettings,
  MARKDOWN_SKINS,
  toChanges,
  WHICH_KEY_LAYOUTS,
  type FormValues,
} from "../core/settingsForm";
import { writeSettings } from "../core/settingsJsonc";
import { createState } from "../editor/editor";
import { copilot } from "../editor/copilot";
import { AyazLogo } from "./AyazLogo";
import { CopilotDialog, startCopilotSignIn } from "./CopilotDialog";
import { errText } from "./commands/context";
import { commandKeys, splitTitle } from "./commandText";
import { EX } from "./exList";
import { KeyBinding } from "./KeyBinding";
import { MdPreview, PREVIEW } from "./MdPreview";
import { Handle } from "./parts";
import { publishedCommands, type CommandInfo } from "./recentCommands";
import { fallbackCommands } from "./commandCatalogue";
import { SIDEBAR_W, clampSidebar, useSidebarWidth } from "./sidebarWidth";
import { ThemeGallery } from "./ThemeGallery";
import "./shell.css"; // the band, its file cell and the tools cell
import "./settingsPage.css";

// The settings window (Cmd+,): one page per category in the sidebar, plus the raw files for everything the form leaves
// alone. The form pages save settings.json; writeSettings rewrites only the edited values, so the comments stay.

const FILE = "settings.json";
const KEYMAP = "keymap.json";

const SECTIONS = [
  { id: "editor", title: "Editor", hint: "Text, indentation, saving and the package manager." },
  { id: "server", title: "Language server", hint: "What the server shows while you type." },
  { id: "window", title: "Window", hint: "Theme, layout and translucency." },
  { id: "themes", title: "Themes", hint: "Themes and icon packs, with the app as a preview." },
  { id: "markdown", title: "Markdown", hint: "How Markdown files open and look." },
  { id: "editing", title: "Editing", hint: "Modal or modeless typing." },
  { id: "agent", title: "Agent", hint: "How the coding agent signs in." },
  {
    id: "commands",
    title: "Commands",
    hint: `Every command with its keys, and the : lines. ${isMac ? "⌘K" : "Alt+K"} works like Space.`,
  },
  {
    id: "keymaps",
    title: "Keymaps",
    hint: "keymap.json as it is on disk: your bindings on top of the built-in keys, one entry per keys and command.",
  },
  {
    id: "json",
    title: "JSON file",
    hint: "settings.json as it is on disk. Comments and trailing commas are allowed; everything the form covers can be set here too.",
  },
] as const;
type Panel = (typeof SECTIONS)[number]["id"];

const shorten = (root: string) => root.replace(/^\/Users\/[^/]+/, "~").replace(/^\/home\/[^/]+/, "~");

// The Markdown elements the live view can render, with the words the page uses for them.
const MD_ROWS: readonly [MdElement, string, string][] = [
  ["headings", "Headings", "Hybrid hides the # marks."],
  ["text", "Text styles", "Bold, italic, strikethrough, inline code, quotes and rules."],
  ["links", "Links", "Hybrid shows the link text and hides the address."],
  ["lists", "Lists", "Bullets and checkboxes."],
  ["code", "Code blocks", "Hybrid hides the fences and shows a copy button."],
  ["tables", "Tables", "Hybrid draws a table; Editor keeps the pipes."],
  ["images", "Images", "Hybrid shows the picture instead of its path."],
];

// The categories of the Commands page, by the first part of a command id; an id no category names lands under "Other".
const GROUPS: readonly [title: string, prefixes: string[]][] = [
  ["Files and search", ["file", "find", "folder", "tree", "harpoon", "buffer"]],
  ["Editor and code", ["editor", "lsp", "qf", "link", "md", "prose"]],
  ["Git", ["git"]],
  ["Run, test and debug", ["task", "test", "debug"]],
  ["Terminal", ["term"]],
  ["Agent", ["agent"]],
  ["App and settings", ["app", "ayaz", "settings", "keymap"]],
  ["Window and view", ["window", "tab", "pane", "nav", "view", "theme", "browser"]],
];
const EX_GROUP = "Command line (:)";
const groupOf = (id: string) => GROUPS.find(([, prefixes]) => prefixes.includes(id.split(".")[0]))?.[0] ?? "Other";

// The commands a keymap.json may name, as the workbench publishes them; a fresh install uses the static catalogue.
function knownCommands(): (id: string) => boolean {
  const ids = new Set(catalogue().map((c) => c.id));
  return (id) => ids.size === 0 || ids.has(id);
}

// Settings can open from the start screen, before any workbench registered (and published) its commands.
let fallback: CommandInfo[] | null = null;
function catalogue(): CommandInfo[] {
  const published = publishedCommands();
  return published.length ? published : (fallback ??= fallbackCommands());
}

// Every command with its keys (the defaults plus keymap.json), then the ex lines; the filter matches all of it.
function CommandList({ keymap }: { keymap: string }) {
  const [filter, setFilter] = useState("");
  const rows = useMemo(() => {
    let user: ReturnType<typeof parseUserKeymap> = [];
    try {
      user = keymap ? parseUserKeymap(keymap, knownCommands()) : [];
    } catch {
      /* a broken or unknown keymap.json: the defaults still hold, the Keymaps page says why */
    }
    const defaults = baseKeymap(currentSettings().keymapPreset);
    const keys = withLeader(mergeKeymap(defaults, user), user);
    const commands = catalogue()
      .sort((a, b) => a.title.localeCompare(b.title))
      .map((c) => ({
        id: c.id,
        title: splitTitle(c.title).name,
        group: groupOf(c.id),
        keys: commandKeys(
          c.title,
          keys.filter((k) => k.command === c.id).map((k) => k.keys),
          isMac,
          defaults.filter((b) => b.command === c.id).map((b) => b.keys),
        ),
      }));
    return [...commands, ...EX.map(([cmd, title]) => ({ id: `:${cmd}`, title, group: EX_GROUP, keys: [] }))];
  }, [keymap, currentSettings().keymapPreset]);
  // The literal query matches titles and ids; only the key column reads "space" as ␣, so "lsp.workspaceSymbols" works.
  const raw = filter.trim().toLowerCase();
  const q = raw.replace(/space/g, "␣");
  const found = rows.filter((r) => {
    const name = `${r.title} ${r.id}`.toLowerCase();
    return name.includes(raw) || `${name} ${r.keys.join(" ")}`.toLowerCase().includes(q);
  });
  return (
    <div className="settings-commands">
      <div className="set-control">
        <input
          type="text"
          aria-label="Filter commands"
          placeholder="Filter by name, id or keys"
          value={filter}
          spellCheck={false}
          onChange={(e) => setFilter(e.target.value)}
        />
      </div>
      {[...GROUPS.map(([title]) => title), "Other", EX_GROUP].map((group) => {
        const own = found.filter((r) => r.group === group);
        return (
          own.length > 0 && (
            <section key={group}>
              <h2>{group}</h2>
              <ul className="settings-group" aria-label={group}>
                {own.map((r) => (
                  <li key={r.id} className="set-command">
                    <div className="set-copy">
                      <div className="set-label">{r.title}</div>
                      <div className="set-hint">{r.id}</div>
                    </div>
                    <div className="set-keys">
                      {r.keys.map((k) => (
                        <KeyBinding key={k} keys={k} />
                      ))}
                    </div>
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
      {!found.length && <p className="set-hint">No command matches.</p>}
    </div>
  );
}

// preview: a small look at the setting, beside the control and under the row when the window is narrow.
function Row({ label, hint, preview, children }: { label: string; hint?: string; preview?: ReactNode; children: ReactNode }) {
  return (
    <div className={preview ? "set-row has-preview" : "set-row"}>
      <div className="set-copy">
        <div className="set-label">{label}</div>
        {hint && <div className="set-hint">{hint}</div>}
      </div>
      <div className="set-control">{children}</div>
      {preview}
    </div>
  );
}

function Switch({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="set-switch" onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

function Text({
  label,
  value,
  placeholder,
  onChange,
}: {
  label: string;
  value: string;
  placeholder?: string;
  onChange(v: string): void;
}) {
  return (
    <input
      type="text"
      aria-label={label}
      value={value}
      placeholder={placeholder}
      spellCheck={false}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function Num({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: string;
  min: number;
  max: number;
  step?: number;
  onChange(v: string): void;
}) {
  return (
    <input
      aria-label={label}
      type="number"
      value={value}
      min={min}
      max={max}
      step={step}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

// The choice of one value: a button with the value and, open, a small list in the app's own style (the browser's native
// list is light and sits over the row below). Up and Down move, Enter picks, Esc and a click elsewhere close.
function Select<T extends string>({
  label,
  value,
  options,
  onChange,
  labelFor = (v) => v,
  disabled = false,
}: {
  label: string;
  value: T;
  options: readonly T[];
  onChange(v: T): void;
  labelFor?(v: T): string; // a friendly name for an id; the value itself by default
  disabled?: boolean; // shown but not editable, e.g. a value another page owns
}) {
  const [open, setOpen] = useState(false);
  const [cur, setCur] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) {
      return;
    }
    const off = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    document.addEventListener("mousedown", off);
    document.addEventListener("keydown", off);
    return () => {
      document.removeEventListener("mousedown", off);
      document.removeEventListener("keydown", off);
    };
  }, [open]);
  const show = () => {
    if (disabled) {
      return;
    }
    setCur(Math.max(0, options.indexOf(value)));
    setOpen(true);
  };
  // A clean external reload can disable this field while its list is open; the list must not stay interactive.
  useEffect(() => {
    if (disabled && open) {
      setOpen(false);
    }
  }, [disabled, open]);
  const choose = (o: T) => {
    setOpen(false);
    if (!disabled) {
      onChange(o);
    }
  };
  return (
    <div className="set-select" ref={box}>
      <button
        type="button"
        role="combobox"
        aria-label={label}
        aria-haspopup="listbox"
        aria-expanded={open}
        disabled={disabled}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            if (!open) {
              return show();
            }
            setCur((c) => (c + (e.key === "ArrowDown" ? 1 : options.length - 1)) % options.length);
          } else if (open && e.key === "Enter") {
            e.preventDefault();
            choose(options[cur]);
          }
        }}
      >
        <span>{labelFor(value)}</span>
        <ChevronDown />
      </button>
      {open && (
        <ul className="ui-menu set-select-list" role="listbox" aria-label={label}>
          {options.map((o, n) => (
            <li
              key={o}
              role="option"
              aria-selected={o === value}
              className={n === cur ? "cursor" : undefined}
              ref={(el) => {
                if (n === cur) {
                  el?.scrollIntoView({ block: "nearest" });
                }
              }}
              onMouseEnter={() => setCur(n)}
              onMouseDown={(e) => {
                e.preventDefault();
                choose(o);
              }}
            >
              <span>{labelFor(o)}</span>
              {o === value && <Check />}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// A raw page is the app's own editor: same theme, same keys, JSON highlighting, like the file opened in a pane.
function CodeEditor({ file, value, onChange }: { file: string; value: string; onChange(v: string): void }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(onChange);
  latest.current = onChange;
  const latestValue = useRef(value);
  latestValue.current = value;
  // The text the editor opens with. Reverting later arrives through the effect below, as an external change.
  const start = useRef({ file, state: value });
  if (start.current.file !== file) {
    start.current = { file, state: value };
  }

  useEffect(() => {
    let dead = false;
    void createState(file, start.current.state).then((state) => {
      if (dead || !host.current) {
        return;
      }
      const v = new EditorView({
        state,
        parent: host.current,
        dispatchTransactions: (trs, editor) => {
          editor.update(trs);
          if (trs.some((t) => t.docChanged)) {
            latest.current(editor.state.doc.toString());
          }
        },
      });
      if (v.state.doc.toString() !== latestValue.current) {
        v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: latestValue.current } });
      }
      view.current = v;
      v.focus();
    });
    return () => {
      dead = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [file]);

  useEffect(() => {
    const v = view.current;
    if (v && v.state.doc.toString() !== value) {
      v.dispatch({ changes: { from: 0, to: v.state.doc.length, insert: value } });
    }
  }, [value]);

  return <div className="settings-editor" ref={host} />;
}

export function SettingsPage({ ws }: { ws: Info }) {
  const files = useMemo(() => backend.files(ws.id), [ws.id]);
  const [text, setText] = useState(""); // the file as it is on disk
  const [mtime, setMtime] = useState(0);
  const [form, setForm] = useState<FormValues>(() => fromSettings(DEFAULTS));
  const [savedForm, setSavedForm] = useState<FormValues>(() => fromSettings(DEFAULTS));
  const [json, setJson] = useState("");
  const [keymapText, setKeymapText] = useState(""); // keymap.json as it is on disk
  const [keymap, setKeymap] = useState("");
  const [keymapMtime, setKeymapMtime] = useState(0);
  const [keymapLoaded, setKeymapLoaded] = useState(false);
  const [panel, setPanel] = useState<Panel>("editor");
  const [systemDark, setSystemDark] = useState(systemIsDark);
  const [note, setNote] = useState(""); // "Saved", briefly
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [removingPack, setRemovingPack] = useState(false);
  const removingPackRef = useRef(false);
  const [loaded, setLoaded] = useState(false);
  // Follow system is decided outside React (settings.ts also watches it for the paint); subscribe here for the form's
  // own displays, so the Window selector and the gallery show the new slot after a desktop switch.
  useEffect(() => {
    if (!form.themeFollowsSystem || typeof window.matchMedia !== "function") {
      return;
    }
    const media = window.matchMedia("(prefers-color-scheme: dark)");
    const on = () => setSystemDark(media.matches);
    on();
    media.addEventListener("change", on);
    return () => media.removeEventListener("change", on);
  }, [form.themeFollowsSystem]);
  // the agent's API key: whether one is in the keychain, what is being typed, what the keychain answered
  const [hasKey, setHasKey] = useState(false);
  const [keyInput, setKeyInput] = useState("");
  const [keyNote, setKeyNote] = useState("");
  const [keyPlace, setKeyPlace] = useState<"keychain" | "file">("keychain");
  useEffect(() => {
    backend.agentKeyHas().then(setHasKey, () => setHasKey(false));
    backend.agentKeyPlace().then(setKeyPlace, () => {});
  }, []);
  const saveKey = async () => {
    try {
      await backend.agentKeySet(keyInput.trim());
      setKeyInput("");
      setHasKey(true);
      setKeyNote("");
    } catch (e) {
      setKeyNote(e instanceof Error ? e.message : String(e));
    }
  };
  const removeKey = async () => {
    try {
      await backend.agentKeyClear();
      setHasKey(false);
      setKeyNote("");
    } catch (e) {
      setKeyNote(e instanceof Error ? e.message : String(e));
    }
  };
  // the ghost provider's key: it is bound to the endpoint's origin, so it is asked for and set with it.
  const [ghostHasKey, setGhostHasKey] = useState(false);
  const [ghostKeyInput, setGhostKeyInput] = useState("");
  const [ghostKeyNote, setGhostKeyNote] = useState("");
  const ghostEndpoint = form.ghostEndpoint.trim();
  useEffect(() => {
    if (!ghostEndpoint) {
      setGhostHasKey(false);
      return;
    }
    let alive = true;
    backend.ghostKeyHas(ghostEndpoint).then(
      (has) => alive && setGhostHasKey(has),
      () => alive && setGhostHasKey(false),
    );
    return () => {
      alive = false;
    };
  }, [ghostEndpoint]);
  const saveGhostKey = async () => {
    try {
      await backend.ghostKeySet(ghostEndpoint, ghostKeyInput.trim());
      setGhostKeyInput("");
      setGhostHasKey(true);
      setGhostKeyNote("");
    } catch (e) {
      setGhostKeyNote(e instanceof Error ? e.message : String(e));
    }
  };
  const removeGhostKey = async () => {
    try {
      await backend.ghostKeyClear();
      setGhostHasKey(false);
      setGhostKeyNote("");
    } catch (e) {
      setGhostKeyNote(e instanceof Error ? e.message : String(e));
    }
  };
  const copView = useSyncExternalStore(copilot.subscribe, copilot.getView);
  const [copilotNote, setCopilotNote] = useState("");
  useEffect(() => {
    if (panel !== "editing" || form.ghostProvider !== "copilot") {
      return;
    }
    const check = () => void copilot.check(ws.id, ws.root).catch(() => {});
    check();
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
  }, [panel, form.ghostProvider, ws.id, ws.root]);
  const [sidebarW, setSidebarW] = useSidebarWidth(); // the same width as the file tree, dragged the same way

  // Only the keys this session moved are written; a switch that is back where it was leaves its line alone.
  const changes = useMemo(() => toChanges(form), [form]);
  const edits = useMemo(() => changedValues(changes, toChanges(savedForm)), [changes, savedForm]);
  // The page that shows a file raw edits that file; the form pages edit settings.json through the form.
  const raw = panel === "json" ? FILE : panel === "keymaps" ? KEYMAP : "";
  const settingsDirty = json !== text || Object.keys(edits).length > 0;
  const dirty = raw === FILE ? json !== text : raw === KEYMAP ? keymap !== keymapText : Object.keys(edits).length > 0;
  const dirtyRef = useRef(false);
  dirtyRef.current = settingsDirty || keymap !== keymapText;
  const settingsDirtyRef = useRef(false);
  settingsDirtyRef.current = settingsDirty;
  const keymapDirtyRef = useRef(false);
  keymapDirtyRef.current = keymap !== keymapText;
  const keymapRef = useRef("");
  keymapRef.current = keymap;

  const set = <K extends keyof FormValues>(key: K, value: FormValues[K]) => setForm((f) => ({ ...f, [key]: value }));

  // The file on disk is the truth: the form, the JSON page and this window's styles follow it.
  const apply = useCallback((content: string, stamp: number) => {
    setText(content);
    setJson(content);
    setMtime(stamp);
    loadSettings(content);
    try {
      const values = fromSettings(parseSettings(content));
      setForm(values);
      setSavedForm(values);
      setProblem("");
    } catch (e) {
      const fallback = fromSettings(currentSettings()); // keep the last good values; the JSON page fixes the file
      setForm(fallback);
      setSavedForm(fallback);
      setProblem(e instanceof Error ? e.message : String(e));
    }
  }, []);

  const load = useCallback(async () => {
    try {
      const f = await files.readText(FILE);
      apply(f.content, f.mtime);
    } catch (e) {
      setProblem(`${FILE}: ${errText(e)}`);
    } finally {
      setLoaded(true);
    }
  }, [apply, files]);

  useEffect(() => {
    void load();
  }, [load]);

  const loadKeymap = useCallback(
    async (auto = false) => {
      const draft = keymapRef.current;
      try {
        const f = await files.readText(KEYMAP);
        // An automatic reload that lost the race to a keystroke keeps the draft; Revert passes auto=false.
        if (auto && keymapRef.current !== draft) {
          return;
        }
        setKeymapText(f.content);
        setKeymap(f.content);
        setKeymapMtime(f.mtime);
      } catch (e) {
        setProblem(`${KEYMAP}: ${errText(e)}`);
      } finally {
        setKeymapLoaded(true);
      }
    },
    [files],
  );

  // keymap.json is read when a page that needs it opens, not with the window.
  useEffect(() => {
    if ((panel === "keymaps" || panel === "commands") && !keymapLoaded) {
      void loadKeymap();
    }
  }, [keymapLoaded, loadKeymap, panel]);

  // A save from another window, or the file edited on disk: follow it, unless there are unsaved edits here.
  useEffect(
    () =>
      backend.onConfigChanged((file) => {
        if (file === FILE && !settingsDirtyRef.current) {
          void load();
        } else if (file === KEYMAP && !keymapDirtyRef.current) {
          void loadKeymap(true); // a save in another window: Commands shows the new bindings, a draft here stays
        }
      }),
    [load, loadKeymap],
  );

  const save = useCallback(async () => {
    if (busy) {
      return;
    }
    let next: string;
    try {
      next = raw === KEYMAP ? keymap : raw === FILE ? json : writeSettings(text, edits);
      if (raw === KEYMAP) {
        parseUserKeymap(next, knownCommands()); // the app's keymap parser reads it after the save
      } else {
        parseSettings(next); // the form's ranges and the JSON page's syntax, before anything is written
      }
    } catch (e) {
      setProblem(e instanceof Error ? e.message : String(e));
      return;
    }
    setBusy(true);
    setProblem("");
    try {
      const stamp = await files.writeText(raw || FILE, next, raw === KEYMAP ? keymapMtime : mtime);
      if (raw === KEYMAP) {
        setKeymapText(next);
        setKeymap(next);
        setKeymapMtime(stamp);
      } else {
        apply(next, stamp);
      }
      setNote("Saved");
    } catch (e) {
      setProblem(`${errText(e)}. Revert to load the file from disk.`);
    } finally {
      setBusy(false);
    }
  }, [apply, busy, edits, files, json, keymap, keymapMtime, mtime, raw, text]);

  // The Themes page applies at once, as every editor's theme picker does. Only the fields it moved are written, so
  // drafts on other pages stay drafts; the form keeps them and the saved baseline follows the file. Writes queue up:
  // a fast second click is carried out against the file the first one left, never dropped or written from stale text.
  const fileText = useRef(text);
  fileText.current = text;
  const fileJson = useRef(json);
  fileJson.current = json;
  const jsonRevision = useRef(0);
  const fileMtime = useRef(mtime);
  fileMtime.current = mtime;
  const savedRef = useRef(savedForm);
  savedRef.current = savedForm;
  const draftRef = useRef(form); // the form including clicks that are still queued
  draftRef.current = form;
  const writeChain = useRef<Promise<void>>(Promise.resolve());
  const editJson = (value: string) => {
    jsonRevision.current += 1;
    fileJson.current = value;
    setJson(value);
  };

  const applyFields = useCallback(
    (patch: Partial<FormValues>, only: readonly string[]) => {
      // A raw JSON draft is not in `form`: writing the file from `text` would throw the typed text away. The click
      // changes nothing, so a choice shown as applied can never be lost when that draft is saved later.
      if (fileJson.current !== fileText.current) {
        setProblem("The JSON file has unsaved edits. Save or revert them, then pick a theme.");
        return;
      }
      draftRef.current = { ...draftRef.current, ...patch };
      setForm(draftRef.current);
      writeChain.current = writeChain.current
        .then(async () => {
          if (fileJson.current !== fileText.current) {
            setProblem("The JSON file has unsaved edits. Save or revert them, then pick a theme.");
            return;
          }
          // The latest draft, not the click's snapshot: a queued slot change must not be undone by a later remove.
          const moved = changedValues(toChanges(draftRef.current), toChanges(savedRef.current));
          const changes = Object.fromEntries(Object.entries(moved).filter(([key]) => only.includes(key)));
          if (Object.keys(changes).length === 0) {
            return;
          }
          let next: string;
          let baseline: FormValues;
          try {
            next = writeSettings(fileText.current, changes);
            // Validated against the registry at write start: a removal while the write awaits must not make this throw.
            baseline = fromSettings(parseSettings(next));
          } catch (e) {
            setProblem(e instanceof Error ? e.message : String(e));
            return;
          }
          setBusy(true);
          setProblem("");
          const jsonAtWrite = fileJson.current;
          const revisionAtWrite = jsonRevision.current;
          try {
            const stamp = await files.writeText(FILE, next, fileMtime.current);
            fileText.current = next;
            fileMtime.current = stamp;
            savedRef.current = baseline;
            setText(next);
            if (jsonRevision.current === revisionAtWrite && fileJson.current === jsonAtWrite) {
              fileJson.current = next;
              setJson(next);
            }
            setMtime(stamp);
            setSavedForm(baseline);
            loadSettings(next);
            setNote("Saved");
          } catch (e) {
            setProblem(`${errText(e)}. Revert to load the file from disk.`);
          } finally {
            setBusy(false);
          }
        })
        .catch((e) => setProblem(errText(e))); // keep the chain alive for the next click
    },
    [files],
  );

  const pickTheme = (id: string) => applyFields({ theme: id }, ["theme"]);
  const followSystem = (on: boolean) => applyFields({ themeFollowsSystem: on }, ["themeFollowsSystem"]);
  const setSlot = (slot: "light" | "dark", id: string) =>
    applyFields(slot === "light" ? { themeLight: id } : { themeDark: id }, [slot === "light" ? "themeLight" : "themeDark"]);
  const pickIconPack = (id: string) => applyFields({ iconPack: id }, ["iconPack"]);
  const pickThemeAndIcons = (id: string, slot?: "light" | "dark") => {
    if (slot === "light") {
      applyFields({ themeLight: id, iconPack: id }, ["themeLight", "iconPack"]);
    } else if (slot === "dark") {
      applyFields({ themeDark: id, iconPack: id }, ["themeDark", "iconPack"]);
    } else {
      applyFields({ theme: id, iconPack: id }, ["theme", "iconPack"]);
    }
  };
  const setGlass = (on: boolean) => applyFields({ glass: on }, ["glass"]);

  // Remove may not delete a pack while the raw page holds an unsaved draft: the fallback could not be written.
  const removePack = async (id: string) => {
    if (fileJson.current !== fileText.current) {
      setProblem("The JSON file has unsaved edits. Save or revert them before removing a pack.");
      return false;
    }
    if (removingPackRef.current) {
      return false;
    }
    removingPackRef.current = true;
    setRemovingPack(true);
    try {
      await backend.removeThemePack(id);
      return true;
    } catch (e) {
      setProblem(errText(e));
      removingPackRef.current = false;
      setRemovingPack(false);
      return false;
    }
  };

  // The window closes on Cmd+W and on its close button. Go asks this page first (bindWindow hooks the window for the
  // workspace files() opens), so without an answer here the settings window could never be closed. Unsaved edits get
  // one more try before they go, like the workbench's second close.
  const lastClose = useRef(0);
  const requestClose = useCallback(() => {
    if (!dirtyRef.current) {
      void backend.closeWindow();
      return;
    }
    const now = Date.now();
    if (now - lastClose.current < 4000) {
      void backend.closeWindow();
      return;
    }
    lastClose.current = now;
    setProblem("Unsaved changes. Close again to discard them.");
  }, []);
  const closeRef = useRef(requestClose);
  closeRef.current = requestClose;

  useEffect(() => backend.onCloseRequest(ws.id, () => closeRef.current()), [ws.id]);

  const saveRef = useRef(save);
  saveRef.current = save;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!e.metaKey && !e.ctrlKey) {
        return;
      }
      const key = e.key.toLowerCase();
      if (key === "w") {
        e.preventDefault();
        closeRef.current();
      } else if (key === "s") {
        e.preventDefault();
        void saveRef.current();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  useEffect(() => {
    if (note !== "Saved") {
      return;
    }
    const t = setTimeout(() => setNote(""), 1500);
    return () => clearTimeout(t);
  }, [note]);

  // Leaving the form for the raw file carries unsaved form edits over as JSON; a valid draft comes back into the form.
  const openJson = () => {
    try {
      const draft = Object.keys(edits).length ? writeSettings(text, edits) : text;
      parseSettings(draft);
      setJson(draft);
    } catch {
      setJson(text); // a half-typed number stays in the form, not as null in the file
    }
  };

  const select = (next: Panel) => {
    if (removingPackRef.current || next === panel) {
      return;
    }
    if (next === "json") {
      openJson();
    } else if (panel === "json") {
      try {
        setForm(fromSettings(parseSettings(json)));
      } catch {
        /* a broken draft stays in the JSON page, the banner says why */
      }
    }
    setPanel(next);
  };

  const revert = () => {
    setNote("");
    if (raw === KEYMAP) {
      void loadKeymap();
      return;
    }
    void load();
  };

  const themes = availableThemes();
  const themeLabels = new Map(themeList().map((t) => [t.id, t.label])); // the Window dropdown shows names, not ids
  const footer = busy ? "Saving…" : dirty ? (problem ? "Not saved" : "Unsaved changes") : note;
  const shown = raw || FILE;
  const at = `${shorten(ws.root)}/${shown}`;
  const section = SECTIONS.find((s) => s.id === panel) ?? SECTIONS[0];

  return (
    <div className="settings-page" style={{ "--sidebar-w": `${sidebarW}px` } as CSSProperties}>
      <header className="titlebar settings-bar">
        <div className="titlebar-left">
          <span className="settings-title">
            <AyazLogo size={12} variant="frost" className="titlebar-project-logo" />
            Settings
          </span>
        </div>
        <span className="titlebar-file">
          <span className="file" title={at}>
            <span className="dir">{shorten(ws.root)}/</span>
            <span className="name">{shown}</span>
            {dirty && <span className="dirty" />}
          </span>
        </span>
        <span className="titlebar-tools settings-actions">
          <button type="button" className="settings-btn" onClick={revert} disabled={busy || !loaded}>
            Revert
          </button>
          <button type="button" className="settings-btn save" onClick={() => void save()} disabled={busy || !dirty}>
            Save
          </button>
        </span>
      </header>

      <div className="settings-main">
        <nav className="settings-nav" role="tablist" aria-label="Settings categories" aria-orientation="vertical">
          {SECTIONS.map((s) => (
            <button
              key={s.id}
              type="button"
              role="tab"
              id={`settings-tab-${s.id}`}
              aria-selected={panel === s.id}
              aria-controls="settings-panel"
              tabIndex={panel === s.id ? 0 : -1}
              disabled={removingPack}
              onClick={() => select(s.id)}
            >
              {s.title}
            </button>
          ))}
        </nav>

        <div className="settings-edge" onDoubleClick={() => setSidebarW(SIDEBAR_W)}>
          <Handle
            dir="row"
            style={{ left: "calc(var(--sidebar-w) - 3px)", top: 0, bottom: 0 }}
            onDrag={(e) => {
              const box = (e.currentTarget as HTMLElement).closest(".settings-main")!.getBoundingClientRect();
              setSidebarW(clampSidebar(e.clientX - box.left));
            }}
          />
        </div>

        <section
          className={raw ? "settings-pane raw" : panel === "themes" ? "settings-pane gallery" : "settings-pane"}
          id="settings-panel"
          role="tabpanel"
          aria-labelledby={`settings-tab-${panel}`}
        >
          <div className="settings-sheet">
            {problem && (
              <div className="settings-banner" role="alert">
                {problem}
              </div>
            )}

            <header className="settings-head">
              <h1>{section.title}</h1>
              <p>{section.hint}</p>
            </header>

            {panel === "editor" && (
              <div className="settings-group" aria-label="Editor">
                <Row label="Font" hint="In front of the built-in monospace fonts; empty keeps them.">
                  <Text label="Font" value={form.font} placeholder="System monospace" onChange={(v) => set("font", v)} />
                </Row>
                <Row label="Font size" hint="Editor and terminal, in px (6–48).">
                  <Num label="Font size" value={form.fontSize} min={6} max={48} onChange={(v) => set("fontSize", v)} />
                </Row>
                <Row label="Terminal font size" hint="Empty uses the editor's size.">
                  <Num
                    label="Terminal font size"
                    value={form.terminalFontSize}
                    min={6}
                    max={48}
                    onChange={(v) => set("terminalFontSize", v)}
                  />
                </Row>
                <Row label="Ligatures" hint="The editing font's own (!=, :=, >=).">
                  <Switch label="Ligatures" on={form.ligatures} onChange={(v) => set("ligatures", v)} />
                </Row>
                <Row label="Tab width" hint="Width of a tab and, without tabs, the indent (1–16).">
                  <Num label="Tab width" value={form.tabWidth} min={1} max={16} onChange={(v) => set("tabWidth", v)} />
                </Row>
                <Row label="Indent with tabs">
                  <Switch label="Indent with tabs" on={form.tabs} onChange={(v) => set("tabs", v)} />
                </Row>
                <Row label="Wrap long lines" hint="<Space>uw toggles it for the open file.">
                  <Switch label="Wrap long lines" on={form.wrap} onChange={(v) => set("wrap", v)} />
                </Row>
                <Row label="Format on save" hint="Through the language server.">
                  <Switch label="Format on save" on={form.formatOnSave} onChange={(v) => set("formatOnSave", v)} />
                </Row>
                <Row label="Sticky scroll" hint="The enclosing function stays on top of the editor.">
                  <Switch label="Sticky scroll" on={form.stickyScroll} onChange={(v) => set("stickyScroll", v)} />
                </Row>
                <Row label="Breadcrumb" hint="The path and the enclosing functions above the editor. Every part is a link.">
                  <Switch label="Breadcrumb" on={form.breadcrumb} onChange={(v) => set("breadcrumb", v)} />
                </Row>
                <Row label="Inline blame" hint="Who last changed the cursor line, faded after its end. <Space>ub toggles it.">
                  <Switch label="Inline blame" on={form.inlineBlame} onChange={(v) => set("inlineBlame", v)} />
                </Row>
                <Row
                  label="Package manager"
                  hint="For “Install” on language servers, and for package.json scripts in projects without a lockfile."
                >
                  <Select
                    label="Package manager"
                    value={form.packageManager}
                    options={PACKAGE_MANAGERS}
                    onChange={(v) => set("packageManager", v)}
                  />
                </Row>
              </div>
            )}

            {panel === "server" && (
              <div className="settings-group" aria-label="Language server">
                <Row label="Inlay hints" hint="Parameter names and types, inline.">
                  <Switch label="Inlay hints" on={form.inlayHints} onChange={(v) => set("inlayHints", v)} />
                </Row>
                <Row label="Semantic tokens" hint="The server's token types colour the code over the syntax.">
                  <Switch label="Semantic tokens" on={form.semanticTokens} onChange={(v) => set("semanticTokens", v)} />
                </Row>
              </div>
            )}

            {panel === "window" && (
              <div className="settings-group" aria-label="Window">
                <Row
                  label="Theme"
                  hint={
                    form.themeFollowsSystem
                      ? "Follow system is on; pick the Light and Dark themes on the Themes page."
                      : "Chrome, syntax and terminal together."
                  }
                >
                  <Select
                    label="Theme"
                    value={form.themeFollowsSystem ? (systemDark ? form.themeDark : form.themeLight) : form.theme}
                    options={themes}
                    onChange={(v) => set("theme", v)}
                    labelFor={(id) => themeLabels.get(id) ?? id}
                    disabled={form.themeFollowsSystem}
                  />
                </Row>
                <Row label="File tree side">
                  <Select
                    label="File tree side"
                    value={form.sidebar}
                    options={["left", "right"] as const}
                    onChange={(v) => set("sidebar", v)}
                  />
                </Row>
                <Row
                  label="Key hints"
                  hint="Where the keys that follow <Space> show: line (over the status line), bar or column."
                >
                  <Select
                    label="Key hints"
                    value={form.whichKey}
                    options={WHICH_KEY_LAYOUTS}
                    onChange={(v) => set("whichKey", v)}
                  />
                </Row>
                <Row label="Git history" hint="The History page of the Git tab, with the commit graph.">
                  <Switch label="Git history" on={form.gitHistory} onChange={(v) => set("gitHistory", v)} />
                </Row>
                <Row label="Reopen last folder" hint="The first window opens the last folder again instead of the start page.">
                  <Switch label="Reopen last folder" on={form.restoreFolder} onChange={(v) => set("restoreFolder", v)} />
                </Row>
                <Row label="Glass" hint="Translucent chrome and blur on overlays.">
                  <Switch label="Glass" on={form.glass} onChange={(v) => set("glass", v)} />
                </Row>
                <Row label="Glass opacity" hint="0.3 very see-through, 1 as designed.">
                  <Num
                    label="Glass opacity"
                    value={form.glassOpacity}
                    min={0.3}
                    max={1}
                    step={0.05}
                    onChange={(v) => set("glassOpacity", v)}
                  />
                </Row>
              </div>
            )}

            {panel === "themes" && (
              <ThemeGallery
                value={form.themeFollowsSystem ? (systemDark ? form.themeDark : form.themeLight) : form.theme}
                glass={form.glass}
                followsSystem={form.themeFollowsSystem}
                light={form.themeLight}
                dark={form.themeDark}
                onPick={pickTheme}
                onGlass={setGlass}
                onFollow={followSystem}
                onLight={(id) => setSlot("light", id)}
                onDark={(id) => setSlot("dark", id)}
                iconPack={form.iconPack}
                onPickIconPack={pickIconPack}
                onPickThemeAndIcons={pickThemeAndIcons}
                onRemove={removePack}
                onRemoved={async (id) => {
                  try {
                    // The pack folder is gone. If no settings theme took its place, move every saved or drafted use
                    // of it (theme and both system slots) to that field's fallback and write it at once. A draft the
                    // user picked elsewhere is written instead, so closing without Save never leaves a dead theme.
                    const stillThere = availableThemes().includes(id);
                    if (!stillThere) {
                      const now = draftRef.current;
                      const patch: Partial<FormValues> = {};
                      if (now.theme === id) {
                        patch.theme = DEFAULTS.theme;
                      } else if (savedForm.theme === id) {
                        patch.theme = now.theme;
                      }
                      if (now.themeLight === id) {
                        patch.themeLight = DEFAULTS.themeLight;
                      } else if (savedForm.themeLight === id) {
                        patch.themeLight = now.themeLight;
                      }
                      if (now.themeDark === id) {
                        patch.themeDark = DEFAULTS.themeDark;
                      } else if (savedForm.themeDark === id) {
                        patch.themeDark = now.themeDark;
                      }
                      const keys = Object.keys(patch);
                      if (keys.length) {
                        applyFields(patch, keys);
                        await writeChain.current;
                      }
                    }
                    setNote("Pack removed.");
                  } finally {
                    removingPackRef.current = false;
                    setRemovingPack(false);
                  }
                }}
              />
            )}

            {panel === "markdown" && (
              <div className="settings-group" aria-label="Markdown">
                <Row label="Skin" hint="The look of the rendered Markdown view.">
                  <Select
                    label="Skin"
                    value={form.markdownSkin}
                    options={MARKDOWN_SKINS}
                    onChange={(v) => set("markdownSkin", v)}
                  />
                </Row>
                <Row label="Reading mode" hint="smart opens older files read-only.">
                  <Select
                    label="Reading mode"
                    value={form.markdownReadingMode}
                    options={["smart", "always", "never"] as const}
                    onChange={(v) => set("markdownReadingMode", v)}
                  />
                </Row>
                <Row label="Reading timeout" hint="Seconds before smart mode reads instead of edits.">
                  <Num
                    label="Reading timeout"
                    value={form.markdownReadingTimeout}
                    min={0}
                    max={86_400}
                    onChange={(v) => set("markdownReadingTimeout", v)}
                  />
                </Row>
                {MD_ROWS.map(([element, label, hint]) => {
                  const on = form.markdownHybrid.includes(element);
                  return (
                    <Row
                      key={element}
                      label={label}
                      hint={hint}
                      preview={PREVIEW[element] && <MdPreview element={element} on={on} label={`${label} preview`} />}
                    >
                      <Select
                        label={label}
                        value={on ? "Hybrid" : "Editor"}
                        options={["Hybrid", "Editor"] as const}
                        onChange={(v) =>
                          set(
                            "markdownHybrid",
                            v === "Hybrid" ? [...form.markdownHybrid, element] : form.markdownHybrid.filter((e) => e !== element),
                          )
                        }
                      />
                    </Row>
                  );
                })}
              </div>
            )}

            {panel === "editing" && (
              <div className="settings-group" aria-label="Editing">
                <Row label="Vim mode" hint="Off gives modeless typing. <Space>uv switches for this session.">
                  <Switch label="Vim mode" on={form.vim} onChange={(v) => set("vim", v)} />
                </Row>
                <Row
                  label="Ghost completion"
                  hint="Grey suggestions behind the cursor: Tab takes them, Esc drops them. Needs a provider that is set up."
                >
                  <Switch label="Ghost completion" on={form.ghostEnabled} onChange={(v) => set("ghostEnabled", v)} />
                </Row>
                <Row
                  label="Ghost provider"
                  hint="Copilot: npm i -g @github/copilot-language-server, then run “Copilot: Sign In”. Ollama and Codestral: an endpoint below."
                >
                  <Select
                    label="Ghost provider"
                    value={form.ghostProvider}
                    options={GHOST_PROVIDERS}
                    labelFor={(v) => (v === "copilot" ? "GitHub Copilot" : "Ollama / Codestral")}
                    onChange={(v) => set("ghostProvider", v)}
                  />
                </Row>
                <Row label="Ghost delay" hint="Pause in ms before it asks (0–5000).">
                  <Num
                    label="Ghost delay"
                    value={form.ghostDelay}
                    min={0}
                    max={5000}
                    step={50}
                    onChange={(v) => set("ghostDelay", v)}
                  />
                </Row>
                {form.ghostProvider === "copilot" && (
                  <Row
                    label="Copilot account"
                    hint={
                      copilotNote ||
                      (copView.state === "signed-in"
                        ? copView.user
                          ? `Signed in as ${copView.user}.`
                          : "Signed in and ready."
                        : copView.state === "not-installed"
                          ? "copilot-language-server not found in PATH: npm i -g @github/copilot-language-server"
                          : copView.code
                            ? `Waiting for GitHub authorization — device code ${copView.code}.`
                            : copView.state === "signed-out"
                              ? "Signed out. Authorize with a one-time GitHub device code."
                              : "Requires @github/copilot-language-server in PATH.")
                    }
                  >
                    {copView.state === "signed-in" ? (
                      <button
                        type="button"
                        className="set-button"
                        onClick={() => {
                          setCopilotNote("");
                          void copilot.signOut(ws.id, ws.root).catch((e) => setCopilotNote(errText(e)));
                        }}
                      >
                        Sign out
                      </button>
                    ) : copView.state === "not-installed" ? (
                      <button
                        type="button"
                        className="set-button"
                        onClick={() => {
                          copilot.installed();
                          setCopilotNote("");
                          void copilot.check(ws.id, ws.root).catch(() => {});
                        }}
                      >
                        Check again
                      </button>
                    ) : copView.code ? (
                      <>
                        <button type="button" className="set-button" onClick={() => copilot.openDialog()}>
                          Show code
                        </button>
                        <button type="button" className="set-button" onClick={() => copilot.cancelSignIn()}>
                          Cancel
                        </button>
                      </>
                    ) : (
                      <button
                        type="button"
                        className="set-button"
                        onClick={() => {
                          setCopilotNote("");
                          void startCopilotSignIn(ws.id, ws.root, {
                            say: () => setCopilotNote(""),
                            fail: setCopilotNote,
                          });
                        }}
                      >
                        Sign in
                      </button>
                    )}
                  </Row>
                )}
                {form.ghostProvider === "openai-compatible" && (
                  <>
                    <Row
                      label="Ghost endpoint"
                      hint="The OpenAI-compatible endpoint. Ollama runs on http://localhost:11434 and needs no key."
                    >
                      <Text
                        label="Ghost endpoint"
                        value={form.ghostEndpoint}
                        placeholder="http://localhost:11434"
                        onChange={(v) => set("ghostEndpoint", v)}
                      />
                    </Row>
                    <Row label="Ghost model" hint="The model to ask there, e.g. qwen2.5-coder:1.5b.">
                      <Text
                        label="Ghost model"
                        value={form.ghostModel}
                        placeholder="qwen2.5-coder:1.5b"
                        onChange={(v) => set("ghostModel", v)}
                      />
                    </Row>
                    <Row label="Endpoint presets" hint="Fills the endpoint and the model above.">
                      {GHOST_ENDPOINTS.map((p) => (
                        <button
                          key={p.endpoint}
                          type="button"
                          className="set-button"
                          onClick={() => {
                            set("ghostEndpoint", p.endpoint);
                            set("ghostModel", p.model);
                          }}
                        >
                          {p.label}
                        </button>
                      ))}
                    </Row>
                    <Row
                      label="Ghost API key"
                      hint={
                        ghostKeyNote ||
                        `${ghostHasKey ? "Kept" : "Goes"} in the system keychain, bound to the endpoint above, never in settings.json.`
                      }
                    >
                      <input
                        type="password"
                        aria-label="Ghost API key"
                        value={ghostKeyInput}
                        placeholder={ghostHasKey ? "••••••••••••" : "sk-…"}
                        autoComplete="off"
                        spellCheck={false}
                        onChange={(e) => setGhostKeyInput(e.target.value)}
                        onKeyDown={(e) => e.key === "Enter" && ghostKeyInput.trim() && void saveGhostKey()}
                      />
                      <button
                        type="button"
                        className="set-button"
                        disabled={!ghostKeyInput.trim()}
                        onClick={() => void saveGhostKey()}
                      >
                        Save
                      </button>
                      {ghostHasKey && (
                        <button type="button" className="set-button" onClick={() => void removeGhostKey()}>
                          Remove
                        </button>
                      )}
                    </Row>
                  </>
                )}
              </div>
            )}

            {panel === "agent" && (
              <div className="settings-group" aria-label="Agent">
                <Row
                  label="Sign in"
                  hint="Automatic uses what the environment has. Login uses the agent's own account (claude /login). API key uses the key below."
                >
                  <Select label="Sign in" value={form.agentAuth} options={AUTH_LABELS} onChange={(v) => set("agentAuth", v)} />
                </Row>
                <Row
                  label="API key"
                  hint={
                    keyNote ||
                    `${hasKey ? "Kept" : "Goes"} ${keyPlace === "keychain" ? "in the system keychain" : "in a file in the config folder that only you can read"}, never in settings.json.`
                  }
                >
                  <input
                    type="password"
                    aria-label="API key"
                    value={keyInput}
                    placeholder={hasKey ? "••••••••••••" : "sk-ant-…"}
                    autoComplete="off"
                    spellCheck={false}
                    onChange={(e) => setKeyInput(e.target.value)}
                    onKeyDown={(e) => e.key === "Enter" && keyInput.trim() && void saveKey()}
                  />
                  <button type="button" className="set-button" disabled={!keyInput.trim()} onClick={() => void saveKey()}>
                    Save
                  </button>
                  {hasKey && (
                    <button type="button" className="set-button" onClick={() => void removeKey()}>
                      Remove
                    </button>
                  )}
                </Row>
              </div>
            )}

            {panel === "commands" && <CommandList keymap={keymapText} />}
            {panel === "json" && <CodeEditor file={FILE} value={json} onChange={editJson} />}
            {panel === "keymaps" && <CodeEditor file={KEYMAP} value={keymap} onChange={setKeymap} />}
          </div>
        </section>
      </div>

      <footer className="settings-foot">
        <span className={dirty && problem ? "set-state bad" : "set-state"}>
          {footer || (problem ? "" : "No unsaved changes")}
        </span>
        <kbd>{isMac ? "⌘S" : "Ctrl+S"}</kbd>
      </footer>
      <CopilotDialog onFail={setCopilotNote} />
    </div>
  );
}
