// The preview split: Markdown, Typst, LaTeX, SVG and HTML beside their source (ADR-0003).
import { docBuild, type DocBuild } from "../../core/docBuild";
import type { Command } from "../../core/commands";
import type { TermOptions } from "../../terminal/terminal";
import type { Ctx } from "./context";

// The panes that show a preview, and the build that fills a pane once its file exists, are the Workbench's.
export interface PreviewOps {
  buildDoc(path: string, doc: DocBuild): void;
  splitPane(dir: "row" | "col", term?: TermOptions, at?: number, before?: boolean): number;
  previews: { current: Set<number> };
  previewNext: { current: Set<number> };
}

export function previewCommands({ ed, fail, closePane }: Ctx, ops: PreviewOps): Command[] {
  const { buildDoc, previewNext, previews, splitPane } = ops;
  return [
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
        const open = [...previews.current].find((id) => ed.pathOf(id) === b.path && ed.isPreview(id));
        if (open !== undefined) {
          return closePane(false, open);
        }

        const from = ed.active;
        previewNext.current.add(splitPane("row", undefined, from));
      },
    },
  ];
}
