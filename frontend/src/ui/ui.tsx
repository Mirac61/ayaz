import { Space } from "lucide-react";
import { useEffect, useRef, useState, type ComponentType, type ReactNode, type SyntheticEvent } from "react";
import "./ui.css";

// One binding as quiet text, no keycaps (as in Zed): a gap between the keys of a sequence, Space as its symbol.
export function KeyBinding({ keys }: { keys: string }) {
  return (
    <kbd className="key-binding">
      {keys.split(" ").map((k, i) => (k === "␣" ? <Space key={i} role="img" aria-label="Space" /> : <span key={i}>{k}</span>))}
    </kbd>
  );
}

// The chrome never takes the focus from the editor: buttons use mousedown with preventDefault and tabIndex -1, except
// the statusline fields (Seg), which stay reachable with Tab.
const press = (fn: () => void) => (e: SyntheticEvent) => {
  e.preventDefault();
  fn();
};

// A button with a Nerd Font glyph (the glyph is CSS content, so it never lands in the DOM text) or, centered exactly,
// an SVG icon: font glyphs carry side bearing and sit a pixel off.
export function IconButton({
  glyph,
  icon,
  label,
  tip,
  onPress,
}: {
  glyph?: string;
  icon?: ReactNode;
  label: string;
  tip?: string;
  onPress(): void;
}) {
  return (
    <button
      type="button"
      className="ui-icon"
      data-glyph={glyph}
      title={tip ?? label}
      aria-label={label}
      tabIndex={-1}
      onMouseDown={press(onPress)}
    >
      {icon}
    </button>
  );
}

// A statusline field: a button when it does something, plain text when it only informs. A pointer press runs on
// mousedown and never takes the focus from the editor; a keyboard press (Enter or Space, a click with detail 0) runs
// the same action from Tab.
export function Seg({
  className,
  label,
  title,
  onPress,
  children,
}: {
  className?: string;
  label?: string; // the accessible name, for a field that shows only an icon
  title?: string;
  onPress?(): void;
  children: ReactNode;
}) {
  const cls = className ? `seg ${className}` : "seg";
  return onPress ? (
    <button
      type="button"
      className={cls}
      aria-label={label}
      title={title}
      onMouseDown={press(onPress)}
      onClick={(e) => {
        if (e.detail === 0) {
          onPress();
        }
      }}
    >
      {children}
    </button>
  ) : (
    <span className={cls} title={title}>
      {children}
    </span>
  );
}

export interface MenuItem {
  label: string;
  hint?: string; // the key that does the same, as KeyBinding prints it ("␣ c r")
  glyph?: string; // Nerd Font glyph before the label
  icon?: ComponentType<{ size?: number; strokeWidth?: number }>; // line icon before the label, like the toolbar's
  run?(): void;
  separator?: boolean; // a line between groups
}

const MENU_ROW = 32; // px, --row-lg in tokens.css
const MENU_W = 260; // min-width 248 plus its border and a little room
const MENU_GAP = 8; // room to the window edge

// The rows a keyboard can land on: separators are skipped.
const selectable = (items: MenuItem[]) => items.flatMap((it, i) => (it.separator ? [] : [i]));
const stepIn = (items: MenuItem[], from: number, d: number) => {
  const rows = selectable(items);
  const at = rows.indexOf(from);
  return rows.length ? rows[(at + d + rows.length) % rows.length] : from;
};
const menuHeight = (items: MenuItem[]) => items.reduce((n, it) => n + (it.separator ? 9 : MENU_ROW), 0) + 10;

// A menu at a point. Esc, a click outside or a pick closes it; the pick runs after it is gone.
export function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose(): void }) {
  const [sel, setSel] = useState(() => selectable(items)[0] ?? 0);
  const selRef = useRef(sel);
  selRef.current = sel;

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
      const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
      if (down || up) {
        e.preventDefault();
        e.stopPropagation();
        setSel((i) => stepIn(items, i, down ? 1 : -1));
        return;
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        return;
      }
      if (e.key !== "Enter") {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const it = items[selRef.current];
      if (!it) {
        return;
      }
      onClose();
      it.run?.();
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const left = Math.max(MENU_GAP, Math.min(at.x, window.innerWidth - MENU_W - MENU_GAP));
  const top = Math.max(MENU_GAP, Math.min(at.y, window.innerHeight - menuHeight(items) - MENU_GAP));
  const away = (e: SyntheticEvent) => {
    e.preventDefault();
    onClose();
  };
  return (
    <>
      <div className="ui-backdrop" onMouseDown={away} onContextMenu={away} />
      <menu className="ui-menu" role="menu" style={{ left, top }}>
        {items.map((it, i) =>
          it.separator ? (
            <div key={`sep-${i}`} className="ui-menu-sep" role="separator" />
          ) : (
            <button
              key={it.label}
              type="button"
              role="menuitem"
              className={i === sel ? "sel" : undefined}
              onMouseEnter={() => setSel(i)}
              onMouseDown={press(() => {
                onClose();
                it.run?.();
              })}
            >
              {it.icon && (
                <span className="ui-menu-icon" aria-hidden>
                  <it.icon size={15} strokeWidth={1.8} />
                </span>
              )}
              <span className="ui-menu-label" data-glyph={it.glyph}>
                {it.label}
              </span>
              {it.hint && <KeyBinding keys={it.hint} />}
            </button>
          ),
        )}
      </menu>
    </>
  );
}
