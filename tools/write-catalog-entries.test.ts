import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { checkCatalogCoverage } from "./check-catalog-coverage.js";
import { writeCatalogEntries } from "./write-catalog-entries.js";

const hash = (value: string): string => createHash("sha256").update(value, "utf8").digest("hex");

let directory: string;

function write(name: string, value: unknown): void {
  writeFileSync(join(directory, name), `${JSON.stringify(value, null, 2)}\n`);
}

function read(name: string): unknown {
  return JSON.parse(readFileSync(join(directory, name), "utf8"));
}

beforeEach(() => {
  directory = mkdtempSync(join(tmpdir(), "catalog-entries-"));
  const english = {
    plan: {
      body_one: "Adds {{count}} workout.",
      body_other: "Adds {{count}} workouts.",
      old: { note: "Old note." },
      title: "Plan",
    },
  };
  write("en.json", english);
  write("de.json", {
    plan: {
      title: "Plan",
      body_one: "Fügt {{count}} Einheit hinzu.",
      body_other: "Fügt {{count}} Einheiten hinzu.",
      old: { note: "Alte Notiz." },
    },
  });
  write("de.meta.json", {
    keys: {
      "plan.title": { sourceHash: hash("Plan"), translatedBy: "model" },
      "plan.body_one": { sourceHash: hash("Adds {{count}} workout."), translatedBy: "model" },
      "plan.body_other": { sourceHash: hash("Adds {{count}} workouts."), translatedBy: "model" },
      "plan.old.note": { sourceHash: hash("Old note."), translatedBy: "human" },
    },
  });
  write("pl.json", {
    plan: {
      title: "Plan",
      body_one: "Dodaje {{count}} trening.",
      body_few: "Dodaje {{count}} treningi.",
      body_many: "Dodaje {{count}} treningów.",
      body_other: "Dodaje {{count}} treningu.",
      old: { note: "Stara notatka." },
    },
  });
  write("pl.meta.json", {
    keys: {
      "plan.title": { sourceHash: hash("Plan"), translatedBy: "model" },
      "plan.body_one": { sourceHash: hash("Adds {{count}} workout."), translatedBy: "model" },
      "plan.body_few": { sourceHash: hash("Adds {{count}} workouts."), translatedBy: "model" },
      "plan.body_many": { sourceHash: hash("Adds {{count}} workouts."), translatedBy: "model" },
      "plan.body_other": { sourceHash: hash("Adds {{count}} workouts."), translatedBy: "model" },
      "plan.old.note": { sourceHash: hash("Old note."), translatedBy: "model" },
    },
  });
});

afterEach(() => {
  rmSync(directory, { recursive: true, force: true });
});

describe("writeCatalogEntries", () => {
  it("rewrites, adds, and deletes keys so every catalog is current again", () => {
    writeCatalogEntries(
      {
        en: {
          "plan.body_one": "Puts {{count}} workout on your calendar.",
          "plan.body_other": "Puts {{count}} workouts on your calendar.",
          "plan.bodyInfo": "Nothing already there changes.",
          "plan.old.note": null,
        },
        de: {
          "plan.body_one": "Legt {{count}} Einheit in deinen Kalender.",
          "plan.body_other": "Legt {{count}} Einheiten in deinen Kalender.",
          "plan.bodyInfo": "Bestehendes bleibt unverändert.",
          "plan.old.note": null,
        },
        pl: {
          "plan.body_one": "Dodaje {{count}} trening do kalendarza.",
          "plan.body_few": "Dodaje {{count}} treningi do kalendarza.",
          "plan.body_many": "Dodaje {{count}} treningów do kalendarza.",
          "plan.body_other": "Dodaje {{count}} treningu do kalendarza.",
          "plan.bodyInfo": "Nic, co już tam jest, się nie zmienia.",
          "plan.old.note": null,
        },
      },
      directory,
    );

    const { report, errors } = checkCatalogCoverage({
      catalogDirectory: directory,
      tags: ["de", "pl"],
    });
    expect(errors).toEqual([]);
    expect(report).toEqual({
      de: { missing: [], extra: [], behind: [], placeholderMismatch: [] },
      pl: { missing: [], extra: [], behind: [], placeholderMismatch: [] },
    });
  });

  it("keeps English sorted and other catalogs in their own order", () => {
    writeCatalogEntries(
      {
        en: { "plan.bodyInfo": "Nothing already there changes.", "plan.old.note": null },
        de: { "plan.bodyInfo": "Bestehendes bleibt unverändert.", "plan.old.note": null },
      },
      directory,
    );

    expect(Object.keys((read("en.json") as { plan: object }).plan)).toEqual([
      "body_one",
      "body_other",
      "bodyInfo",
      "title",
    ]);
    expect(Object.keys((read("de.json") as { plan: object }).plan)).toEqual([
      "title",
      "body_one",
      "body_other",
      "bodyInfo",
    ]);
    expect((read("de.meta.json") as { keys: object }).keys).not.toHaveProperty("plan.old.note");
  });

  it("writes nothing when a later language has a key English lacks", () => {
    const before = ["en.json", "de.json", "de.meta.json", "pl.json"].map((name) => read(name));

    expect(() =>
      writeCatalogEntries(
        {
          en: { "plan.title": "Your Plan" },
          de: { "plan.title": "Dein Plan" },
          pl: { "plan.missing": "Brak" },
        },
        directory,
      ),
    ).toThrow("plan.missing has no English source");
    expect(["en.json", "de.json", "de.meta.json", "pl.json"].map((name) => read(name))).toEqual(
      before,
    );
  });

  it("refuses a key that would turn a string into a group or a group into a string", () => {
    expect(() => writeCatalogEntries({ en: { "plan.title.short": "Plan" } }, directory)).toThrow(
      "plan.title.short: title is a string",
    );
    expect(() => writeCatalogEntries({ en: { "plan.old": "Old" } }, directory)).toThrow(
      "plan.old is a group of keys",
    );
    for (const language of ["en", "de"]) {
      expect(() => writeCatalogEntries({ [language]: { "plan.old": null } }, directory)).toThrow(
        "plan.old is a group of keys",
      );
    }
  });

  it("hashes a plural form a language adds against the English other form", () => {
    writeCatalogEntries(
      {
        en: { "plan.body_other": "Puts {{count}} workouts on your calendar." },
        pl: { "plan.body_few": "Dodaje {{count}} treningi do kalendarza." },
      },
      directory,
    );

    expect(
      (read("pl.meta.json") as { keys: Record<string, unknown> }).keys["plan.body_few"],
    ).toEqual({
      sourceHash: hash("Puts {{count}} workouts on your calendar."),
      translatedBy: "model",
    });
  });
});
