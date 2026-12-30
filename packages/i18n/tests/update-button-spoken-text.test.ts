import { readFileSync } from "node:fs";
import { LanguageTagSchema, type LanguageTag } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { z } from "zod";

const text = z.string().min(1);
const CatalogSchema = z.object({
  settings: z.object({
    application: z.object({
      restartAction: text,
      restartingAction: text,
      downloadingAction: text,
      downloadAction: text.optional(),
      downloadingUpdate: text.optional(),
      restartingUpdate: text.optional(),
    }),
  }),
  sidebar: z.object({
    update: z.object({ installVersion: text, restarting: text, downloadVersion: text.optional() }),
  }),
});

function readTexts(tag: LanguageTag) {
  const { settings, sidebar } = CatalogSchema.parse(
    JSON.parse(readFileSync(new URL(`../catalogs/${tag}.json`, import.meta.url), "utf8")),
  );
  return { ...settings.application, sidebar: sidebar.update };
}

it.each(LanguageTagSchema.options)(
  "%s speaks the words on the Restart to update button first, then the version",
  (tag) => {
    const { restartAction: shown, sidebar } = readTexts(tag);
    const spoken = sidebar.installVersion;
    expect(spoken.startsWith(shown), `"${spoken}" starts with "${shown}"`).toBe(true);
    expect(spoken.slice(shown.length).split("{{version}}")).toHaveLength(2);
  },
);

const NEW_TEXTS = [
  {
    button: "Download update",
    pair: (tag: LanguageTag) => {
      const { downloadAction, sidebar } = readTexts(tag);
      return { shown: downloadAction, spoken: sidebar.downloadVersion, versions: 1 };
    },
  },
  {
    button: "Downloading…",
    pair: (tag: LanguageTag) => {
      const { downloadingAction, downloadingUpdate } = readTexts(tag);
      return { shown: downloadingAction, spoken: downloadingUpdate, versions: 0 };
    },
  },
  {
    button: "Restarting… in the sidebar",
    pair: (tag: LanguageTag) => {
      const { restartingUpdate, sidebar } = readTexts(tag);
      return { shown: sidebar.restarting, spoken: restartingUpdate, versions: 0 };
    },
  },
  {
    button: "Restarting… in Settings",
    pair: (tag: LanguageTag) => {
      const { restartingAction, restartingUpdate } = readTexts(tag);
      return { shown: restartingAction, spoken: restartingUpdate, versions: 0 };
    },
  },
] as const;

describe.each(NEW_TEXTS)("the spoken text of $button", ({ pair }) => {
  it("exists in English", () => {
    const { shown, spoken } = pair("en");
    expect(shown).toBeDefined();
    expect(spoken).toBeDefined();
  });

  it.for(LanguageTagSchema.options)(
    "starts with the words on the button in %s",
    (tag, { skip }) => {
      const { shown, spoken, versions } = pair(tag);
      if (shown === undefined || spoken === undefined) return skip("waits for its translation");
      const words = shown.replace(/…$/u, "");
      expect(spoken.startsWith(words), `"${spoken}" starts with "${words}"`).toBe(true);
      expect(spoken.split("{{version}}")).toHaveLength(versions + 1);
    },
  );
});
