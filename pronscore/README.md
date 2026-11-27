# pronscore

Local, offline scoring of how accurately a learner pronounces a known French phrase, per phoneme
and per word.

This is a standalone Python tool. It can also serve the browser app in the parent folder (`serve`).

## Setup

```bash
brew install espeak-ng ffmpeg
uv sync
```

The first scoring run downloads the model (`facebook/wav2vec2-xlsr-53-espeak-cv-ft`) into the
Hugging Face cache. After that, scoring does not touch the network. If phonemizer cannot find
espeak, set `PHONEMIZER_ESPEAK_LIBRARY` (Homebrew paths are detected automatically).

## Use

```bash
uv run pronscore score --text "Je voudrais un café" --user me.m4a --ref tts.wav [--ipa "..."] [--out report.json] [--debug]
uv run pronscore phonemes --text "Je voudrais un café"
uv run pronscore check-ref --text "..." --ref tts.wav
uv run pronscore batch --manifest attempts.json --out results/
```

```python
from pronscore import score
report = score("Je voudrais un café", "me.m4a", ref_audio=None, ipa=None)
print(report.to_json())
```

Curated IPA: words separated by `|`, phonemes by spaces, optional ones in parentheses:
`ʒ (ə) | v u d ʁ ɛ | (z) œ̃ | k a f e`.

A batch manifest is a list (or `{"attempts": [...]}`) of `{"id", "text", "user", "ref"?, "ipa"?}`,
with audio paths relative to the manifest.

## Test it in the web app

```bash
uv run pronscore serve          # then open http://localhost:8080
```

This serves `../app` with scoring switched on. Open a phrase (or a card with "Read aloud"), hold
the microphone, read and release; the words on your waveform are coloured by their score. The app's own audio clip for that text is used as
the reference. Recordings are deleted after scoring.

It listens on localhost only and has no authentication, so it does not work from a phone.

The app can also score entirely in the browser (`make browser`, see
`../research/browser-version.md`), and a switch above the waveforms picks Server, Browser or Both.
Served by `app/serve.py`, only browser scoring is available.

## Word timings for the web app

```bash
make timings        # from the parent folder; run after `make content`
```

Writes `../app/word-timings.json`: the reference clip of every phrase and card practice phrase,
cut into chunks. A chunk is a word plus any short grammatical words before it (the `LEANING` list
in `word_timings.py`) and any words the content's `‿` marks link to it. The app plays these
without a server.

Times come from Montreal Forced Aligner. The first run installs it with conda into `.mfa` and its
French models into `.mfa-root` (about 1.6 GB, build step only). Playing the same chunk of your own
recording needs scoring switched on, and those cuts use this tool's own alignment, so they are
rougher than the reference ones.

## Tests

```bash
uv run pytest tests/unit          # fast
uv run pytest -m integration -s   # real model, macOS `say` voice
```

## Acceptance status (2026-11-25, Apple Silicon, voice Thomas)

| Criterion | Result |
| --- | --- |
| Self-consistency: accuracy ≥ 85 on all 20 phrases | **Fails**: 10 of 20 pass, median 85, lowest 60 |
| Wrong text: accuracy ≤ 40 and `text_mismatch` | Passes, 20 of 20 |
| Minimal pairs: ≥ 80% of 18 directions | **Fails**: 4 of 18 pass (4 are `too_short`) |
| Wrong reference raises `reference_mismatch` | Passes |
| Speed: ≤ 2 s per 5 s clip, model loaded | Passes: 0.44 s for 4.4 s |
| Scoring makes no network calls | Passes |

Measurements behind the two failures:

- 16 ElevenLabs reference clips score 64–89; 2 are 85 or higher.
  So `reference_mismatch` will often fire on a reasonable reference.
- Frequent confusions are `ɛ`/`e`, `o`/`u`, `ø`/`y` and the nasal vowels.
- A second system voice, Jacques, reaches 85 on none of the 20 phrases.
- Experiment only, not in the code: counting length and tone variants (`i`, `iː`, `i5`) as one
  phoneme gave 13 of 20 and 6 of 18 on Thomas.

Do not treat raw scores as grades until they are calibrated against human labels.

## Choices where the spec left room

- `symbol_map.json`: diffing espeak output against the model vocabulary found no missing symbol.
  The two entries (`g`, `ɥ`) are only for hand-typed IPA. espeak writes `huit` as `y i t`.
- Every minimal pair in `data/phrases.json` has curated IPA, because espeak gives some of these
  words (`jeune`, `rose`) vowels that do not make the intended contrast.
- Stress and length marks are also removed from heard symbols, so `iː` matches `i` in the diff.
- A phoneme's time segment runs from its first aligned frame to the next phoneme's first frame.
- Report times refer to the original recording, before silence trimming.
- An inserted sound is attached to the word before it.
- A reference that fails an audio gate raises `reference_mismatch` and leaves prosody `null`.
- `TEXT_MISMATCH_GAP = 0.5` was set on the same TTS fixtures the tests use. Recalibrate it on real
  recordings.
- Python 3.12+, because the pinned numpy needs it.
