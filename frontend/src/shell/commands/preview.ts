// The preview split: Markdown, Typst, LaTeX, SVG and HTML beside their source (ADR-0003).
import { docBuild, type DocBuild } from "../../core/docBuild";
import type { Command } from "../../core/commands";
import { isComponentFile } from "../../core/viewers";
import type { TermOptions } from "../../terminal/terminal";
import { errText, type Ctx } from "./context";

// The panes that show a preview, and the build that fills a pane once its file exists, are the Workbench's.
export interface PreviewOps {
  buildDoc(path: string, doc: DocBuild): void;
  splitPane(dir: "row" | "col", term?: TermOptions, at?: number, before?: boolean): number;
  previews: { current: Set<number> };
  previewNext: { current: Set<number> };
  // shows component://path beside the code, which keeps the focus
  openLive(path: string): void;
}

export function previewCommands({ ed, fail, closePane, files, setPicker }: Ctx, ops: PreviewOps): Command[] {
  const { buildDoc, openLive, previewNext, previews, splitPane } = ops;
  const failed = (e: unknown) => fail(errText(e));
  return [
    {
      id: "view.livePreview",
      title: "Live Preview (React or Vue component)",
      async run(arg) {
        const path = arg || ed.current()?.path;
        if (!path || !isComponentFile(path)) {
          return fail("Live Preview is for .tsx, .jsx and .vue files");
        }
        const trusted = await files.previewTrusted(path).catch(failed);
        if (trusted === true) {
          openLive(path);
        } else if (trusted === false) {
          // once per project: its Vite config is code that runs on this machine
          setPicker({
            title: "Trust this project? Live Preview runs its Vite config.",
            footer: "Enter trusts and previews, Esc cancels",
            query: async () => [{ label: "Trust and preview" }],
            pick: () => void files.previewTrust(path).then(() => openLive(path), failed),
          });
        }
      },
    },
    {
      id: "md.preview",
      title: "Toggle preview in a split (Markdown, Typst, LaTeX, SVG, HTML)",
      run() {
        const b = ed.current();
        const doc = b && docBuild(b.path);
        if (b && doc) {
          return void buildDoc(b.path, doc);
        }
        if (!b) {
          return fail("No active file to preview");
        }

        const real = !b.path.includes("://") && !b.path.startsWith("/"); // not head://, docs:// or a library file
        const isMd = real && /\.md$/i.test(b.path);
        const isSvg = real && /\.svg$/i.test(b.path);
        const isHtml = real && /\.html?$/i.test(b.path);

        if (!isMd && !isSvg && !isHtml) {
          return fail("The preview is for Markdown, Typst, LaTeX, SVG and HTML files");
        }

        // Only a pane that still shows the preview may be closed, and never by force: the same pane id can hold an
        // editor again after <Space>mr, and force-closing the last pane would quit (discarding unsaved buffers).
        const open = [...previews.current].find((id) => !ed.isAway(id) && ed.pathOf(id) === b.path && ed.isPreview(id));
        if (open !== undefined) {
          return closePane(false, open);
        }

        const from = ed.active;
        previewNext.current.add(splitPane("row", undefined, from));
      },
    },
  ];
}
