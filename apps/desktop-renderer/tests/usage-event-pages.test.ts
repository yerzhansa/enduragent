import { USAGE_EVENT_PAGES } from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { VIEWS } from "../src/app/views";
import { VIEW_IDS_MATCH_USAGE_EVENT_PAGES, VIEW_USAGE_EVENTS } from "../src/app/usage-event-pages";

describe("usage event page catalog", () => {
  it("has one entry for every desktop page and no others", () => {
    const viewIds = VIEWS.map((view) => view.id).sort();
    expect(Object.keys(VIEW_USAGE_EVENTS).sort()).toEqual(viewIds);
    expect([...USAGE_EVENT_PAGES].sort()).toEqual(viewIds);
    expect(VIEW_IDS_MATCH_USAGE_EVENT_PAGES).toBe(true);
  });

  it("opens every page with page_opened", () => {
    for (const view of VIEWS) {
      expect(VIEW_USAGE_EVENTS[view.id].events).toContain("page_opened");
    }
  });
});
