import { z } from "zod";
import {
  CHAT_ATTACHMENT_LIMITS,
  ChatAttachmentComposerReadModelSchema,
  ChatAttachmentReferenceSchema,
} from "./chat-attachment.js";
import { AttachmentIdsSchema } from "./chat-queue.js";
import {
  MAX_TIMELINE_PAGE_ENTRIES,
  TimelineLocalDaySchema,
  TimelinePageItemSchema,
} from "./coach-timeline.js";
import { FreeCoachEventSchema, FreeCoachViewSchema } from "./free-coach.js";
import { LlmProviderSchema } from "./llm-provider.js";
import { PlanChangeModelSchema } from "./plan-change.js";
import {
  DecidedPlanChangeSchema,
  ListPlansResultSchema,
  type ListPlansResult,
} from "./planning-read.js";
import { AgentErrorKindSchema, HeldTurnFailureKindSchema } from "./turn-event.js";

const Id = z.string().min(1).max(512);
const Count = z.number().int().min(0);
const Seconds = z.number().int().min(0).max(31_536_000);
const Amount = z.number().min(0).max(100_000);
const TimelineSeq = TimelinePageItemSchema.shape.seq;
const DesktopChat = z.literal("desktop");

export const CHAT_WATCH_NOTIFICATION_METHOD = "coach.chatWatch" as const;
export const CHAT_WATCH_TICK_MS = 15_000;

export const ChatWatchParamsSchema = z.object({ chatId: DesktopChat }).strict();
export type ChatWatchParams = z.infer<typeof ChatWatchParamsSchema>;

export const ChatWatchResultSchema = z.object({ ended: z.enum(["closing", "replaced"]) }).strict();
export type ChatWatchResult = z.infer<typeof ChatWatchResultSchema>;

const MessageContent = {
  text: z.string(),
  attachments: z
    .array(ChatAttachmentReferenceSchema)
    .max(CHAT_ATTACHMENT_LIMITS.attachmentsPerMessage),
};

export const WaitingItemSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("message"),
      submissionId: Id,
      ...MessageContent,
      answersQuestionId: Id.nullable(),
    })
    .strict(),
  z.object({ kind: z.literal("option"), questionId: Id }).strict(),
]);
export type WaitingItem = z.infer<typeof WaitingItemSchema>;

export const ReplyMessageSchema = z.object({ messageId: Id, ...MessageContent }).strict();
export type ReplyMessage = z.infer<typeof ReplyMessageSchema>;

export const RunningReplySchema = z
  .object({
    turnId: Id,
    messages: z.array(ReplyMessageSchema),
    text: z.string(),
    activity: z.enum(["thinking", "reading-data", "checking-plan", "preparing-workout"]),
    stopError: z.boolean(),
  })
  .strict();
export type RunningReply = z.infer<typeof RunningReplySchema>;

export const StoppedReplySchema = z
  .object({
    turnId: Id,
    messages: z.array(ReplyMessageSchema),
    text: z.string(),
    reason: z.enum(["stopped", "app-closed", "not-saved", ...AgentErrorKindSchema.options]),
    partWritten: z.literal(true).optional(),
    savedNote: z.literal(true).optional(),
  })
  .strict();
export type StoppedReply = z.infer<typeof StoppedReplySchema>;

export const SendingStateSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("ready"), capReachedUsd: z.number().positive().nullable() }).strict(),
  z.object({ kind: z.literal("no-ai") }).strict(),
  z
    .object({
      kind: z.literal("ai-refused"),
      failure: HeldTurnFailureKindSchema,
      provider: LlmProviderSchema,
    })
    .strict(),
  z
    .object({
      kind: z.literal("spend-cap"),
      capUsd: z.number().positive(),
      opensAt: z.string().datetime(),
    })
    .strict(),
]);
export type SendingState = z.infer<typeof SendingStateSchema>;

export const AiCheckViewSchema = z
  .object({
    provider: LlmProviderSchema,
    status: z.enum([
      "checking",
      "works",
      "auth",
      "billing",
      "model",
      "not-answering",
      "refused",
      "unreachable",
    ]),
  })
  .strict();
export type AiCheckView = z.infer<typeof AiCheckViewSchema>;

