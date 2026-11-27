// Browser scoring, off the main thread: the model in ONNX Runtime Web, the rest in Rust/wasm.
import * as ort from "../vendor/ort/ort.wasm.min.mjs";
import init, { Scorer } from "./pkg/engine_web.js";
import { scoreSamples } from "./core.js";

const MODEL_URL = new URL("../models/model_int8.onnx", import.meta.url).href;
const OLD_CACHE = "phoneme-model";

ort.env.wasm.wasmPaths = new URL("../vendor/ort/", import.meta.url).href;
// Threads need the COOP/COEP headers both local servers send.
ort.env.wasm.numThreads = self.crossOriginIsolated ? Math.min(4, navigator.hardwareConcurrency || 1) : 1;

let unsaved = false; // true if the model could not be saved on the device
const progress = (code, percent) => postMessage({ type: "progress", step: code && { code, percent } });
// The page turns the code into words in the learner's language; the message is for the console.
const coded = (code, message) => Object.assign(new Error(message), { code });
const hex = (buffer) => Array.from(new Uint8Array(buffer), (b) => b.toString(16).padStart(2, "0")).join("");

const mismatch = () => coded("mismatch", "the model file does not match the scoring data");
// Downloads the model chunk by chunk, handing each one over with its position.
async function download(model, onChunk) {
  const res = await fetch(MODEL_URL);
  if (!res.ok) throw coded("download", `the model could not be downloaded (${res.status})`);
  const reader = res.body.getReader();
  let at = 0;
  let shown = -1;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (at + value.length > model.bytes) throw mismatch();
    await onChunk(value, at);
    at += value.length;
    const percent = Math.floor((100 * at) / model.bytes);
    if (percent !== shown) progress("downloading", (shown = percent));
  }
  if (at !== model.bytes) throw mismatch();
}

async function check(model, bytes) {
  progress("checking");
  if (hex(await crypto.subtle.digest("SHA-256", bytes)) !== model.sha256) throw mismatch();
}

// Marks errors from the device's storage, to tell them from network and file errors.
async function stored(work) {
  try {
    return await work();
  } catch (e) {
    throw Object.assign(new Error(`${e.name}: ${e.message}`), { storage: true });
  }
}

// The model is kept as one file in the origin's private file system, written as it arrives.
async function fromFile(model) {
  const name = `model-${model.sha256}`;
  const checked = `${name}.checked`;
  // Earlier versions used the Cache API. Their copies take room a phone may not have.
  await self.caches?.delete(OLD_CACHE).catch(() => {});
  const { dir, file, isChecked } = await stored(async () => {
    const dir = await navigator.storage.getDirectory();
    const names = [];
    for await (const n of dir.keys()) names.push(n);
    // Drop other versions of the model.
    for (const n of names) if (n !== name && n !== checked) await dir.removeEntry(n);
    const handle = await dir.getFileHandle(name, { create: true });
    return { dir, file: await handle.createSyncAccessHandle(), isChecked: names.includes(checked) };
  });
  let keep = true;
  try {
    // Some of these calls return promises in older Safari, hence the awaits.
    const size = await stored(() => file.getSize());
    const complete = isChecked && size === model.bytes;
    if (!complete) {
      keep = false; // until it has been checked
      await stored(async () => {
        // Ask the browser not to evict it when space runs low. It may say no.
        await navigator.storage.persist?.().catch(() => {});
        if (isChecked) await dir.removeEntry(checked);
        await file.truncate(0);
      });
      await download(model, (chunk, at) =>
        stored(async () => {
          if ((await file.write(chunk, { at })) !== chunk.length) throw new DOMException("no room left", "QuotaExceededError");
        }));
      await stored(() => file.flush());
    }
    progress("loading");
    const bytes = new Uint8Array(model.bytes);
    await stored(async () => {
      if ((await file.read(bytes, { at: 0 })) !== model.bytes) throw new Error("the saved model could not be read back");
    });
    // Checked once after downloading: hashing takes memory a phone may be short of.
    if (!complete) {
      await check(model, bytes);
      await stored(() => dir.getFileHandle(checked, { create: true }));
      keep = true;
    }
    return bytes;
  } finally {
    await file.close();
    if (!keep) await dir.removeEntry(name).catch(() => {}); // free the room
  }
}

async function modelBytes(model) {
  try {
    return await fromFile(model);
  } catch (e) {
    if (!e.storage) throw e;
    console.warn("The model could not be saved:", e);
    unsaved = true;
  }
  const bytes = new Uint8Array(model.bytes);
  await download(model, (chunk, at) => bytes.set(chunk, at));
  await check(model, bytes);
  return bytes;
}

async function load() {
  progress("loading");
  const res = await fetch(new URL("../scoring-data.json", import.meta.url));
  if (!res.ok) throw coded("no-data", "scoring data is missing; run `make browser`");
  const json = await res.text();
  await init();
  const scorer = new Scorer(json);
  const bytes = await modelBytes(JSON.parse(json).model);
  progress("starting");
  const session = await ort.InferenceSession.create(bytes, { executionProviders: ["wasm"] });
  progress(null);
  return { ort, session, scorer };
}

let loading = null;
const ready = () =>
  (loading ||= load().catch((e) => {
    loading = null; // let the next request try again
    progress(null);
    throw e;
  }));

let queue = Promise.resolve(); // one inference at a time

onmessage = ({ data: { id, text, samples } }) => {
  queue = queue.then(async () => {
    try {
      const engine = await ready();
      if (!samples) return postMessage({ id, unsaved }); // preload
      const started = performance.now();
      const report = await scoreSamples(engine, text, samples);
      postMessage({ id, report, seconds: (performance.now() - started) / 1000, threads: ort.env.wasm.numThreads });
    } catch (e) {
      postMessage({ id, error: { code: e.code, message: e.message || String(e) } });
    }
  });
};
