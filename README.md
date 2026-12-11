# TokenEconomizer for DeepSeek Harness

A DSH bundle that brings Microsoft's [TokenEconomizer](https://github.com/microsoft/TokenEconomizer)
to DeepSeek Harness. The three mechanisms are the upstream, MIT-licensed Python ones, vendored
unchanged in behaviour and patched only where a host adapter is needed:

- **Micro-skills** — after a session folds, the plugin proposes short, repository-specific facts
  for the next session (`microskills=off` by default, as upstream).
- **Tool pruning** — removes tools a checkout has never used, after evidence from its sessions
  (`toolprune=auto` by default).
- **Loop guard** — folds each tool call into a turn guard and redirects a repeated failure loop
  (`loopguard=nudge` by default).

## Install

```text
plugin_manager install_bundle C:\path\to\dsh-tokeneconomizer
```

Or install a packed tarball / a published package with the same command. Installing from a local
directory links the package, so edits under `lib/` are picked up by DSH's HMR; the host plugin
itself is reloaded by disabling and enabling `include:dsh-tokeneconomizer` (host plugins do not
hot-swap their listeners).

Requirements:

- DeepSeek Harness 2.x with the `agents` and `tools` services.
- Python **3.10 or newer**. The plugin finds one in this order: the `python` config field,
  `TE_PYTHON`, uv's interpreter directories, then `PATH` (skipping the Windows Store
  `WindowsApps` aliases). No `pip install` is needed: the mechanisms use the standard library and
  the vendored package only.

Check the activation in `plugin_manager list_plugins` (entry
`include:dsh-tokeneconomizer`, phase `active`) and the log at
`%USERPROFILE%\.tokeneconomizer\dsh\plugin.log` (or `~/.tokeneconomizer/dsh/plugin.log`).

## Configuration

All fields are optional; the bundle works with none of them.

| Field | Default | Meaning |
| --- | --- | --- |
| `enabled` | `true` | Set `false` to mount nothing. |
| `python` | auto | Absolute path to a Python 3.10+ interpreter. |
| `stateHome` | `~/.tokeneconomizer` | Where the mechanisms keep their state. |
| `sidecall` | `true` | Offer the loopback model endpoint the judge/proposer use. |
| `microskills` | `off` | `off`, `on`, or `distiller` (model-assisted facts). |
| `toolprune` | `auto` | `off`, `auto`, or `on`. |
| `loopguard` | `nudge` | `off`, `nudge`, or `on`. |
| `mode` | `auto` | The upstream mode setting. |
| `paidModel` | `""` | Model for the plugin's own judge/proposer calls (empty = session model). |
| `foldSync` | `false` | Run folds synchronously (tests; slower sessions). |

The upstream `~/.tokeneconomizer/config.json` and `TE_*` environment variables are also honoured;
the fields above set the corresponding `TE_MICROSKILLS`, `TE_TOOLPRUNE`, `TE_LOOPGUARD`,
`TE_MODE`, and `TE_FOLD_SYNC`.

### Paid side calls

The loop guard's stuck judge and the optional fact proposer need one model call. The Python hook
process cannot reach DSH's LLM service directly, so the host half runs a loopback endpoint
(`127.0.0.1`, ephemeral port, random bearer token) and advertises it in
`<stateHome>/dsh/sidecall.json`. The endpoint makes one plain call on the session's current
`provider`/`model` through `ctx.llm.stream`; it is not a general proxy and accepts one prompt per
request. `paidModel` / `TE_DSH_PAID_MODEL` / `dsh_paid_model` can pin a different model: either a
bare model id on the session's provider, or `provider/model`.

