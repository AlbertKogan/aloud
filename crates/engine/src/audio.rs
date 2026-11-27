//! Port of pronscore `audio.py` (`prepare`) for 16 kHz mono input: trim, quality gates, peak
//! normalise. The browser decodes and resamples before calling this.
use serde::Deserialize;

pub const RATE: usize = 16_000;
// librosa.effects.trim defaults
const FRAME: usize = 2048;
const HOP: usize = 512;

#[derive(Clone, Debug, Deserialize)]
pub struct Gates {
    pub trim_top_db: f64,
    pub pad_seconds: f64,
    pub peak_dbfs: f64,
    pub min_seconds: f64,
    pub max_seconds: f64,
    pub min_rms_dbfs: f64,
    pub clip_level: f64,
    pub max_clipped_fraction: f64,
}

#[derive(Debug)]
pub struct Prepared {
    pub samples: Vec<f32>,
    /// Time in the original recording of `samples[0]`, in seconds.
    pub offset: f64,
    /// Gate error code; the samples are unusable if set.
    pub error: Option<&'static str>,
}

/// Non-silent interval as librosa.effects.trim finds it: centred, zero-padded RMS frames,
/// compared in decibels with the loudest frame.
fn trim_bounds(x: &[f32], top_db: f64) -> (usize, usize) {
    let half = FRAME / 2;
    let frames = 1 + x.len() / HOP;
    let power: Vec<f64> = (0..frames)
        .map(|f| {
            // frame f covers x[f*HOP - half .. f*HOP + half), zero outside the signal
            let start = (f * HOP).saturating_sub(half);
            let end = (f * HOP + half).min(x.len());
            let sum: f64 = x[start.min(end)..end].iter().map(|&v| v as f64 * v as f64).sum();
            sum / FRAME as f64
        })
        .collect();
    let db = |p: f64| 10.0 * p.max(1e-10).log10();
    let peak = db(power.iter().cloned().fold(0.0, f64::max));
    let loud = |p: &f64| db(*p) - peak > -top_db;
    match (power.iter().position(loud), power.iter().rposition(loud)) {
        (Some(first), Some(last)) => ((first * HOP).min(x.len()), ((last + 1) * HOP).min(x.len())),
        _ => (0, 0),
    }
}

pub fn prepare(x: &[f32], gates: &Gates) -> Prepared {
    let fail = |samples: Vec<f32>, code| Prepared { samples, offset: 0.0, error: Some(code) };
    if x.is_empty() {
        return fail(vec![], "too_short");
    }
    let clipped = x.iter().filter(|v| v.abs() as f64 >= gates.clip_level).count() as f64 / x.len() as f64;

    let (start, end) = trim_bounds(x, gates.trim_top_db);
    let trimmed = &x[start..end];
    let seconds = trimmed.len() as f64 / RATE as f64;
    if seconds < gates.min_seconds {
        return fail(trimmed.to_vec(), "too_short");
    }
    let rms = (trimmed.iter().map(|&v| v as f64 * v as f64).sum::<f64>() / trimmed.len() as f64).sqrt();
    if rms < 10f64.powf(gates.min_rms_dbfs / 20.0) {
        return fail(trimmed.to_vec(), "too_quiet");
    }
    if clipped > gates.max_clipped_fraction {
        return fail(trimmed.to_vec(), "clipped");
    }
    if seconds > gates.max_seconds {
        return fail(trimmed.to_vec(), "too_long");
    }

    // Pad back with the original audio, and with zeros where it runs out.
    let pad = (gates.pad_seconds * RATE as f64).round_ties_even() as usize;
    let left = start.saturating_sub(pad);
    let right = (end + pad).min(x.len());
    let mut padded = vec![0.0f32; pad - (start - left)];
    padded.extend_from_slice(&x[left..right]);
    padded.resize(padded.len() + pad - (right - end), 0.0);

    let peak = padded.iter().fold(0.0f32, |m, v| m.max(v.abs()));
    let gain = (10f64.powf(gates.peak_dbfs / 20.0) / peak as f64) as f32;
    for v in padded.iter_mut() {
        *v *= gain;
    }
    Prepared { samples: padded, offset: (start as f64 - pad as f64) / RATE as f64, error: None }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn gates() -> Gates {
        Gates {
            trim_top_db: 30.0,
            pad_seconds: 0.1,
            peak_dbfs: -1.0,
            min_seconds: 0.3,
            max_seconds: 15.0,
            min_rms_dbfs: -45.0,
            clip_level: 0.999,
            max_clipped_fraction: 0.01,
        }
    }

    fn tone(seconds: f64, amplitude: f32) -> Vec<f32> {
        (0..(seconds * RATE as f64) as usize).map(|i| amplitude * (i as f32 * 0.2).sin()).collect()
    }

    #[test]
    fn gates_reject_bad_audio() {
        assert_eq!(prepare(&[], &gates()).error, Some("too_short"));
        assert_eq!(prepare(&tone(0.1, 0.5), &gates()).error, Some("too_short"));
        assert_eq!(prepare(&tone(1.0, 0.001), &gates()).error, Some("too_quiet"));
        assert_eq!(prepare(&tone(16.0, 0.5), &gates()).error, Some("too_long"));
        assert_eq!(prepare(&vec![1.0; RATE], &gates()).error, Some("clipped"));
    }

    #[test]
    fn trims_silence_pads_and_normalises() {
        let mut x = vec![0.0; RATE];
        x.extend(tone(1.0, 0.2));
        x.extend(vec![0.0; RATE]);
        let p = prepare(&x, &gates());
        assert_eq!(p.error, None);
        // one second of tone, up to a frame of slack, plus 100 ms each side
        let seconds = p.samples.len() as f64 / RATE as f64;
        assert!((1.2..1.35).contains(&seconds), "{seconds}");
        assert!((0.8..0.9).contains(&p.offset), "{}", p.offset);
        let peak = p.samples.iter().fold(0.0f32, |m, v| m.max(v.abs()));
        assert!((peak - 0.891).abs() < 0.001);
    }
}
