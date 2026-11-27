import pytest

from pronscore.word_timings import chunks, linked_runs, punctuation_stops, word_times


def phones(*words: str) -> list[list[str]]:
    return [word.split() for word in words]


def test_no_liaison_gives_no_runs():
    assert linked_runs("tu le", phones("t u", "l e")) == []


def test_one_liaison_links_two_words():
    words = phones("ʒ ə", "v u z", "e", "k ɔ̃ p ʁ i")
    assert linked_runs("ʒə vuz‿e kɔ̃pʁi", words) == [(1, 2)]


def test_consecutive_liaisons_form_one_run():
    words = phones("ʒ ə", "ɛ t", "œ̃ n", "o t ʁ")
    assert linked_runs("ʒə ɛt‿ɛ̃n‿otʁ", words) == [(1, 3)]


def test_separate_liaisons_stay_separate():
    words = phones("l e s ɑ̃ s j ɛ l", "ɛ t", "ɛ̃ v i z i b l", "p u ʁ", "l e z", "j ø")
    ipa = "lesɑ̃sjɛl ɛt‿ɛ̃vizibl puʁ lez‿jø"
    assert linked_runs(ipa, words) == [(1, 2), (4, 5)]


def test_liaison_consonant_missing_from_expected_sounds_still_links():
    words = phones("k œ̃", "s ɑ̃", "ɛ̃ p y ʁ")
    assert linked_runs("kɛ̃ sɑ̃k‿ɛ̃pyʁ", words) == [(1, 2)]


def test_liaison_inside_one_written_word_links_nothing():
    words = phones("o", "ʃ ɑ̃ e l i z e")
    assert linked_runs("o ʃɑ̃z‿elize", words) == []


def test_prosody_marks_are_ignored():
    words = phones("s a", "ɔ̃ n", "ɛ t")
    assert linked_runs("sa ↗ ‖ ɔ̃n‿ɛt ↘", words) == [(1, 2)]


def spans(*times: tuple[float, float]) -> list[tuple[float, float]]:
    return list(times)


def labels(result: list[dict]) -> list[str]:
    return [chunk["label"] for chunk in result]


def test_grammatical_words_join_the_next_word():
    words = ["Tous", "les", "garçons", "et", "les", "filles"]
    times = spans((0, 1), (1, 2), (2, 3), (3, 4), (4, 5), (5, 6))
    result = chunks(words, [], times, [False] * 6)
    assert labels(result) == ["Tous les garçons", "et les filles"]
    assert result[1] == {"first": 3, "last": 5, "label": "et les filles", "start": 3, "end": 6}


def test_linked_words_stay_together_and_are_marked():
    words = ["gamins", "oubliés", "égarés"]
    result = chunks(words, [(0, 1)], spans((0, 1), (1, 2), (2, 3)), [False] * 3)
    assert labels(result) == ["gamins ‿ oubliés", "égarés"]


def test_pause_stops_a_grammatical_word_from_joining():
    result = chunks(["Je", "pars"], [], spans((0, 0.4), (0.5, 1)), [False, False])
    assert labels(result) == ["Je", "pars"]


def test_punctuation_stops_a_grammatical_word_from_joining():
    result = chunks(["ça", "scribe"], [], spans((0, 1), (1, 2)), [True, True])
    assert labels(result) == ["ça", "scribe"]


def test_typographic_apostrophe_is_recognised():
    result = chunks(["C’est", "bon"], [], spans((0, 1), (1, 2)), [False, False])
    assert labels(result) == ["C’est bon"]


def test_punctuation_stops_follow_words_including_spaced_marks():
    assert punctuation_stops("Ça va ? Oui, ça.", ["Ça", "va", "Oui", "ça"]) == [
        False, True, True, True,
    ]


def test_punctuation_stops_handle_words_merged_into_one():
    assert punctuation_stops("Il y a, là", ["Il y", "a", "là"]) == [False, True, False]


def test_word_times_joins_the_aligner_pieces_of_a_word():
    aligned = [[0.1, 0.2, "l'"], [0.2, 0.8, "essentiel"], [0.9, 1.0, "est"]]
    assert word_times(["L'essentiel", "est"], aligned) == [(0.1, 0.8), (0.9, 1.0)]


@pytest.mark.parametrize(
    "aligned",
    [
        [[0.1, 0.2, "<unk>"]],
        [[0.1, 0.2, "ouiest"]],
        [[0.1, 0.2, "oui"]],
    ],
)
def test_word_times_rejects_pieces_that_do_not_match_the_words(aligned):
    assert word_times(["oui", "est"], aligned) is None
