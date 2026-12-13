import { afterEach, describe, expect, test, vi } from "vitest";
import { userEvent } from "vitest/browser";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import { foldedRanges, indentUnit } from "@codemirror/language";
import { javascript } from "@codemirror/lang-javascript";
import { editorExtensions, swapState } from "../../editor";
import { getCM, Vim } from "@replit/codemirror-vim";
import { installVim, vimEx } from "../setup";
import { defaultKeymap } from "../../../core/keymap";

// Vim core list (04-testing, Q20): real key presses into a real editor in WebKit.
// "|" in start/want marks the cursor. A want without "|" checks only the text.

// The real setup: jk, leader, folds, default keymap. Ex tests below swap in a recording runner.
const primed: string[] = [];
const normal = defaultKeymap().filter((b) => b.context === "normal");
installVim(
  () => {},
  normal,
  (k) => void primed.push(k),
);

let view: EditorView | null = null;
afterEach(() => {
  // destroy() detaches view.dom, so remove the container itself; leftovers push new editors off-screen.
  const box = view?.dom.parentElement;
  view?.destroy();
  box?.remove();
  view = null;
});

function mount(text: string, extra: unknown[] = []) {
  const at = text.indexOf("|");
  const el = document.createElement("div");
  el.style.cssText = "height:200px;width:400px";
  document.body.append(el);
  view = new EditorView({
    parent: el,
    state: EditorState.create({
      doc: at < 0 ? text : text.slice(0, at) + text.slice(at + 1),
      selection: { anchor: Math.max(at, 0) },
      extensions: [editorExtensions(), extra as never],
    }),
  });
  view.focus();
  return view;
}

