# Aloud (French Reading & Pronunciation App) — Project Core

Date: 2026-11-21. Terms are defined in `GLOSSARY.md`.

## Goal and scope

The app teaches one skill: reading any French text aloud with minimal accent, including words and sentences never seen before. It teaches pronunciation and reading rules, not the language itself.

- **User:** one person, a native Russian speaker. A personal tool.
- **Languages:** French first, German later. Adding a language means adding a Language pack, not rewriting the app.
- **Platforms:** browser on desktop and iPhone.
- **Shape:** two stages. Stage 1 builds the basics with Cards. Stage 2 is practice on Phrases.
- **Content is made ahead of time.** All content (Cards, Phrases, Reference audio, Annotations, meanings, translations) is made before the app ships and delivered as static files. The device generates nothing and needs no API key.

## Principles and non-goals

**Principles**

- **Feedback is the core.** Every read-aloud is checked. Without feedback the app has no point.
- **Explain, don't just show.** Any pronunciation can be traced back to the reading rule behind it.
- **The Reference decides what is correct.** Rules only explain it.
- **Russian analogies only where they help:** for sounds that are hard for a Russian speaker. Familiar sounds get none.
- **Standard speech is the target.** Casual speech and slang are an optional layer.
- **Interesting material.** Films, series, music and pop culture, not textbook dialogues.
- **Minimal.** Few screens, no clutter, start small.

**Non-goals for now**

- Spaced repetition
- Vocabulary or grammar courses
- Exam prep or everyday-situation practice
- Multiple users, accounts, gamification
- Importing material on the device (text, subtitles, audio)
- Original audio from films as a Reference

## Stage 1: Preparation with Cards

Stage 1 is one ordered deck of Cards that covers everything needed before reading real text. Navigation is free, with a recommended order and nothing locked. Cards are mixed so each sound comes just before the rules that use it. Every Card has a permanent id in the Language pack.

- **Sound Cards:** one sound, how to produce it (with a Russian analogy where it helps), and drills built only on words: hear the difference in word pairs, then say words that contain the sound.
- **Rule Cards:** one reading rule in plain words, with examples, exceptions, and a few words and a Phrase to read aloud.
- **Sentence-level Cards:** how words link and flow together in speech, plus rhythm and intonation.
- **Optional appendix:** casual speech and slang.

Progress is simple: Cards are marked done and can be revisited anytime. Typical Russian habits are not separate Cards. They show up as short notes when feedback catches them. The content of the deck is defined in separate research.

## Stage 2: Reading Phrases

Stage 2 is practice on Phrases. Each Phrase follows the same loop:

1. Read it aloud cold, with no hints.
2. Get feedback: the Score and the list of differences.
3. Reveal the Annotation: the Phrase marked with how it's pronounced and why. Every mark opens its Stage 1 Card by id.
4. Listen to the Reference, play your own recording against it, and try again.
5. Reveal the Russian translation and meanings of words and slang.

Translation comes last so the stage stays about reading.

- **Done** is the learner's own decision: when they can reproduce the Phrase accurately and without accent. The app never marks a Phrase done and has no pass threshold.
- **Material** is a built-in set of Phrases made ahead of time by a build script from text or subtitle files. Films, series, music and pop culture are the main sources. Slang-heavy material is an occasional extra.
- **Words.** A plain list of saved words with pronunciation, meaning and source Phrase. No drilling for now.

## Feedback

Feedback compares your recording with the Reference for the same Phrase. Both are always words or Phrases, never isolated sounds. The output is a strong hint, not a verdict.

**Reference:** generated speech (text-to-speech), made ahead of time, one fr-FR voice chosen by listening. The sound sequence of every Reference is also computed ahead of time by running the phoneme model on it.

**Sounds (first priority):** your recording goes through the phoneme model in the browser. The app compares the resulting sound sequence with the Reference's, not the raw audio, because the difference between voices, mics and rooms is larger than the difference between two vowels. The model removes the voice and keeps which sounds were said.

- **Score:** the number of Reference sounds you matched, out of the total, such as 38 of 41. It has no threshold.
- **Differences:** which sound in which word differs, and what you said instead. Each links to the Card for that sound or rule, with the Russian tip or habit note.
- **Uncovered differences:** a difference no Card explains goes to an "uncovered" list. It signals a missing Card.

**Melody and rhythm (later):** after sound feedback works, the two recordings are aligned in time and compared. Pitch curves are taken relative to each voice's own average, and syllable lengths are compared. The result shows where you fell instead of rising, stressed the wrong place, or rushed. It is always a rough guide: text-to-speech intonation is neutral, not native-like.

**Listening comparison:** you can play your own recording against the Reference and judge together with the Score.

