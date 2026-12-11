"""The loopback endpoint contract: the Python side call speaks to the Node server's JSON shape."""
import json
import os
import threading
from http.server import BaseHTTPRequestHandler, HTTPServer
from pathlib import Path
import sys

import pytest

ROOT = Path(__file__).resolve().parents[2]
sys.path.insert(0, str(ROOT / "vendor"))

from tokeneconomizer.plugin import sidecall  # noqa: E402


class _Handler(BaseHTTPRequestHandler):
    seen = {}

    def do_POST(self):  # noqa: N802 - http.server API
        length = int(self.headers.get("Content-Length") or "0")
        body = json.loads(self.rfile.read(length).decode("utf-8"))
        _Handler.seen = {"path": self.path, "body": body,
                         "token": self.headers.get("X-TokenEconomizer")}
        payload = json.dumps({
            "text": "pong",
            "model": "test-model",
            "usage": {"input_tokens": 100, "cache_read_input_tokens": 20,
                      "cache_creation_input_tokens": 0, "output_tokens": 10},
        }).encode("utf-8")
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(payload)))
        self.end_headers()
        self.wfile.write(payload)

    def log_message(self, *args):  # keep test output quiet
        pass


@pytest.fixture()
def endpoint(tmp_path, monkeypatch):
    home = tmp_path / "state"
    (home / "dsh").mkdir(parents=True)
    server = HTTPServer(("127.0.0.1", 0), _Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    token = "test-token"
    (home / "dsh" / "sidecall.json").write_text(json.dumps({
        "port": server.server_address[1], "token": token,
    }), encoding="utf-8")
    monkeypatch.setenv("TOKENECONOMIZER_HOME", str(home))
    monkeypatch.setenv("NO_PROXY", "127.0.0.1,localhost")
    yield token
    server.shutdown()
    server.server_close()


def test_dsh_call_posts_the_prompt_and_reads_the_reply(endpoint):
    text, effective = sidecall.dsh_call("What is 2 + 2?", timeout=10)
    assert text == "pong"
    assert effective > 0
    assert _Handler.seen["path"] == "/v1/complete"
    assert _Handler.seen["body"] == {"prompt": "What is 2 + 2?", "model": "agent"}
    assert _Handler.seen["token"] == endpoint


def test_dsh_call_reports_a_missing_endpoint(tmp_path, monkeypatch):
    monkeypatch.setenv("TOKENECONOMIZER_HOME", str(tmp_path / "missing"))
    with pytest.raises(RuntimeError, match="not running"):
        sidecall.dsh_call("x", timeout=1)
