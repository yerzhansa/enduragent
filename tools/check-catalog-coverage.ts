import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { z } from "zod";
import { LanguageTagSchema, type LanguageTag } from "../packages/coach-contract/src/language.js";
import { describeLanguage } from "../packages/i18n/src/registry.js";
import { collectFiles, ext, runGateCli, TS_EXTS } from "./lint-fs.js";

export interface CatalogFindings {
  missing: string[];
  extra: string[];
  behind: string[];
  placeholderMismatch: string[];
}

export interface CatalogCoverage {
  report: Record<string, CatalogFindings>;
  errors: string[];
}

const DEFAULT_CATALOG_DIRECTORY = "packages/i18n/catalogs";
const DEFAULT_UNSHIPPED_FLAGS_PATH = "packages/i18n/src/unshipped-flags.json";
const objectSchema = z.record(z.string(), z.unknown());
const metadataEntrySchema = z.object({
  sourceHash: z.string().regex(/^[a-f0-9]{64}$/),
  translatedBy: z.enum(["model", "human"]),
});
const prefixSchema = z
  .string()
  .min(1)
  .refine(
    (value) =>
      value.split(".").every((segment) => segment.length > 0 && segment === segment.trim()),
    "Prefix must use non-empty trimmed dot-separated segments",
  );
const unshippedFlagEntrySchema = z
  .object({
    prefixes: z.array(prefixSchema).min(1),
    epic: z.string().min(1).optional(),
    enabled: z.literal(false),
  })
  .strict();
export const UnshippedFlagsSchema = z
  .object({
    flags: z.record(z.string().min(1), unshippedFlagEntrySchema),
  })
  .strict();
export type UnshippedFlags = z.infer<typeof UnshippedFlagsSchema>;
const translatedTags = LanguageTagSchema.options.filter((tag) => tag !== "en");
const RUNTIME_BUILT_PREFIXES = [
  "coachChat.message.",
  "coachChat.reply.",
  "coachChat.waiting.",
  "coachChat.workout.",
];
const PLURAL_SUFFIX = /_(zero|one|two|few|many|other)$/u;

function pluralBase(key: string): string | undefined {
  return PLURAL_SUFFIX.test(key) ? key.replace(PLURAL_SUFFIX, "") : undefined;
}

export function expectedKeys(
  english: Map<string, string | null>,
  tag: LanguageTag,
): Map<string, string | null> {
  const rules = new Intl.PluralRules(describeLanguage(tag).defaultLocale);
  const categories = new Set(
    Array.from({ length: 101 }, (_, count) => rules.select(count)).concat("other"),
  );
  const expected = new Map<string, string | null>();
  const bases = new Set<string>();
  for (const [key, source] of english) {
    const base = pluralBase(key);
    if (base === undefined) expected.set(key, source);
    else bases.add(base);
  }
  for (const base of bases) {
    const fallback = english.get(`${base}_other`) ?? null;
    for (const category of categories) {
      expected.set(`${base}_${category}`, english.get(`${base}_${category}`) ?? fallback);
    }
  }
  return expected;
}

function readObject(file: string, errors: string[]): Record<string, unknown> {
  try {
    const parsed = objectSchema.safeParse(JSON.parse(readFileSync(file, "utf8")));
    if (parsed.success) return parsed.data;
    errors.push(`${file}: expected a JSON object`);
  } catch (error) {
    errors.push(`${file}: ${error instanceof Error ? error.message : String(error)}`);
  }
  return {};
}

function readCatalog(file: string, errors: string[]): Map<string, string | null> {
  const values = new Map<string, string | null>();
  function visit(object: Record<string, unknown>, prefix: string): void {
    for (const [name, value] of Object.entries(object)) {
      const key = prefix ? `${prefix}.${name}` : name;
      if (name.includes(".") || name.length === 0) {
        errors.push(`${file}: ${key} must use nested objects with non-empty property names`);
      }
      if (typeof value === "string") {
        values.set(key, value);
        if (value.trim().length === 0) errors.push(`${file}: ${key} is empty`);
      } else {
        const nested = objectSchema.safeParse(value);
        if (nested.success && Object.keys(nested.data).length > 0) {
          visit(nested.data, key);
        } else {
          values.set(key, null);
          errors.push(`${file}: ${key} must be a string or a non-empty nested object`);
        }
      }
    }
  }
  visit(readObject(file, errors), "");
  return values;
}

