import { contextBridge, ipcRenderer, webUtils } from "electron";
import {
  AttachmentAdmissionReadModelSchema,
  GetPlanningReadModelRpcResultSchema,
  PlatformAbsolutePathSchema,
  type AttachmentAdmissionReadModel,
} from "@enduragent/coach-contract";
import { parseDesktopAppearance } from "../main/appearance.js";
import { desktopPlatformProjection } from "../main/platform-copy.js";
import { desktopRendererNavigationToken } from "../main/renderer-navigation.js";
import {
  LLM_CATALOGUE_PROVIDER_ORDER,
  LLM_PROVIDER_ORDER,
  LLM_PROVIDERS,
} from "./llm-providers.js";
import {
  DESKTOP_APPEARANCE_CHANNEL,
  DESKTOP_CONNECTION_CHANNEL,
  DESKTOP_CHAT_ATTACHMENT_DROP_CHANNEL,
  DESKTOP_CHAT_ATTACHMENT_PASTE_CHANNEL,
  DESKTOP_CHAT_ATTACHMENT_PICK_CHANNEL,
  DESKTOP_CHAT_ATTACHMENT_SELECTION_LIMIT,
  DESKTOP_DOCUMENT_REGISTRATION_CHANNEL,
  DESKTOP_INITIAL_SETUP_STATUS_SETTLED_CHANNEL,
  DESKTOP_LIFECYCLE_CHANNEL,
  DESKTOP_PLANNING_READ_CHANNEL,
  DESKTOP_OPEN_EXTERNAL_CHANNEL,
  DESKTOP_OPEN_SETTINGS_CHANNEL,
  DESKTOP_TRAINING_EXPORT_CHANNEL,
  DESKTOP_ATHLETE_FEEDBACK_CHANNEL,
  DESKTOP_UPDATE_STATE_CHANNEL,
} from "../main/constants.js";
import { createIntervalsSignInBridge } from "./intervals-bridge.js";
import { createOpenRouterSignInBridge } from "./openrouter-bridge.js";
import { createFreeCoachBridge } from "./free-coach-bridge.js";
import { parseChatGptStatus } from "./chatgpt-status.js";
import { createSettingsBridges } from "./settings-bridges.js";
import { createUpdateBridge } from "./update-bridge.js";
import { parseCredentialDeleteInput, parseDeleteResult } from "./credential-delete-result.js";
import {
  exactKeys,
  record,
  requireZeroArguments,
  RUNTIME_STATES,
  safeString,
  SLOTS,
} from "./shape.js";
import { createTimelineBridge } from "./timeline-bridge.js";
import { parseUpdateState, type PreloadUpdateState } from "./update-state.js";

const DESKTOP_CREDENTIAL_STATUS_CHANNEL = "enduragent:onboarding:credential-status";
const DESKTOP_CREDENTIAL_RETRY_CHANNEL = "enduragent:onboarding:credential-retry";
const DESKTOP_CREDENTIAL_WRITE_CHANNEL = "enduragent:onboarding:credential-write";
const DESKTOP_CREDENTIAL_DELETE_CHANNEL = "enduragent:settings:credential-delete";
const DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL = "enduragent:settings:credential-recovery-status";
const DESKTOP_CREDENTIAL_RECOVERY_RETRY_CHANNEL = "enduragent:settings:credential-recovery-retry";
const DESKTOP_CREDENTIAL_RESET_CHANNEL = "enduragent:settings:credential-reset";
const DESKTOP_LLM_CONFIGURATION_CHANNEL = "enduragent:onboarding:llm-configuration";
const DESKTOP_LLM_SELECTION_APPLY_CHANNEL = "enduragent:onboarding:llm-selection-apply";
const DESKTOP_CHATGPT_STATUS_CHANNEL = "enduragent:onboarding:chatgpt-status";
const DESKTOP_CHATGPT_LOGIN_CHANNEL = "enduragent:onboarding:chatgpt-login";
const DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL = "enduragent:onboarding:chatgpt-login-cancel";
const DESKTOP_CHATGPT_LOGIN_PROGRESS_CHANNEL = "enduragent:onboarding:chatgpt-login-progress";
const DESKTOP_CLAUDE_CLI_STATUS_CHANNEL = "enduragent:onboarding:claude-cli-status";
const DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL = "enduragent:onboarding:claude-cli-recheck";
const DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL = "enduragent:onboarding:choose-import-files";

