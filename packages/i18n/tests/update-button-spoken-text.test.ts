import { readFileSync } from "node:fs";
import { LanguageTagSchema } from "@enduragent/coach-contract";
import { expect, it } from "vitest";
import { z } from "zod";

const CatalogSchema = z.object({
  settings: z.object({ application: z.object({ restartAction: z.string().min(1) }) }),
  sidebar: z.object({ update: z.object({ installVersion: z.string() }) }),
});

it.each(LanguageTagSchema.options)(
  "%s speaks the words on the Restart to update button first, then the version",
  (tag) => {
    const catalog = CatalogSchema.parse(
      JSON.parse(readFileSync(new URL(`../catalogs/${tag}.json`, import.meta.url), "utf8")),
    );
    const shown = catalog.settings.application.restartAction;
    const spoken = catalog.sidebar.update.installVersion;
    expect(spoken.startsWith(shown), `"${spoken}" starts with "${shown}"`).toBe(true);
    expect(spoken.slice(shown.length).split("{{version}}")).toHaveLength(2);
  },
);