export function sourceHash(value: string): string {
  return createHash("sha256").update(value, "utf8").digest("hex");
}

function placeholders(value: string): string[] {
  return [
    ...new Set(Array.from(value.matchAll(/{{\s*([^{}]+?)\s*}}/g), (match) => match[1].trim())),
  ].sort();
}

function allowedPluralKey(
  key: string,
  tag: LanguageTag,
  english: Map<string, string | null>,
): boolean {
  const base = pluralBase(key);
  if (base === undefined) return false;
  const hasBase = [...english.keys()].some((candidate) => pluralBase(candidate) === base);
  const category = key.slice(base.length + 1);
  return (
    hasBase &&
    new Intl.PluralRules(describeLanguage(tag).defaultLocale)
      .resolvedOptions()
      .pluralCategories.includes(category as Intl.LDMLPluralRule)
  );
}

function resolveUnshippedFlagsPath(
  catalogDirectory: string,
  unshippedFlagsPath: string | undefined,
): { readonly path: string; readonly required: boolean } {
  if (unshippedFlagsPath !== undefined) {
    return { path: unshippedFlagsPath, required: true };
  }
  if (catalogDirectory === DEFAULT_CATALOG_DIRECTORY) {
    return { path: DEFAULT_UNSHIPPED_FLAGS_PATH, required: false };
  }
  return { path: join(catalogDirectory, "unshipped-flags.json"), required: false };
}

function readUnshippedFlagPrefixes(
  catalogDirectory: string,
  unshippedFlagsPath: string | undefined,
  errors: string[],
): readonly string[] {
  const resolved = resolveUnshippedFlagsPath(catalogDirectory, unshippedFlagsPath);
  if (!resolved.required && !existsSync(resolved.path)) {
    return [];
  }
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(resolved.path, "utf8"));
  } catch (error) {
    errors.push(`${resolved.path}: ${error instanceof Error ? error.message : String(error)}`);
    return [];
  }
  const parsed = UnshippedFlagsSchema.safeParse(raw);
  if (!parsed.success) {
    for (const issue of parsed.error.issues) {
      const location = issue.path.length > 0 ? issue.path.join(".") : "<root>";
      errors.push(`${resolved.path}: ${location}: ${issue.message}`);
    }
    return [];
  }
  return Object.values(parsed.data.flags).flatMap((flag) => flag.prefixes);
}

function isExemptKey(key: string, exemptPrefixes: readonly string[]): boolean {
  if (exemptPrefixes.length === 0) return false;
  const base = pluralBase(key);
  return exemptPrefixes.some(
    (prefix) => key === prefix || key.startsWith(`${prefix}.`) || base === prefix,
  );
}