const DEFAULT_ENDPOINT_PROVIDERS = new Set([
  "deepseek",
  "qwen",
  "minimax",
  "kimi",
  "zai",
  "openrouter",
]);
const STATES = new Set(["missing", "configured", "re-prompt"]);
const REASONS = new Set([
  "invalid-input",
  "encryption-unavailable",
  "unsafe-backend",
  "storage-failed",
  "runtime-unavailable",
  "training-account-mismatch",
]);
const CHATGPT_REASONS = new Set([
  "already-in-progress",
  "callback-unavailable",
  "timed-out",
  "cancelled",
  "exchange-failed",
  "storage-failed",
  "runtime-unavailable",
]);
const CLAUDE_CLI_STATES = new Set([
  "ready",
  "ready-api-key",
  "absent-binary",
  "not-logged-in",
  "api-key-token",
  "disabled",
  "working-area-unavailable",
]);
const IMPORT_EXTENSIONS = new Set([".fit", ".tcx", ".gpx"]);
const ACTIVITY_EXPORT_FORMATS = new Set(["fit", "gpx"]);
const WORKOUT_ARCHIVE_FORMATS = new Set(["zwo", "mrc", "erg", "fit"]);
const TRAINING_EXPORT_REFUSAL_REASONS = new Set([
  "not-configured",
  "source-not-found",
  "ambiguous-source",
  "provider-unavailable",
  "not-supported",
  "rate-limited",
  "network",
  "timeout",
  "response-too-large",
  "invalid-response",
  "write-failed",
  "commit-uncertain",
]);
const BOUNDARY_REF_PATTERN = /^[a-f0-9]{64}$/;

function isCivilDate(value: unknown): value is string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [year, month, day] = value.split("-").map(Number) as [number, number, number];
  const parsed = new Date(Date.UTC(year, month - 1, day));
  return (
    parsed.getUTCFullYear() === year &&
    parsed.getUTCMonth() === month - 1 &&
    parsed.getUTCDate() === day
  );
}

function parseTrainingExportRequest(value: unknown): unknown {
  if (!record(value) || typeof value.kind !== "string") throw new TypeError();
  if (value.kind === "activity") {
    if (
      !exactKeys(value, ["kind", "canonicalActivityId", "localDate", "format"]) ||
      typeof value.canonicalActivityId !== "string" ||
      !BOUNDARY_REF_PATTERN.test(value.canonicalActivityId) ||
      !isCivilDate(value.localDate) ||
      typeof value.format !== "string" ||
      !ACTIVITY_EXPORT_FORMATS.has(value.format)
    ) {
      throw new TypeError();
    }
    return {
      kind: value.kind,
      canonicalActivityId: value.canonicalActivityId,
      localDate: value.localDate,
      format: value.format,
    };
  }
  if (
    value.kind !== "workout-archive" ||
    !exactKeys(value, ["kind", "oldest", "newest", "format"]) ||
    !isCivilDate(value.oldest) ||
    !isCivilDate(value.newest) ||
    value.oldest > value.newest ||
    typeof value.format !== "string" ||
    !WORKOUT_ARCHIVE_FORMATS.has(value.format)
  ) {
    throw new TypeError();
  }
  return {
    kind: value.kind,
    oldest: value.oldest,
    newest: value.newest,
    format: value.format,
  };
}

function parseTrainingExportResult(value: unknown): unknown {
  if (!record(value) || typeof value.status !== "string") throw new TypeError();
  if (value.status === "cancelled" && exactKeys(value, ["status"])) return { status: value.status };
  if (
    value.status === "saved" &&
    exactKeys(value, ["status", "byteLength"]) &&
    typeof value.byteLength === "number" &&
    Number.isSafeInteger(value.byteLength) &&
    value.byteLength > 0
  ) {
    return { status: value.status, byteLength: value.byteLength };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["status", "reason"]) &&
    typeof value.reason === "string" &&
    TRAINING_EXPORT_REFUSAL_REASONS.has(value.reason)
  ) {
    return { status: value.status, reason: value.reason };
  }
  throw new TypeError();
}

function normalizedSelectionText(value: unknown, maximumLength: number): string {
  if (typeof value !== "string" || value.length === 0 || value.length > maximumLength) {
    throw new TypeError();
  }
  for (let index = 0; index < value.length; index += 1) {
    const code = value.charCodeAt(index);
    if (code <= 0x1f || code === 0x7f) throw new TypeError();
  }
  const normalized = value.trim();
  if (normalized.length === 0 || normalized.length > maximumLength) throw new TypeError();
  return normalized;
}

function loopbackHost(hostname: string): boolean {
  const normalized = hostname.toLowerCase();
  if (normalized === "localhost" || normalized.endsWith(".localhost") || normalized === "[::1]") {
    return true;
  }
  const octets = normalized.split(".");
  return (
    octets.length === 4 &&
    octets.every((octet) => /^(?:0|[1-9]\d{0,2})$/.test(octet)) &&
    Number(octets[0]) === 127 &&
    octets.every((octet) => Number(octet) <= 255)
  );
}

