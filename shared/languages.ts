export const LANGUAGES = [
  { code: "en", name: "English" },
  { code: "it", name: "Italian" },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]["code"];

/** "video" writes the summary in the language the video is spoken in. */
export type SummaryLanguage = LanguageCode | "video";
/** An empty transcript language keeps the video's own language. */
export type TranscriptLanguage = LanguageCode | "";

export const DEFAULT_SUMMARY_LANGUAGE: SummaryLanguage = "en";

export function isLanguageCode(value: unknown): value is LanguageCode {
  return LANGUAGES.some((language) => language.code === value);
}

/** English name of a language code, so a prompt can say "in Italian" rather than "in it". */
export function languageName(code: string): string {
  const base = code.replace(/-orig$/, "");
  const known = LANGUAGES.find((language) => language.code === base.toLowerCase().split("-")[0]);
  if (known) return known.name;
  try {
    return new Intl.DisplayNames(["en"], { type: "language" }).of(base) ?? base;
  } catch {
    return base;
  }
}
