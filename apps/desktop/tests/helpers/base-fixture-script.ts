import type { AthleteState } from "@enduragent/coach-contract";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import { PLAN_QA_ATHLETE_STATE } from "./inspection-athlete-states.js";

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

export function createBaseFixtureScript(
  athleteState: AthleteState = PLAN_QA_ATHLETE_STATE,
): DesktopFixtureScript {
  return {
    onRequest(value) {
      const request = value as { readonly method: string };
      if (request.method === "getSetupStatus") {
        return response({
          schemaVersion: 1,
          durableTrainingData: true,
        });
      }
      if (request.method === "getAthleteState") {
        return response(athleteState);
      }
      if (request.method === "getRuntimeConfig") {
        return response({
          schemaVersion: 3,
          llm: { provider: "codex-agent", model: "fixture", credential_configured: true },
          intervals: {
            athlete_id: "0",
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
      }
      if (request.method === "getUnitsPreference")
        return response({ value: "metric", source: "default" });
      if (request.method === "getChatQueue")
        return response({ schemaVersion: 1, revision: 0, items: [] });
      if (request.method === "hasSession") return response({ hasSession: false });
      if (request.method === "getCoachDecision") return response({ decision: null });
      if (request.method === "getTranscriptPage") {
        return response({ schemaVersion: 1, status: "page", turns: [], nextCursor: null });
      }
      if (request.method === "getSpendSummary") {
        return response({
          schemaVersion: 1,
          status: "available",
          timezone: "UTC",
          currency: "USD",
          today: { date: "1998-08-22", amountUsd: 0, capUsd: null },
          month: { month: "1998-08", amountUsd: 0 },
        });
      }
      throw new TypeError(`unexpected fixture method ${request.method}`);
    },
  };
}
