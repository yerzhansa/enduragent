import { mkdir, rm } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { parseArgs } from "node:util";
import type { Browser, Page } from "@playwright/test";
import { FIXTURE_STATES, launchFixtureState } from "./synthetic-fixture-states.js";
import {
  BUILD_COMMAND,
  DESKTOP_ROOT,
  staleDesktopBuild,
} from "../../scripts/synthetic-athlete/desktop-build.js";
import { openLiveApp, prepareHome, writeHandle } from "../../scripts/synthetic-athlete/live-app.js";
import { findEnvFile, openTestAthlete } from "../../scripts/synthetic-athlete/test-athlete.js";

const USAGE = `Launch the real desktop app (built from this checkout) against a synthetic athlete.

  --layer live       the intervals.icu TEST athlete, real daemon and SQLite, Claude Code as coach
  --layer fixture    a named local fixture state with fakes at the intervals.icu and model boundaries
  --state <name>     fixture state (see --list-states)
  --hidden           no visible window (QA agents); drive it over CDP from the handle file
  --home <dir>       app home to use (default: a new <audit>/home-<layer>-<time>)
  --no-sync          live: skip the first manual sync
  --screenshots <d>  save screenshots of the opening screens into <d>
  --exit-after-ready close the app once it is ready (with --screenshots: a one-shot proof)
  --allow-stale      launch even if apps/desktop/out is older than the source
  --env-file <path>  .env with INTERVALS_ATHLETE_ID_2 and INTERVALS_API_KEY_2
  --list-states      print the fixture states`;

const VIEW_BUTTONS = { calendar: "Calendar", "activity-review": "Activity review" } as const;

function write(line: string): void {
  process.stdout.write(`${line}\n`);
}

function stamp(): string {
  const now = new Date();
  const two = (value: number): string => String(value).padStart(2, "0");
  return `${two(now.getMonth() + 1)}${two(now.getDate())}-${two(now.getHours())}${two(now.getMinutes())}${two(now.getSeconds())}`;
}

function auditRoot(envFile: string | undefined): string {
  try {
    return join(dirname(findEnvFile(DESKTOP_ROOT, envFile)), ".audit", "synthetic");
  } catch {
    return resolve(DESKTOP_ROOT, "../..", ".audit", "synthetic");
  }
}

export async function openView(page: Page, view: keyof typeof VIEW_BUTTONS): Promise<void> {
  await page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name: VIEW_BUTTONS[view], exact: true })
    .click();
  await page.waitForSelector(
    view === "calendar"
      ? "[data-calendar-state]:not([data-calendar-state='loading'])"
      : "[data-activity-review-state]:not([data-activity-review-state='loading'])",
    { timeout: 60_000 },
  );
}

async function shoot(page: Page, directory: string, name: string): Promise<void> {
  await mkdir(directory, { recursive: true });
  const path = join(directory, `${name}.png`);
  await page.screenshot({ path });
  write(`screenshot ${path}`);
}

async function liveScreenshots(page: Page, directory: string): Promise<void> {
  await openView(page, "calendar");
  await shoot(page, directory, "live-calendar");
  const previous = page.getByRole("button", { name: "Previous week", exact: true });
  for (let step = 0; step < 2; step += 1) await previous.click();
  await page.waitForSelector("[data-calendar-state]:not([data-calendar-state='loading'])", {
    timeout: 60_000,
  });
  await page.waitForTimeout(1_000);
  await shoot(page, directory, "live-calendar-seeded-weeks");
  await page.getByRole("button", { name: "Today", exact: true }).click();
  await openView(page, "activity-review");
  await shoot(page, directory, "live-activity-review");
  const rides = page.getByRole("navigation", { name: "Activities" }).locator("[data-ride-id]");
  const names = [
    "Synthetic Threshold 4x8 (cut short)",
    "Synthetic Recovery Spin",
    "Synthetic Spring Road Race",
  ];
  for (const [index, name] of names.entries()) {
    const ride = rides.filter({ hasText: name }).first();
    if ((await ride.count()) === 0) {
      write(`ride not listed: ${name}`);
      continue;
    }
    await ride.click();
    await page.waitForTimeout(3_000);
    await shoot(page, directory, `live-activity-review-ride-${index + 1}`);
  }
}

