"""Stage 1: decode, resample, trim, gate and normalize audio."""

from __future__ import annotations

import shutil
import subprocess
from dataclasses import dataclass
from pathlib import Path

import librosa
import numpy as np
import soundfile as sf

from . import config


class AudioDecodeError(RuntimeError):
    """The file is missing or cannot be decoded."""


@dataclass(frozen=True)
class PreparedAudio:
    samples: np.ndarray  # float32 mono at config.SAMPLE_RATE
    offset: float  # time in the original recording of samples[0], in seconds
    error: str | None = None  # gate error code; samples are unusable if set

    @property
    def duration(self) -> float:
        return len(self.samples) / config.SAMPLE_RATE


def decode(path: str | Path) -> tuple[np.ndarray, int]:
    """Return float32 mono samples and their sample rate."""
    path = Path(path)
    if not path.is_file():
        raise AudioDecodeError(f"audio file not found: {path}")
    try:
        data, rate = sf.read(path, dtype="float32", always_2d=True)
        return data.mean(axis=1), rate
    except sf.LibsndfileError:
        return _decode_ffmpeg(path), config.SAMPLE_RATE


def _decode_ffmpeg(path: Path) -> np.ndarray:
    """m4a, webm and anything else libsndfile cannot read."""
    if shutil.which("ffmpeg") is None:
        raise AudioDecodeError(f"ffmpeg is required to decode {path.name}")
    command = [
        "ffmpeg", "-v", "error", "-nostdin",
        # "file:" stops ffmpeg from reading the path as a URL or option.
        "-i", f"file:{path.resolve()}",
        "-ac", "1", "-ar", str(config.SAMPLE_RATE), "-f", "f32le", "pipe:1",
    ]
    result = subprocess.run(command, capture_output=True)
    if result.returncode != 0:
        message = result.stderr.decode(errors="replace").strip()
        raise AudioDecodeError(f"ffmpeg could not decode {path.name}: {message}")
    return np.frombuffer(result.stdout, dtype=np.float32).copy()


def prepare(samples: np.ndarray, rate: int) -> PreparedAudio:
    """Resample, trim, apply the quality gates and peak-normalize."""
    samples = np.asarray(samples, dtype=np.float32)
    if samples.size == 0:
        return PreparedAudio(samples, 0.0, "too_short")
    # Measured before resampling, which would smear samples away from full scale.
    clipped_fraction = float(np.mean(np.abs(samples) >= config.CLIP_LEVEL))

    if rate != config.SAMPLE_RATE:
        samples = librosa.resample(samples, orig_sr=rate, target_sr=config.SAMPLE_RATE)

    _, (start, end) = librosa.effects.trim(samples, top_db=config.TRIM_TOP_DB)
    trimmed = samples[start:end]
    seconds = len(trimmed) / config.SAMPLE_RATE

    if seconds < config.MIN_SECONDS:
        return PreparedAudio(trimmed, 0.0, "too_short")
    rms = float(np.sqrt(np.mean(np.square(trimmed, dtype=np.float64))))
    if rms < 10 ** (config.MIN_RMS_DBFS / 20):
        return PreparedAudio(trimmed, 0.0, "too_quiet")
    if clipped_fraction > config.MAX_CLIPPED_FRACTION:
        return PreparedAudio(trimmed, 0.0, "clipped")
    if seconds > config.MAX_SECONDS:
        return PreparedAudio(trimmed, 0.0, "too_long")

    # Pad back with the original audio, and with zeros where it runs out.
    pad = int(round(config.PAD_SECONDS * config.SAMPLE_RATE))
    left, right = max(0, start - pad), min(len(samples), end + pad)
    padded = np.pad(samples[left:right], (pad - (start - left), pad - (right - end)))

    peak = float(np.max(np.abs(padded)))
    padded = padded * (10 ** (config.PEAK_DBFS / 20) / peak)
    return PreparedAudio(padded.astype(np.float32), (start - pad) / config.SAMPLE_RATE)


def load(path: str | Path) -> PreparedAudio:
    return prepare(*decode(path))
