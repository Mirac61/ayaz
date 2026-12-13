// Vim patterns for :s, :g and :v (M63). The library takes JavaScript patterns ("pcre" is on), so a pattern with a
// construct only Vim has (\( \) \| \+ \< \zs \v ...) is translated; everything else passes through unchanged and the
// JavaScript spelling that already works (:%s/(a)(b)/$2$1/) keeps working.

export type Result<T> = T | { error: string };

export const isError = <T>(r: Result<T>): r is { error: string } => typeof r === "object" && r !== null && "error" in r;

const unsupported = (what: string, where = "pattern") => ({ error: `unsupported in ${where}: ${what}` });

// Escapes that only mean something in Vim: groups, alternation, counts, word edges, case flags, classes.
const VIM_ESCAPE = /^[()|+?={}<>vVcCalu]$/;
const UNSUPPORTED_ESCAPE = /^[z%@_]$/;
const JS_LETTER_ESCAPE = "dDsSwWntrbB";
// JavaScript's \uXXXX, not Vim's \u (an uppercase letter).
const UNICODE_ESCAPE = /^u[0-9a-fA-F]{4}/;

// The end of a [...] collection starting at `i`, or -1 when it never closes (then "[" is a plain character).
function collectionEnd(src: string, i: number): number {
  let j = i + 1;
  if (src[j] === "^") {
    j++;
  }
  // A "]" right after the opening is part of the collection.
  if (src[j] === "]") {
    j++;
  }
  for (; j < src.length; j++) {
    if (src[j] === "\\") {
      j++;
    } else if (src[j] === "]") {
      return j;
    }
  }
  return -1;
}

// A collection in JavaScript: a leading "]" needs a backslash there.
function collection(src: string, i: number, end: number): string {
  const caret = src[i + 1] === "^" ? "^" : "";
  const body = src.slice(i + 1 + caret.length, end);
  return `[${caret}${body.startsWith("]") ? "\\" : ""}${body}]`;
}

function hasVimConstruct(src: string): boolean {
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (c === "\\") {
      const n = src[i + 1] ?? "";
      if (UNICODE_ESCAPE.test(src.slice(i + 1))) {
        i += 5;
        continue;
      }
      if (VIM_ESCAPE.test(n) || UNSUPPORTED_ESCAPE.test(n) || (/[A-Za-z]/.test(n) && !JS_LETTER_ESCAPE.includes(n))) {
        return true;
      }
      i++;
    } else if (c === "[") {
      const end = collectionEnd(src, i);
      i = end < 0 ? i : end;
    }
  }
  return false;
}

