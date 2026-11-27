# Aloud

Learn to read French aloud with as little accent as possible. You record yourself reading a card or a
phrase, and Aloud shows which sounds differ from a reference voice and which rule explains each one.

- **62 cards** on sounds, reading rules, liaison, rhythm and casual speech.
- **40 practice phrases**, and you can add your own.
- **Interface and explanations** in English or Russian, written separately for speakers of each.
- **Local scoring**, either in the browser (WebAssembly) or by a Python server. Recordings stay on
  your machine.

This is a personal project and a draft. Scores are a hint, not a grade: they are not calibrated
against human judgement (see [`pronscore/README.md`](pronscore/README.md#acceptance-status-2026-11-25-apple-silicon-voice-thomas)),
and the content still needs checking by a teacher. It has been run on macOS (Apple Silicon) with
desktop Chrome. iPhone and Linux are untested.

## Audio is not included

The repository has no audio. You generate the reference clips with your own
[ElevenLabs](https://elevenlabs.io) account (`make content`, which spends paid credits: the
shared content is 880 clips, about 9,600 characters). Without them you can read the cards, but there is nothing to listen to or compare against.

**Using a coding agent?** Point it at [`AGENTS.md`](AGENTS.md): it covers setup, audio generation and
adding your own phrases.

## Quick start

You need [Homebrew](https://brew.sh), [uv](https://docs.astral.sh/uv/), Node.js 20.6 or newer, and
Rust through [rustup](https://rustup.rs).

```bash
brew install uv node rustup
rustup default stable
rustup target add wasm32-unknown-unknown
cargo install wasm-bindgen-cli --version 0.2.130

git clone https://github.com/AlbertKogan/aloud.git
cd aloud

cp .env.example .env.local   # then put your ElevenLabs API key in it
make content-dry             # counts the clips and characters, calls no API
make content                 # generates the audio
make                         # installs the rest, builds, serves http://localhost:8080
```

The first `make` downloads the browser model (339 MiB). The first score from the Python server
downloads a second copy of the model, about 1.2 GB, into the Hugging Face cache.

## Commands

| Command | What it does |
| --- | --- |
| `make` | Build everything and serve the app with server and browser scoring |
| `make static` | Serve with browser scoring only, without the Python server |
| `make content-dry` | Rebuild `app/content.json` and count missing clips |
| `make content` | Generate missing audio with ElevenLabs (paid) |
| `make timings` | Word timings for playback by word (installs about 1.6 GB, needs conda) |
| `make test` | Python, Rust and JavaScript unit tests |
| `make parity` | Check that the browser and Python scorers agree |
| `make help` | List the commands |

Set the port with `make PORT=9000`. Both servers are for local use: the Python one listens on
localhost only and has no authentication, and `make static` listens on all interfaces.

## Layout

| Path | Contents |
| --- | --- |
| `app/` | Web app: plain JavaScript modules, no bundler |
| `content/` | Cards, phrases and voices ([format](content/README.md)) |
| `tools/content/` | Build step that generates audio and `app/content.json` |
| `crates/` | Rust scorer, compiled to WebAssembly |
| `pronscore/` | Python scorer, local server and build tools ([README](pronscore/README.md)) |
| `web/` | ONNX Runtime Web vendoring and JavaScript tests |
| `research/` | Notes on the browser version |
| [`PROJECT-CORE.md`](PROJECT-CORE.md), [`GLOSSARY.md`](GLOSSARY.md) | Goals, decisions and terms |

## License

The code and the content in this repository are under the [MIT License](LICENSE).

Third-party parts keep their own licenses:

| Part | License | How it gets here |
| --- | --- | --- |
| [Golos Text](https://github.com/googlefonts/golos-text) font | [OFL 1.1](app/vendor/golos-text.LICENSE) | in `app/vendor/` |
| [Motion](https://motion.dev) | [MIT](app/vendor/motion.LICENSE) | in `app/vendor/` |
| [wav2vec2-xlsr-53-espeak-cv-ft](https://huggingface.co/facebook/wav2vec2-xlsr-53-espeak-cv-ft) and its [ONNX export](https://huggingface.co/Dayfob/wav2vec2-xlsr-53-espeak-cv-ft-onnx) | Apache-2.0 | downloaded |
| [ONNX Runtime Web](https://onnxruntime.ai) | MIT | installed with npm |
| [espeak-ng](https://github.com/espeak-ng/espeak-ng), [phonemizer](https://github.com/bootphon/phonemizer), [Parselmouth](https://github.com/YannickJadoul/Parselmouth) | GPL-3.0 | installed; used by `pronscore` |
| [Montreal Forced Aligner](https://montreal-forced-aligner.readthedocs.io) and its French models | see the project | installed by `make timings` |

The Python scorer depends on GPL-3.0 libraries, so distributing it bundled with them falls under the
GPL. Audio you generate is subject to the ElevenLabs terms for your plan.