function normalizedEndpoint(value: unknown): string {
  const normalized = normalizedSelectionText(value, 4_096);
  let parsed: URL;
  try {
    parsed = new URL(normalized);
  } catch {
    throw new TypeError();
  }
  if (
    (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
    parsed.username.length > 0 ||
    parsed.password.length > 0 ||
    parsed.search.length > 0 ||
    parsed.hash.length > 0 ||
    parsed.href.includes("?") ||
    parsed.href.includes("#") ||
    parsed.hostname.length === 0 ||
    (parsed.protocol === "http:" && !loopbackHost(parsed.hostname))
  ) {
    throw new TypeError();
  }
  return normalized;
}

type PreloadLlmSelection = {
  readonly catalogRevision: number;
  readonly provider: (typeof LLM_PROVIDER_ORDER)[number];
  readonly model: string;
  readonly endpoint:
    | { readonly mode: "automatic" }
    | { readonly mode: "default" }
    | { readonly mode: "custom"; readonly value: string };
};

function parseLlmSelection(value: unknown): PreloadLlmSelection {
  if (!record(value) || !exactKeys(value, ["catalogRevision", "provider", "model", "endpoint"])) {
    throw new TypeError();
  }
  if (!Number.isSafeInteger(value.catalogRevision) || Number(value.catalogRevision) <= 0) {
    throw new TypeError();
  }
  if (typeof value.provider !== "string" || !LLM_PROVIDERS.has(value.provider)) {
    throw new TypeError();
  }
  const provider = value.provider as PreloadLlmSelection["provider"];
  const model = normalizedSelectionText(value.model, 512);
  if (!record(value.endpoint) || typeof value.endpoint.mode !== "string") {
    throw new TypeError();
  }
  let endpoint: PreloadLlmSelection["endpoint"];
  if (value.endpoint.mode === "automatic" && exactKeys(value.endpoint, ["mode"])) {
    endpoint = { mode: "automatic" };
  } else if (value.endpoint.mode === "default" && exactKeys(value.endpoint, ["mode"])) {
    endpoint = { mode: "default" };
  } else if (value.endpoint.mode === "custom" && exactKeys(value.endpoint, ["mode", "value"])) {
    endpoint = { mode: "custom", value: normalizedEndpoint(value.endpoint.value) };
  } else {
    throw new TypeError();
  }
  if (endpoint.mode !== "automatic" && !DEFAULT_ENDPOINT_PROVIDERS.has(provider)) {
    throw new TypeError();
  }
  return { catalogRevision: Number(value.catalogRevision), provider, model, endpoint };
}

function parseChatGptSelection(value: unknown): PreloadLlmSelection {
  const selection = parseLlmSelection(value);
  if (selection.provider !== "openai-codex" || selection.endpoint.mode !== "automatic") {
    throw new TypeError();
  }
  return selection;
}

function parseChatGptOperationId(value: unknown): string {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,128}$/.test(value)) {
    throw new TypeError();
  }
  return value;
}

function parseChatGptLoginInput(value: unknown): {
  readonly operationId: string;
  readonly selection: PreloadLlmSelection;
} {
  if (!record(value) || !exactKeys(value, ["operationId", "selection"])) {
    throw new TypeError();
  }
  return {
    operationId: parseChatGptOperationId(value.operationId),
    selection: parseChatGptSelection(value.selection),
  };
}

function parseCredentialWriteInput(value: unknown): {
  readonly slot: string;
  readonly value: string;
  readonly selection?: PreloadLlmSelection;
} {
  if (!record(value)) throw new TypeError();
  const hasSelection = Object.hasOwn(value, "selection");
  if (
    !exactKeys(value, hasSelection ? ["slot", "value", "selection"] : ["slot", "value"]) ||
    !SLOTS.has(value.slot as string) ||
    typeof value.value !== "string"
  ) {
    throw new TypeError();
  }
  if (!hasSelection) return { slot: value.slot as string, value: value.value };
  if (value.slot === "intervals-icu") throw new TypeError();
  const selection = parseLlmSelection(value.selection);
  if (selection.provider !== value.slot) throw new TypeError();
  return { slot: value.slot as string, value: value.value, selection };
}

function parseAthleteFeedbackResult(
  value: unknown,
):
  | { readonly ok: true }
  | { readonly ok: false; readonly reason: "invalid" | "rejected" | "unavailable" } {
  if (!record(value) || typeof value.ok !== "boolean") throw new TypeError();
  if (value.ok && exactKeys(value, ["ok"])) return { ok: true };
  if (
    !value.ok &&
    exactKeys(value, ["ok", "reason"]) &&
    (value.reason === "invalid" || value.reason === "rejected" || value.reason === "unavailable")
  ) {
    return { ok: false, reason: value.reason };
  }
  throw new TypeError();
}

function parseStatuses(value: unknown): unknown {
  if (
    !Array.isArray(value) ||
    value.length !== SLOTS.size ||
    new Set(value.map((entry) => (record(entry) ? entry.slot : undefined))).size !== SLOTS.size
  ) {
    throw new TypeError();
  }
  return value.map((entry) => {
    if (
      !record(entry) ||
      !exactKeys(entry, ["slot", "state", "runtimeState"]) ||
      !SLOTS.has(entry.slot as string) ||
      !STATES.has(entry.state as string) ||
      (entry.state === "configured"
        ? !RUNTIME_STATES.has(entry.runtimeState as string)
        : entry.runtimeState !== null)
    ) {
      throw new TypeError();
    }
    return { slot: entry.slot, state: entry.state, runtimeState: entry.runtimeState };
  });
}

