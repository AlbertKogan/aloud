//! Port of pronscore `acoustic.py`, `decode.py`, `gop.py`, `verdict.py` and `report.py`:
//! model logits plus expected phonemes in, the same JSON report out. Intonation, rhythm and the
//! reference check are not ported yet, so those fields are null.
use crate::audio::Gates;
use crate::diff::{self, Expected, Kind};
use crate::viterbi::{forced_align, Alignment};
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;

const SPECIALS: [&str; 3] = ["<s>", "</s>", "<unk>"];

#[derive(Debug, Deserialize)]
pub struct Verdicts {
    pub correct_min_score: i64,
    pub wrong_below_score: i64,
    pub text_mismatch_gap: f64,
}

#[derive(Debug, Deserialize)]
pub struct Config {
    #[serde(flatten)]
    pub gates: Gates,
    #[serde(flatten)]
    pub verdicts: Verdicts,
}

#[derive(Debug, Deserialize)]
pub struct Symbols {
    /// Stress, length and tie marks removed from every symbol.
    pub strip: Vec<String>,
    pub map: HashMap<String, String>,
}

#[derive(Debug, Deserialize)]
pub struct Phrase {
    pub words: Vec<String>,
    /// (symbol, word index, optional)
    pub phonemes: Vec<(String, usize, bool)>,
}

/// `scoring-data.json`, written by `pronscore.scoring_data`.
#[derive(Debug, Deserialize)]
pub struct Data {
    /// Model tokens in id order.
    pub vocab: Vec<String>,
    pub blank: usize,
    pub symbols: Symbols,
    pub config: Config,
    pub texts: HashMap<String, Phrase>,
}

#[derive(Serialize)]
pub struct Warn {
    pub code: &'static str,
    pub detail: String,
}

#[derive(Serialize, Clone)]
pub struct PhonemeReport {
    pub expected: String,
    pub heard: Option<String>,
    pub status: &'static str,
    pub score: Option<i64>,
    pub best_competitor: Option<String>,
    pub lpr: Option<f64>,
    pub optional: bool,
    pub start: Option<f64>,
    pub end: Option<f64>,
    /// How close this sound came to the model's favourite on its frames, 100 when it was it.
    pub relative: Option<i64>,
}

#[derive(Serialize)]
pub struct WordReport {
    pub text: String,
    pub score: Option<i64>,
    pub start: Option<f64>,
    pub end: Option<f64>,
    pub extra: Vec<String>,
    pub phonemes: Vec<PhonemeReport>,
}

#[derive(Serialize)]
pub struct Report {
    pub version: &'static str,
    pub text: String,
    pub status: &'static str,
    pub overall: Option<i64>,
    pub accuracy: Option<i64>,
    pub completeness: Option<i64>,
    pub intonation: Option<i64>,
    pub rhythm: Option<i64>,
    pub warnings: Vec<Warn>,
    pub words: Vec<WordReport>,
}

impl Report {
    /// The report for audio that failed a quality gate.
    pub fn rejected(text: &str, status: &'static str) -> Report {
        Report {
            version: "1",
            text: text.into(),
            status,
            overall: None,
            accuracy: None,
            completeness: None,
            intonation: None,
            rhythm: None,
            warnings: vec![],
            words: vec![],
        }
    }
}

/// Python's `round(x, 3)`: correctly rounded decimal.
fn round3(x: f64) -> f64 {
    format!("{x:.3}").parse().unwrap_or(x)
}

/// Python's `round(x)`: halves go to even.
fn round_int(x: f64) -> i64 {
    x.round_ties_even() as i64
}

fn mean_score(scores: &[i64]) -> Option<i64> {
    (!scores.is_empty()).then(|| round_int(scores.iter().sum::<i64>() as f64 / scores.len() as f64))
}

/// Index of the first largest value, as numpy argmax.
fn argmax(row: &[f64]) -> usize {
    let mut best = 0;
    for (i, &x) in row.iter().enumerate() {
        if x > row[best] {
            best = i;
        }
    }
    best
}

