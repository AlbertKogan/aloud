"""Shared fixtures. TTS audio comes from the macOS French voice and is cached."""

from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
from pathlib import Path

import pytest

from pronscore import config

VOICE = "Thomas"
GENERATED = Path(__file__).parent / "fixtures" / "generated"
PHRASES = json.loads((config.DATA_DIR / "phrases.json").read_text(encoding="utf-8"))


@pytest.fixture(scope="session")
def tts():
    """tts(text) -> path to a wav of the French voice saying it."""
    if shutil.which("say") is None or shutil.which("ffmpeg") is None:
        pytest.skip("needs the macOS `say` command and ffmpeg")
    GENERATED.mkdir(parents=True, exist_ok=True)

    def make(text: str) -> Path:
        name = hashlib.sha1(f"{VOICE}|{text}".encode()).hexdigest()[:16]
        wav = GENERATED / f"{name}.wav"
        if not wav.exists():
            aiff = wav.with_suffix(".aiff")
            subprocess.run(["say", "-v", VOICE, "-o", str(aiff), "--", text], check=True)
            subprocess.run(
                ["ffmpeg", "-v", "error", "-y", "-i", str(aiff), str(wav)], check=True
            )
            aiff.unlink()
        return wav

    return make
