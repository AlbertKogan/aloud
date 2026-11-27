"""Build step: everything the browser needs to score without a server.

Writes `scoring-data.json` next to the app's `content.json`: the model vocabulary, the scoring
settings, and the expected phonemes of every phrase and card practice phrase. espeak runs here,
so it does not have to run in the browser.
usage: python -m pronscore.scoring_data ../app
"""

from __future__ import annotations

import hashlib
import json
import sys
from pathlib import Path

from . import acoustic, config, g2p

MODEL_PATH = Path(__file__).resolve().parents[3] / "models" / "model_int8.onnx"
GATE_AND_VERDICT_KEYS = (
    "TRIM_TOP_DB", "PAD_SECONDS", "PEAK_DBFS", "MIN_SECONDS", "MAX_SECONDS", "MIN_RMS_DBFS",
    "CLIP_LEVEL", "MAX_CLIPPED_FRACTION", "CORRECT_MIN_SCORE", "WRONG_BELOW_SCORE",
    "TEXT_MISMATCH_GAP",
)


def scorable_texts(content: dict) -> list[str]:
    """The texts the app lets a learner record."""
    phrases = [p["text"] for p in content["phrases"]]
    phrases += [(c.get("practice_phrase") or {}).get("text", "") for c in content["cards"]]
    return list(dict.fromkeys(t.strip() for t in phrases if t and t.strip()))


def _model_info(path: Path) -> dict:
    if not path.is_file():
        raise SystemExit(f"model not found: {path} (see research/browser-version.md)")
    digest = hashlib.sha256()
    with open(path, "rb") as handle:
        for block in iter(lambda: handle.read(1 << 20), b""):
            digest.update(block)
    return {"sha256": digest.hexdigest(), "bytes": path.stat().st_size}


def build(app_dir: Path) -> dict:
    content = json.loads((app_dir / "content.json").read_text(encoding="utf-8"))
    vocab = list(acoustic.load_vocab())
    texts = {}
    for text in scorable_texts(content):
        phrase = g2p.phonemize_phrase(text)
        texts[text] = {
            "words": phrase.words,
            "phonemes": [[p.symbol, p.word_index, p.optional] for p in phrase.phonemes],
        }
    return {
        "model": _model_info(MODEL_PATH),
        "vocab": vocab,
        "blank": vocab.index("<pad>"),
        "symbols": {"strip": list(config.STRIPPED_MARKS), "map": g2p.symbol_map()},
        "config": {key.lower(): getattr(config, key) for key in GATE_AND_VERDICT_KEYS},
        "texts": texts,
    }


def main(app_dir: str) -> None:
    folder = Path(app_dir).resolve()
    data = build(folder)
    out = folder / "scoring-data.json"
    out.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {out} ({len(data['texts'])} texts)")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "../app")
