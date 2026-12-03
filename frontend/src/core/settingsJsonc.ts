// In-place edits of settings.json: only the value of a changed key is rewritten, so the file keeps its
// comments, key order and formatting (the one shipped to new users is mostly explanations).
// The dialect is the one parseSettings accepts: // and /* */ comments, trailing commas.

type Entry = { key: string; keyStart: number; start: number; end: number };

// Past whitespace and comments.
function skip(t: string, i: number): number {
  while (i < t.length) {
    const c = t[i];
    if (c === " " || c === "\t" || c === "\n" || c === "\r") {
      i++;
    } else if (c === "/" && t[i + 1] === "/") {
      while (i < t.length && t[i] !== "\n") {
        i++;
      }
    } else if (c === "/" && t[i + 1] === "*") {
      const end = t.indexOf("*/", i + 2);
      i = end < 0 ? t.length : end + 2;
    } else {
      break;
    }
  }
  return i;
}

// The index after the string that starts at i.
function stringEnd(t: string, i: number): number {
  for (let j = i + 1; j < t.length; j++) {
    if (t[j] === "\\") {
      j++;
    } else if (t[j] === '"') {
      return j + 1;
    }
  }
  return t.length;
}

// The index after the value that starts at i: a string, a bare number/word, or a nested object/array.
function valueEnd(t: string, i: number): number {
  if (t[i] === '"') {
    return stringEnd(t, i);
  }
  if (t[i] === "{" || t[i] === "[") {
    let depth = 0;
    for (let j = i; j < t.length; j++) {
      const c = t[j];
      if (c === '"') {
        j = stringEnd(t, j) - 1;
      } else if (c === "/" && t[j + 1] === "/") {
        while (j < t.length && t[j] !== "\n") {
          j++;
        }
      } else if (c === "/" && t[j + 1] === "*") {
        const end = t.indexOf("*/", j + 2);
        j = end < 0 ? t.length : end + 1;
      } else if (c === "{" || c === "[") {
        depth++;
      } else if (c === "}" || c === "]") {
        depth--;
        if (depth === 0) {
          return j + 1;
        }
      }
    }
    return t.length;
  }
  let j = i;
  while (j < t.length && !",}]".includes(t[j]) && !(t[j] === "/" && (t[j + 1] === "/" || t[j + 1] === "*"))) {
    j++;
  }
  while (j > i && /\s/.test(t[j - 1])) {
    j--;
  }
  return j;
}

// The top-level entries of the object in t; throws when t is not one.
function readEntries(t: string): { open: number; list: Entry[] } {
  const open = skip(t, 0);
  if (t[open] !== "{") {
    throw new Error("settings.json: expected an object");
  }
  const list: Entry[] = [];
  let i = open + 1;
  for (;;) {
    i = skip(t, i);
    if (i >= t.length || t[i] === "}") {
      return { open, list };
    }
    if (t[i] !== '"') {
      throw new Error("settings.json: malformed entry");
    }
    const keyStart = i;
    const keyEnd = stringEnd(t, i);
    i = skip(t, keyEnd);
    if (t[i] !== ":") {
      throw new Error("settings.json: malformed entry");
    }
    i = skip(t, i + 1);
    const end = valueEnd(t, i);
    list.push({ key: JSON.parse(t.slice(keyStart, keyEnd)) as string, keyStart, start: i, end });
    i = skip(t, end);
    if (t[i] === ",") {
      i++;
    }
  }
}

// The start of i's line when only blanks come before it, else i itself.
function lineStart(t: string, i: number): number {
  const start = t.lastIndexOf("\n", i - 1) + 1;
  return /^[ \t]*$/.test(t.slice(start, i)) ? start : i;
}

// The index after the line that holds i.
function lineEnd(t: string, i: number): number {
  const end = t.indexOf("\n", i);
  return end < 0 ? t.length : end + 1;
}

function skipBlanks(t: string, i: number): number {
  while (t[i] === " " || t[i] === "\t") {
    i++;
  }
  return i;
}

// One key: replace its value, insert it last, or drop its line (value undefined).
function setOne(t: string, key: string, value: unknown): string {
  const { open, list } = readEntries(t);
  const found = list.find((e) => e.key === key);
  if (value === undefined) {
    if (!found) {
      return t;
    }
    const comma = skipBlanks(t, found.end);
    const end = t[comma] === "," ? comma + 1 : found.end;
    return t.slice(0, lineStart(t, found.keyStart)) + t.slice(lineEnd(t, end));
  }
  const json = JSON.stringify(value);
  if (found) {
    return t.slice(0, found.start) + json + t.slice(found.end);
  }
  const entry = `  ${JSON.stringify(key)}: ${json}`;
  if (!list.length) {
    return t.slice(0, open + 1) + `\n${entry}` + t.slice(open + 1);
  }
  const last = list[list.length - 1];
  const comma = skipBlanks(t, last.end);
  const withComma = t[comma] === "," ? t : t.slice(0, last.end) + "," + t.slice(last.end);
  const at = lineEnd(withComma, last.end);
  return withComma.slice(0, at) + `${entry}\n` + withComma.slice(at);
}

// settings.json's text with the given top-level keys changed; undefined removes a key.
// Comments and everything outside those values stay as they were. Text without an object gets a fresh one.
export function writeSettings(text: string, changes: Record<string, unknown | undefined>): string {
  try {
    if (!text.trim()) {
      throw new Error("empty");
    }
    let out = text;
    for (const key of Object.keys(changes)) {
      out = setOne(out, key, changes[key]);
    }
    return out;
  } catch {
    const keys = Object.keys(changes).filter((k) => changes[k] !== undefined);
    if (!keys.length) {
      return "{}\n";
    }
    return `{\n${keys.map((k) => `  ${JSON.stringify(k)}: ${JSON.stringify(changes[k])}`).join(",\n")}\n}\n`;
  }
}
