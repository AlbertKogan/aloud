"""Build step: where each chunk of speech sits in the app's reference clips.

A chunk is a word, together with any short grammatical words before it and any
words linked to it by liaison. Times come from Montreal Forced Aligner (MFA).
Writes `word-timings.json` next to the app's `content.json`, for every phrase and
card practice phrase. usage: python -m pronscore.word_timings ../app

MFA is looked up in `pronscore/.mfa` (`make mfa-setup`); MFA_ENV and
MFA_ROOT_DIR override where it and its models live.
"""

from __future__ import annotations

import json
import os
import subprocess
import sys
import tempfile
import unicodedata
from collections.abc import Sequence
from pathlib import Path

from . import g2p

LIAISON = "‿"
IGNORED = frozenset(" ()↗↘‖|.")
PUNCTUATION = frozenset(",.;:!?…")
MIN_PAUSE = 0.05  # seconds of silence that keep two words apart
# Short grammatical words that are spoken together with the word after them.
LEANING = frozenset(
    """je tu il elle on nous vous ils elles me te se le la les un une des du de au aux à
    mon ton son ma ta sa mes tes ses notre votre nos vos leur leurs ce cet cette ces c'est ça
    et ou mais que qui qu'un qu'une dans en sur sous pour par avec sans chez ne y ai as a est
    sont suis tout tous toute toutes""".split()
)
PROJECT_DIR = Path(__file__).resolve().parents[2]
MFA_MODEL = "french_mfa"
# How far, in characters, a liaison mark may land from a word boundary.
BOUNDARY_TOLERANCE = 1


def _clean(ipa: str) -> str:
    stripped = unicodedata.normalize("NFD", g2p.strip_marks(ipa))
    return "".join(c for c in stripped if c not in IGNORED)


def _positions(a: str, b: str) -> list[int]:
    """For each cut position in `a`, the matching cut position in `b`."""
    cost = [[i + j if not (i and j) else 0 for j in range(len(b) + 1)] for i in range(len(a) + 1)]
    for i in range(1, len(a) + 1):
        for j in range(1, len(b) + 1):
            cost[i][j] = min(
                cost[i - 1][j - 1] + (a[i - 1] != b[j - 1]),
                cost[i - 1][j] + 1,
                cost[i][j - 1] + 1,
            )
    result = [0] * (len(a) + 1)
    i, j = len(a), len(b)
    while i:
        result[i] = j
        if j and cost[i][j] == cost[i - 1][j - 1] + (a[i - 1] != b[j - 1]):
            i, j = i - 1, j - 1
        elif cost[i][j] == cost[i - 1][j] + 1:
            i -= 1
        else:
            j -= 1
    return result


def linked_runs(ipa: str, words: Sequence[Sequence[str]]) -> list[tuple[int, int]]:
    """Runs of words joined by liaison, as (first, last) word indices.

    `ipa` is the hand-written phrase IPA, which marks liaison with ‿. `words`
    holds the expected phonemes of each word. The two may differ in sounds.
    """
    parts = [_clean(part) for part in ipa.split(LIAISON)]
    written = "".join(parts)
    spoken = [_clean("".join(word)) for word in words]
    boundaries = [len("".join(spoken[: k + 1])) for k in range(len(spoken) - 1)]
    if not boundaries:
        return []
    positions = _positions(written, "".join(spoken))

    linked = set()  # k means words k and k + 1 are linked
    cut = 0
    for part in parts[:-1]:
        cut += len(part)
        at = positions[cut]
        nearest = min(range(len(boundaries)), key=lambda k: abs(boundaries[k] - at))
        if abs(boundaries[nearest] - at) <= BOUNDARY_TOLERANCE:
            linked.add(nearest)

    runs: list[tuple[int, int]] = []
    for k in sorted(linked):
        if runs and runs[-1][1] == k:
            runs[-1] = (runs[-1][0], k + 1)
        else:
            runs.append((k, k + 1))
    return runs


def _letters(text: str) -> str:
    return "".join(c for c in unicodedata.normalize("NFC", text.lower()) if c.isalnum())


def punctuation_stops(text: str, words: Sequence[str]) -> list[bool]:
    """For each word, whether punctuation follows it in `text`."""
    after: dict[int, bool] = {}  # letters before a punctuation mark
    count = 0
    for char in unicodedata.normalize("NFC", text):
        if char.isalnum():
            count += 1
        elif char in PUNCTUATION:
            after[count] = True
    stops, end = [], 0
    for word in words:
        end += len(_letters(word))
        stops.append(end in after)
    return stops


def word_times(
    words: Sequence[str], aligned: Sequence[Sequence]
) -> list[tuple[float, float]] | None:
    """(start, end) per word from the aligner's [start, end, token] entries.

    The aligner splits words differently (l' + essentiel), so tokens are matched
    to words letter by letter. None if they do not spell the same text.
    """
    tokens = [(start, end, _letters(token)) for start, end, token in aligned if _letters(token)]
    if "".join(t[2] for t in tokens) != "".join(map(_letters, words)):
        return None
    owner = [i for i, word in enumerate(words) for _ in _letters(word)]
    times: list[tuple[float, float] | None] = [None] * len(words)
    position = 0
    for start, end, letters in tokens:
        index = owner[position]
        if owner[position + len(letters) - 1] != index:
            return None  # one token covers two words
        first = times[index][0] if times[index] else round(start, 3)
        times[index] = (first, round(end, 3))
        position += len(letters)
    return None if None in times else times


