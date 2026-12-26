import { EditorView } from "@codemirror/view";
import { HighlightStyle, syntaxHighlighting } from "@codemirror/language";
import { tags as t } from "@lezer/highlight";

import { BUILTIN_THEMES, DEFAULT_THEME, SYNTAX_KEYS, synVar, type SyntaxColors } from "./themes";

// The syntax colors are CSS variables (--syn-*, set by applyTheme from the theme in settings.json), so a theme change
// reaches open editors at once. The fallback is the default theme's color, for tests that run without a theme applied.
const c = Object.fromEntries(
  SYNTAX_KEYS.map((k) => [k, `var(${synVar(k)}, ${BUILTIN_THEMES[DEFAULT_THEME].syntax[k]})`]),
) as SyntaxColors;

// A Lucide shape as a mask, so CSS can put the app's icons into CodeMirror's own buttons. Lucide draws them at 15px.
const icon = (shape: string) =>
  `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>${shape}</svg>`,
  )}") center / contain no-repeat`;
const SEARCH_ICONS = {
  "[name=next]": "<path d='M12 5v14'/><path d='m19 12-7 7-7-7'/>",
  "[name=prev]": "<path d='m5 12 7-7 7 7'/><path d='M12 19V5'/>",
  "label:has([name=case])":
    "<path d='m2 16 4.039-9.69a.5.5 0 0 1 .923 0L11 16'/><path d='M22 9v7'/><path d='M3.304 13h6.392'/><circle cx='18.5' cy='12.5' r='3.5'/>",
  "label:has([name=re])":
    "<path d='M17 3v10'/><path d='m12.67 5.5 8.66 5'/><path d='m12.67 10.5 8.66-5'/><path d='M9 17a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v2a2 2 0 0 0 2 2h2a2 2 0 0 0 2-2z'/>",
  "label:has([name=word])":
    "<circle cx='7' cy='12' r='3'/><path d='M10 9v6'/><circle cx='17' cy='12' r='3'/><path d='M14 7v8'/><path d='M22 17v1c0 .5-.5 1-1 1H3c-.5 0-1-.5-1-1v-1'/>",
  "[name=close]": "<path d='M18 6 6 18'/><path d='m6 6 12 12'/>",
};

