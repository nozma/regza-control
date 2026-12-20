"""REGZA routes for a host that has already authenticated and authorized the caller."""
import json
import os
import tempfile
import re
import subprocess
import threading
import time
from pathlib import Path

CLI = Path.home() / "Library/Application Support/REGZA Control/bin/regza"
APP = CLI.parents[1] / "REGZA Control.app"
SOURCE = r"(?:tv|av|airplay|hdmi[1-9])"
KEY = r"(?:up|down|left|right|select|back|exit|info|rewind|forward|next|previous|play-pause)"
ARGUMENTS = {"power": "on|off", "mute": "on|off", "volume": r"0|[1-9][0-9]?|100",
             "key": KEY, "input": SOURCE}
REQUEST_ID = re.compile(r"[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}")
BUSY = threading.Lock()
RECENT = {}
ERRORS = {"network_unavailable", "no_tv", "not_paired", "keychain_failed", "unsupported", "rejected",
          "connection_failed", "read_failed", "timeout", "multiple_tvs"}


def _command(method, path):
    if method == "GET" and path == "/regza/v1/status":
        return ["status"]
    if method != "POST":
        return None
    match = re.fullmatch(r"/regza/v1/([a-z]+)/([a-z0-9-]+)", path)
    if match:
        action, value = match.groups()
        if action in ARGUMENTS and re.fullmatch(ARGUMENTS[action], value):
            return [action, value]
    return None


def _status(data):
    power, mute, volume = data["power"], data["mute"], data["volume"]
    source, inputs = data["input"], data["inputs"]
    if any(v is not None and type(v) is not bool for v in (power, mute)):
        raise ValueError()
    if volume is not None and (type(volume) is not int or not 0 <= volume <= 100):
        raise ValueError()
    if not isinstance(inputs, list) or len(inputs) > 12 or any(
            not isinstance(i, str) or not re.fullmatch(SOURCE, i) for i in inputs):
        raise ValueError()
    if source is not None and source not in inputs:
        raise ValueError()
    return dict(outcome="ok", power=power, mute=mute, volume=volume, input=source, inputs=inputs)


def _launch(args):
    # open -W does not propagate the child's exit code. A private FIFO carries
    # the exit code and the JSON in memory, without a response file or listener.
    with tempfile.TemporaryDirectory() as tmp:
        pipe = Path(tmp) / "reply"
        os.mkfifo(pipe, 0o600)
        fd = os.open(pipe, os.O_RDWR | os.O_NONBLOCK)
        try:
            subprocess.run(
                ["/usr/bin/open", "-gnW", "--stdout", str(pipe), str(APP), "--args", *args],
                check=True, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL,
                stderr=subprocess.DEVNULL, timeout=28,
            )
            code, output = os.read(fd, 4100).split(b"\n", 1)
            return int(code), output
        finally:
            os.close(fd)


def _run(args):
    returncode, output = _launch(args)
    if len(output) > 4096:
        raise ValueError()
    data = json.loads(output)
    outcome = data["outcome"]
    if returncode == 1 and outcome == "error" and data["error"] in ERRORS:
        status = 409 if data["error"] in ("rejected", "unsupported", "not_paired") else 503
        return status, {"error": data["error"]}
    if args == ["status"]:
        if returncode == 0 and outcome == "ok":
            return 200, _status(data)
    elif returncode == 0 and outcome in ("verified", "accepted"):
        return 200, {"outcome": outcome}
    elif returncode == 2 and outcome == "unknown":
        return 202, {"outcome": outcome}
    raise ValueError()


def handle(handler):
    headers = handler.headers
    # BaseHTTPRequestHandler can normalize a leading double slash.
    if (handler.requestline.split()[1:2] != [handler.path] or
            any(h in headers for h in ("Origin", "Sec-Fetch-Site", "Transfer-Encoding", "Expect")) or
            headers.get_all("Content-Length", []) not in ([], ["0"])):
        return handler.error(400, "invalid_request")
    args = _command(handler.command, handler.path)
    if not args:
        return handler.error(404, "unknown_operation")
    write = handler.command == "POST"
    ids = headers.get_all("Idempotency-Key", [])
    if write and (len(ids) != 1 or not REQUEST_ID.fullmatch(ids[0].lower())):
        return handler.error(400, "request_id_required")
    if not BUSY.acquire(blocking=False):
        return handler.error(409, "busy")
    try:
        if write:
            now = time.monotonic()
            for key in list(RECENT):
                if RECENT[key] <= now:
                    RECENT.pop(key)
            token = ids[0].lower()
            if token in RECENT:
                return handler.error(409, "duplicate")
            if len(RECENT) >= 2048:
                return handler.error(429, "busy")
            RECENT[token] = now + 600
        try:
            status, body = _run(args)
        except (OSError, ValueError, TypeError, KeyError, subprocess.SubprocessError):
            # A failed transport cannot prove that a write did not reach the TV.
            if write:
                status, body = 202, {"outcome": "unknown"}
            else:
                return handler.error(503, "unavailable")
    finally:
        BUSY.release()
    return handler.reply(status, json.dumps(body, allow_nan=False).encode())
