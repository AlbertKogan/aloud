// All playback goes through Web Audio: pausing an <audio> element on a timer overshoots
// short words, and loops need to be sample accurate.

let actx = null;
let source = null;
let generation = 0;
let progress = null; // callback of the sound that is playing
let frame = 0;
const buffers = new Map(); // url -> Promise<AudioBuffer>

const LEAD = 0.02; // played around a part, only into silence
const SKIP = 0.01; // dropped at the start of a part that directly follows another
const FADE = 0.008;
const LOOP_GAP = 0.22; // silence between repeats

export function context() {
  actx ||= new (window.AudioContext || window.webkitAudioContext)();
  return actx;
}

// iOS and Chrome only start audio from inside a gesture.
export const unlock = () => {
  const c = context();
  if (c.state !== "running") c.resume();
};

// Safari only (16.4+): outside "playback", iOS can stay on the quiet recording route.
export const session = (type) => {
  if (navigator.audioSession) navigator.audioSession.type = type;
};

const TARGET_RMS = 0.16; // loud parts of speech; reference clips are around 0.12
const MAX_BOOST = 40;
const KNEE = 0.7; // louder samples are rounded off below 1 and do not clip
const boosted = new WeakMap(); // AudioBuffer -> AudioBuffer

// Takes are recorded without auto gain, so they are turned up for listening only.
// Reference clips (not blob: URLs) play as they are.
function audible(url, buffer) {
  if (!url.startsWith("blob:")) return buffer;
  if (!boosted.has(buffer)) boosted.set(buffer, louder(buffer));
  return boosted.get(buffer);
}

function louder(buffer) {
  // The 90th percentile of 20 ms windows: pauses and single taps do not decide the level.
  const data = buffer.getChannelData(0);
  const size = Math.max(1, Math.floor(buffer.sampleRate * 0.02));
  const windows = [];
  for (let a = 0; a + size <= data.length; a += size) {
    let sum = 0;
    for (let i = a; i < a + size; i++) sum += data[i] ** 2;
    windows.push(Math.sqrt(sum / size));
  }
  windows.sort((a, b) => a - b);
  const level = windows[Math.floor((windows.length - 1) * 0.9)];
  const gain = level ? Math.min(MAX_BOOST, TARGET_RMS / level) : 1;
  if (gain <= 1) return buffer;
  const out = context().createBuffer(buffer.numberOfChannels, buffer.length, buffer.sampleRate);
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const from = buffer.getChannelData(ch);
    const to = out.getChannelData(ch);
    for (let i = 0; i < from.length; i++) {
      const v = from[i] * gain;
      const m = Math.abs(v);
      to[i] = m <= KNEE ? v : Math.sign(v) * (KNEE + (1 - KNEE) * Math.tanh((m - KNEE) / (1 - KNEE)));
    }
  }
  return out;
}

export function load(url) {
  if (!buffers.has(url)) {
    const p = fetch(url)
      .then((r) => {
        if (!r.ok) throw Object.assign(new Error("audio not found"), { code: "no-audio" });
        return r.arrayBuffer();
      })
      .then((b) => context().decodeAudioData(b));
    p.catch(() => buffers.delete(url));
    buffers.set(url, p);
  }
  return buffers.get(url);
}

export const forget = (url) => buffers.delete(url);

export function stop() {
  generation++;
  cancelAnimationFrame(frame);
  if (source) {
    source.onended?.(); // settle whoever is waiting for it
    source.onended = null;
    source.stop();
    source = null;
  }
  const done = progress;
  progress = null;
  done?.(null);
}

export const current = () => generation;

// The stretch of a clip to play for a part. No end means to the end of the clip.
// prevEnd and nextStart are where the neighbouring parts stop and begin, if any.
function bounds(buffer, { start = 0, end = null, prevEnd = null, nextStart = null } = {}) {
  const touches = prevEnd != null && start - prevEnd < 0.015;
  const from = touches ? start + SKIP : Math.max(prevEnd ?? 0, start - LEAD);
  const to = end == null ? buffer.duration : Math.min(buffer.duration, nextStart ?? buffer.duration, end + LEAD);
  return { from, length: Math.max(0.02, Math.min(buffer.duration - from, to - from)) };
}

function track(startedAt, position, onProgress) {
  progress = onProgress || null;
  const tick = () => {
    progress?.(position(Math.max(0, context().currentTime - startedAt)));
    frame = requestAnimationFrame(tick);
  };
  tick();
}

// Stops what is playing and loads the clip. Null if something else started meanwhile.
async function prepare(url) {
  stop();
  unlock();
  const mine = generation;
  const buffer = await load(url);
  return mine === generation ? audible(url, buffer) : null;
}

// Play a clip or part of it. Resolves true if it played to its end without being interrupted.
export async function play(url, span, onProgress) {
  const buffer = await prepare(url);
  if (!buffer) return false;
  const { from, length } = bounds(buffer, span);
  const c = context();
  const s = c.createBufferSource();
  const gain = c.createGain();
  const now = c.currentTime;
  const fade = Math.min(FADE, length / 3);
  s.buffer = buffer;
  s.connect(gain).connect(c.destination);
  gain.gain.setValueAtTime(0, now);
  gain.gain.linearRampToValueAtTime(1, now + fade);
  gain.gain.setValueAtTime(1, now + length - fade);
  gain.gain.linearRampToValueAtTime(0, now + length);
  source = s;
  return new Promise((resolve) => {
    const mine = generation;
    s.onended = () => {
      const natural = mine === generation;
      if (natural) {
        source = null;
        stop();
      }
      resolve(natural);
    };
    s.start(now, from, length);
    track(now, (t) => from + Math.min(t, length), onProgress);
  });
}

// Repeat part of a clip until stop() or another sound.
export async function loop(url, span, onProgress) {
  const buffer = await prepare(url);
  if (!buffer) return;
  const { from, length } = bounds(buffer, span);
  const c = context();
  const rate = buffer.sampleRate;
  const first = Math.floor(from * rate);
  const count = Math.max(1, Math.min(buffer.length - first, Math.floor(length * rate)));
  const piece = c.createBuffer(buffer.numberOfChannels, count + Math.floor(LOOP_GAP * rate), rate);
  const fade = Math.max(1, Math.min(Math.floor(FADE * rate), Math.floor(count / 3)));
  for (let ch = 0; ch < buffer.numberOfChannels; ch++) {
    const data = piece.getChannelData(ch);
    data.set(buffer.getChannelData(ch).subarray(first, first + count));
    for (let i = 0; i < fade; i++) {
      data[i] *= i / fade;
      data[count - 1 - i] *= i / fade;
    }
  }
  const s = c.createBufferSource();
  s.buffer = piece;
  s.loop = true;
  s.connect(c.destination);
  source = s;
  const now = c.currentTime;
  s.start(now);
  track(now, (t) => from + Math.min(t % piece.duration, count / rate), onProgress);
}

// Loudness per bar, scaled so the loudest bar is 1.
export function peaks(buffer, count) {
  const data = buffer.getChannelData(0);
  const size = data.length / count;
  const out = new Array(count);
  for (let i = 0; i < count; i++) {
    let sum = 0;
    const a = Math.floor(i * size);
    const b = Math.max(a + 1, Math.floor((i + 1) * size));
    for (let j = a; j < b; j++) sum += (data[j] || 0) ** 2;
    out[i] = Math.sqrt(sum / (b - a));
  }
  const max = out.reduce((m, v) => Math.max(m, v), 1e-4);
  return out.map((v) => Math.pow(v / max, 0.8));
}
