import { startDrag } from "./dnd";
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { Entry, Files } from "../core/backend";
import { revealLabel } from "../core/keymap";
import { isRemoteMode } from "../core/nativeBridge";
import { isComponentFile, PREVIEW } from "../core/viewers";
import { useIconPack } from "../theme/iconPacks";
import { fileIcon, folderIcon } from "../theme/icons";
import {
  Copy,
  ExternalLink,
  FilePlus,
  FolderOpen,
  FolderPlus,
  ChevronsDownUp,
  Globe,
  Pencil,
  Trash2,
  CopyPlus,
  Search,
  Play,
} from "lucide-react";
import { ContextMenu, type MenuItem } from "../ui/ui";

interface Row {
  path: string;
  name: string;
  dir: boolean;
  depth: number;
}
const ROW = 28; // px, fixed so we can window the rows by scrollTop
const OVERSCAN = 20; // rows drawn beyond the viewport on each side, so a fast scroll finds rows already there

export interface TreeHandle {
  focus(): void;
  // Re-lists loaded folders touched by changed paths, all of them for null.
  refresh(paths: string[] | null): void;
  selected(): { path: string; dir: boolean } | null; // the row under the cursor
  reveal(path: string): Promise<void>; // opens its folders and puts the cursor on it
  collapseAll(): void;
}

const parent = (p: string) => p.slice(0, Math.max(p.lastIndexOf("/"), 0));

// A workspace path the way the backend's path.Clean spells it: "./b.go" and "a//b" are "b.go" and "a/b".
export const cleanRel = (p: string) =>
  p
    .split("/")
    .reduce<string[]>((a, s) => (s === ".." ? (a.pop(), a) : s && s !== "." ? [...a, s] : a), [])
    .join("/");

// The filter's matches as tree rows: each file under its folders, all open, folders first and by name like the list.
export function filterRows(paths: string[]): Row[] {
  const kids = new Map<string, Map<string, boolean>>(); // folder → name → is a folder
  for (const p of paths) {
    const parts = p.split("/");
    parts.forEach((name, i) => {
      const dir = parts.slice(0, i).join("/");
      if (!kids.has(dir)) {
        kids.set(dir, new Map());
      }
      kids.get(dir)!.set(name, kids.get(dir)!.get(name) || i < parts.length - 1);
    });
  }
  const out: Row[] = [];
  const walk = (dir: string, depth: number) => {
    const es = [...(kids.get(dir) ?? [])].sort(([a, ad], [b, bd]) => (ad !== bd ? (ad ? -1 : 1) : a < b ? -1 : 1));
    for (const [name, isDir] of es) {
      const path = dir ? `${dir}/${name}` : name;
      out.push({ path, name, dir: isDir, depth });
      if (isDir) {
        walk(path, depth + 1);
      }
    }
  };
  walk("", 0);
  return out;
}

const FILTER_LIMIT = 200;

interface Props {
  files: Files;
  activePath?: string | null;
  onOpen(path: string): void;
  onLeave(): void; // Esc: back to the editor
  onCommand(id: string, arg?: string): void; // file keys: a new, r rename, d trash, y/Y copy path, s reveal in Finder
  git(path: string): string | undefined; // git state for the name's color (gitstatus.ts)
  // the tree is about to take the focus: it has to be on screen
  onShow(): void;
  // the file the cursor moved to while the tree is in use (the drawer's preview)
  onCursor(file: string | null): void;
}

const GIT_CLASS: Record<string, string> = {
  M: " git-mod",
  A: " git-add",
  "?": " git-add",
  U: " git-conflict",
  "!": " git-ignored",
  D: " git-del",
};
export const GIT_BADGE: Record<string, string> = { M: "M", A: "A", D: "D", R: "R", "?": "U", U: "C" };
export const isHtmlPath = (p: string) => !p.endsWith("/") && /\.html?$/i.test(p);

const KEYS: Record<string, string> = {
  a: "file.new",
  P: "view.sidebar",
  r: "file.rename",
  c: "file.duplicate",
  d: "file.trash",
  y: "file.copyPath",
  Y: "file.copyAbsPath",
  s: "file.reveal",
};