function parseWriteResult(value: unknown): unknown {
  if (!record(value) || typeof value.slot !== "string" || !SLOTS.has(value.slot)) {
    throw new TypeError();
  }
  if (
    value.status === "configured" &&
    exactKeys(value, ["slot", "status", "runtimeReady"]) &&
    typeof value.runtimeReady === "boolean"
  ) {
    return { slot: value.slot, status: "configured", runtimeReady: value.runtimeReady };
  }
  if (
    value.status === "stale-draft" &&
    exactKeys(value, ["slot", "status", "reason", "selection"]) &&
    value.reason === "catalog-unavailable"
  ) {
    const selection = parseLlmSelection(value.selection);
    if (value.slot === "intervals-icu" || selection.provider !== value.slot) {
      throw new TypeError();
    }
    return {
      slot: value.slot,
      status: "stale-draft",
      reason: "catalog-unavailable",
      selection,
    };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["slot", "status", "reason"]) &&
    REASONS.has(value.reason as string)
  ) {
    return { slot: value.slot, status: "refused", reason: value.reason };
  }
  if (
    value.status === "uncertain" &&
    exactKeys(value, ["slot", "status", "reason"]) &&
    value.reason === "storage-uncertain"
  ) {
    return { slot: value.slot, status: "uncertain", reason: "storage-uncertain" };
  }
  throw new TypeError();
}

function parseCredentialRecoveryStatus(value: unknown): unknown {
  if (!record(value) || typeof value.state !== "string") throw new TypeError();
  if (
    value.state === "ready" &&
    exactKeys(value, ["state", "unverifiedEnvelopes"]) &&
    Number.isSafeInteger(value.unverifiedEnvelopes) &&
    (value.unverifiedEnvelopes as number) >= 0
  ) {
    return { state: "ready", unverifiedEnvelopes: value.unverifiedEnvelopes };
  }
  if (
    (value.state === "locked" || value.state === "missing" || value.state === "unavailable") &&
    exactKeys(value, ["state"])
  ) {
    return { state: value.state };
  }
  throw new TypeError();
}

function parseCredentialResetResult(value: unknown): unknown {
  if (!record(value) || typeof value.status !== "string") throw new TypeError();
  if (
    value.status === "reset" &&
    exactKeys(value, ["status", "keyCleanupPending"]) &&
    typeof value.keyCleanupPending === "boolean"
  ) {
    return { status: "reset", keyCleanupPending: value.keyCleanupPending };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["status", "reason"]) &&
    (value.reason === "runtime-unavailable" || value.reason === "storage-failed")
  ) {
    return { status: "refused", reason: value.reason };
  }
  throw new TypeError();
}

function parseLlmConfiguration(value: unknown): unknown {
  if (
    !record(value) ||
    !exactKeys(value, ["schemaVersion", "catalogRevision", "providers", "active"]) ||
    value.schemaVersion !== 1 ||
    !Number.isSafeInteger(value.catalogRevision) ||
    Number(value.catalogRevision) <= 0 ||
    !Array.isArray(value.providers) ||
    value.providers.length !== LLM_CATALOGUE_PROVIDER_ORDER.length
  ) {
    throw new TypeError();
  }
  const providers = value.providers.map((entry) => {
    if (
      !record(entry) ||
      typeof entry.provider !== "string" ||
      !LLM_CATALOGUE_PROVIDER_ORDER.includes(
        entry.provider as (typeof LLM_CATALOGUE_PROVIDER_ORDER)[number],
      )
    ) {
      throw new TypeError();
    }
    const hasDefaultBaseUrl = DEFAULT_ENDPOINT_PROVIDERS.has(entry.provider);
    if (
      !exactKeys(
        entry,
        hasDefaultBaseUrl
          ? ["provider", "defaultModel", "models", "defaultBaseUrl"]
          : ["provider", "defaultModel", "models"],
      ) ||
      !safeString(entry.defaultModel, 512) ||
      !Array.isArray(entry.models) ||
      entry.models.length > 256
    ) {
      throw new TypeError();
    }
    if (
      hasDefaultBaseUrl &&
      (typeof entry.defaultBaseUrl !== "string" ||
        normalizedEndpoint(entry.defaultBaseUrl) !== entry.defaultBaseUrl)
    ) {
      throw new TypeError();
    }
    const models = entry.models.map((model) => {
      if (!record(model)) throw new TypeError();
      const hasHint = Object.hasOwn(model, "hint");
      if (
        !exactKeys(model, hasHint ? ["value", "label", "hint"] : ["value", "label"]) ||
        !safeString(model.value, 512) ||
        !safeString(model.label, 512) ||
        (hasHint && !safeString(model.hint, 512))
      ) {
        throw new TypeError();
      }
      return {
        value: model.value,
        label: model.label,
        ...(hasHint ? { hint: model.hint } : {}),
      };
    });
    if (
      new Set(models.map((model) => model.value)).size !== models.length ||
      (models.length > 0 && !models.some((model) => model.value === entry.defaultModel))
    ) {
      throw new TypeError();
    }
    return {
      provider: entry.provider,
      defaultModel: entry.defaultModel,
      models,
      ...(hasDefaultBaseUrl ? { defaultBaseUrl: entry.defaultBaseUrl } : {}),
    };
  });
  if (
    new Set(providers.map((provider) => provider.provider)).size !== providers.length ||
    LLM_CATALOGUE_PROVIDER_ORDER.some(
      (provider) => !providers.some((entry) => entry.provider === provider),
    )
  ) {
    throw new TypeError();
  }
  let active: Record<string, unknown> | null = null;
  if (value.active !== null) {
    const retired = record(value.active) && value.active.kind === "retired";
    if (
      !record(value.active) ||
      !exactKeys(value.active, ["provider", "model", "kind", ...(retired ? ["replacedBy"] : [])]) ||
      typeof value.active.provider !== "string" ||
      !LLM_PROVIDERS.has(value.active.provider) ||
      !safeString(value.active.model, 512) ||
      !["listed", "retired", "custom"].includes(String(value.active.kind)) ||
      (retired && value.active.replacedBy !== null && !safeString(value.active.replacedBy, 512))
    ) {
      throw new TypeError();
    }
    active = { ...value.active };
  }
  return {
    schemaVersion: 1,
    catalogRevision: Number(value.catalogRevision),
    providers,
    active,
  };
}

