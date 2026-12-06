import type { PlanCreationChange, PlanCreationChangeResult } from "@enduragent/engine";
import { createPlanChangeEventSourceReader } from "../../../../packages/coach/src/plan-change-event-source-reader.js";
import { planCreationPort } from "../../../../packages/coach/src/desktop-plan-creation-rules.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

export interface SyncedRace {
  readonly id: number;
  readonly name: string;
  readonly start_date_local: string;
  readonly category: "RACE_A" | "RACE_B" | "RACE_C";
}

export function syncRaces(backend: PlanCreationBackend, races: readonly SyncedRace[]): void {
  const reader = createPlanChangeEventSourceReader({
    calendarConnected: () => true,
    readLatest: () => ({ planned_workouts: [...races] }),
  });
  backend.readSyncedEventCandidates = () => reader.read();
}

export class ScriptedCoachChanges {
  readonly results: PlanCreationChangeResult[] = [];
  private readonly changes = new Map<string, PlanCreationChange>();
  private lastAthleteText: string | null = null;
  private commands = 0;

  onMessage(text: string, change: PlanCreationChange): void {
    this.changes.set(text, change);
  }

  wrap(base: DesktopFixtureScript): DesktopFixtureScript {
    const call = async (method: string, params: unknown) =>
      JSON.parse((await base.onRequest({ method, params }))[0] ?? "null");
    const port = planCreationPort(
      {
        "plan_creation.start": (params) => call("plan_creation.start", params),
        "plan_creation.set": (params) => call("plan_creation.set", params),
        readCard: async () => (await call("listPlanningRequests", {})).planCreation,
      },
      () => `scripted-coach-change-${++this.commands}`,
    );
    return {
      ...base,
      onRequest: async (value) => {
        const request = value as { readonly method: string; readonly params: unknown };
        if (request.method === "enqueueChatMessage")
          this.lastAthleteText = (request.params as { readonly text: string }).text;
        return base.onRequest(value);
      },
      onStreamRequest: async (value, emitFrame) => {
        if (base.onStreamRequest === undefined)
          throw new TypeError("Plan creation backend streams every Coach turn");
        const request = value as { readonly method: string };
        const change =
          request.method === "resumeChatQueue" && this.lastAthleteText !== null
            ? this.changes.get(this.lastAthleteText)
            : undefined;
        if (change === undefined) return base.onStreamRequest(value, emitFrame);
        this.lastAthleteText = null;
        const result = await port.change(change);
        this.results.push(result);
        return base.onStreamRequest(value, (frame) => {
          const event = JSON.parse(frame) as { readonly type?: string; readonly turnId?: string };
          if (event.type === "final-text" && result.status === "changed")
            emitFrame(JSON.stringify({ type: "plan-creation-opened", turnId: event.turnId }));
          emitFrame(frame);
        });
      },
    };
  }
}
