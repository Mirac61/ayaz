import { Check, Copy } from "lucide-react";
import { useEffect, useState } from "react";
import { cachedSvg, fenceKind, renderSvg, svgSize, svgUrl, type DiagramKind } from "../core/diagram";
import { colorLines, type Span } from "./preview";

// the names a fence uses, as the file extension the editor knows the language by
const EXT: Record<string, string> = {
  golang: "go",
  python: "py",
  typescript: "ts",
  javascript: "js",
  rust: "rs",
  bash: "sh",
  shell: "sh",
  zsh: "sh",
  yaml: "yml",
  markdown: "md",
  csharp: "cs",
  ruby: "rb",
};

// A ```mermaid or ```plantuml fence becomes the picture the reading view draws; the source stays until it is there,
// and on a failure it stays with the message under it. The draw waits for a pause: an answer arrives in chunks and a
// half-written diagram does not draw.
function Diagram({ kind, body }: { kind: DiagramKind; body: string }) {
  const [done, setDone] = useState<{ body: string; svg?: string; error?: string }>({ body: "" });
  useEffect(() => {
    let live = true;
    const ready = cachedSvg(kind, body);
    if (ready !== undefined) {
      setDone({ body, svg: ready });
      return;
    }
    const timer = window.setTimeout(() => {
      renderSvg(kind, body).then(
        (svg) => live && setDone({ body, svg }),
        (e) => live && setDone({ body, error: String(e?.message ?? e) }),
      );
    }, 200);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [kind, body]);
  // a newer fence is drawing: its source shows, not the picture of the older text
  const fresh = done.body === body;
  const svg = fresh ? done.svg : undefined;
  if (svg !== undefined) {
    return <img className="agent-diagram" src={svgUrl(svg)} alt={`${kind} diagram`} {...svgSize(svg)} />;
  }
  return (
    <>
      <pre>{body}</pre>
      {fresh && done.error && <p className="agent-diagram-error">{done.error}</p>}
    </>
  );
}

export function Code({ lang, body }: { lang: string; body: string }) {
  const [copied, setCopied] = useState(false);
  const [spans, setSpans] = useState<Span[][] | null>(null);
  const diagram = fenceKind(lang);
  // the editor's own colors; plain text until they are there, and for a language it doesn't know
  useEffect(() => {
    if (diagram) {
      return;
    }
    let live = true;
    const ext = EXT[lang.toLowerCase()] ?? lang.toLowerCase();
    if (ext && /^[a-z0-9+#-]+$/.test(ext)) {
      void colorLines(`code.${ext}`, body).then((s) => live && setSpans(s));
    }
    return () => {
      live = false;
    };
  }, [lang, body, diagram]);
  return (
    <figure className="agent-code">
      <figcaption>
        <span>{lang}</span>
        <button
          type="button"
          title="Copy"
          aria-label="Copy"
          tabIndex={-1}
          onClick={() => {
            const write = navigator.clipboard?.writeText(body);
            if (!write) {
              return; // no clipboard here (not a secure context): no false check mark
            }
            void write.then(
              () => {
                setCopied(true);
                setTimeout(() => setCopied(false), 1200);
              },
              () => {},
            );
          }}
        >
          {copied ? <Check /> : <Copy />}
        </button>
      </figcaption>
      {diagram ? (
        <Diagram kind={diagram} body={body} />
      ) : (
        <pre>
          {spans
            ? spans.map((l, i) => (
                <div key={i}>
                  {l.map(([text, cls], j) => (
                    <span key={j} className={cls || undefined}>
                      {text}
                    </span>
                  ))}
                  {!l.length && " "}
                </div>
              ))
            : body}
        </pre>
      )}
    </figure>
  );
}
