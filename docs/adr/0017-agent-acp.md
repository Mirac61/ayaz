# ADR-0017: Coding agent over ACP, Ayaz writes the files

Status: **accepted** · 2026-12-09 (checked against `@agentclientprotocol/claude-agent-acp` 0.16.2 for start, commands, model and mode; a whole prompt with the real model and `opencode acp` are not)

## Context
- A coding agent should work next to the editor: ask about the code, see what it changes, decide before anything is saved.
- Agents differ (Claude, OpenCode, Codex, Gemini). The choice should be a setting, not a build.
- The Agent Client Protocol (ACP) is JSON-RPC over stdio, one message per line, with callbacks for files (`fs/read_text_file`, `fs/write_text_file`) and permissions (`session/request_permission`).
- Claude does not speak ACP itself: Zed's adapter (`@agentclientprotocol/claude-agent-acp`, needs Node) does. OpenCode speaks it with `opencode acp`.

## Options
1. **ACP client in Ayaz**, the agent as a subprocess from `settings.json`.
2. `claude -p` with its own output format: Claude only, its own parser.
3. Calling a model API directly: Ayaz would own tools, context and billing.

Where the agent's edits go:
1. **Through Ayaz** (`fs/write_text_file` into the buffer).
2. The agent writes to the disk itself and Ayaz shows a diff afterwards.

## Decision
ACP client (option 1) with a Go bridge like LSP and DAP: `internal/acp` starts the command in a login shell, `app/acp.go` serves the `acp` stream, `frontend/src/agent/` is the protocol client and thread, `shell/agent.ts` the session, `shell/AgentPanel.tsx` the panel.

The client offers file read and write and, since the agent plan of 2026-12-14, a terminal: the agent's commands run in Ayaz terminals with the same path check, files its own shell changes are compared after the turn and offered with undo, and `agent.mcpServers` from `settings.json` is passed to `session/new`. A write goes into the buffer as one undoable edit and shows as an inline diff with a keep and an undo button per block (`<Space>Iy` / `<Space>Il` for all files); only `:w` writes the disk. Reads see open, unsaved buffers. Paths must be inside the workspace. Permission questions are a list; "Allow always" holds per tool kind until the conversation is reset. Auto mode answers every question with "allow once", Plan is the agent's own plan mode.

Sign-in is a setting (`agent.auth`: `auto`, `login`, `apikey`). `login` removes `ANTHROPIC_API_KEY` and `ANTHROPIC_AUTH_TOKEN` from the agent's environment, `apikey` sets the key. The key lives in the system keychain (macOS `security`, Linux `secret-tool`), or in a file in the config folder that only the user can read, never in `settings.json`; the frontend can set and remove it but not read it.

## Consequences
- \+ Any ACP agent works by changing `agent.command`; nothing else is agent specific.
- \+ The user sees every file the agent writes through Ayaz before it is saved, and unsaved buffers are visible to the agent.
- \+ JSON-RPC is built by hand, so `go.mod` and `package.json` stay as they are; a fake agent (`agent/fakeAgent.ts`, a helper process in Go) tests everything without Node or a network.
- − Ayaz cannot sandbox the agent. What the agent does itself, such as shell commands of the Claude adapter, is not reviewed, and Auto mode allows every request. The Security section of `02-architecture.md` says so.
- − Agents differ in small ways (Claude's adapter 0.16 sends `models` and `modes` instead of `configOptions`, an agent may answer `set_config_option` with only some options). Ayaz maps the old shape and keeps options an answer leaves out; every new agent can show another difference.
- − Without a keychain (Windows, Linux without `secret-tool`) the key is a file, which another program of the same user can read.
- − A title for the conversation costs a second short session after the first answer.
