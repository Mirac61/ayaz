import { useEffect, useRef, useState, type ReactNode } from "react";
import { KeyBinding } from "./KeyBinding";
import { Glyph } from "./Tree";
import { PREVIEW_LINES, type Preview, type Span } from "./preview";

export interface Item {
  label: string;
  id?: string; // when the label is not the thing's name, e.g. a command shown without its keys
  binding?: string; // right-aligned, how to run it
  fill?: string; // picking fills the input instead of closing, e.g. ":%s/" in the ":" list
  positions?: number[]; // code point indices into label to highlight
  icon?: [string, string];
  svg?: ReactNode; // an SVG icon before the label; wins over icon
  hint?: string; // right-aligned, e.g. the key binding or [+]
  dim?: number; // leading code points shown quiet, e.g. the folder of a path or the "file:line:" of a hit
  dir?: boolean; // dim is a folder: it gives way first when the row is too narrow, the name stays
  action?: { label: string; title?: string; run: () => void | Promise<void> };
}

export interface PickerSource {
  title: string;
  // A streaming source (project search) resolves at once and calls update with the growing list.
  query(q: string, update: (items: Item[]) => void, filter?: string): Promise<Item[]>;
  pick(item: Item, index: number, side?: boolean): void; // side: Cmd/Ctrl+Enter, "open it next to this"
  all?(): void; // <C-q>: everything to the quickfix list
  // a shortcut of its own, closes the picker
  key?: { match(e: React.KeyboardEvent): boolean; run(): void };
  close?(): void; // the picker went away: stop work
  start?: number; // cursor at open, e.g. the current quickfix entry
  initial?: string; // the input's text at open, e.g. the old name when renaming
  // What to select in initial: the name after the last slash of a path, all of it, or nothing (the caret stays at the end,
  // so a command prefix such as ":" survives the first keystroke).
  selectInitial?: "all" | "basename";
  filters?: readonly { id: string; label: string }[]; // optional scope tabs (e.g. All / Local / Open / Merged)
  resumable?: boolean; // <Space>f. can reopen it with its text (searches, not prompts or confirmations)
  placeholder?: string; // what the empty input says
  unit?: [string, string]; // count label in the header, e.g. ["action", "actions"]
  footer?: string; // a line of key hints under the list
  footerRight?: string; // right-aligned key hint in the footer, e.g. "Esc cancel"
  limit?: number; // the list is cut at this many rows: a full list says "50+ results"
  preview?(item: Item, index: number): Promise<Preview | null>; // shown beside the list for the cursor item
  cursor?(item: Item | undefined): void; // the cursor item changed, e.g. to try a theme before choosing it
}

const PAGE = 10; // rows PageUp and PageDown move

// Fuzzy picker overlay (files, recent, buffers, commands). Every keystroke queries; stale answers are dropped by sequence number.
export function Picker(props: { source: PickerSource; onClose(): void; onQuery?(q: string): void }) {
  return <PickerBox key={sourceKey(props.source)} {...props} />;
}

// A pick that opens another picker (the palette running :Replace) hands this one a new source while it is still mounted.
// React would keep the instance, with its typed text, its closing flag and a focus that already went back to the editor;
// a key per source mounts a fresh one that takes the focus itself.
const keys = new WeakMap<PickerSource, number>();
let lastKey = 0;
const sourceKey = (s: PickerSource) => {
  if (!keys.has(s)) {
    keys.set(s, ++lastKey);
  }
  return keys.get(s)!;
};

