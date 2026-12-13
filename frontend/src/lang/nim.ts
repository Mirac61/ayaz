import { StreamLanguage, type StringStream } from "@codemirror/language";

// Nim has no maintained Lezer grammar, so this is a stream tokenizer: colours only, no af/ic.
// Keywords, types, strings, comments, numbers and operators get colour; names stay plain.
const KEYWORDS = new Set(
  (
    "addr and as asm bind block break case cast concept const continue converter defer discard distinct div do " +
    "elif else end enum except export finally for from func if import in include interface is isnot iterator let " +
    "macro method mixin mod nil not notin object of or out proc ptr raise ref return shl shr static template try " +
    "tuple type using var when while xor yield"
  ).split(" "),
);

const TYPES = new Set(
  (
    "any array auto bool byte char cstring float float32 float64 int int8 int16 int32 int64 lent natural " +
    "openArray pointer positive range seq set sink string typed uint uint8 uint16 uint32 uint64 untyped varargs void"
  ).split(" "),
);

// Names that start a definition, so the next identifier is the name of a proc, type, macro or similar.
const DEFS = new Set(["proc", "func", "method", "iterator", "template", "macro", "converter", "type"]);

interface NimState {
  block: number; // open `#[` comments, which nest
  triple: boolean; // inside `"""…"""`
  def: boolean; // the next identifier names a definition
}

const blockComment = (stream: StringStream, state: NimState): string => {
  while (!stream.eol()) {
    if (stream.match("#[")) {
      state.block++;
    } else if (stream.match("]#")) {
      state.block--;
      if (state.block === 0) {
        break;
      }
    } else {
      stream.next();
    }
  }
  return "comment";
};

const tripleString = (stream: StringStream, state: NimState): string => {
  while (!stream.eol()) {
    if (stream.match('"""')) {
      state.triple = false;
      break;
    }
    stream.next();
  }
  return "string";
};

export const nim = StreamLanguage.define<NimState>({
  name: "nim",
  startState: () => ({ block: 0, triple: false, def: false }),
  languageData: {
    commentTokens: { line: "#", block: { open: "#[", close: "]#" } },
  },
  token(stream, state) {
    if (state.block) {
      return blockComment(stream, state);
    }
    if (state.triple) {
      return tripleString(stream, state);
    }
    if (stream.eatSpace()) {
      return null;
    }
    if (stream.match("#[")) {
      state.block = 1;
      return blockComment(stream, state);
    }
    if (stream.match('r"""') || stream.match('"""')) {
      state.triple = true;
      return tripleString(stream, state);
    }
    if (stream.peek() === "#") {
      stream.skipToEnd();
      return "comment";
    }
    // Raw strings keep backslashes literal; a doubled quote is a quote, so the match can run past the first one.
    if (stream.match(/^r"(?:[^"]|"")*"/)) {
      return "string";
    }
    if (stream.match(/^"(?:[^"\\]|\\.)*"/)) {
      return "string";
    }
    if (stream.peek() === '"') {
      stream.skipToEnd();
      return "string";
    }
    // Character literals also take hex, Unicode and decimal escapes: '\x41', '\u0041', '\123'.
    if (stream.match(/^'(?:\\x[0-9a-fA-F]{2}|\\u[0-9a-fA-F]{4}|\\\d{1,3}|\\.|[^'\\])'/)) {
      return "string";
    }
    if (
      stream.match(/^(?:0[xX][\da-fA-F_]+|0[bB][01_]+|0[oO][0-7_]+|\d[\d_]*(?:\.\d[\d_]*)?(?:[eE][+-]?\d+)?)(?:'[A-Za-z0-9_]+)?/)
    ) {
      return "number";
    }
    const word = stream.match(/^[A-Za-z_][A-Za-z0-9_]*/);
    if (Array.isArray(word)) {
      const name = word[0];
      if (KEYWORDS.has(name)) {
        state.def = DEFS.has(name);
        return "keyword";
      }
      if (state.def) {
        state.def = false;
        return "def";
      }
      if (TYPES.has(name) || name[0] === name[0].toUpperCase()) {
        return "type";
      }
      return "variable";
    }
    // the marker applies to the name right after it: in `proc `+`(a, b)` the backtick ends it, so `a` is no definition
    state.def = false;
    if (stream.match(/^[+*/\\<>!?^&%|~=$@.:-]+/)) {
      return "operator";
    }
    if (stream.match(/^[()[\]{},;]/)) {
      return "bracket";
    }
    stream.next();
    return null;
  },
});
