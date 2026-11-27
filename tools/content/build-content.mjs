// Build step for the app: collects every text that needs audio from content/cards.json + content/phrases.json,
// generates one mp3 per unique text with ElevenLabs (a native French voice), and writes app/content.json.
// Phrases in content/local/phrases.json (gitignored) are added to the shared ones. Voices: content/voices.json.
// Run from the repo root:  node --env-file=.env.local tools/content/build-content.mjs [--dry]
// Resumable: existing app/audio/<hash>.mp3 files are skipped. Stops cleanly on quota errors.
import { ElevenLabsClient } from "@elevenlabs/elevenlabs-js";
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
const audioDir = join(root, "app", "audio");
const dry = process.argv.includes("--dry");
// A lone word gives the model no language to go on (it read "bas" as English), so lead in with French.
const WORD_CONTEXT = "Écoutez bien et répétez ce mot français :";

const readJson = (...parts) => JSON.parse(readFileSync(join(root, "content", ...parts), "utf8"));
const cardsDoc = readJson("cards.json");
const localFile = join(root, "content", "local", "phrases.json");
const localPhrases = existsSync(localFile) ? readJson("local", "phrases.json").phrases : [];
const phrases = [...localPhrases, ...readJson("phrases.json").phrases];
const ids = phrases.map((p) => p.id);
const repeated = ids.filter((id, i) => ids.indexOf(id) !== i);
if (repeated.length) throw new Error(`phrase id used twice: ${repeated.join(", ")}`);

// A phrase may name a voice from content/voices.json in its `voice` field; every other new clip uses the
// default. Clips that already exist are never remade.
const { model: MODEL_ID, default: DEFAULT_VOICE, voices: VOICES } = readJson("voices.json");
if (!VOICES[DEFAULT_VOICE]) throw new Error(`content/voices.json: default voice "${DEFAULT_VOICE}" is not listed`);
const VOICE = VOICES[DEFAULT_VOICE];

// Text the learner reads is {en, ru} (see content/README.md). A missing or mixed one stops the build.
const LANGS = ["en", "ru"];
const TRANSLATED = new Set(["section", "title", "explanation", "how_to_produce", "analogy", "note", "notes", "gloss", "translation", "meaning", "why", "h", "p"]);
const problems = [];
function check(value, path, key) {
  if (Array.isArray(value)) return value.forEach((v, i) => check(v, `${path}[${v?.id ?? i}]`, key));
  if (value && typeof value === "object") {
    if (!LANGS.some((l) => l in value)) return Object.entries(value).forEach(([k, v]) => check(v, `${path}.${k}`, k));
    for (const l of LANGS) if (typeof value[l] !== "string" || !value[l].trim()) problems.push(`${path}: no "${l}" text`);
    if (/\p{Script=Cyrillic}/u.test(value.en)) problems.push(`${path}: Cyrillic in the English text`);
  } else if (typeof value === "string" && TRANSLATED.has(key)) problems.push(`${path}: not translated`);
}
// verification.note is for authors and never shown
check(cardsDoc.cards, "cards");
check(phrases.map(({ verification, ...shown }) => shown), "phrases");
if (problems.length) {
  console.error(problems.join("\n"));
  throw new Error(`${problems.length} translation problems, nothing written`);
}

const texts = new Set();
// an {en, ru} text describes a pattern; it is not French and gets no clip
const add = (s) => typeof s === "string" && s.trim() && texts.add(s.trim());
for (const p of phrases) add(p.text);
for (const c of cardsDoc.cards) {
  (c.drill_words ?? []).forEach((d) => add(d.word));
  (c.minimal_pairs ?? []).forEach((m) => { add(m.a.word); add(m.b.word); });
  (c.examples ?? []).forEach((e) => add(e.text));
  (c.exceptions ?? []).forEach((e) => add(e.text));
  add(c.practice_phrase?.text);
  (c.blocks ?? []).forEach((b) => (b.examples ?? []).forEach((e) => add(e.text)));
}

const voiceOf = new Map();
for (const p of phrases) {
  if (!p.voice) continue;
  if (!VOICES[p.voice]) throw new Error(`unknown voice "${p.voice}" in ${p.id}`);
  voiceOf.set(p.text.trim(), VOICES[p.voice]);
}

const fileOf = (t) => createHash("sha1").update(t).digest("hex").slice(0, 12) + ".mp3";
const audio = Object.fromEntries([...texts].map((t) => [t, fileOf(t)]));

const todo = [...texts].filter((t) => !existsSync(join(audioDir, audio[t])));
const chars = todo.reduce((n, t) => n + t.length, 0);
console.log(`${texts.size} texts, ${todo.length} to make, ${chars} characters to bill`);

function toMp3(input, args) {
  return spawnSync("ffmpeg", ["-y", "-loglevel", "error", ...args, "-i", "pipe:0", "-ac", "1", "-b:a", "64k", "-f", "mp3", "pipe:1"], { input, maxBuffer: 64 << 20 });
}

mkdirSync(audioDir, { recursive: true });
let stop = false, done = 0;
if (!dry) {
  const client = new ElevenLabsClient();
  const queue = [...todo];
  const worker = async () => {
    while (!stop && queue.length) {
      const t = queue.shift();
      const out = join(audioDir, audio[t]);
      try {
        const stream = await client.textToSpeech.convert(voiceOf.get(t) ?? VOICE, {
          ...(/\s/.test(t) ? { text: t } : { text: t + ".", previousText: WORD_CONTEXT }),
          modelId: MODEL_ID, languageCode: "fr", outputFormat: "pcm_16000",
        });
        const chunks = [];
        for await (const c of stream) chunks.push(c);
        const ff = toMp3(Buffer.concat(chunks), ["-f", "s16le", "-ar", "16000", "-ac", "1"]);
        if (ff.status !== 0) throw new Error("ffmpeg: " + ff.stderr);
        writeFileSync(out, ff.stdout);
        if (++done % 25 === 0) console.log(`${done}/${todo.length}`);
      } catch (e) {
        const msg = String(e.message ?? e);
        if (/concurrent|rate_limit/i.test(msg)) { queue.push(t); await new Promise((r) => setTimeout(r, 3000)); continue; }
        console.error(`FAILED "${t}": ${msg.slice(0, 300)}`);
        if (/quota|credit|401|402/i.test(msg + (e.statusCode ?? ""))) { stop = true; console.error("quota/auth problem, stopping; re-run to resume"); }
      }
    }
  };
  await Promise.all([worker(), worker()]); // account limit: 2 concurrent requests
}

// app/content.json: only texts that actually have a file are listed.
const have = Object.fromEntries(Object.entries(audio).filter(([, f]) => existsSync(join(audioDir, f))));
writeFileSync(join(root, "app", "content.json"), JSON.stringify({ cards: cardsDoc.cards, phrases, audio: have }));
// The app expects this file; `make timings` fills it in once there is audio.
const timings = join(root, "app", "word-timings.json");
if (!existsSync(timings)) writeFileSync(timings, "{}");
console.log(`wrote app/content.json (${Object.keys(have).length}/${texts.size} clips available), generated ${done}`);
