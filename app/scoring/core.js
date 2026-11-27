// One recording, scored without a server. Shared by the browser worker and web/parity.mjs.
// `ort` is ONNX Runtime Web, `session` the loaded model, `scorer` the Rust/wasm Scorer.
export async function scoreSamples({ ort, session, scorer }, text, samples) {
  const take = scorer.prepare(samples);
  try {
    const rejected = scorer.rejection(text, take);
    if (rejected) return JSON.parse(rejected);
    const input = take.model_input();
    const output = await session.run({ input_values: new ort.Tensor("float32", input, [1, input.length]) });
    return JSON.parse(scorer.score(text, take, output.logits.data));
  } finally {
    take.free();
  }
}
