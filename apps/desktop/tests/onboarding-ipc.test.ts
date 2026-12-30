import { initializeDesktopLanguage } from "../src/main/language.js";
import { homedir } from "node:os";
import type { IpcMainInvokeEvent } from "electron";
import { describe, expect, it, vi } from "vitest";
import type { RuntimeConfigSnapshot } from "@enduragent/coach-contract";
import { acceptModelCatalogSnapshot, type LocalModelCatalogSnapshot } from "@enduragent/core";
import { BUNDLED_MODEL_CATALOG } from "../../../packages/core/src/model-catalog-seed.js";
import {
  DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL,
  DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL,
  DESKTOP_CHATGPT_LOGIN_CHANNEL,
  DESKTOP_CHATGPT_LOGIN_PROGRESS_CHANNEL,
  DESKTOP_CHATGPT_STATUS_CHANNEL,
  DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL,
  DESKTOP_CLAUDE_CLI_STATUS_CHANNEL,
  DESKTOP_CREDENTIAL_RETRY_CHANNEL,
  DESKTOP_CREDENTIAL_DELETE_CHANNEL,
  DESKTOP_CREDENTIAL_RECOVERY_RETRY_CHANNEL,
  DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL,
  DESKTOP_CREDENTIAL_RESET_CHANNEL,
  DESKTOP_CREDENTIAL_STATUS_CHANNEL,
  DESKTOP_CREDENTIAL_WRITE_CHANNEL,
  DESKTOP_LLM_CONFIGURATION_CHANNEL,
  DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
  registerOnboardingIpc,
  runtimeConfigurationForCredential,
} from "../src/main/onboarding-ipc.js";
import { createDesktopRendererUrl } from "../src/main/renderer-navigation.js";
import type { ChatGptStatus } from "../src/main/chatgpt-auth.js";
import {
  runtimeConfigurationForExistingSelection,
  type OnboardingLlmSelection,
  type OnboardingLlmSelectionResult,
} from "../src/main/llm-selection.js";
import type {
  CredentialDeleteOptions,
  CredentialVault,
  CredentialWriteBehavior,
  CredentialWriteInput,
  StoredCredentialRead,
} from "../src/main/credential-vault.js";
import {
  OPENROUTER_CREDITS_PAGE_URL,
  OPENROUTER_KEYS_PAGE_URL,
  OPENROUTER_PRIVACY_SETTINGS_URL,
  revokeIntervalsAccess,
  type IntervalsRevokeResult,
  type OpenRouterSignInOptions,
} from "@enduragent/core";
import {
  DESKTOP_OPENROUTER_CODE_SIGN_IN_CHANNEL,
  DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL,
  DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL,
  DESKTOP_OPENROUTER_SIGN_IN_CANCEL_CHANNEL,
  DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
  DESKTOP_OPENROUTER_SIGN_IN_PROGRESS_CHANNEL,
  DESKTOP_OPENROUTER_SIGN_IN_REOPEN_CHANNEL,
  DESKTOP_OPENROUTER_USE_COPIED_CODE_CHANNEL,
  DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL,
} from "../src/main/constants.js";
import type { OpenRouterFreeConsentStore } from "../src/main/openrouter-free-route.js";

const OPENROUTER_KEY = `sk-or-v1-${"5".repeat(64)}`;
const OPENROUTER_CODE = "synthetic-code-0001";
const OPENROUTER_HEADLESS_URL = "https://openrouter.ai/auth?code_challenge=fixture";

const RENDERER_URL = createDesktopRendererUrl("A".repeat(43));
const CATALOG_REVISION = BUNDLED_MODEL_CATALOG.revision;
const ACCEPTED_CATALOG = acceptModelCatalogSnapshot(BUNDLED_MODEL_CATALOG);
if (ACCEPTED_CATALOG === undefined) throw new TypeError("bundled catalog is invalid");
const LOCAL_CATALOG = {
  ...ACCEPTED_CATALOG,
  origin: "bundled" as const,
  revision: CATALOG_REVISION,
};

type Handler = (event: IpcMainInvokeEvent, ...args: unknown[]) => unknown;
type OwnershipCheck = (
  value: string,
) => Promise<"unowned" | "matched" | "mismatch" | "unresolved" | "store-unavailable">;

function runtimeConfigSnapshot(
  provider: RuntimeConfigSnapshot["llm"]["provider"] = "anthropic",
  credentialConfigured = true,
): RuntimeConfigSnapshot {
  return {
    schemaVersion: 3,
    llm: {
      provider,
      model: "athlete-selected-model",
      credential_configured: credentialConfigured,
    },
    intervals: {
      athlete_id: "synthetic-athlete",
      credential_configured: true,
      managedByEnvironment: { athleteId: false },
    },
    session: {
      historyTokenBudgetRatio: 0.3,
      idleMinutes: 0,
      dailyResetHour: 4,
      resetArchiveRetentionDays: 0,
      timezone: "UTC",
      managedByEnvironment: {
        historyTokenBudgetRatio: false,
        idleMinutes: false,
        dailyResetHour: false,
        resetArchiveRetentionDays: false,
        timezone: false,
      },
    },
  };
}

