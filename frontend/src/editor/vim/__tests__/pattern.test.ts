import { describe, expect, test } from "vitest";
import { isError, rewriteEx, vimPattern, vimReplacement, vimSearchPattern } from "../pattern";

describe("vimPattern", () => {
  const table: [string, string, string?][] = [
    ["\\(a\\)\\(b\\)", "(a)(b)"],
    ["a\\|b", "a|b"],
    ["a\\+", "a+"],
    ["colou\\=r", "colou?r"],
    ["\\<word\\>", "\\bword\\b"],
    ["\\(x\\)(y)", "(x)\\(y\\)"],
    ["\\vfoo(bar)+", "foo(bar)+"],
    ["\\Va.b", "a\\.b"],
    ["\\cFoo", "Foo", "i"],
    ["[a-z]\\+", "[a-z]+"],
    ["a\\{1,3\\}", "a{1,3}"],
    ["\\d\\+", "\\d+"],
    ["^\\(a\\)$", "^(a)$"],
    ["a^b\\+", "a\\^b+"],
    ["[(]\\+", "[(]+"],
    ["\\bfoo\\+", "\\bfoo+"],
    ["\\u\\+", "[A-Z]+"],
    ["\\u0041\\+", "\\u0041+"],
    ["\\V^foo$", "\\^foo\\$"],
    ["\\V\\^foo\\$", "^foo$"],
    ["a\\/b\\+", "a\\/b+"],
    ["a\\{2}", "a{2}"],
    ["a\\{,3\\}", "a{0,3}"],
    ["\\va{,3}", "a{0,3}"],
    ["\\Cfoo\\+", "(?-i:foo+)"],
    ["\\l\\+", "(?-i:[a-z])+"],
    ["\\c\\l\\+", "[a-z]+", "i"],
    ["\\cfoo\\", "foo\\", "i"],
    ["\\(a\\)]", "(a)\\]"],
    ["\\v(a)]", "(a)\\]"],
    ["\\V[x]", "\\[x\\]"],
    ["[]x]\\+", "[\\]x]+"],
    ["a[\\+", "a\\[+"],
    ["[a\\]b]\\+", "[a\\]b]+"],
  ];
  test.each(table)("%s", (src, pattern, flags = "") => {
    expect(vimPattern(src)).toEqual({ pattern, flags });
  });

  // Without a Vim construct the JavaScript spelling is kept: the existing tests and habits depend on it.
  test.each(["(a)(b)", "a+", "a|b", "a{2}", "a.*b", "foo", "\\d+", "[\\d]", "\\bfoo\\B", "(\\u0041)+", ""])(
    "unchanged: %s",
    (src) => {
      expect(vimPattern(src)).toEqual({ pattern: src, flags: "" });
    },
  );

  test.each([
    "\\zs",
    "a\\zeb",
    "\\%(a\\)",
    "a\\@=",
    "a\\{-1,}",
    "\\va{-}",
    "\\x",
    "\\h",
    "\\k",
    "\\_s",
    "\\x\\+",
    "\\h\\+",
    "a\\{foo\\}",
  ])("unsupported: %s", (src) => {
    const r = vimPattern(src);
    expect(isError(r) && r.error).toMatch(/^unsupported in pattern: /);
  });
});

describe("vimReplacement", () => {
  test.each([
    ["\\2\\1", "$2$1"],
    ["cost$\\1", "cost$$$1"],
    ["x\\\\1", "x\\\\1"],
    // The whole match is written "$\&" so the library's own & handling leaves it alone (and a leading & works).
    ["&", "$\\&"],
    ["a&b", "a$\\&b"],
    ["cost$&", "cost$$$\\&"],
    ["\\0x", "$\\&x"],
    ["a\\1&\\&", "a$1$\\&\\&"],
    ["$1&", "$1$\\&"],
    ["$$1&", "$$1$\\&"],
    ["$$&", "$$$$$\\&"],
    ["&\\", "$\\&\\"],
  ])("%s", (src, out) => {
    expect(vimReplacement(src)).toBe(out);
  });

  test("escapes literal $ in vim-mode replacements", () => {
    expect(vimReplacement("$100", true)).toBe("$$100");
    expect(vimReplacement("$$(CC)", true)).toBe("$$$$(CC)");
  });

  test.each(["$2$1", "bar", "a\\nb", "a\\rb", "\\&", "x\\\\1", "x\\\\"])("unchanged: %s", (src) => {
    expect(vimReplacement(src)).toBe(src);
  });

  test.each(["\\U&", "\\u\\1"])("unsupported: %s", (src) => {
    const r = vimReplacement(src);
    expect(isError(r) && r.error).toMatch(/^unsupported in replacement: /);
  });
});

