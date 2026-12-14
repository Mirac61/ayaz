import { EditorView } from "@codemirror/view";
import { backend } from "../core/backend";
import { imageTarget } from "../core/pasteImage";
import { notify } from "../core/notifications";

// Markdown buffers: pasting an image saves it next to the file and inserts `![](assets/…)`. Text pastes go on as usual.
export const pasteImageHandler =
  (ws: string, file: string, say: (text: string) => void) =>
  (e: ClipboardEvent, view: EditorView): boolean => {
    // A revision side is read-only: it must not write an image into the workspace or add a link to the snapshot.
    if (view.state.readOnly) {
      return false;
    }
    const item = [...(e.clipboardData?.items ?? [])].find((i) => i.kind === "file" && i.type.startsWith("image/"));
    const blob = item?.getAsFile();
    const target = item && blob && imageTarget(file, item.type, new Date());
    if (!target || !blob) {
      return false;
    }
    e.preventDefault();
    const at = view.state.selection.main;
    backend
      .files(ws)
      .writeNew(target.path, blob)
      .then(
        () => {
          view.dispatch({ changes: { from: at.from, to: at.to, insert: `![](${target.link})` } });
          say(`Saved ${target.path}`);
        },
        (err) => say(`Pasted image not saved: ${err instanceof Error ? err.message : err}`),
      );
    return true;
  };

export const pasteImage = (ws: string, file: string, say: (text: string) => void = (text) => notify.say(text)) =>
  EditorView.domEventHandlers({ paste: pasteImageHandler(ws, file, say) });
