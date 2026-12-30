import { loadCatalog, type Catalog } from "@enduragent/i18n/messages";
import { CoachClientDisconnectedError } from "@enduragent/coach-client";
import { readFile } from "node:fs/promises";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  ADVANCED_MODEL_CREDENTIAL_SLOTS,
  PRIMARY_MODEL_CREDENTIAL_SLOTS,
} from "../src/onboarding/constants";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { validateImportPaths } from "../src/onboarding/bridge";
import { createClientOnboardingBridge } from "../src/onboarding/client-bridge";

const SETUP_SOURCES = [
  "SettingsSetupPanel.tsx",
  "CoachSetupCard.tsx",
  "CoachAiPicker.tsx",
  "CoachSetupTimeline.tsx",
  "SetupCard.tsx",
  "SetupRow.tsx",
  "AiRow.tsx",
  "TrainingRow.tsx",
  "CredentialField.tsx",
  "IntervalsDisclosure.tsx",
] as const;

const BANNED_TRAINING_TERMS = [
  [84, 83, 83],
  [78, 80],
  [73, 70],
  [67, 84, 76],
  [65, 84, 76],
  [84, 83, 66],
].map((codes) => String.fromCharCode(...codes));

const PROVIDER_WORD_ALLOWLIST = [
  "{{providers}} providers · pay per use",
  "Sign in · pay per use, many models",
  "Created in the provider's console",
] as const;

describe("desktop onboarding wizard", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("pins the ratified provider catalogue", () => {
    expect(PRIMARY_MODEL_CREDENTIAL_SLOTS).toEqual([
      { id: "anthropic", label: "Anthropic API key", hint: "Recommended" },
      { id: "openrouter", label: "OpenRouter API key", hint: "Everything else" },
    ]);
    expect(ADVANCED_MODEL_CREDENTIAL_SLOTS.map(({ id }) => id)).toEqual([
      "openai",
      "google",
      "deepseek",
      "qwen",
      "minimax",
      "kimi",
      "zai",
    ]);
  });

  it("enforces absolute unique FIT, TCX, and GPX selections before dispatch", () => {
    expect(
      validateImportPaths(["/synthetic/a.FIT", "/synthetic/b.tcx", "/synthetic/c.GpX"]),
    ).toEqual(["/synthetic/a.FIT", "/synthetic/b.tcx", "/synthetic/c.GpX"]);
    expect(
      validateImportPaths([
        "C:\\synthetic\\a.FIT",
        "C:/synthetic/b.tcx",
        "\\\\server\\share\\c.gpx",
      ]),
    ).toEqual(["C:\\synthetic\\a.FIT", "C:/synthetic/b.tcx", "\\\\server\\share\\c.gpx"]);
    expect(() => validateImportPaths(["C:\\synthetic\\photos.fit\\ride"])).toThrow(TypeError);
    expect(() => validateImportPaths(["C:relative\\a.fit"])).toThrow(TypeError);
    expect(() => validateImportPaths(["relative.fit"])).toThrow(TypeError);
    expect(() => validateImportPaths(["/synthetic/a.zip"])).toThrow(TypeError);
    expect(() => validateImportPaths(["/synthetic/a.fit", "/synthetic/a.fit"])).toThrow();
    expect(() =>
      validateImportPaths(Array.from({ length: 257 }, (_, index) => `/synthetic/${index}.fit`)),
    ).toThrow();
    expect(() => validateImportPaths([`/synthetic/${"a".repeat(4_090)}.fit`])).toThrow();
  });

  it("asks the coach to import exactly the chosen ride files", async () => {
    vi.stubGlobal("window", { enduragentAuth: {} });
    const call = vi.fn(async () => ({ files: { imported: 1 } }));
    const client = { call } as unknown as DesktopCoachClient;
    const bridge = createClientOnboardingBridge(
      { getClient: async () => client } as DesktopCoachClientProvider,
      { signedIn: (pending) => pending },
    );
    const progress = vi.fn();
    await bridge.importFiles(["/synthetic/ride.fit"], progress);
    expect(call).toHaveBeenCalledExactlyOnceWith(
      "importFiles",
      { paths: ["/synthetic/ride.fit"] },
      { onNotificationEnvelope: progress },
    );
    await expect(bridge.importFiles(["relative.fit"], progress)).rejects.toThrow(TypeError);
    expect(call).toHaveBeenCalledOnce();
  });

  it("replaces a coach connection that dropped during an import", async () => {
    vi.stubGlobal("window", { enduragentAuth: {} });
    const dropped = {
      call: vi.fn(async () => {
        throw new CoachClientDisconnectedError(1006, "synthetic drop");
      }),
    } as unknown as DesktopCoachClient;
    const fresh = {
      call: vi.fn(async () => ({ files: { imported: 1 } })),
    } as unknown as DesktopCoachClient;
    const reconnect = vi.fn(async () => fresh);
    const bridge = createClientOnboardingBridge(
      { getClient: async () => dropped, reconnect } as unknown as DesktopCoachClientProvider,
      { signedIn: (pending) => pending },
    );
    await expect(bridge.importFiles(["/synthetic/ride.fit"], vi.fn())).rejects.toBeInstanceOf(
      CoachClientDisconnectedError,
    );
    expect(reconnect).not.toHaveBeenCalled();
    await expect(bridge.importFiles(["/synthetic/ride.fit"], vi.fn())).resolves.toMatchObject({
      files: { imported: 1 },
    });
    expect(reconnect).toHaveBeenCalledExactlyOnceWith(dropped);
  });

  it("pairs every transition utility with a reduced-motion escape", async () => {
    const sources = await Promise.all(
      SETUP_SOURCES.map((name) =>
        readFile(new URL(`../src/ui/onboarding/${name}`, import.meta.url), "utf8"),
      ),
    );
    for (const [index, source] of sources.entries()) {
      const transitions = source.match(/transition-(?!none)(?:\[[^\]]*\]|[a-z-]+)/gu) ?? [];
      const escapes = source.match(/motion-reduce:transition-none/gu) ?? [];
      expect({ file: SETUP_SOURCES[index], escapes: escapes.length }).toEqual({
        file: SETUP_SOURCES[index],
        escapes: transitions.length,
      });
    }
  });

  it("keeps athlete-facing setup copy free of internal vocabulary and trademarked terms", async () => {
    const copy = await readFile(new URL("../src/ui/onboarding/copy.ts", import.meta.url), "utf8");
    const start = copy.indexOf("export const SETUP_SETTINGS_HEADING");
    expect(start).toBeGreaterThan(0);
    const constants = copy.slice(start, copy.indexOf("export function setupLaneMessage"));
    const catalog = await loadCatalog("en");
    const prose = Array.from(constants.matchAll(/msg\("([^"\n]+)"/gu), ([, key]) => {
      let value: string | Catalog = catalog;
      for (const part of key.split(".")) {
        if (typeof value === "string") return "";
        value = value[part];
      }
      return typeof value === "string" ? value : "";
    }).join("\n");
    let scanned = prose;
    for (const allowed of PROVIDER_WORD_ALLOWLIST) scanned = scanned.split(allowed).join("");
    expect(scanned).not.toMatch(/\bproviders?\b/iu);
    expect(scanned).not.toMatch(/\blanes?\b/iu);
    expect(scanned).not.toMatch(/\bmodels?\b/iu);
    expect(scanned).not.toMatch(/account it thinks with/iu);
    for (const term of BANNED_TRAINING_TERMS) {
      expect(prose).not.toMatch(new RegExp(`\\b${term}\\b`, "u"));
    }
  });
});
