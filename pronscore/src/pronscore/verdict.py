"""Stage 7: phoneme verdicts."""

from __future__ import annotations

from . import config
from .diff import OpKind
from .schema import PhonemeStatus


def phoneme_status(score: int, op: OpKind, optional: bool) -> PhonemeStatus:
    if optional and op == "del":
        return "skipped"
    if score < config.WRONG_BELOW_SCORE or op in ("sub", "del"):
        return "wrong"
    if score >= config.CORRECT_MIN_SCORE and op == "match":
        return "correct"
    return "close"
