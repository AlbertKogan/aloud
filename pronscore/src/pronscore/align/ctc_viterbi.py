"""Stage 6, alignment: CTC Viterbi forced alignment in numpy, O(T*S)."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np


class AlignmentError(ValueError):
    """There are too few frames to fit the target sequence."""


@dataclass(frozen=True)
class Alignment:
    frames: list[np.ndarray]  # for each target, the frames labelled with it
    labels: np.ndarray  # (T,) token id on the best path, blanks included
    log_likelihood: float  # of the best path


def forced_align(log_probs: np.ndarray, targets: Sequence[int], blank: int) -> Alignment:
    """Best CTC path that spells exactly `targets`.

    States interleave blanks with targets: blank, t0, blank, t1, ..., blank.
    A frame may stay in its state, advance by one, or skip the blank between two
    different targets.
    """
    frames_total, count = len(log_probs), len(targets)
    if count == 0:
        raise AlignmentError("empty target sequence")
    repeats = sum(a == b for a, b in zip(targets, targets[1:]))
    if frames_total < count + repeats:
        raise AlignmentError(f"{frames_total} frames cannot hold {count} phonemes")

    states = np.full(2 * count + 1, blank, dtype=np.int64)
    states[1::2] = targets
    size = len(states)
    can_skip = np.zeros(size, dtype=bool)
    can_skip[3::2] = states[3::2] != states[1:-2:2]
    emit = log_probs[:, states]

    score = np.full(size, -np.inf)
    score[:2] = emit[0, :2]
    back = np.zeros((frames_total, size), dtype=np.int8)  # states advanced: 0, 1 or 2
    candidates = np.empty((3, size))
    for t in range(1, frames_total):
        candidates.fill(-np.inf)
        candidates[0] = score
        candidates[1, 1:] = score[:-1]
        candidates[2, 2:] = np.where(can_skip[2:], score[:-2], -np.inf)
        step = np.argmax(candidates, axis=0)
        back[t] = step
        score = candidates[step, np.arange(size)] + emit[t]

    state = size - 1 if score[-1] >= score[-2] else size - 2
    total = float(score[state])
    if not np.isfinite(total):
        raise AlignmentError("no valid alignment path")

    path = np.empty(frames_total, dtype=np.int64)
    for t in range(frames_total - 1, -1, -1):
        path[t] = state
        state -= back[t, state]
    frames = [np.flatnonzero(path == 2 * i + 1) for i in range(count)]
    return Alignment(frames, states[path], total)
