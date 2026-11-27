// Read aloud: the reference and your take as two waveforms, plus the record dock.
import * as sound from "./sound.js";
import { createWave } from "./waveform.js";
import { createRecorder } from "./recorder.js";
import * as scoring from "./scoring/client.js";
import { h, icon, animate, openSheet } from "./ui.js";
import { t, number, errorText } from "./i18n.js";

// text -> {url, blob, runs, results, errors, animated, shown} (this session only)
const mine = new Map();

// Timings of the reference clips, in chunks (built by `make timings`; optional).
const timings = fetch("word-timings.json").then((r) => (r.ok ? r.json() : {})).catch(() => ({}));

const GATES = ["too_short", "too_long", "too_quiet", "clipped"];
const DEBUG = new URLSearchParams(location.search).has("debug"); // shows the engine's raw report

const named = (p) => {
  const status = t("status." + p.status);
  return p.points == null ? status : t("sound.points", { status, points: p.points });
};
const counted = (judged) => t("score.counted", judged);
const engineName = (engine) => t("engine." + engine);

// Worst sound wins: one wrong sound marks the whole chunk.
function statusOf(words) {
  const all = words.flatMap((w) => w.phonemes.map((p) => p.status));
  return ["wrong", "close", "correct"].find((s) => all.includes(s)) || null;
}

// Where each chunk sits in the learner's recording, if the report says.
// The last word runs to the end, because alignment cuts its final sound short.
function mySegments(report, ref) {
  if (report?.status !== "ok") return [];
  const w = report.words;
  const chunks = ref?.chunks && w.length === ref.words.length ? ref.chunks : w.map((x, i) => ({ first: i, last: i, label: x.text }));
  return chunks
    .map((c) => ({
      label: c.label,
      first: c.first,
      words: w.slice(c.first, c.last + 1),
      start: w[c.first].start,
      end: w[c.last].end,
      openEnd: c.last === w.length - 1,
      status: statusOf(w.slice(c.first, c.last + 1)),
    }))
    .filter((s) => s.start != null && s.end != null);
}