fn log_softmax(row: &[f64]) -> Vec<f64> {
    let peak = row.iter().cloned().fold(f64::NEG_INFINITY, f64::max);
    let total: f64 = row.iter().map(|&x| (x - peak).exp()).sum();
    row.iter().map(|&x| x - peak - total.ln()).collect()
}

impl Data {
    pub fn from_json(json: &str) -> Result<Data, String> {
        serde_json::from_str(json).map_err(|e| format!("bad scoring data: {e}"))
    }

    fn strip_marks(&self, symbol: &str) -> String {
        let mut s: String = symbol.nfd().collect();
        for mark in &self.symbols.strip {
            s = s.replace(mark.as_str(), "");
        }
        s.nfc().collect()
    }

    /// Remove marks, then apply the symbol map. A symbol that would vanish is kept as it is.
    fn normalize_symbol(&self, raw: &str, map: &HashMap<String, String>) -> String {
        let stripped = self.strip_marks(raw);
        let mapped = map.get(&stripped).cloned().unwrap_or(stripped);
        if mapped.is_empty() {
            raw.to_string()
        } else {
            mapped
        }
    }

    /// Score one recording. `logits` is row-major [frames, vocab] model output for the prepared
    /// audio, which lasted `seconds` and starts `offset` seconds into the recording.
    pub fn score(&self, text: &str, logits: &[f32], offset: f64, seconds: f64) -> Result<Report, String> {
        let phrase = self
            .texts
            .get(text)
            .ok_or_else(|| format!("no scoring data for {text:?}; run `make scoring-data`"))?;
        let size = self.vocab.len();
        if logits.is_empty() || logits.len() % size != 0 {
            return Err(format!("model output of {} values does not fit {size} tokens", logits.len()));
        }
        let frames = logits.len() / size;
        let frame_seconds = seconds / frames as f64;

        let masked: Vec<bool> = (0..size)
            .map(|i| i != self.blank && SPECIALS.contains(&self.vocab[i].as_str()))
            .collect();
        let clean: Vec<f64> = logits
            .iter()
            .enumerate()
            .map(|(i, &x)| if masked[i % size] { f64::NEG_INFINITY } else { x as f64 })
            .collect();
        let log_probs: Vec<f64> = clean.chunks(size).flat_map(log_softmax).collect();

        // Free recognition: argmax per frame, collapse repeats, drop blanks.
        let map: HashMap<String, String> =
            self.symbols.map.iter().map(|(k, v)| (self.strip_marks(k), v.clone())).collect();
        let mut decoded = Vec::new();
        let mut previous = None;
        for row in log_probs.chunks(size) {
            let best = argmax(row);
            if previous != Some(best) && best != self.blank {
                decoded.push(self.normalize_symbol(&self.vocab[best], &map));
            }
            previous = Some(best);
        }

        let expected: Vec<Expected> = phrase
            .phonemes
            .iter()
            .map(|(symbol, word, optional)| Expected { symbol: symbol.clone(), word: *word, optional: *optional })
            .collect();
        if expected.iter().all(|p| p.optional) {
            return Err(format!("no required phonemes for {text:?}"));
        }
        let targets: Vec<usize> = expected
            .iter()
            .map(|p| {
                self.vocab
                    .iter()
                    .position(|t| *t == p.symbol)
                    .ok_or_else(|| format!("phoneme {:?} is not in the model vocabulary", p.symbol))
            })
            .collect::<Result<_, _>>()?;
        let compared = diff::align(&expected, &decoded);

        let mut warnings = Vec::new();
        let alignment: Option<Alignment> = match forced_align(&log_probs, size, &targets, self.blank) {
            Err(error) => {
                warnings.push(Warn { code: "text_mismatch", detail: format!("audio is too short for the text: {error}") });
                None
            }
            Ok(a) => {
                let free: f64 = log_probs.chunks(size).map(|r| r[argmax(r)]).sum();
                let gap = (free - a.log_likelihood) / frames as f64;
                let limit = self.config.verdicts.text_mismatch_gap;
                if gap > limit {
                    warnings.push(Warn {
                        code: "text_mismatch",
                        detail: format!("expected text fits the audio poorly (gap {gap:.2} per frame, limit {limit:.2})"),
                    });
                }
                Some(a)
            }
        };
        // A phoneme lasts from its first aligned frame to the next phoneme's first frame.
        let times: Option<Vec<(f64, f64)>> = alignment.as_ref().map(|a| {
            let starts: Vec<usize> = a.frames.iter().map(|f| f[0]).collect();
            let last = a.frames.last().and_then(|f| f.last()).map_or(0, |&f| f + 1);
            starts
                .iter()
                .enumerate()
                .map(|(i, &s)| {
                    let end = starts.get(i + 1).copied().unwrap_or(last);
                    (s as f64 * frame_seconds, end as f64 * frame_seconds)
                })
                .collect()
        });

        // Posteriors over phoneme tokens only: CTC output is spiky, blank wins most frames.
        let ids: Vec<usize> = (0..size)
            .filter(|&i| {
                let t = self.vocab[i].as_str();
                i != self.blank && t != "<pad>" && !SPECIALS.contains(&t)
            })
            .collect();
        let log_q: Vec<Vec<f64>> = clean
            .chunks(size)
            .map(|row| log_softmax(&ids.iter().map(|&i| row[i]).collect::<Vec<_>>()))
            .collect();

        let verdicts = &self.config.verdicts;
        let mut phonemes = Vec::with_capacity(expected.len());
        for (index, item) in expected.iter().enumerate() {
            let (mut score, mut lpr, mut competitor, mut start, mut end) = (0, None, None, None, None);
            let mut relative = None;
            if let (Some(a), Some(times)) = (&alignment, &times) {
                let column = ids
                    .iter()
                    .position(|&i| i == targets[index])
                    .ok_or_else(|| format!("{:?} is not a phoneme token", item.symbol))?;
                let own = &a.frames[index];
                let count = own.len() as f64;
                let (mut posterior, mut ratio, mut closeness) = (0.0, 0.0, 0.0);
                let mut mean_q = vec![0.0; ids.len()];
                for &t in own {
                    let row = &log_q[t];
                    posterior += row[column].exp();
                    closeness += (row[column] - row[argmax(row)]).exp();
                    let best_other = row
                        .iter()
                        .enumerate()
                        .filter(|&(c, _)| c != column)
                        .fold(f64::NEG_INFINITY, |m, (_, &x)| m.max(x));
                    ratio += row[column] - best_other;
                    for (sum, &x) in mean_q.iter_mut().zip(row) {
                        *sum += x.exp();
                    }
                }
                for v in mean_q.iter_mut() {
                    *v /= count;
                }
                mean_q[column] = -1.0;
                score = round_int(100.0 * (posterior / count).min(1.0));
                relative = Some(round_int(100.0 * (closeness / count)));
                lpr = Some(round3(ratio / count));
                competitor = Some(self.normalize_symbol(&self.vocab[ids[argmax(&mean_q)]], &map));
                let at = |t: f64| round3((t + offset).max(0.0));
                (start, end) = (Some(at(times[index].0)), Some(at(times[index].1)));
            }
            let kind = compared.kinds[index];
            let status = if item.optional && kind == Kind::Del {
                "skipped"
            } else if score < verdicts.wrong_below_score || kind != Kind::Match {
                "wrong"
            } else if score >= verdicts.correct_min_score {
                "correct"
            } else {
                "close"
            };
            phonemes.push(PhonemeReport {
                expected: item.symbol.clone(),
                heard: compared.heard[index].clone(),
                status,
                score: Some(score),
                best_competitor: competitor,
                lpr,
                optional: item.optional,
                start,
                end,
                relative,
            });
        }

        let counted = |list: &[PhonemeReport]| -> Vec<i64> {
            list.iter().filter(|p| p.status != "skipped").filter_map(|p| p.score).collect()
        };
        let words = phrase
            .words
            .iter()
            .enumerate()
            .map(|(w, word)| {
                let own: Vec<PhonemeReport> = phonemes
                    .iter()
                    .zip(&expected)
                    .filter(|(_, e)| e.word == w)
                    .map(|(p, _)| p.clone())
                    .collect();
                WordReport {
                    text: word.clone(),
                    score: mean_score(&counted(&own)),
                    start: own.iter().filter_map(|p| p.start).reduce(f64::min),
                    end: own.iter().filter_map(|p| p.end).reduce(f64::max),
                    extra: compared.extra.get(&w).cloned().unwrap_or_default(),
                    phonemes: own,
                }
            })
            .collect();

        let accuracy = mean_score(&counted(&phonemes)).unwrap_or(0);
        let required: Vec<i64> = expected
            .iter()
            .zip(&compared.kinds)
            .filter(|(e, _)| !e.optional)
            .map(|(_, &k)| i64::from(k != Kind::Del))
            .collect();
        let completeness = round_int(100.0 * required.iter().sum::<i64>() as f64 / required.len() as f64);

        Ok(Report {
            overall: Some(accuracy), // v1: prosody is reported separately
            accuracy: Some(accuracy),
            completeness: Some(completeness),
            warnings,
            words,
            ..Report::rejected(text, "ok")
        })
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn data() -> Data {
        Data::from_json(
            r#"{"vocab":["<pad>","<s>","</s>","<unk>","a","iː"],"blank":0,
            "symbols":{"strip":["ː"],"map":{}},
            "config":{"trim_top_db":30,"pad_seconds":0.1,"peak_dbfs":-1,"min_seconds":0.3,
              "max_seconds":15,"min_rms_dbfs":-45,"clip_level":0.999,"max_clipped_fraction":0.01,
              "correct_min_score":70,"wrong_below_score":40,"text_mismatch_gap":0.5},
            "texts":{"ah":{"words":["ah"],"phonemes":[["a",0,false]]}}}"#,
        )
        .unwrap()
    }