function parseLlmSelectionResult(value: unknown): unknown {
  if (!record(value)) throw new TypeError();
  if (
    value.status === "configured" &&
    exactKeys(value, ["status", "runtimeReady"]) &&
    value.runtimeReady === true
  ) {
    return { status: "configured", runtimeReady: true };
  }
  if (
    value.status === "stale-draft" &&
    exactKeys(value, ["status", "reason", "selection"]) &&
    value.reason === "catalog-unavailable"
  ) {
    return {
      status: "stale-draft",
      reason: "catalog-unavailable",
      selection: parseLlmSelection(value.selection),
    };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["status", "reason"]) &&
    ["invalid-input", "credential-required", "runtime-unavailable"].includes(value.reason as string)
  ) {
    return { status: "refused", reason: value.reason };
  }
  throw new TypeError();
}

function parseChatGptLogin(value: unknown, operationId: string): unknown {
  if (!record(value)) throw new TypeError();
  if (
    value.status === "stored" &&
    exactKeys(value, ["status", "operationId"]) &&
    value.operationId === operationId
  ) {
    return { status: "stored", operationId };
  }
  if (
    value.status === "stale-draft" &&
    exactKeys(value, ["status", "operationId", "reason", "selection"]) &&
    value.operationId === operationId &&
    value.reason === "catalog-unavailable"
  ) {
    return {
      status: "stale-draft",
      operationId,
      reason: "catalog-unavailable",
      selection: parseChatGptSelection(value.selection),
    };
  }
  if (
    value.status === "refused" &&
    exactKeys(value, ["status", "operationId", "reason"]) &&
    value.operationId === operationId &&
    CHATGPT_REASONS.has(value.reason as string)
  ) {
    return { status: "refused", operationId, reason: value.reason };
  }
  throw new TypeError();
}

function parseChatGptCancel(value: unknown, operationId: string): unknown {
  if (
    !record(value) ||
    !exactKeys(value, ["status", "operationId"]) ||
    (value.status !== "cancelling" && value.status !== "not-active") ||
    value.operationId !== operationId
  ) {
    throw new TypeError();
  }
  return { status: value.status, operationId };
}

interface PreloadChatGptLoginProgress {
  readonly operationId: string;
  readonly phase: "waiting-for-browser" | "completing-sign-in";
}

function parseChatGptLoginProgress(value: unknown): PreloadChatGptLoginProgress {
  if (
    !record(value) ||
    !exactKeys(value, ["operationId", "phase"]) ||
    (value.phase !== "waiting-for-browser" && value.phase !== "completing-sign-in")
  ) {
    throw new TypeError();
  }
  return { operationId: parseChatGptOperationId(value.operationId), phase: value.phase };
}

function parseClaudeCliStatus(value: unknown): unknown {
  if (!record(value) || typeof value.state !== "string" || !CLAUDE_CLI_STATES.has(value.state)) {
    throw new TypeError();
  }
  const keys = ["state"];
  for (const field of ["email", "plan", "version"]) {
    if (Object.hasOwn(value, field)) keys.push(field);
  }
  if (
    !exactKeys(value, keys) ||
    keys.some((field) => field !== "state" && !safeString(value[field], 512))
  ) {
    throw new TypeError();
  }
  return {
    state: value.state,
    ...(Object.hasOwn(value, "email") ? { email: value.email } : {}),
    ...(Object.hasOwn(value, "plan") ? { plan: value.plan } : {}),
    ...(Object.hasOwn(value, "version") ? { version: value.version } : {}),
  };
}

