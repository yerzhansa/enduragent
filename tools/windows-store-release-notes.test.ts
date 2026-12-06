import { readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_WINDOWS_STORE_RELEASE_NOTES,
  WINDOWS_STORE_RELEASE_NOTES_MAX_CHARS,
  extractDesktopChangelogSection,
  formatWindowsStoreReleaseNotes,
} from "./windows-store-release-notes.js";

const repositoryRoot = fileURLToPath(new URL("../", import.meta.url));

const sampleChangelog = `# @enduragent/desktop

## 0.11.0

### Minor Changes

- abc1234: User-facing: Plan creation now starts right from Chat and explains what Apply sent to intervals.icu.

  Internal implementation details that should not appear in Store notes.

- def5678: User-facing: Keychain sign-in stays unlocked after Mac sleep.

### Patch Changes

- 1112222: User-facing: Pressing Stop a second time now stops a stalled coach reply
  even when the first stop call times out.

  Internal plumbing note.

- 3334444: Internal refactor with no user-facing line.

## 0.10.0

### Patch Changes

- 9998888: User-facing: Earlier release entry.
`;

describe("Windows Store release notes extraction", () => {
  it("extracts only the requested version section and drops macOS-only bullets", () => {
    const notes = formatWindowsStoreReleaseNotes(sampleChangelog, "0.11.0");

    expect(notes).toBe(
      [
        "- Plan creation now starts right from Chat and explains what Apply sent to intervals.icu.",
        "- Pressing Stop a second time now stops a stalled coach reply even when the first stop call times out.",
      ].join("\n"),
    );
    expect(notes).not.toContain("Keychain");
    expect(notes).not.toContain("Internal implementation");
    expect(notes).not.toContain("Earlier release entry");
  });

  it("caps output at the Partner Center character limit", () => {
    const manyBullets = Array.from(
      { length: 40 },
      (_, index) =>
        `- ${String(index).padStart(7, "0")}: User-facing: Feature update number ${index} improves training planning and sync reliability.`,
    ).join("\n\n");
    const changelog = `# @enduragent/desktop\n\n## 1.0.0\n\n### Minor Changes\n\n${manyBullets}\n`;

    const notes = formatWindowsStoreReleaseNotes(changelog, "1.0.0");

    expect(notes.length).toBeLessThanOrEqual(WINDOWS_STORE_RELEASE_NOTES_MAX_CHARS);
    expect(notes.startsWith("- Feature update number 0")).toBe(true);
    expect(notes.split("\n").every((line) => line.startsWith("- "))).toBe(true);
  });

  it("falls back cleanly when a release has no Windows-visible user-facing items", () => {
    const changelog = `# @enduragent/desktop

## 0.11.1

### Patch Changes

- 1234567: User-facing: macOS DMG notarization and Keychain refresh fix.
- 7654321: Internal CI cleanup.
`;

    expect(formatWindowsStoreReleaseNotes(changelog, "0.11.1")).toBe(
      DEFAULT_WINDOWS_STORE_RELEASE_NOTES,
    );
  });

  it("rejects invalid versions and missing sections", () => {
    expect(() => extractDesktopChangelogSection(sampleChangelog, "0.11.0-beta.1")).toThrow(
      TypeError,
    );
    expect(() => extractDesktopChangelogSection(sampleChangelog, "9.9.9")).toThrow(
      "CHANGELOG.md has no section for 9.9.9",
    );
  });

  it("formats the real desktop changelog for the latest released version", () => {
    const changelog = readFileSync(join(repositoryRoot, "apps/desktop/CHANGELOG.md"), "utf8");
    const headingMatch = /^## (\d+\.\d+\.\d+)$/mu.exec(changelog);
    expect(headingMatch?.[1]).toBeTruthy();

    const notes = formatWindowsStoreReleaseNotes(changelog, headingMatch?.[1] ?? "0.0.0");
    expect(notes.length).toBeGreaterThan(0);
    expect(notes.length).toBeLessThanOrEqual(WINDOWS_STORE_RELEASE_NOTES_MAX_CHARS);
  });
});
