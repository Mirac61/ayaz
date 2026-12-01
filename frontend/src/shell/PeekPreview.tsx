import { useEffect, useRef } from "react";
import { EditorState, StateEffect } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Files } from "../core/backend";
import { lf } from "../core/buffers";
import { viewerFor } from "../core/viewers";
import { createState } from "../editor/editor";
import { previewable } from "./previewable";

// bytes; a bigger file would stall the cursor, and is never read whole
const MAX = 1 << 20;
// ms the cursor has to rest, so holding j reads no file
const WAIT = 80;

// The file under the drawer's cursor, read only, laid over the pane in use. The pane's own editor is never touched:
// no tab, no recent file, no jump, no language server, and leaving finds cursor and scroll position as they were.
export function PeekPreview({
  files,
  path,
  style,
  onShown,
}: {
  files: Files;
  path: string;
  style: React.CSSProperties;
  onShown(path: string | null): void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const shown = useRef(onShown);
  shown.current = onShown;

  useEffect(() => {
    let live = true;
    // nothing to show: the pane's own file comes back
    const none = () => {
      view.current?.destroy();
      view.current = null;
      shown.current(null);
    };
    const t = setTimeout(async () => {
      if (!previewable(path) || viewerFor(path)) {
        return none();
      }
      try {
        const { text, more } = await files.preview(path, MAX);
        if (!live) {
          return;
        }
        if (more) {
          return none();
        }
        const state = await createState(path, lf(text));
        if (!live) {
          return;
        }
        view.current?.destroy();
        view.current = new EditorView({ parent: host.current!, state });
        view.current.dispatch({
          effects: StateEffect.appendConfig.of([EditorState.readOnly.of(true), EditorView.editable.of(false)]),
        });
        shown.current(path);
      } catch {
        // binary, gone or unreadable: Enter will say why
        if (live) {
          none();
        }
      }
    }, WAIT);
    return () => {
      live = false;
      clearTimeout(t);
    };
  }, [files, path]);

  useEffect(
    () => () => {
      view.current?.destroy();
      shown.current(null);
    },
    [],
  );

  return <div ref={host} className="peek-preview" style={style} aria-hidden="true" />;
}