function parsePaths(value: unknown): readonly string[] {
  if (!Array.isArray(value) || value.length > 256) {
    throw new TypeError();
  }
  const paths = value.map((path) => {
    if (!PlatformAbsolutePathSchema.safeParse(path).success) {
      throw new TypeError();
    }
    const slash = Math.max(path.lastIndexOf("/"), path.lastIndexOf("\\"));
    const dot = path.lastIndexOf(".");
    if (dot <= slash || !IMPORT_EXTENSIONS.has(path.slice(dot).toLowerCase())) {
      throw new TypeError();
    }
    return path;
  });
  if (new Set(paths).size !== paths.length) throw new TypeError();
  return paths;
}

function parseAttachmentAdmissions(value: unknown): readonly AttachmentAdmissionReadModel[] {
  if (!Array.isArray(value) || value.length > DESKTOP_CHAT_ATTACHMENT_SELECTION_LIMIT) {
    throw new TypeError();
  }
  return value.map((item) => AttachmentAdmissionReadModelSchema.parse(item));
}

function parsePlanningReadModel(value: unknown): unknown {
  const parsed = GetPlanningReadModelRpcResultSchema.safeParse(value);
  if (!parsed.success) throw new TypeError();
  return parsed.data;
}

function callListener<T>(call: () => T): T | undefined {
  try {
    return call();
  } catch (error) {
    queueMicrotask(() => {
      throw error;
    });
    return undefined;
  }
}

function attachmentAdmissionsOrNull(
  value: unknown,
): readonly AttachmentAdmissionReadModel[] | null {
  try {
    return parseAttachmentAdmissions(value);
  } catch {
    return null;
  }
}

let dropDisposer: (() => void) | undefined;
let chatAttachmentDropDisposer: (() => void) | undefined;
let chatAttachmentDropSequence = 0;
const openSettingsListeners = new Set<() => void>();
const updateListeners = new Set<(state: PreloadUpdateState) => void>();
const chatGptLoginProgressListeners = new Set<(progress: PreloadChatGptLoginProgress) => void>();
const desktopDocumentNavigationToken = desktopRendererNavigationToken(window.location.href);
if (desktopDocumentNavigationToken === undefined) throw new TypeError();

window.addEventListener(
  "click",
  (event) => {
    if (!event.isTrusted || event.defaultPrevented || event.button !== 0) return;
    const anchor = event
      .composedPath()
      .find((candidate): candidate is HTMLAnchorElement => candidate instanceof HTMLAnchorElement);
    if (anchor === undefined || anchor.target !== "_blank") return;
    event.preventDefault();
    ipcRenderer.send(DESKTOP_OPEN_EXTERNAL_CHANNEL, anchor.href);
  },
  true,
);

ipcRenderer.on(DESKTOP_LIFECYCLE_CHANNEL, (_event, value: unknown) => {
  if (
    !record(value) ||
    !exactKeys(value, ["generation", "status"]) ||
    !["ready", "recovering", "terminal", "closing"].includes(value.status as string) ||
    !Number.isSafeInteger(value.generation) ||
    (value.generation as number) < 1
  ) {
    return;
  }
  window.dispatchEvent(
    new CustomEvent("enduragent-lifecycle", {
      detail: { status: value.status, generation: value.generation },
    }),
  );
});

ipcRenderer.on(DESKTOP_UPDATE_STATE_CHANNEL, (_event, value: unknown) => {
  let state: PreloadUpdateState;
  try {
    state = parseUpdateState(value);
  } catch {
    return;
  }
  for (const listener of updateListeners) callListener(() => listener(parseUpdateState(state)));
});

ipcRenderer.on(DESKTOP_CHATGPT_LOGIN_PROGRESS_CHANNEL, (_event, value: unknown) => {
  let progress: PreloadChatGptLoginProgress;
  try {
    progress = parseChatGptLoginProgress(value);
  } catch {
    return;
  }
  for (const listener of chatGptLoginProgressListeners) {
    callListener(() => listener(parseChatGptLoginProgress(progress)));
  }
});

ipcRenderer.on(DESKTOP_OPEN_SETTINGS_CHANNEL, () => {
  for (const listener of openSettingsListeners) listener();
});

if (
  ipcRenderer.sendSync(DESKTOP_DOCUMENT_REGISTRATION_CHANNEL, {
    navigationToken: desktopDocumentNavigationToken,
  }) !== true
) {
  throw new TypeError();
}

