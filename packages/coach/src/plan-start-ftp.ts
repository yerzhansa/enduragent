import {
  PlanCreationFtpChoiceSchema,
  type PlanCalendarStartFtp,
  type PlanCalendarStartFtpFailure,
} from "@enduragent/coach-contract";
import {
  readWeekDelivery,
  writeIfUnchanged,
  type PlanStartFtpBasis,
} from "@enduragent/engine/calendar";
import { createPlanCalendarMirrorRepository } from "@enduragent/kernel/planning";
import type { SqlStore } from "@enduragent/kernel/store";
import { z } from "zod";
import type { IcuRideSettings, IcuSportSettingsPort } from "./one-ftp-icu.js";

export interface PlanStartFtpChoice {
  readonly watts: number;
  readonly basis: PlanStartFtpBasis;
}

export type PlanStartFtpStep =
  | { readonly kind: "written"; readonly settings: IcuRideSettings }
  | { readonly kind: "icu-has"; readonly watts: number }
  | { readonly kind: "failed"; readonly cause: PlanCalendarStartFtpFailure };

export type PlanStartFtpOutcome =
  | { readonly kind: "written" | "icu-has"; readonly watts: number }
  | { readonly kind: "by-feel" };

export type PlanStartFtpRecord =
  | PlanStartFtpOutcome
  | { readonly kind: "attempted"; readonly watts: number };

export interface PlanStartFtpAttempt {
  readonly made: boolean;
  readonly record: () => Promise<void>;
}

const RevisionSchema = z.object({ answeredSummaries: z.array(z.object({ answer: z.unknown() })) });
const FtpAnswerSchema = z.object({ kind: z.literal("ftp"), ftp: PlanCreationFtpChoiceSchema });
const FailureSchema = z.object({ cause: z.object({ kind: z.string() }) });
const OutcomeRowSchema = z.discriminatedUnion("outcome", [
  z.object({
    outcome: z.enum(["attempted", "written", "icu-has"]),
    watts: z.number().int().min(1),
  }),
  z.object({ outcome: z.literal("by-feel"), watts: z.null() }),
]);

export function startChoiceOf(snapshot: unknown): PlanStartFtpChoice | null {
  const revision = RevisionSchema.safeParse(snapshot);
  const answer = (revision.success ? revision.data.answeredSummaries : []).flatMap((summary) => {
    const parsed = FtpAnswerSchema.safeParse(summary.answer);
    return parsed.success ? [parsed.data] : [];
  })[0];
  switch (answer?.ftp.kind) {
    case "eftp":
      return { watts: answer.ftp.watts, basis: "plan-estimate" };
    case "typed":
      return { watts: answer.ftp.watts, basis: "plan-typed" };
    default:
      return null;
  }
}

export async function readPlanStartChoice(
  store: SqlStore,
  planId: string,
): Promise<PlanStartFtpChoice | null> {
  const row = await store.get(
    `SELECT revision.snapshot_json FROM planning_plan AS plan
JOIN plan_revision AS revision
  ON revision.plan_id = plan.plan_id AND revision.revision_number = plan.current_revision_number
WHERE plan.plan_id = ?`,
    [planId],
  );
  return typeof row?.snapshot_json === "string"
    ? startChoiceOf(JSON.parse(row.snapshot_json))
    : null;
}

async function readPendingStartFtp(
  store: SqlStore,
  planId: string,
): Promise<PlanStartFtpChoice | null> {
  const delivery = await readWeekDelivery(createPlanCalendarMirrorRepository(store), planId);
  return delivery.kind === "waiting-for-first-approve" ? readPlanStartChoice(store, planId) : null;
}

async function liveIcuWatts(input: StartFtpReadInput): Promise<number | null> {
  try {
    return (await input.icu.readRide()).ftpWatts;
  } catch {
    return input.storeWatts();
  }
}

export interface StartFtpReadInput {
  readonly store: SqlStore;
  readonly icu: IcuSportSettingsPort;
  readonly storeWatts: () => Promise<number | null>;
}

export async function pendingStartFtpBlock(
  store: SqlStore,
  planId: string,
  icuWatts: () => Promise<number | null>,
): Promise<PlanCalendarStartFtp | null> {
  const choice = await readPendingStartFtp(store, planId);
  if (choice === null) return null;
  const watts = await icuWatts();
  const own =
    watts === choice.watts && triedToSet(await readPlanStartRecord(store, planId), choice);
  return startFtpBlock(choice, own ? null : watts);
}

