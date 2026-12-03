import type { PlatformImportArtifact } from "@enduragent/kernel/ingest";
import type { HttpPort, HttpResponse } from "@enduragent/kernel/ports";
import type { SyncBudget } from "@enduragent/kernel/store";
import { validateBudget } from "./http.js";
import { mapActivityLanding } from "./landing.js";
import { decodeActivityRow, endpointUrl, readJsonBody, rowInstant } from "./source-requests.js";
import type {
  ActivityCheckFailure,
  ActivityPresence,
  IntervalsIcuCaptureSource,
  IntervalsIcuSourceOptions,
} from "./types.js";

const NOT_FOUND = /^Activity (.+) not found$/u;
const STOPS_CHECKING: ReadonlySet<ActivityCheckFailure> = new Set([
  "request",
  "status",
  "not-found-shape",
  "budget",
]);

function jsonObject(response: HttpResponse): Record<string, unknown> | null {
  try {
    const body = readJsonBody(response);
    return body !== null && typeof body === "object" && !Array.isArray(body)
      ? (body as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

export function isActivityNotFound(response: HttpResponse, externalId: string): boolean {
  const body = jsonObject(response);
  return (
    response.status === 404 &&
    body !== null &&
    body.status === 404 &&
    typeof body.error === "string" &&
    NOT_FOUND.exec(body.error)?.[1] === externalId
  );
}

export function createActivityPresenceCheck(
  options: IntervalsIcuSourceOptions,
): Pick<IntervalsIcuCaptureSource, "confirmActivities"> {
  async function land(body: Record<string, unknown>): Promise<PlatformImportArtifact | null> {
    try {
      const { row, identity, normalized } = decodeActivityRow(body, options.acl);
      const archiveInstant = rowInstant(identity.startUtc);
      const archive = await options.archive.writeSnapshot(row, archiveInstant);
      return await mapActivityLanding({ normalized, archiveInstant, archive });
    } catch {
      return null;
    }
  }

  async function check(
    http: HttpPort,
    externalId: string,
    budget: SyncBudget,
  ): Promise<ActivityPresence> {
    let response: HttpResponse;
    try {
      await options.sleep(options.minRequestIntervalMs, budget.signal);
      options.attemptLedger?.charge("store", "store:activities");
      response = await http.fetch({
        method: "GET",
        url: endpointUrl(`/api/v1/activity/${encodeURIComponent(externalId)}`),
      });
    } catch {
      return { kind: "unconfirmed", externalId, reason: "request" };
    }
    if (isActivityNotFound(response, externalId)) return { kind: "deleted", externalId };
    if (response.status === 404) {
      return { kind: "unconfirmed", externalId, reason: "not-found-shape" };
    }
    if (response.status !== 200) return { kind: "unconfirmed", externalId, reason: "status" };
    const body = jsonObject(response);
    if (body === null || body.id !== externalId) {
      return { kind: "unconfirmed", externalId, reason: "answer" };
    }
    return { kind: "present", externalId, platform: await land(body) };
  }

  async function confirmActivities(
    externalIds: readonly string[],
    budget: SyncBudget,
  ): Promise<readonly ActivityPresence[]> {
    validateBudget(budget);
    const http = options.httpFactory({
      outer: budget.signal,
      perRequestTimeoutMs: budget.perRequestTimeoutMs,
    });
    const answers: ActivityPresence[] = [];
    let stopped: ActivityCheckFailure | null = null;
    for (const [index, externalId] of externalIds.entries()) {
      const open =
        index < budget.maxRequests &&
        !budget.signal.aborted &&
        budget.clock.monotonicNow() < budget.deadlineMonotonicMs;
      if (stopped === null && !open) stopped = "budget";
      if (stopped !== null) {
        answers.push({ kind: "unconfirmed", externalId, reason: stopped });
        continue;
      }
      const answer = await check(http, externalId, budget);
      answers.push(answer);
      if (answer.kind === "unconfirmed" && STOPS_CHECKING.has(answer.reason))
        stopped = answer.reason;
    }
    return answers;
  }

  return { confirmActivities };
}