// Surfaces come from the pane (shell.css: bg-1, bg-2 with focus), so the editor itself is transparent.
const theme = EditorView.theme(
  {
    "&": { height: "100%", color: c.fg, backgroundColor: "transparent" },
    ".cm-scroller": {
      fontFamily: "var(--font-mono)",
      fontVariantLigatures: "var(--editor-ligatures, normal)",
      fontSize: "var(--editor-font-size, 13px)", // settings.json; tests run without tokens.css
      // About Neovim's density in a terminal; +11px gave 1.8 at 14px and spread the code apart.
      lineHeight: "calc(var(--editor-font-size, 13px) * 1.4)",
      paddingTop: "4px",
    },
    ".cm-content": { caretColor: c.cursor },
    ".cm-gutters": { backgroundColor: "transparent", color: "var(--fg-4, #938aa9)", border: "none", paddingLeft: "16px" },
    ".cm-lineNumbers .cm-gutterElement": {
      minWidth: "32px",
      padding: "0 16px 0 0",
      fontSize: "calc(var(--editor-font-size, 13px) - 1px)",
    },
    // Git signs right of the numbers, like LazyVim's statuscolumn: a bar per line, a triangle where lines went.
    ".cm-foldGutter .cm-gutterElement": { width: "14px", textAlign: "center", cursor: "pointer" },
    ".cm-foldGutter span[title='Fold line']": { opacity: "0" },
    ".cm-gutters:hover .cm-foldGutter span[title='Fold line']": { opacity: "1" },
    ".cm-git .cm-gutterElement": { width: "3px", marginRight: "5px", position: "relative" },
    ".cm-git-add": { backgroundColor: "var(--git-add)" },
    ".cm-git-mod": { backgroundColor: "var(--git-mod)" },
    ".cm-git-staged": { opacity: 0.4 }, // changes already in the index
    ".cm-git-del::after, .cm-git-deltop::after": {
      content: '""',
      position: "absolute",
      left: 0,
      zIndex: 1,
      border: "4px solid transparent",
      borderLeftColor: "var(--git-del)",
    },
    ".cm-git-del::after": { bottom: "-4px" },
    ".cm-git-deltop::after": { top: "-4px" },
    // the change preview, a box between two lines like VS Code's peek
    ".cm-git-preview": {
      // padding, not margin: CodeMirror measures a block widget without its margins
      padding: "4px 0",
      borderTop: "1px solid var(--git-mod)",
      borderBottom: "1px solid var(--git-mod)",
      backgroundColor: "var(--bg-1, #0c0f14)",
      font: "inherit",
    },
    ".cm-git-preview-head": {
      display: "flex",
      alignItems: "center",
      gap: "2px",
      position: "sticky",
      left: 0,
      width: "fit-content",
      padding: "2px 8px",
      color: "var(--fg-3, #939db0)",
      fontFamily: "var(--font-ui, system-ui)",
      fontSize: "12px",
    },
    // the box is as wide as the longest line: the buttons follow the title and stay in view when scrolled sideways
    ".cm-git-preview-head span": { marginRight: "8px" },
    ".cm-git-preview-head button": {
      display: "grid",
      placeItems: "center",
      width: "22px",
      height: "22px",
      border: "none",
      borderRadius: "4px",
      background: "none",
      color: "inherit",
      cursor: "pointer",
    },
    ".cm-git-preview-head button:hover": { backgroundColor: "var(--bg-2, #141922)", color: "var(--fg-1, #dcd7ba)" },
    ".cm-git-preview > .del, .cm-git-preview > .add": { display: "flex", whiteSpace: "pre" },
    ".cm-git-preview > .del": { backgroundColor: "color-mix(in srgb, var(--git-del) 18%, transparent)" },
    ".cm-git-preview > .add": { backgroundColor: "color-mix(in srgb, var(--git-add) 16%, transparent)" },
    ".cm-git-preview .num": {
      width: "4ch",
      paddingRight: "1ch",
      textAlign: "right",
      color: "var(--fg-4, #7d879a)",
      userSelect: "none",
    },
    ".cm-git-preview .text": { paddingLeft: "1ch" },
    ".cm-activeLine": { backgroundColor: "transparent", boxShadow: "none" },
    "&.cm-focused .cm-activeLine": {
      backgroundColor: c.lineHighlight,
      boxShadow: "inset 0 1px 0 var(--edge), inset 0 -1px 0 var(--edge)",
    },
    ".cm-activeLineGutter": { backgroundColor: "transparent", color: "var(--fg-2, #c8c093)" },
    "&.cm-focused .cm-activeLineGutter": { color: "var(--fg-1, #dcd7ba)" },
    "&.cm-focused .cm-selectionBackground, .cm-selectionBackground, ::selection": { backgroundColor: c.selection },
    // The layer class outweighs codemirror-vim's own cursor colors.
    ".cm-vimCursorLayer .cm-fat-cursor": { background: c.cursor, color: "var(--bg-0, #0f0f10)" },
    "&:not(.cm-focused) .cm-vimCursorLayer .cm-fat-cursor": { background: "none", outline: "1px solid var(--fg-3, #9cabca)" },
    ".cm-matchingBracket": { backgroundColor: c.selection, outline: "none" },
    ".cm-searchMatch": { backgroundColor: "rgb(255 255 255 / 0.1)" },
    ".cm-searchMatch-selected": { backgroundColor: "rgb(255 255 255 / 0.22)" },
    // Tooltips (hover, completion, signature) look like the picker overlay.
    ".cm-tooltip": {
      backgroundColor: "var(--overlay-solid, var(--overlay))",
      color: "var(--fg-2)",
      border: "1px solid var(--edge-overlay)",
      borderRadius: "2px",
      boxShadow: "0 8px 24px rgb(0 0 0 / 0.35)",
      overflow: "hidden",
      fontFamily: "var(--font-ui)",
      fontSize: "12.5px",
      lineHeight: "18px",
    },
    ".cm-lsp-documentation": {
      padding: "8px 12px",
      maxWidth: "min(70ch, calc(100vw - 32px))",
      maxHeight: "20em",
      overflowY: "auto",
    },
    ".cm-lsp-documentation h1, .cm-lsp-documentation h2, .cm-lsp-documentation h3": {
      margin: "0 0 4px",
      fontSize: "12.5px",
      fontWeight: "600",
      color: "var(--fg-1)",
    },
    ".cm-lsp-documentation hr": { margin: "6px 0", border: "none", borderTop: "1px solid var(--edge-overlay)" },
    ".cm-lsp-documentation ul": { margin: "2px 0", paddingLeft: "18px" },
    ".cm-lsp-documentation code, .cm-lsp-documentation pre": {
      fontFamily: "var(--font-mono)",
      fontSize: "12px",
      color: c.fg,
    },
    ".cm-lsp-documentation pre": { whiteSpace: "pre-wrap", overflowWrap: "anywhere" },
    ".cm-lsp-documentation code": { overflowWrap: "anywhere" },
    ".cm-lsp-documentation a": { color: "var(--accent)", textDecoration: "none" },
    // LSP errors and other dialogs: one flat line over the code, parted by a hairline like the rest of the chrome.
    ".cm-panels-top": { backgroundColor: "transparent", borderBottom: "none" },
    ".cm-panel.cm-dialog": {
      padding: "7px 36px 7px 20px",
      borderBottom: "1px solid var(--edge-overlay)",
      color: "var(--fg-2)",
      fontFamily: "var(--font-ui)",
      fontSize: "12.5px",
    },
    ".cm-dialog form": { display: "flex", alignItems: "center", gap: "8px" },
    ".cm-lsp-message button[type=submit]": { display: "inline", marginLeft: "auto" },
    ".cm-dialog button": {
      font: "12.5px var(--font-ui)",
      color: "var(--fg-1)",
      background: "none",
      border: "none",
      padding: "0 4px",
    },
    ".cm-dialog .cm-dialog-close": {
      background: "none",
      color: "var(--fg-3)",
      top: "50%",
      transform: "translateY(-50%)",
      right: "8px",
    },
    // Cmd+F: CodeMirror's own panel as a flat bar like the dialogs above. Two inline rows, split by its <br>.
    ".cm-panel.cm-search": {
      // two rows of 27px, like the other header rows
      padding: "0 40px 0 16px",
      borderBottom: "1px solid var(--edge)",
      fontFamily: "var(--font-ui)",
      fontSize: "var(--text-sm, 12px)",
      lineHeight: "27px",
    },
    ".cm-panel.cm-search input, .cm-panel.cm-search button, .cm-panel.cm-search label": {
      // 24px tall in a 27px line: every row of the panel is exactly 27px
      margin: "1.5px 4px 1.5px 0",
      verticalAlign: "top",
      fontSize: "var(--text-sm, 12px)",
    },
    ".cm-panel.cm-search .cm-textfield": {
      boxSizing: "border-box",
      width: "clamp(96px, 100% - 240px, 280px)",
      height: "var(--row-sm, 24px)",
      margin: "1.5px 8px 1.5px 0",
      padding: "0 8px",
      font: "var(--text-sm, 12px) var(--font-mono)",
      color: "var(--fg-1)",
      background: "var(--hover)",
      border: "1px solid var(--edge)",
      borderRadius: "var(--radius-sm, 2px)",
      outline: "none",
    },
    ".cm-panel.cm-search .cm-textfield:focus": { borderColor: "var(--accent)" },
    ".cm-panel.cm-search .cm-button, .cm-panel.cm-search label": {
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      boxSizing: "border-box",
      minWidth: "var(--row, 28px)",
      height: "var(--row-sm, 24px)",
      padding: "0 6px",
      lineHeight: "1",
      textTransform: "capitalize",
      color: "var(--fg-3)",
      background: "none",
      border: "1px solid transparent",
      borderRadius: "var(--radius-sm, 2px)",
      cursor: "pointer",
    },
    ".cm-panel.cm-search .cm-button:hover, .cm-panel.cm-search label:hover": {
      color: "var(--fg-1)",
      backgroundColor: "var(--hover)",
    },
    ".cm-panel.cm-search :is(.cm-button:focus-visible, label:focus-within)": { borderColor: "var(--accent)" },
    // Icons: the words stay in the DOM as the accessible names, only their size goes.
    ...Object.fromEntries(
      Object.entries(SEARCH_ICONS).flatMap(([sel, shape]) => [
        [`.cm-panel.cm-search ${sel}`, { fontSize: "0" }],
        [
          `.cm-panel.cm-search ${sel}::after`,
          { content: '""', width: "15px", height: "15px", backgroundColor: "currentcolor", mask: icon(shape) },
        ],
      ]),
    ),
    ".cm-panel.cm-search label input": { position: "absolute", opacity: 0, width: 0, height: 0, margin: 0 },
    ".cm-panel.cm-search label:has(input:checked)": { color: "var(--accent)", backgroundColor: "var(--hover)" },
    ".cm-panel.cm-search [name=close]": {
      position: "absolute",
      top: "2px",
      right: "12px",
      display: "inline-flex",
      alignItems: "center",
      justifyContent: "center",
      width: "var(--row, 28px)",
      height: "var(--row-sm, 24px)",
      margin: 0,
      padding: 0,
      // this key replaces the one from the icon list, so it hides the text itself
      fontSize: "0",
      color: "var(--fg-3)",
      background: "none",
      border: "none",
      borderRadius: "var(--radius-sm, 2px)",
      cursor: "pointer",
    },
    ".cm-panel.cm-search [name=close]:hover": { color: "var(--fg-1)", backgroundColor: "var(--hover)" },
    ".cm-tooltip-autocomplete > ul > li[aria-selected]": { backgroundColor: "var(--bg-3)", color: "var(--fg-1)" },
    // Vim search "/" and prompt bar floats as a Noice-style overlay over the window.
    ".cm-panels": { backgroundColor: "transparent", color: c.fg, border: "none" },
    ".cm-panels-bottom": {
      position: "fixed",
      top: "18%",
      bottom: "auto",
      left: "50%",
      transform: "translateX(-50%)",
      width: "min(580px, calc(100% - 32px))",
      backgroundColor: "var(--overlay, #181920)",
      backdropFilter: "blur(20px) saturate(1.25)",
      WebkitBackdropFilter: "blur(20px) saturate(1.25)",
      border: "1px solid var(--edge-overlay)",
      borderRadius: "var(--radius, 8px)",
      boxShadow: "0 20px 48px rgba(0, 0, 0, 0.55), 0 0 0 1px rgba(255, 255, 255, 0.04)",
      zIndex: 900,
      overflow: "hidden",
    },
    ".cm-vim-panel": {
      display: "flex",
      alignItems: "center",
      gap: "10px",
      padding: "10px 14px",
      fontFamily: "var(--font-mono)",
      fontSize: "14px",
    },
    ".cm-vim-panel input": {
      color: c.fg,
      fontFamily: "var(--font-mono)",
      fontSize: "14px",
      background: "none",
      border: "none",
      outline: "none",
      flex: "1",
      caretColor: "var(--accent, #7e9cd8)",
    },
    ".cm-lintRange-error": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--error, #e82424)",
      textUnderlineOffset: "4px",
    },
    // The worst diagnostic after its line (editor/diagtext.ts); shell.css hides them with html[data-diag-text="off"].
    ".cm-diag-text": {
      display: "inline-block",
      maxWidth: "70ch",
      overflow: "hidden",
      textOverflow: "ellipsis",
      whiteSpace: "nowrap",
      // padding, not margin: the cursor at the line's end is measured at this box's left edge.
      padding: "0 0 0 3ch",
      verticalAlign: "bottom",
      fontSize: "0.9em",
      opacity: 0.85,
      pointerEvents: "none",
    },
    ".cm-diag-text.error": { color: "var(--status-error, #e46876)" },
    ".cm-diag-text.warning": { color: "var(--status-warning, #dca561)" },
    ".cm-diag-text.info, .cm-diag-text.hint": { color: "var(--fg-3, #c8c093)" },
    ".cm-swatch": {
      display: "inline-block",
      width: "0.8em",
      height: "0.8em",
      margin: "0 0.4em 0 0",
      verticalAlign: "-0.05em",
      border: "1px solid var(--edge-overlay, #54546d)",
      borderRadius: "2px",
      boxSizing: "border-box",
      position: "relative",
      cursor: "pointer",
    },
    ".cm-swatch input": { position: "absolute", inset: 0, width: "100%", height: "100%", opacity: 0, pointerEvents: "none" },
    ".cm-lintRange-warning": {
      backgroundImage: "none",
      textDecoration: "underline wavy var(--warning, #ff9e3b)",
      textUnderlineOffset: "4px",
    },
  },
  { dark: true },
);

