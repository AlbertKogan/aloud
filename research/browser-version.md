# Plan: fully browser version with WebAssembly

Date: 2026-11-27. Status: **phases 0, 2 and 3 done on the Mac**; iPhone, pitch and rhythm, offline use and hosting are open.

## Progress (2026-11-27)

Answers from the author: use whatever works better and faster (so ONNX Runtime Web); target iPhone 15 Pro on the latest iOS; hosting and intonation/rhythm later; keep **both** modes, server and browser, to compare them.

| Command | What it does |
| --- | --- |
| `make` | Server and browser scoring, on localhost:8080 |
| `make static` | Browser scoring only, no Python server |
| `make parity` | Same model output into the Rust and Python scorers |
| `make compare LIMIT=145` | int8 browser pipeline against the fp32 server |

Measured on the Mac over the 145 reference clips (synthetic voices, not the learner):

- **Port:** 145 of 145 reports match Python (integers exactly, floats within 0.001).
- **int8 against fp32:** mean accuracy 73.9 against 74.4; gap per clip 0.8 on average, 8 at most; the same verdict on 96.7% of 2487 sounds. This replaces the phase 0 run of the acceptance set, which has not been done.
- **Desktop Chrome, 4 threads:** a 5.2 s clip takes 1.1–1.2 s, stable over 10 runs. A short take took 0.4 s in the browser and 0.8 s on the server, whose time includes analysing the reference clip.

Not done yet: intonation and rhythm in the browser; any iPhone or Safari run; service worker.

### The score the app shows (added 2026-11-27)

The old score was the model's raw probability, which stays low for some sounds even when the model's top choice is right (`ɛ̃`, `ø` and `œ̃` scored under 40 on every reference clip). Both modes now report `relative` per sound, and `app/scoring/judge.js` builds the score:

1. A sound earns full points at `relative` 70 or more (probability against the model's favourite), else in proportion.
2. A sound that does not reach 70 on the reference clip is not judged. The reference therefore scores 100.

The old score stays in the score details; `make compare` still compares the old one. The pass mark of 70 is **not calibrated**.

Measured with the int8 browser pipeline on 48 phrases, synthetic voices:

| Audio | Old mean | New mean |
| --- | --- | --- |
| Another voice (macOS Thomas), right text | 76 | 97 (31 of 48 at 100) |
| Same voice, wrong text | 17 | 24 (highest 40) |

Cost, over the 145 reference clips on the server model: 349 of 2464 sounds (14%) are not judged, and 20 phrases lose more than a third of theirs. It falls hardest on `œ̃` (19 of 19), `ø` (24 of 31), `ɛ̃` (22 of 34) and `ɛ` (80 of 140). A mistake on these usually goes unreported.

## 1. Goal

Recording, recognition, scoring and feedback all run on the device, in WebAssembly. The app is static files: no `pronscore serve`, no `/api/score`, no external service at runtime. Python stays only as an author-run build step and as the reference implementation to test against.

Done means: on the iPhone, installed to the Home Screen and offline, hold the microphone, read a phrase, and get the same kind of report the app shows today.

## 2. Today and target

| Part | Today | Target |
| --- | --- | --- |
| UI, recording, playback | JS in `app/` | Unchanged |
| Audio decode and gates | `audio.py` (ffmpeg, librosa) | Browser `decodeAudioData`, then Rust/wasm |
| Expected phonemes | `g2p.py` (espeak) at scoring time | Precomputed at build time |
| Phoneme model | PyTorch, fp32, about 1.2 GB | ONNX Runtime Web (wasm), int8, 339 MiB |
| Decode, diff, alignment, scores | Python | Rust/wasm (`crates/engine`) |
| Intonation and rhythm | parselmouth, reference analysed each time | Rust/wasm; reference analysed at build time |
| Hosting | Local Python server | Static files with a service worker |

All scorable text is known in advance: 145 unique phrases and card practice phrases. This is why espeak does not need to run in the browser.

## 3. Architecture

```
main thread                         scoring worker
-----------                         --------------
recorder.js -> blob
decodeAudioData -> PCM  ----------> engine.wasm: resample, trim, gates, normalise
                                    onnxruntime-web (wasm): PCM -> logits [T, 392]
                                    engine.wasm: decode, diff, align, score, prosody
practice.js <------- report JSON -- (same shape as pronscore's schema.py)
```

- **Two wasm modules.** ONNX Runtime ships its own wasm. Our Rust code is a second module. A small JS worker passes arrays between them.
- **Everything heavy runs in a Web Worker**, so the UI stays responsive.
- **The report shape does not change**, so in `practice.js` only `requestScore` and the "is scoring on" check change.
- **The UI is not rewritten.** An earlier design draft proposed Leptos; the app now has a working JS interface, and a rewrite adds nothing to this goal.
- **The recorder does not change.** It keeps `MediaRecorder`; the Python scorer receives the same blob today.

### New and changed files

```
crates/engine/            add: audio gates, viterbi, gop, diff, verdict, report, prosody
crates/engine-web/        new: thin wasm-bindgen wrapper
app/scoring/worker.js     new: model loading, ORT session, calls into wasm
app/scoring/client.js     new: promise API used by practice.js
app/scoring/pkg/          generated wasm (git-ignored)
app/vendor/ort/           self-hosted ONNX Runtime Web
app/scoring-data.json     generated: expected phonemes and reference analysis per text
app/sw.js, manifest       new: offline and Home Screen install
```

## 4. Porting rules

Port `pronscore` behaviour exactly first. Improve afterwards, one change at a time.

| Python | Rust | Note |
| --- | --- | --- |
| `audio.py` | `audio.rs` | Reimplement librosa's frame-based trim. Existing `resample.rs` will differ slightly from librosa's resampler. |
| `decode.py` | `ctc.rs` (exists) | Add end frames. |
| `diff.py` | `diff.rs` | Unit costs, optional deletions free. Keep the POC's feature-weighted `align.rs` for later. |
| `align/ctc_viterbi.py` | `viterbi.rs` | Same tie-breaking. |
| `gop.py`, `verdict.py`, `report.py` | same names | Use `f64`. Python rounds halves to even; match it. |
| `g2p.py` symbol cleanup | `normalize.rs` | Use `pronscore`'s `symbol_map.json`, not the POC's `phoneme-map-fr.json`. |
| `prosody.py` | `pitch.rs` | YIN replaces Praat. Results will be close, not identical. |
| `reference_check.py` | build step | Runs once per reference clip; the warning is stored. |

## 5. Build step

A new command, `make scoring-data`, writes `app/scoring-data.json`. For each text:

1. Words and expected phonemes, from the existing `g2p.py`.
2. The reference clip's phoneme time spans, vowel pitch contour and reference warning.

Step 2 must use **the same int8 model and runtime as the browser** (ONNX Runtime Web under Node). The POC found that native and browser int8 output differed on 8 of 16 clips.

The file stores hashes of the model, the vocabulary and each audio clip, so stale data is detected.

## 6. Known risks

Measurements are from `poc-results.md`: desktop Chrome on an Apple-silicon Mac. Nothing has been measured on an iPhone.

| Risk | What is known | Response |
| --- | --- | --- |
| **iPhone memory** | 339 MiB model; iOS tab limit unknown | Test first (phase 1). This can end the approach. |
| **Speed** | 1 thread: about 3.2 s per second of audio. 4 threads: about 1.05 s. | Threads are likely required. They need COOP/COEP headers. |
| **WebGPU** | Returned wrong tokens for this model | Do not use. |
| **int8 accuracy** | `pronscore` thresholds were set on fp32, and it already fails 2 acceptance criteria | Re-run the acceptance set on int8 (phase 0) and compare. |
| **Download size** | 339 MiB, once | Explicit download button with progress, Cache API, `storage.persist()`. |
| **Third-party model file** | Community int8 export | Pin its sha256. Export it ourselves if accuracy is poor. |

## 7. Phases

Each phase ends with a check. Stop and decide if it fails.

| # | Work | Passes when |
| --- | --- | --- |
| 0 | Run `pronscore`'s acceptance set with the int8 ONNX model in Python | Results are not clearly worse than fp32 (today: 10 of 20 phrases pass self-consistency, minimal pairs 4 of 18) |
| 1 | Minimal test page on the iPhone over HTTPS: load model, run a 4 s clip 10 times, with and without threads | No tab reload; 5 s or less per clip (proposed budget) |
| 2 | Port the scoring to Rust with native tests | From the same logits, Rust and Python reports match (integers exactly, floats within 0.001) |
| 3 | Build step, worker, wasm wrapper; connect `practice.js`; remove `/api/*` calls | `make static` gives scoring on the Mac with no Python process |
| 4 | Pitch and rhythm | Scores within an agreed tolerance of Praat's on the fixtures |
| 5 | Service worker, manifest, model download screen, hosting | Works offline on the iPhone from the Home Screen |

Phases 0 and 1 come first because they can change the model or the whole approach. Phase 2 needs neither the model nor a browser: Python saves logits and reports as test fixtures.

Setup needed: `cargo` is not on the shell `PATH` at present, and the POC's browser code is not in the repository, so the test page is written fresh.

## 8. Hosting (decide before phase 1)

Threads need two response headers: `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: require-corp`.

- **Cloudflare Pages** (proposed) can set them, but limits each file to 25 MiB. Either split the model into parts on Pages (one origin, more memory while joining) or put it in R2 (needs CORS). Phase 1 should test the one we intend to ship.
- **A tunnel to the Mac** is enough for phase 1 alone and costs nothing, but does not test the real download.

## 9. Out of scope

Rewriting the UI, a pure-Rust model runtime (`tract`, `candle`), fine-tuning, new feedback design, sync between devices.

`tract` would remove the ONNX Runtime JavaScript dependency. Whether it can load this model is untested; try it only after phase 5.

## 10. Open questions

1. Is ONNX Runtime Web (wasm, driven by a little JS) acceptable, or must inference be Rust too?
2. Which iPhone and iOS version is the target?
3. Cloudflare Pages plus R2, split files, or another host?
4. Should intonation and rhythm be in the first version, or follow later?
