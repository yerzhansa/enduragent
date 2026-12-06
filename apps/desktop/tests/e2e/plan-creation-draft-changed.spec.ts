import { expect, test } from "@playwright/test";
import {
  acceptHistoryWeek,
  activate,
  draftCard,
  draftChip,
  launchFlow,
  pickFocus,
  skipLimits,
  startCreation,
} from "../helpers/plan-creation-flow.js";

const CHANGED =
  "This Draft changed since you last saw it, for example after a sync. Check it, then activate again.";

test("shows the rebuilt Draft with one line when a sync changes it before Activate", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchFlow(playwright, testInfo, async (backend) => {
    await backend.syncFtp();
    await backend.landIcuEstimates([19980104], 276);
  });
  try {
    const { page, backend } = scenario;
    await startCreation(page);
    await backend.seedUsualWeekHistory();
    await pickFocus(page, "Raise FTP");
    await acceptHistoryWeek(page);
    await skipLimits(page);
    await expect(draftChip(page, /^FTP 276 W/u)).toBeVisible();
    const shown = (await backend.card())?.draft?.outputFingerprint;

    await backend.landFtpChange(250);
    await activate(page);
    const changed = draftCard(page).locator('[data-parity="draft.changed"]');
    await expect(changed, "the Draft says once that it changed").toHaveText(CHANGED);
    await expect(changed).toHaveCount(1);
    await expect(
      draftChip(page, /^FTP 250 W/u),
      "the rebuilt Draft uses the synced FTP",
    ).toBeVisible();
    expect((await backend.library()).active, "a changed Draft activates nothing").toBeNull();
    expect((await backend.card())?.draft?.outputFingerprint).not.toBe(shown);
    const activations = backend.creationRequests.filter(
      (request) => request.method === "plan_creation.activate",
    );
    expect(activations).toHaveLength(1);

    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Raise FTP");
    expect(await backend.card()).toBeNull();
  } finally {
    await scenario.finish();
  }
});