// "Magic" is Vim's default: ( ) | + ? { are literal and need a backslash to act.
// shortcut: ~ (last replacement), \%( and \{-} are rejected, upgrade when someone needs them.
export function vimPattern(src: string): Result<{ pattern: string; flags: string }> {
  if (!hasVimConstruct(src)) {
    return { pattern: src, flags: "" };
  }
  let mode: "magic" | "very" | "nomagic" = "magic";
  let caseMode: "smart" | "ignore" | "sensitive" = "smart";
  let flags = "";
  let out = "";
  // True at the start and after \( or \|, where ^ is an anchor.
  let atStart = true;
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    const wasStart: boolean = atStart;
    atStart = false;
    if (c === "\\") {
      const n = src[++i] ?? "";
      if (!n) {
        out += "\\";
      } else if (n === "v" || n === "V") {
        mode = n === "v" ? "very" : "nomagic";
        atStart = wasStart;
      } else if (n === "c") {
        caseMode = "ignore";
        flags = "i";
        atStart = wasStart;
      } else if (n === "C") {
        caseMode = "sensitive";
        flags = "";
        atStart = wasStart;
      } else if (n === "a") {
        out += "[A-Za-z]";
      } else if (n === "l") {
        out += caseMode === "ignore" ? "[a-z]" : "(?-i:[a-z])";
      } else if (UNICODE_ESCAPE.test(src.slice(i))) {
        out += `\\${src.slice(i, i + 5)}`;
        i += 4;
      } else if (n === "u") {
        out += "[A-Z]";
      } else if (UNSUPPORTED_ESCAPE.test(n)) {
        return unsupported(`\\${n}${src[i + 1] ?? ""}`.trimEnd());
      } else if (n === "{" && src[i + 1] === "-" && mode !== "very") {
        return unsupported("\\{-");
      } else if (/[A-Za-z]/.test(n) && !JS_LETTER_ESCAPE.includes(n)) {
        return unsupported(`\\${n}`);
      } else if (mode === "very") {
        // Very magic has the JavaScript spelling; a backslash makes the character literal.
        out += n === "<" || n === ">" ? n : n === "=" ? "=" : `\\${n}`;
      } else if (n === "{") {
        // \{n,m\} and Vim's \{n,m}: the count up to the closing brace; \{,m\} means {0,m}.
        const close = src.indexOf("}", i + 1);
        if (close < 0) {
          return unsupported("\\{");
        }
        const raw = src.slice(i + 1, close).replace(/\\$/, "");
        if (!raw || raw === "," || !/^\d*(,\d*)?$/.test(raw)) {
          return unsupported(`\\{${raw}`);
        }
        out += `{${raw.startsWith(",") ? `0${raw}` : raw}}`;
        i = close;
      } else if ("()|+?=}".includes(n)) {
        out += n === "=" ? "?" : n;
        atStart = n === "(" || n === "|";
      } else if (n === "<" || n === ">") {
        out += "\\b";
      } else if (mode === "nomagic" && ".*^$".includes(n)) {
        out += n;
      } else {
        out += `\\${n}`;
      }
    } else if (c === "[" && mode !== "nomagic") {
      const end = collectionEnd(src, i);
      out += end < 0 ? "\\[" : collection(src, i, end);
      i = end < 0 ? i : end;
    } else if (mode === "very") {
      if (c === "<" || c === ">") {
        out += "\\b";
      } else if (c === "=") {
        out += "?";
      } else if (c === "%" || c === "@") {
        return unsupported(c);
      } else if (c === "{" && src[i + 1] === "-") {
        return unsupported("{-");
      } else if (c === "{" && src[i + 1] === ",") {
        out += "{0";
      } else if (c === "]") {
        out += "\\]";
      } else {
        out += c;
      }
    } else if (c === "^") {
      out += wasStart && mode !== "nomagic" ? "^" : "\\^";
    } else if (c === "$") {
      const next = src.slice(i + 1, i + 3);
      const atEnd = i === src.length - 1 || next === "\\)" || next === "\\|";
      out += atEnd && mode !== "nomagic" ? "$" : "\\$";
    } else if ("()|+?{}]".includes(c)) {
      out += `\\${c}`;
    } else if (mode === "nomagic" && (c === "." || c === "*" || c === "[")) {
      out += `\\${c}`;
    } else {
      out += c;
    }
  }
  // "\c" or "\C" on its own is no pattern: Vim repeats the last search, and an empty pattern does that here.
  if (!out) {
    return { pattern: "", flags: "" };
  }
  // codemirror-vim turns on ignoreCase via smartCase whenever the pattern has no A-Z; \C overrides that.
  if (caseMode === "sensitive" && !/[A-Z]/.test(out)) {
    out = `(?-i:${out})`;
  }
  return { pattern: out, flags };
}

// The library runs the replacement through its own pcre rules afterwards: a bare & becomes the whole match (but
// not at the very start), and \\ \r \n \t \& are unescaped. "$\&" survives that and ends up as JavaScript's $&, so
// that is how the whole match is written. Only \0-\9, & and $ need translating; \n \r \t pass through.
// shortcut: \u \U \l \L \e \E (case changes) are rejected, upgrade with a function replacement.
export function vimReplacement(src: string, vimMode = false): Result<string> {
  if (!/\\[0-9uUlLeE]|(^|[^\\])(\\\\)*&/.test(src) && !(vimMode && src.includes("$"))) {
    return src;
  }
  let out = "";
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    // The JavaScript spelling stays: $1 is a group, $$1 the text "$1". Any other $ is a dollar sign, as in Vim.
    const js = !vimMode && c === "$" ? /^\$\$?\d/.exec(src.slice(i))?.[0] : undefined;
    if (js) {
      out += js;
      i += js.length - 1;
    } else if (c === "\\") {
      const n = src[++i] ?? "";
      if (!n) {
        out += "\\";
      } else if (n === "0") {
        out += "$\\&";
      } else if (n >= "1" && n <= "9") {
        out += `$${n}`;
      } else if ("uUlLeE".includes(n)) {
        return unsupported(`\\${n}`, "replacement");
      } else {
        out += `\\${n}`;
      }
    } else {
      out += c === "$" ? "$$" : c === "&" ? "$\\&" : c;
    }
  }
  return out;
}

