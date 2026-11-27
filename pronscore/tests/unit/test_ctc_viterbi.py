import itertools

import numpy as np
import pytest

from pronscore.align.ctc_viterbi import AlignmentError, forced_align

BLANK = 0


def matrix(rows) -> np.ndarray:
    return np.log(np.array(rows))


def collapse(path):
    return [k for k, _ in itertools.groupby(path) if k != BLANK]


def brute_force(log_probs, targets):
    frames, vocab = log_probs.shape
    return max(
        (
            (sum(log_probs[t, k] for t, k in enumerate(path)), path)
            for path in itertools.product(range(vocab), repeat=frames)
            if collapse(path) == list(targets)
        )
    )


def test_known_best_path():
    log_probs = matrix(
        [
            [0.8, 0.1, 0.1],  # blank
            [0.1, 0.8, 0.1],  # 1
            [0.1, 0.8, 0.1],  # 1
            [0.8, 0.1, 0.1],  # blank
            [0.1, 0.1, 0.8],  # 2
            [0.8, 0.1, 0.1],  # blank
        ]
    )
    result = forced_align(log_probs, [1, 2], BLANK)
    assert result.labels.tolist() == [0, 1, 1, 0, 2, 0]
    assert [f.tolist() for f in result.frames] == [[1, 2], [4]]
    assert result.log_likelihood == pytest.approx(6 * np.log(0.8))


def test_repeated_target_needs_a_blank_between():
    log_probs = matrix([[0.1, 0.9]] * 3)
    result = forced_align(log_probs, [1, 1], BLANK)
    assert result.labels.tolist() == [1, 0, 1]


@pytest.mark.parametrize("targets", [[1], [1, 2], [2, 2], [1, 2, 1], [3, 3, 1]])
def test_matches_brute_force(targets):
    rng = np.random.default_rng(len(targets) * 7 + targets[0])
    for _ in range(5):
        log_probs = np.log(rng.dirichlet(np.ones(4), size=6))
        score, path = brute_force(log_probs, targets)
        result = forced_align(log_probs, targets, BLANK)
        assert result.log_likelihood == pytest.approx(score)
        assert result.labels.tolist() == list(path)


@pytest.mark.parametrize(("frames", "targets"), [(1, [1, 2]), (2, [1, 1]), (3, [])])
def test_impossible_alignment_raises(frames, targets):
    with pytest.raises(AlignmentError):
        forced_align(matrix([[0.5, 0.25, 0.25]] * frames), targets, BLANK)


def test_agrees_with_torchaudio():
    torch = pytest.importorskip("torch")
    functional = pytest.importorskip("torchaudio.functional")
    if not hasattr(functional, "forced_align"):
        pytest.skip("this torchaudio has no forced_align")
    rng = np.random.default_rng(0)
    for _ in range(20):
        log_probs = np.log(rng.dirichlet(np.ones(6), size=30))
        targets = rng.integers(1, 6, size=8).tolist()
        labels, _ = functional.forced_align(
            torch.tensor(log_probs[None], dtype=torch.float32),
            torch.tensor([targets], dtype=torch.int32),
            blank=BLANK,
        )
        assert forced_align(log_probs, targets, BLANK).labels.tolist() == labels[0].tolist()