function harness(
  checkIntervalsCredentialOwner: OwnershipCheck = vi.fn(async () => "unresolved" as const),
  chatGptActivationTimeoutMs?: number,
) {
  const handlers = new Map<string, Handler>();
  const ipcMain = {
    handle: vi.fn((channel: string, handler: Handler) => handlers.set(channel, handler)),
    removeHandler: vi.fn((channel: string) => handlers.delete(channel)),
  };
  const trace: string[] = [];
  const deletion: { stored: StoredCredentialRead } = {
    stored: { state: "readable", value: "intervals-oauth:fixture-disconnect-token" },
  };
  const vault: CredentialVault = {
    writeCredential: vi.fn(async (input, behavior) => ({
      slot: input.slot,
      status: "configured" as const,
      runtimeReady: behavior?.activate !== false,
    })),
    runExclusiveMutation: vi.fn(async (operation) =>
      operation({
        writeCredential: (input: CredentialWriteInput, behavior?: CredentialWriteBehavior) =>
          vault.writeCredential(input, behavior),
        credentialStatuses: () => vault.credentialStatuses(),
      }),
    ),
    applyLlmSelection: vi.fn(async () => ({
      status: "configured" as const,
      runtimeReady: true as const,
    })),
    credentialStatuses: vi.fn(async () => [
      {
        slot: "anthropic" as const,
        state: "configured" as const,
        runtimeState: "active" as const,
      },
    ]),
    deleteCredential: vi.fn(async (slot, options?: CredentialDeleteOptions) => {
      await options?.beforeRemove?.(deletion.stored);
      trace.push(`remove:${slot}`);
      return {
        slot,
        status: "deleted" as const,
        cleanupPending: false,
      };
    }),
    reapplyConfigured: vi.fn(async () => {}),
    retryFailed: vi.fn(async () => {}),
    forgetStorageStateAfterReset: vi.fn(async () => {}),
  };
  const dialog = {
    showOpenDialog: vi.fn(async () => ({
      canceled: false,
      filePaths: ["/synthetic/ride.fit", "/synthetic/ride.txt", "relative.tcx"],
    })),
  };
  const chatGptAuth = {
    hasStoredProfile: vi.fn(async () => true),
    status: vi.fn(async (): Promise<ChatGptStatus> => ({
      state: "configured",
      runtimeReady: true,
    })),
    login: vi.fn(
      async (
        operationId: string,
        _selection: unknown,
        _onProgress?: (phase: "waiting-for-browser" | "completing-sign-in") => void,
      ) => ({ status: "stored" as const, operationId }),
    ),
    cancelLogin: vi.fn((operationId: string) => ({
      status: "cancelling" as const,
      operationId,
    })),
    activate: vi.fn(
      async (
        _selection: OnboardingLlmSelection,
        _catalogSnapshot: (typeof LOCAL_CATALOG)["snapshot"],
        _signal?: AbortSignal,
      ): Promise<OnboardingLlmSelectionResult> => ({
        status: "configured",
        runtimeReady: true,
      }),
    ),
    deleteCredential: vi.fn(async () => ({
      status: "deleted" as const,
      cleanupPending: false as const,
    })),
  };
  const claudeCli = {
    status: vi.fn(async () => ({
      state: "ready" as const,
      email: "athlete@synthetic.test",
      plan: "Max",
      version: "2.9.0",
    })),
    recheck: vi.fn(async () => ({ state: "not-logged-in" as const })),
    invalidateProbeCache: vi.fn(),
    activate: vi.fn(async () => ({ status: "configured" as const, runtimeReady: true as const })),
  };
  const getRuntimeConfig = vi.fn(async () => runtimeConfigSnapshot());
  const modelCatalog = {
    current: vi.fn<() => LocalModelCatalogSnapshot>(() => LOCAL_CATALOG),
  };
  const applyExistingLlmSelection = vi.fn(
    async (
      _selection: OnboardingLlmSelection,
      _catalogSnapshot: (typeof LOCAL_CATALOG)["snapshot"],
      _signal?: AbortSignal,
    ) => false,
  );
  const credentialRecoveryStatus = vi.fn(async () => ({
    state: "locked" as const,
  }));
  const retryCredentialRecovery = vi.fn(async () => ({
    state: "ready" as const,
    unverifiedEnvelopes: 2,
  }));
  const resetAllCredentials = vi.fn(async () => ({
    status: "reset" as const,
    keyCleanupPending: false,
  }));
  const revokeIntervals = vi.fn(async (_credential: string): Promise<IntervalsRevokeResult> => {
    trace.push("revoke");
    return "revoked";
  });
  const openRouter = {
    ports: {
      openExternal: vi.fn(async (_url: string) => undefined),
      signIn: vi.fn(async (hooks: OpenRouterSignInOptions) => {
        hooks.onAuthorizeUrl?.("https://openrouter.ai/auth?state=fixture");
        hooks.onPhase?.("waiting-for-browser");
        hooks.onPhase?.("completing-sign-in");
        return OPENROUTER_KEY;
      }),
      startCodeSignIn: vi.fn(() => ({
        authorizeUrl: OPENROUTER_HEADLESS_URL,
        exchange: vi.fn(async (_text: string, _signal?: AbortSignal) => OPENROUTER_KEY),
      })),
      readCreditStatus: vi.fn(
        async (_key: string, _signal?: AbortSignal): Promise<"paid" | "never-paid" | "unknown"> =>
          "never-paid",
      ),
    },
    clipboard: { readText: vi.fn(async () => OPENROUTER_CODE), clear: vi.fn() },
    readStoredKey: vi.fn(async (): Promise<string | undefined> => OPENROUTER_KEY),
  };
  let freeConsent: Awaited<ReturnType<OpenRouterFreeConsentStore["load"]>> = null;
  const openRouterFreeRoute = {
    store: {
      load: async () => freeConsent,
      save: async (consent: NonNullable<typeof freeConsent>) => {
        freeConsent = consent;
        return true;
      },
      forget: async () => {
        freeConsent = null;
        return true;
      },
    } satisfies OpenRouterFreeConsentStore,
    applyRoute: vi.fn(async () => true),
  };
  const signIn = { waitsForReply: false };
  const progressSend = vi.fn();
  const trustedEvent = {
    sender: {
      isDestroyed: () => false,
      mainFrame: { url: RENDERER_URL },
      send: progressSend,
    },
  } as unknown as IpcMainInvokeEvent;
  const dispose = registerOnboardingIpc({
    ipcMain: ipcMain as never,
    dialog,
    window: {} as never,
    vault,
    chatGptAuth,
    claudeCli,
    getRuntimeConfig,
    modelCatalog,
    applyExistingLlmSelection,
    ...(chatGptActivationTimeoutMs === undefined ? {} : { chatGptActivationTimeoutMs }),
    isTrusted: (event) => event === trustedEvent,
    signInWaitsForReply: () => signIn.waitsForReply,
    checkIntervalsCredentialOwner,
    credentialRecoveryStatus,
    retryCredentialRecovery,
    findUnusableKeyFolder: async () => null,
    resetAllCredentials,
    revokeIntervalsAccess: (credential) => revokeIntervals(credential),
    openRouter,
    openRouterFreeRoute,
  });
  const invoke = (channel: string, event: IpcMainInvokeEvent, ...args: unknown[]) =>
    handlers.get(channel)!(event, ...args);
  return {
    handlers,
    ipcMain,
    vault,
    chatGptAuth,
    claudeCli,
    getRuntimeConfig,
    modelCatalog,
    applyExistingLlmSelection,
    dialog,
    signIn,
    checkIntervalsCredentialOwner,
    progressSend,
    credentialRecoveryStatus,
    retryCredentialRecovery,
    resetAllCredentials,
    revokeIntervals,
    deletion,
    trace,
    trustedEvent,
    openRouter,
    openRouterFreeRoute,
    dispose,
    invoke,
  };
}

await initializeDesktopLanguage();

