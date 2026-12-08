import { describe, expect, it } from "vitest";
import {
  USAGE_EVENT_PAGE_CATALOG,
  buildUsageEventBody,
  parseUsageEventBody,
  type UsageEventIdentity,
} from "../src/usage-events.js";

const IDENTITY: UsageEventIdentity = {
  installId: "a".repeat(64),
  surface: "desktop",
  appVersion: "0.6.0",
  os: "macos",
};

const FREE_MODEL_EVENTS = ["free_model_offered", "free_model_used"] as const;

function wire(event: string, properties: Record<string, unknown>) {
  return {
    event,
    install_id: IDENTITY.installId,
    surface: IDENTITY.surface,
    app_version: IDENTITY.appVersion,
    os: IDENTITY.os,
    properties,
  };
}

describe("free model usage events", () => {
  it.each(FREE_MODEL_EVENTS)("sends %s with no properties from the chat page", (name) => {
    expect(buildUsageEventBody(IDENTITY, { name })).toEqual(wire(name, {}));
    expect(USAGE_EVENT_PAGE_CATALOG.chat.events).toContain(name);
  });

  it.each(FREE_MODEL_EVENTS)("refuses %s with any property, message text included", (name) => {
    for (const properties of [
      { reason: "never-paid" },
      { model: "google/gemma-4-31b-it:free" },
      { message: "How should I ride today?" },
      { key: "test-placeholder" },
    ]) {
      expect(parseUsageEventBody(wire(name, properties))).toBeUndefined();
    }
  });
});
