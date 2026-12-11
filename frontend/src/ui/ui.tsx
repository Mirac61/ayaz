import { useEffect, useRef, useState, type ReactNode, type SyntheticEvent } from "react";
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
  run?(): void; // not needed on a submenu's parent
  submenu?: MenuItem[]; // a second level, opened to the side
  separator?: boolean; // a line between groups
}

const MENU_ROW = 28; // px, --row in tokens.css
const MENU_W = 240; // min-width 220 plus its border and a little room
const MENU_GAP = 8; // room to the window edge

// The rows a keyboard can land on: separators are skipped.
const selectable = (items: MenuItem[]) => items.flatMap((it, i) => (it.separator ? [] : [i]));
const stepIn = (items: MenuItem[], from: number, d: number) => {
  const rows = selectable(items);
  const at = rows.indexOf(from);
  return rows.length ? rows[(at + d + rows.length) % rows.length] : from;
};
const menuHeight = (items: MenuItem[]) => items.reduce((n, it) => n + (it.separator ? 9 : MENU_ROW), 0) + 8;

// A menu at a point; a submenu opens to the side. Esc, a click outside or a pick closes it; the pick runs after it is gone.
export function ContextMenu({ at, items, onClose }: { at: { x: number; y: number }; items: MenuItem[]; onClose(): void }) {
  const [sel, setSel] = useState(() => selectable(items)[0] ?? 0);
  const [sub, setSub] = useState<{ index: number; x: number; y: number } | null>(null);
  const [subSel, setSubSel] = useState(0);
  const root = useRef<HTMLElement>(null);
  const live = useRef({ sel, sub, subSel });
  live.current = { sel, sub, subSel };

  // Open item i's submenu at its row (or under the pointer); an item without one closes the open submenu.
  const openSub = (i: number, row?: DOMRect) => {
    const kids = items[i]?.submenu;
    if (!kids?.length) {
      setSub(null);
      return;
    }
    const box = row ?? root.current?.querySelector<HTMLElement>(`button[data-index="${i}"]`)?.getBoundingClientRect();
    setSub({ index: i, x: box ? box.right - 4 : at.x + MENU_W - 4, y: box ? box.top : at.y });
    setSubSel(selectable(kids)[0] ?? 0);
  };
  const pick = (it: MenuItem) => {
    if (it.submenu) {
      return; // a click only opens it
    }
    onClose();
    it.run?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const { sel: cur, sub: open, subSel: curSub } = live.current;
      const list = open ? (items[open.index].submenu ?? []) : items;
      const here = open ? curSub : cur;
      const down = e.key === "ArrowDown" || (e.ctrlKey && e.key === "n");
      const up = e.key === "ArrowUp" || (e.ctrlKey && e.key === "p");
      if (down || up) {
        e.preventDefault();
        e.stopPropagation();
        const next = stepIn(list, here, down ? 1 : -1);
        if (open) {
          setSubSel(next);
        } else {
          setSel(next);
        }
        return;
      }
      if (e.key === "ArrowRight") {
        if (open || !items[cur]?.submenu) {
          return;
        }
        e.preventDefault();
        e.stopPropagation();
        openSub(cur);
        return;
      }
      if (e.key === "Escape" || e.key === "ArrowLeft") {
        e.preventDefault();
        e.stopPropagation();
        if (open) {
          setSub(null);
        } else {
          onClose();
        }
        return;
      }
      if (e.key !== "Enter") {
        return;
      }
      e.preventDefault();
      e.stopPropagation();
      const it = list[here];
      if (!it) {
        return;
      }
      if (open) {
        onClose();
        it.run?.();
      } else if (it.submenu) {
        openSub(cur);
      } else {
        pick(it);
      }
    };
    window.addEventListener("keydown", onKey, true);
    return () => window.removeEventListener("keydown", onKey, true);
  }, []);

  const left = Math.max(MENU_GAP, Math.min(at.x, window.innerWidth - MENU_W - MENU_GAP));
  const top = Math.max(MENU_GAP, Math.min(at.y, window.innerHeight - menuHeight(items) - MENU_GAP));
  const subItems = sub ? (items[sub.index].submenu ?? []) : [];
  // Beside the parent, or on its left when the window ends there.
  const subLeft = sub && sub.x + MENU_W + MENU_GAP > window.innerWidth ? Math.max(MENU_GAP, left - MENU_W + 4) : (sub?.x ?? 0);
  const subTop = sub ? Math.max(MENU_GAP, Math.min(sub.y, window.innerHeight - menuHeight(subItems) - MENU_GAP)) : 0;
  const away = (e: SyntheticEvent) => {
    e.preventDefault();
    onClose();
  };
  const row = (list: MenuItem[], active: number, hover: (i: number) => void, pickIt: (it: MenuItem) => void, key: string) =>
    list.map((it, i) =>
      it.separator ? (
        <div key={`${key}-sep-${i}`} className="ui-menu-sep" role="separator" />
      ) : (
        <button
          key={`${key}-${it.label}`}
          type="button"
          role="menuitem"
          data-index={i}
          className={i === active ? "sel" : undefined}
          aria-haspopup={it.submenu ? "menu" : undefined}
          aria-expanded={it.submenu && key === "root" ? sub?.index === i : undefined}
          onMouseEnter={() => {
            hover(i);
            if (key === "root") {
              openSub(i);
            }
          }}
          onMouseDown={press(() => (it.submenu ? key === "root" && openSub(i) : pickIt(it)))}
        >
          <span className="ui-menu-label" data-glyph={it.glyph}>
            {it.label}
          </span>
          {it.hint && <kbd>{it.hint}</kbd>}
          {it.submenu && (
            <span className="ui-menu-arrow" aria-hidden>
              {"\u25b8"}
            </span>
          )}
        </button>
      ),
    );
  return (
    <>
      <div className="ui-backdrop" onMouseDown={away} onContextMenu={away} />
      <menu className="ui-menu" role="menu" ref={root} style={{ left, top }}>
        {row(items, sel, setSel, pick, "root")}
      </menu>
      {sub && (
        <menu className="ui-menu sub" role="menu" style={{ left: subLeft, top: subTop }}>
          {row(subItems, subSel, setSubSel, pick, "sub")}
        </menu>
      )}
    </>
  );
}
