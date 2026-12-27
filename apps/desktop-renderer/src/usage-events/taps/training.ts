import {
  PlanCalendarFtpAnswerSchema,
  PlanCalendarRideDecisionSchema,
} from "@enduragent/coach-contract";
import type { UsageEventRecorder } from "../types";
import type { CoachCallFields, CoachCallObserver } from "./types";

const FTP_ANSWER_KEPT: ReadonlySet<unknown> = new Set(["none", "written"]);

export function createTrainingTap(recorder: UsageEventRecorder): CoachCallObserver {
  const calendarAnswered = (request: CoachCallFields, result: CoachCallFields | undefined) => {
    switch (request.action) {
      case "decide-ride": {
        const decision = PlanCalendarRideDecisionSchema.safeParse(request.decision);
        if (result?.status !== "ride" || !decision.success) return;
        recorder.record({
          name: "ride_match_decided",
          properties: { decision: decision.data.kind },
        });
        return;
      }
      case "save-note":
        if (result?.status !== "review") return;
        recorder.record({ name: "note_saved", properties: { on: "ride" } });
        return;
      case "ftp-answer": {
        const answer = PlanCalendarFtpAnswerSchema.safeParse(request.answer);
        if (result?.status !== "ftp" || !FTP_ANSWER_KEPT.has(result.outcome)) return;
        if (!answer.success) return;
        recorder.record({ name: "ftp_proposal_answered", properties: { answer: answer.data } });
        return;
      }
    }
  };

  return (method, request, outcome) => {
    if (request === undefined) return;
    const result = outcome.status === "fulfilled" ? outcome.result : undefined;
    if (method === "custom_workouts") {
      if (request.action === "keep" && result?.status === "kept") {
        recorder.record({ name: "custom_workout_decided", properties: { decision: "keep" } });
      }
      if (request.action === "restore" && result?.status === "restored") {
        recorder.record({ name: "custom_workout_decided", properties: { decision: "restore" } });
      }
      return;
    }
    if (method !== "plan.calendar") return;
    if (request.action === "write-verdict" && request.event === "asks-again") {
      recorder.record({ name: "verdict_rewrite_requested" });
      return;
    }
    calendarAnswered(request, result);
  };
}
