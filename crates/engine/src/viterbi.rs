//! Port of pronscore `align/ctc_viterbi.py`: the best CTC path that spells exactly `targets`.

#[derive(Debug)]
pub struct Alignment {
    /// For each target, the frames labelled with it (never empty).
    pub frames: Vec<Vec<usize>>,
    /// Log-likelihood of the best path.
    pub log_likelihood: f64,
}

/// `log_probs` is row-major [frames, vocab]. States interleave blanks with targets; a frame may
/// stay in its state, advance by one, or skip the blank between two different targets.
pub fn forced_align(log_probs: &[f64], vocab: usize, targets: &[usize], blank: usize) -> Result<Alignment, String> {
    let total_frames = log_probs.len() / vocab;
    let count = targets.len();
    if count == 0 {
        return Err("empty target sequence".into());
    }
    let repeats = targets.windows(2).filter(|w| w[0] == w[1]).count();
    if total_frames < count + repeats {
        return Err(format!("{total_frames} frames cannot hold {count} phonemes"));
    }

    let size = 2 * count + 1;
    let mut states = vec![blank; size];
    for (i, &t) in targets.iter().enumerate() {
        states[2 * i + 1] = t;
    }
    let can_skip: Vec<bool> = (0..size).map(|s| s >= 3 && s % 2 == 1 && states[s] != states[s - 2]).collect();
    let emit = |t: usize, s: usize| log_probs[t * vocab + states[s]];

    let mut score: Vec<f64> = (0..size).map(|s| if s < 2 { emit(0, s) } else { f64::NEG_INFINITY }).collect();
    let mut back = vec![0u8; total_frames * size]; // states advanced: 0, 1 or 2
    let mut next = vec![0.0; size];
    for t in 1..total_frames {
        for s in 0..size {
            // ties go to the smaller step, as numpy argmax does
            let (mut best, mut step) = (score[s], 0u8);
            if s >= 1 && score[s - 1] > best {
                (best, step) = (score[s - 1], 1);
            }
            if can_skip[s] && score[s - 2] > best {
                (best, step) = (score[s - 2], 2);
            }
            back[t * size + s] = step;
            next[s] = best + emit(t, s);
        }
        std::mem::swap(&mut score, &mut next);
    }

    let mut state = if score[size - 1] >= score[size - 2] { size - 1 } else { size - 2 };
    let log_likelihood = score[state];
    if !log_likelihood.is_finite() {
        return Err("no valid alignment path".into());
    }
    let mut frames = vec![Vec::new(); count];
    for t in (0..total_frames).rev() {
        if state % 2 == 1 {
            frames[state / 2].push(t);
        }
        state -= back[t * size + state] as usize;
    }
    for f in frames.iter_mut() {
        f.reverse();
    }
    Ok(Alignment { frames, log_likelihood })
}

#[cfg(test)]
mod tests {
    use super::*;

    fn probs(best: &[usize], vocab: usize) -> Vec<f64> {
        best.iter()
            .flat_map(|&b| (0..vocab).map(move |v| if v == b { -0.1 } else { -5.0 }))
            .collect()
    }

    #[test]
    fn follows_the_best_path() {
        let p = probs(&[0, 1, 1, 0, 2], 3);
        let a = forced_align(&p, 3, &[1, 2], 0).unwrap();
        assert_eq!(a.frames, vec![vec![1, 2], vec![4]]);
        assert!((a.log_likelihood + 0.5).abs() < 1e-9);
    }

    #[test]
    fn repeated_targets_need_a_blank_between() {
        let a = forced_align(&probs(&[1, 0, 1], 2), 2, &[1, 1], 0).unwrap();
        assert_eq!(a.frames, vec![vec![0], vec![2]]);
        assert!(forced_align(&probs(&[1, 1], 2), 2, &[1, 1], 0).is_err());
    }
}
