import json
import unicodedata
from pathlib import Path

import pytest
from conftest import PHRASES

from pronscore import config, g2p
from pronscore.acoustic import load_vocab

SNAPSHOT = Path(__file__).parents[1] / "fixtures" / "g2p_snapshot.json"


def render(phrase: g2p.Phrase) -> list[list[str]]:
    return [
        [
            word,
            " ".join(
                f"({p.symbol})" if p.optional else p.symbol
                for p in phrase.phonemes
                if p.word_index == index
            ),
        ]
        for index, word in enumerate(phrase.words)
    ]


def all_items():
    yield from ((p["text"], p.get("ipa")) for p in PHRASES["phrases"])
    yield from ((pair[k]["text"], pair[k]["ipa"]) for pair in PHRASES["minimal_pairs"] for k in "ab")


def test_phrase_set_has_the_required_shape():
    assert len(PHRASES["phrases"]) == 20
    assert len(PHRASES["minimal_pairs"]) == 9
    for item in PHRASES["phrases"]:
        assert 3 <= len(g2p.text_words(item["text"])) <= 10, item["text"]


def test_whole_phrase_output_matches_snapshot():
    actual = {p["id"]: render(g2p.phonemize_phrase(p["text"])) for p in PHRASES["phrases"]}
    assert actual == json.loads(SNAPSHOT.read_text(encoding="utf-8"))


def test_liaison_comes_from_phonemizing_the_whole_phrase():
    phrase = g2p.phonemize_phrase("les amis")
    assert render(phrase) == [["les", "l e z"], ["amis", "a m i"]]


def test_schwa_is_optional_by_default():
    phrase = g2p.phonemize_phrase("Je voudrais un café")
    assert [p.symbol for p in phrase.phonemes if p.optional] == ["ə"]


def test_merged_words_are_joined():
    phrase = g2p.phonemize_phrase("qu'est-ce que c'est ?")
    assert phrase.words == ["qu'est-ce que", "c'est"]
    assert {p.word_index for p in phrase.phonemes} == {0, 1}


def test_split_words_are_regrouped():
    words, groups = g2p._match_words(
        ["25", "euros"], [["v", "ɛ̃"], ["s", "ɛ̃", "k"], ["ø", "ʁ", "o"]]
    )
    assert words == ["25", "euros"]
    assert groups == [["v", "ɛ̃", "s", "ɛ̃", "k"], ["ø", "ʁ", "o"]]


def test_curated_ipa_parses_words_and_optional_phonemes():
    phrase = g2p.phonemize_phrase(
        "Je voudrais un café", "ʒ (ə) | v u d ʁ ɛ | (z) œ̃ | k a f e"
    )
    assert render(phrase) == [
        ["Je", "ʒ (ə)"],
        ["voudrais", "v u d ʁ ɛ"],
        ["un", "(z) œ̃"],
        ["café", "k a f e"],
    ]


def test_curated_ipa_is_used_as_is_after_normalization():
    phrase = g2p.phonemize_phrase("je gare", "ʒ ə | ˈɡ aː ʁ")
    assert [(p.symbol, p.optional) for p in phrase.phonemes] == [
        ("ʒ", False), ("ə", False), ("ɡ", False), ("a", False), ("ʁ", False)
    ]


def test_symbol_map_is_applied():
    assert [p.symbol for p in g2p.expected_phonemes("gui", "g ɥ i")] == ["ɡ", "y", "i"]


def test_unknown_symbol_is_named_not_dropped():
    with pytest.raises(g2p.UnknownSymbolError, match="'☃'"):
        g2p.phonemize_phrase("roue", "ʁ ☃")


@pytest.mark.parametrize(
    ("text", "ipa"),
    [("roue rue", "ʁ u"), ("roue", "ʁ (u"), ("roue", "(ʁ) (u)"), ("?!", None)],
)
def test_bad_input_raises(text, ipa):
    with pytest.raises(g2p.G2PError):
        g2p.phonemize_phrase(text, ipa)


def test_every_expected_phoneme_is_in_the_checked_in_vocabulary():
    listed = (config.DATA_DIR / "model_vocab.txt").read_text(encoding="utf-8").splitlines()
    vocab = {unicodedata.normalize("NFC", t) for t in listed}
    for text, ipa in all_items():
        for phoneme in g2p.expected_phonemes(text, ipa):
            assert unicodedata.normalize("NFC", phoneme.symbol) in vocab, (text, phoneme)


def test_checked_in_vocabulary_matches_the_model():
    listed = (config.DATA_DIR / "model_vocab.txt").read_text(encoding="utf-8").splitlines()
    assert listed == list(load_vocab())


def test_minimal_pairs_differ_in_exactly_one_required_phoneme():
    for pair in PHRASES["minimal_pairs"]:
        a, b = (g2p.expected_phonemes(pair[k]["text"], pair[k]["ipa"]) for k in "ab")
        assert len(a) == len(b)
        differing = [(x, y) for x, y in zip(a, b) if x.symbol != y.symbol]
        # rose/rosse also differ in the final consonant.
        assert len(differing) == (2 if pair["a"]["text"] == "rose" else 1), pair
