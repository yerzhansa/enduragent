import { describe, expect, it } from "vitest";
import { FREE_COACH_CREDITS_ORIGIN, GOOGLE_DESKTOP_CLIENT_ID } from "../src/index.js";

const DESKTOP_APP_CLIENT_ID = /^\d+-[a-z0-9]+\.apps\.googleusercontent\.com$/u;

describe("Free Coach build settings", () => {
  it("calls the Credits service at its public origin", () => {
    expect(FREE_COACH_CREDITS_ORIGIN).toBe("https://credits.enduragent.icu");
  });

  it("holds no Google client ID, or only a public Desktop app client ID", () => {
    expect(
      GOOGLE_DESKTOP_CLIENT_ID === null || DESKTOP_APP_CLIENT_ID.test(GOOGLE_DESKTOP_CLIENT_ID),
    ).toBe(true);
  });

  it("knows a public Desktop app client ID when it sees one", () => {
    expect(DESKTOP_APP_CLIENT_ID.test("123456789012-abc123def456.apps.googleusercontent.com")).toBe(
      true,
    );
    for (const value of [
      "",
      "synthetic-client.apps.example.com",
      "123456789012-abc123def456.apps.googleusercontent.com.example.com",
      "not-a-client-id",
      "123456789012-ABC.apps.googleusercontent.com",
    ]) {
      expect(DESKTOP_APP_CLIENT_ID.test(value), value).toBe(false);
    }
  });
});
