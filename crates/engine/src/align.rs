//! Feature-aware Needleman-Wunsch, Score and difference list.
//! Word spans and Card lookup are out of scope for milestone 1: differences carry token indices and symbols only.
use crate::features::{features, Feat, Kind};

pub const GAP: f32 = 0.8;
pub const NEAR: f32 = 0.4; // substitutions cheaper than this are flagged `near`

pub fn sub_cost(a: &str, b: &str) -> f32 {
    if a == b {
        return 0.0;
    }
    let (fa, fb): (Feat, Feat) = match (features(a), features(b)) {
        (Some(x), Some(y)) => (x, y),
        _ => return 1.0, // unknown symbol: wrong unless identical
    };
    if fa.kind != fb.kind {
        return 1.0;
    }
    let d = |x: u8, y: u8| x.abs_diff(y) as f32;
    let c = match fa.kind {
        Kind::V => {
            0.15 * d(fa.height, fb.height)
                + 0.15 * d(fa.back, fb.back)
                + if fa.round != fb.round { 0.3 } else { 0.0 }
                + if fa.nasal != fb.nasal { 0.4 } else { 0.0 }
        }
        Kind::C => {
            0.2 * d(fa.place, fb.place)
                + if fa.manner != fb.manner { 0.3 } else { 0.0 }
                + if fa.voiced != fb.voiced { 0.2 } else { 0.0 }
        }
        _ => 0.5 * d(fa.place, fb.place) + if fa.round != fb.round { 0.3 } else { 0.0 },
    };
    c.clamp(0.05, 1.0)
}

#[derive(Clone, Debug, PartialEq)]
pub enum Op {
    Match { r: usize, h: usize },
    Sub { r: usize, h: usize, cost: f32 },
    Del { r: usize }, // Reference sound missing from the attempt
    Ins { h: usize }, // extra sound in the attempt
}

pub fn align(reference: &[String], hyp: &[String]) -> Vec<Op> {
    let (n, m) = (reference.len(), hyp.len());
    let mut d = vec![vec![0.0f32; m + 1]; n + 1];
    for i in 1..=n { d[i][0] = i as f32 * GAP; }
    for j in 1..=m { d[0][j] = j as f32 * GAP; }
    for i in 1..=n {
        for j in 1..=m {
            let s = d[i - 1][j - 1] + sub_cost(&reference[i - 1], &hyp[j - 1]);
            d[i][j] = s.min(d[i - 1][j] + GAP).min(d[i][j - 1] + GAP);
        }
    }
    let (mut i, mut j, mut ops) = (n, m, vec![]);
    while i > 0 || j > 0 {
        if i > 0 && j > 0 {
            let c = sub_cost(&reference[i - 1], &hyp[j - 1]);
            if (d[i][j] - (d[i - 1][j - 1] + c)).abs() < 1e-5 {
                ops.push(if c == 0.0 { Op::Match { r: i - 1, h: j - 1 } } else { Op::Sub { r: i - 1, h: j - 1, cost: c } });
                i -= 1;
                j -= 1;
                continue;
            }
        }
        if i > 0 && (d[i][j] - (d[i - 1][j] + GAP)).abs() < 1e-5 {
            ops.push(Op::Del { r: i - 1 });
            i -= 1;
        } else {
            ops.push(Op::Ins { h: j - 1 });
            j -= 1;
        }
    }
    ops.reverse();
    ops
}

#[derive(Clone, Debug, PartialEq)]
pub enum DiffKind { Sub, Missing, Extra }

#[derive(Clone, Debug)]
pub struct Difference {
    pub kind: DiffKind,
    pub ref_idx: Option<usize>,
    pub hyp_idx: Option<usize>,
    pub expected: Option<String>,
    pub said: Option<String>,
    pub near: bool,
}

#[derive(Clone, Debug)]
pub struct CompareResult {
    pub matched: u32,
    pub total: u32,
    pub ops: Vec<Op>,
    pub diffs: Vec<Difference>,
}

impl CompareResult {
    pub fn score_text(&self) -> String { format!("{} of {}", self.matched, self.total) }
    pub fn score_frac(&self) -> f32 { if self.total == 0 { 0.0 } else { self.matched as f32 / self.total as f32 } }
}

pub fn compare(reference: &[String], hyp: &[String]) -> CompareResult {
    let ops = align(reference, hyp);
    let mut matched = 0;
    let mut diffs = vec![];
    for op in &ops {
        match op {
            Op::Match { .. } => matched += 1,
            Op::Sub { r, h, cost } => diffs.push(Difference {
                kind: DiffKind::Sub, ref_idx: Some(*r), hyp_idx: Some(*h),
                expected: Some(reference[*r].clone()), said: Some(hyp[*h].clone()), near: *cost < NEAR,
            }),
            Op::Del { r } => diffs.push(Difference {
                kind: DiffKind::Missing, ref_idx: Some(*r), hyp_idx: None,
                expected: Some(reference[*r].clone()), said: None, near: false,
            }),
            Op::Ins { h } => diffs.push(Difference {
                kind: DiffKind::Extra, ref_idx: None, hyp_idx: Some(*h),
                expected: None, said: Some(hyp[*h].clone()), near: false,
            }),
        }
    }
    CompareResult { matched, total: reference.len() as u32, ops, diffs }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn v(s: &str) -> Vec<String> { s.split(' ').filter(|x| !x.is_empty()).map(String::from).collect() }

    #[test]
    fn identical_is_full_score() {
        let r = compare(&v("s ɛ p a f o"), &v("s ɛ p a f o"));
        assert_eq!((r.matched, r.total), (6, 6));
        assert!(r.diffs.is_empty());
    }

    #[test]
    fn substitution_reported_at_the_right_index() {
        let r = compare(&v("s ɛ p a f o"), &v("s ɛ p a f u"));
        assert_eq!(r.matched, 5);
        assert_eq!(r.diffs.len(), 1);
        assert_eq!(r.diffs[0].ref_idx, Some(5));
        assert_eq!(r.diffs[0].expected.as_deref(), Some("o"));
        assert_eq!(r.diffs[0].said.as_deref(), Some("u"));
    }

    #[test]
    fn deletion_lowers_score_insertion_does_not() {
        let del = compare(&v("t y"), &v("t"));
        assert_eq!((del.matched, del.total), (1, 2));
        assert_eq!(del.diffs[0].kind, DiffKind::Missing);
        let ins = compare(&v("t y"), &v("t ə y"));
        assert_eq!((ins.matched, ins.total), (2, 2));
        assert_eq!(ins.diffs[0].kind, DiffKind::Extra);
    }

    #[test]
    fn feature_costs_keep_alignment_sane() {
        assert!(sub_cost("e", "ɛ") < sub_cost("e", "k"));
        assert!(sub_cost("ɛ̃", "ɑ̃") < 1.0);
        // a vowel change must not shift the rest of the alignment
        let r = compare(&v("b ɔ̃ ʒ u ʁ"), &v("b ɔ ʒ u ʁ"));
        assert_eq!(r.matched, 4);
        assert_eq!(r.diffs.len(), 1);
        assert_eq!(r.diffs[0].kind, DiffKind::Sub);
    }

    #[test]
    fn empty_attempt_is_all_missing() {
        let r = compare(&v("a b"), &[]);
        assert_eq!((r.matched, r.total, r.diffs.len()), (0, 2, 2));
    }
}
