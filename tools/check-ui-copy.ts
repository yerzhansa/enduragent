import { readFileSync } from "node:fs";
import { runGateCli } from "./lint-fs.js";

const GATE = "check-ui-copy";
const CATALOG = "packages/i18n/catalogs/en.json";

export const DESKTOP_NAMESPACES: ReadonlySet<string> = new Set([
  "activity",
  "archive",
  "chat",
  "coachChat",
  "common",
  "desktop",
  "feedback",
  "freeCoach",
  "language",
  "plan",
  "settings",
  "setup",
  "shell",
  "sidebar",
  "training",
]);

export const LIMITS = { sentences: 2, characters: 160, wordsPerSentence: 18 } as const;

export interface BannedTerm {
  readonly term: string;
  readonly pattern: RegExp;
  readonly instead: string;
}

export const BANNED_TERMS: readonly BannedTerm[] = [
  { term: "Change Set", pattern: /\bchange\s+sets?\b/iu, instead: "calendar changes" },
  { term: "reconciled", pattern: /\breconcil\p{L}*/iu, instead: "checked" },
  { term: "applied locally", pattern: /\bapplied\s+locally\b/iu, instead: "saved" },
  { term: "daemon", pattern: /\bdaemons?\b/iu, instead: "the app" },
  {
    term: "rolling two-week window",
    pattern: /\brolling\s+two-week\s+window\b/iu,
    instead: "the next two weeks",
  },
  { term: "Supporting Event", pattern: /\bsupporting\s+events?\b/iu, instead: "other race" },
  {
    term: "Plan Workout",
    pattern:
      /\bPlan\s+[Ww]orkouts?\b|\b(?:[Aa]n?|[Ee]ach|[Ee]very|[Nn]o|[Tt]hat|[Tt]he|[Tt]his|[Yy]our)\s+plan\s+workouts?\b/u,
    instead: "planned workout",
  },
];

export type AllowlistCategory = "legal" | "medical" | "intervals-pre-consent";

export interface AllowlistEntry {
  readonly category: AllowlistCategory;
  readonly reason: string;
}

const USAGE_DISCLOSURE: AllowlistEntry = {
  category: "legal",
  reason: "Settings Privacy lists exactly what usage data is sent, as the privacy policy does",
};

export const ALLOWLIST: Readonly<Record<string, AllowlistEntry>> = {
  "freeCoach.privacySent": USAGE_DISCLOSURE,
  "settings.privacy.sent.checkIn": USAGE_DISCLOSURE,
  "settings.privacy.sent.lifeHappened": USAGE_DISCLOSURE,
  "settings.privacy.sent.replies": USAGE_DISCLOSURE,
  "settings.privacy.sent.steps": USAGE_DISCLOSURE,
  "settings.privacy.sent.telegram": USAGE_DISCLOSURE,
  "settings.privacy.usage.managed": USAGE_DISCLOSURE,
  "settings.privacy.usage.managedNoCheckIn": USAGE_DISCLOSURE,
};

export type UiCopyRule = "sentences" | "characters" | "words" | "jargon" | "allowlist";

export interface UiCopyProblem {
  readonly key: string;
  readonly rule: UiCopyRule;
  readonly detail: string;
}

const PLACEHOLDER = /\{\{[^{}]*\}\}/gu;
const MARKUP = /<\/?[\p{L}\d]+\s*\/?>/gu;
const SENTENCE_END = /(?<=[.!?…])\s+|(?<=[.!?…][”’"')])\s+(?=[\p{Lu}\p{N}“‘"'(])/u;
const ABBREVIATION = /\b(?:e\.g|i\.e|vs|etc|approx)\.[”’"')]?$/iu;
const WORDLIKE = /[\p{L}\p{N}]/u;

function flatten(value: unknown, prefix: string, out: Map<string, string>): void {
  if (typeof value === "string") {
    out.set(prefix, value);
    return;
  }
  if (typeof value !== "object" || value === null) return;
  for (const [name, entry] of Object.entries(value)) {
    flatten(entry, prefix === "" ? name : `${prefix}.${name}`, out);
  }
}

export function sentencesOf(value: string): string[] {
  const text = value.replace(PLACEHOLDER, "X").replace(MARKUP, "").trim();
  const sentences: string[] = [];
  for (const piece of text.split(SENTENCE_END)) {
    const previous = sentences.at(-1);
    if (previous !== undefined && ABBREVIATION.test(previous)) {
      sentences[sentences.length - 1] = `${previous} ${piece}`;
    } else {
      sentences.push(piece);
    }
  }
  return sentences.filter((sentence) => WORDLIKE.test(sentence));
}

function wordCount(sentence: string): number {
  return sentence.split(/\s+/u).filter((word) => WORDLIKE.test(word)).length;
}

export function problemsInValue(key: string, value: string): UiCopyProblem[] {
  const problems: UiCopyProblem[] = [];
  const sentences = sentencesOf(value);
  if (sentences.length > LIMITS.sentences) {
    problems.push({
      key,
      rule: "sentences",
      detail: `${sentences.length} sentences (max ${LIMITS.sentences})`,
    });
  }
  if (value.length > LIMITS.characters) {
    problems.push({
      key,
      rule: "characters",
      detail: `${value.length} characters (max ${LIMITS.characters})`,
    });
  }
  const longest = Math.max(0, ...sentences.map(wordCount));
  if (longest > LIMITS.wordsPerSentence) {
    problems.push({
      key,
      rule: "words",
      detail: `a ${longest}-word sentence (max ${LIMITS.wordsPerSentence})`,
    });
  }
  for (const banned of BANNED_TERMS) {
    if (banned.pattern.test(value)) {
      problems.push({
        key,
        rule: "jargon",
        detail: `"${banned.term}" (say "${banned.instead}")`,
      });
    }
  }
  return problems;
}

export function findUiCopyProblems(
  catalog: unknown,
  allowlist: Readonly<Record<string, AllowlistEntry>> = ALLOWLIST,
): UiCopyProblem[] {
  const values = new Map<string, string>();
  flatten(catalog, "", values);
  const problems: UiCopyProblem[] = [];
  for (const [key, value] of values) {
    if (!DESKTOP_NAMESPACES.has(key.split(".", 1)[0] ?? "")) continue;
    const found = problemsInValue(key, value);
    if (key in allowlist) {
      if (found.length === 0) {
        problems.push({
          key,
          rule: "allowlist",
          detail: "passes every rule; remove it from the allowlist",
        });
      }
      continue;
    }
    problems.push(...found);
  }
  for (const key of Object.keys(allowlist)) {
    if (!values.has(key)) {
      problems.push({ key, rule: "allowlist", detail: "is not in the catalog" });
    }
  }
  return problems;
}

export function main(argv: readonly string[]): number {
  if (argv.length > 0) {
    console.error(`${GATE}: unknown arguments: ${argv.join(" ")}`);
    return 1;
  }
  const problems = findUiCopyProblems(JSON.parse(readFileSync(CATALOG, "utf8")));
  if (problems.length === 0) {
    console.log(`${GATE}: desktop strings in ${CATALOG} follow guides/ui-copy-standard.md.`);
    return 0;
  }
  const byKey = new Map<string, string[]>();
  for (const problem of problems) {
    byKey.set(problem.key, [...(byKey.get(problem.key) ?? []), problem.detail]);
  }
  console.error(`${GATE}: ${byKey.size} strings break guides/ui-copy-standard.md:`);
  for (const [key, details] of byKey) console.error(`  ${key}: ${details.join("; ")}`);
  return 1;
}

runGateCli(import.meta.url, main);
