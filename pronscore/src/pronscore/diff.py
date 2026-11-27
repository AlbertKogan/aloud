"""Stage 5: Levenshtein alignment of expected and heard phonemes."""

from __future__ import annotations

import unicodedata
from collections.abc import Sequence
from dataclasses import dataclass
from typing import Literal

from .g2p import ExpectedPhoneme

OpKind = Literal["match", "sub", "del", "ins"]


@dataclass(frozen=True)
class Op:
    kind: OpKind
    expected: int | None  # index into the expected list
    heard: int | None  # index into the heard list


@dataclass(frozen=True)
class Diff:
    ops: list[Op]
    kinds: list[OpKind]  # op for each expected phoneme
    heard: list[str | None]  # symbol heard in its place, None if deleted
    extra: dict[int, list[str]]  # word index -> inserted symbols


def _same(a: str, b: str) -> bool:
    return unicodedata.normalize("NFC", a) == unicodedata.normalize("NFC", b)


def align(expected: Sequence[ExpectedPhoneme], heard: Sequence[str]) -> Diff:
    """Costs: 1 for sub, del and ins; deleting an optional phoneme costs 0."""
    n, m = len(expected), len(heard)
    delete = [0 if p.optional else 1 for p in expected]
    cost = [[0] * (m + 1) for _ in range(n + 1)]
    for j in range(1, m + 1):
        cost[0][j] = j
    for i in range(1, n + 1):
        cost[i][0] = cost[i - 1][0] + delete[i - 1]
        for j in range(1, m + 1):
            substitute = 0 if _same(expected[i - 1].symbol, heard[j - 1]) else 1
            cost[i][j] = min(
                cost[i - 1][j - 1] + substitute,
                cost[i - 1][j] + delete[i - 1],
                cost[i][j - 1] + 1,
            )

    # Backtrace. On ties prefer match/sub, then del, then ins.
    ops: list[Op] = []
    i, j = n, m
    while i or j:
        if i and j:
            same = _same(expected[i - 1].symbol, heard[j - 1])
            if cost[i][j] == cost[i - 1][j - 1] + (not same):
                ops.append(Op("match" if same else "sub", i - 1, j - 1))
                i, j = i - 1, j - 1
                continue
        if i and cost[i][j] == cost[i - 1][j] + delete[i - 1]:
            ops.append(Op("del", i - 1, None))
            i -= 1
        else:
            ops.append(Op("ins", None, j - 1))
            j -= 1
    ops.reverse()

    kinds: list[OpKind] = ["del"] * n
    in_place: list[str | None] = [None] * n
    extra: dict[int, list[str]] = {}
    word = expected[0].word_index if n else 0  # leading insertions go to the first word
    for op in ops:
        if op.expected is None:
            extra.setdefault(word, []).append(heard[op.heard])
            continue
        word = expected[op.expected].word_index
        kinds[op.expected] = op.kind
        if op.heard is not None:
            in_place[op.expected] = heard[op.heard]
    return Diff(ops, kinds, in_place, extra)