export const OpenQuestionSchema = z
  .object({
    questionId: Id,
    entrySeq: TimelineSeq,
    answer: z.enum(["open", "option-waiting", "message-waiting"]),
    optionId: Id.nullable(),
  })
  .strict();
export type OpenQuestion = z.infer<typeof OpenQuestionSchema>;

export const PlanPlaceSchema = z
  .object({ changeId: Id.nullable(), afterSeq: Count.nullable() })
  .strict();
export type PlanPlace = z.infer<typeof PlanPlaceSchema>;

export const WaitingCardSchema = z
  .object({
    seq: TimelineSeq.nullable(),
    card: z.enum([
      "workout",
      "plan-change",
      "today-choice",
      "question",
      "plan-creation",
      "morning-check",
      "missed-workout",
      "sync-problem",
    ]),
  })
  .strict();
export type WaitingCard = z.infer<typeof WaitingCardSchema>;

const PowerUnitSchema = z.enum(["watts", "percent_ftp", "zone"]);

const WorkoutSingleStepSchema = z
  .object({
    kind: z.literal("step"),
    label: z.string().min(1).nullable(),
    seconds: Seconds,
    intent: z.enum(["warmup", "work", "recovery", "cooldown", "steady"]),
    target: z.discriminatedUnion("kind", [
      z
        .object({ kind: z.literal("steady"), unit: PowerUnitSchema, low: Amount, high: Amount })
        .strict(),
      z
        .object({ kind: z.literal("ramp"), unit: PowerUnitSchema, from: Amount, to: Amount })
        .strict(),
      z.object({ kind: z.literal("free") }).strict(),
      z.object({ kind: z.literal("max") }).strict(),
    ]),
    cadenceRpm: z.object({ low: Amount, high: Amount }).strict().nullable(),
  })
  .strict();

export type WorkoutStepView =
  | z.infer<typeof WorkoutSingleStepSchema>
  | { readonly kind: "repeat"; readonly times: number; readonly steps: readonly WorkoutStepView[] };

export const WorkoutStepViewSchema: z.ZodType<WorkoutStepView> = z.discriminatedUnion("kind", [
  WorkoutSingleStepSchema,
  z
    .object({
      kind: z.literal("repeat"),
      times: z.number().int().min(1).max(100),
      steps: z.array(z.lazy(() => WorkoutStepViewSchema)).min(1),
    })
    .strict(),
]);

export const WorkoutFactsSchema = z
  .object({
    name: z.string().min(1).max(512),
    date: TimelineLocalDaySchema,
    durationSeconds: Seconds,
    trainingLoad: Amount.nullable(),
    description: z.string().min(1).nullable(),
    power: z.object({ unit: PowerUnitSchema, low: Amount, high: Amount }).strict().nullable(),
    steps: z.array(WorkoutStepViewSchema),
  })
  .strict();
export type WorkoutFacts = z.infer<typeof WorkoutFactsSchema>;

const WorkoutDeliverySchema = z.enum([
  "not-tried",
  "sent",
  "refused",
  "not-connected",
  "unreachable",
  "unknown",
]);
export type WorkoutDelivery = z.infer<typeof WorkoutDeliverySchema>;

export const WorkoutCardItemSchema = z
  .object({
    id: Id,
    change: z.enum(["create", "change", "delete"]),
    sport: z.enum(["cycling", "strength"]).nullable(),
    before: WorkoutFactsSchema.nullable(),
    after: WorkoutFactsSchema.nullable(),
    mismatch: z.object({ askedSeconds: Seconds, stepsSeconds: Seconds }).strict().nullable(),
    delivery: WorkoutDeliverySchema,
  })
  .strict();
export type WorkoutCardItem = z.infer<typeof WorkoutCardItemSchema>;

export const SameDayChoiceSchema = z.enum(["alongside", "replace"]);
export type SameDayChoice = z.infer<typeof SameDayChoiceSchema>;

const PlanRideOnDaySchema = z
  .object({
    date: TimelineLocalDaySchema,
    name: z.string().min(1),
    durationSeconds: Seconds.nullable(),
  })
  .strict();

