import type { LanguageTag } from "@enduragent/coach-contract";
import { describeLanguage, normalizeLocaleHint } from "@enduragent/i18n";
import type { EnduragentState } from "./state/store";

export function resolvedLanguageTag(state: Pick<EnduragentState, "settings">): LanguageTag {
  return state.settings.language.value ?? normalizeLocaleHint(navigator.languages) ?? "en";
}

export function rendererLocale(tag: LanguageTag): string {
  try {
    const locale = Intl.getCanonicalLocales(navigator.language.trim().replaceAll("_", "-"))[0];
    if (locale !== undefined) return locale;
  } catch (error) {
    if (!(error instanceof RangeError)) throw error;
  }
  return describeLanguage(tag).defaultLocale;
}

function languageUnset(state: Pick<EnduragentState, "settings">): boolean {
  return (
    state.settings.language.value === null && normalizeLocaleHint(navigator.languages) === undefined
  );
}

export function languageSaveFailed(state: Pick<EnduragentState, "settings">): boolean {
  return (
    state.settings.language.status === "unavailable" &&
    state.settings.language.value === null &&
    state.settings.language.saveFailed === true
  );
}

export function languageRequired(state: Pick<EnduragentState, "settings">): boolean {
  const status = state.settings.language.status;
  return (
    (status === "ready" || status === "saving" || languageSaveFailed(state)) && languageUnset(state)
  );
}

export function languageCheckPending(state: Pick<EnduragentState, "settings">): boolean {
  return state.settings.language.status === "loading" && languageUnset(state);
}

export function languageDone(state: Pick<EnduragentState, "settings">): boolean {
  return !languageRequired(state) && !languageCheckPending(state);
}
