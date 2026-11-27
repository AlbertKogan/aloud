// Stage 1 (Cards) + Stage 2 (Phrases). Listen to the reference, record yourself, compare by ear,
// the whole phrase or part by part.
import * as sound from "./sound.js";
import { createPractice } from "./practice.js";
import * as scoring from "./scoring/client.js";
import * as offline from "./offline.js";
import { h, icon, animate, scrollBehavior } from "./ui.js";
import { LANGS, lang, setLang, t, errorText, localize } from "./i18n.js";

let raw = null; // content.json, with every language
let C = null; // the content in the current language
let practice = null; // the read-aloud block of the current page
let watching = []; // observers to drop on the next page
let shown = null; // the list page on screen, if any
const main = document.getElementById("main");
const dockSlot = document.getElementById("dock");
const scrolls = new Map(); // list page -> scroll position

// ---- progress (localStorage, best effort) ----
const doneSet = (() => {
  try {
    return new Set(JSON.parse(localStorage.getItem("done") || "[]"));
  } catch {
    return new Set();
  }
})();
const saveDone = () => {
  try {
    localStorage.setItem("done", JSON.stringify([...doneSet]));
  } catch {}
};

// ---- audio ----
const clip = (text) => C.audio[text.trim()] && "audio/" + C.audio[text.trim()];

// Round button for any text that has a clip; the ring fills while it plays.
function playBtn(text, onProgress) {
  const url = clip(text);
  const button = h("button", { type: "button", class: "round play", "aria-label": t("common.play", { name: text }), disabled: !url }, icon("play"));
  button.onclick = async () => {
    try {
      sound.unlock();
      const { duration } = await sound.load(url);
      await sound.play(url, undefined, (t) => {
        button.classList.toggle("playing", t != null);
        button.style.setProperty("--p", t == null ? 0 : t / duration);
        onProgress?.(t);
      });
    } catch (e) {
      button.title = `${t("practice.playbackFailed")} ${errorText(e)}`;
      button.setAttribute("aria-label", `${t("common.play", { name: text })}. ${button.title}`);
      button.classList.add("broken");
    }
  };
  return button;
}

// ---- shared pieces ----
const cards = () => [...C.cards].sort((a, b) => a.order - b.order);
const cardById = (id) => C.cards.find((c) => c.id === id);
const cardLink = (id) => {
  const c = cardById(id);
  return c ? h("a", { href: "#/card/" + id }, c.title) : id;
};
const ipa = (s) => s && h("span", { class: "ipa" }, "/" + s + "/");
const french = (tag, props, ...kids) => h(tag, { ...props, lang: "fr" }, ...kids);
const block = (title, ...kids) => h("section", { class: "block" }, h("h2", {}, title), kids);
// The whole tile is worth tapping, not only its button.
const tapThrough = (e) => !e.target.closest("button, a") && e.currentTarget.querySelector("button").click();

function doneButton(id) {
  const button = h("button", { type: "button", class: "done-toggle", "data-done": id });
  const paint = (b) => {
    const on = doneSet.has(id);
    b.setAttribute("aria-pressed", String(on));
    b.replaceChildren(icon("check"), t(on ? "common.done" : "common.markDone"));
  };
  button.onclick = () => {
    doneSet.has(id) ? doneSet.delete(id) : doneSet.add(id);
    saveDone();
    main.querySelectorAll(".done-toggle").forEach(paint); // a card page has two
    animate(button, { scale: [0.85, 1] }, { type: "spring", bounce: 0.5, duration: 0.4 });
  };
  paint(button);
  return button;
}

function toolbar(list, id, position) {
  return h("div", { class: "toolbar" },
    h("a", { class: "back", href: "#/" + list, "aria-label": t(list + ".back") }, icon("back"), h("span", {}, t("tab." + list))),
    h("span", { class: "mut" }, position),
    doneButton(id));
}

function pager(prev, next) {
  const link = (item, dir) =>
    item
      ? h("a", { class: "page " + dir, href: item.href, "data-dir": dir }, dir === "prev" && icon("back"),
          h("span", {}, item.caption && h("small", {}, item.caption), item.label), dir === "next" && icon("next"))
      : h("span");
  return h("nav", { class: "pager", "aria-label": t("common.pager") }, link(prev, "prev"), link(next, "next"));
}

