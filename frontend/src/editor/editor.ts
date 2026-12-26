import { Compartment, EditorState, StateEffect, type Extension, type Text } from "@codemirror/state";
import {
  EditorView,
  GutterMarker,
  drawSelection,
  gutter,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { bracketMatching, codeFolding, foldGutter, indentOnInput, indentUnit } from "@codemirror/language";
import { search, searchKeymap } from "@codemirror/search";
import { closeBrackets, closeBracketsKeymap } from "@codemirror/autocomplete";
import { CodeMirror, getCM, vim } from "@replit/codemirror-vim";
import { indentationMarkers } from "@replit/codemirror-indentation-markers";
import { cmTheme } from "../theme/cm-theme";
import { inlineBlame } from "./blame";
import { breadcrumb } from "./breadcrumb";
import { breakpointGutter } from "./breakpoints";
import { conflictMarks } from "./conflicts";
import { diffMarksField } from "./diffmarks";
import { debugLine } from "./debugline";
import { ghost } from "./ghost";
import { fimGhost } from "./ghostFim";
import { snippetCompletion } from "./snippets";
import { stickyScroll } from "./sticky";
import { minimap } from "./minimap";
import { extOf } from "../lang/ext";
import { loadLanguage } from "../lang/registry";
import { mdHybrid, mdImages, mdlive } from "./mdlive";
import { pasteImage } from "./pasteImage";
import { mdLinkCompletion } from "./mdlinks";
import { mdRender } from "./mdrender";
import { copilotGhost } from "./copilot";
import { lspExtension } from "./lsp";
import { proseCheck, proseLanguage } from "./prose";
import { gitGutter } from "./gitgutter";
import { testGutter } from "./testgutter";
import { runGutter } from "./rungutter";
import { swatches } from "./swatches";
import { diagnosticText } from "./diagtext";
import { editorConfigIndent } from "../core/editorconfig";
import { detectIndent, INDENT_SAMPLE } from "../core/indent";
import { diffSide, hasLongLine, isVirtual, LONG_LINE, parseRev } from "../core/buffers";
import { fileSettings, isVim, proseOn, settings, type MdElement } from "../core/settings";
import { changeList } from "./vim/changes";
import { vimHistory, vimUndo } from "./vimUndo";

class Num extends GutterMarker {
  constructor(readonly text: string) {
    super();
  }
  eq(o: Num) {
    return o.text === this.text;
  }
  toDOM() {
    return document.createTextNode(this.text);
  }
}

// nvim's `number relativenumber`: absolute on the cursor line, distance everywhere else.
const relativeGutter = (absolute: boolean) =>
  gutter({
    class: "cm-lineNumbers",
    lineMarker(view, block) {
      const doc = view.state.doc;
      const cur = doc.lineAt(view.state.selection.main.head).number;
      const n = doc.lineAt(block.from).number;
      return new Num(String(n === cur ? (absolute ? n : 0) : Math.abs(n - cur)));
    },
    lineMarkerChange: (u) => u.selectionSet || u.docChanged,
    initialSpacer: (view) => new Num(String(view.state.doc.lines)),
    updateSpacer: (_, u) => new Num(String(u.state.doc.lines)),
  });

export const vimCompartment = new Compartment();
const historyCompartment = new Compartment();
export const lineNumbersCompartment = new Compartment();

export const vimExtensions = (on = isVim()): Extension =>
  on ? [vim(), EditorState.allowMultipleSelections.of(true), vimUndo()] : [];
const historyExtensions = () => (isVim() ? vimHistory() : history());

// :set nu / rnu, like Vim's: both is the hybrid default. Standard mode has no relative numbers.
const NUMBERS = { number: "ayaz.number", relative: "ayaz.relativenumber" };
// A value the storage refused still has to apply for this session.
const unsaved = new Map<string, boolean>();
function stored(key: string): boolean {
  const kept = unsaved.get(key);
  if (kept !== undefined) {
    return kept;
  }
  try {
    return localStorage.getItem(key) !== "off";
  } catch {
    return true;
  }
}
export const numbers = () => ({ number: stored(NUMBERS.number), relative: stored(NUMBERS.relative) });
export function setNumbers(which: keyof typeof NUMBERS, on: boolean) {
  try {
    localStorage.setItem(NUMBERS[which], on ? "on" : "off");
    unsaved.delete(NUMBERS[which]);
  } catch {
    unsaved.set(NUMBERS[which], on);
  }
  return lineNumbersCompartment.reconfigure(lineNumbersExtension());
}
// Built once, so reconfiguring with unchanged settings keeps the same extension.
const hybridNumbers = relativeGutter(true),
  relativeOnly = relativeGutter(false),
  absolute = lineNumbers();
export function lineNumbersExtension(vimOn = isVim()): Extension {
  const { number, relative } = numbers();
  return vimOn && relative ? (number ? hybridNumbers : relativeOnly) : number ? absolute : [];
}

// Puts a saved state back into a view. The state remembers that a Vim message or prompt was open, but the text lived
// in the old plugin: without the signal the panel comes back as an empty box.
export function swapState(view: EditorView, state: EditorState) {
  view.setState(state);
  const cm = getCM(view);
  if (cm) {
    CodeMirror.signal(cm, "dialog");
  }
}

// Theme-derived indent guides so light themes (paper, dawn) do not paint dark lines; strong enough to follow a block like in Neovim.
export const INDENT_COLOR = "color-mix(in srgb, var(--fg-4, #7d879a) 40%, transparent)";
export const INDENT_ACTIVE_COLOR = "color-mix(in srgb, var(--fg-3, #939db0) 85%, transparent)";

// vim() goes first so its keymap wins over the defaults when enabled.
export const editorExtensions = (): Extension[] => [
  vimCompartment.of(vimExtensions()),
  historyCompartment.of(historyExtensions()),
  lineNumbersCompartment.of(lineNumbersExtension()),
  changeList,
  breakpointGutter,
  gitGutter,
  // arrows beside foldable lines; the closed ones always show, the open ones while the pointer is on the gutter
  foldGutter({ openText: "⌄", closedText: "›" }),
  highlightActiveLineGutter(),
  highlightActiveLine(),
  highlightSpecialChars(),
  drawSelection(),
  codeFolding(),
  bracketMatching(),
  // Like snacks.indent: a thin line per level, the block around the cursor a bit brighter.
  indentationMarkers({
    markerType: "codeOnly",
    colors: {
      dark: INDENT_COLOR,
      light: INDENT_COLOR,
      activeDark: INDENT_ACTIVE_COLOR,
      activeLight: INDENT_ACTIVE_COLOR,
    },
  }),
  indentOnInput(),
  closeBrackets(),
  search({ top: true }),
  keymap.of([...closeBracketsKeymap, ...searchKeymap, ...defaultKeymap, ...historyKeymap, indentWithTab]),
  cmTheme,
  stickyScroll,
  minimap,
  inlineBlame,
  conflictMarks,
  diffMarksField,
  debugLine,
  ghost(),
  // the OpenAI-compatible provider: it needs no workspace, only the text around the cursor
  fimGhost(),
];

// Line wrap, like nvim's `wrap`: from settings.json (off for code, on for Markdown), until <Space>uw sets it for every file.
const wrapping = new Compartment();
const WRAP_KEY = "ayaz.wrap";
export function wrapFor(path: string | null): boolean {
  try {
    const v = localStorage.getItem(WRAP_KEY);
    if (v === "on" || v === "off") {
      return v === "on";
    }
  } catch {
    /* storage blocked: the default */
  }
  return fileSettings(path).wrap;
}
export const isWrapped = (s: EditorState) => wrapping.get(s) === EditorView.lineWrapping;
export function setWrap(on: boolean) {
  try {
    localStorage.setItem(WRAP_KEY, on ? "on" : "off");
  } catch {
    /* a convenience */
  }
  return wrapping.reconfigure(on ? EditorView.lineWrapping : []);
}

// Tab width and indent unit from settings.json, in a compartment so a saved settings.json applies to open files.
const indenting = new Compartment();
// .editorconfig wins, then the file's own indentation (core/indent.ts), then settings.json.
function indentFor(path: string | null, sample = ""): Extension {
  const cfg = fileSettings(path),
    ec = editorConfigIndent(path),
    found = detectIndent(sample);
  const tabs = ec.tabs ?? (found ? found.tabs : cfg.tabs);
  const width = ec.size ?? (found && !found.tabs ? found.width : cfg.tabWidth);
  return [EditorState.tabSize.of(ec.tabWidth ?? (tabs ? cfg.tabWidth : width)), indentUnit.of(tabs ? "\t" : " ".repeat(width))];
}
const prosing = new Compartment();
const recheckProse = StateEffect.define<null>();
// What a language pack switches on, rebuilt for the files with these extensions.
export const reloadLanguageTools = StateEffect.define<ReadonlySet<string>>();
const serving = new Compartment();
const testing = new Compartment();

// The Markdown elements shown rendered, from settings.json; the docs always show all of them.
const hybrid = new Compartment();
const isLiveMd = (path: string | null) => !!path && extOf(path) === "md" && !path.startsWith("docs://");
const hybridFor = () => mdHybrid.of(settings().markdownHybrid);

// A buffer's rendered Markdown elements set from outside settings.json: the settings page's preview.
export const setHybrid = (on: readonly MdElement[]) => hybrid.reconfigure(mdHybrid.of(on));

export const settingsEffects = (path: string | null, doc?: Text) => [
  ...(isLiveMd(path) ? [hybrid.reconfigure(hybridFor())] : []),
  indenting.reconfigure(indentFor(path, doc?.sliceString(0, INDENT_SAMPLE))),
  wrapping.reconfigure(wrapFor(path) ? EditorView.lineWrapping : []),
  vimCompartment.reconfigure(vimExtensions()),
  historyCompartment.reconfigure(historyExtensions()),
  lineNumbersCompartment.reconfigure(lineNumbersExtension()),
  recheckProse.of(null),
];

export { hasLongLine, LONG_LINE };

// Files written as text: the webview underlines misspelled words (code stays quiet).
const PROSE = new Set(["md", "txt", "typ", "tex"]);
const SWATCHED = new Set(["css", "html", "js", "mjs", "jsx", "ts", "tsx", "json"]); // where hex colors get a swatch
export const isProse = (path: string) => PROSE.has(extOf(path));

export const spellchecking = new Compartment();
export const spellcheckAttr = EditorView.contentAttributes.of({ spellcheck: "true" });
export const noSpellcheckAttr = EditorView.contentAttributes.of({ spellcheck: "false" });
export const spellcheckFor = (path: string | null) => !!(path && PROSE.has(extOf(path)));

// Builds the state for a file, with its language loaded first so highlighting is there on the first frame.
// M51: a file with a very long line opens as plain text (see hasLongLine); the file size alone is no reason.
export async function createState(
  path: string | null,
  doc: string,
  ws?: string,
  root?: string,
  runTest?: (view: EditorView, line: number) => void,
  runCmd?: (cmd: string) => void,
): Promise<EditorState> {
  const lang = path && !hasLongLine(doc) ? await loadLanguage(path) : null;
  return EditorState.create({
    doc,
    extensions: [
      // before editorExtensions(), whose sticky scroll panel then comes below it
      path ? breadcrumb(path, ws) : [],
      editorExtensions(),
      indenting.of(indentFor(path, doc.slice(0, INDENT_SAMPLE))),
      wrapping.of(wrapFor(path) ? EditorView.lineWrapping : []),
      spellchecking.of(spellcheckFor(path) ? spellcheckAttr : noSpellcheckAttr),
      lang ?? [],
      // a diff side is a snapshot: no language server, no prose check
      path && ws && root && !path.startsWith("docs://") && !diffSide(path) && !path.startsWith("rev://")
        ? [
            serving.of(lspExtension(ws, root, path)),
            copilotGhost(ws, root, path),
            prosing.of(proseCheck(ws, root, path)),
            EditorState.transactionExtender.of((tr) => {
              if (!tr.effects.some((e) => e.is(recheckProse))) {
                return null;
              }
              const cur = prosing.get(tr.startState);
              const wasOn = !(Array.isArray(cur) && cur.length === 0);
              const nowOn = Boolean(proseLanguage(path) && proseOn());
              return wasOn === nowOn ? null : { effects: prosing.reconfigure(proseCheck(ws, root, path)) };
            }),
            diagnosticText,
          ]
        : [],
      path?.startsWith("/") || (path && isVirtual(path)) ? EditorState.readOnly.of(true) : [],
      path ? snippetCompletion(extOf(path)) : [],
      path && runTest && !path.startsWith("/") && !isVirtual(path) ? testing.of(testGutter(path, runTest)) : [],
      path
        ? EditorState.transactionExtender.of((tr) => {
            if (!tr.effects.some((e) => e.is(reloadLanguageTools) && e.value.has(extOf(path)))) {
              return null;
            }
            const effects = [];
            if (serving.get(tr.startState) !== undefined && ws && root) {
              effects.push(serving.reconfigure(lspExtension(ws, root, path)));
            }
            if (testing.get(tr.startState) !== undefined && runTest) {
              effects.push(testing.reconfigure(testGutter(path, runTest)));
            }
            return { effects };
          })
        : [],
      path && runCmd && !path.startsWith("/") && !isVirtual(path) ? runGutter(path, runCmd) : [],
      path && SWATCHED.has(extOf(path)) ? swatches : [],
      path && (extOf(path) === "md" || path.startsWith("docs://"))
        ? [
            mdlive,
            isLiveMd(path) ? hybrid.of(hybridFor()) : [],
            mdRender,
            ws ? [mdImages.of({ ws, file: diffSide(path)?.real ?? parseRev(path)?.file ?? path }), pasteImage(ws, path)] : [],
            // Wails reports a Finder drop only on data-file-drop-target elements; Go sees data-drop-md (see onMarkdownDropped)
            ws && !path.startsWith("/") && !isVirtual(path)
              ? EditorView.editorAttributes.of({ "data-file-drop-target": "", "data-drop-md": ws })
              : [],
            // links are written relative to a workspace file, so not in the docs or a file outside the folder
            ws && !path.startsWith("/") && !isVirtual(path) ? mdLinkCompletion(ws, path) : [],
          ]
        : [],
    ],
  });
}
