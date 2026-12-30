import { describe, expect, it } from "vitest";
import { parseUsageEventBody, type UsageEventSurface } from "../src/usage-events.js";

const accepted = (
  event: string,
  properties: unknown,
  surface: UsageEventSurface = "desktop",
): boolean =>
  parseUsageEventBody({
    event,
    install_id: "a".repeat(64),
    surface,
    app_version: "0.17.0",
    os: "windows",
    properties,
  }) !== undefined;

describe.each([
  ["update_downloaded", {}],
  ["update_restart_pressed", { placement: "sidebar" }],
  ["update_restart_pressed", { placement: "settings" }],
])("%s with %j", (event, properties) => {
  it("may leave out the version, as a Microsoft Store update has none", () => {
    expect(accepted(event, properties)).toBe(true);
  });

  it("may have the version, as on a Mac", () => {
    expect(accepted(event, { ...properties, to_version: "0.18.0" })).toBe(true);
  });

  it.each([null, "", 18, "latest", " 0.18.0"])("refuses the version %j", (version) => {
    expect(accepted(event, { ...properties, to_version: version })).toBe(false);
  });

  it("refuses an unknown field", () => {
    expect(accepted(event, { ...properties, version: "0.18.0" })).toBe(false);
  });
});

it("still needs the place of the button that was pressed", () => {
  expect(accepted("update_restart_pressed", {})).toBe(false);
  expect(accepted("update_restart_pressed", { to_version: "0.18.0" })).toBe(false);
});
