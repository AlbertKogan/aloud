// Telegram-style record button: hold to record, release to finish,
// slide up to lock hands-free, slide left to cancel.
import * as sound from "./sound.js";
import { h, icon, animate } from "./ui.js";
import { t, number } from "./i18n.js";

const MIN_MS = 350; // shorter presses are taps, not takes
const MAX_MS = 15000; // the scorer refuses longer recordings
const LOCK_PX = 70;
const CANCEL_PX = 100;
// The device's voice processing is on: raw phone recordings are too quiet to listen to.
// ?mic=raw turns it off, to compare scores with the unprocessed signal.
const VOICE = new URLSearchParams(location.search).get("mic") !== "raw";
const MIC = { audio: { echoCancellation: VOICE, noiseSuppression: VOICE, autoGainControl: VOICE, channelCount: 1 } };
const idleHint = () => t(matchMedia("(pointer: coarse)").matches ? "rec.hold" : "rec.holdSpace") + (VOICE ? "" : " " + t("rec.raw"));
const hintFor = (state) => (state === "idle" ? idleHint() : state === "stopping" ? "" : t("rec." + state));
const micProblem = (e) => t(e.name === "NotAllowedError" ? "rec.micDenied" : e.name === "NotFoundError" ? "rec.micMissing" : "rec.micUnavailable");

/**
 * @param {object} o
 * @param {HTMLElement} o.side the button shown beside the mic when idle
 * @param {() => void} o.onStart recording began
 * @param {(levels: number[]) => void} o.onLevel loudness history
 * @param {(blob: Blob) => void} o.onTake a finished recording
 * @param {() => void} o.onDiscard recording ended without a take
 */
