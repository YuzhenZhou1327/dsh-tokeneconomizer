"""Tests for the DSH host adapter, spool trace, deny-list channel, and hook flow."""
import json
import os
import sys
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "vendor"))

from tokeneconomizer.plugin import denylist, hook, hosts, paths  # noqa: E402
from tokeneconomizer.plugin.adapter import DSH_PROTECTED  # noqa: E402
from tokeneconomizer.plugin.store import Store  # noqa: E402
from tokeneconomizer.trace import dsh as dsh_trace  # noqa: E402


def test_dsh_protects_context_and_management_tools():
    for name in ("compress", "decompress", "search_context", "acp_status", "plugin_manager",
                 "create_worktree", "exit_plan_mode", "team_task_create", "propose_action"):
        assert name in DSH_PROTECTED


@pytest.fixture()
def state(tmp_path, monkeypatch):
    home = tmp_path / "state"
    monkeypatch.setenv("TOKENECONOMIZER_HOME", str(home))
    monkeypatch.delenv("TE_DISABLE", raising=False)
    monkeypatch.delenv("TE_SIDECALL", raising=False)
    monkeypatch.setenv("TE_MICROSKILLS", "off")
    return home


@pytest.fixture()
def repo(tmp_path):
    root = tmp_path / "repo"
    root.mkdir()
    (root / "README.md").write_text("demo\n", encoding="utf-8")
    return root


def env_for(home):
    return {"TOKENECONOMIZER_HOME": str(home), "TE_MICROSKILLS": "off"}


def test_dsh_is_registered_and_prepares_the_spool(state, repo):
    env = env_for(state)
    assert "dsh" in hosts.HOSTS
    assert hosts.detect({}, env, hint="dsh").name == "dsh"

    host = hosts.Dsh()
    payload = host.prepare({
        "session_id": "sess-1",
        "cwd": str(repo),
        "hook_event_name": "UserPromptSubmit",
        "prompt": "hello",
        "turn": 3,
    }, env)
    assert payload["session_id"] == "sess-1"
    assert payload["prompt_id"] == "3"
    assert payload["transcript_path"] == str(state / "dsh-sessions" / "sess-1.jsonl")
    assert host.turn_key(payload) == "3"


def test_record_event_writes_rows_and_trace(state, repo):
    env = env_for(state)
    host = hosts.Dsh()
    base = {"session_id": "sess-1", "cwd": str(repo)}
    events = [
        dict(base, hook_event_name="SessionStart", source="startup",
             tool_catalog=["bash", "pwsh", "mcp__demo__tool"]),
        dict(base, hook_event_name="UserPromptSubmit", prompt="run it", prompt_id="1"),
        dict(base, hook_event_name="PostToolUse", tool_name="bash",
             tool_input={"command": "echo hi"}, tool_use_id="t1",
             tool_response="hi", is_error=False, exit_code=0),
        dict(base, hook_event_name="PostToolUse", tool_name="bash",
             tool_input={"command": "exit 1"}, tool_use_id="t2",
             is_error=True, error="Exit code 1", exit_code=1),
    ]
    for event in events:
        host.record_event(host.prepare(event, env))

    spool = host.transcript(host.prepare(events[0], env))
    assert os.path.exists(spool)
    assert dsh_trace.dsh_prompt_count(spool) == 1
    assert dsh_trace.dsh_catalog(spool) == {"bash", "pwsh", "mcp__demo__tool"}

    trace_path = repo / "trace.jsonl"
    assert dsh_trace.dsh_events_to_claude(spool, str(trace_path)) == 6
    rows = [json.loads(line) for line in trace_path.read_text(encoding="utf-8").splitlines()]
    assert rows[0] == {"type": "dsh_meta",
                       "tool_catalog": ["bash", "pwsh", "mcp__demo__tool"]}
    assert rows[1]["type"] == "user"
    assert rows[1]["message"]["content"][0]["text"] == "run it"
    assert rows[2]["message"]["content"][0]["name"] == "bash"
    assert rows[3]["message"]["content"][0]["is_error"] is False
    assert rows[4]["message"]["content"][0]["name"] == "bash"
    assert rows[5]["message"]["content"][0]["is_error"] is True