function PickerBox({ source, onClose: closeNow, onQuery }: { source: PickerSource; onClose(): void; onQuery?(q: string): void }) {
  // Once closing, the focus trap lets go: what a pick opened (a terminal) must keep the focus it took.
  const closing = useRef(false);
  const onClose = () => {
    closing.current = true;
    closeNow();
  };
  const [q, setQ] = useState(source.initial ?? "");
  const [filter, setFilter] = useState(() => source.filters?.[0]?.id ?? "");
  const [refresh, setRefresh] = useState(0);
  const [items, setItems] = useState<Item[]>([]);
  const [cur, setCur] = useState(0);
  // The latest full answer, set before React renders it: an Enter right after it must not count as early.
  const answer = useRef<{ q: string | null; items: Item[]; cur: number }>({ q: null, items: [], cur: 0 });
  const early = useRef<false | { side: boolean }>(false); // Enter came before the answer to q: pick once it's there (side: with Cmd/Ctrl)
  const seq = useRef(0);
  const list = useRef<HTMLUListElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const [shown, setShown] = useState<Preview | null>(null);
  const code = useRef<HTMLDivElement>(null); // the preview's scroll box
  const pointer = useRef<{ x: number; y: number } | null>(null);

  useEffect(() => {
    const n = ++seq.current;
    onQuery?.(q);
    // A streamed list is the answer too; it only grows, so cur -1 means "the cursor row stays the one to pick".
    const stream = (r: Item[]) => {
      if (n !== seq.current) {
        return;
      }
      answer.current = { q, items: r, cur: -1 };
      setItems(r);
    };
    source.query(q, stream, filter).then(
      (r) => {
        if (n !== seq.current) {
          return;
        }
        const c = q ? 0 : Math.min(source.start ?? 0, Math.max(r.length - 1, 0));
        answer.current = { q, items: r, cur: c };
        setItems(r);
        setCur(c);
        if (early.current) {
          pick(c, r, early.current.side);
        }
      },
      () => {
        if (n !== seq.current) {
          return;
        }
        answer.current = { q, items: [], cur: 0 };
        setItems([]);
        early.current = false;
      },
    );
  }, [q, filter, refresh, source]);
  useEffect(() => () => source.close?.(), [source]);

  // A prompt opens with an initial value (the old path when renaming): select the name after the last slash, so
  // typing replaces it and the folder stays. A trailing slash (a folder prompt) leaves the caret at the end.
  // Sources that open on a command prefix (":") ask for no selection, so typing "%" gives ":%".
  useEffect(() => {
    const el = input.current;
    if (!el || !source.initial || !source.selectInitial) {
      return;
    }
    const at = source.selectInitial === "basename" ? source.initial.lastIndexOf("/") + 1 : 0;
    el.setSelectionRange(at, source.initial.length);
  }, [source]);

  // void: newer engines return a Promise from scrollIntoView, and an effect's return value is its cleanup.
  useEffect(() => void list.current?.children[cur]?.scrollIntoView({ block: "nearest" }), [cur]);

  // The preview follows the cursor row after a short pause, so holding <C-n> doesn't read a file per row. It depends on the
  // row, not on the list: a search streaming in more hits under an unchanged cursor row needs no new read and no scroll reset.
  const it = items[cur];
  const row = it ? `${cur}\n${it.label}` : "";
  useEffect(() => {
    source.cursor?.(it);
    if (!source.preview) {
      return;
    }
    if (!it) {
      return void setShown(null);
    }
    let stale = false;
    const t = setTimeout(() => {
      source.preview!(it, cur).then(
        (p) => !stale && setShown(p),
        () => !stale && setShown(null),
      );
    }, 60);
    return () => {
      stale = true;
      clearTimeout(t);
    };
  }, [row, source]);

  const pick = (i: number, from = items, side = false) => {
    const it = from[i];
    early.current = false;
    if (it?.fill) {
      setQ(it.fill);
      setCur(0);
      return;
    }
    onClose();
    if (it) {
      source.pick(it, i, side);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const move = (d: number) => setCur((c) => Math.max(0, Math.min(items.length - 1, c + d)));
    const ctrl = e.ctrlKey && !e.metaKey && !e.altKey;
    if (e.key === "ArrowDown" || (ctrl && (e.key === "n" || e.key === "j")) || (e.key === "Tab" && !e.shiftKey)) {
      move(1);
    } else if (e.key === "ArrowUp" || (ctrl && (e.key === "p" || e.key === "k")) || (e.key === "Tab" && e.shiftKey)) {
      move(-1);
    } else if (e.key === "PageDown") {
      move(PAGE);
    } else if (e.key === "PageUp") {
      move(-PAGE);
    } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && source.filters?.length && (!q || e.altKey)) {
      const listFilters = source.filters;
      const idx = Math.max(
        0,
        listFilters.findIndex((f) => f.id === filter),
      );
      const next = (idx + (e.key === "ArrowRight" ? 1 : -1) + listFilters.length) % listFilters.length;
      setFilter(listFilters[next].id);
      setCur(0);
      list.current?.scrollTo({ top: 0 });
    }
    // Like Telescope: <C-d> and <C-u> scroll the preview by half a page.
    else if (ctrl && (e.key === "d" || e.key === "u") && code.current) {
      code.current.scrollBy({ top: ((e.key === "d" ? 1 : -1) * code.current.clientHeight) / 2 });
    } else if (e.key === "Enter") {
      const a = answer.current;
      if (a.q !== q) {
        early.current = { side: e.metaKey || e.ctrlKey };
      } else {
        pick(a.items === items || a.cur < 0 ? cur : a.cur, a.items, e.metaKey || e.ctrlKey);
      } // not rendered yet: its first item
    } else if (((e.key === "Backspace" && e.metaKey) || (e.key === "Delete" && e.ctrlKey)) && it?.action) {
      void Promise.resolve(it.action.run()).then(() => setRefresh((n) => n + 1));
    } else if (ctrl && e.key === "q" && source.all) {
      onClose();
      source.all();
    } else if (source.key?.match(e)) {
      onClose();
      source.key.run();
    } else if (e.key === "Escape" || (ctrl && e.key === "c")) {
      onClose();
    } else {
      return;
    }
    e.preventDefault();
  };

  const [singular, plural] = source.unit ?? ["result", "results"];

  return (
    <div className="picker-backdrop" onMouseDown={onClose}>
      <div
        className={source.preview ? "picker with-preview" : "picker"}
        role="dialog"
        aria-label={source.title}
        onMouseDown={(e) => e.stopPropagation()}
      >
        <div className="picker-head">
          <span className="picker-title label">{source.title}</span>
          <input
            ref={input}
            autoFocus
            className="picker-input"
            aria-label="Search"
            placeholder={source.placeholder ?? "Type to filter"}
            role="combobox"
            aria-expanded
            aria-controls="picker-list"
            aria-activedescendant={items.length ? `picker-${cur}` : undefined}
            spellCheck={false}
            value={q}
            // after an early Enter the text is confirmed: typing on must not change what gets picked
            onChange={(e) => !early.current && setQ(e.target.value)}
            onKeyDown={onKeyDown}
            // Modal: focus stays here until Enter, Esc or a click outside (focus trap).
            onBlur={(e) => {
              const el = e.currentTarget;
              requestAnimationFrame(() => el.isConnected && !closing.current && el.focus());
            }}
          />
          <span className="picker-hint">
            {items.length === 1
              ? `1 ${singular}`
              : `${items.length}${source.limit && items.length >= source.limit ? "+" : ""} ${plural}`}
          </span>
        </div>
        {source.filters && source.filters.length > 0 && (
          <div className="picker-filters" role="tablist" aria-label="Branch filter">
            {source.filters.map((f) => (
              <button
                key={f.id}
                type="button"
                role="tab"
                aria-selected={filter === f.id}
                className={filter === f.id ? "picker-filter active" : "picker-filter"}
                onMouseDown={(e) => {
                  e.preventDefault();
                  setFilter(f.id);
                  setCur(0);
                  list.current?.scrollTo({ top: 0 });
                }}
              >
                {f.label}
              </button>
            ))}
          </div>
        )}
        <div className="picker-body">
          <ul className="picker-list" id="picker-list" role="listbox" ref={list}>
            {items.map((it, i) => (
              <li
                key={`${i}:${it.label}`}
                id={`picker-${i}`}
                role="option"
                aria-selected={i === cur}
                // the label is split into spans for the dim part; the name stays one string, with its shortcut for screen readers
                aria-label={it.binding ? `${it.label} (${it.binding})` : it.label}
                className={i === cur ? "picker-item cursor" : "picker-item"}
                onMouseMove={(e) => {
                  const prev = pointer.current;
                  if (prev && prev.x === e.clientX && prev.y === e.clientY) {
                    return;
                  }
                  pointer.current = { x: e.clientX, y: e.clientY };
                  if (cur !== i) {
                    setCur(i);
                  }
                }}
                onMouseDown={(e) => {
                  e.preventDefault();
                  pick(i);
                }}
              >
                {it.svg ? (
                  <span className="picker-svg" aria-hidden="true">
                    {it.svg}
                  </span>
                ) : (
                  it.icon && <Glyph icon={it.icon} />
                )}
                <span className={it.dir ? "picker-label split" : "picker-label"}>{highlight(it)}</span>
                {it.hint && <span className="picker-hint">{it.hint}</span>}
                {it.binding && <KeyBinding keys={it.binding} />}
                {it.action && (
                  <button
                    type="button"
                    className="picker-action"
                    title={it.action.title ?? it.action.label}
                    aria-label={`${it.action.label} ${it.label}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      e.stopPropagation();
                      void Promise.resolve(it.action!.run()).then(() => setRefresh((n) => n + 1));
                    }}
                  >
                    {it.action.label}
                  </button>
                )}
              </li>
            ))}
            {!items.length && <li className="picker-empty">No matches</li>}
          </ul>
          {source.preview && <PreviewPane preview={items.length ? shown : null} box={code} />}
        </div>
        {(source.footer || source.footerRight) && (
          <div className="picker-foot">
            <span className="picker-foot-left">{source.footer}</span>
            {source.footerRight && <span className="picker-foot-right">{source.footerRight}</span>}
          </div>
        )}
      </div>
    </div>
  );
}

export function highlight({ label, positions, dim }: Item) {
  if (!positions?.length && !dim) {
    return label;
  }
  const at = new Set(positions);
  const chars = Array.from(label).map((ch, i) => (at.has(i) ? <b key={i}>{ch}</b> : ch));
  if (!dim) {
    return chars;
  }
  return [
    <span key="dim" className="picker-dim">
      {chars.slice(0, dim)}
    </span>,
    <span key="rest" className="picker-rest">
      {chars.slice(dim)}
    </span>,
  ];
}

function PreviewPane({ preview, box }: { preview: Preview | null; box: React.RefObject<HTMLDivElement | null> }) {
  // Point at the hit: scroll it to the middle, or back to the top for a file's start.
  useEffect(() => {
    const el = box.current,
      hit = el?.querySelector<HTMLElement>(".hit");
    if (el) {
      el.scrollTop = hit ? hit.offsetTop - el.clientHeight / 2 : 0;
    }
  }, [preview]);
  if (!preview) {
    return <div className="picker-preview empty">No preview</div>;
  }
  const lines = (preview.spans ?? preview.text.split("\n").map((l): Span[] => [[l, ""]])).slice(0, PREVIEW_LINES);
  return (
    <div className="picker-preview" aria-hidden>
      <div className="picker-preview-title">
        <span className="picker-preview-title-text">{preview.title}</span>
        {preview.badge && <span className="picker-preview-badge">{preview.badge}</span>}
      </div>
      <div className="picker-code" ref={box}>
        {lines.map((l, i) => (
          <div
            key={i}
            className={[
              preview.line !== undefined &&
              (preview.lineNumbers?.[i] === preview.line || (!preview.lineNumbers && preview.first + i === preview.line))
                ? "hit"
                : "",
              preview.lineClasses?.[i] ?? "",
            ]
              .filter(Boolean)
              .join(" ")}
          >
            <i className={preview.gutterClasses?.[i] || undefined}>
              {preview.gutterLabels?.[i] ?? preview.lineNumbers?.[i] ?? preview.first + i}
            </i>
            {l.map(([text, cls], j) => (
              <span key={j} className={cls || undefined}>
                {text}
              </span>
            ))}
            {!l.length && " "}
          </div>
        ))}
        {(preview.more || lines.length === PREVIEW_LINES) && <div className="more">…</div>}
      </div>
    </div>
  );
}
