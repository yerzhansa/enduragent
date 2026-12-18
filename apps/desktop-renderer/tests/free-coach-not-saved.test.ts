import { createPhrasebook } from "@enduragent/i18n/messages";
import { describe, expect, it } from "vitest";
import { rendererPlatformProjection, type DesktopPlatformProjection } from "../src/platform-copy";
import { freeCoachSignInResult } from "../src/ui/coach-chat/notice-view";
import { freeCoachNotSavedReason } from "../src/ui/free-coach/copy";

const NOT_SAVED = "Google sign-in worked, but this Mac couldn’t save your Free Coach sign-in.";
const KEYCHAIN =
  "macOS encryption is unavailable. Make sure Keychain is available, then try again.";

const mac = rendererPlatformProjection();
const windows: DesktopPlatformProjection = {
  ...mac,
  platform: "win32",
  copy: { ...mac.copy, computer: "this PC", operatingSystem: "Windows" },
};

describe("a granted Free Coach sign-in whose key was not saved", () => {
  it("adds the platform's existing encryption line only when encryption is unavailable", async () => {
    const { say } = await createPhrasebook({ tag: "en", locale: "en-US" });
    const line = (projection: DesktopPlatformProjection) => {
      const message = freeCoachNotSavedReason("encryption-unavailable", projection);
      return message === null ? null : say(message);
    };
    expect(line(mac)).toBe(KEYCHAIN);
    expect(line(windows)).toBe(
      "Windows credential encryption (DPAPI) is unavailable. Quit and reopen Enduragent, then try again.",
    );
    for (const refusal of ["storage-failed", "storage-uncertain", "unsafe-backend"] as const) {
      expect(freeCoachNotSavedReason(refusal, windows)).toBeNull();
      expect(freeCoachNotSavedReason(refusal, mac)).toBeNull();
    }
  });

  it("shows the same lines in the Chat notice", async () => {
    const { say } = await createPhrasebook({ tag: "en", locale: "en-US" });
    const lines = (refusal: "encryption-unavailable" | "storage-uncertain") =>
      freeCoachSignInResult({ kind: "sign-in", reason: "not-saved", refusal }).map(say);
    expect(lines("encryption-unavailable")).toEqual([NOT_SAVED, KEYCHAIN]);
    expect(lines("storage-uncertain")).toEqual([NOT_SAVED]);
  });
});