function untilClosed(browser: Browser): Promise<void> {
  return new Promise((resolveClosed) => {
    browser.once("disconnected", () => resolveClosed());
    const stop = (): void => resolveClosed();
    process.once("SIGINT", stop);
    process.once("SIGTERM", stop);
  });
}

async function launchLive(values: Record<string, string | boolean | undefined>): Promise<void> {
  const envFile = typeof values["env-file"] === "string" ? values["env-file"] : undefined;
  const athlete = await openTestAthlete({ scriptDirectory: import.meta.dirname, envFile });
  const root =
    typeof values.home === "string"
      ? resolve(values.home)
      : join(athlete.auditRoot, `home-live-${stamp()}`);
  const home = await prepareHome(root);
  const hidden = values.hidden === true;
  write(`home ${home.root}`);
  const app = await openLiveApp({
    athlete,
    home,
    hidden,
    sync: values["no-sync"] !== true,
    log: write,
  });
  await writeHandle(app, "live", null);
  write(`SYNTHETIC_APP_READY layer=live cdp=${app.cdpUrl} handle=${home.handlePath}`);
  if (typeof values.screenshots === "string")
    await liveScreenshots(app.page, resolve(values.screenshots));
  if (values["exit-after-ready"] !== true) {
    write(
      hidden
        ? "running hidden; stop with Ctrl+C or SIGTERM"
        : "window is open; quit the app or press Ctrl+C here to stop",
    );
    await untilClosed(app.browser);
  }
  await app.close();
}

async function launchFixture(values: Record<string, string | boolean | undefined>): Promise<void> {
  const name = typeof values.state === "string" ? values.state : undefined;
  if (name === undefined)
    throw new TypeError(
      `--state is required for --layer fixture; one of ${Object.keys(FIXTURE_STATES).join(", ")}`,
    );
  const home = values.home;
  const chosenHome = typeof home === "string";
  const root = chosenHome
    ? resolve(home)
    : join(
        auditRoot(typeof values["env-file"] === "string" ? values["env-file"] : undefined),
        `home-fixture-${stamp()}`,
      );
  await mkdir(root, { recursive: true, mode: 0o700 });
  const hidden = values.hidden === true;
  const running = await launchFixtureState({ name, hidden, scratchRoot: root });
  try {
    const state = FIXTURE_STATES[name];
    if (state?.kind === "calendar") {
      await openView(running.page, state.view);
      await state.reveal?.(running.page);
    }
    write(`SYNTHETIC_APP_READY layer=fixture state=${name} cdp=${running.cdpUrl} home=${root}`);
    if (typeof values.screenshots === "string")
      await shoot(running.page, resolve(values.screenshots), `fixture-${name}`);
    if (values["exit-after-ready"] !== true) {
      write(
        hidden
          ? "running hidden; stop with Ctrl+C or SIGTERM"
          : "window is open; press Ctrl+C here to stop",
      );
      await untilClosed(running.browser);
    }
  } finally {
    await running.close();
    if (!chosenHome) await rm(root, { recursive: true, force: true });
  }
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2).filter((argument) => argument !== "--"),
    options: {
      layer: { type: "string" },
      state: { type: "string" },
      hidden: { type: "boolean" },
      home: { type: "string" },
      "no-sync": { type: "boolean" },
      screenshots: { type: "string" },
      "exit-after-ready": { type: "boolean" },
      "allow-stale": { type: "boolean" },
      "env-file": { type: "string" },
      "list-states": { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  if (values["list-states"] === true) {
    for (const [name, state] of Object.entries(FIXTURE_STATES))
      write(`${name.padEnd(32)} ${state.description}`);
    return;
  }
  if (values.help === true || (values.layer !== "live" && values.layer !== "fixture")) {
    write(USAGE);
    return;
  }
  const stale = staleDesktopBuild();
  if (stale !== null && values["allow-stale"] !== true) {
    write(
      `apps/desktop/out is stale (${stale}). Build first, from the repository root:\n  ${BUILD_COMMAND}`,
    );
    process.exitCode = 2;
    return;
  }
  if (values.layer === "live") await launchLive(values);
  else await launchFixture(values);
}

await main();
