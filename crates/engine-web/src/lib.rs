//! JavaScript bindings for scoring in the browser. The model itself runs in ONNX Runtime Web;
//! this prepares its input and turns its logits into a report.
use engine::audio::{self, Prepared, RATE};
use engine::report::{Data, Report};
use engine::resample::normalize_zmuv;
use wasm_bindgen::prelude::*;

#[wasm_bindgen]
pub struct Scorer {
    data: Data,
}

#[wasm_bindgen]
impl Scorer {
    /// `json` is the content of `scoring-data.json`.
    #[wasm_bindgen(constructor)]
    pub fn new(json: &str) -> Result<Scorer, JsError> {
        Ok(Scorer { data: Data::from_json(json).map_err(|e| JsError::new(&e))? })
    }

    /// Trim, check and normalise a 16 kHz mono recording.
    pub fn prepare(&self, samples: &[f32]) -> Take {
        Take(audio::prepare(samples, &self.data.config.gates))
    }

    /// The report (JSON) for a take that failed a quality gate, or `undefined` if it passed.
    pub fn rejection(&self, text: &str, take: &Take) -> Result<Option<String>, JsError> {
        take.0.error.map(|code| to_json(&Report::rejected(text.trim(), code))).transpose()
    }

    /// The report (JSON) from the model output for `take.model_input()`.
    pub fn score(&self, text: &str, take: &Take, logits: &[f32]) -> Result<String, JsError> {
        let seconds = take.0.samples.len() as f64 / RATE as f64;
        let report = self
            .data
            .score(text.trim(), logits, take.0.offset, seconds)
            .map_err(|e| JsError::new(&e))?;
        to_json(&report)
    }
}

fn to_json(report: &Report) -> Result<String, JsError> {
    serde_json::to_string(report).map_err(|e| JsError::new(&e.to_string()))
}

#[wasm_bindgen]
pub struct Take(Prepared);

#[wasm_bindgen]
impl Take {
    /// Zero mean, unit variance: what the model's own processor does.
    pub fn model_input(&self) -> Vec<f32> {
        let mut x = self.0.samples.clone();
        normalize_zmuv(&mut x);
        x
    }
}
