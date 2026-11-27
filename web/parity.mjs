// Compare the browser scoring code with the Python server on the cases `pronscore.parity` dumped.
//   node parity.mjs DIR          same model output into both: checks the Rust port
//   node parity.mjs DIR --int8   browser model (int8, ONNX Runtime Web) against the server's fp32
import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { scoreSamples } from "../app/scoring/core.js";
import init, { Scorer } from "../app/scoring/pkg/engine_web.js";

const root = join(dirname(fileURLToPath(import.meta.url)), "..");
const [dir, flag] = process.argv.slice(2);
if (!dir) throw new Error("usage: node parity.mjs DIR [--int8]");
const int8 = flag === "--int8";

await init({ module_or_path: readFileSync(join(root, "app/scoring/pkg/engine_web_bg.wasm")) });
const scorer = new Scorer(readFileSync(join(root, "app/scoring-data.json"), "utf8"));
const cases = JSON.parse(readFileSync(join(dir, "cases.json"), "utf8"));
const floats = (name) => {
  const bytes = readFileSync(join(dir, name));
  return new Float32Array(bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.length));
};
const expected = (c) => JSON.parse(readFileSync(join(dir, c.name + ".json"), "utf8"));

/** Paths where two reports differ. Strings and integers must match, floats within 0.001. */
function differences(a, b, path = "") {
  // warning details carry free text with rounded numbers; the codes must match
  if (path.endsWith(".detail")) return [];
  if (typeof a === "number" && typeof b === "number") return Math.abs(a - b) <= 0.001 + 1e-9 ? [] : [`${path}: ${a} vs ${b}`];
  if (a === null || b === null || typeof a !== "object" || typeof b !== "object") return a === b ? [] : [`${path}: ${JSON.stringify(a)} vs ${JSON.stringify(b)}`];
  return [...new Set([...Object.keys(a), ...Object.keys(b)])].flatMap((k) => differences(a[k], b[k], `${path}.${k}`));
}

async function port() {
  let failed = 0;
  for (const c of cases) {
    const want = expected(c);
    const take = scorer.prepare(floats(c.name + ".samples.f32"));
    const got = JSON.parse(scorer.rejection(c.text, take) ?? scorer.score(c.text, take, floats(c.name + ".logits.f32")));
    take.free();
    const diff = differences(want, got);
    if (diff.length) {
      failed++;
      console.log(`FAIL ${c.name} ${c.text}\n  ${diff.slice(0, 5).join("\n  ")}${diff.length > 5 ? `\n  ... ${diff.length} differences` : ""}`);
    }
  }
  console.log(`${cases.length - failed} of ${cases.length} reports match the server`);
  process.exitCode = failed ? 1 : 0;
}

async function model() {
  // Node's build of ONNX Runtime Web: the same WebAssembly kernels the app runs.
  const ort = await import("onnxruntime-web");
  ort.env.wasm.numThreads = Math.min(4, availableParallelism());
  const session = await ort.InferenceSession.create(readFileSync(join(root, "models/model_int8.onnx")));
  const phonemes = (r) => r.words.flatMap((w) => w.phonemes);
  const mean = (xs) => xs.reduce((s, x) => s + x, 0) / xs.length;
  const rows = [];
  let same = 0;
  let total = 0;
  for (const c of cases) {
    const server = expected(c);
    const started = performance.now();
    const browser = await scoreSamples({ ort, session, scorer }, c.text, floats(c.name + ".samples.f32"));
    const seconds = (performance.now() - started) / 1000;
    if (server.status !== "ok" || browser.status !== "ok") {
      console.log(`${c.text}: server ${server.status}, browser ${browser.status}`);
      continue;
    }
    const theirs = phonemes(browser);
    phonemes(server).forEach((p, i) => {
      total++;
      if (p.status === theirs[i].status) same++;
    });
    rows.push({ text: c.text, server: server.accuracy, browser: browser.accuracy, serverSeconds: c.seconds, browserSeconds: seconds });
    console.log(`${String(server.accuracy).padStart(3)} ${String(browser.accuracy).padStart(3)}  ${c.text}`);
  }
  if (!rows.length) throw new Error("nothing was scored");
  const gaps = rows.map((r) => Math.abs(r.server - r.browser));
  console.log(`
clips                      ${rows.length}
mean accuracy              server ${mean(rows.map((r) => r.server)).toFixed(1)}, browser ${mean(rows.map((r) => r.browser)).toFixed(1)}
accuracy gap per clip      mean ${mean(gaps).toFixed(1)}, largest ${Math.max(...gaps)}
same verdict per sound     ${((100 * same) / total).toFixed(1)}% of ${total}
seconds per clip (Node)    server ${mean(rows.map((r) => r.serverSeconds)).toFixed(2)}, browser code ${mean(rows.map((r) => r.browserSeconds)).toFixed(2)} (${ort.env.wasm.numThreads} threads)`);
}

await (int8 ? model() : port());
