"""CLI and API paths that stop before the model is needed."""

import json

import numpy as np
import soundfile as sf
from typer.testing import CliRunner

from pronscore import score
from pronscore.cli import app

runner = CliRunner()


def silent_wav(tmp_path):
    path = tmp_path / "silent.wav"
    sf.write(path, np.zeros(16000, dtype=np.float32), 16000)
    return path


def test_gate_error_report_has_null_scores_and_every_field(tmp_path):
    data = json.loads(score("un café", silent_wav(tmp_path)).to_json())
    assert data["status"] == "too_quiet"
    assert data["version"] == "1"
    for field in ("overall", "accuracy", "completeness", "intonation", "rhythm"):
        assert field in data and data[field] is None
    assert data["words"] == [] and data["warnings"] == []


def test_score_writes_the_report(tmp_path):
    out = tmp_path / "out" / "report.json"
    result = runner.invoke(
        app,
        ["score", "--text", "un café", "--user", str(silent_wav(tmp_path)), "--out", str(out)],
    )
    assert result.exit_code == 0
    assert json.loads(out.read_text())["status"] == "too_quiet"


def test_phonemes_command():
    result = runner.invoke(app, ["phonemes", "--text", "les amis"])
    assert result.exit_code == 0
    assert json.loads(result.stdout) == [
        {"word": "les", "phonemes": "l e z"},
        {"word": "amis", "phonemes": "a m i"},
    ]


def test_errors_exit_2_with_a_message(tmp_path):
    result = runner.invoke(app, ["score", "--text", "un café", "--user", str(tmp_path / "no.wav")])
    assert result.exit_code == 2
    assert "not found" in result.stderr


def test_batch_continues_after_a_failure(tmp_path):
    silent_wav(tmp_path)
    manifest = tmp_path / "attempts.json"
    manifest.write_text(
        json.dumps(
            [
                {"id": "ok", "text": "un café", "user": "silent.wav"},
                {"id": "missing", "text": "un café", "user": "nope.wav"},
            ]
        )
    )
    result = runner.invoke(
        app, ["batch", "--manifest", str(manifest), "--out", str(tmp_path / "results")]
    )
    assert result.exit_code == 1
    assert sorted(p.name for p in (tmp_path / "results").iterdir()) == ["ok.json"]
    assert "missing" in json.loads(result.stdout)["failed"]


def test_batch_rejects_ids_that_escape_the_output_directory(tmp_path):
    manifest = tmp_path / "attempts.json"
    manifest.write_text(json.dumps([{"id": "../evil", "text": "a", "user": "x.wav"}]))
    result = runner.invoke(
        app, ["batch", "--manifest", str(manifest), "--out", str(tmp_path / "results")]
    )
    assert result.exit_code == 2
    assert not (tmp_path / "evil.json").exists()
