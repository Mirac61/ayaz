# Plugin test version

A plugin is an ordinary WASI program, one `.wasm` file in `<config folder>/plugins/`. Its name (lowercase, digits,
`-`) becomes the command `Plugin: <name>`. No library is needed:

- The selection, or the whole file without one, arrives on **stdin**.
- What it writes to **stdout** replaces that text.
- With nothing on stdout, what it writes to **stderr** is shown as a message.
- A non-zero exit is an error and changes nothing.

Run with the argument `commands`, a plugin may print a manifest instead: `{"commands":[{"id":"list","title":"…"}],"read":true}`.
Each command becomes `Plugin: <name>: <title>` and runs with its id as the argument. With `"read": true` it sees the
project folder read-only at `/`, after you allow it once per project and plugin version (see [todos](todos/main.go)).

No files without that, no network, no environment; 5 s of running, 64 MiB of linear memory, 4 MB of text each way. Loading and
compiling a plugin has no time or memory limit, and neither have WebAssembly tables or the call stack, so only run
plugins you trust.

```sh
cd examples/plugins/sortlines
mkdir -p "$HOME/Library/Application Support/ayaz/plugins"   # Linux: ~/.config/ayaz/plugins
GOOS=wasip1 GOARCH=wasm go build -o "$HOME/Library/Application Support/ayaz/plugins/sortlines.wasm" .
```

Rust: build with `--target wasm32-wasip1` (not tried yet). New plugins show up after *Reload plugins* in the marketplace.
The catalogue of [ayaz-packs](https://github.com/Mirac61/ayaz-packs) carries `sortlines` and `wordcount` built from here.
