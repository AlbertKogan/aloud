"""Stages 3-10 on a synthetic model output: no model needed."""

import numpy as np
import pytest

from pronscore import acoustic, gop, reference_check, report, verdict
from pronscore.decode import greedy
from pronscore.g2p import ExpectedPhoneme, Phrase

VOCAB = ["<pad>", "<s>", "</s>", "<unk>", "k", "a", "f", "e", "ə"]


def synthetic(frames: str, strength: float = 12.0) -> acoustic.Acoustic:
    """One frame per token; '_' is blank."""
    tokens = frames.split()
    logits = np.zeros((len(tokens), len(VOCAB)))
    logits[:, 1:4] = 50.0  # specials must be masked out, however likely
    for t, token in enumerate(tokens):
        logits[t, 0 if token == "_" else VOCAB.index(token)] = strength
    return acoustic.from_logits(logits, VOCAB, 0, 0.02)


def phrase(spec: str) -> Phrase:
    groups = spec.split("|")
    return Phrase(
        [f"w{i}" for i in range(len(groups))],
        [
            ExpectedPhoneme(s.strip("()"), i, s.startswith("("))
            for i, g in enumerate(groups)
            for s in g.split()
        ],
    )


def test_special_tokens_are_masked():
    result = synthetic("k _")
    assert np.isneginf(result.log_probs[:, 1:4]).all()
    assert np.exp(result.log_probs).sum(axis=1) == pytest.approx([1, 1])


def test_greedy_decode_collapses_repeats_and_drops_blanks():
    decoded = greedy(synthetic("_ k k _ a a _ a"))
    assert [(d.symbol, d.start_frame, d.end_frame) for d in decoded] == [
        ("k", 1, 3), ("a", 4, 6), ("a", 7, 8)
    ]


def test_posteriors_exclude_blank_and_specials():
    posteriors = gop.phoneme_posteriors(synthetic("_ k"))
    assert posteriors.ids.tolist() == [4, 5, 6, 7, 8]
    assert np.exp(posteriors.log_q).sum(axis=1) == pytest.approx([1, 1])


def test_gop_values():
    result = synthetic("k")
    posteriors = gop.phoneme_posteriors(result)
    good = gop.score_phoneme(posteriors, VOCAB, VOCAB.index("k"), np.array([0]))
    bad = gop.score_phoneme(posteriors, VOCAB, VOCAB.index("a"), np.array([0]))
    assert good.score == 100 and good.lpr == pytest.approx(12.0)
    assert bad.score == 0 and bad.lpr == pytest.approx(-12.0)
    assert bad.best_competitor == "k"


@pytest.mark.parametrize(
    ("score", "op", "optional", "status"),
    [
        (90, "match", False, "correct"),
        (70, "match", False, "correct"),
        (69, "match", False, "close"),
        (40, "match", False, "close"),
        (39, "match", False, "wrong"),
        (99, "sub", False, "wrong"),
        (99, "del", False, "wrong"),
        (99, "del", True, "skipped"),
        (99, "sub", True, "wrong"),
    ],
)
def test_verdicts(score, op, optional, status):
    assert verdict.phoneme_status(score, op, optional) == status


def test_perfect_reading():
    result = report.analyze_acoustic(synthetic("_ k _ a _ f _ e _"), phrase("k a | f e"), 0.5)
    assert (result.accuracy, result.completeness, result.warnings) == (100, 100, [])
    assert [w.score for w in result.words] == [100, 100]
    first = result.words[0].phonemes[0]
    assert (first.start, first.end) == (0.52, 0.56)  # shifted by the trim offset
    assert reference_check.check(result) is None


def test_skipped_optional_phoneme_is_left_out_of_averages():
    result = report.analyze_acoustic(synthetic("_ k _ a _"), phrase("k (ə) a"))
    assert [p.status for p in result.words[0].phonemes] == ["correct", "skipped", "correct"]
    assert (result.accuracy, result.completeness) == (100, 100)


def test_wrong_phoneme():
    result = report.analyze_acoustic(synthetic("_ k _ e _ f _"), phrase("k a f"))
    middle = result.words[0].phonemes[1]
    assert (middle.status, middle.heard, middle.best_competitor) == ("wrong", "e", "e")
    assert result.completeness == 100
    assert "/a/" in reference_check.check(result).detail


def test_completeness_counts_deleted_required_phonemes():
    assert report.completeness([False, False, True, False], ["match", "del", "del", "sub"]) == 67


def test_different_text_raises_text_mismatch():
    result = report.analyze_acoustic(synthetic("_ e _ e _ f _ f _"), phrase("k a"))
    assert [w.code for w in result.warnings] == ["text_mismatch"]
    assert result.accuracy <= 40


def test_audio_too_short_for_the_text():
    result = report.analyze_acoustic(synthetic("k a"), phrase("k a f e"))
    assert result.alignment is None and result.accuracy == 0
    assert [w.code for w in result.warnings] == ["text_mismatch"]
    assert result.words[0].start is None
    assert result.words[0].phonemes[0].lpr is None
