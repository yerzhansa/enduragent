import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  BuyCreditsPlacementSchema,
  FREE_COACH_PROVIDER,
  USAGE_EVENT_APP_EVENTS,
  USAGE_EVENT_NAMES,
  USAGE_EVENT_PAGE_CATALOG,
  USAGE_EVENT_SURFACE_ONLY,
  type UsageEventName,
  type UsageEventPage,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";

const GUIDE = readFileSync(resolve(import.meta.dirname, "../../../guides/privacy.md"), "utf8");

const PAGE_ROWS: Readonly<Record<UsageEventPage, string>> = {
  chat: "Coach",
  calendar: "Calendar",
  "activity-review": "Activity review",
  settings: "Settings",
};
const APP_ROW = "Whole app";

const FREE_COACH_OPENING = "Free Coach is optional.";
const FREE_COACH_FACTS: readonly { readonly fact: string; readonly phrases: readonly string[] }[] =
  [
    {
      fact: "the optional Google account",
      phrases: [FREE_COACH_OPENING, "If you sign in with Google"],
    },
    {
      fact: "what the Credits service keeps",
      phrases: [
        "the Enduragent Credits service keeps a record of your Google account without your email, name or picture",
        "and a record of the Free Coach key it made for you. Your free credit balance is held on that key at OpenRouter.",
      ],
    },
    {
      fact: "how long it keeps a deleted account's record",
      phrases: [
        "If you delete your Enduragent account, the service keeps only a record that the account existed, without your email, for 24 months.",
      ],
    },
    {
      fact: "when Desktop reads the Free Coach offer",
      phrases: [
        "Desktop reads the Free Coach offer from the Credits service when it shows the AI choice or starts with Free Coach, and once more if the Free Coach model stops working.",
      ],
    },
    {
      fact: "where the key lives",
      phrases: [
        "Your Free Coach key stays in Desktop's encrypted credential store on this computer.",
      ],
    },
    {
      fact: "chats go straight to OpenRouter",
      phrases: [
        "Your chats go straight from Desktop to OpenRouter and never pass through an Enduragent server.",
      ],
    },
  ];
const GIVES_A_REASON =
  /\b(?:because|since|so that|so we|in order to|to prevent|to stop|to protect|why)\b/iu;

function flat(text: string): string {
  return text.replace(/\s+/gu, " ").trim();
}

function section(heading: string): string {
  const start = GUIDE.indexOf(`\n${heading}\n`);
  if (start === -1) return "";
  const rest = GUIDE.slice(start + heading.length + 2);
  const end = rest.search(/^#{1,3} /mu);
  return end === -1 ? rest : rest.slice(0, end);
}

function codeTokens(text: string): Set<string> {
  return new Set([...text.matchAll(/`([^`]+)`/gu)].map((match) => match[1] ?? ""));
}

const DESKTOP_EVENTS = section("### Desktop usage events");

function row(label: string): string {
  const line = DESKTOP_EVENTS.split("\n").find((candidate) => candidate.startsWith(`| ${label} |`));
  expect(line, `the Desktop events table has a ${label} row`).toBeDefined();
  return line?.split("|")[2]?.trim() ?? "";
}

function rowItem(label: string, event: UsageEventName): string {
  const item = row(label)
    .split("; ")
    .find((candidate) => candidate.startsWith(`\`${event}\``));
  expect(item, `${label} lists ${event}`).toBeDefined();
  return item ?? "";
}

function missingFrom(text: string, events: readonly UsageEventName[]): UsageEventName[] {
  const listed = codeTokens(text);
  return events.filter((event) => !listed.has(event));
}

function freeCoachParagraph(): string {
  const paragraphs = GUIDE.split(/\n\s*\n/u)
    .map(flat)
    .filter((paragraph) => paragraph.startsWith(FREE_COACH_OPENING));
  expect(paragraphs).toHaveLength(1);
  return paragraphs[0] ?? "";
}

describe("privacy guide: Desktop usage events", () => {
  it("lists every usage event Desktop can send", () => {
    const desktopEvents = USAGE_EVENT_NAMES.filter((event) => {
      const only = USAGE_EVENT_SURFACE_ONLY[event];
      return only === undefined || only.includes("desktop");
    });

    expect(missingFrom(DESKTOP_EVENTS, desktopEvents)).toEqual([]);
  });

  it("lists no event that Desktop cannot send", () => {
    const listed = DESKTOP_EVENTS.split("\n")
      .filter((line) => line.startsWith("| ") && line.includes("`"))
      .flatMap((line) => (line.split("|")[2] ?? "").trim().split("; "))
      .flatMap((item) => /^`([a-z_]+)`/u.exec(item)?.[1] ?? []);

    expect(listed).toContain("app_opened");
    expect(listed.filter((name) => !USAGE_EVENT_NAMES.some((event) => event === name))).toEqual([]);
  });

  it.each(Object.entries(PAGE_ROWS) as [UsageEventPage, string][])(
    "lists every %s page event in the %s row",
    (page, label) => {
      expect(missingFrom(row(label), USAGE_EVENT_PAGE_CATALOG[page].events)).toEqual([]);
    },
  );

  it("lists every whole-app event in the Whole app row", () => {
    expect(missingFrom(row(APP_ROW), USAGE_EVENT_APP_EVENTS)).toEqual([]);
  });

  it("names the Free Coach provider value of provider_connected", () => {
    expect(codeTokens(rowItem(APP_ROW, "provider_connected"))).toContain(FREE_COACH_PROVIDER);
  });

  it("names the Buy credits placement field and every placement value", () => {
    const item = rowItem("Coach", "buy_credits_clicked");

    expect(item).toContain("placement");
    expect([...codeTokens(item)]).toEqual(
      expect.arrayContaining([...BuyCreditsPlacementSchema.options]),
    );
  });
});

describe("privacy guide: Free Coach account", () => {
  it("no longer says there is no Enduragent account", () => {
    expect(flat(GUIDE)).not.toMatch(/no Enduragent account/iu);
  });

  it.each(FREE_COACH_FACTS)("names $fact", ({ phrases }) => {
    const paragraph = freeCoachParagraph();
    for (const phrase of phrases) expect(paragraph).toContain(phrase);
  });

  it("says what is kept and for how long, never why", () => {
    expect(freeCoachParagraph()).not.toMatch(GIVES_A_REASON);
  });
});