    fn logits(best: &[usize]) -> Vec<f32> {
        best.iter().flat_map(|&b| (0..6).map(move |v| if v == b { 10.0 } else { 0.0 })).collect()
    }

    #[test]
    fn right_sound_scores_high() {
        let r = data().score("ah", &logits(&[0, 4, 4, 0]), 0.0, 0.08).unwrap();
        assert_eq!((r.accuracy, r.completeness), (Some(100), Some(100)));
        let p = &r.words[0].phonemes[0];
        assert_eq!((p.status, p.heard.as_deref()), ("correct", Some("a")));
        assert_eq!((p.start, p.end), (Some(0.02), Some(0.06)));
        assert_eq!(p.relative, Some(100));
    }

    #[test]
    fn the_favourite_counts_in_full_even_when_the_model_is_unsure() {
        // frame favours "a" only slightly over "i": low probability, still the favourite
        let flat: Vec<f32> = (0..4).flat_map(|_| [0.0, 0.0, 0.0, 0.0, 0.1, 0.0]).collect();
        let r = data().score("ah", &flat, 0.0, 0.08).unwrap();
        let p = &r.words[0].phonemes[0];
        assert_eq!(p.relative, Some(100));
        assert!(p.score.unwrap() < 70);
    }

    #[test]
    fn other_sound_is_wrong_and_named_without_marks() {
        let r = data().score("ah", &logits(&[0, 5, 5, 0]), 0.0, 0.08).unwrap();
        let p = &r.words[0].phonemes[0];
        assert_eq!((p.status, p.heard.as_deref(), p.best_competitor.as_deref()), ("wrong", Some("i"), Some("i")));
        assert!(r.warnings.iter().any(|w| w.code == "text_mismatch"));
    }

    #[test]
    fn unknown_text_is_an_error() {
        assert!(data().score("oh", &logits(&[4]), 0.0, 0.02).is_err());
    }
}
