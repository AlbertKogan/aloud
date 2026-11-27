"""Stage 8: intonation and rhythm against the reference recording."""

from __future__ import annotations

import unicodedata
from collections.abc import Sequence

import numpy as np
import parselmouth

from . import config

Segments = Sequence[tuple[float, float]]


def is_vowel(symbol: str) -> bool:
    return unicodedata.normalize("NFD", symbol)[0] in config.VOWEL_BASES


def semitones(f0: np.ndarray) -> np.ndarray:
    """Semitones relative to the speaker's median F0; unvoiced (0) becomes NaN."""
    f0 = np.asarray(f0, dtype=np.float64)
    voiced = f0 > 0
    result = np.full(f0.shape, np.nan)
    if voiced.any():
        result[voiced] = 12 * np.log2(f0[voiced] / np.median(f0[voiced]))
    return result


def pitch_track(samples: np.ndarray) -> tuple[np.ndarray, np.ndarray]:
    sound = parselmouth.Sound(samples.astype(np.float64), sampling_frequency=config.SAMPLE_RATE)
    pitch = sound.to_pitch(
        time_step=config.PITCH_TIME_STEP,
        pitch_floor=config.PITCH_FLOOR,
        pitch_ceiling=config.PITCH_CEILING,
    )
    return pitch.xs(), pitch.selected_array["frequency"]


def vowel_contour(
    times: np.ndarray, tones: np.ndarray, spans: Segments, symbols: Sequence[str]
) -> np.ndarray:
    """Median semitone value per vowel, NaN where the vowel has no voiced frames."""
    values = []
    for symbol, (start, end) in zip(symbols, spans):
        if not is_vowel(symbol):
            continue
        inside = tones[(times >= start) & (times < end)]
        inside = inside[~np.isnan(inside)]
        values.append(np.median(inside) if inside.size else np.nan)
    return np.array(values, dtype=np.float64)


def intonation_score(user: np.ndarray, reference: np.ndarray) -> int | None:
    """100 * max(0, Pearson r) over vowels voiced in both recordings."""
    both = ~np.isnan(user) & ~np.isnan(reference)
    if both.sum() < config.MIN_VOICED_VOWELS:
        return None
    a, b = user[both], reference[both]
    if np.ptp(a) == 0 or np.ptp(b) == 0:
        return None  # correlation is undefined for a flat contour
    return int(round(100 * max(0.0, float(np.corrcoef(a, b)[0, 1]))))


def rhythm_score(user: Segments, reference: Segments) -> int | None:
    """Compare each phoneme's share of the total duration."""
    a = np.array([end - start for start, end in user], dtype=np.float64)
    b = np.array([end - start for start, end in reference], dtype=np.float64)
    if len(a) == 0 or a.sum() <= 0 or b.sum() <= 0:
        return None
    distance = np.abs(a / a.sum() - b / b.sum()).sum()
    return int(round(100 * max(0.0, 1 - 0.5 * float(distance))))


def compare(
    user: np.ndarray,
    user_spans: Segments,
    reference: np.ndarray,
    reference_spans: Segments,
    symbols: Sequence[str],
) -> tuple[int | None, int | None]:
    """(intonation, rhythm). Spans are relative to the matching samples."""
    contours = []
    for samples, spans in ((user, user_spans), (reference, reference_spans)):
        times, f0 = pitch_track(samples)
        contours.append(vowel_contour(times, semitones(f0), spans, symbols))
    return intonation_score(*contours), rhythm_score(user_spans, reference_spans)
