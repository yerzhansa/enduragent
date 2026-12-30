import type { CoachLanguage } from "@enduragent/i18n";
import { resolveRunningCs } from "@enduragent/kernel/reference/cs-resolution";
import type { ConfirmationGate } from "../../src/agent/confirmation-gate.js";
import { loadAllowedSenders } from "../../src/channels/allowed-senders.js";
import { createAuthMiddleware } from "../../src/channels/telegram-access.js";
import {
  senderIsAllowed,
  type TelegramHostCapabilities,
  type TelegramReleaseCapabilities,
} from "../../src/channels/telegram-host.js";
import type { WorkoutApprovalChannel } from "../../src/channels/workout-approval.js";
import type { ReferenceServices } from "../../src/reference/services.js";
import { provenanceForLatestSection } from "../../src/reference/source-provenance.js";
import { formatSnapshotRaw } from "../../src/reference/sync/snapshot-debug.js";

type SelfUpdateRelease = Extract<TelegramReleaseCapabilities, { updatePolicy: "npm-self-update" }>;
type OwnedRelease = Exclude<TelegramReleaseCapabilities, SelfUpdateRelease>;

const releaseBase = {
  updateDescription: "Check for and install updates",
  whatsNewUnavailableText: "Release notes are unavailable.",
  version: async () => "Test Coach v2026.5.5",
  whatsNew: async () => ({ kind: "unavailable" as const }),
};

export function selfUpdateRelease(
  overrides: Partial<Pick<SelfUpdateRelease, "check" | "install" | "shutdown">> = {},
): SelfUpdateRelease {
  return {
    ...releaseBase,
    updatePolicy: "npm-self-update",
    binaryName: "test-coach",
    check: async () => null,
    install: async () => undefined,
    shutdown: async () => undefined,
    ...overrides,
  };
}

export function ownedRelease(updateNotice: string): OwnedRelease {
  return {
    ...releaseBase,
    updatePolicy: "desktop-owned",
    updateNotice: async () => updateNotice,
  };
}

export function createTestTelegramHost(input: {
  readonly language: CoachLanguage;
  readonly confirmations: Pick<ConfirmationGate, "peek" | "confirm" | "cancel" | "clear">;
  readonly dataDir: string;
  readonly reference?: Pick<ReferenceServices, "loadLatest" | "runSync">;
  readonly workoutApprovals?: WorkoutApprovalChannel;
  readonly release?: TelegramReleaseCapabilities;
}): TelegramHostCapabilities {
  const { confirmations, dataDir, reference } = input;
  return {
    workoutApprovals: input.workoutApprovals,
    language: input.language,
    access: {
      middleware: createAuthMiddleware({
        dataDir,
        language: input.language,
        binaryName: "test-coach",
        challengeRateLimit: new Map(),
        challengeMinIntervalMs: 60_000,
      }),
    },
    confirmations: {
      peek: async ({ chatId, phrasebook }) => confirmations.peek(chatId, phrasebook),
      confirm: ({ chatId, nonce, phrasebook }) => confirmations.confirm(chatId, nonce, phrasebook),
      cancel: async ({ chatId, nonce }) => confirmations.cancel(chatId, nonce),
      clear: async ({ chatId }) => confirmations.clear(chatId),
    },
    ...(reference === undefined
      ? {}
      : {
          operations: {
            resolveTurnContext: async () => {
              const latest = reference.loadLatest();
              return {
                resolvedCs: resolveRunningCs(latest),
                referenceProvenance:
                  latest === null
                    ? undefined
                    : provenanceForLatestSection(latest, "athlete_profile"),
              };
            },
            sync: async ({ chatId }) => {
              await reference.runSync({ chatId });
              return { text: "Sync finished." };
            },
          },
          diagnostics: {
            rawSnapshot: async ({ section, phrasebook }) =>
              formatSnapshotRaw(reference.loadLatest(), section, phrasebook),
          },
        }),
    authorization: {
      isPrimaryOperator: async ({ senderId }) =>
        loadAllowedSenders(dataDir).primaryOperator === senderId,
      isAllowedSender: async ({ senderId }) =>
        senderIsAllowed(loadAllowedSenders(dataDir), senderId),
    },
    release: input.release ?? selfUpdateRelease(),
  };
}
