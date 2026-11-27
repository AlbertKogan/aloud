# French content: Stage 1 Cards and Stage 2 Phrases (draft 0.1)

Content for the fr-FR Language pack of Aloud, the reading and pronunciation app (see `../PROJECT-CORE.md`, `../GLOSSARY.md`).
Everything here is a **draft for hand-checking**. The Reference (TTS) decides what is correct; rules and IPA only explain it.

## Files

| File | What it is |
|---|---|
| `cards.json` | The complete ordered Stage 1 deck (62 Cards) + an index of all habit notes. Machine-readable. |
| `phrases.json` | 40 Stage 2 Phrases written for this app (everyday, slang and strong-language lines) + `card_coverage` (card id → phrase ids). |
| `voices.json` | ElevenLabs model, default voice and voice ids used to generate audio. |
| `local/phrases.json` | Optional, gitignored: your own Phrases, same schema, `{"phrases": […]}`. The build puts them before the shared ones. |
| `sources.md` | Research sources (phonology, reading rules, liaison, e caduc, prosody, Russian-speaker errors). |

To add Phrases or generate audio, follow [`../AGENTS.md`](../AGENTS.md).

## Languages

The app speaks English or Russian, never a mix. Every text the learner reads is written as `{"en": "…", "ru": "…"}`; below such a field is marked **L**. French (the subject), IPA and proper names of works stay plain strings.

- The two versions teach different learners. English text is written for English speakers (comparisons with English sounds, English-speaker habits, no Cyrillic); Russian text is written for Russian speakers.
- `tools/content/build-content.mjs` stops, without writing anything, if a text is untranslated, a language is missing, or the English contains Cyrillic.
- Interface strings are in `app/locales/en.js` and `ru.js`.

## Card schema (`cards.json` → `cards[]`)

| Field | Notes |
|---|---|
| `id` | Permanent id, never reused. |
| `kind` | `intro` · `sound` · `rule` · `sentence` · `appendix`. The intro Card has `blocks [{h (L), p (L), examples}]`. |
| `order` | Recommended position (0 = intro, then 1…62). Navigation is free. |
| `section` | **L.** Group heading (Foundations, Core vowels, The e family, …). |
| `title` | **L.** Short title. |
| `ipa` | Sound Cards only: the target sound(s). |
| `explanation` | **L.** Plain and short. |
| `how_to_produce` | **L.** Sound Cards. |
| `analogy` | **L.** A comparison with the learner's own language. Only for hard sounds; `null` for familiar ones ([i], [a], [u], [ɛ], [ɔ], [j], [ɲ], plain consonants). |
| `spellings` | Sound Cards: which letters produce the sound (`{text, ipa, example, note}`): `example` is French words, `note` (**L**) is prose, and `text` is **L** when it describes a position. |
| `minimal_pairs` | Sound Cards: `{a:{word,ipa}, b:{word,ipa}, note (L)}`. Words only, never isolated sounds. |
| `drill_words` | `{word, ipa, gloss (L)}` — words containing the sound/rule. |
| `examples` | `{text, ipa, note (L)}` |
| `exceptions` | Rule/sentence Cards: `{text, ipa, note (L), silent}`. A `text` that describes a pattern is **L** and gets no audio; `silent: true` replaces the IPA. |
| `practice_phrase` | Rule/sentence/appendix Cards: `{text, ipa, translation (L)}`. |
| `habit_notes` | `[{id, text (L)}]` — typical habits of a speaker of the learner's language, shown when feedback catches them. Not separate Cards. |
| `related` | Other Card ids. |
| `notes` | **L.** Optional caveats (variation, what the phoneme model may output). Shown on the Card. |

Top-level `habit_notes[]` lists every habit once with the Cards it is attached to (35 habits).

## Phrase schema (`phrases.json` → `phrases[]`)

`id`, `text`, `source {work, character_or_artist, year, type}`, `difficulty` (easy|medium|hard), `slang_optional` (true = slang-heavy optional extra), `casual` (casual speech, still in the main set), `verified` + `verification {level, note, url}`, optional `voice` (a voice name from `voices.json`), `ipa` (whole phrase), `cards` (every Card id it exercises), `annotations [{span, pronunciation, why (L), card}]`, `translation (L)`, `meanings [{term, meaning (L)}]`. `source.character_or_artist` is **L**; `source.work` is **L** only when it contains descriptive words.

## Id conventions

