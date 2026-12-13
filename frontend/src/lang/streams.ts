import type { StreamParser, StringStream } from "@codemirror/language";

// Stream tokenizers for languages that have no Lezer grammar and no legacy mode. They colour comments, strings,
// numbers, keywords, types and operators; structural text objects (`af`/`ic`) and indentation rules stay out.

const ZIG_KEYWORDS = new Set(
  (
    "addrspace align allowzero and anyframe anytype asm async await break callconv catch comptime const continue " +
    "defer else enum errdefer error export extern fn for if inline noalias noinline nosuspend opaque or orelse " +
    "packed pub resume return linksection struct suspend switch test threadlocal try union unreachable " +
    "usingnamespace var volatile while xor true false null undefined"
  ).split(" "),
);

const ZIG_TYPES = new Set(
  (
    "anyerror anyopaque bool comptime_float comptime_int f16 f32 f64 f80 f128 i8 i16 i32 i64 i128 isize noreturn " +
    "type u1 u2 u3 u4 u5 u6 u7 u8 u16 u32 u64 u128 usize void c_char c_short c_ushort c_int c_uint c_long " +
    "c_ulong c_longlong c_ulonglong c_longdouble"
  ).split(" "),
);

const GLEAM_KEYWORDS = new Set("as assert case const echo fn if import let opaque panic pub todo type use".split(" "));

// `0x`, `0b`, `0o`, decimals with `_`, and a fractional/exponent part. Zig and Gleam share the shape.
const NUMBER = /^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)/;
const WORD = /^[A-Za-z_][A-Za-z0-9_]*/;
const OPERATOR = /^[+\-*/%<>=!|&^~?:.]+/;
const BRACKET = /^[()[\]{},;]/;

const isZigType = (name: string) => ZIG_TYPES.has(name) || /^[iu]\d+$/.test(name);
// Types and constructors start with a capital. `_` does not (a Zig discard is not a type), and neither does `anytype`.
const startsUpper = (name: string) => /^[A-Z]/.test(name);

export const zig: StreamParser<Record<string, never>> = {
  name: "zig",
  startState: () => ({}),
  languageData: { commentTokens: { line: "//" } },
  token(stream: StringStream) {
    if (stream.eatSpace()) {
      return null;
    }
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    // A multiline string starts with `\\` and runs to the end of the line; the backslashes are part of the text.
    if (stream.match(/^\\\\[^\n]*/)) {
      return "string";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) {
      return "string";
    }
    if (stream.peek() === '"') {
      stream.skipToEnd();
      return "string";
    }
    if (stream.match(/^'(?:\\(?:x[\da-fA-F]{2}|u\{[\da-fA-F]+\}|.)|[^'\\])'/u)) {
      return "string";
    }
    if (stream.match(NUMBER)) {
      return "number";
    }
    // Builtins such as @import and @intCast.
    if (stream.match(/^@[A-Za-z_][A-Za-z0-9_]*/)) {
      return "keyword";
    }
    const word = stream.match(WORD);
    if (Array.isArray(word)) {
      if (ZIG_KEYWORDS.has(word[0])) {
        return "keyword";
      }
      return isZigType(word[0]) || startsUpper(word[0]) ? "type" : "variableName";
    }
    if (stream.match(OPERATOR)) {
      return "operator";
    }
    if (stream.match(BRACKET)) {
      return "bracket";
    }
    stream.next();
    return null;
  },
};

interface GleamState {
  string: boolean; // inside a string that ran over the end of a line
}

const gleamString = (stream: StringStream, state: GleamState): string => {
  while (!stream.eol()) {
    if (stream.match(/^\\./)) {
      continue;
    }
    if (stream.eat('"')) {
      state.string = false;
      break;
    }
    stream.next();
  }
  return "string";
};

export const gleam: StreamParser<GleamState> = {
  name: "gleam",
  startState: () => ({ string: false }),
  languageData: { commentTokens: { line: "//" } },
  token(stream, state) {
    if (state.string) {
      return gleamString(stream, state);
    }
    if (stream.eatSpace()) {
      return null;
    }
    if (stream.match("//")) {
      stream.skipToEnd();
      return "comment";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) {
      return "string";
    }
    if (stream.peek() === '"') {
      stream.next(); // the opening quote; the rest of the string runs over the line end
      state.string = true;
      return gleamString(stream, state);
    }
    if (stream.match(NUMBER)) {
      return "number";
    }
    // Attributes such as @external and @target.
    if (stream.match(/^@[A-Za-z_][A-Za-z0-9_]*/)) {
      return "keyword";
    }
    const word = stream.match(WORD);
    if (Array.isArray(word)) {
      if (GLEAM_KEYWORDS.has(word[0])) {
        return "keyword";
      }
      return startsUpper(word[0]) ? "type" : "variableName";
    }
    if (stream.match(OPERATOR)) {
      return "operator";
    }
    if (stream.match(BRACKET)) {
      return "bracket";
    }
    stream.next();
    return null;
  },
};