If the endpoint is unavailable, the mechanisms fall back exactly as upstream does when a CLI has
no reply: the free layer (environment facts, the guard's backstop) still works.

## How DSH maps to the hook contract

TokenEconomizer's mechanisms are host-agnostic and speak one JSON-in/JSON-out hook contract. The
host half maps Cordis events to that contract:

| DSH event | Hook event | What it does |
| --- | --- | --- |
| `agent/created` | `SessionStart` | Sends the visible tool catalog; injects cached micro-skills; folds sessions that ended without a clean stop. |
| `agent/inbox/claimed` | `UserPromptSubmit` | Once per turn, opens the loop guard's turn with the prompt text. |
| `tools/post-execute` | `PostToolUse` | Sends the tool name, arguments, result text, `is_error`, and a synthesized exit code (0/1). |
| `agent/turn-stopping` | `Stop` | Closes the turn so a green turn can feed the envelope. |
| `agent/disposed` | `SessionEnd` | The Python side spawns `te fold` detached to learn facts and prune tools. |
| `session/event` (`assistant/message`) | — | Appends the adapter's token usage to the session spool so pricing works. |

DSH has no separate `PostToolUseFailure`; `result.isError` and the result's text carry the failure.
DSH also has no hook `systemMessage` surface, so host notices are written to
`<stateHome>/dsh/notices.log` and to the plugin log. The guard's **still-stuck** notice is relayed
through the model, which is the one notice the person must see.

Subagents are tracked too: their tool calls are appended to the parent session's spool and are
never folded as their own sessions.

### Session spool

DSH's session log is internal, so the host half writes the events the mechanisms need to
`<stateHome>/dsh-sessions/<session-id>.jsonl`. The Node side appends usage rows in the Claude
shape; the Python side appends hook rows. The fold converts the spool to a Claude-shaped trace,
which is why the existing pricing, loop guard, and tool-pruning readers work unchanged.

### Tool pruning without project settings

Claude Code, Codex, and Copilot remove tools by editing a project settings file. DSH has no such
agent-read file for tool removal. Instead, the fold writes a per-checkout deny list under
`<stateHome>/dsh/repos/<hash>.json`; at each session start the host half matches the session's cwd
to the longest root and calls `agent.ctx.tools.restrict({ deny })`. Unknown names and `run_code`
are never restricted (a restriction that names an unknown tool throws, and `run_code` is the
orchestration escape hatch). The list is user state, not a repository edit, and `te untool restore`
removes it through the same record.

## Tests

```powershell
# Node: helpers, fake-Cordis integration, activity API, and client registration/render.
node --test tests/*.test.mjs

# Python: the DSH host, spool trace, deny list, hook flow, and side-call contract.
python -m pytest tests/python -q
```

The Node integration test drives `apply()` with a fake `ctx`, then asserts the real Python hook's
spool rows, tool restriction, and the loopback endpoint. `tests/activity.test.mjs` covers snapshot
aggregation/redaction, repo filtering, route 403/405/204/503 behavior, and the process bridge.
`tests/client.test.mjs` checks the exact module id, panel registrations, and a real render of every
page tab with a representative snapshot. `TESTING.md` records the upstream-suite run and the live
DSH checks.

## How to see it working

1. **Mounted:** `plugin_manager list_plugins` shows `include:dsh-tokeneconomizer` with
   `fiberPhase: active`; `~/.tokeneconomizer/dsh/plugin.log` starts with the Python path it
   found.
2. **Events arriving:** each session gets a spool at
   `~/.tokeneconomizer/dsh-sessions/<session-id>.jsonl`. `hook_event_name` rows for
   `SessionStart`, `UserPromptSubmit`, `PostToolUse` and `SessionEnd` prove the Cordis bridge is
   live; `type: "assistant"` rows are the usage feed.
3. **Micro-skills:** a session start logs
   `TokenEconomizer: added N learned fact(s) about <repo> ...`, the cached text lives in
   `~/.tokeneconomizer/repos/<repo-key>/dsh/injection.json`, and the durable DSH session log
   carries a `user/message` with `source.kind: "tokeneconomizer"`. Facts form when sessions fold
   (`microskills_propose_every`, default 3), so the first few sessions may legitimately inject
   zero facts.
4. **Tool pruning:** the log says
   `TokenEconomizer: removed N tool(s) this repository never used: ...`; the per-checkout policy
   is `~/.tokeneconomizer/dsh/repos/<digest>.json` (`{root, tools}`). The next session's
   `SessionStart` catalog no longer contains those names.
5. **Loop guard:** a redirect or still-stuck notice writes a `TokenEconomizer: ...` line to the
   plugin log; `te status` counts redirects and notices.
6. **Side calls:** while the plugin is mounted, `~/.tokeneconomizer/dsh/sidecall.json` advertises
   the loopback endpoint (`port`, `token`); a wrong token answers 401 and a successful call
   returns `{text, usage, model}`.

## Activity panel

The package also ships a read-only DSH Client panel: after a page reload it appears as an
**Activity** icon in the global left rail and opens the `TokenEconomizer activity` page. It is
deliberately a projection of recorded state, not a savings estimate:

- **Overview** — session/fold/fact/prune/guard counters and a bounded activity timeline.
- **事实与守卫** — learned facts per repository, confidence, forgotten state, and last injection;
  below them, every guard trigger (redirect / still-stuck notice), its reason, tool calls, turn
  envelope, edits, session, and the recent per-turn guard decisions. Empty states explain why a
  mechanism has not produced a record yet.
- **Tool pruning** — the per-checkout deny lists that were actually written, plus a reminder that
  they apply at the next session start.
- **Sessions** — plugin-recorded turns, tool calls, failures, injections, usage, and the session's
  timeline; click a row to expand.
- **Diagnostics** — Python, the side-call advertisement (never its token), spool size, config,
  client bundle/presence, and the plugin/notice logs.

Data comes from `GET /api/dsh-tokeneconomizer/activity?limit=&repo=` (loopback-only, `GET`, no
token or prompt bodies in the response). The page polls every 3 seconds while visible, pauses when
hidden, and offers a repository filter. It never writes state or changes a mechanism; the only
write is the mechanisms' own normal session flow.

The manifest declaration is `"dsh": { "client": { "platform": "web" } }` plus the `./client` export.
A manifest-only change is observed when the plugin entry restarts (disable/enable
`include:dsh-tokeneconomizer`); a page reload then boots the new bundle. If the icon does not
appear after that, check Diagnostics or `plugin_manager list_plugins` for the client row.

## CLI

The CLI is `vendor/plugin/scripts/te.cmd` on Windows (set `TE_PYTHON` to a 3.10+ interpreter) or
the POSIX `~/.tokeneconomizer/bin/te`; both accept `--host dsh --cwd <repo>`:

```powershell
$env:TE_PYTHON = "C:\path\to\python.exe"
& .\vendor\plugin\scripts\te.cmd --host dsh --cwd "C:\path\to\repo" status --explain
& .\vendor\plugin\scripts\te.cmd --host dsh --cwd "C:\path\to\repo" microskills
& .\vendor\plugin\scripts\te.cmd --host dsh --cwd "C:\path\to\repo" toolprune show
```

## State and privacy

Everything lives under the state home: the spool, cached injections, notices, deny lists, and
`plugin.log`. Files are created with owner-only permissions where the platform supports it. The
state is derived from session data (commands, paths, results); treat it like the agent's own
session logs.

## Credits

TokenEconomizer is Copyright (c) 2026 Microsoft, MIT licensed. This adapter vendors the upstream
package and adds native host glue; see `LICENSE`. Upstream docs: `docs/ARCHITECTURE.md` and
`docs/PLUGIN.md` in the repository.