def test_dsh_tool_call_synthesizes_failure_exit_code(state):
    host = hosts.Dsh()
    name, args, text, code = host.tool_call({
        "tool_name": "bash", "tool_input": {"command": "false"},
        "is_error": True, "error": "Exit code 1",
    })
    assert name == "bash"
    assert args == {"command": "false"}
    assert "Exit code 1" in text
    assert code == 1


def test_dsh_usage_reader_reads_the_node_rows(state, repo):
    env = env_for(state)
    host = hosts.Dsh()
    payload = host.prepare({"session_id": "sess-usage", "cwd": str(repo),
                            "hook_event_name": "UserPromptSubmit", "prompt": "x",
                            "prompt_id": "1"}, env)
    host.record_event(payload)
    usage_row = {"type": "assistant", "message": {
        "id": "msg-1", "model": "deepseek-v4", "usage": {
            "input_tokens": 100, "cache_read_input_tokens": 900,
            "cache_creation_input_tokens": 50, "output_tokens": 20,
        }}}
    with open(host.transcript(payload), "a", encoding="utf-8") as fh:
        fh.write(json.dumps(usage_row) + "\n")

    usage = host.session_usage(host.transcript(payload))
    assert usage["input_tokens"] == 100
    assert usage["cache_read_input_tokens"] == 900
    assert usage["cache_creation_input_tokens"] == 50
    assert usage["output_tokens"] == 20
    assert usage["requests"] == 1
    assert usage["model"] == "deepseek-v4"


def test_denylist_roundtrip_under_the_state_root(state, repo):
    env = env_for(state)
    store = Store(str(state / "repos" / "demo" / "dsh"))
    assert denylist.supports("dsh")
    assert not denylist.supports("cursor")

    added = denylist.apply(str(repo), ["mcp__demo__one", "mcp__demo__two"], store, "dsh")
    assert added == ["mcp__demo__one", "mcp__demo__two"]
    path = paths.dsh_denylist_path(str(repo), env)
    assert os.path.exists(path)
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    assert data["root"] == str(repo.resolve())
    assert data["tools"] == ["mcp__demo__one", "mcp__demo__two"]
    assert sorted(denylist.applied_for(store, str(repo), "dsh")) == [
        "mcp__demo__one", "mcp__demo__two"]

    # Applying the same list again is a no-op, not a duplicate.
    assert denylist.apply(str(repo), ["mcp__demo__one"], store, "dsh") == []

    removed = denylist.restore(str(repo), store, None, "dsh")
    assert sorted(removed) == ["mcp__demo__one", "mcp__demo__two"]
    assert not os.path.exists(path)


def test_hook_flow_writes_the_spool(state, repo):
    env = env_for(state)
    start = hook.run({"session_id": "sess-hook", "cwd": str(repo),
                      "hook_event_name": "SessionStart", "source": "startup",
                      "tool_catalog": ["bash", "read", "mcp__demo__one"]}, env, "dsh")
    assert isinstance(start, dict)
    prompt = hook.run({"session_id": "sess-hook", "cwd": str(repo),
                       "hook_event_name": "UserPromptSubmit", "prompt": "list files",
                       "prompt_id": "1"}, env, "dsh")
    assert isinstance(prompt, dict)
    ok = hook.run({"session_id": "sess-hook", "cwd": str(repo),
                   "hook_event_name": "PostToolUse", "tool_name": "bash",
                   "tool_input": {"command": "ls"}, "tool_use_id": "t1",
                   "tool_response": "README.md", "is_error": False,
                   "exit_code": 0}, env, "dsh")
    assert isinstance(ok, dict)
    failed = hook.run({"session_id": "sess-hook", "cwd": str(repo),
                       "hook_event_name": "PostToolUse", "tool_name": "bash",
                       "tool_input": {"command": "exit 1"}, "tool_use_id": "t2",
                       "is_error": True, "error": "Exit code 1", "exit_code": 1}, env, "dsh")
    assert isinstance(failed, dict)

    spool = state / "dsh-sessions" / "sess-hook.jsonl"
    lines = [json.loads(line) for line in spool.read_text(encoding="utf-8").splitlines()]
    assert [row["hook_event_name"] for row in lines] == [
        "SessionStart", "UserPromptSubmit", "PostToolUse", "PostToolUse"]
    assert lines[0]["tool_catalog"] == ["bash", "read", "mcp__demo__one"]
    assert lines[2]["tool_name"] == "bash"
    assert lines[3]["is_error"] is True
    assert dsh_trace.dsh_prompt_count(str(spool)) == 1