describe("desktop onboarding IPC", () => {
  it("exposes trusted recovery, retry, and explicit reset operations", async () => {
    const subject = harness();

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ state: "locked" });
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_RECOVERY_RETRY_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ state: "ready", unverifiedEnvelopes: 2 });
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_RESET_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ status: "reset", keyCleanupPending: false });
    expect(subject.credentialRecoveryStatus).toHaveBeenCalledOnce();
    expect(subject.retryCredentialRecovery).toHaveBeenCalledOnce();
    expect(subject.resetAllCredentials).toHaveBeenCalledOnce();
  });

  it("refuses a pasted intervals.icu API key before any check or write", async () => {
    const subject = harness(vi.fn(async () => "matched" as const));

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "intervals-icu",
        value: "synthetic-pasted-key",
      }),
    ).resolves.toEqual({ slot: "intervals-icu", status: "refused", reason: "invalid-input" });
    expect(subject.checkIntervalsCredentialOwner).not.toHaveBeenCalled();
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it("refuses an intervals.icu credential for a different training account", async () => {
    const subject = harness(vi.fn(async () => "mismatch" as const));

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "intervals-icu",
        value: "intervals-oauth:synthetic",
      }),
    ).resolves.toEqual({
      slot: "intervals-icu",
      status: "refused",
      reason: "training-account-mismatch",
    });
    expect(subject.checkIntervalsCredentialOwner).toHaveBeenCalledWith("intervals-oauth:synthetic");
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it.each([
    ["the same training account", "matched"],
    ["a readable ownerless store", "unowned"],
    ["an unresolved identity", "unresolved"],
    ["an unavailable store", "store-unavailable"],
  ] as const)("saves an intervals.icu credential for %s", async (_case, outcome) => {
    const subject = harness(vi.fn(async () => outcome));

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "intervals-icu",
        value: "intervals-oauth:synthetic",
      }),
    ).resolves.toEqual({
      slot: "intervals-icu",
      status: "configured",
      runtimeReady: true,
    });
    expect(subject.vault.writeCredential).toHaveBeenCalledOnce();
  });

  it("saves an intervals.icu credential when the convenience check fails", async () => {
    const subject = harness(
      vi.fn(async () => {
        throw new Error("check unavailable");
      }),
    );

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "intervals-icu",
        value: "intervals-oauth:synthetic",
      }),
    ).resolves.toMatchObject({ status: "configured" });
    expect(subject.vault.writeCredential).toHaveBeenCalledOnce();
  });

  it("maps each credential slot to the landed runtime request", () => {
    expect(runtimeConfigurationForCredential("anthropic", "synthetic")).toEqual({
      llm: { provider: "anthropic", api_key: "synthetic" },
    });
    expect(runtimeConfigurationForCredential("openrouter", "synthetic")).toEqual({
      llm: {
        provider: "openrouter",
        api_key: "synthetic",
      },
    });
    expect(runtimeConfigurationForCredential("intervals-icu", "synthetic")).toEqual({
      intervals: { api_key: "synthetic" },
    });
    expect(
      runtimeConfigurationForCredential("openrouter", "synthetic", {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "athlete-model",
        endpoint: { mode: "automatic" },
      }),
    ).toEqual({
      llm: {
        provider: "openrouter",
        model: "athlete-model",
        api_key: "synthetic",
      },
    });
    expect(
      runtimeConfigurationForCredential("openrouter", "synthetic", {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "athlete-model",
        endpoint: { mode: "default" },
      }),
    ).toEqual({
      llm: {
        provider: "openrouter",
        model: "athlete-model",
        api_key: "synthetic",
        base_url: null,
      },
    });
    expect(
      runtimeConfigurationForCredential("openrouter", "synthetic", {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "athlete-model",
        endpoint: { mode: "custom", value: "https://models.example.invalid/v1" },
      }),
    ).toEqual({
      llm: {
        provider: "openrouter",
        model: "athlete-model",
        api_key: "synthetic",
        base_url: "https://models.example.invalid/v1",
      },
    });
    expect(() =>
      runtimeConfigurationForCredential("anthropic", "synthetic", {
        catalogRevision: CATALOG_REVISION,
        provider: "anthropic",
        model: "athlete-model",
        endpoint: { mode: "default" },
      }),
    ).toThrow(TypeError);
    expect(
      runtimeConfigurationForExistingSelection({
        catalogRevision: CATALOG_REVISION,
        provider: "openai-codex",
        model: "athlete-chat-model",
        endpoint: { mode: "automatic" },
      }),
    ).toEqual({
      llm: { model: "athlete-chat-model" },
    });
    expect(
      runtimeConfigurationForExistingSelection({
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "athlete-model",
        endpoint: { mode: "default" },
      }),
    ).toEqual({
      llm: { model: "athlete-model", base_url: null },
    });
  });

  it("registers only semantic onboarding channels and returns metadata", async () => {
    const subject = harness();
    expect([...subject.handlers.keys()].sort()).toEqual(
      [
        DESKTOP_CREDENTIAL_STATUS_CHANNEL,
        DESKTOP_CREDENTIAL_RETRY_CHANNEL,
        DESKTOP_CREDENTIAL_WRITE_CHANNEL,
        DESKTOP_CREDENTIAL_DELETE_CHANNEL,
        DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL,
        DESKTOP_CREDENTIAL_RECOVERY_RETRY_CHANNEL,
        DESKTOP_CREDENTIAL_RESET_CHANNEL,
        DESKTOP_LLM_CONFIGURATION_CHANNEL,
        DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
        DESKTOP_CHATGPT_STATUS_CHANNEL,
        DESKTOP_CHATGPT_LOGIN_CHANNEL,
        DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL,
        DESKTOP_CLAUDE_CLI_STATUS_CHANNEL,
        DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL,
        DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL,
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        DESKTOP_OPENROUTER_SIGN_IN_CANCEL_CHANNEL,
        DESKTOP_OPENROUTER_SIGN_IN_REOPEN_CHANNEL,
        DESKTOP_OPENROUTER_CODE_SIGN_IN_CHANNEL,
        DESKTOP_OPENROUTER_USE_COPIED_CODE_CHANNEL,
        DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL,
        DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL,
        DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL,
      ].sort(),
    );
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual([{ slot: "anthropic", state: "configured", runtimeState: "active" }]);
    expect(subject.vault.reapplyConfigured).not.toHaveBeenCalled();
    expect(
      JSON.stringify(await subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent)),
    ).not.toContain("value");
  });

  it("reads credential metadata without waiting for credential replay", async () => {
    const subject = harness();
    vi.mocked(subject.vault.reapplyConfigured).mockImplementation(
      () => new Promise<void>(() => {}),
    );

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual([{ slot: "anthropic", state: "configured", runtimeState: "active" }]);
    expect(subject.vault.credentialStatuses).toHaveBeenCalledOnce();
    expect(subject.vault.reapplyConfigured).not.toHaveBeenCalled();
  });

  it.each([
    ["reading the saved keys", DESKTOP_CREDENTIAL_STATUS_CHANNEL],
    ["Retry", DESKTOP_CREDENTIAL_RETRY_CHANNEL],
  ])("reports an intervals.icu sign-in that waits for a reply after %s", async (_case, channel) => {
    const subject = harness();
    const failed = { state: "configured", runtimeState: "failed" } as const;
    vi.mocked(subject.vault.credentialStatuses).mockResolvedValue([
      { slot: "anthropic", ...failed },
      { slot: "intervals-icu", ...failed },
    ]);

    await expect(subject.invoke(channel, subject.trustedEvent)).resolves.toEqual([
      { slot: "anthropic", ...failed },
      { slot: "intervals-icu", ...failed },
    ]);

    subject.signIn.waitsForReply = true;
    await expect(subject.invoke(channel, subject.trustedEvent)).resolves.toEqual([
      { slot: "anthropic", ...failed },
      { slot: "intervals-icu", state: "configured", runtimeState: "waiting" },
    ]);
  });

  it("reports a removed or working intervals.icu sign-in as it is while a reply runs", async () => {
    const subject = harness();
    subject.signIn.waitsForReply = true;
    for (const status of [
      { slot: "intervals-icu", state: "missing", runtimeState: null },
      { slot: "intervals-icu", state: "configured", runtimeState: "active" },
    ] as const) {
      vi.mocked(subject.vault.credentialStatuses).mockResolvedValue([status]);
      await expect(
        subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent),
      ).resolves.toEqual([status]);
    }
  });

  it("routes strict redacted credential deletion and refuses externally managed runtime state", async () => {
    const subject = harness();

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "anthropic",
      }),
    ).resolves.toEqual({
      credential: "anthropic",
      status: "deleted",
      cleanupPending: false,
    });
    expect(subject.vault.deleteCredential).toHaveBeenCalledWith("anthropic");

    vi.mocked(subject.vault.credentialStatuses).mockResolvedValueOnce([
      { slot: "anthropic", state: "missing", runtimeState: null },
    ]);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "anthropic",
      }),
    ).resolves.toEqual({
      credential: "anthropic",
      status: "refused",
      reason: "managed-by-environment",
    });

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "openai-codex",
      }),
    ).resolves.toEqual({
      credential: "openai-codex",
      status: "deleted",
      cleanupPending: false,
    });
    expect(subject.chatGptAuth.deleteCredential).toHaveBeenCalledOnce();
  });

  it("deletes a locally stored Intervals.icu credential through the existing channel", async () => {
    const subject = harness();
    vi.mocked(subject.vault.credentialStatuses).mockResolvedValueOnce([
      { slot: "intervals-icu", state: "configured", runtimeState: "active" },
    ]);

    const result = await subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
      credential: "intervals-icu",
    });

    expect(result).toEqual({
      credential: "intervals-icu",
      status: "deleted",
      cleanupPending: false,
      revoke: "revoked",
    });
    expect(Object.keys(result as object)).toEqual([
      "credential",
      "status",
      "cleanupPending",
      "revoke",
    ]);
    expect(JSON.stringify(result)).not.toContain("fixture-disconnect-token");
    expect(subject.revokeIntervals).toHaveBeenCalledExactlyOnceWith(
      "intervals-oauth:fixture-disconnect-token",
    );
    expect(subject.trace).toEqual(["revoke", "remove:intervals-icu"]);
    expect(subject.vault.deleteCredential).toHaveBeenCalledWith("intervals-icu", {
      beforeRemove: expect.any(Function),
    });
    expect(subject.getRuntimeConfig).not.toHaveBeenCalled();
  });

  it.each([
    [
      "already-invalid",
      async (): Promise<IntervalsRevokeResult> => "already-invalid",
      "already-invalid",
    ],
    ["failed", async (): Promise<IntervalsRevokeResult> => "failed", "failed"],
    [
      "a thrown revoke",
      async (): Promise<IntervalsRevokeResult> => {
        throw new TypeError("offline");
      },
      "failed",
    ],
  ] as const)("still deletes locally after %s", async (_label, revoke, expected) => {
    const subject = harness();
    subject.revokeIntervals.mockImplementationOnce(revoke);

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "intervals-icu",
      }),
    ).resolves.toEqual({
      credential: "intervals-icu",
      status: "deleted",
      cleanupPending: false,
      revoke: expected,
    });
    expect(subject.trace).toEqual(["remove:intervals-icu"]);
  });

  it("reports a legacy API key as not signed in without calling intervals.icu", async () => {
    const subject = harness();
    const network = vi.fn(async () => new Response(null, { status: 204 }));
    subject.deletion.stored = { state: "readable", value: "fixture-api-key" };
    subject.revokeIntervals.mockImplementationOnce((credential) =>
      revokeIntervalsAccess({ credential, fetch: network }),
    );

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "intervals-icu",
      }),
    ).resolves.toEqual({
      credential: "intervals-icu",
      status: "deleted",
      cleanupPending: false,
      revoke: "not-signed-in",
    });
    expect(network).not.toHaveBeenCalled();
  });

  it("reports an unreadable Intervals.icu slot as a failed revoke and still deletes", async () => {
    const subject = harness();
    subject.deletion.stored = { state: "unreadable" };

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "intervals-icu",
      }),
    ).resolves.toEqual({
      credential: "intervals-icu",
      status: "deleted",
      cleanupPending: false,
      revoke: "failed",
    });
    expect(subject.revokeIntervals).not.toHaveBeenCalled();
    expect(subject.trace).toEqual(["remove:intervals-icu"]);
  });

  it("keeps Intervals.icu refusals unchanged and never revokes for them", async () => {
    const subject = harness();
    vi.mocked(subject.vault.credentialStatuses).mockResolvedValueOnce([
      { slot: "intervals-icu", state: "missing", runtimeState: null },
    ]);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
        credential: "intervals-icu",
      }),
    ).resolves.toEqual({
      credential: "intervals-icu",
      status: "refused",
      reason: "managed-by-environment",
    });
    expect(subject.vault.deleteCredential).not.toHaveBeenCalled();

    vi.mocked(subject.vault.deleteCredential).mockResolvedValueOnce({
      slot: "intervals-icu",
      status: "refused",
      reason: "managed-by-environment",
    });
    const refused = await subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
      credential: "intervals-icu",
    });
    expect(refused).toEqual({
      credential: "intervals-icu",
      status: "refused",
      reason: "managed-by-environment",
    });
    expect(Object.keys(refused as object)).toEqual(["credential", "status", "reason"]);
    expect(subject.revokeIntervals).not.toHaveBeenCalled();
  });

  it("never revokes when deleting another credential", async () => {
    const subject = harness();

    const result = await subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
      credential: "anthropic",
    });

    expect(Object.keys(result as object)).toEqual(["credential", "status", "cleanupPending"]);
    expect(subject.vault.deleteCredential).toHaveBeenCalledExactlyOnceWith("anthropic");
    expect(subject.revokeIntervals).not.toHaveBeenCalled();
  });

  it("projects Keychain deletion refusal without exposing private storage details", async () => {
    const subject = harness();
    vi.mocked(subject.vault.deleteCredential).mockResolvedValueOnce({
      slot: "anthropic",
      status: "refused",
      reason: "encryption-unavailable",
    });

    const result = await subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
      credential: "anthropic",
    });

    expect(result).toEqual({
      credential: "anthropic",
      status: "refused",
      reason: "encryption-unavailable",
    });
    expect(Object.keys(result as object)).toEqual(["credential", "status", "reason"]);
  });

  it("projects credential deletion uncertainty as its exact slot envelope", async () => {
    const subject = harness();
    vi.mocked(subject.vault.deleteCredential).mockResolvedValueOnce({
      slot: "anthropic",
      status: "uncertain",
      reason: "storage-uncertain",
    });

    const result = await subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, subject.trustedEvent, {
      credential: "anthropic",
    });

    expect(result).toEqual({
      slot: "anthropic",
      status: "uncertain",
      reason: "storage-uncertain",
    });
    expect(Object.keys(result as object)).toEqual(["slot", "status", "reason"]);
  });

  it("rejects untrusted, widened, and unknown credential deletion inputs", async () => {
    const subject = harness();
    for (const [event, input] of [
      [{} as IpcMainInvokeEvent, { credential: "anthropic" }],
      [subject.trustedEvent, { credential: "unknown" }],
      [subject.trustedEvent, { credential: "anthropic", extra: true }],
    ] as const) {
      await expect(
        subject.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, event, input),
      ).rejects.toBeInstanceOf(TypeError);
    }
    expect(subject.vault.deleteCredential).not.toHaveBeenCalled();
  });

  it("fails closed to re-entry metadata when stored status cannot be read", async () => {
    const subject = harness();
    vi.mocked(subject.vault.credentialStatuses).mockRejectedValueOnce(
      new Error("private storage detail"),
    );

    const statuses = await subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent);

    expect(statuses).toHaveLength(11);
    expect(statuses).toContainEqual({
      slot: "anthropic",
      state: "re-prompt",
      runtimeState: null,
    });
    expect(JSON.stringify(statuses)).not.toContain("private storage detail");
    expect(subject.vault.reapplyConfigured).not.toHaveBeenCalled();
  });

  it("retries only failed credentials through the explicit vault path", async () => {
    const subject = harness();
    vi.mocked(subject.vault.credentialStatuses).mockResolvedValueOnce([
      { slot: "anthropic", state: "configured", runtimeState: "active" },
    ]);

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_RETRY_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual([{ slot: "anthropic", state: "configured", runtimeState: "active" }]);
    expect(subject.vault.retryFailed).toHaveBeenCalledOnce();
    expect(subject.vault.reapplyConfigured).not.toHaveBeenCalled();
  });

  it("returns only the ordered public catalogue and minimized active selection", async () => {
    const subject = harness();

    const result = (await subject.invoke(
      DESKTOP_LLM_CONFIGURATION_CHANNEL,
      subject.trustedEvent,
    )) as {
      readonly schemaVersion: number;
      readonly catalogRevision: number;
      readonly providers: readonly Record<string, unknown>[];
      readonly active: Record<string, unknown>;
    };

    expect(result.schemaVersion).toBe(1);
    expect(result.catalogRevision).toBe(CATALOG_REVISION);
    expect(result.providers.map((provider) => provider.provider)).toEqual([
      "anthropic",
      "openai",
      "google",
      "openai-codex",
      "claude-cli",
      "deepseek",
      "qwen",
      "minimax",
      "kimi",
      "zai",
      "openrouter",
    ]);
    expect(result.providers.map((provider) => provider.provider)).not.toContain("codex-agent");
    expect(result.active).toEqual({
      provider: "anthropic",
      model: "athlete-selected-model",
      kind: "custom",
    });
    expect(Object.keys(result.active).sort()).toEqual(["kind", "model", "provider"]);
    expect(JSON.stringify(result)).not.toMatch(/credential|api[_-]?key|path|error/i);
    await expect(
      subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, {} as IpcMainInvokeEvent),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent, null),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("keeps a keyless subscription lane as the minimized active selection", async () => {
    const subject = harness();
    subject.getRuntimeConfig.mockResolvedValueOnce({
      schemaVersion: 3,
      llm: {
        provider: "claude-cli",
        model: "athlete-selected-model",
        credential_configured: true,
      },
      intervals: {
        athlete_id: "synthetic-athlete",
        credential_configured: true,
        managedByEnvironment: { athleteId: false },
      },
      session: {
        historyTokenBudgetRatio: 0.3,
        idleMinutes: 0,
        dailyResetHour: 4,
        resetArchiveRetentionDays: 0,
        timezone: "UTC",
        managedByEnvironment: {
          historyTokenBudgetRatio: false,
          idleMinutes: false,
          dailyResetHour: false,
          resetArchiveRetentionDays: false,
          timezone: false,
        },
      },
    });

    const result = (await subject.invoke(
      DESKTOP_LLM_CONFIGURATION_CHANNEL,
      subject.trustedEvent,
    )) as { readonly active: Record<string, unknown> };

    expect(result.active).toEqual({
      provider: "claude-cli",
      model: "athlete-selected-model",
      kind: "custom",
    });
    expect(Object.keys(result.active).sort()).toEqual(["kind", "model", "provider"]);
    expect(JSON.stringify(result)).not.toMatch(/credential|api[_-]?key|path|error/i);
  });

  it("says a saved model the list dropped is retired and names its listed replacement", async () => {
    const subject = harness();
    const snapshot = runtimeConfigSnapshot();
    subject.getRuntimeConfig.mockResolvedValueOnce({
      ...snapshot,
      llm: { ...snapshot.llm, model: "claude-opus-5" },
    });

    const result = (await subject.invoke(
      DESKTOP_LLM_CONFIGURATION_CHANNEL,
      subject.trustedEvent,
    )) as { readonly active: Record<string, unknown> };

    expect(result.active).toEqual({
      provider: "anthropic",
      model: "claude-opus-5",
      kind: "retired",
      replacedBy: "claude-opus-5-6",
    });
  });

  it("fails the read instead of reporting no saved AI when snapshotting fails", async () => {
    const subject = harness();
    subject.getRuntimeConfig.mockRejectedValueOnce(new Error("private daemon path and token"));

    const read = subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);

    await expect(read).rejects.toThrow(TypeError);
    await expect(read).rejects.not.toThrow("private daemon path and token");
  });

  it("reads a newer accepted local snapshot without a renderer-triggered refresh", async () => {
    const subject = harness();
    const updatedSnapshot = structuredClone(BUNDLED_MODEL_CATALOG);
    updatedSnapshot.revision = 2;
    updatedSnapshot.providers = updatedSnapshot.providers.map((provider) => ({
      ...provider,
      order: updatedSnapshot.providers.length - provider.order,
    }));
    const openai = updatedSnapshot.providers.find((provider) => provider.providerId === "openai");
    if (openai === undefined) throw new TypeError("OpenAI provider missing");
    openai.models.push({
      modelId: "new-local-model",
      label: "New Local Model",
      order: 40,
      compatibilityProfile: "openai-ai-sdk-v1",
      contextWindow: { kind: "unknown" },
      imageInput: "unknown",
      pricing: { kind: "unknown" },
    });
    const accepted = acceptModelCatalogSnapshot(updatedSnapshot);
    if (accepted === undefined) throw new TypeError("updated catalog is invalid");
    subject.modelCatalog.current.mockReturnValue({
      ...accepted,
      origin: "installation",
      revision: 2,
    });

    const result = (await subject.invoke(
      DESKTOP_LLM_CONFIGURATION_CHANNEL,
      subject.trustedEvent,
    )) as {
      readonly catalogRevision: number;
      readonly providers: readonly {
        readonly provider: string;
        readonly models: readonly { readonly value: string }[];
      }[];
    };

    expect(result.catalogRevision).toBe(2);
    expect(result.providers[0]?.provider).toBe("openrouter");
    expect(
      result.providers
        .find((provider) => provider.provider === "openai")
        ?.models.map((model) => model.value),
    ).toContain("new-local-model");
  });

  it("accepts every catalog revision it served and applies the newest catalog", async () => {
    const subject = harness();
    const catalogAt = (revision: number) => {
      const snapshot = structuredClone(BUNDLED_MODEL_CATALOG);
      snapshot.revision = revision;
      const accepted = acceptModelCatalogSnapshot(snapshot);
      if (accepted === undefined) throw new TypeError("catalog is invalid");
      return { ...accepted, origin: "installation" as const, revision };
    };
    const serve = async (revision: number) => {
      subject.modelCatalog.current.mockReturnValue(catalogAt(revision));
      await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    };
    const first = CATALOG_REVISION;
    await serve(first);
    await serve(first + 1);
    await serve(first + 2);
    subject.modelCatalog.current.mockReturnValue(catalogAt(first + 3));
    subject.applyExistingLlmSelection.mockResolvedValue(true);

    for (const revision of [first, first + 1, first + 2]) {
      await expect(
        subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, {
          catalogRevision: revision,
          provider: "anthropic",
          model: "athlete-selected-model",
          endpoint: { mode: "automatic" },
        }),
      ).resolves.toEqual({ status: "configured", runtimeReady: true });
    }
    expect(
      subject.applyExistingLlmSelection.mock.calls.map(([, snapshot]) => snapshot.revision),
    ).toEqual([first + 3, first + 3, first + 3]);
  });

  it("returns a stale draft when the newest catalog no longer offers the provider", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    subject.modelCatalog.current.mockReturnValue({
      ...LOCAL_CATALOG,
      effective: {
        ...LOCAL_CATALOG.effective,
        providers: LOCAL_CATALOG.effective.providers.filter(
          (provider) => provider.provider !== "anthropic",
        ),
      },
    });
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "anthropic" as const,
      model: "athlete-selected-model",
      endpoint: { mode: "automatic" as const },
    };

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "stale-draft", reason: "catalog-unavailable", selection });
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "anthropic",
        value: "synthetic",
        selection,
      }),
    ).resolves.toEqual({
      slot: "anthropic",
      status: "stale-draft",
      reason: "catalog-unavailable",
      selection,
    });
    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it("returns a stale draft when the newest catalog drops the catalog model a draft names", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const next = structuredClone(BUNDLED_MODEL_CATALOG);
    next.revision = CATALOG_REVISION + 1;
    const dropped = new Map([
      ["anthropic", "claude-opus-5-6"],
      ["openai-codex", "gpt-6.2-sol"],
      ["openrouter", "openai/gpt-6.2-sol"],
    ]);
    for (const provider of next.providers) {
      provider.models = provider.models.filter(
        (model) => dropped.get(provider.providerId) !== model.modelId,
      );
    }
    const accepted = acceptModelCatalogSnapshot(next);
    if (accepted === undefined) throw new TypeError("catalog is invalid");
    subject.modelCatalog.current.mockReturnValue({
      ...accepted,
      origin: "installation",
      revision: next.revision,
    });
    subject.applyExistingLlmSelection.mockResolvedValue(true);
    const selection = (provider: string, model: string) => ({
      catalogRevision: CATALOG_REVISION,
      provider,
      model,
      endpoint: { mode: provider === "openrouter" ? "default" : "automatic" },
    });
    const stale = { status: "stale-draft", reason: "catalog-unavailable" };

    expect({
      apply: await subject.invoke(
        DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
        subject.trustedEvent,
        selection("anthropic", "claude-opus-5-6"),
      ),
      keyWrite: await subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "anthropic",
        value: "synthetic",
        selection: selection("anthropic", "claude-opus-5-6"),
      }),
      chatGptLogin: await subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent, {
        operationId: "login-dropped",
        selection: selection("openai-codex", "gpt-6.2-sol"),
      }),
      chatGptActivation: await subject.invoke(
        DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
        subject.trustedEvent,
        selection("openai-codex", "gpt-6.2-sol"),
      ),
      openRouterSignIn: await subject.invoke(
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        subject.trustedEvent,
        { operationId: "or-dropped", selection: selection("openrouter", "openai/gpt-6.2-sol") },
      ),
    }).toEqual({
      apply: { ...stale, selection: selection("anthropic", "claude-opus-5-6") },
      keyWrite: {
        ...stale,
        slot: "anthropic",
        selection: selection("anthropic", "claude-opus-5-6"),
      },
      chatGptLogin: {
        ...stale,
        operationId: "login-dropped",
        selection: selection("openai-codex", "gpt-6.2-sol"),
      },
      chatGptActivation: { ...stale, selection: selection("openai-codex", "gpt-6.2-sol") },
      openRouterSignIn: { status: "refused", operationId: "or-dropped", reason: "invalid-input" },
    });
    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.login).not.toHaveBeenCalled();
    expect(subject.openRouter.ports.signIn).not.toHaveBeenCalled();

    for (const model of ["claude-sonnet-5-5", "athlete-selected-model"]) {
      await expect(
        subject.invoke(
          DESKTOP_LLM_SELECTION_APPLY_CHANNEL,
          subject.trustedEvent,
          selection("anthropic", model),
        ),
      ).resolves.toEqual({ status: "configured", runtimeReady: true });
    }
    expect(
      subject.applyExistingLlmSelection.mock.calls.map(([applied, snapshot]) => [
        applied.model,
        snapshot.revision,
      ]),
    ).toEqual([
      ["claude-sonnet-5-5", CATALOG_REVISION + 1],
      ["athlete-selected-model", CATALOG_REVISION + 1],
    ]);
  });

  it("returns a recoverable stale draft when its revision was not pinned", async () => {
    const subject = harness();
    const selection = {
      catalogRevision: 999,
      provider: "anthropic" as const,
      model: "athlete-selected-model",
      endpoint: { mode: "automatic" as const },
    };

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({
      status: "stale-draft",
      reason: "catalog-unavailable",
      selection,
    });
    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
    expect(subject.vault.applyLlmSelection).not.toHaveBeenCalled();
  });

  it("returns the normalized selection when a credential draft revision was not pinned", async () => {
    const subject = harness();
    const selection = {
      catalogRevision: 999,
      provider: "openrouter",
      model: "  athlete-selected-model  ",
      endpoint: { mode: "custom", value: "  https://models.example.invalid/v1  " },
    };

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "openrouter",
        value: "synthetic",
        selection,
      }),
    ).resolves.toEqual({
      slot: "openrouter",
      status: "stale-draft",
      reason: "catalog-unavailable",
      selection: {
        catalogRevision: 999,
        provider: "openrouter",
        model: "athlete-selected-model",
        endpoint: { mode: "custom", value: "https://models.example.invalid/v1" },
      },
    });
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it("dispatches strict model selection to a stored key or stored ChatGPT profile", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const apiSelection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openrouter",
      model: "  athlete-model  ",
      endpoint: { mode: "custom", value: "  https://models.example.invalid/v1  " },
    };
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, apiSelection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });
    expect(subject.vault.applyLlmSelection).toHaveBeenCalledWith(
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "athlete-model",
        endpoint: { mode: "custom", value: "https://models.example.invalid/v1" },
      },
      LOCAL_CATALOG.snapshot,
    );

    const chatGpt = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex",
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" },
    };
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, chatGpt),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });
    expect(subject.chatGptAuth.activate).toHaveBeenCalledWith(
      chatGpt,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
  });

  it("preserves an active API credential without requiring a Desktop-owned credential", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "anthropic" as const,
      model: "athlete-selected-model",
      endpoint: { mode: "automatic" as const },
    };
    subject.applyExistingLlmSelection.mockResolvedValueOnce(true);

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });

    expect(subject.applyExistingLlmSelection).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
    );
    expect(subject.vault.applyLlmSelection).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("bounds a stalled custom ChatGPT profile activation with the shared deadline", async () => {
    const subject = harness(
      vi.fn(async () => "unresolved" as const),
      5,
    );
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    let activationSignal: AbortSignal | undefined;
    subject.getRuntimeConfig.mockResolvedValueOnce(runtimeConfigSnapshot("openai-codex"));
    subject.chatGptAuth.hasStoredProfile.mockResolvedValueOnce(false);
    subject.applyExistingLlmSelection.mockImplementationOnce(
      async (_selection, _catalogSnapshot, signal) => {
        activationSignal = signal;
        return await new Promise<boolean>(() => {});
      },
    );

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });

    expect(activationSignal?.aborted).toBe(true);
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("preserves an active custom ChatGPT profile without requiring a Desktop profile", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    subject.getRuntimeConfig.mockResolvedValueOnce(runtimeConfigSnapshot("openai-codex"));
    subject.chatGptAuth.hasStoredProfile.mockResolvedValueOnce(false);
    subject.applyExistingLlmSelection.mockResolvedValueOnce(true);

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });

    expect(subject.applyExistingLlmSelection).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
    expect(subject.vault.applyLlmSelection).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("preserves an active custom ChatGPT profile when the Desktop default also exists", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    subject.getRuntimeConfig.mockResolvedValueOnce(runtimeConfigSnapshot("openai-codex"));
    subject.chatGptAuth.hasStoredProfile.mockResolvedValueOnce(true);
    subject.applyExistingLlmSelection.mockResolvedValueOnce(true);

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });

    expect(subject.applyExistingLlmSelection).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
    expect(subject.chatGptAuth.hasStoredProfile).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("activates the stored default when the selected custom ChatGPT profile is unusable", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    subject.getRuntimeConfig.mockResolvedValueOnce(runtimeConfigSnapshot("openai-codex", false));
    subject.chatGptAuth.hasStoredProfile.mockResolvedValueOnce(true);
    subject.applyExistingLlmSelection.mockResolvedValueOnce(true);

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });

    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.hasStoredProfile).toHaveBeenCalledOnce();
    expect(subject.chatGptAuth.activate).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
  });

  it("does not replace a custom ChatGPT profile when its runtime preflight fails", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    subject.getRuntimeConfig.mockRejectedValueOnce(new Error("private runtime failure"));

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });

    expect(subject.applyExistingLlmSelection).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.hasStoredProfile).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("routes an inactive stored ChatGPT profile through bounded activation", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openai-codex" as const,
      model: "gpt-5.4-mini",
      endpoint: { mode: "automatic" as const },
    };
    subject.getRuntimeConfig.mockResolvedValueOnce(runtimeConfigSnapshot("openai-codex"));
    subject.applyExistingLlmSelection.mockResolvedValueOnce(false);
    subject.chatGptAuth.activate.mockResolvedValueOnce({
      status: "refused",
      reason: "runtime-unavailable",
    });

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });

    expect(subject.chatGptAuth.hasStoredProfile).toHaveBeenCalledOnce();
    expect(subject.chatGptAuth.activate).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
    expect(subject.applyExistingLlmSelection).toHaveBeenCalledWith(
      selection,
      LOCAL_CATALOG.snapshot,
      expect.any(AbortSignal),
    );
  });

  it("fails an active-provider apply closed without falling back to another credential", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    subject.applyExistingLlmSelection.mockRejectedValueOnce(new Error("private runtime failure"));

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, {
        catalogRevision: CATALOG_REVISION,
        provider: "anthropic",
        model: "athlete-selected-model",
        endpoint: { mode: "automatic" },
      }),
    ).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });

    expect(subject.vault.applyLlmSelection).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.activate).not.toHaveBeenCalled();
  });

  it("returns fixed selection refusals and rejects unsafe endpoint shapes", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    vi.mocked(subject.vault.applyLlmSelection)
      .mockResolvedValueOnce({ status: "refused", reason: "credential-required" })
      .mockRejectedValueOnce(new Error("private runtime failure"));
    const automatic = {
      catalogRevision: CATALOG_REVISION,
      provider: "anthropic",
      model: "model",
      endpoint: { mode: "automatic" },
    };
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, automatic),
    ).resolves.toEqual({ status: "refused", reason: "credential-required" });
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, automatic),
    ).resolves.toEqual({ status: "refused", reason: "runtime-unavailable" });

    for (const selection of [
      {
        catalogRevision: CATALOG_REVISION,
        provider: "anthropic",
        model: "model",
        endpoint: { mode: "default" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "model",
        endpoint: { mode: "custom", value: "http://models.example.invalid/v1" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "model",
        endpoint: { mode: "custom", value: "https://user:secret@example.invalid/v1" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "model",
        endpoint: { mode: "custom", value: "https://example.invalid/v1?secret=value" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "model",
        endpoint: { mode: "custom", value: "https://example.invalid/v1?" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "bad\u007fmodel",
        endpoint: { mode: "automatic" },
      },
      {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "\nmodel",
        endpoint: { mode: "automatic" },
      },
    ]) {
      await expect(
        subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
      ).resolves.toEqual({ status: "refused", reason: "invalid-input" });
    }
    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, {
        catalogRevision: CATALOG_REVISION,
        provider: "openrouter",
        model: "loopback-model",
        endpoint: { mode: "custom", value: "http://127.0.0.1:11434/v1" },
      }),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });
  });

  it("passes an optional matching selection through the credential transaction", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "openrouter",
      model: "athlete-model",
      endpoint: { mode: "default" },
    };

    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "openrouter",
        value: "synthetic",
        selection,
      }),
    ).resolves.toEqual({ slot: "openrouter", status: "configured", runtimeReady: true });
    expect(subject.vault.writeCredential).toHaveBeenCalledWith({
      slot: "openrouter",
      value: "synthetic",
      selection,
      catalogSnapshot: LOCAL_CATALOG.snapshot,
    });
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "anthropic",
        value: "synthetic",
        selection,
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "intervals-icu",
        value: "synthetic",
        selection,
      }),
    ).rejects.toBeInstanceOf(TypeError);
  });

  it("gates strict claude-cli status and recheck invokes", async () => {
    const subject = harness();
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({
      state: "ready",
      email: "athlete@synthetic.test",
      plan: "Max",
      version: "2.9.0",
    });
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ state: "not-logged-in" });
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_STATUS_CHANNEL, {} as IpcMainInvokeEvent),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL, {} as IpcMainInvokeEvent),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_STATUS_CHANNEL, subject.trustedEvent, null),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL, subject.trustedEvent, {}),
    ).rejects.toBeInstanceOf(TypeError);
    expect(subject.claudeCli.status).toHaveBeenCalledOnce();
    expect(subject.claudeCli.recheck).toHaveBeenCalledOnce();
  });

  it("re-minimizes the claude-cli status payload to its exact keys", async () => {
    const subject = harness();
    subject.claudeCli.status.mockResolvedValueOnce({
      state: "ready",
      email: "athlete@synthetic.test",
      plan: "Max",
      version: "2.9.0",
      probeSecret: "must-not-cross",
    } as never);

    const status = (await subject.invoke(
      DESKTOP_CLAUDE_CLI_STATUS_CHANNEL,
      subject.trustedEvent,
    )) as Record<string, unknown>;

    expect(Object.keys(status).sort()).toEqual(["email", "plan", "state", "version"]);
    expect(JSON.stringify(status)).not.toContain("must-not-cross");
  });

  it("busts the claude-cli probe cache when the credentials surface opens", async () => {
    const subject = harness();

    await subject.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL, subject.trustedEvent);

    expect(subject.claudeCli.invalidateProbeCache).toHaveBeenCalledOnce();
  });

  it("routes a claude-cli selection through the claude-cli controller", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const selection = {
      catalogRevision: CATALOG_REVISION,
      provider: "claude-cli",
      model: "  sonnet  ",
      endpoint: { mode: "automatic" },
    };

    await expect(
      subject.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, subject.trustedEvent, selection),
    ).resolves.toEqual({ status: "configured", runtimeReady: true });
    expect(subject.claudeCli.activate).toHaveBeenCalledWith(
      {
        catalogRevision: CATALOG_REVISION,
        provider: "claude-cli",
        model: "sonnet",
        endpoint: { mode: "automatic" },
      },
      LOCAL_CATALOG.snapshot,
    );
    expect(subject.vault.applyLlmSelection).not.toHaveBeenCalled();
  });

  it("returns an expired ChatGPT sign-in status with its reason", async () => {
    const subject = harness();
    subject.chatGptAuth.status.mockResolvedValueOnce({
      state: "configured",
      runtimeReady: false,
      reason: "sign-in-expired",
    });

    await expect(
      subject.invoke(DESKTOP_CHATGPT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ state: "configured", runtimeReady: false, reason: "sign-in-expired" });
  });

  it("gates correlated ChatGPT login, progress, and cancellation invokes", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    subject.chatGptAuth.login.mockImplementationOnce(
      async (
        operationId: string,
        _selection: unknown,
        onProgress?: (phase: "waiting-for-browser" | "completing-sign-in") => void,
      ) => {
        onProgress?.("waiting-for-browser");
        onProgress?.("completing-sign-in");
        return { status: "stored" as const, operationId };
      },
    );
    await expect(
      subject.invoke(DESKTOP_CHATGPT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ state: "configured", runtimeReady: true });
    await expect(
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent, {
        operationId: "login-1",
        selection: {
          catalogRevision: CATALOG_REVISION,
          provider: "openai-codex",
          model: "gpt-5.5",
          endpoint: { mode: "automatic" },
        },
      }),
    ).resolves.toEqual({ status: "stored", operationId: "login-1" });
    expect(subject.progressSend).toHaveBeenNthCalledWith(
      1,
      DESKTOP_CHATGPT_LOGIN_PROGRESS_CHANNEL,
      { operationId: "login-1", phase: "waiting-for-browser" },
    );
    expect(subject.progressSend).toHaveBeenNthCalledWith(
      2,
      DESKTOP_CHATGPT_LOGIN_PROGRESS_CHANNEL,
      { operationId: "login-1", phase: "completing-sign-in" },
    );
    expect(
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL, subject.trustedEvent, {
        operationId: "login-1",
      }),
    ).toEqual({ status: "cancelling", operationId: "login-1" });
    await expect(
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, {} as IpcMainInvokeEvent),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CHATGPT_STATUS_CHANNEL, subject.trustedEvent, null),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent),
    ).rejects.toBeInstanceOf(TypeError);
    expect(subject.chatGptAuth.status).toHaveBeenCalledOnce();
    expect(subject.chatGptAuth.login).toHaveBeenCalledOnce();
    expect(subject.chatGptAuth.cancelLogin).toHaveBeenCalledWith("login-1");
  });

  it("does not start ChatGPT login for a selection whose revision was not pinned", async () => {
    const subject = harness();
    const selection = {
      catalogRevision: 999,
      provider: "openai-codex" as const,
      model: "gpt-5.5",
      endpoint: { mode: "automatic" as const },
    };

    await expect(
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent, {
        operationId: "login-stale",
        selection,
      }),
    ).resolves.toEqual({
      status: "stale-draft",
      operationId: "login-stale",
      reason: "catalog-unavailable",
      selection,
    });
    expect(subject.chatGptAuth.login).not.toHaveBeenCalled();
  });

  it("does not publish delayed ChatGPT progress after requester navigation or disposal", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    let publish!: (phase: "waiting-for-browser" | "completing-sign-in") => void;
    subject.chatGptAuth.login.mockImplementationOnce(
      async (operationId, _selection, onProgress) => {
        publish = onProgress!;
        return { status: "stored" as const, operationId };
      },
    );
    await subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent, {
      operationId: "login-navigation",
      selection: {
        catalogRevision: CATALOG_REVISION,
        provider: "openai-codex",
        model: "gpt-5.5",
        endpoint: { mode: "automatic" },
      },
    });

    (subject.trustedEvent.sender.mainFrame as { url: string }).url = "https://attacker.invalid";
    publish("waiting-for-browser");
    expect(subject.progressSend).not.toHaveBeenCalled();

    (subject.trustedEvent.sender.mainFrame as { url: string }).url = RENDERER_URL;
    subject.dispose();
    publish("completing-sign-in");
    expect(subject.progressSend).not.toHaveBeenCalled();
  });

  it("rejects malformed ChatGPT operation envelopes before dispatch", async () => {
    const subject = harness();
    for (const value of [
      { operationId: "bad id", selection: {} },
      { operationId: "login-1", selection: { provider: "anthropic" } },
      {
        operationId: "login-1",
        selection: {
          catalogRevision: CATALOG_REVISION,
          provider: "openai-codex",
          model: "gpt-5.5",
          endpoint: { mode: "automatic" },
        },
        extra: true,
      },
    ]) {
      await expect(
        subject.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, subject.trustedEvent, value),
      ).rejects.toBeInstanceOf(TypeError);
    }
    expect(() =>
      subject.invoke(DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL, subject.trustedEvent, {
        operationId: "login-1",
        extra: true,
      }),
    ).toThrow(TypeError);
    expect(subject.chatGptAuth.login).not.toHaveBeenCalled();
    expect(subject.chatGptAuth.cancelLogin).not.toHaveBeenCalled();
  });

  it("validates trusted senders and exact credential inputs before dispatch", async () => {
    const subject = harness();
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, {} as IpcMainInvokeEvent, {
        slot: "anthropic",
        value: "synthetic",
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "unknown",
        value: "synthetic",
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "anthropic",
        value: "synthetic",
        extra: true,
      }),
    ).rejects.toBeInstanceOf(TypeError);
    await expect(
      subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
        slot: "anthropic",
        value: "synthetic",
      }),
    ).resolves.toEqual({ slot: "anthropic", status: "configured", runtimeReady: false });
    expect(subject.vault.writeCredential).toHaveBeenCalledTimes(1);
    expect(subject.vault.writeCredential).toHaveBeenCalledWith(
      { slot: "anthropic", value: "synthetic" },
      { activate: false },
    );
  });

  it("minimizes failures without exposing raw errors", async () => {
    const subject = harness();
    vi.mocked(subject.vault.writeCredential).mockResolvedValueOnce({
      slot: "anthropic",
      status: "refused",
      reason: "runtime-unavailable",
    });
    const result = await subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
      slot: "anthropic",
      value: "synthetic",
    });
    expect(result).toEqual({
      slot: "anthropic",
      status: "refused",
      reason: "runtime-unavailable",
    });
    expect(Object.keys(result as object)).toEqual(["slot", "status", "reason"]);
  });

  it("projects credential durability uncertainty without downgrading it to refusal", async () => {
    const subject = harness();
    vi.mocked(subject.vault.writeCredential).mockResolvedValueOnce({
      slot: "anthropic",
      status: "uncertain",
      reason: "storage-uncertain",
    });

    const result = await subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
      slot: "anthropic",
      value: "synthetic",
    });

    expect(result).toEqual({
      slot: "anthropic",
      status: "uncertain",
      reason: "storage-uncertain",
    });
    expect(Object.keys(result as object)).toEqual(["slot", "status", "reason"]);
  });

  it("uses the bounded native chooser and filters its result", async () => {
    const subject = harness();
    await expect(
      subject.invoke(DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual(["/synthetic/ride.fit"]);
    const chooserDefaultPath = homedir();
    expect(chooserDefaultPath).not.toMatch(/\/(Desktop|Documents|Downloads)(\/|$)/);
    expect(subject.dialog.showOpenDialog).toHaveBeenCalledWith(expect.anything(), {
      defaultPath: chooserDefaultPath,
      properties: ["openFile", "multiSelections"],
      filters: [{ name: "Ride files", extensions: ["fit", "tcx", "gpx"] }],
    });
    subject.dialog.showOpenDialog.mockResolvedValueOnce({ canceled: true, filePaths: [] });
    await expect(
      subject.invoke(DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual([]);
  });

  it("disposes only its twenty-three handlers", () => {
    const subject = harness();
    subject.dispose();
    expect(subject.handlers.size).toBe(0);
    expect(subject.ipcMain.removeHandler).toHaveBeenCalledTimes(23);
  });
});

describe("desktop OpenRouter sign-in IPC", () => {
  const selection = (endpoint: unknown = { mode: "default" }) => ({
    catalogRevision: CATALOG_REVISION,
    provider: "openrouter",
    model: "athlete-model",
    endpoint,
  });

  it("stores a signed-in key through the paste write path with the default endpoint", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const result = await subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, {
      operationId: "or-1",
      selection: selection(),
    });
    expect(result).toEqual({ status: "connected", operationId: "or-1", credit: "never-paid" });
    expect(subject.vault.writeCredential).toHaveBeenCalledOnce();
    expect(subject.vault.writeCredential).toHaveBeenCalledWith({
      slot: "openrouter",
      value: OPENROUTER_KEY,
      selection: selection(),
      catalogSnapshot: LOCAL_CATALOG.snapshot,
    });
    expect(subject.progressSend.mock.calls).toEqual([
      [
        DESKTOP_OPENROUTER_SIGN_IN_PROGRESS_CHANNEL,
        { operationId: "or-1", phase: "waiting-for-browser" },
      ],
      [
        DESKTOP_OPENROUTER_SIGN_IN_PROGRESS_CHANNEL,
        { operationId: "or-1", phase: "completing-sign-in" },
      ],
    ]);
    expect(JSON.stringify([result, subject.progressSend.mock.calls])).not.toContain(OPENROUTER_KEY);
  });

  it("writes a pasted OpenRouter key and a signed-in one with the same vault call", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    await subject.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, subject.trustedEvent, {
      slot: "openrouter",
      value: "sk-or-v1-pasted",
      selection: selection({ mode: "default" }),
    });
    await subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, {
      operationId: "or-1",
      selection: selection(),
    });
    const calls = vi.mocked(subject.vault.writeCredential).mock.calls;
    expect(calls).toHaveLength(2);
    expect(calls.map((call) => call.length)).toEqual([1, 1]);
    expect({ ...calls[0]?.[0], value: "" }).toEqual({ ...calls[1]?.[0], value: "" });
  });

  it.each([
    [DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, { mode: "automatic" }],
    [DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, { mode: "custom", value: "https://elsewhere.example/v1" }],
    [DESKTOP_OPENROUTER_CODE_SIGN_IN_CHANNEL, { mode: "automatic" }],
    [
      DESKTOP_OPENROUTER_CODE_SIGN_IN_CHANNEL,
      { mode: "custom", value: "https://elsewhere.example/v1" },
    ],
  ])("rejects %s with the endpoint %o instead of rewriting it", async (channel, endpoint) => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    await expect(
      Promise.resolve().then(() =>
        subject.invoke(channel, subject.trustedEvent, {
          operationId: "or-1",
          selection: selection(endpoint),
        }),
      ),
    ).rejects.toBeInstanceOf(TypeError);
    expect(subject.openRouter.ports.signIn).not.toHaveBeenCalled();
    expect(subject.openRouter.ports.startCodeSignIn).not.toHaveBeenCalled();
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it("refuses a selection whose catalog was not pinned before opening the browser", async () => {
    const subject = harness();
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, {
        operationId: "or-1",
        selection: selection(),
      }),
    ).resolves.toEqual({ status: "refused", operationId: "or-1", reason: "invalid-input" });
    expect(subject.openRouter.ports.signIn).not.toHaveBeenCalled();
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });

  it.each([
    [{ slot: "openrouter", status: "configured", runtimeReady: false }, "saved-not-active"],
    [{ slot: "openrouter", status: "refused", reason: "encryption-unavailable" }, "not-saved"],
    [{ slot: "openrouter", status: "refused", reason: "unsafe-backend" }, "not-saved"],
    [{ slot: "openrouter", status: "refused", reason: "storage-failed" }, "not-saved"],
    [{ slot: "openrouter", status: "uncertain", reason: "storage-uncertain" }, "not-saved"],
  ] as const)("maps the vault result %o to %s", async (written, reason) => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    vi.mocked(subject.vault.writeCredential).mockResolvedValueOnce(written);
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, {
        operationId: "or-1",
        selection: selection(),
      }),
    ).resolves.toEqual({ status: "refused", operationId: "or-1", reason });
    expect(subject.openRouter.ports.readCreditStatus).not.toHaveBeenCalled();
  });

  it("signs in with a copied code that main reads and clears", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    expect(
      subject.invoke(DESKTOP_OPENROUTER_CODE_SIGN_IN_CHANNEL, subject.trustedEvent, {
        operationId: "or-code",
        selection: selection(),
      }),
    ).toEqual({ status: "awaiting-code", operationId: "or-code" });
    expect(subject.openRouter.ports.openExternal).toHaveBeenCalledWith(OPENROUTER_HEADLESS_URL);
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_REOPEN_CHANNEL, subject.trustedEvent, {
        operationId: "or-code",
      }),
    ).resolves.toBe(true);
    const result = await subject.invoke(
      DESKTOP_OPENROUTER_USE_COPIED_CODE_CHANNEL,
      subject.trustedEvent,
      { operationId: "or-code" },
    );
    expect(result).toEqual({ status: "connected", operationId: "or-code", credit: "never-paid" });
    expect(subject.openRouter.clipboard.clear).toHaveBeenCalledOnce();
    expect(subject.vault.writeCredential).toHaveBeenCalledWith(
      expect.objectContaining({ slot: "openrouter", value: OPENROUTER_KEY }),
    );
    const sent = JSON.stringify([result, subject.progressSend.mock.calls]);
    expect(sent).not.toContain(OPENROUTER_KEY);
    expect(sent).not.toContain(OPENROUTER_CODE);
  });

  it("returns only the free-route view of the stored key and opens fixed pages", async () => {
    const subject = harness();
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ credit: "never-paid", inUse: false, offer: "never-paid" });
    expect(subject.openRouter.ports.readCreditStatus).toHaveBeenCalledWith(OPENROUTER_KEY);
    for (const [page, url] of [
      ["keys", OPENROUTER_KEYS_PAGE_URL],
      ["credits", OPENROUTER_CREDITS_PAGE_URL],
      ["privacy", OPENROUTER_PRIVACY_SETTINGS_URL],
    ] as const) {
      await expect(
        subject.invoke(DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL, subject.trustedEvent, { page }),
      ).resolves.toBe(true);
      expect(subject.openRouter.ports.openExternal).toHaveBeenLastCalledWith(url);
    }
  });

  it("uses the free model on request and stops once the athlete comes back from adding credits", async () => {
    const subject = harness();
    subject.openRouter.ports.readCreditStatus.mockResolvedValue("paid");
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ credit: "paid", inUse: true, offer: null });
    expect(subject.openRouterFreeRoute.applyRoute).toHaveBeenCalledOnce();
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ credit: "paid", inUse: true, offer: null });

    await subject.invoke(DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL, subject.trustedEvent, {
      page: "credits",
    });
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ credit: "paid", inUse: false, offer: "payment-required" });
    expect(subject.openRouterFreeRoute.applyRoute).toHaveBeenCalledTimes(2);
  });

  it("answers null when the free model cannot be applied", async () => {
    const subject = harness();
    subject.openRouterFreeRoute.applyRoute.mockResolvedValue(false);
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL, subject.trustedEvent),
    ).resolves.toBeNull();
    await expect(
      subject.invoke(DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, subject.trustedEvent),
    ).resolves.toEqual({ credit: "never-paid", inUse: false, offer: "never-paid" });
  });

  it("rejects untrusted senders and widened payloads before dispatch", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    const untrusted = {} as IpcMainInvokeEvent;
    const rejected: [string, IpcMainInvokeEvent, ...unknown[]][] = [
      [
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        untrusted,
        { operationId: "or-1", selection: selection() },
      ],
      [DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, { operationId: "or-1" }],
      [
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        subject.trustedEvent,
        { operationId: "or-1", selection: selection(), authorizeUrl: "https://evil.example" },
      ],
      [
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        subject.trustedEvent,
        { operationId: "or-1", selection: { ...selection(), provider: "anthropic" } },
      ],
      [
        DESKTOP_OPENROUTER_SIGN_IN_CHANNEL,
        subject.trustedEvent,
        { operationId: "../x", selection: selection() },
      ],
      [DESKTOP_OPENROUTER_SIGN_IN_CANCEL_CHANNEL, subject.trustedEvent, "or-1"],
      [
        DESKTOP_OPENROUTER_USE_COPIED_CODE_CHANNEL,
        subject.trustedEvent,
        { operationId: "or-1", code: "x" },
      ],
      [DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, subject.trustedEvent, {}],
      [DESKTOP_OPENROUTER_CREDIT_STATUS_CHANNEL, untrusted],
      [DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL, subject.trustedEvent, {}],
      [DESKTOP_OPENROUTER_USE_FREE_MODEL_CHANNEL, untrusted],
      [
        DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL,
        subject.trustedEvent,
        { page: "https://evil.example" },
      ],
      [DESKTOP_OPENROUTER_OPEN_PAGE_CHANNEL, subject.trustedEvent, { page: "keys", url: "x" }],
    ];
    for (const [channel, event, ...args] of rejected) {
      await expect(
        Promise.resolve().then(() => subject.invoke(channel, event, ...args)),
      ).rejects.toBeInstanceOf(TypeError);
    }
    expect(subject.openRouter.ports.signIn).not.toHaveBeenCalled();
    expect(subject.openRouter.ports.openExternal).not.toHaveBeenCalled();
    expect(subject.openRouter.clipboard.readText).not.toHaveBeenCalled();
    expect(subject.openRouter.ports.readCreditStatus).not.toHaveBeenCalled();
    expect(subject.openRouterFreeRoute.applyRoute).not.toHaveBeenCalled();
  });

  it("aborts a waiting sign-in when the window's handlers are disposed", async () => {
    const subject = harness();
    await subject.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL, subject.trustedEvent);
    subject.openRouter.ports.signIn.mockImplementationOnce(
      (hooks: OpenRouterSignInOptions) =>
        new Promise<string>((_resolve, reject) => {
          hooks.signal?.addEventListener("abort", () => reject(new Error("aborted")));
        }),
    );
    const pending = subject.invoke(DESKTOP_OPENROUTER_SIGN_IN_CHANNEL, subject.trustedEvent, {
      operationId: "or-1",
      selection: selection(),
    });
    subject.dispose();
    await expect(pending).resolves.toEqual({
      status: "refused",
      operationId: "or-1",
      reason: "cancelled",
    });
    expect(subject.vault.writeCredential).not.toHaveBeenCalled();
  });
});