export function createRecorder({ side, onStart, onLevel, onTake, onDiscard }) {
  const ring = h("span", { class: "mic-ring" });
  const face = h("span", { class: "mic-face" });
  const mic = h("button", { type: "button", class: "mic" }, ring, face);
  const lockHint = h("div", { class: "lock-hint", "aria-hidden": "true" }, icon("lock"), icon("up"));
  const trash = h("button", { type: "button", class: "round trash", "aria-label": t("rec.delete") }, icon("trash"));
  const time = h("span", {});
  const left = h("div", { class: "dock-side" }, side, trash, h("span", { class: "clock" }, h("span", { class: "dot" }), time));
  const slide = h("span", { class: "slide" }, icon("back"), t("rec.slide"));
  const right = h("div", { class: "dock-side end" }, slide);
  const hint = h("p", { class: "hint", role: "status" });
  const el = h("div", { class: "dock" }, h("div", { class: "dock-row" }, left, h("div", { class: "mic-wrap" }, lockHint, mic), right), hint);

  // Pinned to the top of the screen: the thumb covers the button, and the waveform may be scrolled away.
  const bars = Array.from({ length: 24 }, () => h("i"));
  const bannerTime = h("span", { class: "rec-time" });
  const banner = h("div", { class: "rec-banner", "aria-hidden": "true" }, h("span", { class: "dot" }), h("b", {}, t("rec.banner")), h("span", { class: "rec-bars" }, bars), bannerTime);
  document.body.append(banner);

  let state = "idle"; // idle | arming | holding | locked | stopping
  let take = 0; // makes stale microphone requests harmless
  let rec = null;
  let stream = null;
  let node = null;
  let startedAt = 0;
  let frame = 0;
  let origin = null;
  let lockWanted = false;

  function show(next, message) {
    state = next;
    el.dataset.state = next;
    banner.classList.toggle("on", next === "holding" || next === "locked");
    face.replaceChildren(icon(next === "locked" ? "send" : "mic"));
    mic.setAttribute("aria-label", t(next === "locked" ? "rec.finish" : "rec.hold"));
    hint.textContent = message ?? hintFor(next);
    if (next === "idle" || next === "locked") {
      origin = null;
      if (!animate(mic, { x: 0, y: 0 }, { type: "spring", bounce: 0.35, duration: 0.4 })) mic.style.transform = "";
    }
  }

  function release() {
    cancelAnimationFrame(frame);
    node?.disconnect();
    node = null;
    stream?.getTracks().forEach((t) => t.stop()); // iOS degrades playback while the mic is open
    stream = null;
    sound.session("playback");
    ring.style.transform = "";
  }

  async function press() {
    if (state !== "idle") return;
    const mine = ++take;
    sound.stop(); // never play and record at once (iOS)
    sound.unlock();
    const askedAt = performance.now();
    show("arming");
    let opened;
    sound.session("play-and-record");
    try {
      opened = await navigator.mediaDevices.getUserMedia(MIC);
    } catch (e) {
      if (mine === take || state === "idle") sound.session("playback");
      if (mine === take) {
        lockWanted = false;
        console.warn(e);
        show("idle", micProblem(e));
      }
      return;
    }
    if (mine !== take) {
      opened.getTracks().forEach((t) => t.stop());
      if (state === "idle") sound.session("playback");
      // A slow answer means the permission prompt got in the way of the hold.
      if (state === "idle" && performance.now() - askedAt > 800) hint.textContent = t("rec.micReady");
      return;
    }
    stream = opened;
    const chunks = [];
    let r;
    try {
      r = rec = new MediaRecorder(stream);
      r.ondataavailable = (e) => e.data.size && chunks.push(e.data);
      r.onstop = () => {
        const keep = r.keep !== false && chunks.length;
        if (rec === r) {
          rec = null;
          release();
          show("idle", r.keep !== false && !chunks.length ? t("rec.nothing") : r.message);
        }
        if (keep) onTake(new Blob(chunks, { type: r.mimeType }));
        else onDiscard();
      };
      r.start();
    } catch (e) {
      rec = null;
      release();
      console.warn(e);
      show("idle", t("rec.failed"));
      return;
    }
    startedAt = performance.now();
    show(lockWanted ? "locked" : "holding");
    lockWanted = false;
    navigator.vibrate?.(15);
    onStart();
    meter();
  }

  const clock = (ms) => `0:${number(Math.floor(ms / 100) / 10, 1).padStart(4, "0")}`;

  function meter() {
    const c = sound.context();
    const analyser = c.createAnalyser();
    analyser.fftSize = 1024;
    node = c.createMediaStreamSource(stream);
    node.connect(analyser);
    const data = new Float32Array(analyser.fftSize);
    const levels = [];
    let last = 0;
    const tick = () => {
      const now = performance.now();
      const elapsed = now - startedAt;
      analyser.getFloatTimeDomainData(data);
      const level = Math.min(1, Math.sqrt(data.reduce((s, v) => s + v * v, 0) / data.length) * 6);
      ring.style.transform = `scale(${1.2 + level * 0.6})`;
      if (now - last > 50) {
        last = now;
        levels.push(level);
        onLevel(levels);
        bars.forEach((bar, i) => (bar.style.transform = `scaleY(${Math.max(0.12, levels[levels.length - bars.length + i] ?? 0)})`));
      }
      time.textContent = bannerTime.textContent = clock(elapsed);
      if (elapsed >= MAX_MS) return finish(t("rec.limit"));
      frame = requestAnimationFrame(tick);
    };
    time.textContent = bannerTime.textContent = clock(0);
    bars.forEach((bar) => (bar.style.transform = "scaleY(.12)"));
    frame = requestAnimationFrame(tick);
  }

  function end(keep, message) {
    lockWanted = false;
    if (state === "idle" || state === "stopping") return;
    if (!rec || rec.state === "inactive") {
      take++; // still waiting for the microphone
      show("idle", message);
      return;
    }
    rec.keep = keep;
    rec.message = message;
    cancelAnimationFrame(frame);
    origin = null;
    state = "stopping";
    banner.classList.remove("on");
    rec.stop();
  }

  const finish = (message) => end(true, message);
  const cancel = (message = t("rec.deleted")) => end(false, message);

  // The button (or Space) was let go.
  function lift() {
    if (state === "arming") {
      if (!lockWanted) cancel(t("rec.holdWhile"));
    } else if (state === "holding") {
      if (performance.now() - startedAt < MIN_MS) cancel(t("rec.holdWhile"));
      else finish();
    }
  }

  function lock() {
    if (state !== "holding") return;
    navigator.vibrate?.(15);
    show("locked");
  }

  mic.onpointerdown = (e) => {
    if (e.button !== 0) return;
    e.preventDefault();
    if (state === "locked") return finish();
    if (state !== "idle") return;
    mic.setPointerCapture(e.pointerId);
    origin = { id: e.pointerId, x: e.clientX, y: e.clientY };
    press();
  };
  mic.onpointermove = (e) => {
    if (!origin || e.pointerId !== origin.id || state !== "holding") return;
    const dx = Math.min(0, e.clientX - origin.x);
    const dy = Math.min(0, e.clientY - origin.y);
    const sideways = -dx > -dy;
    mic.style.transform = `translate(${sideways ? dx : 0}px, ${sideways ? 0 : dy}px)`;
    if (sideways && -dx > CANCEL_PX) cancel();
    else if (!sideways && -dy > LOCK_PX) lock();
  };
  mic.onpointerup = (e) => {
    if (origin?.id !== e.pointerId) return;
    origin = null;
    lift();
  };
  mic.onpointercancel = () => {
    if (state === "arming" || state === "holding") cancel(t("rec.interrupted"));
  };
  // Keyboard and screen readers cannot hold, so activation toggles a locked recording.
  mic.onclick = (e) => {
    if (e.detail !== 0) return;
    if (state === "locked") finish();
    else if (state === "idle") {
      lockWanted = true;
      press();
    }
  };
  mic.oncontextmenu = (e) => e.preventDefault();
  trash.onclick = () => cancel();

  const away = () => (state === "holding" || (state === "arming" && !lockWanted)) && cancel(t("rec.interrupted"));
  addEventListener("blur", away);

  show("idle");

  return {
    el,
    press,
    lift,
    cancel,
    finish,
    get state() {
      return state;
    },
    destroy() {
      removeEventListener("blur", away);
      take++;
      if (rec) {
        const r = rec;
        rec = null;
        r.onstop = null;
        if (r.state !== "inactive") r.stop();
      }
      release();
      banner.remove();
      state = "idle";
    },
  };
}