describe("vimSearchPattern", () => {
  test.each([
    ["\\(a\\)\\+", "(a)+"],
    ["\\<word\\>", "\\bword\\b"],
    ["\\cFOO", "FOO/i"],
    ["\\Cfoo\\+", "(?-i:foo+)"],
    ["a\\{2,3\\}", "a{2,3}"],
    // The library reads an unescaped "/" as the start of its flags.
    ["a/b\\+", "a\\/b+"],
    // even when there is no Vim construct to translate
    ["a/b", "a\\/b"],
    // like :s, the delimiter gets a backslash even inside a collection
    ["[a/b]\\+", "[a\\/b]+"],
    // A trailing "/i" is the library's flag suffix, not part of the pattern: translate and keep the flag.
    ["\\<FOO\\>/i", "\\bFOO\\b/i"],
    ["FOO/i", "FOO/i"],
    ["\\cFOO/i", "FOO/i"],
  ])("%s", (src, out) => {
    expect(vimSearchPattern(src)).toBe(out);
  });

  test.each(["foo", "(a)(b)", "a+", "\\bfoo\\B", "[A-Z]+"])("unchanged: %s", (src) => {
    expect(vimSearchPattern(src)).toBe(src);
  });

  // The search history keeps the translated query, so a recalled one is translated a second time.
  test.each(["\\(a\\)\\+", "\\cFOO", "\\Cfoo", "a\\{2\\}", "a/b", "\\<FOO\\>/i"])("idempotent: %s", (src) => {
    const once = vimSearchPattern(src);
    expect(isError(once)).toBe(false);
    expect(vimSearchPattern(once as string)).toBe(once);
  });

  // Vim repeats the last search for an empty pattern; "\c" or "\C" alone is one.
  test.each(["", "\\c", "\\C"])("no pattern: %s", (src) => {
    expect(vimPattern(src)).toEqual({ pattern: "", flags: "" });
    expect(vimSearchPattern(src)).toBe("");
  });

  test("unsupported constructs keep their message", () => {
    const r = vimSearchPattern("a\\zsb");
    expect(isError(r) && r.error).toBe("unsupported in pattern: \\zs");
  });
});

describe("rewriteEx", () => {
  test.each([
    ["%s/\\(a\\)\\(b\\)/\\2\\1/g", "%s/(a)(b)/$2$1/g"],
    ["s#a\\+#c/d#", "s#a+#c/d#"],
    ["s#a/b\\+#c#", "s#a\\/b+#c#"],
    ["s#a\\#b\\+#c#", "s#a\\#b+#c#"],
    ["s#x#a&b#", "s#x#a$\\&b#"],
    ["g/\\(x\\)/s/\\(a\\)/\\1b/", "g/(x)/s/(a)/$1b/"],
    ["'<,'>s/\\<a\\>/b/", "'<,'>s/\\ba\\b/b/"],
    ["%s/\\cfoo\\+/x/g", "%s/foo+/x/ig"],
    ["%s/\\cfoo\\+/x", "%s/foo+/x/i"],
    ["s/\\cfoo", "s/foo//i"],
    ["v/\\(a\\)\\|b/d", "v/(a)|b/d"],
    ["g/\\cFOO/d", "g/(?i:FOO)/d"],
    ["v/\\cFOO/d", "v/(?i:FOO)/d"],
    ["%s/\\(x\\)/$100/g", "%s/(x)/$$100/g"],
    ["g!/\\d\\+/d", "g!/\\d+/d"],
    ["%s/a/\\1/", "%s/a/$1/"],
    ["s/(a)/$1&/", "s/(a)/$1$\\&/"],
  ])("%s", (line, out) => {
    expect(rewriteEx(line)).toBe(out);
  });

  test.each([
    "w",
    "set nu",
    "1,5d",
    "sort",
    "%s/(a)(b)/$2$1/g",
    "g/a/d",
    "s/a/b/g",
    "vs",
    "g!/^$/d",
    "s",
    "s/\\bfoo\\b/X/g",
    "s/\\u0041/X/g",
  ])("unchanged: %s", (line) => {
    expect(rewriteEx(line)).toBe(line);
  });

  test.each(["s/\\zs/x/", "g/a\\zeb/d", "s/\\(a\\)/\\U&/", "g/a/s/\\zs/x/"])("error: %s", (line) => {
    expect(isError(rewriteEx(line))).toBe(true);
  });
});
