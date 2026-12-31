import { createHash } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { LanguageTagSchema } from "../../coach-contract/src/language.js";
import { checkCatalogCoverage, main, unusedTexts } from "../../../tools/check-catalog-coverage.js";

const english = { common: { cancel: "Cancel", detail: "Use {{operatingSystem}}" } };
const directories: string[] = [];

function writeJson(directory: string, name: string, value: unknown): void {
  writeFileSync(join(directory, name), `${JSON.stringify(value)}\n`);
}

function fixture(): string {
  const directory = mkdtempSync(join(tmpdir(), "i18n-catalog-coverage-"));
  directories.push(directory);
  writeJson(directory, "en.json", english);
  writeJson(directory, "it.json", {
    common: { cancel: "Annulla", detail: "Usa {{operatingSystem}}" },
  });
  writeJson(directory, "it.meta.json", {
    keys: Object.fromEntries(
      Object.entries(english.common).map(([key, value]) => [
        `common.${key}`,
        { sourceHash: createHash("sha256").update(value).digest("hex"), translatedBy: "model" },
      ]),
    ),
  });
  return directory;
}

function check(directory: string) {
  return checkCatalogCoverage({ catalogDirectory: directory, tags: ["it"] });
}

afterEach(() => {
  for (const directory of directories.splice(0))
    rmSync(directory, { recursive: true, force: true });
});

describe("catalog coverage", () => {
  it("accepts matching nested catalogs, hashes, and placeholders", () => {
    expect(check(fixture())).toEqual({
      report: { it: { missing: [], extra: [], behind: [], placeholderMismatch: [] } },
      errors: [],
    });
  });

  it("reports missing and extra keys", () => {
    const directory = fixture();
    writeJson(directory, "it.json", {
      common: { detail: "Usa {{operatingSystem}}", save: "Salva" },
    });
    expect(check(directory).report.it).toEqual({
      missing: ["common.cancel"],
      extra: ["common.save"],
      behind: [],
      placeholderMismatch: [],
    });
  });

  it("reports a translation behind a changed English value", () => {
    const directory = fixture();
    writeJson(directory, "en.json", { common: { ...english.common, cancel: "Cancel changes" } });
    expect(check(directory).report.it.behind).toEqual(["common.cancel"]);
  });

  it("reports changed placeholders", () => {
    const directory = fixture();
    writeJson(directory, "it.json", { common: { cancel: "Annulla", detail: "Usa {{platform}}" } });
    expect(check(directory).report.it.placeholderMismatch).toEqual(["common.detail"]);
  });

  it("compares placeholder sets independently of repetition and order", () => {
    const directory = fixture();
    writeJson(directory, "it.json", {
      common: { cancel: "Annulla", detail: "{{operatingSystem}}: usa {{operatingSystem}}" },
    });
    expect(check(directory).report.it.placeholderMismatch).toEqual([]);
  });

  it.each(["", "  ", null, 42, [], {}])("rejects empty or malformed translation %j", (value) => {
    const directory = fixture();
    writeJson(directory, "it.json", {
      common: { cancel: value, detail: "Usa {{operatingSystem}}" },
    });
    const result = check(directory);
    expect(result.report.it.missing).toEqual(["common.cancel"]);
    expect(result.errors.length).toBeGreaterThan(0);
  });

  it("reports all keys behind when metadata is absent", () => {
    const directory = fixture();
    rmSync(join(directory, "it.meta.json"));
    const result = check(directory);
    expect(result.report.it.behind).toEqual(["common.cancel", "common.detail"]);
    expect(result.errors.some((error) => error.includes("it.meta.json"))).toBe(true);
  });

  it("rejects invalid translation provenance", () => {
    const directory = fixture();
    writeJson(directory, "it.meta.json", {
      keys: { "common.cancel": { sourceHash: "invalid", translatedBy: "unknown" } },
    });
    expect(check(directory).report.it.behind).toEqual(["common.cancel", "common.detail"]);
  });

  it("rejects unreadable catalog JSON", () => {
    const directory = fixture();
    writeFileSync(join(directory, "it.json"), "{");
    const result = check(directory);
    expect(result.report.it.missing).toEqual(["common.cancel", "common.detail"]);
    expect(result.errors.some((error) => error.includes("it.json"))).toBe(true);
  });
});