def test_session_start_injects_cached_microskills(state, repo, monkeypatch):
    monkeypatch.setenv("TE_MICROSKILLS", "on")
    env = {"TOKENECONOMIZER_HOME": str(state), "TE_MICROSKILLS": "on"}
    identity = paths.repo_identity(str(repo), env)
    repo_state = Store(paths.repo_state_dir(identity, "dsh", env))
    repo_state.write("injection.json", {
        "rendered": "- this repository uses `uv run pytest`",
        "rendered_ids": ["fact-1"],
    })
    out = hook.run({"session_id": "sess-inject", "cwd": str(repo),
                    "hook_event_name": "SessionStart", "source": "startup",
                    "tool_catalog": ["bash"]}, env, "dsh")
    context = (out.get("hookSpecificOutput") or {}).get("additionalContext") or ""
    assert "uv run pytest" in context
    assert "learned fact" in (out.get("systemMessage") or "")


def test_session_end_folds_the_spool_inline(state, repo):
    env = {"TOKENECONOMIZER_HOME": str(state), "TE_MICROSKILLS": "off",
           "TE_TOOLPRUNE": "off", "TE_LOOPGUARD": "off", "TE_FOLD_SYNC": "1"}
    base = {"session_id": "sess-fold", "cwd": str(repo)}
    for event in (
        dict(base, hook_event_name="SessionStart", source="startup",
             tool_catalog=["bash", "read"]),
        dict(base, hook_event_name="UserPromptSubmit", prompt="do one thing", prompt_id="1"),
        dict(base, hook_event_name="PostToolUse", tool_name="bash",
             tool_input={"command": "echo hi"}, tool_use_id="t1",
             tool_response="hi", is_error=False, exit_code=0),
        dict(base, hook_event_name="SessionEnd", reason="disposed"),
    ):
        out = hook.run(event, env, "dsh")
        assert isinstance(out, dict)
    identity = paths.repo_identity(str(repo), env)
    folded = Store(paths.repo_state_dir(identity, "dsh", env)).read("folded.json") or {}
    assert "sess-fold" in folded
    assert folded["sess-fold"]["transcript"].endswith("sess-fold.jsonl")


def test_hook_main_prints_one_json_object(tmp_path, repo):
    import io
    home = tmp_path / "state-main"
    env = {"TOKENECONOMIZER_HOME": str(home), "TE_MICROSKILLS": "off"}
    stdin = io.BytesIO(json.dumps({
        "session_id": "sess-main", "cwd": str(repo),
        "hook_event_name": "UserPromptSubmit", "prompt": "hi", "prompt_id": "1",
    }).encode("utf-8"))
    stdout = io.StringIO()
    code = hook.main(["hook", "--host", "dsh"], stdin=stdin, stdout=stdout, env=env)
    assert code == 0
    lines = [line for line in stdout.getvalue().splitlines() if line.strip()]
    assert len(lines) == 1
    assert isinstance(json.loads(lines[0]), dict)
    assert (home / "dsh-sessions" / "sess-main.jsonl").exists()


def test_hook_main_is_disabled_by_te_disable(tmp_path, repo):
    import io
    home = tmp_path / "state-off"
    env = {"TOKENECONOMIZER_HOME": str(home), "TE_DISABLE": "1"}
    stdin = io.BytesIO(json.dumps({
        "session_id": "sess-off", "cwd": str(repo),
        "hook_event_name": "UserPromptSubmit", "prompt": "hi",
    }).encode("utf-8"))
    stdout = io.StringIO()
    assert hook.main(["hook", "--host", "dsh"], stdin=stdin, stdout=stdout, env=env) == 0
    assert json.loads(stdout.getvalue().strip()) == {}
    assert not (home / "dsh-sessions" / "sess-off.jsonl").exists()
