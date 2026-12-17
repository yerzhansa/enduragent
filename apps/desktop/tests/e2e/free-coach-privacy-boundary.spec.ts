import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { USAGE_EVENT_NAMES } from "@enduragent/coach-contract";
import { USAGE_INSTALL_ID_FILE, hashUsageInstallId } from "@enduragent/core";
import { dropRideFile, openView, ridesChip } from "../helpers/coach-setup.js";
import { expect, test } from "../helpers/free-coach-app.js";
import {
  askCoach,
  chooseFreeCoachInSettings,
  finishGrant,
  freeCoachRow,
  signInFromCoach,
} from "../helpers/free-coach-steps.js";
import { settingsSetup } from "../helpers/coach-setup.js";

const RIDE = resolve(
  import.meta.dirname,
  "../../../../packages/kernel-node/tests/fixtures/ingest/fallback-cycling.gpx",
);
const RIDE_NAME = "Synthetic cycling fallback";
const MESSAGES = [
  "Plan a hilly Saturday ride with three climbs.",
  "Is my heart rate drift on long rides normal?",
  "Can I swap Sunday's spin for a short run?",
];
const ROUTES = ["GET /desktop/catalog", "POST /desktop/google-grant", "POST /desktop/erase"];
const GOOGLE_CODE_FIELDS = ["code", "codeVerifier", "redirectUri"];

test("a full Free Coach run sends the Credits service no chat text, training data, install id or event, and calls only its catalog, grant and erase routes (SC-002, FR-030, FR-031, D-005, US1.5)", async ({
  freeCoach,
  fakes,
}) => {
  test.setTimeout(180_000);
  const { page } = freeCoach;
  await dropRideFile(page, RIDE);
  await expect(ridesChip(page)).toHaveCount(0, { timeout: 30_000 });

  await signInFromCoach(freeCoach, fakes, 30);
  await askCoach(page, MESSAGES[0]!);
  await askCoach(page, MESSAGES[1]!);
  await openView(page, "Settings");
  await freeCoachRow(page).getByRole("button", { name: "Sign out", exact: true }).click();
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });
  await chooseFreeCoachInSettings(page);
  await finishGrant(freeCoach, fakes);
  await openView(page, "Coach");
  await askCoach(page, MESSAGES[2]!);
  await openView(page, "Settings");
  await freeCoachRow(page)
    .getByRole("button", { name: "Delete Enduragent account", exact: true })
    .click();
  await settingsSetup(page).getByRole("button", { name: "Delete account", exact: true }).click();
  await expect(freeCoachRow(page)).toHaveCount(0, { timeout: 30_000 });

  const turns = fakes.openRouter.freeCoachTurns().map((sent) => JSON.stringify(sent.body));
  // The coach got every message, so their absence below means something.
  for (const text of MESSAGES) expect(turns.some((body) => body.includes(text))).toBe(true);

  const storedId = (
    await readFile(join(freeCoach.athleteHome, USAGE_INSTALL_ID_FILE), "utf8")
  ).trim();
  expect(storedId).toMatch(/^[0-9a-f-]{36}$/u);
  const forbidden = [
    ...MESSAGES,
    RIDE_NAME,
    "1998-07-04",
    storedId,
    hashUsageInstallId(storedId),
    ...USAGE_EVENT_NAMES,
  ];
  expect(new Set(fakes.credits.paths())).toEqual(new Set(ROUTES));
  for (const request of fakes.credits.requests) {
    const sent = `${JSON.stringify(request.headers)}\n${request.body}`;
    for (const text of forbidden) expect(sent).not.toContain(text);
    expect(Object.keys(request.headers)).not.toContain("authorization");
    expect(Object.keys(request.headers)).not.toContain("cookie");
    if (request.method === "GET") expect(request.body).toBe("");
    if (request.path === "/desktop/google-grant") {
      expect(Object.keys(JSON.parse(request.body) as object).sort()).toEqual(GOOGLE_CODE_FIELDS);
    }
    if (request.path === "/desktop/erase") {
      expect(Object.keys(JSON.parse(request.body) as object)).toEqual(["key"]);
    }
  }
});
