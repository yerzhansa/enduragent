import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@enduragent/i18n";
import { createPhrasebook, type Phrasebook } from "@enduragent/i18n/messages";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { telegramWelcomeText } from "../src/channels/telegram-copy.js";
import { resolveUsageEventsGate } from "../src/usage-events/gate.js";
import {
  botUsageLine,
  cliUsagePrivacyLine,
  showCliUsageNoticeOnce,
  USAGE_NOTICE_MARKER_FILE,
} from "../src/usage-events/notices.js";

const NOTICE =
  "Cycling Coach sends anonymous usage data. Never chat text or training data. Off: ENDURAGENT_TELEMETRY=0 or DO_NOT_TRACK=1";
const ON_LINE =
  "[usage] Anonymous usage data is on. No message text or training data is sent. Off: ENDURAGENT_TELEMETRY=0 or DO_NOT_TRACK=1";
const WELCOME_USAGE =
  "This bot sends anonymous usage data to Enduragent, like how many messages are sent. Never what you write, your Plan or your rides. Whoever runs this bot can turn it off.";

let english: Phrasebook;
const roots: string[] = [];

beforeAll(async () => {
  english = await createPhrasebook({ tag: "en", locale: "en-GB" });
});

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

function dataDir(): string {
  const root = mkdtempSync(join(tmpdir(), "usage-notice-"));
  roots.push(root);
  return join(root, "data");
}

function showOnce(env: Record<string, string>, dir: string) {
  const written: string[] = [];
  const outcome = showCliUsageNoticeOnce({
    gate: resolveUsageEventsGate(env),
    dataDir: dir,
    displayName: "Cycling Coach",
    write: (notice: Message) => written.push(english.say(notice)),
  });
  return { outcome, written };
}

describe("CLI usage notice", () => {
  it("prints the exact notice on the first run only", () => {
    const dir = dataDir();
    expect(showOnce({}, dir)).toEqual({ outcome: "shown", written: [NOTICE] });
    expect(existsSync(join(dir, USAGE_NOTICE_MARKER_FILE))).toBe(true);
    expect(showOnce({}, dir)).toEqual({ outcome: "already-shown", written: [] });
  });

  it.each([[{ CI: "true" }], [{ ENDURAGENT_TELEMETRY: "0" }], [{ DO_NOT_TRACK: "1" }]])(
    "stays silent and leaves no marker when %o",
    (env) => {
      const dir = dataDir();
      expect(showOnce(env, dir)).toEqual({ outcome: "off", written: [] });
      expect(existsSync(join(dir, USAGE_NOTICE_MARKER_FILE))).toBe(false);
    },
  );

  it("still prints when the marker cannot be written", () => {
    const dir = join(dataDir(), "\0bad");
    expect(showOnce({}, dir)).toEqual({ outcome: "shown-unmarked", written: [NOTICE] });
  });

  it("adds the privacy link to --help", () => {
    expect(english.say(cliUsagePrivacyLine())).toBe(
      "Usage data: anonymous, never chat text or training data. Off: ENDURAGENT_TELEMETRY=0 or DO_NOT_TRACK=1. What we send: https://enduragent.icu/privacy.html",
    );
  });
});

describe("bot usage line", () => {
  const say = (input: Parameters<typeof botUsageLine>[0]): string =>
    english.say(botUsageLine(input));

  it("says sharing is on and how to turn it off", () => {
    expect(say({ gate: resolveUsageEventsGate({}) })).toBe(ON_LINE);
    expect(say({ gate: resolveUsageEventsGate({}), sharing: "on" })).toBe(ON_LINE);
  });

  it("names the variable that turned it off and keeps the version check", () => {
    expect(say({ gate: resolveUsageEventsGate({ DO_NOT_TRACK: "1" }) })).toBe(
      "[usage] Usage data is off (DO_NOT_TRACK=1). The daily version check still runs.",
    );
    expect(say({ gate: resolveUsageEventsGate({ ENDURAGENT_TELEMETRY: "0" }) })).toBe(
      "[usage] Usage data is off (ENDURAGENT_TELEMETRY=0). The daily version check still runs.",
    );
  });

  it("says when the version check is off too", () => {
    expect(
      say({
        gate: resolveUsageEventsGate({ ENDURAGENT_TELEMETRY: "0" }),
        versionCheckOffBy: "CYCLING_COACH_NO_UPDATE_CHECK=1",
      }),
    ).toBe(
      "[usage] Usage data is off (ENDURAGENT_TELEMETRY=0). The daily version check is off too (CYCLING_COACH_NO_UPDATE_CHECK=1).",
    );
  });

  it("follows the Desktop switch for the desktop-hosted bot", () => {
    expect(
      say({ gate: resolveUsageEventsGate({}), sharing: { offBy: "Settings › Privacy" } }),
    ).toBe("[usage] Usage data is off (Settings › Privacy). The daily version check still runs.");
  });

  it("says it is off on CI", () => {
    expect(say({ gate: resolveUsageEventsGate({ CI: "true", DO_NOT_TRACK: "0" }) })).toBe(
      "[usage] Usage data is off on CI.",
    );
  });
});

describe("Telegram welcome", () => {
  it("adds the usage paragraph only while sharing", () => {
    const sharing = telegramWelcomeText(english, "Update with /update.", true);
    const quiet = telegramWelcomeText(english, "Update with /update.", false);
    expect(sharing).toBe(`${quiet}\n\n${WELCOME_USAGE}`);
    expect(quiet).not.toContain("usage data");
  });
});
