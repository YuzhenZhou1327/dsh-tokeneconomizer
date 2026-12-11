"""DeepSeek Harness hook events, normalized to the Claude-shaped trace the mechanisms read.

DeepSeek Harness does not expose a transcript file in the Claude Code shape.  The DSH host
plugin records the events TokenEconomizer needs in a private JSONL spool (prompts, tool calls
and their results, token usage rows) and this reader turns them into the same
user/assistant-message rows `trace.load_trajectory` already understands.

A `SessionStart` row may carry `tool_catalog`: every tool name the DSH agent had loaded.  It is
kept as one leading `dsh_meta` row because tool pruning's evidence needs the complete catalog,
not only the tools a session happened to call.
"""
import json
import os

from .jsonl import lines as _lines


def _response_text(response):
    if isinstance(response, str):
        return response
    if isinstance(response, dict):
        return "\n".join(str(response[k]) for k in
                         ("content", "stdout", "stderr", "output", "error")
                         if response.get(k) is not None)
    return str(response or "")


def _exit_code(response, event):
    if isinstance(response, dict):
        for key in ("exit_code", "exitCode", "returncode", "status_code"):
            code = response.get(key)
            if isinstance(code, int) and not isinstance(code, bool):
                return code
    code = event.get("exit_code")
    if isinstance(code, int) and not isinstance(code, bool):
        return code
    return None


def dsh_events_to_claude(path, out_path):
    """Write the normalized trajectory. Return the number of records, or None if unreadable."""
    try:
        lines = _lines(path)
    except OSError:
        return None
    if not lines:
        return None
    out = []
    catalog = []
    for line in lines:
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        name = event.get("hook_event_name")
        if name == "SessionStart":
            tools = event.get("tool_catalog")
            if isinstance(tools, list):
                for tool in tools:
                    if isinstance(tool, str) and tool not in catalog:
                        catalog.append(tool)
        elif name == "UserPromptSubmit":
            prompt = event.get("prompt")
            if isinstance(prompt, str) and prompt.strip():
                out.append({"type": "user", "message": {"content": [
                    {"type": "text", "text": prompt}]}})
        elif name == "PostToolUse":
            tool_id = str(event.get("tool_use_id") or event.get("prompt_id") or len(out))
            tool_name = str(event.get("tool_name") or "unknown")
            tool_input = event.get("tool_input")
            if not isinstance(tool_input, dict):
                tool_input = {}
            out.append({"type": "assistant", "cwd": event.get("cwd"), "message": {
                "content": [{"type": "tool_use", "id": tool_id, "name": tool_name,
                             "input": tool_input}]}})
            response = event.get("tool_response")
            failed = bool(event.get("is_error"))
            if failed and response is None:
                response = {"content": event.get("error") or "tool failed",
                            "is_error": True}
            code = _exit_code(response, event)
            result = _response_text(response)
            out.append({"type": "user", "message": {"content": [
                {"type": "tool_result", "tool_use_id": tool_id, "content": result,
                 "is_error": failed or (code is not None and code != 0)}]}})
    if catalog:
        out.insert(0, {"type": "dsh_meta", "tool_catalog": catalog})
    try:
        with open(out_path, "w", encoding="utf-8") as fh:
            for item in out:
                fh.write(json.dumps(item, ensure_ascii=False) + "\n")
    except OSError:
        return None
    return len(out)


def dsh_catalog(path):
    """Every tool name the session started with, from the normalized trace or the raw spool."""
    names = set()
    try:
        lines = _lines(path)
    except OSError:
        return names
    for line in lines:
        if '"tool_catalog"' not in line:
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if not isinstance(event, dict):
            continue
        tools = event.get("tool_catalog")
        if isinstance(tools, list):
            names.update(t for t in tools if isinstance(t, str))
    return names


def dsh_prompt_count(path):
    """Count the session's prompts: one UserPromptSubmit row per prompt."""
    count = 0
    try:
        lines = _lines(path)
    except OSError:
        return 0
    for line in lines:
        if '"UserPromptSubmit"' not in line:
            continue
        try:
            event = json.loads(line)
        except ValueError:
            continue
        if isinstance(event, dict) and event.get("hook_event_name") == "UserPromptSubmit":
            count += 1
    return count


def dsh_session_usage(path):
    """Token breakdown of a DSH session, from the usage rows the host plugin appends."""
    from .claude import claude_session_usage
    return claude_session_usage(path)
