//! Downmix, windowed-sinc resample to 16 kHz, zero-mean/unit-variance normalise.
pub const TARGET: u32 = 16_000;

pub fn downmix(interleaved: &[f32], channels: usize) -> Vec<f32> {
    if channels <= 1 {
        return interleaved.to_vec();
    }
    interleaved
        .chunks(channels)
        .map(|c| c.iter().sum::<f32>() / channels as f32)
        .collect()
}

pub fn to_16k_mono(x: &[f32], rate: u32) -> Vec<f32> {
    if rate == TARGET {
        return x.to_vec();
    }
    let ratio = rate as f64 / TARGET as f64; // input samples per output sample
    let n_out = (x.len() as f64 / ratio).floor() as usize;
    let cutoff = (1.0 / ratio).min(1.0); // lowpass at output Nyquist when downsampling
    let half = 16.0_f64; // zero crossings each side
    let mut out = Vec::with_capacity(n_out);
    for i in 0..n_out {
        let c = i as f64 * ratio;
        let w = half / cutoff;
        let lo = (c - w).ceil().max(0.0) as usize;
        let hi = ((c + w).floor() as usize).min(x.len().saturating_sub(1));
        let mut acc = 0.0f64;
        for j in lo..=hi {
            let d = j as f64 - c;
            let a = d * cutoff;
            let sinc = if a.abs() < 1e-9 { 1.0 } else { (std::f64::consts::PI * a).sin() / (std::f64::consts::PI * a) };
            let win = 0.5 * (1.0 + (std::f64::consts::PI * d / w).cos());
            acc += x[j] as f64 * sinc * win * cutoff;
        }
        out.push(acc as f32);
    }
    out
}

pub fn normalize_zmuv(x: &mut [f32]) {
    if x.is_empty() {
        return;
    }
    let n = x.len() as f64;
    let mean = x.iter().map(|&v| v as f64).sum::<f64>() / n;
    let var = x.iter().map(|&v| (v as f64 - mean).powi(2)).sum::<f64>() / n;
    let sd = (var + 1e-7).sqrt();
    for v in x.iter_mut() {
        *v = ((*v as f64 - mean) / sd) as f32;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn length_and_tone_preserved() {
        let rate = 48_000u32;
        let x: Vec<f32> = (0..rate as usize).map(|i| (2.0 * std::f32::consts::PI * 440.0 * i as f32 / rate as f32).sin()).collect();
        let y = to_16k_mono(&x, rate);
        assert!((y.len() as i64 - 16_000).abs() <= 1);
        let k = 8000; // check a mid sample against the ideal tone
        let ideal = (2.0 * std::f32::consts::PI * 440.0 * k as f32 / 16_000.0).sin();
        assert!((y[k] - ideal).abs() < 0.02);
    }

    #[test]
    fn zmuv() {
        let mut x = vec![1.0, 2.0, 3.0, 4.0];
        normalize_zmuv(&mut x);
        let m: f32 = x.iter().sum::<f32>() / 4.0;
        assert!(m.abs() < 1e-5);
    }

    #[test]
    fn downmix_stereo() {
        assert_eq!(downmix(&[1.0, 3.0, 2.0, 4.0], 2), vec![2.0, 3.0]);
    }
}