// Virtualized file tree: folders load when first expanded, only the visible rows are in the DOM.
export const Tree = forwardRef<TreeHandle, Props>(function Tree(
  { files, activePath, onOpen, onLeave, onCommand, onShow, onCursor, git },
  ref,
) {
  const [children, setChildren] = useState(new Map<string, Entry[]>());
  const [expanded, setExpanded] = useState(new Set<string>());
  // A new object each time: the row drawn comes from cursorPath, so setting the number it already had must redraw.
  const [{ at: cursor }, setAt] = useState({ at: 0 });
  const setCursor = (at: number) => setAt({ at });
  const [scrollTop, setScrollTop] = useState(0);
  const [height, setHeight] = useState(0);
  // The rows draw the icon pack in use, so they follow a pack that is chosen while the tree is on screen.
  useIconPack();
  const el = useRef<HTMLDivElement>(null);
  const revealing = useRef<string | null>(null); // reveal's target, until its row exists
  const revealGeneration = useRef(0); // a slow directory listing must not select a file that is no longer active
  // "/": the project's files matching the text (the same fuzzy search as <Space>ff), shown as a tree. null: off.
  const [filter, setFilter] = useState<string | null>(null);
  const [found, setFound] = useState<string[]>([]);
  // The latest answer, set before React renders it: an Enter right after it must not count as early.
  const answer = useRef({ q: "", paths: [] as string[] });
  const early = useRef(false); // Enter came before the answer: go to the first file once it's there
  const input = useRef<HTMLInputElement>(null);
  const pressed = useRef<{ path: string; x: number; y: number } | null>(null); // the row the button went down on
  const [menu, setMenu] = useState<{ x: number; y: number; items: MenuItem[] } | null>(null);

  const loaded = useRef(children);
  loaded.current = children;
  const current = useRef<Row | undefined>(undefined);
  const listRequests = useRef(new Map<string, number>());
  const listRequest = useRef(0);

  // A folder that can't be listed (deleted) is forgotten, so it reloads fresh if it comes back.
  const load = (dir: string) => {
    const request = ++listRequest.current;
    listRequests.current.set(dir, request);
    return files.list(dir).then(
      (es) => {
        if (listRequests.current.get(dir) !== request) {
          return;
        }
        setChildren((m) => {
          const next = es.filter((e) => dir !== "" || e.name !== ".git");
          const old = m.get(dir);
          // The same listing again (a watcher batch that touched a file's content): keep the state, so nothing re-renders.
          return old && old.length === next.length && old.every((e, i) => e.name === next[i].name && e.dir === next[i].dir)
            ? m
            : new Map(m).set(dir, next);
        });
      },
      () => {
        if (listRequests.current.get(dir) !== request) {
          return;
        }
        setChildren((m) => {
          const n = new Map(m);
          n.delete(dir);
          return n;
        });
      },
    );
  };

  const revealPath = async (path: string, generation: number) => {
    path = cleanRel(path);
    // an older reveal's target must not win a later refresh
    revealing.current = null;
    // Already on screen: at once, so a key pressed right after moves on from here and is not jumped back over.
    const at = filter === null ? rows.findIndex((r) => r.path === path) : -1;
    if (at >= 0) {
      cursorPath.current = path;
      return setCursor(at);
    }
    setFilter(null); // the filter's rows may not include the target
    const dirs = path
      .split("/")
      .slice(0, -1)
      .map((_, i, a) => a.slice(0, i + 1).join("/"));
    await Promise.all(["", ...dirs].map((d) => load(d))); // fresh lists: the file may be new
    if (generation !== revealGeneration.current) {
      return;
    }
    setExpanded((s) => new Set([...s, ...dirs]));
    revealing.current = path;
  };
  const reveal = (path: string) => {
    follow.current = null; // a command asked for this file, not the active-file follow
    const generation = ++revealGeneration.current;
    return revealPath(path, generation);
  };

  useImperativeHandle(ref, () => ({
    focus() {
      onShow();
      el.current?.focus();
    },
    refresh(paths) {
      const dirs = paths ? new Set(paths.flatMap((p) => [p, parent(p)])) : null;
      for (const d of loaded.current.keys()) {
        if (!dirs || dirs.has(d)) {
          load(d);
        }
      }
    },
    collapseAll: () => setExpanded(new Set()),
    selected: () => (current.current ? { path: current.current.path, dir: current.current.dir } : null),
    reveal,
  }));
  useEffect(() => {
    listRequests.current.clear();
    void load("");
  }, [files]);
  useEffect(() => () => listRequests.current.clear(), []);
  useEffect(() => {
    const generation = ++revealGeneration.current;
    if (!activePath || activePath.startsWith("/") || activePath.includes("://")) {
      follow.current = null;
      return;
    }
    follow.current = activePath;
    void revealPath(activePath, generation).catch(() => {});
    return () => {
      if (revealGeneration.current === generation) {
        revealGeneration.current++;
      }
    };
  }, [activePath]);
  useEffect(() => () => void revealGeneration.current++, []);

  useEffect(() => {
    if (!filter) {
      return setFound([]);
    }
    let stale = false;
    files.find(filter, FILTER_LIMIT, false).then(
      (ms) => {
        if (stale) {
          return;
        }
        const paths = ms.map((m) => m.path);
        answer.current = { q: filter, paths };
        setFound(paths);
        if (early.current) {
          revealing.current = filterRows(paths).find((r) => !r.dir)?.path ?? null;
        }
        early.current = false;
      },
      () => {},
    );
    return () => {
      stale = true;
    };
  }, [filter, files]);

  useEffect(() => {
    const ro = new ResizeObserver(([e]) => setHeight(e.contentRect.height));
    ro.observe(el.current!);
    return () => ro.disconnect();
  }, []);

  const rows = useMemo(() => {
    if (filter) {
      return filterRows(found);
    }
    const out: Row[] = [];
    const walk = (dir: string, depth: number) => {
      for (const e of children.get(dir) ?? []) {
        const path = dir ? `${dir}/${e.name}` : e.name;
        out.push({ path, name: e.name, dir: e.dir, depth });
        if (e.dir && expanded.has(path)) {
          walk(path, depth + 1);
        }
      }
    };
    walk("", 0);
    return out;
  }, [children, expanded, filter, found]);

  // New rows (a save's temp file, a refresh) keep the cursor on its file, not on its row number; reveal moves it.
  const cursorPath = useRef<string | undefined>(undefined);
  // The active file the tree follows: a rows shift that only changes its index (a rename, a refresh) must not move
  // the cursor off it. The user moving the cursor (moveTo) ends the follow.
  const follow = useRef<string | null>(null);
  // The path is the truth: a row that shifts between two renders must not carry the cursor to whatever file now
  // sits on that index.
  const atPath = rows.findIndex((r) => r.path === (follow.current ?? cursorPath.current));
  const cur = atPath >= 0 ? atPath : Math.min(cursor, Math.max(rows.length - 1, 0));
  const curFile = rows[cur] && !rows[cur].dir ? rows[cur].path : null;
  useEffect(() => {
    // not for rows that shift under a cursor nobody is moving, e.g. after files changed on disk
    if (document.activeElement?.closest(".sidebar")) {
      onCursor(curFile);
    }
  }, [curFile]);
  current.current = rows[cur];

  // Every move sets the path at once, so the next render cannot resolve the cursor against a stale path.
  const moveTo = (i: number) => {
    follow.current = null;
    cursorPath.current = rows[i]?.path;
    setCursor(i);
  };

  useEffect(() => {
    const i = rows.findIndex((r) => r.path === (revealing.current ?? cursorPath.current));
    if (i >= 0 && revealing.current) {
      revealing.current = null;
    }
    // The path is kept here, not from the cursor index: right after a reveal that index is still the old row, and a
    // second rows update before the next render would pull the cursor back to it.
    cursorPath.current = rows[i >= 0 ? i : cur]?.path;
    if (i >= 0) {
      setCursor(i);
    }
  }, [rows]);

  // Keep the cursor row inside the viewport.
  useEffect(() => {
    const box = el.current;
    if (!box) {
      return;
    }
    if (cur * ROW < box.scrollTop) {
      box.scrollTop = cur * ROW;
    } else if ((cur + 1) * ROW > box.scrollTop + box.clientHeight) {
      box.scrollTop = (cur + 1) * ROW - box.clientHeight;
    }
  }, [cur]);

  // Wails (Finder drop) and dnd.ts mark the single element under the pointer with .file-drop-target-active; expand that
  // like VS Code / Zed: a closed folder marks its row, an open folder marks the folder and its entries, and root marks .tree.
  useEffect(() => {
    const box = el.current;
    if (!box) {
      return;
    }
    const sync = () => {
      const t =
        box.querySelector<HTMLElement>(".file-drop-target-active") ??
        (box.classList.contains("file-drop-target-active") ? box : null);
      const dir = t?.dataset.dropDir;
      box.toggleAttribute("data-drop-active", dir !== undefined);
      box.toggleAttribute("data-drop-root", dir === "");
      for (const row of box.querySelectorAll<HTMLElement>(".tree-row")) {
        const d = row.dataset.dropDir ?? "";
        row.toggleAttribute("data-drop-scope", !!dir && (d === dir || d.startsWith(dir + "/")));
      }
    };
    const marker = "file-drop-target-active";
    // Only a drag changes what sync() shows: j/k move the .cursor class on every row they pass, and none of that matters.
    const mo = new MutationObserver((records) => {
      const dragging = box.hasAttribute("data-drop-active");
      if (
        dragging ||
        records.some(
          (r) => r.type === "attributes" && ((r.target as Element).classList.contains(marker) || r.oldValue?.includes(marker)),
        )
      ) {
        sync();
      }
    });
    mo.observe(box, { childList: true, subtree: true, attributes: true, attributeFilter: ["class"], attributeOldValue: true });
    return () => mo.disconnect();
  }, []);

  const setOpen = (path: string, open: boolean) => {
    if (open && !children.has(path)) {
      load(path);
    }
    setExpanded((s) => {
      const n = new Set(s);
      if (open) {
        n.add(path);
      } else {
        n.delete(path);
      }
      return n;
    });
  };

  const activate = (i: number, toggle: boolean) => {
    const r = rows[i];
    if (!r || (filter && r.dir)) {
      return;
    } // filtered folders stay open
    if (!r.dir) {
      onOpen(r.path);
    } else {
      setOpen(r.path, toggle ? !expanded.has(r.path) : true);
    }
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    const r = rows[cur];
    const go = (i: number) => moveTo(Math.max(0, Math.min(rows.length - 1, i)));
    switch (e.key) {
      case "j":
      case "ArrowDown":
        go(cur + 1);
        break;
      case "k":
      case "ArrowUp":
        go(cur - 1);
        break;
      case "g":
        go(0);
        break;
      case "G":
        go(rows.length - 1);
        break;
      case "Enter":
      case "o":
        activate(cur, true);
        break;
      case "l":
      case "ArrowRight":
        activate(cur, false);
        break;
      case "p":
        if (r && !r.dir && isHtmlPath(r.path)) {
          onOpen(PREVIEW + r.path);
          break;
        }
        break;
      case "/":
        setFilter(filter ?? "");
        setTimeout(() => input.current?.select());
        break;
      case "h":
      case "ArrowLeft":
        if (filter) {
          go(rows.findIndex((x) => x.path === parent(r?.path ?? "")));
        } else if (r?.dir && expanded.has(r.path)) {
          setOpen(r.path, false);
        } else if (r) {
          go(rows.findIndex((x) => x.path === r.path.slice(0, r.path.lastIndexOf("/"))));
        }
        break;
      case "Escape":
        if (filter === null) {
          onLeave();
        } else {
          setFilter(null);
        }
        break;
      default:
        if (!KEYS[e.key] || e.metaKey || e.ctrlKey || e.altKey) {
          return;
        }
        onCommand(KEYS[e.key]);
    }
    e.preventDefault();
  };

  const cmd = (label: string, id: string, hint?: string, arg?: string, more?: Partial<MenuItem>): MenuItem => ({
    label,
    hint,
    ...more,
    run: () => onCommand(id, arg),
  });

  // Right click: the row under the pointer becomes the cursor, the menu lists what the keys a, r, d, y, Y and s do to it.
  const openMenu = (e: React.MouseEvent, i: number) => {
    e.preventDefault();
    const r = rows[i];
    moveTo(i);
    el.current?.focus(); // the file commands act on the tree's cursor row while the tree has the focus
    const isHtml = !r.dir && isHtmlPath(r.path);
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        ...(r.dir ? [] : [{ label: "Open", hint: "↵", icon: <ExternalLink />, run: () => onOpen(r.path) }]),
        ...(isHtml ? [{ label: "Open in Browser", hint: "p", icon: <Globe />, run: () => onOpen(PREVIEW + r.path) }] : []),
        ...(!r.dir && isComponentFile(r.path)
          ? [cmd("Live Preview", "view.livePreview", undefined, r.path, { icon: <Play />, disabled: isRemoteMode() })]
          : []),
        cmd("New file…", "file.new", "a", undefined, { icon: <FilePlus />, sep: !r.dir }),
        cmd("New folder…", "file.new", undefined, "dir", { icon: <FolderPlus /> }),
        cmd("Rename…", "file.rename", "r", undefined, { icon: <Pencil />, sep: true }),
        ...(r.dir ? [] : [cmd("Duplicate…", "file.duplicate", "c", undefined, { icon: <CopyPlus /> })]),
        ...(r.dir ? [cmd("Search in folder…", "find.grepFolder", undefined, undefined, { icon: <Search />, sep: true })] : []),
        cmd("Copy relative path", "file.copyPath", "y", undefined, { icon: <Copy />, sep: true }),
        cmd("Copy absolute path", "file.copyAbsPath", "Y", undefined, { icon: <Copy /> }),
        cmd(revealLabel(), "file.reveal", "s", undefined, { icon: <FolderOpen />, disabled: isRemoteMode() }),
        cmd("Move to trash…", "file.trash", "d", undefined, { icon: <Trash2 />, sep: true, danger: true }),
      ],
    });
  };

  // Right click on the free space under the rows: the folder commands. A row, the rows' wrapper and the scrollbar
  // keep their own behaviour, like the left click above.
  const openBackgroundMenu = (e: React.MouseEvent) => {
    const box = e.currentTarget as HTMLElement;
    if (e.target !== box || e.clientX - box.getBoundingClientRect().left >= box.clientWidth) {
      return;
    }
    e.preventDefault();
    onShow(); // out of the peek drawer, like the header's + button
    el.current?.focus(); // the commands act on the tree's cursor row while the tree has the focus
    setMenu({
      x: e.clientX,
      y: e.clientY,
      items: [
        cmd("New file…", "file.new", "a", undefined, { icon: <FilePlus /> }),
        cmd("New folder…", "file.new", undefined, "dir", { icon: <FolderPlus /> }),
        { label: "Collapse all folders", icon: <ChevronsDownUp />, sep: true, run: () => setExpanded(new Set()) },
      ],
    });
  };

  const first = Math.max(0, Math.floor(scrollTop / ROW) - OVERSCAN);
  const visible = rows.slice(first, first + Math.ceil(height / ROW) + 2 * OVERSCAN);

  // In the box: Enter and the arrows go to the rows, Esc ends the filter.
  const onFilterKey = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setFilter(null);
    } else if (e.key !== "Enter" && e.key !== "ArrowDown") {
      return;
    }
    e.preventDefault();
    const a = answer.current;
    early.current = !!filter && a.q !== filter;
    if (filter && !early.current && a.paths !== found) {
      revealing.current = filterRows(a.paths).find((r) => !r.dir)?.path ?? null;
    } else {
      moveTo(
        Math.max(
          rows.findIndex((r) => !r.dir),
          0,
        ),
      );
    }
    el.current?.focus();
  };

  return (
    <>
      {filter !== null && (
        <input
          ref={input}
          className="tree-filter"
          aria-label="Filter files"
          placeholder="Filter"
          value={filter}
          autoFocus
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={onFilterKey}
        />
      )}
      <div
        ref={el}
        className="tree"
        tabIndex={0}
        role="tree"
        aria-label="Files"
        // Wails reports Finder drops only on data-file-drop-target elements; Go copies into data-drop-dir ("" is the root).
        data-file-drop-target=""
        data-drop-dir=""
        onKeyDown={onKeyDown}
        onContextMenu={openBackgroundMenu}
        onClick={(e) => {
          // The free space under the rows is the box itself (the rows live in .tree-rows); a click there asks for a new
          // file, the same prompt as the header's + button. A click on the scrollbar is the box as well: skip it by its
          // place right of the content. Rows keep their own click, so nothing opens twice.
          const box = e.currentTarget;
          if (e.target !== box || e.clientX - box.getBoundingClientRect().left >= box.clientWidth) {
            return;
          }
          onShow(); // out of the peek drawer, like the header's + button
          el.current?.focus(); // the prompt creates next to the tree's cursor row
          onCommand("file.new");
        }}
        onScroll={(e) => {
          // The window of rows moves only after a few rows of scrolling, and at once (before the frame is drawn): an
          // update React schedules for later would show an empty stretch while the scroll runs ahead of it.
          const top = e.currentTarget.scrollTop;
          if (Math.abs(top - scrollTop) >= (OVERSCAN / 2) * ROW) {
            flushSync(() => setScrollTop(top));
          }
        }}
      >
        <div
          className="tree-rows"
          style={{ height: rows.length * ROW, position: "relative" }}
          // Rows that shift while the button is down (files changed on disk) leave the click here, not on a row.
          onClick={(e) => {
            const p = pressed.current;
            pressed.current = null;
            if (!p || e.target !== e.currentTarget || Math.hypot(e.clientX - p.x, e.clientY - p.y) > 3) {
              return;
            }
            const i = rows.findIndex((r) => r.path === p.path);
            if (i >= 0) {
              moveTo(i);
              activate(i, true);
            }
          }}
        >
          {visible.map((r, k) => {
            const i = first + k;
            const gitMark = git(r.path);
            const name = (r.dir ? "tree-name dir" : "tree-name") + (GIT_CLASS[gitMark ?? ""] ?? "");
            const badge = !r.dir && gitMark ? GIT_BADGE[gitMark] : undefined;
            const open = r.dir && (filter !== null || expanded.has(r.path));
            return (
              <div
                key={r.path}
                role="treeitem"
                aria-selected={i === cur}
                aria-expanded={r.dir ? open : undefined}
                className={i === cur ? "tree-row cursor" : "tree-row"}
                style={{ top: i * ROW, height: ROW, paddingLeft: 8 + r.depth * 16, ...{ "--depth": r.depth } }}
                data-file-drop-target=""
                data-drop-dir={r.dir ? r.path : parent(r.path)}
                onMouseDown={(e) => {
                  if (!(e.target as HTMLElement).closest("button")) {
                    pressed.current = e.button === 0 ? { path: r.path, x: e.clientX, y: e.clientY } : null;
                    startDrag(e, r.path, -1, undefined, r.dir, true);
                  }
                }}
                onClick={() => {
                  moveTo(i);
                  activate(i, true);
                }}
                onContextMenu={(e) => openMenu(e, i)}
              >
                <span className="tree-chevron" aria-hidden>
                  {r.dir ? (open ? "\uf47c" : "\uf460") : ""}
                </span>
                <Glyph icon={r.dir ? folderIcon(open, r.name) : fileIcon(r.name)} />
                <span className={name}>{r.name}</span>
                {!r.dir && isHtmlPath(r.name) && (
                  <button
                    type="button"
                    className="tree-action-btn"
                    title="Open in Browser"
                    aria-label="Open in Browser"
                    tabIndex={-1}
                    onClick={(e) => {
                      e.stopPropagation();
                      onOpen(PREVIEW + r.path);
                    }}
                  >
                    {"\uf0ac"}
                  </button>
                )}
                {badge && gitMark && (
                  <span className={`tree-git-badge ${GIT_CLASS[gitMark]?.trim()}`} aria-hidden>
                    {badge}
                  </span>
                )}
              </div>
            );
          })}
        </div>
      </div>
      {menu && <ContextMenu at={menu} items={menu.items} onClose={() => setMenu(null)} />}
    </>
  );
});

export const Glyph = ({ icon: [glyph, color] }: { icon: [string, string] }) => (
  <span className="glyph" style={{ color }} aria-hidden>
    {glyph}
  </span>
);
