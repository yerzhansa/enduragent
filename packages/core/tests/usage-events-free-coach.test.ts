import { createHash } from "node:crypto";
import {
  parseUsageEventBody,
  USAGE_EVENT_APP_EVENTS,
  USAGE_EVENT_NAMES,
  USAGE_EVENT_PAGE_CATALOG,
  USAGE_EVENT_PAGES,
  USAGE_EVENT_SURFACE_ONLY,
  USAGE_EVENT_SURFACES,
  USAGE_EVENT_SURFACES_WITH_OS,
  UsageEventPropertySchemas,
  type UsageEventName,
  type UsageEventSurface,
} from "@enduragent/coach-contract";
import { describe, expect, expectTypeOf, it } from "vitest";
import type { RendererUsageEvent } from "../../../apps/desktop-renderer/src/usage-events/types.js";
import {
  parseRendererUsageEvent,
  RENDERER_USAGE_EVENTS,
} from "../../../apps/desktop/src/main/usage-events-contract.js";

const INSTALL_ID = createHash("sha256").update("usage-free-coach-fixture").digest("hex");

const FREE_COACH_EVENTS = [
  "free_credits_low",
  "free_credits_exhausted",
  "free_grants_paused_shown",
  "enduragent_account_erased",
  "buy_credits_clicked",
] as const;

const PLACEMENTS = ["settings", "low_credits_notice", "exhausted_card"] as const;

const NO_PROPERTY_EVENTS = [
  "free_credits_low",
  "free_credits_exhausted",
  "free_grants_paused_shown",
  "enduragent_account_erased",
] as const;

const RENDERER_EVENTS_BEFORE_FREE_COACH = [
  "page_opened",
  "provider_connected",
  "intervals_connected",
  "message_sent",
  "plan_created",
  "plan_creation_step_reached",
  "plan_creation_week_accepted",
  "plan_creation_discarded",
  "plan_activate_pressed",
  "plan_activate_finished",
  "change_set_decided",
  "life_happened_applied",
  "life_happened_undone",
  "keep_it_easy_decided",
  "activity_review_opened",
  "telegram_bot_connected",
  "telegram_paired",
  "telegram_disconnected",
  "free_model_offered",
  "free_model_used",
  "setup_shown",
  "sign_in_started",
];

function body(
  event: string,
  surface: UsageEventSurface,
  properties: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    event,
    install_id: INSTALL_ID,
    surface,
    app_version: "0.6.0",
    ...(USAGE_EVENT_SURFACES_WITH_OS.has(surface) ? { os: "macos" } : {}),
    properties,
  };
}

function validProperties(name: (typeof FREE_COACH_EVENTS)[number]): Record<string, unknown> {
  return name === "buy_credits_clicked" ? { placement: "settings" } : {};
}

describe("Free Coach usage events", () => {
  it("adds the five events to the catalog", () => {
    for (const name of FREE_COACH_EVENTS) expect(USAGE_EVENT_NAMES).toContain(name);
  });

  it("parses the five events on the desktop surface only", () => {
    for (const name of FREE_COACH_EVENTS) {
      expect(USAGE_EVENT_SURFACE_ONLY[name as UsageEventName]).toEqual(["desktop"]);
      for (const surface of USAGE_EVENT_SURFACES) {
        expect(
          parseUsageEventBody(body(name, surface, validProperties(name))) !== undefined,
          `${name} on ${surface}`,
        ).toBe(surface === "desktop");
      }
    }
  });

  it("lets Buy credits carry only its placement, from the three places it shows", () => {
    for (const placement of PLACEMENTS) {
      expect(parseUsageEventBody(body("buy_credits_clicked", "desktop", { placement }))).toEqual(
        expect.objectContaining({ properties: { placement } }),
      );
    }
    for (const properties of [
      {},
      { placement: "chat" },
      { placement: "website" },
      { placement: "settings", provider: "enduragent-free" },
      { placement: "settings", credits: 3 },
    ]) {
      expect(
        parseUsageEventBody(body("buy_credits_clicked", "desktop", properties)),
        JSON.stringify(properties),
      ).toBeUndefined();
    }
  });

  it("refuses any property on the other four", () => {
    for (const name of NO_PROPERTY_EVENTS) {
      expect(parseUsageEventBody(body(name, "desktop"))).toBeDefined();
      for (const properties of [{ placement: "settings" }, { provider: "enduragent-free" }]) {
        expect(parseUsageEventBody(body(name, "desktop", properties)), name).toBeUndefined();
      }
      expect(Object.keys(UsageEventPropertySchemas[name as UsageEventName].shape)).toEqual([]);
    }
  });

  it("counts the balance events as app events and lists the others on Chat and Settings", () => {
    const pagesOf = (name: string) =>
      USAGE_EVENT_PAGES.filter((page) =>
        USAGE_EVENT_PAGE_CATALOG[page].events.some((event) => event === name),
      );
    for (const name of ["free_credits_low", "free_credits_exhausted"] as const) {
      expect(USAGE_EVENT_APP_EVENTS).toContain(name);
      expect(pagesOf(name)).toEqual([]);
    }
    for (const name of [
      "buy_credits_clicked",
      "free_grants_paused_shown",
      "enduragent_account_erased",
    ] as const) {
      expect(USAGE_EVENT_APP_EVENTS).not.toContain(name);
      expect(pagesOf(name)).toEqual(["chat", "settings"]);
    }
  });

  it("lets the window record only Buy credits among the five", () => {
    expect([...RENDERER_USAGE_EVENTS].sort()).toEqual(
      [...RENDERER_EVENTS_BEFORE_FREE_COACH, "buy_credits_clicked"].sort(),
    );
    expect(
      parseRendererUsageEvent({
        name: "buy_credits_clicked",
        properties: { placement: "settings" },
      }),
    ).toEqual({ name: "buy_credits_clicked", properties: { placement: "settings" } });
    for (const name of NO_PROPERTY_EVENTS) {
      expect(parseRendererUsageEvent({ name }), name).toBeUndefined();
    }
    expectTypeOf<Extract<RendererUsageEvent, { name: "buy_credits_clicked" }>>().toEqualTypeOf<{
      readonly name: "buy_credits_clicked";
      readonly properties: { placement: (typeof PLACEMENTS)[number] };
    }>();
    expectTypeOf<
      Extract<RendererUsageEvent, { name: (typeof NO_PROPERTY_EVENTS)[number] }>
    >().toBeNever();
  });
});
