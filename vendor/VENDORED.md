# Vendored TokenEconomizer

`tokeneconomizer/` and `plugin/` are vendored from
[`microsoft/TokenEconomizer`](https://github.com/microsoft/TokenEconomizer) (MIT, Copyright (c)
2026 Microsoft), fetched 2026-12-10 from the repository's `main` branch. They are kept in the
package so the Python mechanisms need no separate install, pip download, or network access.

Changes from upstream, all confined to the adapter surface:

- `plugin/hosts.py` — added the `Dsh` host (spool-backed session log, turn key, synthesized exit
  code, DSH expected strings) and registered it in `HOSTS`.
- `plugin/denylist.py` / `plugin/paths.py` — added the DSH deny-list channel under the state root
  (DSH has no project settings file the agent reads for tool removal).
- `plugin/sidecall.py` — added `dsh_call`, which posts to the DSH host plugin's loopback model
  endpoint; registered `dsh` in `_CALLS` and `_host_call`.
- `plugin/adapter.py` — DSH's protected tool set and the spool catalog reader.
- `plugin/config.py` — `dsh_paid_model` (and its `TE_DSH_PAID_MODEL` variable), satisfying the
  repository's "every host with side calls has its own paid model" test.
- `trace/dsh.py` and `trace/__init__.py` — the DSH spool reader (events → Claude-shaped rows,
  catalog, prompt count, usage).
- `loopguard/state.py`, `trace/calls.py` — `pwsh` treated as the shell tool.

Everything else is upstream. Upstream's own test suite was run against this tree: 1893 passed,
50 skipped; the remaining 9 failures are layout-only (the vendored tree is not the upstream git
checkout and has no `.claude-plugin`/marketplace files, and Git Bash has no `python3` on this
machine), not mechanism failures. The adapter itself is covered by `tests/` at the package root.

Upstream license: see the repository's `LICENSE`; this package's top-level `LICENSE` carries the
same MIT terms and the adapter copyright.
