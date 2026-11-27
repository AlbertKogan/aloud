"""Report models (the output contract). Times are seconds, scores 0-100 integers.

A field that cannot be computed is null, never omitted. Times refer to the
original recording, before silence trimming.
"""

from __future__ import annotations

from typing import Literal

from pydantic import BaseModel, ConfigDict

Status = Literal["ok", "too_short", "too_long", "too_quiet", "clipped"]
PhonemeStatus = Literal["correct", "close", "wrong", "skipped"]
WarningCode = Literal["text_mismatch", "reference_mismatch"]


class _Model(BaseModel):
    model_config = ConfigDict(extra="forbid", frozen=True)


class Warn(_Model):
    code: WarningCode
    detail: str


class PhonemeReport(_Model):
    expected: str
    heard: str | None
    status: PhonemeStatus
    score: int | None
    best_competitor: str | None
    lpr: float | None
    optional: bool
    start: float | None
    end: float | None
    relative: int | None  # closeness to the model's favourite sound, 100 when it was it


class WordReport(_Model):
    text: str
    score: int | None
    start: float | None
    end: float | None
    extra: list[str]
    phonemes: list[PhonemeReport]


class Report(_Model):
    version: Literal["1"] = "1"
    text: str
    status: Status
    overall: int | None = None
    accuracy: int | None = None
    completeness: int | None = None
    intonation: int | None = None
    rhythm: int | None = None
    warnings: list[Warn] = []
    words: list[WordReport] = []

    def to_json(self) -> str:
        return self.model_dump_json(indent=2)
