"""Stage 2: expected phonemes, from espeak or from curated IPA."""

from __future__ import annotations

import json
import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache

from . import config


class G2PError(ValueError):
    """The expected phoneme sequence cannot be built."""


class UnknownSymbolError(G2PError):
    def __init__(self, symbol: str, context: str):
        codepoints = " ".join(f"U+{ord(c):04X}" for c in symbol)
        super().__init__(
            f"phoneme {symbol!r} ({codepoints}) in {context!r} is not in the model vocabulary; "
            f"add it to {config.SYMBOL_MAP_PATH.name}"
        )
        self.symbol = symbol


@dataclass(frozen=True)
class ExpectedPhoneme:
    symbol: str
    word_index: int
    optional: bool


@dataclass(frozen=True)
class Phrase:
    words: list[str]
    phonemes: list[ExpectedPhoneme]


def strip_marks(symbol: str) -> str:
    symbol = unicodedata.normalize("NFD", symbol)
    for mark in config.STRIPPED_MARKS:
        symbol = symbol.replace(mark, "")
    return unicodedata.normalize("NFC", symbol)


@lru_cache(maxsize=1)
def symbol_map() -> dict[str, str]:
    raw = json.loads(config.SYMBOL_MAP_PATH.read_text(encoding="utf-8"))["map"]
    return {strip_marks(k): v for k, v in raw.items()}


def normalize_symbol(symbol: str) -> str:
    """Remove marks, then apply symbol_map. Used for expected and heard symbols."""
    stripped = strip_marks(symbol)
    return symbol_map().get(stripped, stripped)


@lru_cache(maxsize=1)
def model_vocab() -> dict[str, str]:
    """NFC form -> exact vocabulary token, read from the model's own tokenizer file.

    The vocabulary holds a few symbols in both composed and decomposed form; the
    one with the lower id (the more frequent) wins.
    """
    from .acoustic import load_vocab

    table: dict[str, str] = {}
    for token in load_vocab():
        table.setdefault(unicodedata.normalize("NFC", token), token)
    return table


def _to_vocab(symbol: str, context: str) -> str:
    token = model_vocab().get(unicodedata.normalize("NFC", symbol))
    if token is None:
        raise UnknownSymbolError(symbol, context)
    return token


def _espeak(texts: list[str]) -> list[str]:
    config.configure_espeak()
    from phonemizer import phonemize
    from phonemizer.separator import Separator

    return phonemize(
        texts,
        language=config.LANGUAGE,
        backend="espeak",
        separator=Separator(phone=" ", word=" | "),
        strip=True,
        with_stress=False,
        language_switch="remove-flags",
    )


def text_words(text: str) -> list[str]:
    """Written words, without punctuation-only tokens or edge punctuation."""
    words = (re.sub(r"^[^\w]+|[^\w]+$", "", token) for token in text.split())
    return [w for w in words if w]


def _split_groups(ipa: str) -> list[list[str]]:
    groups = (group.split() for group in ipa.split("|"))
    return [g for g in groups if g]


def _edit_distance(a: list[str], b: list[str]) -> int:
    row = list(range(len(b) + 1))
    for i, x in enumerate(a, 1):
        previous, row[0] = row[0], i
        for j, y in enumerate(b, 1):
            previous, row[j] = row[j], min(row[j] + 1, row[j - 1] + 1, previous + (x != y))
    return row[-1]


def _partition(short: list[list[str]], long: list[list[str]]) -> list[int]:
    """Split `long` into len(short) consecutive non-empty runs that best match `short`.

    Returns the end index (exclusive) of each run.
    """
    n, m = len(short), len(long)
    best: list[dict[int, tuple[int, int]]] = [{0: (0, 0)}]
    for i in range(1, n + 1):
        row: dict[int, tuple[int, int]] = {}
        for j in range(i, m - (n - i) + 1):
            options = []
            for k, (cost, _) in best[i - 1].items():
                if k < j:
                    run = [s for group in long[k:j] for s in group]
                    options.append((cost + _edit_distance(short[i - 1], run), k))
            row[j] = min(options)
        best.append(row)
    ends, j = [], m
    for i in range(n, 0, -1):
        ends.append(j)
        j = best[i][j][1]
    return ends[::-1]


def _match_words(words: list[str], groups: list[list[str]]) -> tuple[list[str], list[list[str]]]:
    """Pair written words with espeak's groups, which can merge or split words."""
    if len(words) == len(groups):
        return words, groups
    alone = [[s for g in _split_groups(out) for s in g] for out in _espeak(words)]
    if len(groups) > len(words):  # one written word became several groups (e.g. numbers)
        ends = _partition(alone, groups)
        starts = [0, *ends[:-1]]
        return words, [[s for g in groups[a:b] for s in g] for a, b in zip(starts, ends)]
    ends = _partition(groups, alone)  # espeak merged written words
    starts = [0, *ends[:-1]]
    return [" ".join(words[a:b]) for a, b in zip(starts, ends)], groups


def _auto(text: str, words: list[str]) -> Phrase:
    # The whole phrase in one call, so espeak applies liaison and elision.
    groups = _split_groups(_espeak([text])[0])
    if not groups:
        raise G2PError(f"espeak produced no phonemes for {text!r}")
    words, groups = _match_words(words, groups)
    phonemes = []
    for index, group in enumerate(groups):
        for raw in group:
            symbol = normalize_symbol(raw)
            if not symbol:
                continue
            token = _to_vocab(symbol, words[index])
            optional = symbol in config.DEFAULT_OPTIONAL_SYMBOLS
            phonemes.append(ExpectedPhoneme(token, index, optional))
    return Phrase(words, phonemes)


def _curated(ipa: str, words: list[str]) -> Phrase:
    """`ʒ (ə) | v u d ʁ ɛ`: words split by |, phonemes by spaces, (optional)."""
    groups = _split_groups(ipa)
    if len(groups) != len(words):
        raise G2PError(
            f"curated IPA has {len(groups)} words but the text has {len(words)}: {words}"
        )
    phonemes = []
    for index, group in enumerate(groups):
        for raw in group:
            optional = raw.startswith("(") and raw.endswith(")")
            body = raw[1:-1] if optional else raw
            if "(" in body or ")" in body:
                raise G2PError(f"unbalanced parentheses in curated IPA: {raw!r}")
            symbol = normalize_symbol(body)
            if not symbol:
                raise G2PError(f"empty phoneme in curated IPA: {raw!r}")
            phonemes.append(ExpectedPhoneme(_to_vocab(symbol, words[index]), index, optional))
    return Phrase(words, phonemes)


def phonemize_phrase(text: str, ipa: str | None = None) -> Phrase:
    words = text_words(text)
    if not words:
        raise G2PError("text contains no words")
    phrase = _auto(text, words) if ipa is None else _curated(ipa, words)
    if all(p.optional for p in phrase.phonemes):
        raise G2PError(f"no required phonemes for {text!r}")
    return phrase


def expected_phonemes(text: str, ipa: str | None = None) -> list[ExpectedPhoneme]:
    return phonemize_phrase(text, ipa).phonemes
