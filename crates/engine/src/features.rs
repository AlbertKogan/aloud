//! Articulatory features by canonical symbol (hand-written from IPA).
#[derive(Clone, Copy, PartialEq, Debug)]
pub enum Kind { V, C, G, Other }

#[derive(Clone, Copy, PartialEq, Debug)]
pub struct Feat {
    pub kind: Kind,
    pub height: u8, // 0 close .. 3 open (V)
    pub back: u8,   // 0 front, 1 central, 2 back (V)
    pub round: bool,
    pub nasal: bool,
    pub place: u8,  // 0 labial 1 alveolar 2 postalv 3 palatal 4 velar 5 uvular 6 glottal (C)
    pub manner: u8, // 0 stop 1 fricative 2 nasal 3 lateral 4 rhotic 5 affricate
    pub voiced: bool,
}

const Z: Feat = Feat { kind: Kind::Other, height: 0, back: 0, round: false, nasal: false, place: 0, manner: 0, voiced: false };
const fn v(height: u8, back: u8, round: bool, nasal: bool) -> Feat { Feat { kind: Kind::V, height, back, round, nasal, ..Z } }
const fn c(place: u8, manner: u8, voiced: bool) -> Feat { Feat { kind: Kind::C, place, manner, voiced, ..Z } }
const fn g(place: u8, round: bool) -> Feat { Feat { kind: Kind::G, place, round, voiced: true, ..Z } }

pub fn features(s: &str) -> Option<Feat> {
    Some(match s {
        "i" | "ɪ" => v(0, 0, false, false),
        "y" => v(0, 0, true, false),
        "u" | "ʊ" => v(0, 2, true, false),
        "e" => v(1, 0, false, false),
        "ø" => v(1, 0, true, false),
        "o" => v(1, 2, true, false),
        "ə" => v(2, 1, true, false),
        "ɛ" | "æ" => v(2, 0, false, false),
        "œ" => v(2, 0, true, false),
        "ɔ" => v(2, 2, true, false),
        "a" | "ɐ" => v(3, 0, false, false),
        "ɑ" | "ɒ" => v(3, 2, false, false),
        "ʌ" => v(2, 2, false, false),
        "ɛ̃" => v(2, 0, false, true),
        "ɑ̃" | "ɒ̃" => v(3, 2, false, true),
        "ɔ̃" => v(2, 2, true, true),
        "œ̃" => v(2, 0, true, true),
        "p" => c(0, 0, false), "b" => c(0, 0, true),
        "t" => c(1, 0, false), "d" => c(1, 0, true),
        "k" => c(4, 0, false), "ɡ" | "g" => c(4, 0, true),
        "f" => c(0, 1, false), "v" => c(0, 1, true),
        "s" => c(1, 1, false), "z" => c(1, 1, true),
        "ʃ" => c(2, 1, false), "ʒ" => c(2, 1, true),
        "m" => c(0, 2, true), "n" => c(1, 2, true), "ɲ" => c(3, 2, true), "ŋ" => c(4, 2, true),
        "l" => c(1, 3, true),
        "ʁ" | "r" | "ɾ" | "ɹ" | "ʀ" => c(5, 4, true),
        "h" => c(6, 1, false), "ʔ" => c(6, 0, false),
        "tʃ" => c(2, 5, false), "dʒ" => c(2, 5, true), "ts" => c(1, 5, false),
        "j" => g(3, false), "w" => g(4, true), "ɥ" => g(3, true),
        _ => return None,
    })
}
