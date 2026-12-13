import { readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect } from "@playwright/test";
import { seedThreeConversations } from "../helpers/coach-timeline-seed.js";
import { realCoachAppTest } from "../helpers/real-coach-app.js";

const catalog = JSON.parse(
  readFileSync(new URL("../../../../packages/i18n/catalogs/en.json", import.meta.url), "utf8"),
) as { readonly coach: { readonly history: { readonly reset: string } } };
const OPENER = catalog.coach.history.reset;
const REPLY = "Keep today easy then.";

const test = realCoachAppTest({
  timezone: "Europe/Madrid",
  newChat: true,
  reply: () => "null",
  prepareHome: async (athleteHome) => {
    await seedThreeConversations(athleteHome);
    const transcripts = join(athleteHome, "transcripts");
    for (const name of readdirSync(transcripts)) {
      const path = join(transcripts, name);
      const lines = readFileSync(path, "utf8")
        .split("\n")
        .map((line) =>
          /"turnId":"turn-c01"/u.test(line)
            ? JSON.stringify({
                ...(JSON.parse(line) as object),
                coachText: `${OPENER}\n\n${REPLY}`,
              })
            : line,
        );
      writeFileSync(path, lines.join("\n"));
    }
  },
});

test("a moved reply that opened a fresh session shows without the old opener", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  const { page } = app;
  const conversation = page.getByRole("log", { name: "Coach conversation" });

  await app.onboard();

  const reply = conversation.getByRole("article").filter({ hasText: REPLY });
  await expect(reply).toBeVisible({ timeout: 30_000 });
  await reply.scrollIntoViewIfNeeded();
  await page.screenshot({ path: testInfo.outputPath("legacy-opener.png") });
  await expect(reply).not.toContainText(OPENER);
  await expect(conversation.getByText(OPENER)).toHaveCount(0);
});
