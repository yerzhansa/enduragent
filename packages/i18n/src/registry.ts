import { LanguageTagSchema, type LanguageTag } from "@enduragent/coach-contract";

export interface LanguageDescription {
  readonly tag: LanguageTag;
  readonly endonym: string;
  readonly englishName: string;
  readonly defaultLocale: string;
}

const REGISTRY: Readonly<Record<LanguageTag, LanguageDescription>> = {
  en: {
    tag: "en",
    endonym: "English",
    englishName: "English",
    defaultLocale: "en-GB",
  },
  es: {
    tag: "es",
    endonym: "Español",
    englishName: "Spanish",
    defaultLocale: "es-ES",
  },
  fr: {
    tag: "fr",
    endonym: "Français",
    englishName: "French",
    defaultLocale: "fr-FR",
  },
  it: {
    tag: "it",
    endonym: "Italiano",
    englishName: "Italian",
    defaultLocale: "it-IT",
  },
  de: {
    tag: "de",
    endonym: "Deutsch",
    englishName: "German",
    defaultLocale: "de-DE",
  },
  nl: {
    tag: "nl",
    endonym: "Nederlands",
    englishName: "Dutch",
    defaultLocale: "nl-NL",
  },
  da: {
    tag: "da",
    endonym: "Dansk",
    englishName: "Danish",
    defaultLocale: "da-DK",
  },
  sv: {
    tag: "sv",
    endonym: "Svenska",
    englishName: "Swedish",
    defaultLocale: "sv-SE",
  },
  nb: {
    tag: "nb",
    endonym: "Norsk bokmål",
    englishName: "Norwegian Bokmål",
    defaultLocale: "nb-NO",
  },
  fi: {
    tag: "fi",
    endonym: "Suomi",
    englishName: "Finnish",
    defaultLocale: "fi-FI",
  },
  "pt-PT": {
    tag: "pt-PT",
    endonym: "Português (Portugal)",
    englishName: "Portuguese (Portugal)",
    defaultLocale: "pt-PT",
  },
  "pt-BR": {
    tag: "pt-BR",
    endonym: "Português (Brasil)",
    englishName: "Portuguese (Brazil)",
    defaultLocale: "pt-BR",
  },
  pl: {
    tag: "pl",
    endonym: "Polski",
    englishName: "Polish",
    defaultLocale: "pl-PL",
  },
  ko: {
    tag: "ko",
    endonym: "한국어",
    englishName: "Korean",
    defaultLocale: "ko-KR",
  },
  ja: {
    tag: "ja",
    endonym: "日本語",
    englishName: "Japanese",
    defaultLocale: "ja-JP",
  },
  "zh-Hans": {
    tag: "zh-Hans",
    endonym: "简体中文",
    englishName: "Simplified Chinese",
    defaultLocale: "zh-Hans-CN",
  },
  "zh-Hant": {
    tag: "zh-Hant",
    endonym: "繁體中文",
    englishName: "Traditional Chinese",
    defaultLocale: "zh-Hant-TW",
  },
};

export const LANGUAGE_OPTIONS: readonly LanguageDescription[] = LanguageTagSchema.options.map(
  (tag) => REGISTRY[tag],
);

export function describeLanguage(tag: LanguageTag): LanguageDescription {
  return REGISTRY[tag];
}
