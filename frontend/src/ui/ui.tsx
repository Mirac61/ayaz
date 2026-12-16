import { Fragment, useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
import "./ui.css";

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
  hint?: string; // the key that does the same
  glyph?: string; // Nerd Font glyph before the label
  icon?: ReactNode; // an SVG icon before the label; wins over glyph
  sep?: boolean; // a hairline above this item starts a new group
  danger?: boolean; // red: the item removes something
  disabled?: boolean; // greyed out and non-interactive
  run(): void;
}

const MENU_ROW = 28; // px, --row in tokens.css
const MENU_W = 244; // min-width 220 plus its border and a little room
const MENU_SEP = 9; // px, a hairline with its 4 px margins

// A menu at a point. Esc, a click outside or a pick closes it; the pick runs after it is gone.
export function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose(): void }) {
  const [sel, setSel] = useState(() => items.findIndex((it) => !it.disabled));
  const selRef = useRef(sel);
  selRef.current = sel;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const step =
        e.key === "ArrowDown" || (e.ctrlKey && e.key === "n") ? 1 : e.key === "ArrowUp" || (e.ctrlKey && e.key === "p") ? -1 : 0;
      if (e.key !== "Escape" && e.key !== "Enter" && !step) {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      if (step) {
        setSel((i) => {
          if (items.every((it) => it.disabled)) {
            return -1;
          }
          let next = i < 0 ? (step > 0 ? 0 : items.length - 1) : (i + step + items.length) % items.length;
          for (let n = 0; n < items.length && items[next]?.disabled; n++) {
            next = (next + step + items.length) % items.length;
          }
          return items[next]?.disabled ? i : next;
        });
      } else if (e.key === "Enter") {
        const item = items[selRef.current];
        if (!item || item.disabled) {
          return;
        }
        onClose();
        item.run();
      } else {
        onClose();
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);
  const left = Math.max(0, Math.min(at.x, window.innerWidth - MENU_W));
  const top = Math.max(
    0,
    Math.min(at.y, window.innerHeight - items.length * MENU_ROW - items.filter((it) => it.sep).length * MENU_SEP - 12),
  );
  const away = (e: SyntheticEvent) => {
    e.preventDefault();
    onClose();
  };
  return (
    <>
      <div className="ui-backdrop" onMouseDown={away} onContextMenu={away} />
      <menu className="ui-menu" role="menu" style={{ left, top }}>
        {items.map((it, i) => (
          <Fragment key={it.label}>
            {it.sep && i > 0 && <div className="ui-menu-sep" role="separator" />}
            <button
              type="button"
              role="menuitem"
              disabled={it.disabled}
              className={`${i === sel ? "sel" : ""}${it.danger ? " danger" : ""}`.trim() || undefined}
              onMouseEnter={() => !it.disabled && setSel(i)}
              // also on a move: a menu that opens under a resting pointer gets no enter until the pointer leaves and returns
              onMouseMove={() => !it.disabled && setSel(i)}
              onMouseDown={press(() => {
                if (it.disabled) {
                  return;
                }
                onClose();
                it.run();
              })}
            >
              <span className="ui-menu-label" data-glyph={it.icon ? undefined : it.glyph}>
                {it.icon}
                {it.label}
              </span>
              {it.hint && <kbd>{it.hint}</kbd>}
            </button>
          </Fragment>
        ))}
      </menu>
    </>
  );
}
