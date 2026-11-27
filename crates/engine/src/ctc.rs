//! CTC greedy decoding. Blank is id 0 (`<pad>`); ids 1..=3 are `<s> </s> <unk>`.
use std::collections::HashMap;

pub struct Vocab {
    pub tokens: Vec<String>, // id -> symbol
    pub blank: u32,
}

impl Vocab {
    pub fn from_json(s: &str) -> Result<Self, String> {
        let m: HashMap<String, u32> = serde_json::from_str(s).map_err(|e| e.to_string())?;
        let n = m.values().max().map(|x| *x as usize + 1).ok_or("empty vocab")?;
        let mut tokens = vec![String::new(); n];
        for (k, v) in m {
            tokens[v as usize] = k;
        }
        Ok(Vocab { tokens, blank: 0 })
    }
}

#[derive(Clone, Debug, PartialEq)]
pub struct Emitted {
    pub tok: u32,
    pub frame: u32, // x 20 ms = start time
}

pub const FRAME_MS: u32 = 20;

/// `logits` is row-major [frames, n_vocab].
pub fn greedy(logits: &[f32], frames: usize, n_vocab: usize) -> Vec<Emitted> {
    let (mut prev, mut out) = (0u32, vec![]);
    for t in 0..frames {
        let row = &logits[t * n_vocab..(t + 1) * n_vocab];
        let mut a = 0usize;
        for (i, &x) in row.iter().enumerate() {
            if x > row[a] {
                a = i;
            }
        }
        let a = a as u32;
        if a != prev && a > 3 {
            out.push(Emitted { tok: a, frame: t as u32 });
        }
        prev = a;
    }
    out
}

pub fn symbols(e: &[Emitted], v: &Vocab) -> Vec<String> {
    e.iter().map(|x| v.tokens[x.tok as usize].clone()).collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn collapses_repeats_and_drops_blank() {
        // vocab 6: argmax sequence 0,4,4,0,4,5,5
        let seq = [0usize, 4, 4, 0, 4, 5, 5];
        let mut l = vec![];
        for s in seq {
            let mut r = vec![0.0f32; 6];
            r[s] = 1.0;
            l.extend(r);
        }
        let e = greedy(&l, seq.len(), 6);
        let toks: Vec<u32> = e.iter().map(|x| x.tok).collect();
        assert_eq!(toks, vec![4, 4, 5]); // blank between the two 4s keeps both
        assert_eq!(e[2].frame, 5);
    }

    #[test]
    fn skips_special_tokens() {
        let mut l = vec![0.0f32; 6];
        l[2] = 1.0;
        assert!(greedy(&l, 1, 6).is_empty());
    }
}
