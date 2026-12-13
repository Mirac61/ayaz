// The panel a catalogue pack gets until it is installed: its own picture, what it is and what installing it does.
// Once the pack folder exists the ordinary preview takes the panel over, so this only ever describes a gap.
import type { CatalogPack } from "../core/backend";
import "./packCatalog.css";

export function CataloguePane({ row }: { row: CatalogPack | null }) {
  return (
    <section className="tg-main pc-pane" aria-label="Selected catalogue pack">
      <header className="tg-preview-head">
        <div className="tg-preview-copy">
          <h2>{row?.name || "Catalogue"}</h2>
          <p>
            {row
              ? [row.version && `v${row.version}`, row.author, row.kind === "themes" ? "Theme" : "Icon pack"]
                  .filter(Boolean)
                  .join(" · ")
              : "Pick a pack on the left"}
          </p>
        </div>
      </header>
      <div className="pc-pane-body">
        {row?.preview?.url ? <img className="pc-pane-picture" src={row.preview.url} alt={`${row.name} preview`} /> : null}
        <p className="pc-pane-text">
          {row?.description ??
            "The catalogue lists themes and icon packs from the ayaz-packs repository. A click on a row shows what it looks like."}
        </p>
        {row && (
          <p className="pc-pane-note">
            {row.kind === "themes"
              ? "Install it to see the full app preview, then use it from the list."
              : "Install it, then pick it in the icon packs list."}
          </p>
        )}
      </div>
    </section>
  );
}
