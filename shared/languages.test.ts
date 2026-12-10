import { describe, expect, it } from "vitest";
import { isLanguageCode, LANGUAGES, languageName } from "./languages.ts";

describe("languages", () => {
  it("offers English first, then Italian", () => {
    expect(LANGUAGES.map((language) => language.code)).toEqual(["en", "it"]);
    expect(isLanguageCode("it")).toBe(true);
    expect(isLanguageCode("xx")).toBe(false);
    expect(isLanguageCode(undefined)).toBe(false);
  });

  it("names codes in English, including regional and original-track variants", () => {
    expect(languageName("it")).toBe("Italian");
    expect(languageName("en-US")).toBe("English");
    expect(languageName("it-orig")).toBe("Italian");
    expect(languageName("fr")).toBe("French");
    expect(languageName("not a code")).toBe("not a code");
  });
});