export function createPractice(text, clip, heading = "h3") {
  let alive = true;
  let ref = null; // timings of the reference clip
  let refReady = false;
  const note = h("div", { class: "note", "aria-live": "polite" });
  const say = (...kids) => note.replaceChildren(...kids.flat());
  const problem = (message) => say(h("p", { class: "warn" }, message));
  const failed = (e) => alive && problem(`${t("practice.playbackFailed")} ${errorText(e)}`);

  // ---- lanes ----
  function lane(kind, title, playLabel, url, onWord) {
    const playButton = h("button", { type: "button", class: "round play", "aria-label": playLabel }, icon("play"));
    const extra = h("div", { class: "lane-extra" });
    const wave = createWave({
      name: title,
      onWord,
      onPlay: (span, onProgress) => url() && sound.play(url(), span, onProgress).catch(failed),
      onLoop: (span, onProgress) => url() && sound.loop(url(), span, onProgress).catch(failed),
      onRelease: () => sound.stop(),
    });
    playButton.onclick = () => sound.play(url(), undefined, wave.onProgress).catch(failed);
    const empty = h("p", { class: "lane-empty" });
    const el = h("section", { class: "lane " + kind }, h("div", { class: "lane-head" }, playButton, h(heading, {}, title), extra), h("div", { class: "lane-body" }, wave.el, empty));
    return { el, wave, playButton, extra, empty };
  }

  const reference = lane("ref", t("practice.reference"), t("practice.playReference"), () => clip);
  const you = lane("you", t("practice.you"), t("practice.playYou"), () => mine.get(text)?.url, (i) => wordSheet(i));
  reference.playButton.disabled = !clip;
  reference.empty.textContent = clip ? "" : t("practice.noReference");

  const ab = h("button", { type: "button", class: "round ab", "aria-label": `${t("practice.compareShort")}: ${t("practice.compare")}`, title: t("practice.compare") }, icon("play"), h("span", {}, t("practice.compareShort")));

  async function compare() {
    const entry = mine.get(text);
    if (!entry) return;
    if (clip) {
      if (!(await sound.play(clip, undefined, reference.wave.onProgress))) return;
      const turn = sound.current();
      await new Promise((r) => setTimeout(r, 250));
      if (!alive || turn !== sound.current()) return; // something else happened in the pause
    }
    await sound.play(entry.url, undefined, you.wave.onProgress);
  }
  ab.onclick = () => compare().catch(failed);

  // ---- sheets ----
  const heard = (word, p) =>
    t("sound.heard", { sound: p.expected, word: word.text, result: named(p), heard: p.heard ? "/" + p.heard + "/" : t("sound.nothing") }) +
    (p.best_competitor ? t("sound.competitor", { sound: p.best_competitor }) : "") + "." +
    (p.status === "unjudged" ? " " + t("sound.unjudged") : "");

  // The reference span covering the same words, if the reference has timings for them.
  function theirSpan(segment) {
    const i = reference.wave.segments.findIndex((s) => s.first === segment.first && s.label === segment.label);
    return i < 0 ? null : reference.wave.span(i, i);
  }

  function wordSheet(index) {
    const segment = you.wave.segments[index];
    const entry = mine.get(text);
    if (!segment || !entry) return false;
    const mySpan = you.wave.span(index, index);
    const theirs = theirSpan(segment);
    const playMine = () => sound.play(entry.url, mySpan, you.wave.onProgress);
    const playRef = () => sound.play(clip, theirs, reference.wave.onProgress);
    const button = (label, enabled, run, kind = "") => h("button", { type: "button", class: "pill " + kind, disabled: !enabled, onclick: () => run().catch(failed) }, icon("play"), label);
    const detail = h("p", { class: "detail", "aria-live": "polite" }, t("sound.tap"));
    const sounds = segment.words.map((w) =>
      h("div", { class: "sheet-word" }, h("div", { class: "sheet-word-head" }, h("b", { lang: "fr" }, w.text), h("span", {}, w.score == null ? "–" : String(w.score))),
        h("div", { class: "phonemes" },
          w.phonemes.map((p) => h("button", { type: "button", class: "ph " + p.status, "aria-label": p.expected + ", " + t("status." + p.status), onclick: () => (detail.textContent = heard(w, p)) }, p.expected))),
        w.extra.length ? h("p", { class: "mut" }, t("sound.extra", { sounds: w.extra.join(" ") })) : null),
    );
    const sheet = openSheet(segment.label,
      h("div", { class: "pills" },
        button(t("sheet.reference"), theirs, playRef, "ref"),
        button(t("sheet.mine"), true, playMine),
        button(t("sheet.both"), theirs, async () => (await playRef()) && playMine())),
      sounds, detail);
    sheet.addEventListener("gone", () => sound.stop());
    playMine().catch(failed);
    return true;
  }

  function scoreSheet(entry, engine) {
    const { report } = entry.results[engine];
    const row = (label, v) => v != null && h("div", { class: "metric" }, h("span", {}, label), h("meter", { min: "0", max: "100", value: String(v), "aria-label": label }), h("b", {}, String(v)));
    openSheet(t("score.title", { name: engineName(engine) }),
      row(t("score.score"), report.judged.score), row(t("score.completeness"), report.completeness), row(t("score.intonation"), report.intonation), row(t("score.rhythm"), report.rhythm),
      h("p", {}, counted(report.judged)),
      h("p", { class: "mut" }, t("score.old", { value: report.accuracy ?? "–" })),
      h("p", { class: "mut" }, t("score.hint")),
      h("p", { class: "legend" }, ["correct", "close", "wrong", "unjudged"].map((s) => h("span", { class: s }, t("status." + s)))),
      DEBUG && h("details", { class: "mut" }, h("summary", {}, t("score.raw")), h("pre", {}, JSON.stringify(report, null, 2))));
  }

  // ---- scoring ----
  let has = null; // which engines work on this page
  let mode = null;
  let turn = 0; // makes an older showScore stop drawing
  // ---- state ----
  function sync() {
    const entry = mine.get(text);
    you.playButton.disabled = ab.disabled = !entry;
    you.el.classList.toggle("has-take", Boolean(entry));
    you.empty.textContent = entry ? "" : t("practice.empty");
  }

  // One chip per engine; the pressed one colours the waveform. A second tap opens its details.
  function drawScore(entry) {
    const engines = scoring.enginesOf(mode);
    const scored = engines.filter((e) => entry.results[e]?.report.status === "ok");
    const shown = scored.includes(entry.shown) ? entry.shown : scored[0];
    const labelled = engines.length > 1;

    you.extra.replaceChildren(...engines.map((engine) => {
      const result = entry.results[engine];
      const name = engineName(engine);
      if (!result) {
        if (entry.errors[engine]) return null;
        if (waitsFor(engine)) return h("span", { class: "scoring" }, t("score.waiting"));
        return h("span", { class: "scoring" }, labelled ? name + "…" : t("score.running"));
      }
      const { report, seconds } = result;
      const value = report.judged?.score;
      if (report.status !== "ok" || value == null) return null;
      const figure = h("b", {}, String(value));
      const chip = h("button", {
        type: "button",
        class: "score",
        "aria-pressed": labelled ? String(engine === shown) : null,
        "aria-label": t("score.aria", { name, value, seconds: number(seconds, 1) }),
        onclick: () => {
          if (engine === shown) return scoreSheet(entry, engine);
          entry.shown = engine;
          drawScore(entry);
        },
      }, figure, h("span", {}, labelled ? name : t("score.caption"), h("span", { class: "seconds" }, ` · ${t("score.seconds", { seconds: number(seconds, 1) })}`)),
        engine === shown && icon("next")); // the shown score opens its details
      if (!entry.animated.has(engine)) {
        entry.animated.add(engine);
        animate(chip, { scale: [0.6, 1] }, { type: "spring", bounce: 0.5, duration: 0.5 });
        animate(0, value, { duration: 0.6, ease: "easeOut", onUpdate: (v) => (figure.textContent = String(Math.round(v))) });
      }
      return chip;
    }).filter(Boolean));

    you.wave.setSegments(shown ? mySegments(entry.results[shown].report, ref) : []);
    const notes = [];
    for (const engine of engines) {
      const prefix = labelled ? engineName(engine) + ": " : "";
      const status = entry.results[engine]?.report.status;
      if (entry.errors[engine])
        notes.push(h("p", { class: "warn" }, prefix + `${t("score.failed")} ${errorText(entry.errors[engine])}`),
          h("button", { type: "button", class: "pill", onclick: () => showScore() }, t("score.retry")));
      else if (status && status !== "ok") notes.push(h("p", { class: "warn" }, prefix + t("gate." + (GATES.includes(status) ? status : "other"))));
    }
    if (shown) {
      const { judged, warnings } = entry.results[shown].report;
      notes.push(h("p", { class: "mut" }, judged.score == null ? t("score.cannotJudge") : counted(judged)));
      if (!judged.withReference) notes.push(h("p", { class: "warn" }, t("score.noReference")));
      // a weak reference is already handled: its weak sounds are not judged
      notes.push(warnings.filter((w) => w.code !== "reference_mismatch").map((w) => h("p", { class: "warn" }, t(w.code === "text_mismatch" ? "warn.text_mismatch" : "warn.other"))));
    }
    if (engines.some((e) => waitsFor(e) && !entry.results[e] && !entry.errors[e])) notes.push(h("p", { class: "mut" }, t("score.saved")));
    say(notes.flat());
  }

  const waitsFor = (engine) => engine === "browser" && !scoring.isLoaded();

  // With no take yet: say that a score will not come straight away.
  const notReady = () => {
    if (scoring.enginesOf(mode).some(waitsFor)) say(h("p", { class: "mut" }, t("score.notReady")));
    else say();
  };

  async function showScore() {
    const current = ++turn;
    has ||= await scoring.available;
    const entry = mine.get(text);
    if (!alive) return;
    mode = scoring.modeFor(has);
    if (!entry) return notReady();
    if (!mode) return say(h("p", { class: "mut" }, t("score.off")));
    // a newer take, another mode, or the microphone open again, makes this run stale
    const stale = () => !alive || turn !== current || mine.get(text) !== entry || recorder.state !== "idle";
    // one engine after the other, so that they do not slow each other down
    for (const engine of scoring.enginesOf(mode)) {
      if (entry.results[engine]) continue;
      delete entry.errors[engine];
      drawScore(entry);
      entry.runs[engine] ||= scoring.score(engine, text, entry.blob, clip);
      try {
        entry.results[engine] = await entry.runs[engine];
      } catch (e) {
        entry.runs[engine] = null;
        entry.errors[engine] = e;
      }
      await timings;
      if (stale()) return;
    }
    if (!stale()) drawScore(entry);
  }

  async function showTake() {
    const entry = mine.get(text);
    sync();
    you.wave.setSegments([]);
    if (!entry) return you.wave.setBuffer(null);
    try {
      const buffer = await sound.load(entry.url);
      if (alive && mine.get(text) === entry && recorder.state === "idle") you.wave.setBuffer(buffer);
    } catch (e) {
      if (alive) problem(`${t("practice.openFailed")} ${errorText(e)}`);
    }
  }

  const busy = (on) => {
    el.classList.toggle("recording", on);
    reference.el.inert = on; // no playback while the mic is open
    you.el.inert = on;
  };

  const recorder = createRecorder({
    side: ab,
    onStart() {
      if (!alive) return;
      busy(true);
      say();
      you.extra.replaceChildren();
      you.empty.textContent = "";
      you.wave.setSegments([]);
      you.wave.setLive([]);
    },
    onLevel: (levels) => you.wave.setLive(levels),
    async onTake(blob) {
      if (!alive) return;
      busy(false);
      const old = mine.get(text);
      if (old) {
        URL.revokeObjectURL(old.url);
        sound.forget(old.url);
      }
      mine.set(text, { url: URL.createObjectURL(blob), blob, runs: {}, results: {}, errors: {}, animated: new Set() });
      you.wave.setLive(null);
      const shown = showTake();
      await shown;
      showScore();
      if (alive && recorder.state === "idle") compare().catch(failed);
    },
    onDiscard() {
      if (!alive) return;
      busy(false);
      you.wave.setLive(null);
      showTake().then(showScore);
    },
  });

  // ---- first paint ----
  const key = (label, ...keys) => h("span", {}, keys.map((k) => h("kbd", {}, k)), label);
  const keys = h("p", { class: "keys" }, key(t("practice.reference"), "1"), key(t("practice.you"), "2"), key(t("practice.compareShort"), "3"), key(t("common.pager"), "←", "→"));
  const el = h("div", { class: "practice" }, reference.el, you.el, note, h("p", { class: "tip" }, t("practice.tip")), keys);
  sync();
  let phase = null;
  const unfollow = scoring.onModel((model) => {
    if (model.phase === phase) return; // only the percentage moved
    phase = model.phase;
    if (!alive || !mode || recorder.state !== "idle") return;
    const entry = mine.get(text);
    if (!entry) return notReady();
    if (entry.results.browser) return;
    if (phase === "ready" && entry.errors.browser) {
      delete entry.errors.browser; // it loaded after all: score the take
      showScore();
    } else drawScore(entry);
  });
  scoring.available.then((found) => {
    if (!alive) return;
    has = found;
    mode = scoring.modeFor(has);
    // load the model early, but only for someone who asked for browser scoring
    if (scoring.enginesOf(mode).includes("browser")) scoring.preload();
    if (!mine.has(text)) notReady();
  });
  if (clip) {
    sound.load(clip).then(
      (buffer) => alive && ((refReady = true), reference.wave.setBuffer(buffer)),
      (e) => alive && (reference.empty.textContent = `${t("practice.referenceFailed")} ${errorText(e)}`),
    );
  }
  timings.then((all) => {
    if (!alive) return;
    const found = all[text.trim()];
    // skip timings made for another clip
    if (!found?.chunks || !clip?.endsWith("/" + found.clip)) return;
    ref = found;
    reference.wave.setSegments(found.chunks.map((c) => ({ label: c.label, first: c.first, start: c.start, end: c.end })));
  });
  if (mine.has(text)) showTake().then(showScore);

  return {
    el,
    dock: recorder.el,
    recorder,
    playReference: () => refReady && reference.playButton.click(),
    playMine: () => mine.has(text) && you.playButton.click(),
    compare: () => compare().catch(failed),
    destroy() {
      alive = false;
      unfollow();
      recorder.destroy();
      reference.wave.destroy();
      you.wave.destroy();
    },
  };
}