// Vim notation → userEvent syntax: <Esc>, <CR>, <C-x>; literal { and [ are doubled.
const toUserEvent = (keys: string) =>
  keys.replace(/<(Esc|CR|BS|C-(.))>|([{[])/g, (_, k, ctrl, lit) =>
    lit ? lit + lit : ctrl ? `{Control>}${ctrl}{/Control}` : k === "Esc" ? "{Escape}" : k === "BS" ? "{Backspace}" : "{Enter}",
  );

async function run(start: string, keys: string, extra: unknown[] = []) {
  const v = mount(start, extra);
  await userEvent.keyboard(toUserEvent(keys));
  return v;
}

const shown = (v: EditorView, withCursor: boolean) => {
  const doc = v.state.doc.toString();
  const head = v.state.selection.main.head;
  return withCursor ? doc.slice(0, head) + "|" + doc.slice(head) : doc;
};

type Case = [keys: string, start: string, want: string];

const groups: Record<string, Case[]> = {
  moving: [
    ["h", "ab|c", "a|bc"],
    ["l", "|abc", "a|bc"],
    ["j", "a|bc\ndef", "abc\nd|ef"],
    ["k", "abc\nd|ef", "a|bc\ndef"],
    ["w", "|foo bar", "foo |bar"],
    ["b", "foo b|ar", "foo |bar"],
    ["e", "|foo bar", "fo|o bar"],
    ["W", "|a.b c", "a.b |c"],
    ["B", "a.b |c", "|a.b c"],
    ["E", "|a.b c", "a.|b c"],
    ["0", "  ab|c", "|  abc"],
    ["^", "  ab|c", "  |abc"],
    ["$", "|abc", "ab|c"],
    ["gg", "a\nb\n|c", "|a\nb\nc"],
    ["G", "|a\nb\nc", "a\nb\n|c"],
    ["2G", "|a\nb\nc", "a\n|b\nc"],
    ["fc", "|abcabc", "ab|cabc"],
    ["tc", "|abcabc", "a|bcabc"],
    ["Fa", "abcab|c", "abc|abc"],
    ["Ta", "abcab|c", "abca|bc"],
    ["fc,", "abc|abc", "ab|cabc"], // ";" is ":" in my keymap, so only "," repeats ["%", "|(a)", "(a|)"],
  ],
  search: [
    ["/foo<CR>", "|foo bar foo", "foo bar |foo"],
    ["?bar<CR>", "foo bar |foo", "foo |bar foo"],
    ["/foo<CR>n", "|x foo foo", "x foo |foo"],
    ["/foo<CR>nN", "|x foo foo", "x |foo foo"],
    ["*", "|foo x foo", "foo x |foo"],
    ["#", "foo x |foo", "|foo x foo"],
    // Vim patterns, translated like the ones in :s and :g (the library would run them as JavaScript).
    ["/\\<foo\\><CR>", "x foobar foo", "x foobar |foo"],
    ["/\\cFOO<CR>", "|x foo", "x |foo"],
    ["/\\Cfoo<CR>", "|x FOO foo", "x FOO |foo"],
    ["/a\\{2\\}<CR>", "|x aaa", "x |aaa"],
    ["/\\(ab\\)\\+<CR>", "|x abab", "x |abab"],
    ["/\\<foo\\><CR>n", "|x foo x foo", "x foo x |foo"],
    ["/\\<foo\\><CR>N", "|x foo x foo", "x foo x |foo"],
    // An empty pattern on ":s" reads the translated register; it must not be translated a second time.
    ["/\\<foo\\><CR>:s//X/<CR>", "|x foo x foo", "x X x foo"],
    ["?\\<foo\\><CR>", "x foo |x", "x |foo x"],
  ],
  insert: [
    ["ix<Esc>", "a|bc", "a|xbc"],
    ["ax<Esc>", "a|bc", "ab|xc"],
    ["Ix<Esc>", "  ab|c", "  |xabc"],
    ["Ax<Esc>", "|abc", "abc|x"],
    ["ox<Esc>", "|a\nb", "a\n|x\nb"],
    ["Ox<Esc>", "a\n|b", "a\n|x\nb"],
    ["ixjk", "|a", "|xa"],
  ],
  edit: [
    ["x", "|abc", "|bc"],
    ["rx", "|abc", "|xbc"],
    ["dd", "a\n|b\nc", "a\n|c"],
    ["yyp", "|a\nb", "a\n|a\nb"],
    ["ccx<Esc>", "a\n|bc\nd", "a\n|x\nd"],
    ["D", "a|bc", "|a"],
    ["Cx<Esc>", "a|bc", "a|x"],
    ["xp", "|ab", "b|a"],
    ["xP", "ab|c", "a|cb"],
    ["xu", "|abc", "|abc"],
    ["xu<C-r>", "|abc", "|bc"],
    ["x.", "|abc", "|c"],
    ["J", "|a\nb", "a| b"],
    [">>", "|a", "  |a"],
    ["<<", "  |a", "|a"],
    ["~", "|ab", "A|b"],
  ],
  operators: [
    ["dw", "|foo bar", "|bar"],
    ["c$x<Esc>", "a|bc", "a|x"],
    ["d}", "|a\nb\n\nc", "|\nc"],
    ["2d}", "|a\nb\n\nc\nd\n\ne", "|\ne"],
    ["c}X<Esc>", "a\n|b\n\nc", "a\nX\n\nc"],
    // c} is characterwise: the part of the first line before the cursor stays.
    ["c}X<Esc>", "ab|c\ndef\n\nghi", "abX\n\nghi"],
    ["dG", "a\n|b\nc", "|a"],
    ["d3G", "a\n|b\nc\nd", "a\n|d"],
    ["3dd", "|a\nb\nc\nd", "|d"],
    ["5j", "|1\n2\n3\n4\n5\n6\n7", "1\n2\n3\n4\n5\n|6\n7"],
    ["d2w", "|a b c", "|c"],
    ["y$P", "|ab", "a|bab"],
  ],
  textObjects: [
    ["diw", "foo b|ar baz", "foo | baz"],
    ["daw", "foo b|ar baz", "foo |baz"],
    ['di"', 'x "a|b" y', 'x "|" y'],
    ['da"', 'x "a|b" y', "x |y"],
    ["di'", "x 'a|b' y", "x '|' y"],
    ["da'", "x 'a|b' y", "x |y"],
    // A backslash keeps the quote inside the string; the pair still ends at the unescaped one.
    ['di"', 'x "a\\"|b" y', 'x "|" y'],
    // Between two strings the pair is the two quotes around the space.
    ['di"', '"a"| "b"', '"a"|"b"'],
    // A quote before the cursor and none after it is no string: nothing changes.
    ['di"', 'x "ab"| y', 'x "ab"| y'],
    // A count takes the tag one level further out.
    ["2dit", "<a><b>x|y</b></a>", "<a>|</a>"],
    // A count past the outermost pair changes nothing, like Vim.
    ["3dit", "<a><b>x|y</b></a>", "<a><b>x|y</b></a>"],
    // A > inside an attribute value does not end the tag.
    ["dit", '<p class="a>b">x|y</p>', '<p class="a>b">|</p>'],
    // An unclosed or mismatched tag pair is no tag: nothing changes and nothing throws.
    ["dit", "<p>a|b", "<p>a|b"],
    ["dat", "<b>x|y</i>", "<b>x|y</i>"],
    ["di(", "f(a|b)", "f(|)"],
    ["da(", "f(a|b)", "|f"],
    ["di{", "{a|b}", "{|}"],
    ["da{", "x{a|b}", "|x"],
    ["di[", "[a|b]", "[|]"],
    ["da[", "x[a|b]", "|x"],
    ["dit", "<b>a|b</b>", "<b>|</b>"],
    ["dat", "x<b>a|b</b>y", "x|y"],
    ["dip", "a\n|b\n\nc", "|\nc"],
    ["dap", "a\n|b\n\nc", "|c"],
  ],
  visual: [
    ["vld", "|abc", "|c"],
    ["Vd", "a\n|b\nc", "a\n|c"],
    ["<C-v>jd", "|ab\ncd", "|b\nd"],
    ["vlohd", "a|bcd", "|d"],
    ["<C-v>jIx<Esc>", "|ab\ncd", "xab\nxcd"],
    ["<C-v>jAx<Esc>", "|ab\ncd", "axb\ncxd"],
  ],
  // "+y/"+p go through navigator.clipboard, which headless WebKit denies: manual checklist.
  registers: [
    ['"ayyj"ap', "|a\nb", "a\nb\n|a"],
    ['yyjdd"0p', "|a\nb", "a\n|a"],
    // d} and dG fill the register like every other linewise delete, so the lines can come back.
    ['"ad}"ap', "|a\nb\n\nc", "\n|a\nb\nc"],
    ['"adG"ap', "|a\nb\nc", "\n|a\nb\nc"],
  ],
  macros: [["qaxq@a@@", "|abcd", "|d"]],
  marks: [
    ["maj'a", "a\n|b\nc", "a\n|b\nc"],
    ["G<C-o>", "|a\nb\nc", "|a\nb\nc"],
    ["G<C-o><C-i>", "|a\nb\nc", "a\nb\n|c"],
  ],
  // M24: brackets close themselves, gc comments (CM6's toggleLineComment), surround like nvim-surround.
  basics: [
    ["i(x<Esc>", "|", "(x)"],
    ['i"<Esc>', "|", '""'],
    ["i(<BS><Esc>", "|a", "a"],
    ["ysiw)", "f|oo bar", "(foo) bar"],
    ["ysiw(", "f|oo", "( foo )"],
    ['ysiw"', "f|oo", '"foo"'],
    ["yss]", "  |a b", "  [a b]"],
    ["ds(", "f(a|b)", "fab"],
    ["ds(", "f( a|b )", "fab"],
    ['ds"', 'x "a|b" y', "x ab y"],
    ["ds)", "((a)|)", "(a)"],
    ["cs\"'", 'x "a|b"', "x 'ab'"],
    ["cs({", "(a|b)", "{ ab }"],
    ["vlS)", "|ab c", "(ab) c"],
    // M40: . repeats a surround with the same characters.
    ["ysiw)W.", "f|oo bar", "(foo) (bar)"],
    ["ds(j.", "(a|)\n(b)", "a\nb"],
    ["cs\"'j.", '"a|"\n"b"', "'a'\n'b'"],
    ["yss]j.", "|a\nb", "[a]\n[b]"],
  ],
  ex: [
    [":s/a/b/<CR>", "|a a", "b a"],
    [":%s/a/b/g<CR>", "a\na a", "b\nb b"],
    [":2<CR>", "|a\nb\nc", "a\n|b\nc"],
  ],
};

// M63: the daily nvim commands that weren't in the list above. Gaps found here are in `gaps` below.
const fidelity: Case[] = [
  // :g and :v with commands, :normal, ranges on :s and :d
  [":g/a/d<CR>", "a1\nb\na2\nc", "b\nc"],
  [":v/a/d<CR>", "a1\nb\na2\nc", "a1\na2"],
  [":g/a/s/$/!/<CR>", "a1\nb\na2", "a1!\nb\na2!"],
  [":g/a/normal Ax<CR>", "a1\nb\na2", "a1x\nb\na2x"],
  [":%normal Ax<CR>", "a\nb", "ax\nbx"],
  [":2,3normal Ax<CR>", "a\nb\nc\nd", "a\nbx\ncx\nd"],
  [":2,3s/./X/<CR>", "aa\nbb\ncc\ndd", "aa\nXb\nXc\ndd"],
  [":2,3d<CR>", "a\nb\nc\nd", "a\nd"],
  [":%s/a/b/g<CR>", "a a\na", "b b\nb"],
  [":s/a/b/g<CR>", "a a\na", "b b\na"],
  [":.,+1s/a/X/<CR>", "a\na\na", "X\nX\na"],
  [":%s/(a)(b)/$2$1/<CR>", "ab ab", "ba ab"],
  [":%s/(a)(b)/\\2\\1/<CR>", "ab ab", "ba ab"],
  [":%s/\\(a\\)\\(b\\)/\\2\\1/<CR>", "ab ab", "ba ab"],
  [":%s/\\(a\\)\\(b\\)/\\2\\1/g<CR>", "ab ab", "ba ba"],
  [":%s/\\<cat\\>/dog/g<CR>", "cat concatenate cat", "dog concatenate dog"],
  [":g/\\(foo\\)\\|bar/d<CR>", "foo\nx\nbar\ny", "x\ny"],
  [":%s/a\\+/X/<CR>", "aaa b", "X b"],
  [":%s/\\vx(y)+/Z/<CR>", "xyy", "Z"],
  [":%s/\\cFOO\\+/x/<CR>", "foo", "x"],
  [":%s/a/b\\rc/<CR>", "a", "b\nc"],
  [":%s/\\(a\\)/[&]/<CR>", "xa", "x[a]"],
  [":%s/a/&&/<CR>", "a", "aa"],
  [":%s/x/cost$&/<CR>", "x", "cost$x"],
  [":%s/\\(a\\)/\\0\\1/<CR>", "a", "aa"],
  [":%s/a\\{2}/X/<CR>", "aaa", "Xa"],
  [":%s/\\(a\\)]/\\1/<CR>", "a]", "a"],
  [":s#a#c#<CR>", "a#bb", "c#bb"],
  [":s/a\\/b/c/<CR>", "a/b", "c"],
  [":s/a\\/b\\+/c/<CR>", "a/bb", "c"],
  [":%s/\\cfoo\\+/<CR>", "FOO bar", " bar"],
  [":%s/\\Cfoo\\+/X/g<CR>", "FOO foo", "FOO X"],
  [":%s/\\l\\+/X/g<CR>", "FOO bar", "FOO X"],
  [":g/\\cFOO/d<CR>", "foo\nbar", "bar"],
  [":%s/\\(x\\)/$100/g<CR>", "x", "$100"],
  [":%s/\\<CC\\>/$$(CC)/g<CR>", "CC", "$$(CC)"],
  [":g/\\(a\\)/s/\\(b\\)/\\1\\1/<CR>", "ab\ncb", "abb\ncb"],
  [":m 2<CR>", "|a\nb\nc", "b\n|a\nc"],
  [":%s/a/b/gc<CR>yn", "a a", "b a"],
  [":m0<CR>", "a\n|b", "|b\na"],
  [":t.<CR>", "|a\nb", "a\n|a\nb"],
  [":><CR>", "|a", "  |a"],
  [":m+1<CR>", "|a\nb\nc", "b\n|a\nc"],
  [":1,2m$<CR>", "|a\nb\nc", "c\na\n|b"],
  [":t0<CR>", "a\n|b", "|b\na\nb"],
  [":2,3t0<CR>", "a\nb\n|c", "b\n|c\na\nb\nc"],
  [":1,2><CR>", "|a\nb\nc", "  a\n  b\nc"],
  [":<<CR>", "  |a", "|a"],
  [":m$<CR>", "|a\nb", "b\n|a"],
  // macros over lines, counts
  ["qaA!<Esc>jq3@a", "|a\nb\nc\nd\ne", "a!\nb!\nc!\nd!\ne"],
  ["qaA!<Esc>jq:2,4normal @a<CR>", "|a\nb\nc\nd\ne", "a!\nb!\nc!\nd!\ne"],
  ["qqxq@q@@", "|abcd", "|d"],
  // registers: named, append, black hole, numbered, yank register 0
  ['"ayy"Ayyj"ap', "|a\nb", "a\nb\na\na"],
  ['yyj"_ddp', "|a\nb", "a\n|a"],
  ['yyjdd"0p', "|a\nb", "a\n|a"],
  ['"ayiwj"bdd"ap', "|foo\nbar", "ffoooo"],
  // visual: gv, o, block insert/append, visual line operators, a visual selection with . repeat
  ["vly<Esc>gvd", "|abc", "|c"],
  ["vlohd", "a|bcd", "|d"],
  ["<C-v>jlc!<Esc>", "|ab\ncd", "!\n!"],
  ["<C-v>j$Ax<Esc>", "|a\nbb", "ax\nbbx"],
  ["Vjd", "|a\nb\nc", "c"],
  ["Vj>", "|a\nb", "  a\n  b"],
  ["vjJ", "|a\nb", "a b"],
  ["vi(y$p", "f(|ab)", "f(ab)ab"],
  ["viwUw.", "|ab cd", "AB CD"],
  // search and word motions
  ["*", "|foo x foo", "foo x |foo"],
  ["#", "foo x |foo", "|foo x foo"],
  ["g*", "|foo foobar", "foo |foobar"],
  ["/b<CR>nN", "|a b b", "a |b b"],
  [":noh<CR>", "|a", "|a"],
  // text object variants and counts
  ["ci(x<Esc>", "f(|a, b)", "f(x)"],
  ["ca[x<Esc>", "g[|a]", "gx"],
  ["d2aw", "|a b c d", "|c d"],
  ["yiwwviwp", "|a b", "a |a"],
  ["dis", "One. T|wo. Three.", "One.  Three."],
  // misc nvim habits
  ["ddp", "|a\nb", "b\n|a"],
  ["xp", "|ab", "b|a"],
  ["~~", "|ab", "AB"],
  ["gUiw", "|ab cd", "|AB cd"],
  ["guu", "|AB", "|ab"],
  ["g~~", "|aB", "|Ab"],
  ["J", "|a\n  b", "a| b"],
  ["gJ", "|a\nb", "a|b"],
  ["3x", "|abcd", "|d"],
  ["r<CR>", "a|b", "a\n|"],
  ["ZZ", "|a", "|a"],
  ["==", "|a", "|a"],
  ["o<Esc>", "|a", "a\n|"],
  ["yyP", "|a", "|a\na"],
  ["Yp", "|a\nb", "a\n|a\nb"],
  ["cwx<Esc>w.", "|a a", "x x"],
  ["ct,x<Esc>", "|ab, c", "|x, c"],
  ["%", "|(a)", "(a|)"],
  ["di<", "<|a>", "<>"],
  ["dt)", "f(|ab)", "f()"],
  ["d/c<CR>", "|ab c", "|c"],
  ["dgg", "a\n|b", "|"],
  ["d$", "a|bc", "|a"],
  ["zz", "|a", "|a"],
  ["m'", "|a", "|a"],
  ["gg=G", "|a\nb", "a\nb"],
  ["<C-a>", "|x 5", "x |6"],
  ["<C-x>", "|x 5", "x |4"],
  ["5<C-a>", "|x 5", "x 1|0"],
  ["gi", "|a", "|a"],
  ["g;", "|a", "|a"],
];

// Known gaps of codemirror-vim, documented in docs/01-research.md (Vim core list). test.fails keeps them honest:
// if a gap gets fixed upstream, the test turns red and the list gets updated.
const gaps = new Set<string>([
  "xP",
  "y$P", // P leaves the cursor one past the pasted text, vim puts it on the last pasted char
]);

for (const [group, cases] of Object.entries(groups)) {
  describe(group, () => {
    for (const [keys, start, want] of cases) {
      (gaps.has(keys) ? test.fails : test)(`${keys}  ${JSON.stringify(start)}`, async () => {
        const v = await run(start, keys);
        await vi.waitFor(() => expect(shown(v, want.includes("|"))).toBe(want), { timeout: 500 });
      });
    }
  });
}

describe("vim patterns", () => {
  // Editors.ex, the app's command line, goes through vimEx and Vim.handleEx.
  test("vimEx translates a line for Vim.handleEx", () => {
    const v = mount("ab ab");
    const cm = getCM(v)!;
    const out = vimEx(cm, "%s/\\(a\\)\\(b\\)/\\2\\1/g");
    expect(out).toBe("%s/(a)(b)/$2$1/g");
    Vim.handleEx(cm as never, out!);
    expect(v.state.doc.toString()).toBe("ba ba");
  });

  test("vimEx refuses a line it can't translate and says why", () => {
    const v = mount("abc");
    expect(vimEx(getCM(v)!, "%s/\\zs/x/")).toBeNull();
    expect(document.body.textContent).toContain("unsupported in pattern: \\zs");
    expect(v.state.doc.toString()).toBe("abc");
  });

  test("the history keeps the line as typed", async () => {
    await run("ab", ":%s/\\(a\\)/x/<CR>");
    const h = Vim.getVimGlobalState_().exCommandHistoryController.historyBuffer;
    expect(h[h.length - 1]).toBe("%s/\\(a\\)/x/");
    expect(h).not.toContain("%s/(a)/x/");
  });

  test("a pattern that can't be translated shows why and changes nothing", async () => {
    const v = await run("abc", ":%s/\\zs/x/<CR>");
    expect(v.state.doc.toString()).toBe("abc");
    await vi.waitFor(() => expect(document.body.textContent).toContain("unsupported in pattern: \\zs"), { timeout: 500 });
  });

  test("a search pattern that can't be translated shows why and does not move", async () => {
    // A match before the error: the error must not jump to it, and must leave the cursor where it was.
    const v = await run("|foo x foo", "/foo<CR>/\\zs<CR>");
    expect(shown(v, true)).toBe("foo x |foo");
    await vi.waitFor(() => expect(document.body.textContent).toContain("unsupported in pattern: \\zs"), { timeout: 500 });
  });

  // The preview on every key goes through the same translation, but a half-typed pattern stays quiet.
  test("a half-typed pattern clears the preview without an error", async () => {
    const v = await run("|abc", "/\\zs<BS><Esc>");
    expect(shown(v, true)).toBe("|abc");
    expect(v.dom.parentElement?.textContent ?? "").not.toContain("unsupported");
  });

  // Without the translation the overlay searches for "<foo", so nothing is highlighted before Enter.
  test("the preview between the keys translates the pattern", async () => {
    const v = await run("|x foo", "/\\<foo");
    await vi.waitFor(() => expect(v.dom.querySelectorAll(".cm-searchMatch").length).toBe(1), { timeout: 500 });
  });

  // ":set nopcre" hands the Vim patterns back to the library: the translation must stay out of the way.
  test(":set nopcre keeps the library's own translation", async () => {
    const v = await run("|a1 b2", ":set nopcre<CR>/\\(b\\d\\)<CR>");
    try {
      expect(shown(v, true)).toBe("a1 |b2");
      // Back on pcre the group is ours again, and \< needs the translation.
      await userEvent.keyboard(":set pcre{Enter}/\\<a\\d\\>{Enter}");
      expect(shown(v, true)).toBe("|a1 b2");
    } finally {
      Vim.handleEx(getCM(v)! as never, "set pcre");
    }
  });
});

describe("folds", () => {
  const src = "|function f() {\n  a\n}\nfunction g() {\n  b\n}";
  const folded = (v: EditorView) => foldedRanges(v.state).size;
  for (const [keys, n] of [
    ["za", 1],
    ["zazo", 0],
    ["zc", 1],
    ["zMzR", 0],
    ["zM", 2],
  ] as const) {
    (gaps.has(keys) ? test.fails : test)(keys, async () => {
      const v = await run(src, keys, [javascript()]);
      expect(folded(v)).toBe(n);
    });
  }
});

describe("comments", () => {
  for (const [keys, start, want] of [
    ["gcc", "|a = 1", "// a = 1"],
    ["gcj", "|a\nb", "// a\n// b"],
    ["Vjgc", "|a\nb", "// a\n// b"],
    ["gccgcc", "|a", "a"],
  ]) {
    test(keys, async () => {
      const v = await run(start, keys, [javascript()]);
      await vi.waitFor(() => expect(shown(v, false)).toBe(want), { timeout: 500 });
    });
  }
});

describe("viewport", () => {
  const long = "|" + Array.from({ length: 100 }, (_, i) => `line ${i + 1}`).join("\n");
  const line = (v: EditorView) => v.state.doc.lineAt(v.state.selection.main.head).number;
  // CM6 measures and scrolls in the next frame, so the keys need a pause between them.
  const settle = () => new Promise((r) => setTimeout(r, 50));
  const press = async (keys: string) => {
    await userEvent.keyboard(toUserEvent(keys));
    await settle();
  };
  test("<C-d> <C-u>", async () => {
    const v = mount(long);
    await settle();
    await press("<C-d>");
    expect(line(v)).toBeGreaterThan(1);
    // From the end, not back to the top: if <C-d> didn't scroll (font metrics differ per OS), <C-u> has nothing to undo.
    await press("G");
    await press("<C-u>");
    expect(line(v)).toBeLessThan(100);
    expect(line(v)).toBeGreaterThan(80);
  });
  test("H M L", async () => {
    const v = mount(long);
    await settle();
    await press("L");
    const last = line(v);
    expect(last).toBeGreaterThan(3);
    await press("M");
    expect(line(v)).toBeGreaterThan(1);
    expect(line(v)).toBeLessThan(last);
    await press("H");
    expect(line(v)).toBe(1);
  });
  test("zz centers the cursor line", async () => {
    const v = mount(long);
    await settle();
    await press("50G");
    await press("zz");
    const top = v.lineBlockAt(v.state.selection.main.head).top - v.scrollDOM.scrollTop;
    expect(Math.abs(top - v.scrollDOM.clientHeight / 2)).toBeLessThan(v.defaultLineHeight * 2);
  });
});

describe("ex commands and leader keys run commands", () => {
  test.each([
    [":w<CR>", "file.save()"],
    [":w!<CR>", "file.save(!)"],
    [":q<CR>", "pane.close()"],
    [":q!<CR>", "pane.close(!)"],
    [":qa<CR>", "app.quit()"],
    [":qa!<CR>", "app.quit(!)"],
    [":wq<CR>", "file.saveClose()"],
    [":e src/a.go<CR>", "file.open(src/a.go)"],
    [":e!<CR>", "file.open(!)"],
    [":sp<CR>", "pane.splitDown()"],
    [":vs<CR>", "pane.splitRight()"],
    [";w<CR>", "file.save()"],
    [" e", "prime(<Space>e)"],
    [" ff", "find.files()"],
    [" fk", "find.commands()"],
    [":terminal<CR>", "term.split()"],
    [":bn<CR>", "tab.next()"],
    [":bp<CR>", "tab.prev()"],
    [":ls<CR>", "find.buffers()"],
    [":tabnew<CR>", "tab.reopen()"],
    [" t", "prime(<Space>t)"],
    [" gg", "term.lazygit()"],
    ["<C-w>v", "pane.splitRight()"],
    ["<C-w>l", "pane.right()"],
    ["<C-h>", "pane.left()"],
    ["<C-j>", "pane.down()"],
  ])("%s", async (keys, want) => {
    const calls: string[] = [];
    installVim(
      (id, arg) => void calls.push(`${id}(${arg ?? ""})`),
      normal,
      (k) => void calls.push(`prime(${k})`),
    );
    await run("|a", keys);
    await vi.waitFor(() => expect(calls.join(" ")).toBe(want), { timeout: 500 });
  });
});

describe(":retab", () => {
  test("rewrites the whole file and keeps the cursor on its line", async () => {
    const v = mount("\tx\n\ty\n\tz");
    await userEvent.keyboard("j");
    Vim.handleEx(getCM(v)! as never, "retab");
    expect(v.state.doc.toString()).toBe("    x\n    y\n    z");
    expect(v.state.doc.lineAt(v.state.selection.main.head).number).toBe(2);
  });

  test("keeps the screen column of the cursor past a tab", () => {
    const v = mount("x\t|y");
    Vim.handleEx(getCM(v)! as never, "retab");
    expect(v.state.doc.toString()).toBe("x   y");
    expect(v.state.selection.main.head).toBe(4);
  });

  test("keeps the last cell of a tab under the cursor", () => {
    const v = mount("\t|\tx");
    Vim.handleEx(getCM(v)! as never, "retab");
    expect(v.state.doc.toString()).toBe("        x");
    expect(v.state.selection.main.head).toBe(7);
  });

  test("a range touches only its lines, and ! turns their spaces into tabs", () => {
    const v = mount("    x\n    y\n    z", [indentUnit.of("\t")]);
    Vim.handleEx(getCM(v)! as never, "2,3retab");
    expect(v.state.doc.toString()).toBe("    x\n    y\n    z");
    Vim.handleEx(getCM(v)! as never, "2,3retab!");
    expect(v.state.doc.toString()).toBe("    x\n\ty\n\tz");
  });
});

test("y} yanks to the paragraph end characterwise", async () => {
  mount("ab|c\ndef\n\nghi");
  await userEvent.keyboard("y}");
  const register = Vim.getRegisterController().getRegister('"');
  expect(register.toString()).toBe("c\ndef");
  expect(register.linewise).toBe(false);
});

test("y1G yanks the lines up to the target upwards", async () => {
  mount("a\nb\n|c\nd");
  await userEvent.keyboard("y1G");
  const register = Vim.getRegisterController().getRegister('"');
  expect(register.toString()).toBe("a\nb\nc\n");
  expect(register.linewise).toBe(true);
});

test("the search history keeps the query as typed", async () => {
  mount("|x foo");
  await userEvent.keyboard(toUserEvent("/\\<foo\\><CR>"));
  const h = Vim.getVimGlobalState_().searchHistoryController;
  expect(h.historyBuffer).toContain("\\<foo\\>");
  expect(h.historyBuffer).not.toContain("\\bfoo\\b");
});

test("a search that fails to translate drops the pending operator", async () => {
  const v = mount("|one two");
  await userEvent.keyboard(toUserEvent("d/\\zs<CR>w"));
  // the failed search leaves normal mode; w moves the cursor instead of deleting through the stale d
  expect(v.state.doc.toString()).toBe("one two");
});

test("a recalled search history previews the translated pattern", async () => {
  const v = mount("|foo bar");
  await userEvent.keyboard(toUserEvent("/\\<foo\\><CR>"));
  await userEvent.keyboard(toUserEvent("/zzz<CR>")); // a miss replaces the highlight of the first search
  await vi.waitFor(() => expect(v.dom.querySelectorAll(".cm-searchMatch").length).toBe(0));
  await userEvent.keyboard("/{ArrowUp}{ArrowUp}");
  await vi.waitFor(() => expect(v.dom.querySelectorAll(".cm-searchMatch").length).toBeGreaterThan(0));
});

test(":retab keeps the cursor on an untouched line with an astral character", async () => {
  const v = mount("😀x|\n\ty");
  Vim.handleEx(getCM(v)! as never, "2retab");
  expect(v.state.doc.toString()).toBe("😀x\n    y");
  expect(v.state.selection.main.head).toBe(3);
});

test("dG leaves a read-only snapshot unchanged and its register alone", async () => {
  const v = mount("a\nb|c", [EditorState.readOnly.of(true)]);
  Vim.getRegisterController().pushText('"', "yank", "kept", false);
  await userEvent.keyboard("dG");
  expect(v.state.doc.toString()).toBe("a\nbc");
  expect(Vim.getRegisterController().getRegister('"').toString()).toBe("kept");
});

test(":retab leaves a read-only snapshot unchanged", async () => {
  const v = mount("\tx|\n\ty", [EditorState.readOnly.of(true)]);
  Vim.handleEx(getCM(v)! as never, "retab");
  expect(v.state.doc.toString()).toBe("\tx\n\ty");
});

// M55: text objects and motions from the syntax tree (the grammar is a mounted extension, so each case names one).
describe("structural text objects", () => {
  const ts = javascript({ typescript: true });
  const FN = "function a() {\n  one();\n}\n\nfunction b(x, y|y, z) {\n  two(x);\n  return 1;\n}\n\nfunction c() {}\n";
  const cases: Case[] = [
    ["dif", FN, "function a() {\n  one();\n}\n\nfunction b(x, yy, z) {\n}\n\nfunction c() {}\n"],
    ["daf", FN, "function a() {\n  one();\n}\n\n\n\nfunction c() {}\n"],
    ["cifx<Esc>", "function a() {\n  o|ne();\n}\n", "function a() {\nx}\n"],
    ["daa", "f(a, b|b, c)", "f(a, c)"],
    ["dia", "f(a, b|b, c)", "f(a, , c)"],
    ["daa", "f(a, b, c|c)", "f(a, b)"],
    ["cia1<Esc>", "f(a, g(x, |y), c)", "f(a, g(x, 1), c)"],
    ["vafd", "x;\nfunction a() { |one() }\ny;", "x;\n\ny;"],
    ["]f", "|x;\nfunction a() {}\nfunction b() {}\n", "x;\n|function a() {}\nfunction b() {}\n"],
    ["]f]f", "|x;\nfunction a() {}\nfunction b() {}\n", "x;\nfunction a() {}\n|function b() {}\n"],
    ["[f", "function a() {}\nfunction b() {}\nx|;\n", "function a() {}\n|function b() {}\nx;\n"],
  ];
  for (const [keys, start, want] of cases) {
    test(`${keys}  ${JSON.stringify(start)}`, async () => {
      const v = await run(start, keys, [ts]);
      await vi.waitFor(() => expect(shown(v, want.includes("|"))).toBe(want), { timeout: 500 });
    });
  }

  test("+ grows the selection by syntax, - takes the last step back", async () => {
    const v = mount("function a() { call(ab|c, 1) }", [ts]);
    const sel = () => v.state.sliceDoc(v.state.selection.main.from, v.state.selection.main.to);
    await userEvent.keyboard("+");
    await vi.waitFor(() => expect(sel()).toBe("abc"));
    await userEvent.keyboard("+");
    await vi.waitFor(() => expect(sel()).toBe("(abc, 1)"));
    await userEvent.keyboard("+");
    await vi.waitFor(() => expect(sel()).toBe("call(abc, 1)"));
    await userEvent.keyboard("-");
    await vi.waitFor(() => expect(sel()).toBe("(abc, 1)"));
    await userEvent.keyboard("-");
    await vi.waitFor(() => expect(sel()).toBe("abc"));
    await userEvent.keyboard("d");
    await vi.waitFor(() => expect(v.state.doc.toString()).toBe("function a() { call(, 1) }"));
  });
});

describe("daily nvim commands (M63)", () => {
  for (const [keys, start, want] of fidelity) {
    (gaps.has(keys) ? test.fails : test)(`${keys}  ${JSON.stringify(start)}`, async () => {
      const v = await run(start, keys);
      await vi.waitFor(() => expect(shown(v, want.includes("|"))).toBe(want), { timeout: 500 });
    });
  }
});

test("a message left open on a tab switch does not come back as an empty box", () => {
  const v = mount("a");
  const el = document.createElement("div");
  el.textContent = "msg";
  getCM(v)!.openNotification(el, { bottom: true, duration: 0 });
  const left = v.state;
  v.setState(EditorState.create({ extensions: editorExtensions() }));
  swapState(v, left);
  expect(v.dom.querySelector(".cm-vim-panel")).toBeNull();
});
