"""Local test server: serves the web app and scores recordings made in it.

For testing on this machine only. It has no authentication.
"""

from __future__ import annotations

import json
import tempfile
import threading
import traceback
from functools import partial
from http import HTTPStatus
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import parse_qs, urlsplit

from . import score
from .audio import AudioDecodeError
from .g2p import G2PError

MAX_UPLOAD_BYTES = 10 * 1024 * 1024
MODEL_ROUTE = "/models/model_int8.onnx"
_model_lock = threading.Lock()  # one inference at a time


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, app_dir: Path, **kwargs):
        self.app_dir = app_dir
        super().__init__(*args, directory=str(app_dir), **kwargs)

    def end_headers(self):
        self.send_header("Cache-Control", "no-store")
        # Cross-origin isolation lets browser scoring run the model on several threads.
        self.send_header("Cross-Origin-Opener-Policy", "same-origin")
        self.send_header("Cross-Origin-Embedder-Policy", "require-corp")
        super().end_headers()

    def translate_path(self, path):
        # The one file served from outside the app: the model browser scoring downloads.
        if urlsplit(path).path == MODEL_ROUTE:
            return str(self.app_dir.parent / "models" / "model_int8.onnx")
        return super().translate_path(path)

    def do_GET(self):
        if urlsplit(self.path).path == "/api/health":
            self._json(HTTPStatus.OK, {"scoring": True})
        else:
            super().do_GET()

    def do_POST(self):
        url = urlsplit(self.path)
        if url.path != "/api/score":
            self._error(HTTPStatus.NOT_FOUND, "unknown endpoint")
            return
        # A browser cannot send audio/* to another origin without a preflight,
        # which this server never grants.
        if not self.headers.get("Content-Type", "").startswith("audio/"):
            self._error(HTTPStatus.UNSUPPORTED_MEDIA_TYPE, "send the recording as audio/*")
            return
        try:
            length = int(self.headers.get("Content-Length", ""))
        except ValueError:
            self._error(HTTPStatus.LENGTH_REQUIRED, "Content-Length is required")
            return
        if not 0 < length <= MAX_UPLOAD_BYTES:
            self._error(HTTPStatus.REQUEST_ENTITY_TOO_LARGE, "recording is empty or too large")
            return
        body = self.rfile.read(length)

        text = parse_qs(url.query).get("text", [""])[0].strip()
        if not text:
            self._error(HTTPStatus.BAD_REQUEST, "text is required")
            return
        try:
            with tempfile.TemporaryDirectory() as folder:
                recording = Path(folder) / "recording"
                recording.write_bytes(body)
                with _model_lock:
                    report = score(text, recording, self._reference(text))
        except (AudioDecodeError, G2PError) as error:
            self._error(HTTPStatus.UNPROCESSABLE_ENTITY, str(error))
        except Exception as error:  # report it to the page instead of dropping the socket
            traceback.print_exc()
            self._error(HTTPStatus.INTERNAL_SERVER_ERROR, f"{type(error).__name__}: {error}")
        else:
            self._json(HTTPStatus.OK, report.model_dump())

    def _reference(self, text: str) -> Path | None:
        """The app's own reference clip for this text, if it has one."""
        try:
            content = json.loads((self.app_dir / "content.json").read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None
        name = content.get("audio", {}).get(text)
        if not name:
            return None
        clip = self.app_dir / "audio" / name
        return clip if clip.is_file() else None

    def _error(self, status: HTTPStatus, message: str) -> None:
        self._json(status, {"error": message})

    def _json(self, status: HTTPStatus, value) -> None:
        body = json.dumps(value, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)


def make_server(app_dir: Path, port: int, host: str = "127.0.0.1") -> ThreadingHTTPServer:
    app_dir = Path(app_dir).resolve()
    if not (app_dir / "index.html").is_file():
        raise FileNotFoundError(f"no index.html in {app_dir}")
    return ThreadingHTTPServer((host, port), partial(Handler, app_dir=app_dir))
