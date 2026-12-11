# Test report

Environment: Windows 11 (this machine), DeepSeek Harness 2.0.23-next, Python 3.12.16 for the
test venv and 3.15.2 for the installed hooks (the plugin accepts 3.10+).

## Automated

```text
node --test tests/*.test.mjs         23 passed
python -m pytest tests/python -q     13 passed
```

The Node suite covers the pure protocol helpers (`contentToText`, usage normalization, the
Claude-shaped usage row, DSH's `[exit code: N]` shell annotation, hook-output parsing, the
longest-prefix deny selection, Python discovery), a fake-Cordis integration test that runs the
real Python hook (SessionStart, UserPromptSubmit, a successful tool, a failed shell tool, token
usage, deny-list application, and the loopback side-call endpoint including a bad token), the
activity snapshot/route tests, and the client registration/render tests.

The activity tests build a representative state tree and assert: repo/session/fact/prune/guard
aggregation, guard event ordering/reasons/envelopes, token redaction, repo filtering, the stable
`availableRepos` choice list, loopback/cross-site/method rejection, the `limit`/`client=1` query
paths, the 503 after dispose, one-route-per-process bridge behavior, and live event counters. The
client render test also checks that the repository select keeps every available checkout. The client test evaluates `client.js` with a fake module loader/React,
checks the exact module id and `sidebar.panellist`/`main` registrations, and renders every page tab
with a realistic snapshot; it also asserts that exactly one tab carries the active underline while
each of the five tabs is selected (all five tabs produce a tree without throwing).

The Python suite covers the `Dsh` host's prepare/record/tool_call/trace/catalog/prompt-count/
usage readers, the DSH deny-list round trip under the state root, direct hook runs for
SessionStart with cached micro-skills and its notice, UserPromptSubmit, PostToolUse success and
failure rows, a synchronous SessionEnd fold, `hook.main`'s one-JSON-object stdout, `TE_DISABLE`,
and the side-call HTTP contract against a local fake endpoint.

## Upstream TokenEconomizer suite

Run against the vendored tree (upstream `tests/` copied in temporarily; the tree is not the
upstream git checkout):

```text
1893 passed, 50 skipped, 9 failed
```

The 9 failures are layout/environment-only: no `.git`/`.claude-plugin`/marketplace files in the
vendored subset, no `python3` on Git Bash's PATH for the POSIX launcher tests, and the
`dead_code.py` script requiring a git checkout. One real compatibility gap was found and fixed:
upstream's "every host with side calls has a paid-model setting" test required
`dsh_paid_model`; it now exists (`TE_DSH_PAID_MODEL` too). That test passes.

## Live DSH checks

The bundle was installed with `plugin_manager install_bundle` and mounted as
`include:dsh-tokeneconomizer` (`active`). The current session was created before the plugin
loaded, so it exercised the lazy path; four one-off scheduled top-level sessions exercised the
full path:

- **Event mapping:** a scheduled session's spool contained `SessionStart`, `UserPromptSubmit`
  (the `schedule` source is recognized as a human prompt), `PostToolUse`, and assistant usage
  rows. The tool catalog held 76 real DSH tools (including MCP), with `run_code` absent.
- **Failure signal:** a `pwsh` command that exited 1 appears in the spool as
  `is_error: true, exit_code: 1`, even though DSH's tool result has `isError: false` and puts
  `[exit code: 1]` in the text. The fix reads the shell annotation only for shell tools.
- **Tool pruning:** a deny list containing `mcp__drawio__list_saved_diagrams` made the plugin log
  `removed 1 tool(s) this repository never used`; the next session's catalog was 75 tools and no
  longer contained it.
- **Micro-skills:** with `microskills=on` and a cached `injection.json`, the plugin logged
  `added 1 learned fact(s)` and the durable session log contained a `user/message` with
  `source.kind: "tokeneconomizer"` and the cached fact text.
- **Side call:** a direct POST to the advertised endpoint returned HTTP 200 with
  `{"text":"PONG","model":"deepseek-v4.1-flash", ...}` — the endpoint really reaches DSH's
  `ctx.llm.stream` on the session model.
- **Subagent:** a subagent's `pwsh` call was appended to the parent session's spool (no
  `prompt_id`, as designed) and its usage row went to the parent; it did not create a separate
  folded session.
- **Activity panel:** after the manifest was published, the running Host exposed
  `GET /api/dsh-tokeneconomizer/activity` with `200` and a bounded JSON snapshot (2 repos, 20
  sessions, 26 timeline events); `plugin.client` resolved to `client.js`. The panel bundle was
  registered (`dsh-tokeneconomizer`), and a VM fake-React test renders all five tabs. Route
  rejection (`403` cross-site, `405` non-GET), `limit`, `repo`, `client=1` (`204`), and the
  disposed `503` path are covered by `tests/activity.test.mjs`.

Live test state (temporary `config.json`, `injection.json`, deny list, schedules) was removed
afterwards; the plugin remains installed and active. The user's current config has
`microskills=on`; the mechanism defaults remain upstream's (`toolprune=auto`, `loopguard=nudge`).
