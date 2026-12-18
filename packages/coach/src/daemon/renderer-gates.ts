import { ChatActParamsSchema, FreeCoachWindowEventSchema } from "@enduragent/coach-contract";

const RENDERER_SESSION_FIELDS: ReadonlySet<string> = new Set([
  "historyTokenBudgetRatio",
  "idleMinutes",
  "dailyResetHour",
  "resetArchiveRetentionDays",
  "timezone",
]);

function plainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function rendererRuntimePatchAllowed(value: unknown): boolean {
  if (!plainRecord(value)) return false;
  if (Object.keys(value).some((key) => key !== "intervals" && key !== "session")) return false;
  if (value.intervals !== undefined) {
    if (
      !plainRecord(value.intervals) ||
      Object.keys(value.intervals).some((key) => key !== "athlete_id")
    ) {
      return false;
    }
  }
  if (value.session !== undefined) {
    if (!plainRecord(value.session)) return false;
    if (Object.keys(value.session).some((key) => !RENDERER_SESSION_FIELDS.has(key))) return false;
  }
  return true;
}

function rendererChatActionAllowed(value: unknown): boolean {
  const params = ChatActParamsSchema.safeParse(value);
  if (!params.success) return false;
  const { action } = params.data;
  return action.kind !== "free-coach" || FreeCoachWindowEventSchema.safeParse(action.event).success;
}

export function rendererParamsAllowed(method: string, params: unknown): boolean {
  if (method === "configureRuntime") return rendererRuntimePatchAllowed(params);
  if (method === "chat.act") return rendererChatActionAllowed(params);
  return true;
}
