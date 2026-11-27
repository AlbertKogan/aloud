"""Stage 3: acoustic posteriors from the CTC phoneme model."""

from __future__ import annotations

import json
import os
from dataclasses import dataclass
from functools import lru_cache

import numpy as np

from . import config


@dataclass(frozen=True)
class Acoustic:
    logits: np.ndarray  # (T, V), special tokens other than blank set to -inf
    log_probs: np.ndarray  # (T, V)
    vocab: list[str]  # token for each column
    blank: int
    frame_seconds: float

    @property
    def phoneme_ids(self) -> np.ndarray:
        """Columns that are phonemes: everything except blank and specials."""
        excluded = {"<pad>", *config.MASKED_SPECIAL_TOKENS}
        return np.array(
            [i for i, t in enumerate(self.vocab) if i != self.blank and t not in excluded]
        )


def _cached_first(load):
    """Load from the local cache (no network); download only if it is not there."""
    try:
        return load(local_files_only=True)
    except OSError:
        return load(local_files_only=False)


@lru_cache(maxsize=1)
def load_vocab() -> tuple[str, ...]:
    """Tokens in id order, without loading the model weights."""
    from huggingface_hub import hf_hub_download

    path = _cached_first(lambda **kw: hf_hub_download(config.MODEL_ID, "vocab.json", **kw))
    with open(path, encoding="utf-8") as handle:
        vocab = json.load(handle)
    return tuple(sorted(vocab, key=vocab.__getitem__))


@lru_cache(maxsize=1)
def load_model():
    """Processor and model, once per process."""
    config.configure_espeak()  # the phoneme tokenizer initialises espeak
    # The repo ships PyTorch weights, for which transformers starts a background
    # thread that calls huggingface.co to look for a safetensors conversion.
    os.environ.setdefault("DISABLE_SAFETENSORS_CONVERSION", "1")
    from transformers import Wav2Vec2ForCTC, Wav2Vec2Processor
    from transformers.utils import logging

    logging.set_verbosity_error()
    logging.disable_progress_bar()  # keeps CLI output clean
    processor = _cached_first(
        lambda **kw: Wav2Vec2Processor.from_pretrained(config.MODEL_ID, **kw)
    )
    model = _cached_first(lambda **kw: Wav2Vec2ForCTC.from_pretrained(config.MODEL_ID, **kw))
    model.eval()
    return processor, model


def from_logits(logits: np.ndarray, vocab: list[str], blank: int, frame_seconds: float) -> Acoustic:
    logits = np.array(logits, dtype=np.float64)
    for index, token in enumerate(vocab):
        if token in config.MASKED_SPECIAL_TOKENS and index != blank:
            logits[:, index] = -np.inf
    peak = logits.max(axis=1, keepdims=True)
    log_probs = logits - peak - np.log(np.exp(logits - peak).sum(axis=1, keepdims=True))
    return Acoustic(logits, log_probs, list(vocab), blank, frame_seconds)


def run(samples: np.ndarray) -> Acoustic:
    import torch

    processor, model = load_model()
    inputs = processor(samples, sampling_rate=config.SAMPLE_RATE, return_tensors="pt")
    with torch.inference_mode():
        logits = model(inputs.input_values).logits[0]
    tokens = processor.tokenizer.get_vocab()
    vocab = sorted(tokens, key=tokens.__getitem__)
    frame_seconds = len(samples) / config.SAMPLE_RATE / logits.shape[0]
    return from_logits(
        logits.numpy()[:, : len(vocab)], vocab, processor.tokenizer.pad_token_id, frame_seconds
    )