export async function readStartFtp(
  input: StartFtpReadInput,
  planId: string,
): Promise<PlanCalendarStartFtp | null> {
  return pendingStartFtpBlock(input.store, planId, () => liveIcuWatts(input));
}

export function startFtpBlock(
  choice: PlanStartFtpChoice,
  icuWatts: number | null,
): PlanCalendarStartFtp {
  return icuWatts === null
    ? { kind: "sets", watts: choice.watts }
    : { kind: "icu-has", watts: icuWatts, chosenWatts: choice.watts };
}

export function startFtpFailure(error: unknown): PlanCalendarStartFtpFailure {
  const parsed = FailureSchema.safeParse(error);
  switch (parsed.success ? parsed.data.cause.kind : null) {
    case "NotFound":
      return "no-ride";
    case "Unauthorized":
    case "Forbidden":
      return "signed-out";
    default:
      return "no-answer";
  }
}

function found(settings: IcuRideSettings): PlanStartFtpStep | null {
  return settings.ftpWatts === null ? null : { kind: "icu-has", watts: settings.ftpWatts };
}

function settledOn(settings: IcuRideSettings, watts: number): PlanStartFtpStep | null {
  return settings.ftpWatts === watts ? { kind: "written", settings } : found(settings);
}

export async function setPlanStartFtp(
  icu: IcuSportSettingsPort,
  watts: number,
  attempt: PlanStartFtpAttempt,
): Promise<PlanStartFtpStep> {
  let failure: unknown = null;
  let recording: Promise<void> = Promise.resolve();
  const noting = async <T>(run: () => Promise<T>): Promise<T> => {
    try {
      return await run();
    } catch (error) {
      failure = error;
      throw error;
    }
  };
  const failed = (): PlanStartFtpStep => ({ kind: "failed", cause: startFtpFailure(failure) });
  const result = await writeIfUnchanged<IcuRideSettings, IcuRideSettings>({
    read: () => noting(() => icu.readRide()),
    alreadyWritten: (current) => current.ftpWatts === watts,
    stillAsSeen: (current) => current.ftpWatts === null,
    write: async (current) => {
      recording = attempt.record();
      await recording;
      return noting(() => icu.writeRideFtp({ settings: current, watts }));
    },
  });
  await recording;
  switch (result.kind) {
    case "read-failed":
      return failed();
    case "unchanged":
      return attempt.made
        ? { kind: "written", settings: result.current }
        : (found(result.current) ?? failed());
    case "changed":
      return found(result.current) ?? failed();
    case "written":
      if (result.written.ftpWatts === watts) return { kind: "written", settings: result.written };
      break;
    case "write-failed":
      break;
  }
  try {
    return settledOn(await icu.readRide(), watts) ?? failed();
  } catch {
    return failed();
  }
}

export async function savePlanStartRecord(
  store: SqlStore,
  planId: string,
  record: PlanStartFtpRecord,
  decidedAtMs: number,
): Promise<void> {
  await store.run(
    `INSERT INTO plan_start_ftp (plan_id,outcome,watts,decided_at_ms) VALUES (?,?,?,?)
ON CONFLICT(plan_id) DO UPDATE SET
  outcome=excluded.outcome,
  watts=excluded.watts,
  decided_at_ms=excluded.decided_at_ms`,
    [planId, record.kind, record.kind === "by-feel" ? null : record.watts, decidedAtMs],
  );
}

export function triedToSet(record: PlanStartFtpRecord | null, choice: PlanStartFtpChoice): boolean {
  return (
    (record?.kind === "attempted" || record?.kind === "written") && record.watts === choice.watts
  );
}

export async function readPlanStartRecord(
  store: SqlStore,
  planId: string,
): Promise<PlanStartFtpRecord | null> {
  const row = await store.get("SELECT outcome, watts FROM plan_start_ftp WHERE plan_id=?", [
    planId,
  ]);
  if (row === undefined) return null;
  const parsed = OutcomeRowSchema.parse(row);
  return parsed.outcome === "by-feel"
    ? { kind: "by-feel" }
    : { kind: parsed.outcome, watts: parsed.watts };
}

export function startFtpOutcomeDetail(
  choice: PlanStartFtpChoice,
  outcome: PlanStartFtpRecord | null,
): string {
  switch (outcome?.kind) {
    case undefined:
    case "attempted":
      return `${choice.watts} W, not set: the Plan ended before you approved it`;
    case "written":
      return `${outcome.watts} W, set in intervals.icu when you approved your Plan`;
    case "icu-has":
      return `${outcome.watts} W from intervals.icu`;
    case "by-feel":
      return "None for now, targets by feel";
  }
}
