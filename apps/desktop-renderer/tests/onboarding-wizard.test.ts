import { loadCatalog, type Catalog } from "@enduragent/i18n/messages";
import { readFile } from "node:fs/promises";
import { describe, expect, it, vi } from "vitest";
import {
  ADVANCED_MODEL_CREDENTIAL_SLOTS,
  ONBOARDING_STEP_IDS,
  PRIMARY_MODEL_CREDENTIAL_SLOTS,
} from "../src/onboarding/constants";
import {
  createOnboardingBridge,
  validateImportPaths,
  type DesktopOnboardingAuth,
} from "../src/onboarding/bridge";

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
  it("pins the ratified steps and provider catalogue", () => {
    expect(ONBOARDING_STEP_IDS).toEqual(["coach-keys", "training-data", "ready"]);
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

  it("uses the authenticated client for exact import methods", async () => {
    const calls: Array<{ readonly method: string; readonly request: unknown }> = [];
    const client = {
      handshake: {},
      async call(
        method: string,
        request: unknown,
        options?: { onNotificationEnvelope?: (value: unknown) => void },
      ) {
        calls.push({ method, request });
        if (method === "importFiles") {
          options?.onNotificationEnvelope?.({
            jsonrpc: "2.0",
            method: "coach.operationProgress",
            params: {
              requestId: 1,
              requestMethod: "importFiles",
              event: { phase: "started", completed: 0, total: 1 },
            },
          });
          return {
            schemaVersion: 2,
            files: { total: 1, imported: 1, quarantined: 0 },
            changes: {
              rawFilesInserted: 1,
              sourceRecordsInserted: 1,
              sourceRecordsUpdated: 0,
              relinkedSourceRecords: 0,
            },
            publication: { scope: "activities-and-streams", status: "available" },
          };
        }
        throw new TypeError(`unexpected method ${method}`);
      },
      close: vi.fn(),
    };
    const auth = {
      getDaemonConnection: vi.fn(async () => ({
        url: "ws://127.0.0.1:45001/rpc" as const,
        rendererCapability: "s".repeat(43),
        generation: 1,
      })),
      credentialStatuses: vi.fn(async () => []),
      retryFailedCredentials: vi.fn(async () => [
        {
          slot: "anthropic" as const,
          state: "configured" as const,
          runtimeState: "active" as const,
        },
      ]),
      writeCredential: vi.fn(),
      chooseImportFiles: vi.fn(async () => []),
      onDroppedImportFiles: vi.fn(() => vi.fn()),
    } as unknown as DesktopOnboardingAuth;
    const connect = vi.fn(async () => client as never);
    const bridge = createOnboardingBridge(auth, connect);
    const progress = vi.fn();
    await bridge.importFiles(["/synthetic/ride.fit"], progress);
    expect(calls).toEqual([{ method: "importFiles", request: { paths: ["/synthetic/ride.fit"] } }]);
    expect(progress).toHaveBeenCalledTimes(1);
    expect(connect).toHaveBeenCalledWith({
      url: "ws://127.0.0.1:45001/rpc",
      token: "s".repeat(43),
    });
  });

  it("passes ChatGPT status and login through without connecting the daemon", async () => {
    const auth = {
      getDaemonConnection: vi.fn(),
      credentialStatuses: vi.fn(async () => []),
      retryFailedCredentials: vi.fn(async () => [
        {
          slot: "anthropic" as const,
          state: "configured" as const,
          runtimeState: "active" as const,
        },
      ]),
      writeCredential: vi.fn(),
      chatgptStatus: vi.fn(async () => ({ state: "configured" as const, runtimeReady: false })),
      chatgptLogin: vi.fn(async ({ operationId }: { operationId: string }) => ({
        status: "stored" as const,
        operationId,
      })),
      cancelChatgptLogin: vi.fn(async (operationId: string) => ({
        status: "not-active" as const,
        operationId,
      })),
      onChatgptLoginProgress: vi.fn(() => vi.fn()),
      chooseImportFiles: vi.fn(async () => []),
      onDroppedImportFiles: vi.fn(() => vi.fn()),
    } as unknown as DesktopOnboardingAuth;
    const connect = vi.fn();
    const bridge = createOnboardingBridge(auth, connect);
    const selection = {
      catalogRevision: 7,
      provider: "openai-codex" as const,
      model: "gpt-5.5",
      endpoint: { mode: "automatic" as const },
    };
    await expect(bridge.chatGptStatus()).resolves.toEqual({
      state: "configured",
      runtimeReady: false,
    });
    const login = { operationId: "synthetic-operation", selection };
    await expect(bridge.chatGptLogin(login)).resolves.toEqual({
      status: "stored",
      operationId: "synthetic-operation",
    });
    expect(auth.chatgptLogin).toHaveBeenCalledWith(login);
    await expect(bridge.retryFailedCredentials()).resolves.toEqual([
      { slot: "anthropic", state: "configured", runtimeState: "active" },
    ]);
    expect(connect).not.toHaveBeenCalled();
  });

  it("retries connection resolution after a transient connection failure", async () => {
    const connection = {
      url: "ws://127.0.0.1:45001/rpc" as const,
      rendererCapability: "s".repeat(43),
      generation: 1,
    };
    const getDaemonConnection = vi
      .fn<DesktopOnboardingAuth["getDaemonConnection"]>()
      .mockRejectedValueOnce(new TypeError())
      .mockResolvedValue(connection);
    const auth = {
      getDaemonConnection,
      credentialStatuses: vi.fn(async () => []),
      writeCredential: vi.fn(),
      chooseImportFiles: vi.fn(async () => []),
      onDroppedImportFiles: vi.fn(() => vi.fn()),
    } as unknown as DesktopOnboardingAuth;
    const client = {
      handshake: {},
      call: vi.fn(async () => ({
        schemaVersion: 2,
        files: { total: 1, imported: 1, quarantined: 0 },
        changes: {
          rawFilesInserted: 1,
          sourceRecordsInserted: 1,
          sourceRecordsUpdated: 0,
          relinkedSourceRecords: 0,
        },
        publication: { scope: "activities-and-streams", status: "available" },
      })),
      close: vi.fn(),
    };
    const connect = vi.fn(async () => client as never);
    const bridge = createOnboardingBridge(auth, connect);
    await expect(bridge.importFiles(["/synthetic/ride.fit"], vi.fn())).rejects.toBeInstanceOf(
      TypeError,
    );
    await expect(bridge.importFiles(["/synthetic/ride.fit"], vi.fn())).resolves.toMatchObject({
      files: { imported: 1 },
    });
    expect(getDaemonConnection).toHaveBeenCalledTimes(2);
    expect(connect).toHaveBeenCalledTimes(1);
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
    const start = copy.indexOf("export const SETUP_HEADING");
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
