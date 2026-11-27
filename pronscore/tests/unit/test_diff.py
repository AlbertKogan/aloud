from pronscore.diff import align
from pronscore.g2p import ExpectedPhoneme


def expected(spec: str) -> list[ExpectedPhoneme]:
    """'ʒ (ə) | v u' -> phonemes with word indexes and optional flags."""
    return [
        ExpectedPhoneme(s.strip("()"), word, s.startswith("("))
        for word, group in enumerate(spec.split("|"))
        for s in group.split()
    ]


def test_identical_sequences_all_match():
    result = align(expected("k a f e"), "k a f e".split())
    assert result.kinds == ["match"] * 4
    assert result.heard == ["k", "a", "f", "e"]
    assert result.extra == {}


def test_substitution_reports_what_was_heard():
    result = align(expected("ʁ u"), ["r", "u"])
    assert result.kinds == ["sub", "match"]
    assert result.heard == ["r", "u"]


def test_deletion_has_no_heard_symbol():
    result = align(expected("k a f e"), "k a e".split())
    assert result.kinds == ["match", "match", "del", "match"]
    assert result.heard[2] is None


def test_insertion_goes_to_the_preceding_word():
    result = align(expected("l a | m ɛ"), "l a s m ɛ".split())
    assert result.kinds == ["match"] * 4
    assert result.extra == {0: ["s"]}


def test_leading_insertion_goes_to_the_first_word():
    assert align(expected("l a"), "ə l a".split()).extra == {0: ["ə"]}


def test_deleting_an_optional_phoneme_costs_nothing():
    result = align(expected("ʒ (ə) | v u"), "ʒ v u".split())
    assert result.kinds == ["match", "del", "match", "match"]
    assert result.extra == {}
    assert [op.kind for op in result.ops] == ["match", "del", "match", "match"]


def test_optional_deletion_beats_a_costlier_alignment():
    # Deleting the optional (z) is free, so the rest still lines up.
    result = align(expected("(z) a b"), ["a", "b"])
    assert result.kinds == ["del", "match", "match"]


def test_optional_phoneme_that_is_said_matches():
    assert align(expected("ʒ (ə)"), ["ʒ", "ə"]).kinds == ["match", "match"]


def test_nothing_heard():
    result = align(expected("a (ə) b"), [])
    assert result.kinds == ["del"] * 3
    assert result.heard == [None] * 3


def test_composed_and_decomposed_forms_match():
    assert align(expected("ã"), ["ã"]).kinds == ["match"]
