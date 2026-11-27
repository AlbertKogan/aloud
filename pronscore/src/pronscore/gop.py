"""Stage 6, scoring: goodness of pronunciation on the aligned frames."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from .acoustic import Acoustic
from .g2p import normalize_symbol


@dataclass(frozen=True)
class PhonemeScore:
    posterior: float
    lpr: float
    best_competitor: str
    score: int
    relative: int  # 100 when the target was the model's favourite on every frame


@dataclass(frozen=True)
class Posteriors:
    log_q: np.ndarray  # (T, P): per-frame softmax over phoneme tokens only
    ids: np.ndarray  # vocabulary id of each column


def phoneme_posteriors(acoustic: Acoustic) -> Posteriors:
    """CTC output is spiky, so renormalize without blank and special tokens."""
    ids = acoustic.phoneme_ids
    logits = acoustic.logits[:, ids]
    shifted = logits - logits.max(axis=1, keepdims=True)
    return Posteriors(shifted - np.log(np.exp(shifted).sum(axis=1, keepdims=True)), ids)


def score_phoneme(
    posteriors: Posteriors, vocab: Sequence[str], target: int, frames: np.ndarray
) -> PhonemeScore:
    """Score the phoneme with vocabulary id `target` over its aligned frames."""
    column = int(np.flatnonzero(posteriors.ids == target)[0])
    log_q = posteriors.log_q[frames]
    others = np.delete(log_q, column, axis=1)
    posterior = float(np.exp(log_q[:, column]).mean())
    lpr = float((log_q[:, column] - others.max(axis=1)).mean())
    closeness = float(np.exp(log_q[:, column] - log_q.max(axis=1)).mean())
    mean_q = np.exp(log_q).mean(axis=0)
    mean_q[column] = -1.0
    raw = vocab[posteriors.ids[int(np.argmax(mean_q))]]
    return PhonemeScore(
        posterior,
        lpr,
        normalize_symbol(raw) or raw,
        int(round(100 * min(posterior, 1.0))),
        int(round(100 * closeness)),
    )


def mismatch_gap(log_probs: np.ndarray, forced_log_likelihood: float) -> float:
    """Per-frame log-likelihood the free decode has over the forced alignment."""
    free = float(log_probs.max(axis=1).sum())
    return (free - forced_log_likelihood) / len(log_probs)