describe("plural categories", () => {
  function pluralFixture(tag: "pl" | "ja" | "fr", keys: Record<string, string>): string {
    const directory = mkdtempSync(join(tmpdir(), "i18n-catalog-plurals-"));
    directories.push(directory);
    const source = { rides_one: "{{count}} ride", rides_other: "{{count}} rides" };
    writeJson(directory, "en.json", { training: source });
    writeJson(directory, `${tag}.json`, { training: keys });
    writeJson(directory, `${tag}.meta.json`, {
      keys: Object.fromEntries(
        Object.keys(keys).map((key) => [
          `training.${key}`,
          {
            sourceHash: createHash("sha256")
              .update(key === "rides_one" ? source.rides_one : source.rides_other)
              .digest("hex"),
            translatedBy: "model",
          },
        ]),
      ),
    });
    return directory;
  }

  it("requires every small-count category of the language and allows its other categories", () => {
    const polish = pluralFixture("pl", {
      rides_one: "{{count}} przejazd",
      rides_few: "{{count}} przejazdy",
      rides_many: "{{count}} przejazdów",
      rides_other: "{{count}} przejazdu",
    });
    expect(checkCatalogCoverage({ catalogDirectory: polish, tags: ["pl"] }).report.pl).toEqual({
      missing: [],
      extra: [],
      behind: [],
      placeholderMismatch: [],
    });
    const incomplete = pluralFixture("pl", {
      rides_one: "{{count}} przejazd",
      rides_other: "{{count}} przejazdu",
    });
    expect(
      checkCatalogCoverage({ catalogDirectory: incomplete, tags: ["pl"] }).report.pl.missing,
    ).toEqual(["training.rides_few", "training.rides_many"]);
  });

  it("accepts a single other form where the language has no one category", () => {
    const japanese = pluralFixture("ja", { rides_other: "{{count}}回のライド" });
    expect(checkCatalogCoverage({ catalogDirectory: japanese, tags: ["ja"] }).report.ja).toEqual({
      missing: [],
      extra: [],
      behind: [],
      placeholderMismatch: [],
    });
  });

  it("does not require categories that only apply to large counts", () => {
    const french = pluralFixture("fr", {
      rides_one: "{{count}} sortie",
      rides_other: "{{count}} sorties",
    });
    expect(checkCatalogCoverage({ catalogDirectory: french, tags: ["fr"] }).report.fr).toEqual({
      missing: [],
      extra: [],
      behind: [],
      placeholderMismatch: [],
    });
  });
});

