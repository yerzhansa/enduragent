import { expect, test } from "@playwright/test";
import {
  acceptHistoryWeek,
  activate,
  answers,
  coachPage,
  draftCard,
  draftChip,
  pickFocus,
  skipLimits,
  stepCard,
} from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

const CHANGED =
  "This Draft changed since you last saw it, for example after a sync. Check it, then activate again.";

test("shows the rebuilt Draft with one line when a sync changes it before Activate", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
    await backend.syncFtp();
    await backend.landIcuEstimates([19980104], 276);
  });
  try {
    const { page, backend } = scenario;
    await startCreationFromCalendar(page);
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

test("rebuilds the Draft on a picked race's new date when intervals.icu moves the race", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(playwright, testInfo, async (backend) => {
    backend.setSyncedEventCandidate({
      id: 41,
      name: "Valley Gran Fondo",
      start_date_local: "1998-03-01T08:00:00",
      category: "RACE_A",
    });
  });
  try {
    const { page, backend } = scenario;
    await startCreationFromCalendar(page);
    await backend.seedUsualWeekHistory();
    await stepCard(page, "goal")
      .getByRole("radiogroup", { name: "Races" })
      .getByRole("radio", { name: /Valley Gran Fondo/u })
      .click();
    await acceptHistoryWeek(page);
    await skipLimits(page);
    await expect(answers(page)).toContainText("Valley Gran Fondo · Sun 1 Mar");
    const shown = (await backend.card())?.draft?.outputFingerprint;

    backend.setSyncedEventCandidate({ start_date_local: "1998-03-08T08:00:00" });
    await page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Calendar", exact: true })
      .click();
    await coachPage(page).click();
    await expect(draftCard(page)).toBeVisible();
    await activate(page);

    const changed = draftCard(page).locator('[data-parity="draft.changed"]');
    await expect(changed, "the Draft says once that it changed").toHaveText(CHANGED);
    await expect(changed).toHaveCount(1);
    await expect(answers(page), "the rebuilt Draft uses the race's new date").toContainText(
      "Valley Gran Fondo · Sun 8 Mar",
    );
    expect((await backend.library()).active, "a changed Draft activates nothing").toBeNull();
    const card = await backend.card();
    expect(card?.draft?.goal).toEqual({
      kind: "event",
      name: "Valley Gran Fondo",
      date: "1998-03-08",
    });
    expect(card?.draft?.outputFingerprint).not.toBe(shown);

    await activate(page);
    await expect.poll(async () => (await backend.library()).active?.name).toBe("Valley Gran Fondo");
    expect(await backend.card()).toBeNull();
  } finally {
    await scenario.finish();
  }
});
