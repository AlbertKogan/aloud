"""All tunable numbers live here so calibration can change them without code edits.

Every numeric value is a starting default, not a calibrated one.
"""

from __future__ import annotations

import os
import sys
from pathlib import Path

# --- Paths -------------------------------------------------------------------

DATA_DIR = Path(os.environ.get("PRONSCORE_DATA_DIR", Path(__file__).resolve().parents[2] / "data"))
SYMBOL_MAP_PATH = DATA_DIR / "symbol_map.json"

# --- Model and G2P -----------------------------------------------------------

MODEL_ID = "facebook/wav2vec2-xlsr-53-espeak-cv-ft"
LANGUAGE = "fr-fr"
SAMPLE_RATE = 16_000

# Special tokens other than the CTC blank (the pad token). Masked to -inf.
MASKED_SPECIAL_TOKENS = ("<s>", "</s>", "<unk>")

# Stress marks, length marks and tie bars are removed from every symbol.
STRIPPED_MARKS = ("ˈ", "ˌ", "ː", "͡", "͜")

# Auto G2P marks these optional. Curated IPA uses parentheses instead.
DEFAULT_OPTIONAL_SYMBOLS = ("ə",)

# --- Audio gates (stage 1) ---------------------------------------------------

TRIM_TOP_DB = 30
PAD_SECONDS = 0.1
PEAK_DBFS = -1.0
MIN_SECONDS = 0.3
MAX_SECONDS = 15.0
MIN_RMS_DBFS = -45.0
CLIP_LEVEL = 0.999
MAX_CLIPPED_FRACTION = 0.01

# --- Verdicts (stage 7) ------------------------------------------------------

CORRECT_MIN_SCORE = 70
WRONG_BELOW_SCORE = 40

# --- Text mismatch (stage 6) -------------------------------------------------

# Warn when (free-decode log-likelihood - forced-alignment log-likelihood) per
# frame exceeds this. On the TTS fixtures (2026-11-25) the right text gave gaps
# up to 0.21 and a wrong text 0.88 or more. Recalibrate on real recordings.
TEXT_MISMATCH_GAP = 0.5

# --- Reference check (stage 9) -----------------------------------------------

REFERENCE_MIN_ACCURACY = 85
REFERENCE_MIN_PHONEME_SCORE = 40

# --- Prosody (stage 8) -------------------------------------------------------

PITCH_TIME_STEP = 0.01
PITCH_FLOOR = 75.0
PITCH_CEILING = 500.0
MIN_VOICED_VOWELS = 3
VOWEL_BASES = frozenset("aɑɐɒæʌeɛɜəɘiɪɨoɔɵuʊʉyʏøœɤɯ")


def configure_espeak() -> None:
    """Point phonemizer at Homebrew's espeak-ng on macOS if nothing else is set."""
    if sys.platform != "darwin" or "PHONEMIZER_ESPEAK_LIBRARY" in os.environ:
        return
    for candidate in (
        "/opt/homebrew/lib/libespeak-ng.dylib",
        "/usr/local/lib/libespeak-ng.dylib",
    ):
        if Path(candidate).exists():
            os.environ["PHONEMIZER_ESPEAK_LIBRARY"] = candidate
            return
