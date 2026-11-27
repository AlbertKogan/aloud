"""Stage 4: free phoneme recognition (greedy CTC), blind to the expected text."""

from __future__ import annotations

from dataclasses import dataclass

import numpy as np

from .acoustic import Acoustic
from .g2p import normalize_symbol


@dataclass(frozen=True)
class DecodedPhoneme:
    symbol: str  # normalized like the expected symbols
    start_frame: int
    end_frame: int  # exclusive


def greedy(acoustic: Acoustic) -> list[DecodedPhoneme]:
    """Argmax per frame, collapse repeats, drop blanks."""
    best = np.argmax(acoustic.log_probs, axis=1)
    decoded = []
    start = 0
    for t in range(1, len(best) + 1):
        if t < len(best) and best[t] == best[start]:
            continue
        if best[start] != acoustic.blank:
            raw = acoustic.vocab[best[start]]
            decoded.append(DecodedPhoneme(normalize_symbol(raw) or raw, start, t))
        start = t
    return decoded
