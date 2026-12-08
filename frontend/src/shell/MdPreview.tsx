import { EditorView } from "@codemirror/view";
import { StateEffect } from "@codemirror/state";
import { useEffect, useRef } from "react";
import type { MdElement } from "../core/settings";
import { createState, setHybrid } from "../editor/editor";

// What each element looks like. images has none: a picture needs a file in the workspace, which the page has not.
export const PREVIEW: Partial<Record<MdElement, string>> = {
  headings: "## A heading\n",
  text: "**Bold**, *italic*, ~~struck~~ and `code`\n\n> A quote\n\n---\n",
  links: "[A link](https://example.com)\n",
  lists: "- A bullet\n- [x] A task\n",
  code: "```ts\nconst a = 1;\n```\n",
  tables: "| Name | Value |\n| ---- | ----- |\n| a    | 1     |\n",
};

// A read-only Markdown buffer drawn by the live view itself. The cursor sits on the empty last line, so every element
// shows as it does away from the cursor. Not the reading view: that lays rendered HTML over the editor.
// `on` is the form's choice, not settings().
export function MdPreview({ element, on, label }: { element: MdElement; on: boolean; label: string }) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<EditorView | null>(null);
  const latest = useRef(on);
  latest.current = on;

  useEffect(() => {
    let dead = false;
    void createState("preview.md", PREVIEW[element] ?? "").then((state) => {
      if (dead || !host.current) {
        return;
      }
      const v = new EditorView({ state, parent: host.current });
      v.dispatch({
        selection: { anchor: v.state.doc.length },
        effects: [StateEffect.appendConfig.of(EditorView.editable.of(false)), setHybrid(latest.current ? [element] : [])],
      });
      view.current = v;
    });
    return () => {
      dead = true;
      view.current?.destroy();
      view.current = null;
    };
  }, [element]);

  useEffect(() => {
    view.current?.dispatch({ effects: setHybrid(on ? [element] : []) });
  }, [on, element]);

  return <div className="set-preview" ref={host} role="img" aria-label={label} data-element={element} data-on={on} />;
}