export const highlightStyle = HighlightStyle.define([
  { tag: t.comment, color: c.comment, fontStyle: "italic" },
  { tag: [t.keyword, t.controlKeyword, t.moduleKeyword, t.definitionKeyword], color: c.keyword, fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName), t.macroName], color: c.fn },
  { tag: [t.string, t.special(t.string), t.regexp], color: c.string },
  { tag: [t.number, t.bool], color: c.number },
  { tag: [t.typeName, t.className, t.namespace], color: c.type },
  { tag: [t.constant(t.variableName), t.null, t.atom], color: c.constant },
  { tag: t.operator, color: c.operator },
  // The dot in a.b is punctuation, like the comma: in the operator color every selector gets a red speck.
  { tag: [t.punctuation, t.bracket, t.separator, t.derefOperator], color: c.punct },
  { tag: [t.propertyName, t.attributeName], color: c.field },
  { tag: t.tagName, color: c.fn },
  { tag: t.heading, color: c.fn, fontWeight: "bold" },
  { tag: t.emphasis, fontStyle: "italic" },
  { tag: t.strong, fontWeight: "bold" },
  { tag: t.link, color: c.type, textDecoration: "underline" },
  { tag: t.invalid, color: c.error },
]);

export { c as palette }; // the semantic token colours (editor/semantic.ts) come from the same table
export const cmTheme = [theme, syntaxHighlighting(highlightStyle)];
