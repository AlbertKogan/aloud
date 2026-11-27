# Instructions for agents

Aloud is a French read-aloud trainer: a static web app (`app/`), a Rust scorer (`crates/`), a Python
scorer and build tools (`pronscore/`), and content (`content/`). Terms are defined in `GLOSSARY.md`,
goals in `PROJECT-CORE.md`.

## Rules

- **`make content` spends the user's money.** Run `make content-dry` first, tell the user the number
  of clips and characters, and wait for a yes.
- **The API key stays in `.env.local`.** Ask the user to put it there. Do not print it, pass it on a
  command line or commit it.
- **Do not commit generated or private files:** `app/audio/`, `app/content.json`,
  `app/word-timings.json`, `app/scoring-data.json`, `content/local/`, `models/`, `.env.local`.
- **Do not add copyrighted text to shared content.** Film lines, lyrics and book quotes the user
  wants to practise go in `content/local/`, which is gitignored.
- **Edit sources, not output.** `app/content.json` is written from `content/*.json`.

## Set up

Follow "Quick start" in `README.md`. Check each tool first and install only what is missing:

```bash
uv --version; node --version; ffmpeg -version | head -1; espeak-ng --version
rustup target list --installed | grep wasm32-unknown-unknown
wasm-bindgen --version      # must be 0.2.130, as pinned in crates/engine-web/Cargo.toml
```

`make setup` installs `espeak-ng`, `ffmpeg` and the Python packages. It uses Homebrew.

## Generate the audio

1. The user needs an ElevenLabs account and an API key with text-to-speech access:
   `cp .env.example .env.local`, then they set `ELEVENLABS_API_KEY`.
2. Check the voices in `content/voices.json`. The listed ones are native French voices from the
   ElevenLabs voice library, which needs a paid plan. To use others, replace the ids; keep the names
   that phrases refer to in their `voice` field, or change those fields too. `default` must be one of
   the listed names.
3. `make content-dry` prints `N texts, M to make, C characters to bill`. Report it and get approval.
4. `make content` writes `app/audio/<hash>.mp3` and `app/content.json`. It is resumable: existing
   clips are skipped, and it stops on quota or authentication errors. Run it again to continue.
5. Confirm that the last line reports every clip available (`n/n clips available`). Fix any `FAILED`
   lines and re-run.
6. `make timings` (optional, needs conda, installs about 1.6 GB) enables playback word by word.
7. `make` rebuilds the scoring data and serves http://localhost:8080. Ask the user to listen to a few
   cards and phrases: text-to-speech can mispronounce, especially single words.

Generate a few clips before the full set if the voice or model changed: add one or two phrases, run
the build, and have the user listen.

### Remake a clip

A file is named after its text, the first 12 hex digits of its SHA-1, so changing the voice or model
does not remake it. Delete the file and run `make content`:

```bash
python3 -c 'import hashlib,sys; print(hashlib.sha1(sys.argv[1].strip().encode()).hexdigest()[:12] + ".mp3")' "Salut !"
```

Remaking costs credits again. Delete only the clips the user asked about.

## Add phrases

Put the user's own phrases in `content/local/phrases.json`; create it if missing. Put a phrase in
`content/phrases.json` only if it is original and meant to be shared, and then add its id to
`card_coverage` for each of its cards.

```json
{
  "phrases": [
    {
      "id": "fr.phrase.local-boulangerie",
      "text": "Deux croissants, s'il vous plaît.",
      "source": {
        "work": { "en": "My phrases", "ru": "Мои фразы" },
        "character_or_artist": { "en": "at the bakery", "ru": "в булочной" },
        "year": null,
        "type": "everyday"
      },
      "difficulty": "easy",
      "slang_optional": false,
      "casual": false,
      "verified": false,
      "verification": { "level": "authored-not-checked", "note": "Written locally.", "url": null },
      "ipa": "dø kʁwasɑ̃ sil vu plɛ",
      "cards": ["fr.sound.eu-closed", "fr.rule.oi-oin"],
      "annotations": [
        {
          "span": "croissants",
          "pronunciation": "kʁwasɑ̃",
          "why": { "en": "oi = [wa]; final ts silent", "ru": "oi = [wa]; конечные ts не читаются" },
          "card": "fr.rule.oi-oin"
        }
      ],
      "translation": { "en": "Two croissants, please.", "ru": "Два круассана, пожалуйста." },
      "meanings": [
        { "term": "s'il vous plaît", "meaning": { "en": "please", "ru": "пожалуйста" } }
      ]
    }
  ]
}
```

- Ids are permanent, unique, lowercase ASCII with hyphens.
- Every card id must exist in `content/cards.json`.
- Each `span` is copied exactly from `text`.
- Every text the learner reads needs both `en` and `ru`, with no Cyrillic in `en`. The build checks
  this and writes nothing if it fails.
- Follow the IPA conventions in `content/README.md`. Tell the user that the IPA and translations you
  wrote are unchecked.
- An optional `voice` names an entry in `content/voices.json`.

Then generate the audio as above.

## Change cards or the language

Card fields are described in `content/README.md`. Card ids are permanent.

A new language is not only a content change. French is assumed in `tools/content/build-content.mjs`
(`languageCode`, the lead-in sentence for single words), `pronscore` (espeak voice, symbol map, word
timing models) and the id prefix `fr.`. Say so before starting.

## Test

```bash
make test          # Python, Rust and JavaScript unit tests
make parity        # browser and Python scorers agree; needs the audio
```

`make test-integration` uses the real model and the macOS `say` voice. Some of its tests are known to
fail (see `pronscore/README.md`).
