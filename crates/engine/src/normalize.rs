//! Data-driven phoneme normalisation.
use serde::Deserialize;
use std::collections::{HashMap, HashSet};

#[derive(Deserialize)]
struct Raw {
    map: HashMap<String, String>,
    drop: Vec<String>,
}

pub struct PhonemeMap {
    map: HashMap<String, String>,
    drop: HashSet<String>,
}

impl PhonemeMap {
    pub fn from_json(s: &str) -> Result<Self, String> {
        let r: Raw = serde_json::from_str(s).map_err(|e| e.to_string())?;
        Ok(PhonemeMap { map: r.map, drop: r.drop.into_iter().collect() })
    }
    pub fn fr() -> Self {
        Self::from_json(include_str!("../data/phoneme-map-fr.json")).unwrap()
    }
    pub fn identity() -> Self {
        PhonemeMap { map: HashMap::new(), drop: HashSet::new() }
    }
    pub fn apply(&self, toks: &[String]) -> Vec<String> {
        toks.iter()
            .filter(|t| !self.drop.contains(*t))
            .map(|t| self.map.get(t).cloned().unwrap_or_else(|| t.clone()))
            .collect()
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    fn v(s: &[&str]) -> Vec<String> {
        s.iter().map(|x| x.to_string()).collect()
    }
    #[test]
    fn maps_and_drops() {
        let m = PhonemeMap::fr();
        assert_eq!(m.apply(&v(&["ɒ̃", "r", "ɐ", "ː", "p"])), v(&["ɑ̃", "ʁ", "a", "p"]));
    }
    #[test]
    fn identity_keeps() {
        assert_eq!(PhonemeMap::identity().apply(&v(&["r"])), v(&["r"]));
    }
}