export const WorkoutCardViewSchema = z
  .object({
    setId: Id,
    revision: Count,
    entrySeq: TimelineSeq.nullable(),
    workouts: z.array(WorkoutCardItemSchema).min(1),
    sameDay: z
      .object({ planRides: z.array(PlanRideOnDaySchema).min(1), choice: SameDayChoiceSchema })
      .strict()
      .optional(),
    state: z.discriminatedUnion("kind", [
      z.object({ kind: z.literal("updating") }).strict(),
      z.discriminatedUnion("note", [
        z
          .object({
            kind: z.literal("ready"),
            note: z.enum(["none", "changed", "not-connected", "unreachable"]),
          })
          .strict(),
        z
          .object({
            kind: z.literal("ready"),
            note: z.literal("day-changed"),
            newOnDay: z.array(
              z
                .object({
                  date: TimelineLocalDaySchema,
                  name: z.string().min(1),
                  durationSeconds: Seconds.nullable(),
                })
                .strict(),
            ),
          })
          .strict(),
      ]),
      z.object({ kind: z.literal("sending"), done: Count }).strict(),
      z.object({ kind: z.literal("partial"), done: Count }).strict(),
      z
        .object({
          kind: z.literal("unsure"),
          cause: z.enum(["answer-lost", "app-closed"]),
          checking: z.enum(["dismiss", "check-again"]).nullable(),
        })
        .strict(),
      z
        .object({
          kind: z.literal("expired"),
          cause: z.enum(["past", "day-passed", "not-ours", "deleted", "account-changed"]),
        })
        .strict(),
    ]),
  })
  .strict();
export type WorkoutCardView = z.infer<typeof WorkoutCardViewSchema>;

const { calendarConnected, changesPaused, creation, active } = ListPlansResultSchema.shape;

export const ChatPlanSchema = z
  .object({
    calendarConnected,
    changesPaused,
    creation,
    active: active.unwrap().omit({ supportingEventCandidates: true }).nullable(),
    pending: z.array(PlanChangeModelSchema),
    decided: z.array(DecidedPlanChangeSchema),
  })
  .strict();
export type ChatPlan = z.infer<typeof ChatPlanSchema>;

type PlanChangeIntentKind = ListPlansResult["changes"][number]["intent"]["kind"];

const CALENDAR_CONFIRMS: ReadonlySet<PlanChangeIntentKind> = new Set([
  "life-happened",
  "no-hard-training",
  "end-no-hard-training",
]);

export function withoutCalendarConfirms(list: ListPlansResult): ListPlansResult {
  const changes = list.changes.filter(({ intent }) => !CALENDAR_CONFIRMS.has(intent.kind));
  return changes.length === list.changes.length ? list : { ...list, changes };
}

export function chatPlan(list: ListPlansResult): ChatPlan {
  const { calendarConnected, changesPaused, creation, changes, decided } = list;
  let active: ChatPlan["active"] = null;
  if (list.active !== null) {
    const { supportingEventCandidates: _candidates, ...rest } = list.active;
    active = rest;
  }
  return { calendarConnected, changesPaused, creation, active, pending: changes, decided };
}

export const ChatStatePartSchema = z.enum([
  "day",
  "queue",
  "workout",
  "composer",
  "plan",
  "waiting-cards",
]);
export type ChatStatePart = z.infer<typeof ChatStatePartSchema>;

export const ChatStateSchema = z
  .object({
    today: TimelineLocalDaySchema,
    items: z.array(TimelinePageItemSchema).max(MAX_TIMELINE_PAGE_ENTRIES),
    reachedStart: z.boolean(),
    migration: z.enum(["ready", "moving", "failed"]),
    waiting: z.array(WaitingItemSchema),
    reply: RunningReplySchema.nullable(),
    stopped: StoppedReplySchema.nullable(),
    sending: SendingStateSchema,
    question: OpenQuestionSchema.nullable(),
    workout: WorkoutCardViewSchema.nullable(),
    plan: ChatPlanSchema.nullable(),
    planPlaces: z.array(PlanPlaceSchema),
    composer: ChatAttachmentComposerReadModelSchema.nullable(),
    waitingCards: z.array(WaitingCardSchema),
    unread: z.array(ChatStatePartSchema),
    freeCoach: FreeCoachViewSchema.optional(),
    aiCheck: AiCheckViewSchema.nullable().optional(),
  })
  .strict();
