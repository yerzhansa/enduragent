import { readFileSync } from "node:fs";
import { LanguageTagSchema } from "@enduragent/coach-contract";
import { expect, it } from "vitest";
import { z } from "zod";

const CatalogSchema = z.object({
  crash: z.object({
    page: z.object({ report: z.string(), consent: z.string() }),
  }),
  settings: z.object({
    privacy: z.object({ crash: z.object({ detail: z.string() }) }),
  }),
});

it("names the error page's Send crash report button in its consent line and in Settings › Privacy", () => {
  const findings: string[] = [];
  for (const tag of LanguageTagSchema.options) {
    const catalog = CatalogSchema.parse(
      JSON.parse(readFileSync(new URL(`../catalogs/${tag}.json`, import.meta.url), "utf8")),
    );
    const button = catalog.crash.page.report;
    if (!catalog.crash.page.consent.includes(button)) findings.push(`${tag} crash.page.consent`);
    if (!catalog.settings.privacy.crash.detail.includes(button)) {
      findings.push(`${tag} settings.privacy.crash.detail`);
    }
  }
  expect(findings).toEqual([]);
});
