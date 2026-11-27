// The score the app shows, from two reports of the same engine: your take and the reference clip.
//  1. A sound counts in full when it is the model's favourite or close to it, else in proportion.
//  2. A sound the model cannot hear well even in the reference is not judged.
// So the reference clip itself scores 100. The engine's own accuracy is kept as it was.
export const FULL = 70; // `relative` at or above this earns every point; not yet calibrated
export const CLOSE = 40; // below this the sound is clearly different

const points = (phoneme) => Math.min(100, (100 * (phoneme.relative ?? 0)) / FULL);
const mean = (xs) => (xs.length ? Math.round(xs.reduce((s, x) => s + x, 0) / xs.length) : null);
const sounds = (report) => report.words.flatMap((w) => w.phonemes);

/**
 * @param {object} take the engine's report on the recording
 * @param {object|null} reference its report on the reference clip, if there is a usable one
 * @returns a copy of `take` whose phoneme `status`, word `score` and new `judged` block follow the
 * rules above. Reports that failed a quality gate come back unchanged.
 */
export function judge(take, reference) {
  if (take.status !== "ok") return take;
  if (sounds(take).some((p) => p.relative === undefined))
    throw Object.assign(new Error("this scorer is out of date; stop the app and start it with make again"), { code: "outdated" });
  const theirs = reference?.status === "ok" ? sounds(reference) : null;
  const usable = theirs?.length === sounds(take).length ? theirs : null;

  let index = 0;
  const counted = [];
  let unjudged = 0;
  let full = 0;
  const words = take.words.map((word) => {
    const own = [];
    const phonemes = word.phonemes.map((p) => {
      const ref = usable?.[index++];
      if (p.status === "skipped") return { ...p, points: null };
      if (ref && (ref.status === "skipped" || (ref.relative ?? 0) < FULL)) {
        unjudged++;
        return { ...p, status: "unjudged", points: null };
      }
      const earned = points(p);
      own.push(earned);
      counted.push(earned);
      if (earned === 100) full++;
      const status = earned === 100 ? "correct" : (p.relative ?? 0) >= CLOSE ? "close" : "wrong";
      return { ...p, status, points: Math.round(earned) };
    });
    return { ...word, score: mean(own), phonemes };
  });

  // Rounding must not turn an imperfect take into 100.
  const average = mean(counted);
  const score = average === 100 && full < counted.length ? 99 : average;
  return { ...take, words, judged: { score, full, total: counted.length, unjudged, withReference: Boolean(usable) } };
}
