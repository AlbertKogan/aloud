"""Dump server-side results for the app's reference clips, to compare the browser port with.

For each clip: the 16 kHz samples, the model logits and the report of the Python scorer.
`web/parity.mjs` feeds the same inputs to the browser code.
usage: python -m pronscore.parity ../app OUT_DIR [limit]
"""

from __future__ import annotations

import json
import sys
import time
from pathlib import Path

import numpy as np

from . import acoustic, audio, config, g2p, report
from .schema import Report
from .scoring_data import scorable_texts


def server_report(text: str, samples: np.ndarray, rate: int) -> tuple[Report, np.ndarray, float]:
    """The report `score` gives without a reference, plus the model logits and seconds taken."""
    started = time.perf_counter()
    prepared = audio.prepare(samples, rate)
    if prepared.error:
        return Report(text=text, status=prepared.error), np.empty((0, 0)), 0.0
    result = acoustic.run(prepared.samples)
    analysis = report.analyze_acoustic(result, g2p.phonemize_phrase(text), prepared.offset)
    seconds = time.perf_counter() - started
    return (
        Report(
            text=text,
            status="ok",
            overall=analysis.accuracy,
            accuracy=analysis.accuracy,
            completeness=analysis.completeness,
            warnings=analysis.warnings,
            words=analysis.words,
        ),
        result.logits,
        seconds,
    )


def main(app_dir: str, out_dir: str, limit: int | None = None) -> None:
    app, out = Path(app_dir).resolve(), Path(out_dir)
    out.mkdir(parents=True, exist_ok=True)
    content = json.loads((app / "content.json").read_text(encoding="utf-8"))
    texts = [t for t in scorable_texts(content) if t in content["audio"]][:limit]
    acoustic.load_model()
    cases = []
    for index, text in enumerate(texts):
        clip = app / "audio" / content["audio"][text]
        samples, rate = audio.decode(clip)
        if rate != config.SAMPLE_RATE:
            import librosa

            samples = librosa.resample(samples, orig_sr=rate, target_sr=config.SAMPLE_RATE)
        samples = np.asarray(samples, dtype=np.float32)
        result, logits, seconds = server_report(text, samples, config.SAMPLE_RATE)
        name = f"{index:03d}"
        samples.tofile(out / f"{name}.samples.f32")
        # Masked special tokens are -inf in `logits`; the port masks them itself.
        np.nan_to_num(logits, neginf=-1e9).astype(np.float32).tofile(out / f"{name}.logits.f32")
        (out / f"{name}.json").write_text(result.to_json(), encoding="utf-8")
        cases.append({"name": name, "text": text, "seconds": round(seconds, 3)})
    (out / "cases.json").write_text(json.dumps(cases, ensure_ascii=False), encoding="utf-8")
    print(f"wrote {len(cases)} cases to {out}")


if __name__ == "__main__":
    main(sys.argv[1], sys.argv[2], int(sys.argv[3]) if len(sys.argv) > 3 else None)
