// Interface language. Everything the learner reads comes in one language: the strings in
// locales/, and the {en, ru} fields of the content. French is the subject, so it stays French.
import en from "./locales/en.js";
import ru from "./locales/ru.js";

const STRINGS = { en, ru };
export const LANGS = Object.keys(STRINGS);

const stored = () => {
  try {
    return localStorage.getItem("lang");
  } catch {
    return null;
  }
};
const preferred = () => (navigator.languages?.[0] || navigator.language || "").toLowerCase();

/** The saved choice, else Russian for a Russian browser, else English. */
export let lang = LANGS.includes(stored()) ? stored() : preferred().startsWith("ru") ? "ru" : "en";

export function setLang(next) {
  lang = next;
  try {
    localStorage.setItem("lang", next);
  } catch {}
}

/** The string for `key`. `{name}` is filled from `vars`; entries that need grammar are functions. */
export function t(key, vars = {}) {
  const entry = STRINGS[lang][key];
  if (entry === undefined) return key;
  if (typeof entry === "function") return entry(vars);
  return entry.replace(/\{(\w+)\}/g, (_, name) => vars[name]);
}

/**
 * What to tell the learner about an error. Errors with a known `code` are explained; the rest
 * (browser and server messages come in any language) get a general line and go to the console.
 */
export function errorText(error) {
  const key = "error." + error?.code;
  if (key in STRINGS[lang]) return t(key, error);
  console.warn(error);
  return t("error.unknown");
}

export const number = (value, digits = 0) => value.toLocaleString(lang, { minimumFractionDigits: digits, maximumFractionDigits: digits });

/** A copy of the content with every {en, ru} field replaced by the current language. */
export function localize(value) {
  if (Array.isArray(value)) return value.map(localize);
  if (!value || typeof value !== "object") return value;
  const keys = Object.keys(value);
  if (keys.length === LANGS.length && LANGS.every((l) => l in value)) return value[lang];
  return Object.fromEntries(keys.map((k) => [k, localize(value[k])]));
}
