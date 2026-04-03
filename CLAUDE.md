# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Commands

```bash
# Run the TUI
node bin/index.js
# or
npm start
```

No build step required — pure Node.js. No test suite exists yet.

## Architecture

A terminal TUI (blessed) that monitors Claude Code sessions in real time by watching `~/.claude/projects/**/*.jsonl`.

### Data Flow

```
~/.claude/projects/**/*.jsonl
        ↓ (chokidar watcher)
  core/file-watcher.js       — emits { filePath, projectFolder } on add/change
        ↓
  core/session-manager.js    — loadAllSessions() / reloadSession()
        ↓
  core/jsonl-parser.js       — parseJsonlFile(), buildMessageList()
  core/state-detector.js     — detectState() → STREAMING | EXECUTING | NEEDS_APPROVAL | ASKING | WAITING | IDLE
  core/task-extractor.js     — extractTaskData() → { todos, agents }
  utils/token-counter.js     — aggregateTokens()
        ↓
  src/app.js                 — app shell: screen layout, keyboard bindings, sort/render loop
        ↓
  ui/session-list.js         — left panel (42-col, 3 lines/session + relative age)
  ui/message-view.js         — right-top panel (scrollable message thread)
  ui/task-panel.js           — right-bottom panel (tasks & agents, foldable per session)
  ui/status-bar.js           — bottom hint bar; shows ASKING question when relevant
```

### Session State Detection (`state-detector.js`)

State is inferred from the raw JSONL events — there is no explicit state field:

- **STREAMING** — last assistant message has `stop_reason: null` (still being written)
- **EXECUTING** — `stop_reason: tool_use`, no tool_result following it yet, mtime < 30s ago
- **NEEDS_APPROVAL** — same as EXECUTING but mtime ≥ 30s (tool is waiting for human approval)
- **ASKING** — last tool call was `AskUserQuestion` with no result yet
- **WAITING** — `stop_reason: end_turn`, no user message after it, mtime < 5 min
- **IDLE** — mtime ≥ 5 min; filtered out of the session list entirely

The app re-evaluates states every 5 s (`STATE_REFRESH_INTERVAL_MS`) so the EXECUTING → NEEDS_APPROVAL transition is caught without requiring a file change.

### JSONL Event Types Handled (`jsonl-parser.js`)

Each line in a `.jsonl` file is one event. Relevant `type` values:

- `assistant` — Claude response; contains `message.content[]` (text / tool_use / thinking items) and `message.usage`
- `user` — human message or tool result; content is either a string or `[{ type: 'tool_result', … }]`
- `system` / `local_command` — slash commands run by the user (filtered for display)
- Skipped: `permission-mode`, `file-history-snapshot`, `attachment`, `isMeta: true`

### Project Folder Naming

Claude Code stores sessions under `~/.claude/projects/<encoded-path>/<session-id>.jsonl`.  
The folder name encodes `/` as `-`, but this is ambiguous with hyphens in real path segments. The code prefers `cwd` extracted from events (more reliable) over decoding the folder name.

### Key Keyboard Bindings (from `app.js`)

| Key | Action |
|-----|--------|
| `↑/↓` or `j/k` | Navigate session list |
| `Enter` | Focus message panel |
| `a` | Focus Tasks & Agents panel |
| `i` | Quick reply to ASKING / WAITING session (via tmux send-keys) |
| `Esc/h/←` | Return to session list from any panel |
| `g` / `G` | Scroll to top / bottom of messages |
| `t` | Switch to matching tmux session (by cwd) |
| `r` | Full reload of all sessions |
| `Tab` | Cycle panel focus: list → messages → tasks → list |
| `q` / `Ctrl-C` | Quit |

### Tasks & Agents Panel

- Shows **all** active sessions that have `TodoWrite` tasks or `Agent` tool calls
- Click on a session header to fold / unfold that section
- When ASKING: shows the pending question inside the session section
- Panel title shows global progress: `[done/total]`
- `core/task-extractor.js` extracts:
  - **todos**: last `TodoWrite` call's `input.todos[]` array (each has `status`: pending/in_progress/completed)
  - **agents**: all `Agent` tool_use calls + whether a `tool_result` was received (= completed)

### Dependencies

- `blessed` + `blessed-contrib` — terminal UI widgets
- `chokidar` — file watching with write-finish debounce (100ms stability threshold)
- `dayjs` — timestamp formatting in the message view