contextBridge.exposeInMainWorld(
  "enduragentAuth",
  Object.freeze({
    platform: desktopPlatformProjection(),
    onOpenSettings: (listener: unknown) => {
      if (typeof listener !== "function") throw new TypeError();
      const notify = (): void => {
        listener();
      };
      openSettingsListeners.add(notify);
      return (): void => {
        openSettingsListeners.delete(notify);
      };
    },
    getDaemonConnection: (failedGeneration?: number) => {
      if (
        failedGeneration !== undefined &&
        (!Number.isSafeInteger(failedGeneration) || failedGeneration < 1)
      ) {
        throw new TypeError();
      }
      return ipcRenderer.invoke(DESKTOP_CONNECTION_CHANNEL, {
        navigationToken: desktopDocumentNavigationToken,
        ...(failedGeneration === undefined ? {} : { generation: failedGeneration }),
      });
    },
    initialSetupStatusSettled: (...args: unknown[]) => {
      if (args.length !== 1) throw new TypeError();
      const input = args[0];
      if (
        !record(input) ||
        !exactKeys(input, ["generation"]) ||
        !Number.isSafeInteger(input.generation) ||
        (input.generation as number) < 1
      ) {
        throw new TypeError();
      }
      return ipcRenderer.invoke(DESKTOP_INITIAL_SETUP_STATUS_SETTLED_CHANNEL, {
        navigationToken: desktopDocumentNavigationToken,
        generation: input.generation,
      });
    },
    ...createTimelineBridge(ipcRenderer),
    getPlanningReadModel: async () =>
      parsePlanningReadModel(await ipcRenderer.invoke(DESKTOP_PLANNING_READ_CHANNEL)),
    credentialStatuses: async () =>
      parseStatuses(await ipcRenderer.invoke(DESKTOP_CREDENTIAL_STATUS_CHANNEL)),
    retryFailedCredentials: async () =>
      parseStatuses(await ipcRenderer.invoke(DESKTOP_CREDENTIAL_RETRY_CHANNEL)),
    writeCredential: async (input: unknown) => {
      const parsed = parseCredentialWriteInput(input);
      return parseWriteResult(await ipcRenderer.invoke(DESKTOP_CREDENTIAL_WRITE_CHANNEL, parsed));
    },
    deleteCredential: async (input: unknown) => {
      const parsed = parseCredentialDeleteInput(input);
      return parseDeleteResult(await ipcRenderer.invoke(DESKTOP_CREDENTIAL_DELETE_CHANNEL, parsed));
    },
    credentialRecoveryStatus: async () =>
      parseCredentialRecoveryStatus(
        await ipcRenderer.invoke(DESKTOP_CREDENTIAL_RECOVERY_STATUS_CHANNEL),
      ),
    retryCredentialRecovery: async () =>
      parseCredentialRecoveryStatus(
        await ipcRenderer.invoke(DESKTOP_CREDENTIAL_RECOVERY_RETRY_CHANNEL),
      ),
    resetAllCredentials: async () =>
      parseCredentialResetResult(await ipcRenderer.invoke(DESKTOP_CREDENTIAL_RESET_CHANNEL)),
    llmConfiguration: async () =>
      parseLlmConfiguration(await ipcRenderer.invoke(DESKTOP_LLM_CONFIGURATION_CHANNEL)),
    applyLlmSelection: async (input: unknown) => {
      const selection = parseLlmSelection(input);
      return parseLlmSelectionResult(
        await ipcRenderer.invoke(DESKTOP_LLM_SELECTION_APPLY_CHANNEL, selection),
      );
    },
    chatgptStatus: async () =>
      parseChatGptStatus(await ipcRenderer.invoke(DESKTOP_CHATGPT_STATUS_CHANNEL)),
    chatgptLogin: async (input: unknown) => {
      const request = parseChatGptLoginInput(input);
      return parseChatGptLogin(
        await ipcRenderer.invoke(DESKTOP_CHATGPT_LOGIN_CHANNEL, request),
        request.operationId,
      );
    },
    cancelChatgptLogin: async (input: unknown) => {
      const operationId = parseChatGptOperationId(input);
      return parseChatGptCancel(
        await ipcRenderer.invoke(DESKTOP_CHATGPT_LOGIN_CANCEL_CHANNEL, { operationId }),
        operationId,
      );
    },
    onChatgptLoginProgress: (listener: unknown) => {
      if (typeof listener !== "function") throw new TypeError();
      const typedListener = listener as (progress: PreloadChatGptLoginProgress) => void;
      chatGptLoginProgressListeners.add(typedListener);
      let active = true;
      return (): void => {
        if (!active) return;
        active = false;
        chatGptLoginProgressListeners.delete(typedListener);
      };
    },
    claudeCliStatus: async () =>
      parseClaudeCliStatus(await ipcRenderer.invoke(DESKTOP_CLAUDE_CLI_STATUS_CHANNEL)),
    claudeCliRecheck: async () =>
      parseClaudeCliStatus(await ipcRenderer.invoke(DESKTOP_CLAUDE_CLI_RECHECK_CHANNEL)),
    ...createIntervalsSignInBridge(ipcRenderer),
    ...createOpenRouterSignInBridge(ipcRenderer, parseLlmSelection),
    ...createFreeCoachBridge(ipcRenderer),
    submitAthleteFeedback: async (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      if (!record(input) || !exactKeys(input, ["text"]) || typeof input.text !== "string") {
        throw new TypeError();
      }
      return parseAthleteFeedbackResult(
        await ipcRenderer.invoke(DESKTOP_ATHLETE_FEEDBACK_CHANNEL, { text: input.text }),
      );
    },
    setAppearance: (input: unknown, ...args: unknown[]) => {
      requireZeroArguments(args);
      const appearance = parseDesktopAppearance(input);
      if (appearance === undefined) throw new TypeError();
      ipcRenderer.send(DESKTOP_APPEARANCE_CHANNEL, appearance);
    },
    chooseImportFiles: async () =>
      parsePaths(await ipcRenderer.invoke(DESKTOP_CHOOSE_IMPORT_FILES_CHANNEL)),
    chooseChatAttachments: async (...args: unknown[]) => {
      requireZeroArguments(args);
      return parseAttachmentAdmissions(
        await ipcRenderer.invoke(DESKTOP_CHAT_ATTACHMENT_PICK_CHANNEL),
      );
    },
    pasteChatAttachment: async (...args: unknown[]) => {
      requireZeroArguments(args);
      return parseAttachmentAdmissions(
        await ipcRenderer.invoke(DESKTOP_CHAT_ATTACHMENT_PASTE_CHANNEL),
      );
    },
    exportTrainingFile: async (input: unknown) => {
      const request = parseTrainingExportRequest(input);
      return parseTrainingExportResult(
        await ipcRenderer.invoke(DESKTOP_TRAINING_EXPORT_CHANNEL, request),
      );
    },
    ...createUpdateBridge(ipcRenderer, parseUpdateState),
    ...createSettingsBridges(ipcRenderer),
    onUpdateState: (listener: unknown) => {
      if (typeof listener !== "function") throw new TypeError();
      const typedListener = listener as (state: PreloadUpdateState) => void;
      updateListeners.add(typedListener);
      let active = true;
      return (): void => {
        if (!active) return;
        active = false;
        updateListeners.delete(typedListener);
      };
    },
    onDroppedImportFiles: (listener: unknown) => {
      if (typeof listener !== "function" || dropDisposer !== undefined) throw new TypeError();
      const onDrop = (event: DragEvent): void => {
        event.preventDefault();
        const paths = Array.from(event.dataTransfer?.files ?? [])
          .map((file) => webUtils.getPathForFile(file))
          .filter((path) => path.length > 0);
        if (paths.length > 0) listener(paths);
      };
      const onDragOver = (event: DragEvent): void => event.preventDefault();
      window.addEventListener("dragover", onDragOver);
      window.addEventListener("drop", onDrop);
      const dispose = (): void => {
        window.removeEventListener("dragover", onDragOver);
        window.removeEventListener("drop", onDrop);
        if (dropDisposer === dispose) dropDisposer = undefined;
      };
      dropDisposer = dispose;
      return dispose;
    },
    onDroppedChatAttachments: (listener: unknown) => {
      if (typeof listener !== "function" || chatAttachmentDropDisposer !== undefined) {
        throw new TypeError();
      }
      const onDrop = (event: DragEvent): void => {
        const target = event.target;
        if (
          !(target instanceof Element) ||
          target.closest("[data-chat-attachment-dropzone]") === null
        ) {
          return;
        }
        event.preventDefault();
        const paths = Array.from(event.dataTransfer?.files ?? [])
          .map((file) => webUtils.getPathForFile(file))
          .filter((path) => PlatformAbsolutePathSchema.safeParse(path).success)
          .slice(0, DESKTOP_CHAT_ATTACHMENT_SELECTION_LIMIT);
        if (paths.length === 0) return;
        const operationId = `drop-${++chatAttachmentDropSequence}`;
        if (callListener(() => listener({ phase: "started", operationId })) !== true) return;
        void ipcRenderer.invoke(DESKTOP_CHAT_ATTACHMENT_DROP_CHANNEL, paths).then(
          (value) => {
            const results = attachmentAdmissionsOrNull(value);
            callListener(() => listener({ phase: "settled", operationId, results }));
          },
          () => callListener(() => listener({ phase: "settled", operationId, results: null })),
        );
      };
      const onDragOver = (event: DragEvent): void => {
        const target = event.target;
        if (
          target instanceof Element &&
          target.closest("[data-chat-attachment-dropzone]") !== null
        ) {
          event.preventDefault();
        }
      };
      window.addEventListener("dragover", onDragOver);
      window.addEventListener("drop", onDrop);
      const dispose = (): void => {
        window.removeEventListener("dragover", onDragOver);
        window.removeEventListener("drop", onDrop);
        if (chatAttachmentDropDisposer === dispose) chatAttachmentDropDisposer = undefined;
      };
      chatAttachmentDropDisposer = dispose;
      return dispose;
    },
  }),
);
