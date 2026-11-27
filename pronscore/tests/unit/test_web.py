"""The local test server. Silent audio stops at the quality gate, so no model runs."""

import io
import json
import threading
import urllib.error
import urllib.request

import numpy as np
import pytest
import soundfile as sf

from pronscore import web


@pytest.fixture
def base(tmp_path):
    (tmp_path / "index.html").write_text("<p>app</p>")
    server = web.make_server(tmp_path, 0)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    yield f"http://127.0.0.1:{server.server_port}"
    server.shutdown()
    server.server_close()


def silent_wav() -> bytes:
    buffer = io.BytesIO()
    sf.write(buffer, np.zeros(16000, dtype=np.float32), 16000, format="WAV")
    return buffer.getvalue()


def call(url, data=None, content_type="audio/wav"):
    headers = {"Content-Type": content_type} if data is not None else {}
    request = urllib.request.Request(url, data=data, headers=headers)
    try:
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, response.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()


def test_serves_the_app_and_health(base):
    assert call(base + "/index.html") == (200, b"<p>app</p>")
    assert json.loads(call(base + "/api/health")[1]) == {"scoring": True}


def test_scores_a_recording(base):
    status, body = call(base + "/api/score?text=un%20caf%C3%A9", silent_wav())
    assert status == 200
    assert json.loads(body)["status"] == "too_quiet"


@pytest.mark.parametrize(
    ("path", "data", "content_type", "status"),
    [
        ("/api/score", b"x", "audio/wav", 400),  # no text
        ("/api/score?text=un", b"x", "text/plain", 415),
        ("/api/score?text=un", b"", "audio/wav", 413),
        ("/api/score?text=un", b"not audio", "audio/webm", 422),
        ("/api/other", b"x", "audio/wav", 404),
    ],
)
def test_bad_requests(base, path, data, content_type, status):
    code, body = call(base + path, data, content_type)
    assert code == status
    assert json.loads(body)["error"]


def test_reference_comes_only_from_the_content_file(tmp_path):
    (tmp_path / "audio").mkdir()
    (tmp_path / "audio" / "a.mp3").write_bytes(b"x")
    (tmp_path / "content.json").write_text(json.dumps({"audio": {"un café": "a.mp3"}}))
    handler = web.Handler.__new__(web.Handler)
    handler.app_dir = tmp_path
    assert handler._reference("un café") == tmp_path / "audio" / "a.mp3"
    assert handler._reference("../../etc/passwd") is None


def test_sends_what_browser_scoring_needs(base):
    with urllib.request.urlopen(base + "/index.html", timeout=30) as response:
        assert response.headers["Cross-Origin-Opener-Policy"] == "same-origin"
        assert response.headers["Cross-Origin-Embedder-Policy"] == "require-corp"


def test_only_the_model_is_served_from_outside_the_app(tmp_path):
    handler = web.Handler.__new__(web.Handler)
    handler.app_dir = handler.directory = tmp_path / "app"
    model = tmp_path / "models" / "model_int8.onnx"
    assert handler.translate_path(web.MODEL_ROUTE + "?sha256=x") == str(model)
    for path in ("/models/vocab.json", "/models/../models/vocab.json", "/../models/vocab.json"):
        assert not handler.translate_path(path).startswith(str(tmp_path / "models"))


def test_missing_app_folder_is_rejected(tmp_path):
    with pytest.raises(FileNotFoundError):
        web.make_server(tmp_path / "nowhere", 0)