describe("unshipped feature flags", () => {
  function writeFlags(directory: string, value: unknown): string {
    const flagsPath = join(directory, "unshipped-flags.json");
    writeJson(directory, "unshipped-flags.json", value);
    return flagsPath;
  }

  it("allows English-only keys matching an off-flag prefix or nested under it without translation", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { title: "Quick ask", tray: { cta: "Send {{count}}" } },
      betaBanner: "Preview mode",
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk", "betaBanner"], epic: "EP-0004", enabled: false },
      },
    });

    expect(
      checkCatalogCoverage({ catalogDirectory: directory, tags: ["it"], unshippedFlagsPath }),
    ).toEqual({
      report: { it: { missing: [], extra: [], behind: [], placeholderMismatch: [] } },
      errors: [],
    });
  });

  it("still fails when a non-exempt key or sibling-prefix key is missing in translations", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { title: "Quick ask" },
      quickAskOther: { title: "Shipped feature" },
      shipped: { heading: "Heading" },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk"], enabled: false },
      },
    });

    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(result.report.it.missing).toEqual(["quickAskOther.title", "shipped.heading"]);
    expect(result.report.it.behind).toEqual(["quickAskOther.title", "shipped.heading"]);
    expect(result.errors.some((error) => error.includes("shipped.heading"))).toBe(true);
  });

  it("fails with a schema error and enforces missing keys when a flag is flipped to enabled: true", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { title: "Quick ask" },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk"], epic: "EP-0004", enabled: true },
      },
    });

    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(
      result.errors.some(
        (error) =>
          error.includes("unshipped-flags.json") && error.includes("flags.quickAskTray.enabled"),
      ),
    ).toBe(true);
    expect(result.report.it.missing).toEqual(["quickAsk.title"]);
  });

  it("enforces full translation coverage immediately when the flag entry is removed", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { title: "Quick ask" },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk"], enabled: false },
      },
    });

    expect(
      checkCatalogCoverage({ catalogDirectory: directory, tags: ["it"], unshippedFlagsPath }),
    ).toEqual({
      report: { it: { missing: [], extra: [], behind: [], placeholderMismatch: [] } },
      errors: [],
    });

    writeFlags(directory, { flags: {} });
    const afterRemoval = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(afterRemoval.report.it.missing).toEqual(["quickAsk.title"]);
    expect(afterRemoval.report.it.behind).toEqual(["quickAsk.title"]);
    expect(afterRemoval.errors.some((error) => error.includes("quickAsk.title"))).toBe(true);
  });

  it("still checks placeholderMismatch when an off-flag key is partially translated", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { prompt: "Ask about {{workout}}", label: "Ask {{coach}}" },
    });
    writeJson(directory, "it.json", {
      common: { cancel: "Annulla", detail: "Usa {{operatingSystem}}" },
      quickAsk: { prompt: "Chiedi di {{session}}", label: "Chiedi a {{coach}}" },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk"], enabled: false },
      },
    });

    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(result.report.it).toEqual({
      missing: [],
      extra: [],
      behind: [],
      placeholderMismatch: ["quickAsk.prompt"],
    });
    expect(result.errors).toEqual([]);
  });

  it("still enforces non-empty English strings for off-flag keys", () => {
    const directory = fixture();
    writeJson(directory, "en.json", {
      ...english,
      quickAsk: { title: "   " },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: {
        quickAskTray: { prefixes: ["quickAsk"], enabled: false },
      },
    });

    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(result.errors.some((error) => error.includes("quickAsk.title is empty"))).toBe(true);
  });

  it.each([
    ["empty prefixes array", { flags: { quickAsk: { prefixes: [], enabled: false } } }],
    ["empty prefix string", { flags: { quickAsk: { prefixes: [""], enabled: false } } }],
    ["trailing-dot prefix", { flags: { quickAsk: { prefixes: ["quickAsk."], enabled: false } } }],
    ["missing enabled field", { flags: { quickAsk: { prefixes: ["quickAsk"] } } }],
    ["unknown root field", { flags: {}, extra: true }],
  ])("rejects malformed unshipped-flags schema (%s)", (_label, invalidFlags) => {
    const directory = fixture();
    const unshippedFlagsPath = writeFlags(directory, invalidFlags);

    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath,
    });
    expect(result.errors.some((error) => error.includes("unshipped-flags.json"))).toBe(true);
  });

  it("rejects a missing explicit unshippedFlagsPath", () => {
    const directory = fixture();
    const result = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["it"],
      unshippedFlagsPath: join(directory, "missing-flags.json"),
    });
    expect(result.errors.some((error) => error.includes("missing-flags.json"))).toBe(true);
  });

  it("exempts plural forms generated under an off-flag prefix", () => {
    const directory = mkdtempSync(join(tmpdir(), "i18n-catalog-flag-plurals-"));
    directories.push(directory);
    writeJson(directory, "en.json", {
      common: { cancel: "Cancel" },
      quickAsk: { items_one: "{{count}} item", items_other: "{{count}} items" },
    });
    writeJson(directory, "pl.json", { common: { cancel: "Anuluj" } });
    writeJson(directory, "pl.meta.json", {
      keys: {
        "common.cancel": {
          sourceHash: createHash("sha256").update("Cancel").digest("hex"),
          translatedBy: "model",
        },
      },
    });
    const unshippedFlagsPath = writeFlags(directory, {
      flags: { quickAskTray: { prefixes: ["quickAsk.items"], enabled: false } },
    });

    expect(
      checkCatalogCoverage({ catalogDirectory: directory, tags: ["pl"], unshippedFlagsPath }),
    ).toEqual({
      report: { pl: { missing: [], extra: [], behind: [], placeholderMismatch: [] } },
      errors: [],
    });
  });
});

