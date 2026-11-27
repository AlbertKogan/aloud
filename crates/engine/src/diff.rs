//! Port of pronscore `diff.py`: Levenshtein alignment of expected and heard phonemes.
//! Costs are 1 for substitution, deletion and insertion; deleting an optional phoneme costs 0.
use std::collections::HashMap;
use unicode_normalization::UnicodeNormalization;

#[derive(Clone, Copy, Debug, PartialEq)]
pub enum Kind {
    Match,
    Sub,
    Del,
}

#[derive(Debug)]
pub struct Expected {
    pub symbol: String,
    pub word: usize,
    pub optional: bool,
}

#[derive(Debug)]
pub struct Diff {
    /// What happened to each expected phoneme.
    pub kinds: Vec<Kind>,
    /// Symbol heard in its place, `None` if deleted.
    pub heard: Vec<Option<String>>,
    /// Word index -> inserted symbols.
    pub extra: HashMap<usize, Vec<String>>,
}

pub fn align(expected: &[Expected], heard: &[String]) -> Diff {
    let (n, m) = (expected.len(), heard.len());
    let nfc = |s: &str| s.nfc().collect::<String>();
    let want: Vec<String> = expected.iter().map(|p| nfc(&p.symbol)).collect();
    let got: Vec<String> = heard.iter().map(|s| nfc(s)).collect();
    let delete: Vec<u32> = expected.iter().map(|p| u32::from(!p.optional)).collect();

    let mut cost = vec![vec![0u32; m + 1]; n + 1];
    for j in 1..=m {
        cost[0][j] = j as u32;
    }
    for i in 1..=n {
        cost[i][0] = cost[i - 1][0] + delete[i - 1];
        for j in 1..=m {
            let substitute = u32::from(want[i - 1] != got[j - 1]);
            cost[i][j] = (cost[i - 1][j - 1] + substitute)
                .min(cost[i - 1][j] + delete[i - 1])
                .min(cost[i][j - 1] + 1);
        }
    }

    // Backtrace. On ties prefer match/sub, then del, then ins.
    enum Op {
        Pair(Kind, usize, usize),
        Del(usize),
        Ins(usize),
    }
    let mut ops = Vec::new();
    let (mut i, mut j) = (n, m);
    while i > 0 || j > 0 {
        if i > 0 && j > 0 {
            let same = want[i - 1] == got[j - 1];
            if cost[i][j] == cost[i - 1][j - 1] + u32::from(!same) {
                ops.push(Op::Pair(if same { Kind::Match } else { Kind::Sub }, i - 1, j - 1));
                (i, j) = (i - 1, j - 1);
                continue;
            }
        }
        if i > 0 && cost[i][j] == cost[i - 1][j] + delete[i - 1] {
            ops.push(Op::Del(i - 1));
            i -= 1;
        } else {
            ops.push(Op::Ins(j - 1));
            j -= 1;
        }
    }

    let mut diff = Diff { kinds: vec![Kind::Del; n], heard: vec![None; n], extra: HashMap::new() };
    let mut word = expected.first().map_or(0, |p| p.word); // leading insertions go to the first word
    for op in ops.into_iter().rev() {
        match op {
            Op::Ins(j) => diff.extra.entry(word).or_default().push(heard[j].clone()),
            Op::Del(i) => word = expected[i].word,
            Op::Pair(kind, i, j) => {
                word = expected[i].word;
                diff.kinds[i] = kind;
                diff.heard[i] = Some(heard[j].clone());
            }
        }
    }
    diff
}

#[cfg(test)]
mod tests {
    use super::*;

    fn expected(items: &[(&str, usize, bool)]) -> Vec<Expected> {
        items.iter().map(|&(s, word, optional)| Expected { symbol: s.into(), word, optional }).collect()
    }
    fn words(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }

    #[test]
    fn optional_deletion_is_free() {
        let e = expected(&[("ʒ", 0, false), ("ə", 0, true), ("v", 1, false)]);
        let d = align(&e, &words(&["ʒ", "v"]));
        assert_eq!(d.kinds, vec![Kind::Match, Kind::Del, Kind::Match]);
    }

    #[test]
    fn substitution_and_insertion_attach_to_words() {
        let e = expected(&[("a", 0, false), ("b", 1, false)]);
        let d = align(&e, &words(&["x", "a", "c"]));
        assert_eq!(d.kinds, vec![Kind::Match, Kind::Sub]);
        assert_eq!(d.heard[1].as_deref(), Some("c"));
        assert_eq!(d.extra[&0], words(&["x"]));
    }
}
