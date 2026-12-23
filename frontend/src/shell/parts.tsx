import { useEffect, useRef } from "react";
import { isMac, parseKeys, type Binding } from "../core/keymap";
import { prettyKeys } from "./commandText";
import { settings } from "../core/settings";

// Names for the leader groups, so "<Space>f" reads "+find" instead of "+11 keymaps". Other prefixes keep the count.
const GROUPS: Record<string, string> = {
  "<Space>b": "buffer",
  "<Space>c": "code",
  "<Space>d": "debug",
  "<Space>f": "find",
  "<Space>g": "git",
  "<Space>h": "hunks",
  "<Space>m": "markdown, merge",
  "<Space>r": "run tasks",
  "<Space>u": "view",
  "<Space>t": "terminal",
};

// The which-key hints (settings "whichKey": a line over the status line, a bar above it, or a column at the side):
// one row per next key; a key that only leads further shows its group or how many bindings follow.
export function Hints({ keys, next, title }: { keys: string[]; next: Binding[]; title(id: string): string }) {
  const groups = new Map<string, Binding[]>();
  for (const b of next) {
    const k = parseKeys(b.keys)[keys.length];
    groups.set(k, [...(groups.get(k) ?? []), b]);
  }
  // ⌘K mirrors <Space> only when withLeader generated these bindings; a user-owned prefix keeps its own counts.
  const prefix = next.some((b) => b.alias) ? keys.join("").replace(/^<[DA]-k>/, "<Space>") : keys.join("");
  // The four Harpoon slots are one row, "1-4", not four.
  const slot = (bs: Binding[]) => /^harpoon\.goto\d$/.test(bs[0].command);
  const rows = [...groups].filter(([k, bs]) => !(slot(bs) && k !== "1")).sort(([a], [b]) => a.localeCompare(b));
  return (
    <div className={`hints ${settings().whichKey}`} role="status" aria-label="Next keys">
      <div className="hints-title">
        {keys.map((k, i) => (
          <span key={i} className="hints-key">
            {/^<[DA]-k>$/.test(k) ? prettyKeys(k, isMac) : k}
          </span>
        ))}
        {GROUPS[prefix] && <span className="group named">{GROUPS[prefix]}</span>}
      </div>
      <ul>
        {rows.map(([k, bs]) => {
          const exact = bs.find((b) => parseKeys(b.keys).length === keys.length + 1);
          const more = bs.length - (exact ? 1 : 0);
          const group = GROUPS[prefix + k];
          return (
            <li key={k} className={exact ? "leaf" : "branch"}>
              <kbd>{slot(bs) ? "1-4" : k}</kbd>
              <span className={exact ? "hints-label" : group ? "hints-label group named" : "hints-label group"}>
                {slot(bs)
                  ? "Harpoon: jump to slot"
                  : exact
                    ? title(exact.command).replace(/\s*\([^)]*\)$/, "")
                    : group
                      ? `+${group}`
                      : `+${more} keymap${more > 1 ? "s" : ""}`}
                {exact && more > 0 && <span className="group"> +{more}</span>}
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
}

// A split border or the panel's top edge; dragging it calls onDrag with each pointer move.
export function Handle({
  dir,
  style,
  onDrag,
}: {
  dir: "row" | "col";
  style: React.CSSProperties;
  onDrag(e: PointerEvent): void;
}) {
  return (
    <div
      className={`resize ${dir}`}
      style={style}
      onPointerDown={(e) => {
        const el = e.currentTarget;
        el.setPointerCapture(e.pointerId);
        el.addEventListener("pointermove", onDrag);
        el.addEventListener("pointerup", () => el.removeEventListener("pointermove", onDrag), { once: true });
        e.preventDefault(); // no text selection while dragging
      }}
    />
  );
}

export interface PaneProps {
  id: number;
  active: boolean;
  style: React.CSSProperties;
  edge: { left: boolean; top: boolean };
  mount(el: HTMLDivElement): () => void;
  // the drawer's preview lies over it
  covered?: boolean;
  away?: "bare" | "named"; // in a hidden workspace, without or with its own header
}

// Panes are siblings positioned from the layout rects, so a split never remounts an existing editor.
export function Pane({ id, active, style, edge, mount, covered, away }: PaneProps) {
  const el = useRef<HTMLDivElement>(null);
  useEffect(() => mount(el.current!), []);
  const cls = [
    "pane",
    away && `away ${away}`,
    active && "active",
    covered && "covered",
    edge.left && "edge-left",
    edge.top && "edge-top",
  ]
    .filter(Boolean)
    .join(" ");
  return <div ref={el} className={cls} style={style} data-pane={id} />;
}