describe("texts that no production code uses", () => {
  const originalDirectory = process.cwd();

  afterEach(() => {
    process.chdir(originalDirectory);
    vi.restoreAllMocks();
  });

  function unused(catalog: unknown, source: string): string[] {
    const directory = mkdtempSync(join(tmpdir(), "i18n-unused-texts-"));
    directories.push(directory);
    const sourceDirectory = join(directory, "src");
    mkdirSync(sourceDirectory);
    writeJson(directory, "en.json", catalog);
    writeFileSync(join(sourceDirectory, "view.ts"), source);
    return unusedTexts({ catalogDirectory: directory, sourceDirectories: [sourceDirectory] });
  }

  function repository(source: string, italian: unknown): void {
    const directory = mkdtempSync(join(tmpdir(), "i18n-unused-repository-"));
    directories.push(directory);
    const catalogs = join(directory, "packages/i18n/catalogs");
    mkdirSync(catalogs, { recursive: true });
    mkdirSync(join(directory, "apps/window/src"), { recursive: true });
    writeFileSync(join(directory, "apps/window/src/view.ts"), source);
    writeJson(catalogs, "en.json", { common: { cancel: "Cancel" } });
    const tags = LanguageTagSchema.options.filter((tag) => tag !== "en");
    for (const tag of tags) {
      writeJson(catalogs, `${tag}.json`, tag === "it" ? italian : { common: { cancel: "X" } });
      writeJson(catalogs, `${tag}.meta.json`, {
        keys: {
          "common.cancel": {
            sourceHash: createHash("sha256").update("Cancel").digest("hex"),
            translatedBy: "model",
          },
        },
      });
    }
    process.chdir(directory);
  }

  it("names a text that no source names", () => {
    expect(
      unused(
        { common: { cancel: "Cancel", close: "Close", save: "Save" } },
        "say(\"common.cancel\"); say('common.save'); // common.close",
      ),
    ).toEqual(["common.close"]);
  });

  it("does not take a longer name for a use of the shorter one", () => {
    expect(unused({ setup: { ai: "AI", aiDetail: "Detail" } }, 'say("setup.aiDetail");')).toEqual([
      "setup.ai",
    ]);
  });

  it("finds two names that share a quote mark between them", () => {
    expect(
      unused({ common: { cancel: "Cancel", save: "Save" } }, '["common.cancel","common.save"]'),
    ).toEqual([]);
  });

  it("knows the names that the code builds while it runs", () => {
    expect(
      unused(
        {
          coachChat: {
            message: { sent: "Sent" },
            reply: { thinking: "Thinking" },
            waiting: { unread: "Unread" },
            workout: { unsure: "Unsure" },
            messageTitle: "Message",
          },
        },
        "",
      ),
    ).toEqual(["coachChat.messageTitle", "coachChat.reply.thinking"]);
  });

  it("accepts plural forms when the code names the text without its form", () => {
    expect(
      unused(
        {
          training: { rides_one: "One ride", rides_other: "Rides" },
          plan: { weeks_one: "One week", weeks_other: "Weeks" },
        },
        'say("training.rides", { count });',
      ),
    ).toEqual(["plan.weeks_one", "plan.weeks_other"]);
  });

  it("only warns about an unused text", () => {
    repository("", { common: { cancel: "Annulla" } });
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(main([])).toBe(0);
    expect(error.mock.calls.flat()).toEqual([
      "WARNING: check-catalog-coverage: texts that no production code uses (warn-only):",
      "  common.cancel",
    ]);
  });

  it.each([
    ["missing", {}],
    ["extra", { common: { cancel: "Annulla", save: "Salva" } }],
    ["changed placeholder", { common: { cancel: "Annulla {{name}}" } }],
  ])("still fails on a catalog problem (%s) next to an unused text", (_label, italian) => {
    repository("", italian);
    vi.spyOn(console, "error").mockImplementation(() => undefined);
    vi.spyOn(console, "log").mockImplementation(() => undefined);
    expect(main([])).toBe(1);
  });
});