export function checkCatalogCoverage({
  catalogDirectory = DEFAULT_CATALOG_DIRECTORY,
  tags = translatedTags,
  unshippedFlagsPath,
}: {
  catalogDirectory?: string;
  tags?: readonly Exclude<LanguageTag, "en">[];
  unshippedFlagsPath?: string;
} = {}): CatalogCoverage {
  const errors: string[] = [];
  const exemptPrefixes = readUnshippedFlagPrefixes(catalogDirectory, unshippedFlagsPath, errors);
  const english = readCatalog(join(catalogDirectory, "en.json"), errors);
  if (english.size === 0) errors.push(`${catalogDirectory}/en.json: English catalog has no keys`);
  const report: Record<string, CatalogFindings> = {};

  for (const tag of tags) {
    const catalog = readCatalog(join(catalogDirectory, `${tag}.json`), errors);
    const metadataPath = join(catalogDirectory, `${tag}.meta.json`);
    const metadata = readObject(metadataPath, errors);
    const metadataKeys = objectSchema.safeParse(metadata.keys);
    if (!metadataKeys.success) errors.push(`${metadataPath}: expected a keys object`);
    const expected = expectedKeys(english, tag);
    const findings: CatalogFindings = {
      missing: [],
      extra: [...catalog.keys()]
        .filter((key) => !expected.has(key) && !allowedPluralKey(key, tag, english))
        .sort(),
      behind: [],
      placeholderMismatch: [],
    };
    for (const [key, source] of [...expected].sort(([left], [right]) =>
      left.localeCompare(right),
    )) {
      const translation = catalog.get(key);
      const exempt = isExemptKey(key, exemptPrefixes);
      if (!exempt) {
        if (translation === undefined || translation === null || translation.trim().length === 0) {
          findings.missing.push(key);
        }
        const entry = metadataEntrySchema.safeParse(
          metadataKeys.success ? metadataKeys.data[key] : undefined,
        );
        if (!entry.success || source === null || entry.data.sourceHash !== sourceHash(source)) {
          findings.behind.push(key);
          if (!entry.success)
            errors.push(`${metadataPath}: ${key} needs a valid sourceHash and translatedBy`);
        }
      }
      if (
        typeof source === "string" &&
        typeof translation === "string" &&
        JSON.stringify(placeholders(source)) !== JSON.stringify(placeholders(translation))
      ) {
        findings.placeholderMismatch.push(key);
      }
    }
    report[tag] = findings;
  }
  return { report, errors };
}

function productionSourceDirectories(): string[] {
  return ["apps", "packages"].flatMap((root) =>
    readdirSync(root).map((project) => join(root, project, "src")),
  );
}

export function unusedTexts({
  catalogDirectory = DEFAULT_CATALOG_DIRECTORY,
  sourceDirectories = productionSourceDirectories(),
}: {
  catalogDirectory?: string;
  sourceDirectories?: readonly string[];
} = {}): string[] {
  const files: string[] = [];
  for (const directory of sourceDirectories) collectFiles(directory, files);
  const named = new Set<string>();
  for (const file of files) {
    if (!TS_EXTS.has(ext(file)) || file.endsWith("catalog-keys.generated.ts")) continue;
    for (const [, name] of readFileSync(file, "utf8").matchAll(/(?<=["'`])([\w.-]+)(?=["'`])/gu)) {
      named.add(name);
    }
  }
  return [...readCatalog(join(catalogDirectory, "en.json"), []).keys()]
    .filter(
      (key) =>
        !named.has(key) &&
        !named.has(pluralBase(key) ?? key) &&
        !RUNTIME_BUILT_PREFIXES.some((prefix) => key.startsWith(prefix)),
    )
    .sort();
}

export function main(argv: readonly string[]): number {
  const unknownArguments = argv.filter((argument) => argument !== "--report");
  if (unknownArguments.length > 0) {
    console.error(`check-catalog-coverage: unknown arguments: ${unknownArguments.join(" ")}`);
    return 1;
  }
  const { report, errors } = checkCatalogCoverage();
  const findings = Object.entries(report).flatMap(([tag, categories]) =>
    Object.entries(categories).flatMap(([category, keys]) =>
      keys.map((key: string) => `${tag}: ${category}: ${key}`),
    ),
  );
  const unused = unusedTexts();
  if (unused.length > 0) {
    console.error(
      "WARNING: check-catalog-coverage: texts that no production code uses (warn-only):",
    );
    for (const key of unused) console.error(`  ${key}`);
  }
  if (argv.includes("--report")) console.log(JSON.stringify(report, null, 2));
  if (errors.length > 0 || findings.length > 0) {
    console.error("check-catalog-coverage: catalog findings:");
    for (const error of [...errors, ...findings]) console.error(`  ${error}`);
    return argv.includes("--report") ? 0 : 1;
  }
  if (!argv.includes("--report")) {
    console.log(`check-catalog-coverage: ${translatedTags.length} translated catalogs clean.`);
  }
  return 0;
}

runGateCli(import.meta.url, main);
