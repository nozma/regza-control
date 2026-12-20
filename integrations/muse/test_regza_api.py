import json
import subprocess
import unittest
from email.message import Message
from unittest.mock import patch

import regza_api as api


class Request:
    def __init__(self, method="GET", path="/regza/v1/status", **headers):
        self.command = method
        self.path = path
        self.requestline = f"{method} {path} HTTP/1.1"
        self.headers = Message()
        for name, value in headers.items():
            self.headers[name] = value

    def reply(self, status, raw):
        return status, json.loads(raw)

    def error(self, status, code):
        return status, {"error": code}


def post(path="power/on"):
    req = Request("POST", "/regza/v1/" + path)
    req.headers["Idempotency-Key"] = "aaaaaaaa-bbbb-4ccc-8ddd-eeeeeeeeeeee"
    return req


def response(code=0, **data):
    return code, json.dumps(data).encode()


@patch("regza_api._launch")
class Tests(unittest.TestCase):
    def setUp(self):
        api.RECENT.clear()

    def test_scope(self, run):
        for req in [Request("GET", "/regza/v1/key/up"), post("status"),
                    Request("PATCH"), Request(path="/regza/v1/status?debug"),
                    post("pair"), post("power/off/extra"), post("volume/101"),
                    post("volume/1;exit"), post("key/%75p"), post("input/custom")]:
            self.assertEqual(api.handle(req)[0], 404)
        run.assert_not_called()

    def test_headers_and_original_target(self, run):
        for name, value in [("Origin", ""), ("Sec-Fetch-Site", "none"), ("Content-Length", "1"),
                            ("Transfer-Encoding", "chunked"), ("Expect", "100-continue")]:
            self.assertEqual(api.handle(Request(**{name: value}))[0], 400)
        req = Request()
        req.requestline = "GET //regza/v1/status HTTP/1.1"
        self.assertEqual(api.handle(req)[0], 400)
        req = Request()
        for _ in range(2):
            req.headers["Content-Length"] = "0"
        self.assertEqual(api.handle(req)[0], 400)
        run.assert_not_called()

    def test_post(self, run):
        self.assertEqual(api.handle(Request("POST", "/regza/v1/power/on"))[0], 400)
        req = post()
        req.headers["Idempotency-Key"] = "other"
        self.assertEqual(api.handle(req)[0], 400)
        run.return_value = response(outcome="verified", hidden="sensitive")
        self.assertEqual(api.handle(post()), (200, {"outcome": "verified"}))
        self.assertEqual(api.handle(post())[0], 409)
        run.assert_called_once()
        self.assertEqual(run.call_args.args[0], ["power", "on"])
        self.assertNotIn("shell", run.call_args.kwargs)

    def test_numeric_and_enumerated_arguments(self, run):
        for path in ("key/select", "input/hdmi2", "mute/off", "power/on", "volume/0", "volume/100"):
            self.assertEqual(api._command("POST", "/regza/v1/" + path), path.split("/"))

    def test_allowlist(self, run):
        sample = dict(outcome="ok", power=True, volume=6, mute=False, input="tv", inputs=["hdmi1", "tv"])
        run.return_value = response(**sample, name="sensitive")
        self.assertEqual(api.handle(Request()), (200, sample))
        for changed in ({"volume": True}, {"mute": 0}, {"inputs": ["private"]}, {"input": "private"}):
            run.return_value = response(**(sample | changed))
            self.assertEqual(api.handle(Request()), (503, {"error": "unavailable"}))

    def test_no_retry_when_timed_out(self, run):
        run.side_effect = subprocess.TimeoutExpired("example", 1)
        self.assertEqual(api.handle(post("key/up")), (202, {"outcome": "unknown"}))
        self.assertEqual(api.handle(post("key/up"))[0], 409)
        run.assert_called_once()

    def test_error_filter(self, run):
        run.return_value = response(1, outcome="error", error="not_paired")
        self.assertEqual(api.handle(Request()), (409, {"error": "not_paired"}))
        run.return_value = response(1, outcome="error", error="private")
        self.assertEqual(api.handle(Request()), (503, {"error": "unavailable"}))
        run.return_value = response(2, outcome="unknown")
        self.assertEqual(api.handle(post()), (202, {"outcome": "unknown"}))


class LauncherTest(unittest.TestCase):
    @patch("regza_api.subprocess.run")
    def test_pipe_is_private_and_ephemeral(self, run):
        from pathlib import Path
        import stat

        def simulate(command, **kwargs):
            self.assertNotIn("shell", kwargs)
            self.assertEqual(command[:3], ["/usr/bin/open", "-gnW", "--stdout"])
            self.assertEqual(command[4:], [str(api.APP), "--args", "input", "hdmi2"])
            pipe = Path(command[3])
            self.assertTrue(pipe.is_fifo())
            self.assertEqual(stat.S_IMODE(pipe.stat().st_mode), 0o600)
            pipe.write_bytes(b'0\n{"outcome":"verified"}\n')

        run.side_effect = simulate
        self.assertEqual(api._run(["input", "hdmi2"]), (200, {"outcome": "verified"}))
        self.assertFalse(Path(run.call_args.args[0][3]).exists())

    @patch("regza_api.subprocess.run")
    def test_no_output_never_confirms_operation(self, run):
        api.RECENT.clear()
        self.assertEqual(api.handle(post()), (202, {"outcome": "unknown"}))
        run.assert_called_once()
