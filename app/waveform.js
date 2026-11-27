// A SoundCloud-style waveform with word segments.
// Tap: play from there. Hold: loop the word under the finger. Hold and slide: stretch the loop.
import * as sound from "./sound.js";
import { h, calm } from "./ui.js";
import { t } from "./i18n.js";

const BAR = 3;
const GAP = 2;
const HOLD_MS = 180;
const DRAG_PX = 8;
const WINDOW = 0.3; // half width of the loop when there are no word segments
const STEP = 0.15; // and the grid it snaps to, so sliding does not restart it constantly
const ROW = 30; // height of one row of word labels

// Rounded ends where the browser can draw them.
function fillBar(g, x, y, height, radii) {
  if (!g.roundRect) return g.fillRect(x, y, BAR, height);
  g.beginPath();
  g.roundRect(x, y, BAR, height, radii);
  g.fill();
}

/**
 * @param {object} o
 * @param {string} o.name accessible name
 * @param {(span, onProgress) => void} o.onPlay play a span
 * @param {(span, onProgress) => void} o.onLoop loop a span
 * @param {() => void} o.onRelease the hold ended
 * @param {(index: number) => boolean} [o.onWord] a word label was tapped; false to just play it
 */
export function createWave({ name, onPlay, onLoop, onRelease, onWord }) {
  const canvas = h("canvas", { class: "wave-canvas", role: "img", "aria-label": t("practice.wave", { name }) });
  const labels = h("div", { class: "wave-words" });
  const el = h("div", { class: "wave" }, canvas, labels);

  let buffer = null;
  let segments = []; // {label, start, end, openEnd, status}
  let bars = [];
  let live = null; // loudness history while recording
  let position = null;
  let selection = null; // {from, to, a, b}
  let grow = 1;
  let width = 0;

  const duration = () => buffer?.duration || 0;

  // ---- drawing ----
  function draw() {
    const w = canvas.clientWidth;
    const hgt = canvas.clientHeight;
    if (!w) return;
    const dpr = window.devicePixelRatio || 1;
    if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(hgt * dpr)) {
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(hgt * dpr);
    }
    const g = canvas.getContext("2d");
    g.setTransform(dpr, 0, 0, dpr, 0, 0);
    g.clearRect(0, 0, w, hgt);
    const css = getComputedStyle(el);
    const color = (n) => css.getPropertyValue(n).trim();
    const base = Math.round(hgt * 0.72); // bars stand on this line, the reflection hangs under it
    const count = Math.floor(w / (BAR + GAP));
    const bar = (x, level, fill, alpha) => {
      const up = Math.max(2, level * (base - 2));
      g.fillStyle = fill;
      g.globalAlpha = alpha;
      fillBar(g, x, base - up, up, [BAR / 2, BAR / 2, 0, 0]);
      g.globalAlpha = alpha * 0.35;
      fillBar(g, x, base + 1, Math.max(1, up * ((hgt - base - 1) / base)), [0, 0, BAR / 2, BAR / 2]);
    };

    if (live) {
      const shown = live.slice(-count);
      shown.forEach((v, i) => bar(w - (shown.length - i) * (BAR + GAP), v, color("--rec"), 1));
    } else if (!buffer) {
      for (let i = 0; i < count; i++) bar(i * (BAR + GAP), 0, color("--bar"), 0.7);
    } else {
      if (bars.length !== count) bars = sound.peaks(buffer, count);
      const x = (t) => (t / duration()) * w;
      if (selection) {
        g.fillStyle = color("--tone");
        g.globalAlpha = 0.18;
        g.fillRect(x(selection.from), 0, x(selection.to) - x(selection.from), hgt);
        g.globalAlpha = 1;
        g.fillRect(x(selection.from), 0, 2, hgt);
        g.fillRect(x(selection.to) - 2, 0, 2, hgt);
      }
      const tone = g.createLinearGradient(0, 0, w, 0);
      tone.addColorStop(0, color("--tone"));
      tone.addColorStop(1, color("--tone2") || color("--tone"));
      for (let i = 0; i < count; i++) {
        const t = ((i + 0.5) / count) * duration();
        const seg = segments.find((s) => t >= s.start && t <= (s.openEnd ? duration() : s.end));
        const scored = seg?.status ? color("--" + seg.status) : null;
        const played = position != null && t <= position;
        const inside = selection && t >= selection.from && t <= selection.to;
        const fill = scored || tone;
        // bright once played; scored bars keep their colour at rest
        let alpha = scored ? 1 : 0.5;
        if (selection) alpha = inside ? (played ? 1 : 0.65) : 0.25;
        else if (position != null) alpha = played ? 1 : scored ? 0.4 : 0.3;
        bar(i * (BAR + GAP), bars[i] * grow, fill, alpha);
      }
      if (position != null) {
        g.globalAlpha = 1;
        g.fillStyle = color("--fg");
        g.fillRect(Math.min(w - 2, x(position)), 0, 2, base);
      }
    }
    g.globalAlpha = 1;
    markWords();
  }

  // ---- word labels, stacked in rows so neighbours never overlap ----
  function layout() {
    const w = labels.clientWidth;
    if (!w || !duration() || !segments.length) {
      labels.style.height = "";
      return;
    }
    const rows = []; // right edge of the last label in each row
    for (const b of labels.children) {
      const s = segments[b.dataset.i];
      const wide = b.offsetWidth;
      const mid = (((s.start + s.end) / 2) / duration()) * w;
      const left = Math.max(0, Math.min(w - wide, mid - wide / 2));
      let row = rows.findIndex((edge) => left >= edge + 4);
      if (row < 0) row = rows.push(0) - 1;
      rows[row] = left + wide;
      b.style.left = left + "px";
      b.style.top = row * ROW + "px";
    }
    labels.style.height = rows.length * ROW + "px";
  }

  function markWords() {
    for (const b of labels.children) {
      const i = Number(b.dataset.i);
      const s = segments[i];
      const looping = selection?.a != null && i >= selection.a && i <= selection.b;
      const now = !selection && position != null && position >= s.start && position <= s.end;
      b.classList.toggle("on", Boolean(looping || now));
    }
  }

  // ---- spans ----
  function span(a, b) {
    return {
      start: segments[a].start,
      end: segments[b].openEnd ? null : segments[b].end,
      prevEnd: segments[a - 1]?.end,
      nextStart: segments[b + 1]?.start,
    };
  }

  const indexAt = (t) => {
    let best = 0;
    let gap = Infinity;
    segments.forEach((s, i) => {
      const d = t < s.start ? s.start - t : t > s.end ? t - s.end : 0;
      if (d < gap) [best, gap] = [i, d];
    });
    return best;
  };

  const onProgress = (t) => {
    position = t;
    draw();
  };

  // ---- gestures ----
  const timeAt = (clientX) => {
    const r = canvas.getBoundingClientRect();
    return Math.max(0, Math.min(1, (clientX - r.left) / r.width)) * duration();
  };

  function select(anchor, now) {
    let next;
    if (segments.length) {
      const i = indexAt(anchor);
      const j = indexAt(now);
      const a = Math.min(i, j);
      const b = Math.max(i, j);
      const to = segments[b].openEnd ? duration() : segments[b].end;
      next = { a, b, from: segments[a].start, to, span: span(a, b) };
    } else {
      const snap = (t) => Math.round(t / STEP) * STEP;
      const from = Math.max(0, snap(Math.min(anchor, now)) - WINDOW);
      const to = Math.min(duration(), snap(Math.max(anchor, now)) + WINDOW);
      next = { from, to, span: { start: from, end: to } };
    }
    if (selection && selection.from === next.from && selection.to === next.to) return;
    selection = next;
    navigator.vibrate?.(8);
    onLoop(next.span, onProgress);
    // starting the loop stops the previous one, which clears the position, not the selection
    draw();
  }

  function gestures(target, tap, anchorOf) {
    let press = null;
    const end = (e, cancelled) => {
      if (!press || e.pointerId !== press.id) return;
      clearTimeout(press.timer);
      const { held } = press;
      press = null;
      if (held) {
        selection = null;
        onRelease();
        draw();
      } else if (!cancelled) tap(e);
    };
    target.onpointerdown = (e) => {
      if (!buffer || live || e.button !== 0 || press) return;
      sound.unlock();
      target.setPointerCapture(e.pointerId);
      const p = (press = { id: e.pointerId, x: e.clientX, now: e.clientX, anchor: anchorOf(e), held: false });
      p.hold = () => {
        p.held = true;
        select(p.anchor, timeAt(p.now));
      };
      p.timer = setTimeout(p.hold, HOLD_MS);
    };
    target.onpointermove = (e) => {
      if (!press || e.pointerId !== press.id) return;
      press.now = e.clientX;
      if (press.held) select(press.anchor, timeAt(press.now));
      else if (Math.abs(press.now - press.x) > DRAG_PX) {
        clearTimeout(press.timer);
        press.hold();
      }
    };
    target.onpointerup = (e) => end(e, false);
    target.onpointercancel = (e) => end(e, true);
    target.onlostpointercapture = (e) => end(e, true);
    target.oncontextmenu = (e) => e.preventDefault();
  }

  gestures(canvas, (e) => onPlay({ start: timeAt(e.clientX) }, onProgress), (e) => timeAt(e.clientX));

  function wordButtons() {
    labels.replaceChildren(
      ...segments.map((s, i) => {
        const b = h("button", { type: "button", class: "word " + (s.status || ""), "data-i": String(i), lang: "fr", "aria-label": s.status ? `${s.label}, ${t("status." + s.status)}` : s.label }, s.label);
        const tap = () => {
          if (!onWord?.(i)) onPlay(span(i, i), onProgress);
        };
        gestures(b, tap, () => (s.start + s.end) / 2);
        b.onclick = (e) => e.detail === 0 && tap(); // keyboard
        return b;
      }),
    );
    layout();
  }

  const resize = new ResizeObserver(() => {
    if (canvas.clientWidth !== width) {
      width = canvas.clientWidth;
      layout();
    }
    draw();
  });
  resize.observe(canvas);
  document.fonts?.ready.then(layout);

  return {
    el,
    onProgress,
    span,
    get segments() {
      return segments;
    },
    setBuffer(next) {
      const fresh = next && next !== buffer;
      buffer = next;
      live = null;
      bars = [];
      position = selection = null;
      el.classList.remove("live");
      layout();
      if (fresh && !calm() && window.Motion) {
        grow = 0;
        window.Motion.animate(0, 1, { duration: 0.5, ease: "easeOut", onUpdate: (v) => ((grow = v), draw()) });
      } else draw();
    },
    setSegments(next) {
      if (selection) onRelease();
      segments = next;
      selection = null;
      wordButtons();
      draw();
    },
    setLive(levels) {
      live = levels;
      position = selection = null;
      el.classList.toggle("live", Boolean(levels));
      draw();
    },
    destroy: () => resize.disconnect(),
  };
}