**Role of the rules:** explanations only. Feedback doesn't depend on the rules being exactly right. When a rule and the Reference disagree, the Reference wins, and the Annotation shows what the Reference actually does.

**Attempts:** each Attempt keeps its Score and difference list as a small text record. The audio of the last 3 Attempts per Phrase is kept so you can compare. Older audio is deleted. The Score and differences of all Attempts stay, so you can see whether the same sound keeps coming up.

## Platform and architecture

The app is a backendless PWA: static files on free hosting (such as Cloudflare Pages), with everything running in the browser on desktop and iPhone. At runtime it calls no external service.

**Core split**

- **Engine:** language-independent. It records, runs the phoneme model on your recording, compares it with the Reference and shows feedback and Annotations.
- **Language pack:** all language-specific content: sounds, rules, Cards, Russian analogies, Phrases, Reference audio, Reference sound sequences, Annotations, meanings and translations. German later means a new pack.
- **Build step:** a script, run by the author, that produces a Language pack's content ahead of time. It uses text-to-speech, the phoneme model and an LLM through OpenRouter, runs the pronunciation rules, and writes static files.

**Where things run**

| Part | How |
| --- | --- |
| UI, recording, playback | Browser |
| Sound recognition on your recording | Phoneme model in the browser (WebAssembly / WebGPU), downloaded once and cached |
| Pitch and timing comparison (later) | Browser, light signal processing |
| Reference audio, Reference sounds, Annotations, meanings, translations | Build step, shipped as static files |
| Progress, saved words, Attempts | Local browser storage on each device |

**Trade-offs accepted**

- **No sync** between Mac and iPhone. Each device keeps its own data. Export/import of text records covers moving it.
- **Storage can be cleared by the system.** Request persistent storage and keep an export button for progress, saved words and Attempt records. Attempt audio is not exported.
- **Content quality is the main workload.** All Phrases, Annotations and Cards must be checked by hand before shipping.

**Fallback:** if the phoneme model is too slow or heavy on the iPhone, add one small cloud function for sound recognition only. Everything else stays in the browser. It would need protection (passkey or shared secret).

## Decisions

Each is validated during the first build.

**Sound recognition: a self-hosted multilingual phoneme model.** A wav2vec2 model fine-tuned to output IPA, such as [wav2vec2-xlsr-53-espeak-cv-ft](https://huggingface.co/facebook/wav2vec2-xlsr-53-espeak-cv-ft), runs in the browser. Alternatives were ruled out:

- Azure Pronunciation Assessment returns no phoneme names for fr-FR ([source](https://learn.microsoft.com/en-us/answers/questions/1681367/phonemes-are-not-available-for-pronunciation-recog)), so it can't say which sound was wrong.
- OpenRouter's [transcription endpoint](https://openrouter.ai/blog/announcements/announcing-audio-apis) returns words, not sounds.

Risk: accuracy on non-native speech. Test it on your own recordings first. If it's too noisy, fine-tuning comes later.

**Text-to-speech: OpenRouter, run once at build time.** OpenRouter has a [speech endpoint](https://openrouter.ai/docs/features/multimodal/tts) with several TTS models. Audio for all words and Phrases is generated once and shipped as static files. Sounds are practiced only through words, so all Reference audio is ordinary words and Phrases, which TTS handles well. Voice: one fr-FR voice, chosen by listening.

**Reference: always generated speech.** There are no film clips, so noisy or overlapping original audio is never a Reference. Subtitles are a text source only.

**Word meanings and translations: LLM via OpenRouter, at build time.** Meanings come from the LLM in the context of the Phrase, which handles slang and idioms better than a dictionary. They are saved with the Phrase and need no API call on the device.

**iPhone PWA: works, with known quirks.** Microphone access in installed PWAs has been supported since iOS 13 ([firt.dev](https://firt.dev/notes/pwa-ios/)). WebKit has a history of standalone-only microphone bugs, and recent iOS versions degrade audio playback while the mic is open ([bug](https://bugs.webkit.org/show_bug.cgi?id=311451), [bug](https://bugs.webkit.org/show_bug.cgi?id=326286)). Rules: never play and record at the same time, turn echo cancellation off for recordings (cleaner for analysis too), and don't rely on the browser's built-in speech recognition. Test on the iPhone from the first prototype.

**Authentication and API key: none.** The site is public static files with nothing secret. No key is stored on any device, because nothing calls an external service at runtime. The OpenRouter key lives only with the author's build step.

## Next steps

1. Research the content: sounds, reading rules, Card order, Russian analogies.
2. Test the phoneme model in the browser on the iPhone, with your own French recordings: speed, memory, accuracy.
3. Build the build step for one Phrase: text → Reference audio → Reference sounds → Annotation.
4. Build the smallest loop: one Phrase → record on iPhone → Score and differences.
