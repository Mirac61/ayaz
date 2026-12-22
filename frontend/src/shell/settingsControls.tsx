import { EditorView } from "@codemirror/view";
import { Check, ChevronDown } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { createState } from "../editor/editor";

// preview: a small look at the setting, beside the control and under the row when the window is narrow.
export function Row({
  label,
  hint,
  preview,
  children,
}: {
  label: string;
  hint?: string;
  preview?: ReactNode;
  children: ReactNode;
}) {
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

export function Switch({ label, on, onChange }: { label: string; on: boolean; onChange(on: boolean): void }) {
  return (
    <button type="button" role="switch" aria-checked={on} aria-label={label} className="set-switch" onClick={() => onChange(!on)}>
      <span />
    </button>
  );
}

export function Text({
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

export function Num({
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
export function Select<T extends string>({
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
export function CodeEditor({ file, value, onChange }: { file: string; value: string; onChange(v: string): void }) {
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
      // arrowing through the categories stays on them
      if (!document.activeElement?.matches('[role="tab"]:focus-visible')) {
        v.focus();
      }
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