export type ChatState = z.infer<typeof ChatStateSchema>;

const StateParts = ChatStateSchema.shape;

export const ChatChangeSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("items"), upsert: z.array(TimelinePageItemSchema) }).strict(),
  z.object({ kind: z.literal("erased"), state: ChatStateSchema }).strict(),
  ChatStateSchema.pick({
    waiting: true,
    stopped: true,
    sending: true,
    question: true,
    aiCheck: true,
  })
    .extend({ kind: z.literal("queue") })
    .strict(),
  z.object({ kind: z.literal("reply"), reply: StateParts.reply }).strict(),
  z
    .object({ kind: z.literal("reply-text"), turnId: Id, from: Count, text: z.string().min(1) })
    .strict(),
  z.object({ kind: z.literal("workout"), workout: StateParts.workout }).strict(),
  z
    .object({
      kind: z.literal("plan"),
      plan: StateParts.plan,
      planPlaces: StateParts.planPlaces,
    })
    .strict(),
  z.object({ kind: z.literal("composer"), composer: StateParts.composer }).strict(),
  z.object({ kind: z.literal("waiting-cards"), waitingCards: StateParts.waitingCards }).strict(),
  z.object({ kind: z.literal("day"), today: StateParts.today }).strict(),
  z.object({ kind: z.literal("unread"), unread: StateParts.unread }).strict(),
  z.object({ kind: z.literal("free-coach"), freeCoach: FreeCoachViewSchema }).strict(),
]);
export type ChatChange = z.infer<typeof ChatChangeSchema>;

const Numbered = { epoch: Id, seq: Count };

export const ChatWatchEventSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("state"), ...Numbered, state: ChatStateSchema }).strict(),
  z.object({ kind: z.literal("change"), ...Numbered, change: ChatChangeSchema }).strict(),
  z.object({ kind: z.literal("tick"), ...Numbered }).strict(),
  z.object({ kind: z.literal("failed") }).strict(),
]);
export type ChatWatchEvent = z.infer<typeof ChatWatchEventSchema>;

export const MAX_CHAT_TURN_TEXT_BYTES = 65_536;

export function chatTextBytes(text: string): number {
  return new TextEncoder().encode(JSON.stringify(text)).byteLength;
}

export const ChatActionSchema = z.discriminatedUnion("kind", [
  z
    .object({
      kind: z.literal("send"),
      submissionId: Id,
      text: z.string(),
      attachmentIds: AttachmentIdsSchema,
      seenQuestionId: Id.nullable(),
    })
    .strict()
    .refine((value) => /\S/u.test(value.text) || value.attachmentIds.length > 0),
  z.object({ kind: z.literal("remove"), submissionId: Id }).strict(),
  z.object({ kind: z.literal("recheck-ai") }).strict(),
  z.object({ kind: z.literal("free-coach"), event: FreeCoachEventSchema }).strict(),
  z.object({ kind: z.enum(["stop", "retry", "discard"]), turnId: Id }).strict(),
  z.object({ kind: z.literal("answer-option"), questionId: Id, optionId: Id }).strict(),
  z.object({ kind: z.literal("skip-question"), questionId: Id }).strict(),
  z
    .object({
      kind: z.literal("workout"),
      setId: Id,
      revision: Count,
      press: z.enum(["send", "retry-remaining", "check-again", "cancel", "dismiss"]),
      sameDay: SameDayChoiceSchema.optional(),
    })
    .strict(),
]);
export type ChatAction = z.infer<typeof ChatActionSchema>;

export const ChatActParamsSchema = z
  .object({ chatId: DesktopChat, actionId: Id, action: ChatActionSchema })
  .strict();
export type ChatActParams = z.infer<typeof ChatActParamsSchema>;

export const ChatRefusalSchema = z.enum([
  "gone",
  "changed",
  "no-ai",
  "stop-failed",
  "too-long",
  "failed",
]);
export type ChatRefusal = z.infer<typeof ChatRefusalSchema>;

export const ChatActResultSchema = z.discriminatedUnion("status", [
  z.object({ status: z.literal("accepted") }).strict(),
  z.object({ status: z.literal("refused"), reason: ChatRefusalSchema }).strict(),
]);
export type ChatActResult = z.infer<typeof ChatActResultSchema>;