- Cards: `fr.<kind>.<slug>` — `fr.sound.y`, `fr.rule.final-consonants-careful`, `fr.sentence.liaison-mandatory`, `fr.appendix.ne-drop`. Sound slugs name the sound, not a letter (`fr.sound.eu-closed` = [ø], `fr.sound.hu` = [ɥ], `fr.sound.eh` = [ɛ]).
- Habit notes: `fr.habit.<slug>` — `fr.habit.in-as-an`, `fr.habit.y-as-yu`.
- Phrases: `fr.phrase.<source>-<keyword>` — `fr.phrase.daily-cafe`.
- Lowercase ASCII, hyphens. Ids are permanent: rename the title, never the id. A future German pack uses `de.`.

## IPA conventions (choices made — please confirm)

- **Standard Parisian (fr-FR), careful but natural speech.**
- **One open vowel /a/** — no /a/–/ɑ/ contrast (pâte = patte = [pat]); the contrast is practically gone in Paris.
- **Three nasal vowels /ɛ̃ ɑ̃ ɔ̃/** — un/brun use /ɛ̃/ (no /œ̃/), as in most Parisian speech.
- **Mid vowels kept apart:** /e/–/ɛ/, /o/–/ɔ/, /ø/–/œ/, mainly in stressed syllables. Unstressed ones vary in real speech; the Reference decides.
- **Schwa written /ə/**; in Paris it sounds like [ø]/[œ]. Feedback should accept [ə], [ø], [œ] for a pronounced schwa. Optional schwa: (ə); dropped schwa: omitted (`samedi` [samdi]).
- **/ʁ/** for r. **‿** = liaison (consonant written before it: `lez‿ami`). **.** = syllable break, used to show enchaînement. **ˈ** = stress (only on rhythm cards). **↗ ↘** = pitch (rise/fall), **‖** = pause.
- IPA is broad (phonemic-ish), no length marks, no devoicing diacritics.

## Card order logic

Foundations first (no vowel reduction, final stress, accents, silent final letters, plain consonants), then each sound immediately before the reading rules that use it: i/a/u/y → u-vs-ou; é/è/ə → e-letter, e-endings, ai/ei; o/ɔ → o-au-eau; ø/œ → eu-oeu; R, L; the three nasals → nasal spellings, nasal-or-not, -ent; glides j/w/ɥ → ill, i+vowel, oi; ʃ/ʒ, ɲ → consonant spellings, x, h; then linking (enchaînement, elision, liaison ×4, numbers), e caduc in speech, rhythm and intonation, and the optional casual/slang appendix. The accents card (#3) previews é/è before their sound Cards on purpose: it only tells you which letter means which sound.

## Hand-checking checklist

**IPA**
- [ ] Every `ipa` in cards.json (examples, drill words, minimal pairs, practice phrases) — especially: hôpital/hôtel (o vs ɔ), maison [mɛzɔ̃] vs [mezɔ̃], effet/essence/essayer ([e] vs [ɛ]), trop aimable [tʁop‿ɛmabl], appeler [aple], médecin [medsɛ̃]/[mɛtsɛ̃], réveiller [ʁeveje], cinq before a consonant.
- [ ] Phrase IPA vs the actual TTS Reference once audio exists: optional liaisons (c'est‿un, est‿invisible, gamins‿oubliés, allons‿enfants, sang‿impur), schwa drops (votre blanquette, Juste Leblanc, reconnaît, chemin), and `il y a` [ilija] vs [ilja]. Where they differ, update the Annotation to what the Reference does.
- [ ] Minimal pairs are real pairs in Parisian speech (patte/pâte, brun/brin, signe/cygne are intentionally homophones, marked as such).
- [ ] Phoneme-model symbol mapping: the espeak-style model may output [ɑ̃]/[ɒ̃], [r]/[ʁ], [ɐ], [ə] vs [ø] etc. A normalisation table is needed before Scores are meaningful.

**Translations and wording**
- [ ] Translations in both languages (`translation`, `meanings`, `gloss`).
- [ ] The English-speaker `analogy`, `how_to_produce`, sound explanations, `habit_notes` and the English intro: drafted from the Russian-speaker versions, not yet checked by a teacher.
- [ ] Habit ids `russian-word-stress` and `russian-intonation` are permanent ids; the English text under them describes English habits.

**Coverage**
- The shared Phrases exercise 39 of the 62 Cards in `card_coverage`. Phrases for the others are welcome.