// One line saying whether the app can be used without a network.
function offlineStatus() {
  const text = h("span", { role: "status" });
  const retry = h("button", { type: "button", class: "pill", onclick: () => offline.save() }, t("model.retry"));
  const el = h("div", { class: "offline mut" }, text, retry);
  const unfollow = offline.onOffline(({ phase, percent, scoring }) => {
    const next = t(phase === "ready" ? (scoring ? "offline.ready" : "offline.noScoring") : "offline." + phase, { percent });
    if (text.textContent !== next) text.textContent = next;
    retry.hidden = phase !== "incomplete";
  });
  watching.push({ disconnect: unfollow });
  return el;
}

// ---- views ----
// What a card shows on its tile: its sound if that is short, else its number in the deck.
function tile(c) {
  const short = c.ipa && c.ipa.length <= 5;
  return h("span", { class: "tile" + (short ? " ipa" : "") }, short ? c.ipa : String(c.order));
}

function viewCards() {
  const all = cards();
  const done = all.filter((c) => doneSet.has(c.id)).length;
  const next = all.find((c) => !doneSet.has(c.id));
  const sections = new Map();
  for (const c of all) sections.set(c.section, [...(sections.get(c.section) || []), c]);
  const doneIn = (group) => group.filter((c) => doneSet.has(c.id)).length;
  const hero = h("div", { class: "hero" },
    h("h1", {}, t("tab.cards")),
    h("p", { class: "mut" }, t("cards.progress", { done, total: all.length })),
    h("div", { class: "journey", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": String(all.length), "aria-valuenow": String(done), "aria-label": t("cards.progressLabel") },
      [...sections.values()].map((group) => h("span", { style: `flex:${group.length}` }, h("i", { style: `width:${(100 * doneIn(group)) / group.length}%` })))),
    // how a lesson goes, for someone who has not finished one yet
    !done && h("ol", { class: "steps" }, ["listen", "record", "compare"].map((step) => h("li", {}, h("b", {}, t(`steps.${step}`)), h("small", {}, t(`steps.${step}Text`))))),
    next && h("a", { class: "continue", href: "#/card/" + next.id }, tile(next),
      h("span", { class: "t" }, h("small", {}, t(done ? "cards.continue" : "cards.start")), next.title),
      h("span", { class: "go" }, icon("next"))),
    offlineStatus());
  return [hero, [...sections].map(([name, group]) =>
    h("section", { class: "block" },
      h("div", { class: "section-head" }, h("h2", {}, name),
        h("span", { class: "count" + (doneIn(group) === group.length ? " full" : "") }, `${doneIn(group)}/${group.length}`)),
      h("ul", { class: "list deck" }, group.map((c) => {
        const done = doneSet.has(c.id);
        return h("li", {}, h("a", { class: "row-card" + (c === next ? " is-next" : ""), href: "#/card/" + c.id },
          tile(c),
          h("span", { class: "t" }, c.title, h("small", {}, t("kind." + c.kind))),
          done ? h("span", { class: "tick", role: "img", "aria-label": t("common.done") }, icon("check"))
            : c.ipa && c.ipa.length <= 5 ? h("span", { class: "num" }, String(c.order)) : null));
      }))))];
}

function line(item) {
  const text = item.text || item.word;
  return h("div", { class: "line", onclick: tapThrough },
    playBtn(text),
    h("div", { class: "t" },
      // a few exceptions describe a pattern instead of giving a French word, and have no clip
      clip(text) ? french("span", { class: "word-text" }, text) : h("span", { class: "word-text" }, text), " ", ipa(item.ipa),
      item.silent && h("span", { class: "mut" }, t("common.silent")),
      (item.note || item.gloss) && h("small", {}, item.note || item.gloss)));
}

function viewCard(id) {
  const c = cardById(id);
  if (!c) return [h("p", {}, t("cards.notFound"), " ", h("a", { href: "#/cards" }, t("cards.back")))];
  const sorted = cards();
  const i = sorted.indexOf(c);
  const out = [
    toolbar("cards", c.id, t("common.of", { n: i + 1, total: sorted.length })),
    h("div", { class: "hero card-head" },
      c.ipa && h("div", { class: "hero-ipa ipa" + (c.ipa.length > 8 ? " long" : "") }, c.ipa),
      h("div", {}, h("h1", {}, c.title), h("p", { class: "mut" }, `${c.section}, ${t("kind." + c.kind)}`))),
  ];
  const lines = (items) => h("div", { class: "lines" }, items.map(line));
  if (c.kind === "intro") {
    for (const b of c.blocks) out.push(block(b.h, h("p", { class: "pre" }, b.p), b.examples?.length ? lines(b.examples) : null));
  } else {
    out.push(h("div", { class: "block" }, h("p", { class: "pre lead" }, c.explanation)));
    if (c.how_to_produce) out.push(block(t("card.howTo"), h("p", { class: "pre" }, c.how_to_produce)));
  }
  if (c.analogy) out.push(h("aside", { class: "analogy" }, h("b", {}, t("card.analogy")), h("p", {}, c.analogy)));
  if (c.spellings?.length) {
    out.push(block(t("card.spellings"), h("ul", { class: "spellings" }, c.spellings.map((s) => h("li", {}, h("b", {}, s.text), " ", ipa(s.ipa), s.example && french("small", {}, s.example), s.note && h("small", {}, s.note))))));
  }
  if (c.minimal_pairs?.length) {
    const side = (w) => h("div", { class: "side", onclick: tapThrough }, playBtn(w.word), h("div", {}, french("span", { class: "word-text" }, w.word), ipa(w.ipa)));
    out.push(block(t("card.pairs"), c.minimal_pairs.map((m) => h("div", { class: "pair-wrap" }, h("div", { class: "pair" }, side(m.a), side(m.b)), m.note && h("p", { class: "mut" }, m.note)))));
  }
  if (c.drill_words?.length) out.push(block(t("card.drill"), lines(c.drill_words)));
  if (c.examples?.length) out.push(block(t("card.examples"), lines(c.examples)));
  if (c.exceptions?.length) out.push(block(t("card.exceptions"), lines(c.exceptions)));
  if (c.habit_notes?.length) out.push(block(t("card.habits"), c.habit_notes.map((n) => h("p", { class: "habit" }, n.text))));
  if (c.practice_phrase) {
    const p = c.practice_phrase;
    practice = createPractice(p.text, clip(p.text));
    out.push(h("section", { class: "block read" }, h("h2", {}, t("card.readAloud")), french("p", { class: "phrase" }, p.text), ipa(p.ipa),
      h("details", {}, h("summary", {}, t("card.translation")), h("p", {}, p.translation)), practice.el, practice.dock));
  }
  if (c.notes) out.push(h("p", { class: "mut block" }, c.notes));
  if (c.related?.length) out.push(block(t("card.related"), h("div", { class: "chips" }, c.related.map(cardLink))));
  out.push(h("div", { class: "block center" }, doneButton(c.id)));
  const to = (x, caption) => x && { href: "#/card/" + x.id, label: x.title, caption };
  out.push(pager(to(sorted[i - 1], t("common.previous")), to(sorted[i + 1], t("common.next"))));
  return out;
}

// Small waveform for a list row, drawn once the row scrolls into view.
function miniWave(url) {
  const canvas = h("canvas", { class: "mini", "aria-hidden": "true" });
  let buffer = null;
  let position = null;
  const draw = () => {
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    if (!w || !buffer) return;
    const dpr = window.devicePixelRatio || 1;
    canvas.width = w * dpr;
    canvas.height = hgt * dpr;
    const g = canvas.getContext("2d");
    g.scale(dpr, dpr);
    const css = getComputedStyle(canvas);
    const bars = sound.peaks(buffer, Math.floor(w / 4));
    const tone = g.createLinearGradient(0, 0, w, 0);
    tone.addColorStop(0, css.getPropertyValue("--ref").trim());
    tone.addColorStop(1, css.getPropertyValue("--ref2").trim());
    g.fillStyle = tone;
    bars.forEach((v, i) => {
      const played = position != null && (i / bars.length) * buffer.duration <= position;
      g.globalAlpha = played ? 1 : 0.4;
      const up = Math.max(2, v * hgt);
      g.fillRect(i * 4, hgt - up, 2.5, up);
    });
  };
  const seen = new IntersectionObserver((entries) => {
    if (!entries.some((e) => e.isIntersecting)) return;
    seen.disconnect();
    sound.load(url).then((b) => ((buffer = b), draw())).catch(() => canvas.remove());
  });
  seen.observe(canvas);
  watching.push(seen);
  return { canvas, onProgress: (t) => ((position = t), draw()) };
}

// ---- phrase filters ----
// One choice per row; a phrase must match every row. Types without a label of their own are "Other".
const TYPES = ["everyday", "slang", "vulgar", "film", "series", "song", "literature"];
const topicOf = (p) => (TYPES.includes(p.source.type) ? p.source.type : "other");
// An option's label is the string `<key>.<option>`.
const FILTERS = [
  { key: "topic", all: "filter.allTopics", options: [...TYPES, "other"], of: topicOf },
  { key: "difficulty", all: "filter.allLevels", options: ["easy", "medium", "hard"], of: (p) => p.difficulty },
  { key: "progress", all: "filter.allPhrases", options: ["todo", "done"], of: (p) => (doneSet.has(p.id) ? "done" : "todo") },
];
const chosen = (() => {
  try {
    return JSON.parse(localStorage.getItem("filters")) || {};
  } catch {
    return {};
  }
})();
const saveFilters = () => {
  try {
    localStorage.setItem("filters", JSON.stringify(chosen));
  } catch {}
};
// `except` leaves one row out, to count what each of its options would show.
const matches = (p, except) => FILTERS.every((f) => f.key === except || !f.options.includes(chosen[f.key]) || f.of(p) === chosen[f.key]);

function viewPhrases() {
  const summary = h("p", { class: "mut", role: "status" });
  const clear = h("button", { type: "button", class: "pill" }, t("phrases.clear"));
  const empty = h("div", { class: "empty" }, h("p", { class: "mut" }, t("phrases.none")));
  const rows = C.phrases.map((p) => {
    const url = clip(p.text);
    const wave = url && miniWave(url);
    return h("li", { class: "track" }, playBtn(p.text, wave?.onProgress),
      h("a", { href: "#/phrase/" + p.id },
        h("span", { class: "t" }, french("span", { class: "word-text" }, p.text),
          h("small", {}, h("span", {}, p.source.work), h("span", { class: "level " + p.difficulty }, h("i", { "aria-hidden": "true" }), t("level." + p.difficulty)))),
        doneSet.has(p.id) && h("span", { class: "tick", role: "img", "aria-label": t("common.done") }, icon("check")),
        wave && wave.canvas));
  });
  const chips = [];
  const groups = FILTERS.map((f) =>
    h("div", { class: "filter-row" }, h("span", { class: "filter-name", "aria-hidden": "true" }, t("filter." + f.key)), h("div", { class: "filter", role: "group", "aria-label": t("filter." + f.key) },
      [["", t(f.all)], ...f.options.map((o) => [o, t(`${f.key}.${o}`)])].map(([value, label]) => {
        const count = h("span", {});
        const button = h("button", { type: "button", class: "chip" }, label, value && count);
        button.onclick = () => {
          // pressing the active chip again clears its row
          chosen[f.key] = chosen[f.key] === value ? "" : value;
          saveFilters();
          sound.stop();
          paint();
        };
        chips.push({ f, value, button, count });
        return button;
      }))));

  function paint() {
    let shownCount = 0;
    let done = 0;
    C.phrases.forEach((p, i) => {
      const on = matches(p);
      rows[i].hidden = !on;
      if (on) shownCount++;
      if (on && doneSet.has(p.id)) done++;
    });
    for (const { f, value, button, count } of chips) {
      const active = (f.options.includes(chosen[f.key]) ? chosen[f.key] : "") === value;
      const n = C.phrases.filter((p) => matches(p, f.key) && f.of(p) === value).length;
      button.setAttribute("aria-pressed", String(active));
      button.disabled = Boolean(value) && !n && !active;
      count.textContent = String(n);
    }
    const filtered = shownCount < C.phrases.length;
    summary.textContent = t("phrases.summary", { done, shown: shownCount, filtered });
    empty.hidden = shownCount > 0;
    clear.hidden = !FILTERS.some((f) => f.options.includes(chosen[f.key]));
  }
  clear.onclick = () => {
    for (const f of FILTERS) chosen[f.key] = "";
    saveFilters();
    paint();
  };
  paint();
  return [h("div", { class: "hero" }, h("h1", {}, t("tab.phrases")), h("p", { class: "mut" }, t("phrases.intro"))),
    h("div", { class: "filters" }, groups), h("div", { class: "summary" }, summary, clear), h("ul", { class: "list" }, rows), empty];
}

function viewPhrase(id) {
  const p = C.phrases.find((x) => x.id === id);
  if (!p) return [h("p", {}, t("phrases.notFound"), " ", h("a", { href: "#/phrases" }, t("phrases.back")))];
  // Previous and next stay within the filtered list, as long as this phrase belongs to it.
  const filtered = C.phrases.filter((x) => x === p || matches(x));
  const list = matches(p) ? filtered : C.phrases;
  const i = list.indexOf(p);
  practice = createPractice(p.text, clip(p.text), "h2");

  // Reveal on demand: reading comes first, translation last.
  const reveal = (show, hide, build) => {
    const button = h("button", { type: "button", class: "pill", "aria-expanded": "false" }, t(show));
    const body = h("div", { class: "revealed", hidden: true });
    button.onclick = () => {
      body.hidden = !body.hidden;
      if (!body.childElementCount) body.append(...build().filter(Boolean));
      button.textContent = t(body.hidden ? show : hide);
      button.setAttribute("aria-expanded", String(!body.hidden));
      if (!body.hidden) {
        animate(body, { opacity: [0, 1] }, { duration: 0.25 });
        body.scrollIntoView({ block: "nearest", behavior: scrollBehavior() });
      }
    };
    return { button, body };
  };
  const annotation = reveal("phrases.showAnnotation", "phrases.hideAnnotation", () => [
    h("h2", {}, t("phrases.annotation")),
    p.ipa && h("p", {}, ipa(p.ipa)),
    ...p.annotations.map((a) => h("div", { class: "note-item" }, french("b", {}, a.span), " ", ipa(a.pronunciation), h("small", {}, a.why), a.card && cardById(a.card) ? cardLink(a.card) : null)),
  ]);
  const translation = reveal("phrases.showTranslation", "phrases.hideTranslation", () => [
    h("h2", {}, t("phrases.translation")),
    h("p", { class: "lead" }, p.translation),
    ...(p.meanings || []).map((m) => h("p", { class: "habit" }, french("b", {}, m.term), ": ", m.meaning)),
  ]);

  dockSlot.append(practice.dock);
  const to = (x, label) => x && { href: "#/phrase/" + x.id, label };
  return [
    toolbar("phrases", p.id, t("common.of", { n: i + 1, total: list.length })),
    h("div", { class: "hero stage" }, french("h1", { class: "phrase" + (p.text.length > 55 ? " long" : "") }, p.text), h("p", { class: "mut" }, `${p.source.work}, ${p.source.character_or_artist}`)),
    practice.el,
    h("div", { class: "pills reveals" }, annotation.button, translation.button),
    annotation.body,
    translation.body,
    pager(to(list[i - 1], t("common.previous")), to(list[i + 1], t("common.next"))),
  ];
}

// ---- model status ----
// A strip under the header while the scoring model is on its way. Nothing waits for it but scores.
// Returns a function that redraws it after a language change.
function showModelStatus() {
  const text = h("span", { role: "status" });
  const retry = h("button", { type: "button", class: "pill", onclick: () => scoring.load().catch(() => {}) });
  const bar = h("span", {});
  const meter = h("div", { class: "progress", role: "progressbar", "aria-valuemin": "0", "aria-valuemax": "100" }, bar);
  const el = h("div", { class: "model" }, h("div", { class: "model-row" }, text, retry), meter);
  el.hidden = true;
  document.querySelector("header .bar").append(el);
  let waited = false; // "ready" is only news to someone who saw it loading
  let timer = 0;
  let last = null;
  const paint = (model) => {
    const { phase, step, error, unsaved } = (last = model);
    clearTimeout(timer);
    const loading = phase === "loading";
    const broken = phase === "failed" || phase === "stopped";
    const percent = step?.code === "downloading" ? step.percent : null;
    waited ||= loading || broken;
    el.hidden = !(loading || broken || (phase === "ready" && (unsaved || waited)));
    el.dataset.phase = broken || unsaved ? "warn" : phase;
    retry.textContent = t("model.retry");
    retry.hidden = !broken;
    meter.setAttribute("aria-label", t("model.label"));
    meter.hidden = !loading;
    meter.classList.toggle("busy", percent == null);
    bar.style.width = percent == null ? "" : percent + "%";
    if (percent == null) meter.removeAttribute("aria-valuenow");
    else meter.setAttribute("aria-valuenow", percent);
    const next =
      phase === "failed" ? t("model.failed", { reason: errorText(error) })
      : phase === "stopped" ? t("model.stopped")
      : phase === "ready" ? t(unsaved ? "model.notSaved" : "model.ready")
      : step ? t("model." + step.code, step)
      : t("model.preparing");
    if (text.textContent !== next) text.textContent = next;
    if (phase === "ready" && !unsaved) timer = setTimeout(() => ((el.hidden = true), (waited = false)), 2500);
  };
  scoring.onModel(paint);
  return () => paint(last);
}

// ---- language ----
// The page around the views: title, tabs and the language switch.
function paintChrome() {
  document.documentElement.lang = lang;
  document.title = t("app.title");
  document.querySelector(".skip").textContent = t("app.skip");
  document.querySelector(".tabs").setAttribute("aria-label", t("app.sections"));
  for (const name of ["cards", "phrases"]) document.getElementById("t-" + name).textContent = t("tab." + name);
  const languages = document.querySelector(".lang");
  languages.setAttribute("aria-label", t("app.language"));
  // built once, so that the pressed button keeps the focus
  if (!languages.childElementCount)
    languages.append(...LANGS.map((code) => h("button", { type: "button", lang: code, onclick: () => switchLang(code) }, code.toUpperCase())));
  for (const b of languages.children) b.setAttribute("aria-pressed", String(b.lang === lang));
}

function switchLang(code) {
  if (code === lang) return;
  setLang(code);
  const scroll = window.scrollY;
  if (raw) C = localize(raw);
  paintChrome();
  repaintModel();
  render();
  window.scrollTo(0, scroll);
}

// ---- router ----
function render() {
  if (!C) return;
  sound.stop();
  document.querySelectorAll("dialog").forEach((d) => d.close());
  if (shown) scrolls.set(shown, window.scrollY);
  practice?.destroy();
  practice = null;
  watching.forEach((o) => o.disconnect());
  watching = [];
  dockSlot.replaceChildren();
  const [, kind, arg] = location.hash.split("/");
  const k = kind || "cards";
  const tab = k.startsWith("phrase") ? "phrases" : "cards";
  document.querySelectorAll(".tabs a").forEach((a) => (a.id === "t-" + tab ? a.setAttribute("aria-current", "page") : a.removeAttribute("aria-current")));
  document.querySelector(".tabs").dataset.on = tab;
  const views = { cards: viewCards, card: () => viewCard(arg), phrases: viewPhrases, phrase: () => viewPhrase(arg) };
  main.replaceChildren(...[(views[k] || viewCards)()].flat(Infinity).filter((n) => n && n.nodeType));
  const list = k === "cards" || k === "phrases";
  shown = list ? k : null;
  window.scrollTo(0, list ? scrolls.get(k) || 0 : 0);
  const heading = main.querySelector("h1");
  document.title = heading ? `${heading.textContent} — Aloud` : t("app.title");
}

// The page's parts come in one after another. Only on arrival: not when the language changes.
let arriving = 0;
function arrive() {
  clearTimeout(arriving);
  main.classList.remove("enter");
  void main.offsetWidth; // restart the animations
  main.classList.add("enter");
  arriving = setTimeout(() => main.classList.remove("enter"), 1200);
}

// A new page starts at its heading for keyboard and screen reader users.
function navigate() {
  render();
  arrive();
  const heading = main.querySelector("h1");
  heading?.setAttribute("tabindex", "-1");
  (heading || main).focus({ preventScroll: true });
}

// ---- keyboard ----
// Space records (hold), Escape cancels, 1 / 2 / 3 play, arrows change page.
// A control reached with the keyboard keeps Space for itself.
let spaceHeld = false;
let spaceTaken = false; // this press of Space is ours, so the browser must not act on it
let tabbed = false; // the focus arrived by keyboard; asked now, as any key press changes the answer
addEventListener("focusin", (e) => (tabbed = e.target.matches(":focus-visible")));
const ownsSpace = (el) => tabbed && el.matches("button:not(.mic), a, summary");
const inView = (el) => {
  const r = el.getBoundingClientRect();
  return r.top < innerHeight && r.bottom > 0;
};
addEventListener("keydown", (e) => {
  if (e.metaKey || e.ctrlKey || e.altKey || document.querySelector("dialog[open]")) return;
  const rec = practice?.recorder;
  if (e.code === "Space" && rec) {
    if (!spaceHeld && ownsSpace(e.target)) return;
    spaceTaken = true;
    e.preventDefault();
    if (e.repeat) return;
    if (rec.state === "locked") return rec.finish();
    if (!inView(practice.dock)) return practice.dock.scrollIntoView({ block: "end", behavior: scrollBehavior() });
    spaceHeld = true;
    rec.press();
  } else if (e.key === "Escape") {
    if (rec && rec.state !== "idle") rec.cancel();
    else sound.stop();
  } else if (rec && rec.state === "idle" && ["1", "2", "3"].includes(e.key)) {
    sound.unlock();
    [practice.playReference, practice.playMine, practice.compare][e.key - 1]();
  } else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && (!rec || rec.state === "idle")) {
    main.querySelector(`[data-dir="${e.key === "ArrowLeft" ? "prev" : "next"}"]`)?.click();
  }
});
addEventListener("keyup", (e) => {
  if (e.code !== "Space" || !spaceTaken) return;
  e.preventDefault(); // or a focused button would be clicked
  if (spaceHeld) practice?.recorder.lift();
  spaceHeld = spaceTaken = false;
});
addEventListener("blur", () => (spaceHeld = spaceTaken = false));
// A hidden page cannot keep a loop or a take going.
document.addEventListener("visibilitychange", () => {
  if (!document.hidden) return;
  sound.stop();
  practice?.recorder.cancel(t("rec.interrupted"));
});

paintChrome();
const repaintModel = showModelStatus();
addEventListener("hashchange", navigate);
addEventListener("pointermove", (e) => {
  const lit = e.pointerType === "mouse" && e.target.closest?.(".row-card, .track, .page");
  if (!lit) return;
  const box = lit.getBoundingClientRect();
  lit.style.setProperty("--x", `${e.clientX - box.left}px`);
  lit.style.setProperty("--y", `${e.clientY - box.top}px`);
}, { passive: true });
document.querySelector(".skip").onclick = () => main.focus(); // a #main link would confuse the router
history.scrollRestoration = "manual";
main.replaceChildren(h("p", { class: "mut hero", role: "status" }, t("app.loading")));
fetch("content.json")
  .then((r) => {
    if (!r.ok) throw new Error(`content.json: ${r.status}`);
    return r.json();
  })
  .then((j) => {
    raw = j;
    C = localize(raw);
    render();
    arrive();
    scoring.start(); // early, so that the first score waits less
    offline.start();
  })
  .catch((e) => {
    console.error(e);
    main.replaceChildren(h("div", { class: "empty" },
      h("p", { role: "alert" }, t("app.loadError")),
      h("button", { type: "button", class: "pill", onclick: () => location.reload() }, t("model.retry"))));
  });
