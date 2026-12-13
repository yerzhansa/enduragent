import { expect, test } from "@playwright/test";
import { draftCard, stepCard } from "../helpers/plan-creation-flow.js";
import { launchNewChatFlow, startCreationFromCalendar } from "../helpers/new-chat-plan-creation.js";

test("takes a synced race to Weeks 1 and 2 on intervals.icu through the Calendar's Approve", async ({
  playwright,
}, testInfo) => {
  test.setTimeout(150_000);
  const scenario = await launchNewChatFlow(
    playwright,
    testInfo,
    async (backend) => {
      await backend.syncFtp();
      await backend.landIcuEstimates([19980104], 276);
      backend.setSyncedEventCandidate({
        id: 41,
        name: "Valley Gran Fondo",
        start_date_local: "1998-03-01T08:00:00",
        category: "RACE_A",
      });
    },
    undefined,
    { waitForApprove: true },
  );
  try {
    const { page, backend, calendar } = scenario;
    await startCreationFromCalendar(page);
    await backend.seedUsualWeekHistory();

    await stepCard(page, "goal")
      .getByRole("radiogroup", { name: "Races" })
      .getByRole("radio", { name: /Valley Gran Fondo/u })
      .click();
    await stepCard(page, "week").getByRole("button", { name: "Looks right", exact: true }).click();
    await stepCard(page, "limits").getByRole("button", { name: "Skip", exact: true }).click();
    const draft = draftCard(page);
    await expect(draft.getByRole("heading", { level: 3 })).toHaveText(
      "8 weeks to Valley Gran Fondo",
    );
    await expect(draft).toContainText("Weeks 1 and 2 go to intervals.icu after you approve them.");
    const firstTwoWeeks = new Set(
      ((await backend.card())?.draft?.weeks ?? [])
        .slice(0, 2)
        .flatMap((week) => week.workouts)
        .flatMap((workout) =>
          workout.date === null ? [] : [Number(workout.date.replaceAll("-", ""))],
        ),
    );
    expect(firstTwoWeeks.size, "Weeks 1 and 2 have dated workouts").toBeGreaterThan(0);
    await draft.getByRole("button", { name: "Activate Plan", exact: true }).click();
    const confirm = page.getByRole("dialog");
    await expect(confirm).toContainText(
      "Nothing goes to intervals.icu until you approve. The Calendar opens next with your first two Training Weeks.",
    );
    await confirm.getByRole("button", { name: "Activate Plan", exact: true }).click();

    await expect.poll(async () => (await backend.library()).active?.name).toBe("Valley Gran Fondo");
    const planId = (await backend.library()).active?.planId;
    if (planId === undefined) throw new TypeError("The active Plan has no planId");
    const sent = () => calendar.events.filter((event) => event.externalId?.includes(planId));
    expect(sent(), "nothing goes to intervals.icu before Approve").toEqual([]);
    const sheet = page.locator("[data-approve-sheet]");
    await expect(
      sheet.getByRole("heading", { name: "Send the first two Training Weeks to intervals.icu?" }),
    ).toBeVisible();
    const approve = sheet.getByRole("button", { name: /^Approve \d+ workouts?$/u });
    const approved = Number(/\d+/u.exec(await approve.innerText())?.[0]);
    await approve.click();
    await expect(sheet).toBeHidden({ timeout: 30_000 });
    await expect.poll(() => sent().length, { timeout: 30_000 }).toBe(approved);
    for (const event of sent())
      expect(firstTwoWeeks, `${event.dateKey} is in Weeks 1 and 2`).toContain(event.dateKey);
  } finally {
    await scenario.finish();
  }
});