def chunks(
    words: Sequence[str],
    linked: Sequence[tuple[int, int]],
    times: Sequence[tuple[float, float]],
    stops: Sequence[bool],
) -> list[dict]:
    """Group words into the pieces the learner practises one at a time."""

    def joins_next(i: int) -> str | None:
        if any(first <= i < last for first, last in linked):
            return " ‿ "
        leaning = words[i].lower().replace("’", "'") in LEANING
        if leaning and not stops[i] and times[i + 1][0] - times[i][1] < MIN_PAUSE:
            return " "
        return None

    result = []
    first = 0
    label = ""
    for i, word in enumerate(words):
        label += word
        joint = joins_next(i) if i + 1 < len(words) else None
        if joint:
            label += joint
            continue
        result.append(
            {"first": first, "last": i, "label": label, "start": times[first][0], "end": times[i][1]}
        )
        first, label = i + 1, ""
    return result


def align_clips(items: Sequence[tuple[Path, str]]) -> list[list | None]:
    """MFA's word entries for each (clip, text); None where it produced nothing."""
    env_dir = Path(os.environ.get("MFA_ENV", PROJECT_DIR / ".mfa")).resolve()
    mfa = env_dir / "bin" / "mfa"
    if not mfa.is_file():
        raise SystemExit(f"MFA not found at {mfa}. Run `make mfa-setup`.")
    env = os.environ | {"PATH": f"{env_dir / 'bin'}{os.pathsep}{os.environ['PATH']}"}
    env.setdefault("MFA_ROOT_DIR", str(PROJECT_DIR / ".mfa-root"))
    with tempfile.TemporaryDirectory() as folder:
        work = Path(folder).resolve()
        speaker = work / "corpus" / "reference"  # all clips use one voice
        speaker.mkdir(parents=True)
        for index, (clip, text) in enumerate(items):
            wav = speaker / f"{index:04d}.wav"
            command = ["ffmpeg", "-v", "error", "-nostdin", "-i", f"file:{clip}"]
            subprocess.run([*command, "-ac", "1", "-ar", "16000", str(wav)], check=True)
            wav.with_suffix(".lab").write_text(text, encoding="utf-8")
        subprocess.run(
            [
                str(mfa), "align", str(work / "corpus"), MFA_MODEL, MFA_MODEL, str(work / "out"),
                "--g2p_model_path", MFA_MODEL, "--output_format", "json",
                "--single_speaker", "--fine_tune", "--clean", "-t", str(work / "tmp"),
            ],
            env=env,
            check=True,
        )
        results = []
        for index in range(len(items)):
            path = work / "out" / "reference" / f"{index:04d}.json"
            found = path.is_file()
            results.append(
                json.loads(path.read_text(encoding="utf-8"))["tiers"]["words"]["entries"]
                if found
                else None
            )
    return results


def _timing(clip: Path, text: str, ipa: str, aligned: list | None) -> dict | None:
    """One clip's entry, or None if the alignment does not match the text."""
    phrase = g2p.phonemize_phrase(text)  # the same words a learner's report has
    times = word_times(phrase.words, aligned) if aligned else None
    if times is None:
        return None
    phonemes = [
        [p.symbol for p in phrase.phonemes if p.word_index == i] for i in range(len(phrase.words))
    ]
    linked = linked_runs(ipa, phonemes)
    stops = punctuation_stops(text, phrase.words)
    return {
        "clip": clip.name,
        "words": phrase.words,
        "chunks": chunks(phrase.words, linked, times, stops),
    }


def build(app_dir: Path) -> tuple[dict[str, dict], list[str]]:
    """(timings by text, texts that could not be timed)."""
    content = json.loads((app_dir / "content.json").read_text(encoding="utf-8"))
    items = content["phrases"] + [
        card["practice_phrase"] for card in content["cards"] if card.get("practice_phrase")
    ]
    wanted: dict[str, tuple[Path, str]] = {}  # text -> (clip, ipa)
    skipped: dict[str, None] = {}
    for item in items:
        text = item["text"].strip()
        name = content["audio"].get(text)
        if name and (app_dir / "audio" / name).is_file():
            wanted.setdefault(text, (app_dir / "audio" / name, item["ipa"]))
        else:
            skipped[text] = None
    aligned = align_clips([(clip, text) for text, (clip, _) in wanted.items()])
    timings = {}
    for (text, (clip, ipa)), entries in zip(wanted.items(), aligned):
        found = _timing(clip, text, ipa, entries)
        if found:
            timings[text] = found
        else:
            skipped[text] = None
    return timings, list(skipped)


def main() -> None:
    app_dir = Path(sys.argv[1] if len(sys.argv) > 1 else "../app").resolve()
    timings, skipped = build(app_dir)
    target = app_dir / "word-timings.json"
    target.write_text(json.dumps(timings, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {target} ({len(timings)} texts, {len(skipped)} skipped)")
    for text in skipped:
        print(f"  skipped: {text}")


if __name__ == "__main__":
    main()
