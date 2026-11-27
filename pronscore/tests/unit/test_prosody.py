import numpy as np
import pytest

from pronscore import config, prosody


def test_semitones_are_relative_to_the_median():
    tones = prosody.semitones(np.array([100.0, 200.0, 400.0, 0.0]))
    assert tones[:3] == pytest.approx([-12, 0, 12])
    assert np.isnan(tones[3])


def test_semitones_remove_the_voice_range():
    contour = np.array([100.0, 120.0, 90.0])
    assert prosody.semitones(contour) == pytest.approx(prosody.semitones(contour * 2.1))


def test_all_unvoiced():
    assert np.isnan(prosody.semitones(np.zeros(3))).all()


def test_identical_rhythm_scores_100_at_any_speed():
    spans = [(0.0, 0.1), (0.1, 0.3), (0.3, 0.4)]
    slower = [(2 * a, 2 * b) for a, b in spans]
    assert prosody.rhythm_score(spans, slower) == 100


def test_rhythm_score_formula():
    # shares (0.5, 0.5) vs (0.8, 0.2): 100 * (1 - 0.5 * 0.6)
    assert prosody.rhythm_score([(0, 1), (1, 2)], [(0, 0.8), (0.8, 1.0)]) == 70


def test_intonation_correlation():
    user = np.array([0.0, 2.0, 4.0, np.nan])
    assert prosody.intonation_score(user, np.array([1.0, 2.0, 3.0, 9.0])) == 100
    assert prosody.intonation_score(user, -user) == 0


@pytest.mark.parametrize(
    ("user", "reference"),
    [
        ([1, 2, np.nan], [1, 2, 3]),  # only two vowels voiced in both
        ([1, 1, 1], [1, 2, 3]),  # flat contour
    ],
)
def test_intonation_can_be_null(user, reference):
    assert prosody.intonation_score(np.array(user, float), np.array(reference, float)) is None


def test_vowel_detection():
    assert [prosody.is_vowel(s) for s in ["a", "ɑ̃", "ø", "ʁ", "j", "k"]] == [
        True, True, True, False, False, False
    ]


def test_contour_follows_pitch_of_synthetic_vowels():
    rate = config.SAMPLE_RATE
    segments = []
    for hz in (120, 150, 190):
        t = np.arange(int(0.3 * rate)) / rate
        segments.append(sum(np.sin(2 * np.pi * hz * k * t) / k for k in (1, 2, 3)) * 0.3)
    samples = np.concatenate(segments)
    spans = [(0.0, 0.3), (0.3, 0.6), (0.6, 0.9)]
    times, f0 = prosody.pitch_track(samples)
    contour = prosody.vowel_contour(times, prosody.semitones(f0), spans, ["a", "i", "u"])
    assert contour == pytest.approx(12 * np.log2(np.array([120, 150, 190]) / 150), abs=0.3)
    assert prosody.compare(samples, spans, samples, spans, ["a", "i", "u"]) == (100, 100)
