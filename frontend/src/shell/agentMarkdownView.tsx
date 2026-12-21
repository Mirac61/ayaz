import { Fragment } from "react";
import { backend } from "../core/backend";
import { blocks, inline, listTree, type ListGroup } from "./agentMarkdown";

function Inline({ text }: { text: string }) {
  return (
    <>
      {inline(text).map((t, i) => {
        switch (t.kind) {
          case "code":
            return <code key={i}>{t.text}</code>;
          case "strong":
            // the inside is Markdown again: **`foo`** draws foo as code; a code span's own text stays literal
            return (
              <strong key={i}>
                <Inline text={t.text} />
              </strong>
            );
          case "em":
            return (
              <em key={i}>
                <Inline text={t.text} />
              </em>
            );
          case "link":
            return (
              <a
                key={i}
                href={t.url}
                onClick={(e) => {
                  e.preventDefault();
                  void backend.openURL(t.url);
                }}
              >
                {t.text}
              </a>
            );
          default:
            return t.text;
        }
      })}
    </>
  );
}

function ListBlock({ group, start }: { group: ListGroup; start?: number }) {
  const rows = group.items.map((it, n) => (
    <li key={n}>
      <Inline text={it.text} />
      {it.children.map((c, m) => (
        <ListBlock key={m} group={c} />
      ))}
    </li>
  ));
  return group.ordered ? (
    <ol className="agent-list-block" start={start}>
      {rows}
    </ol>
  ) : (
    <ul className="agent-list-block">{rows}</ul>
  );
}

// A piece of the agent's answer between two code blocks: its Markdown, drawn as the few blocks the panel knows.
export function Blocks({ text }: { text: string }) {
  return (
    <>
      {blocks(text).map((b, i) => {
        switch (b.kind) {
          case "h": {
            // The answer is a fragment of the page, so its headings start at h2; the classes keep the token sizes.
            const Tag = `h${Math.min(b.level + 1, 4)}` as "h2" | "h3" | "h4";
            return (
              <Tag key={i} className={`agent-heading h${Math.min(b.level, 3)}`}>
                <Inline text={b.text} />
              </Tag>
            );
          }
          case "list": {
            return (
              <Fragment key={i}>
                {listTree(b.items, b.ordered).map((g, n) => (
                  <ListBlock key={n} group={g} start={n === 0 ? b.start : undefined} />
                ))}
              </Fragment>
            );
          }
          case "quote":
            return (
              <blockquote key={i} className="agent-quote">
                <Inline text={b.text} />
              </blockquote>
            );
          case "rule":
            return <hr key={i} className="agent-rule" />;
          case "table":
            return (
              <table key={i} className="agent-table">
                <thead>
                  <tr>
                    {b.head.map((c, n) => (
                      <th key={n} style={b.align[n] ? { textAlign: b.align[n] } : undefined}>
                        <Inline text={c} />
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {b.rows.map((r, m) => (
                    <tr key={m}>
                      {r.map((c, n) => (
                        <td key={n} style={b.align[n] ? { textAlign: b.align[n] } : undefined}>
                          <Inline text={c} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            );
          default:
            return (
              <p key={i}>
                <Inline text={b.text} />
              </p>
            );
        }
      })}
    </>
  );
}
