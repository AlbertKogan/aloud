"""Score how accurately a learner pronounces a known French phrase.

The text defines which sounds are correct. A reference recording is used only for
intonation, rhythm and a sanity check.
"""

from __future__ import annotations

from pathlib import Path

from .schema import Report, Warn

__all__ = ["Report", "score"]


def score(
    text: str,
    user_audio: str | Path,
    ref_audio: str | Path | None = None,
    ipa: str | None = None,
    *,
    debug_path: str | Path | None = None,
) -> Report:
    """Score one attempt. `debug_path` also writes a .npz sidecar with raw data."""
    from . import audio, g2p, prosody, reference_check, report

    phrase = g2p.phonemize_phrase(text, ipa)
    user = audio.load(user_audio)
    reference = audio.load(ref_audio) if ref_audio is not None else None
    if user.error:
        return Report(text=text, status=user.error)

    attempt = report.analyze(user, phrase)
    warnings = list(attempt.warnings)
    intonation = rhythm = None
    checked = None

    if reference is not None and reference.error:
        detail = f"reference audio failed the quality gate: {reference.error}"
        warnings.append(Warn(code="reference_mismatch", detail=detail))
    elif reference is not None:
        checked = report.analyze(reference, phrase)
        warning = reference_check.check(checked)
        if warning:
            warnings.append(warning)
        if attempt.alignment and checked.alignment:
            intonation, rhythm = prosody.compare(
                user.samples,
                report.segments(attempt.alignment, attempt.acoustic.frame_seconds),
                reference.samples,
                report.segments(checked.alignment, checked.acoustic.frame_seconds),
                [p.symbol for p in phrase.phonemes],
            )

    if debug_path is not None:
        _write_debug(Path(debug_path), phrase, attempt, checked)

    return Report(
        text=text,
        status="ok",
        overall=attempt.accuracy,  # v1: prosody is reported separately
        accuracy=attempt.accuracy,
        completeness=attempt.completeness,
        intonation=intonation,
        rhythm=rhythm,
        warnings=warnings,
        words=attempt.words,
    )


def _write_debug(path: Path, phrase, attempt, reference) -> None:
    import numpy as np

    arrays = {
        "expected": np.array([p.symbol for p in phrase.phonemes]),
        "expected_word_index": np.array([p.word_index for p in phrase.phonemes]),
        "expected_optional": np.array([p.optional for p in phrase.phonemes]),
    }
    for prefix, analysis in (("user", attempt), ("ref", reference)):
        if analysis is None:
            continue
        arrays |= {
            f"{prefix}_vocab": np.array(analysis.acoustic.vocab),
            f"{prefix}_frame_seconds": np.array(analysis.acoustic.frame_seconds),
            f"{prefix}_log_probs": analysis.acoustic.log_probs,
            f"{prefix}_posteriors": np.exp(analysis.posteriors.log_q),
            f"{prefix}_posterior_ids": analysis.posteriors.ids,
            f"{prefix}_decoded": np.array([d.symbol for d in analysis.decoded], dtype=str),
            f"{prefix}_decoded_frames": np.array(
                [(d.start_frame, d.end_frame) for d in analysis.decoded]
            ).reshape(-1, 2),
        }
        if analysis.alignment:
            frame_owner = np.full(len(analysis.acoustic.log_probs), -1)
            for index, frames in enumerate(analysis.alignment.frames):
                frame_owner[frames] = index
            arrays[f"{prefix}_alignment_frames"] = frame_owner  # expected index or -1
            arrays[f"{prefix}_alignment_labels"] = analysis.alignment.labels
    path.parent.mkdir(parents=True, exist_ok=True)
    with open(path, "wb") as handle:  # a handle stops numpy renaming the file
        np.savez_compressed(handle, **arrays)
