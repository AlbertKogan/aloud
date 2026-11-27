import shutil
import subprocess

import numpy as np
import pytest
import soundfile as sf

from pronscore import audio, config

RATE = config.SAMPLE_RATE


def sine(seconds: float, amplitude: float = 0.3, rate: int = RATE) -> np.ndarray:
    t = np.arange(int(seconds * rate)) / rate
    return (amplitude * np.sin(2 * np.pi * 220 * t)).astype(np.float32)


@pytest.mark.parametrize(
    ("samples", "code"),
    [
        (np.zeros(2 * RATE, dtype=np.float32), "too_quiet"),
        (sine(0.1), "too_short"),
        (np.empty(0, dtype=np.float32), "too_short"),
        (sine(16), "too_long"),
        (sine(1, amplitude=0.002), "too_quiet"),
        (np.clip(sine(1, amplitude=3.0), -1, 1), "clipped"),
    ],
    ids=["silence", "short", "empty", "long", "quiet", "clipped"],
)
def test_gates(samples, code):
    assert audio.prepare(samples, RATE).error == code


def test_silence_is_trimmed_padded_and_normalized():
    silence = np.zeros(RATE, dtype=np.float32)
    result = audio.prepare(np.concatenate([silence, sine(1), silence]), RATE)
    assert result.error is None
    # librosa trims in whole frames (128 ms window), so edges are approximate.
    assert result.duration == pytest.approx(1.2, abs=0.15)
    assert result.offset == pytest.approx(0.9, abs=0.1)
    assert np.max(np.abs(result.samples)) == pytest.approx(10 ** (-1 / 20), abs=1e-4)


def test_padding_is_added_even_without_surrounding_audio():
    result = audio.prepare(sine(1), RATE)
    pad = int(config.PAD_SECONDS * RATE)
    assert len(result.samples) == RATE + 2 * pad
    assert not result.samples[:pad].any() and not result.samples[-pad:].any()
    assert result.offset == pytest.approx(-config.PAD_SECONDS)


def test_decode_resamples_and_downmixes(tmp_path):
    path = tmp_path / "stereo.wav"
    sf.write(path, np.stack([sine(1, rate=44100)] * 2, axis=1), 44100)
    result = audio.load(path)
    assert result.error is None and result.samples.ndim == 1
    assert result.duration == pytest.approx(1.2, abs=0.05)


@pytest.mark.skipif(shutil.which("ffmpeg") is None, reason="needs ffmpeg")
@pytest.mark.parametrize("suffix", ["m4a", "mp3", "webm"])
def test_compressed_formats_decode(tmp_path, suffix):
    wav, encoded = tmp_path / "in.wav", tmp_path / f"-odd name.{suffix}"
    sf.write(wav, sine(1), RATE)
    subprocess.run(["ffmpeg", "-v", "error", "-i", str(wav), str(encoded)], check=True)
    result = audio.load(encoded)
    assert result.error is None
    assert result.duration == pytest.approx(1.2, abs=0.15)


@pytest.mark.parametrize("content", [None, b"not audio"])
def test_undecodable_input_raises(tmp_path, content):
    path = tmp_path / "broken.m4a"
    if content:
        path.write_bytes(content)
    with pytest.raises(audio.AudioDecodeError):
        audio.load(path)
