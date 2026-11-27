"""Stage 9: is the reference recording a trustworthy example of the phrase?"""

from __future__ import annotations

from . import config
from .report import Analysis
from .schema import Warn


def check(analysis: Analysis) -> Warn | None:
    """Warn if the reference scores poorly against the expected phonemes.

    Usual causes: wrong G2P output, or the TTS mispronounced the phrase.
    """
    weak = [
        f"/{p.expected}/ in {word.text!r} ({p.score})"
        for word in analysis.words
        for p in word.phonemes
        if p.status != "skipped" and p.score < config.REFERENCE_MIN_PHONEME_SCORE
    ]
    if analysis.accuracy >= config.REFERENCE_MIN_ACCURACY and not weak:
        return None
    detail = f"reference accuracy {analysis.accuracy}"
    if weak:
        detail += "; weak phonemes: " + ", ".join(weak)
    return Warn(code="reference_mismatch", detail=detail)
