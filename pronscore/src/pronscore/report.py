"""Stage 10: run stages 3-7 on one recording and aggregate the scores."""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass

import numpy as np

from . import acoustic as acoustic_stage
from . import config, decode, diff, gop, verdict
from .align.ctc_viterbi import Alignment, AlignmentError, forced_align
from .audio import PreparedAudio
from .g2p import Phrase
from .schema import PhonemeReport, Warn, WordReport


@dataclass(frozen=True)
class Analysis:
    """Stages 3-7 for one recording against one expected phrase."""

    acoustic: acoustic_stage.Acoustic
    decoded: list[decode.DecodedPhoneme]
    alignment: Alignment | None  # None when the audio is too short for the text
    posteriors: gop.Posteriors
    words: list[WordReport]
    accuracy: int
    completeness: int
    warnings: list[Warn]


def segments(alignment: Alignment, frame_seconds: float) -> list[tuple[float, float]]:
    """(start, end) per phoneme, relative to the prepared audio.

    CTC only spikes briefly on each phoneme, so a phoneme lasts from its first
    aligned frame to the next phoneme's first frame.
    """
    starts = [int(f[0]) for f in alignment.frames]
    ends = [*starts[1:], int(alignment.frames[-1][-1]) + 1]
    return [(a * frame_seconds, b * frame_seconds) for a, b in zip(starts, ends)]


def mean_score(scores: Sequence[int]) -> int | None:
    return int(round(float(np.mean(scores)))) if scores else None


def completeness(optional: Sequence[bool], kinds: Sequence[str]) -> int:
    """Share of non-optional expected phonemes that were not deleted."""
    required = [kind != "del" for is_optional, kind in zip(optional, kinds) if not is_optional]
    return int(round(100 * sum(required) / len(required)))


def analyze(audio: PreparedAudio, phrase: Phrase) -> Analysis:
    return analyze_acoustic(acoustic_stage.run(audio.samples), phrase, audio.offset)


def analyze_acoustic(
    acoustic: acoustic_stage.Acoustic, phrase: Phrase, offset: float = 0.0
) -> Analysis:
    expected = phrase.phonemes
    decoded = decode.greedy(acoustic)
    compared = diff.align(expected, [d.symbol for d in decoded])
    posteriors = gop.phoneme_posteriors(acoustic)
    token_ids = {token: i for i, token in enumerate(acoustic.vocab)}
    targets = [token_ids[p.symbol] for p in expected]

    warnings: list[Warn] = []
    try:
        alignment = forced_align(acoustic.log_probs, targets, acoustic.blank)
    except AlignmentError as error:
        alignment = None
        warnings.append(Warn(code="text_mismatch", detail=f"audio is too short for the text: {error}"))
    else:
        gap = gop.mismatch_gap(acoustic.log_probs, alignment.log_likelihood)
        if gap > config.TEXT_MISMATCH_GAP:
            warnings.append(
                Warn(
                    code="text_mismatch",
                    detail=f"expected text fits the audio poorly (gap {gap:.2f} per frame, "
                    f"limit {config.TEXT_MISMATCH_GAP:.2f})",
                )
            )
    times = segments(alignment, acoustic.frame_seconds) if alignment else None

    phonemes: list[PhonemeReport] = []
    for index, item in enumerate(expected):
        if alignment:
            scored = gop.score_phoneme(
                posteriors, acoustic.vocab, targets[index], alignment.frames[index]
            )
            score, lpr, competitor = scored.score, round(scored.lpr, 3), scored.best_competitor
            relative = scored.relative
            start, end = (round(max(0.0, t + offset), 3) for t in times[index])
        else:
            score, lpr, competitor, start, end = 0, None, None, None, None
            relative = None
        status = verdict.phoneme_status(score, compared.kinds[index], item.optional)
        phonemes.append(
            PhonemeReport(
                expected=item.symbol,
                heard=compared.heard[index],
                status=status,
                score=score,
                best_competitor=competitor,
                lpr=lpr,
                optional=item.optional,
                start=start,
                end=end,
                relative=relative,
            )
        )

    words = []
    for word_index, text in enumerate(phrase.words):
        own = [p for p, e in zip(phonemes, expected) if e.word_index == word_index]
        starts = [p.start for p in own if p.start is not None]
        ends = [p.end for p in own if p.end is not None]
        words.append(
            WordReport(
                text=text,
                score=mean_score([p.score for p in own if p.status != "skipped"]),
                start=min(starts, default=None),
                end=max(ends, default=None),
                extra=compared.extra.get(word_index, []),
                phonemes=own,
            )
        )

    accuracy = mean_score([p.score for p in phonemes if p.status != "skipped"])
    return Analysis(
        acoustic=acoustic,
        decoded=decoded,
        alignment=alignment,
        posteriors=posteriors,
        words=words,
        accuracy=accuracy if accuracy is not None else 0,
        completeness=completeness([p.optional for p in expected], compared.kinds),
        warnings=warnings,
    )
