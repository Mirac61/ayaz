# try-ws

Sample folder for the "Probeversion" in the Cockpit. The Mac app copies it and
opens the copy, so edit as much as you like. Everything here is self-made.

| Folder | What is in it |
| --- | --- |
| `go/` | Small Go module with a test (`go/cmd/app`, `go/internal/*`) |
| `web/` | TypeScript + React (Vite) with a Vitest test; no `node_modules`, run `pnpm install` to use it |
| `rust/` | Small Cargo crate (`rust/src`) |
| `data/` | JSON (small and a ~480 KB one), CSV |
| `config/` | YAML and TOML |
| `docs/` | Markdown, nested guides, a 5,000-line `big.md` |
| `docs/pdf/` | Three small PDFs plus a 200-page one (the word "zanzibar" is on page 150) |
| `images/` | PNG, JPG, WebP, GIF, SVG |
| `scripts/` | Shell scripts |

`big.md` links to `img/figure-N.png`, which do not exist: the broken image links are on purpose, for testing.

`big.md` and `big-200.pdf` come from `scripts/gen-bigmd.mjs` and `scripts/gen-bigpdf.mjs`
in the Ayaz repo; the rest is plain files. `testdata/e2e-ws` is separate and untouched.
