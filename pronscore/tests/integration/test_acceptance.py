"""Acceptance criteria from the spec, on TTS fixtures and the real model."""

import json
import socket
import statistics
import time

import numpy as np
import pytest
from conftest import PHRASES

from pronscore import acoustic, audio, score

pytestmark = pytest.mark.integration

ITEMS = PHRASES["phrases"]
IDS = [p["id"] for p in ITEMS]


def codes(report):
    return [w.code for w in report.warnings]


@pytest.mark.parametrize("item", ITEMS, ids=IDS)
def test_self_consistency(tts, item):
    result = score(item["text"], tts(item["text"]))
    weak = [
        (w.text, p.expected, p.heard, p.score)
        for w in result.words
        for p in w.phonemes
        if p.status in ("wrong", "close")
    ]
    assert result.accuracy >= 85, weak


@pytest.mark.parametrize("index", range(len(ITEMS)), ids=IDS)
def test_wrong_text(tts, index):
    spoken, written = ITEMS[(index + 1) % len(ITEMS)], ITEMS[index]
    result = score(written["text"], tts(spoken["text"]))
    assert "text_mismatch" in codes(result)
    assert result.accuracy <= 40


@pytest.mark.parametrize("item", ITEMS, ids=IDS)
def test_right_text_has_no_mismatch_warning(tts, item):
    assert "text_mismatch" not in codes(score(item["text"], tts(item["text"])))


def minimal_pair_results(tts):
    for pair in PHRASES["minimal_pairs"]:
        for said, written in ((pair["a"], pair["b"]), (pair["b"], pair["a"])):
            result = score(written["text"], tts(said["text"]), ipa=written["ipa"])
            wanted = [s.strip("()") for s in said["ipa"].split()]
            target = [s.strip("()") for s in written["ipa"].split()]
            # The vowel is the contrast under test (rose/rosse: o vs ɔ).
            index = next(i for i, (a, b) in enumerate(zip(wanted, target)) if a != b)
            phoneme = result.words[0].phonemes[index] if result.words else None
            passed = bool(
                phoneme
                and phoneme.status == "wrong"
                and wanted[index] in (phoneme.heard, phoneme.best_competitor)
            )
            label = f"{said['text']} as {written['text']}"
            detail = (
                (phoneme.status, phoneme.score, phoneme.heard, phoneme.best_competitor)
                if phoneme
                else result.status
            )
            yield label, passed, detail


def test_minimal_pairs(tts):
    results = list(minimal_pair_results(tts))
    assert len(results) == 18
    for row in results:
        print(row)
    failed = [(label, detail) for label, passed, detail in results if not passed]
    assert (18 - len(failed)) / 18 >= 0.8, failed


def test_wrong_reference_is_reported(tts):
    right, wrong = ITEMS[0]["text"], ITEMS[1]["text"]
    result = score(right, tts(right), tts(wrong))
    assert "reference_mismatch" in codes(result)


def test_speed(tts):
    text = "Le petit garçon mange une pomme dans le jardin avec son frère et sa sœur aujourd'hui"
    clip = tts(text)
    seconds = audio.load(clip).duration
    assert 4.0 <= seconds <= 7.0, "fixture should be about 5 s long"
    acoustic.load_model()
    score(text, clip)  # warm-up
    timings = []
    for _ in range(3):
        started = time.perf_counter()
        score(text, clip)
        timings.append(time.perf_counter() - started)
    print(f"clip {seconds:.2f} s, scored in {statistics.median(timings):.2f} s")
    assert statistics.median(timings) <= 2.0 * seconds / 5.0


def test_report_with_reference_and_debug_sidecar(tts, tmp_path):
    text = ITEMS[0]["text"]
    sidecar = tmp_path / "attempt.npz"
    result = score(text, tts(text), tts(text), debug_path=sidecar)
    assert result.intonation == 100 and result.rhythm == 100
    assert result.overall == result.accuracy
    data = json.loads(result.to_json())
    assert set(data["words"][0]["phonemes"][0]) == {
        "expected", "heard", "status", "score", "best_competitor", "lpr",
        "optional", "start", "end", "relative",
    }
    with np.load(sidecar) as saved:
        assert {"expected", "user_decoded", "user_alignment_frames", "user_posteriors",
                "ref_posteriors"} <= set(saved.files)


def test_scoring_runs_offline(tts, monkeypatch):
    clip = tts(ITEMS[0]["text"])
    attempts = []

    def refuse(*args, **kwargs):
        attempts.append(args[:2])
        raise OSError("network is disabled in this test")

    monkeypatch.setattr(socket, "getaddrinfo", refuse)
    monkeypatch.setattr(socket.socket, "connect", refuse)
    acoustic.load_model.cache_clear()
    assert score(ITEMS[0]["text"], clip).status == "ok"
    time.sleep(2)  # give any background thread time to try
    assert attempts == []