// Positions of the unescaped `delim` in `s`.
function splits(s: string, delim: string): number[] {
  const at: number[] = [];
  for (let i = 0; i < s.length; i++) {
    if (s[i] === "\\") {
      i++;
    } else if (s[i] === delim) {
      at.push(i);
    }
  }
  return at;
}

// A "/" in the translated pattern would end the query inside the library, and the delimiter would end the pattern
// in the line, so both get a backslash.
const escapeDelims = (p: string, delim: string) => p.replace(/\\[^]|[^\\]/g, (m) => (m === "/" || m === delim ? `\\${m}` : m));

// "\#" with # as the delimiter means "#" itself; \\ and every other escape stay.
const unescapeDelim = (p: string, delim: string) =>
  delim === "/" ? p : p.replace(/\\[^]/g, (m) => (m[1] === delim ? delim : m));

// The library reads a trailing "/flags" as its own case flags (parseQuery), not as part of the pattern. Take that
// suffix off before translating, so the translation does not escape it. Only i has an effect there; a literal
// slash such as "a/b" stays in the pattern.
function searchFlags(src: string): { body: string; flags: string } {
  let last = -1;
  for (let i = 0; i < src.length; i++) {
    if (src[i] === "\\") {
      i++;
    } else if (src[i] === "/") {
      last = i;
    }
  }
  if (last < 0) {
    return { body: src, flags: "" };
  }
  const flags = src.slice(last + 1);
  return /^[imsx]+$/.test(flags) && flags.includes("i") ? { body: src.slice(0, last), flags } : { body: src, flags: "" };
}

// A "/" or "?" query for the library, which searches with JavaScript patterns ("pcre" is on): the Vim pattern is
// translated, \c becomes the library's own "/i" flag, and a "/" in the pattern gets a backslash so it does not
// read as a flag. A query without a Vim construct comes back unchanged.
export function vimSearchPattern(src: string): Result<string> {
  const { body, flags: suffix } = searchFlags(src);
  const p = vimPattern(body);
  if (isError(p)) {
    return p;
  }
  // "\c" alone is no pattern: Vim repeats the last search, and so does an empty query here.
  if (!p.pattern) {
    return "";
  }
  // a "/" gets a backslash even when nothing else was translated: the library reads it as the start of its flags
  if (p.pattern === body && !p.flags && !suffix && !p.pattern.includes("/")) {
    return src;
  }
  const flags = [...new Set(p.flags + suffix)].join("");
  return escapeDelims(p.pattern, "/") + (flags ? `/${flags}` : "");
}

const LINE = /^((?:[\d.$%,;+\-*\s]|'.)*)(s|g!?|v)([^\w\s\\"|])/;

// Rewrites a :s, :g or :v line with a Vim pattern into the JavaScript spelling the library takes. Any other
// line, and any line without a Vim construct, comes back unchanged.
// shortcut: only s, g and v are rewritten; & and ~ in the pattern are not supported, and the
// library itself fails on an escaped delimiter inside the pattern unless the delimiter is /.
export function rewriteEx(line: string): Result<string> {
  const m = LINE.exec(line);
  if (!m) {
    return line;
  }
  const [head, range, cmd, delim] = m;
  const body = line.slice(head.length);
  const at = splits(body, delim);
  const isSub = cmd === "s";
  const patEnd = at[0] ?? body.length;
  const orig = body.slice(0, patEnd);
  const src = unescapeDelim(orig, delim);
  const p = vimPattern(src);
  if (isError(p)) {
    return p;
  }
  const same = p.pattern === src;
  const pattern = same ? orig : escapeDelims(p.pattern, delim);
  if (!isSub) {
    const gPattern = p.flags.includes("i") ? `(?i:${pattern})` : pattern;
    const rest = at.length ? body.slice(patEnd + 1) : "";
    const inner = rewriteEx(rest);
    if (isError(inner)) {
      return inner;
    }
    return same && !p.flags && inner === rest ? line : `${range}${cmd}${delim}${gPattern}${at.length ? delim : ""}${inner}`;
  }
  const repEnd = at[1] ?? body.length;
  const repSrc = at.length ? body.slice(patEnd + 1, repEnd) : "";
  const rep = vimReplacement(repSrc, !same || Boolean(p.flags));
  if (isError(rep)) {
    return rep;
  }
  if (same && rep === repSrc && !p.flags) {
    return line;
  }
  const flags = at.length > 1 ? body.slice(repEnd + 1) : "";
  const tail = flags || p.flags ? `${delim}${p.flags}${flags}` : at.length > 1 ? delim : "";
  return `${range}${cmd}${delim}${pattern}${delim}${rep}${tail}`;
}
