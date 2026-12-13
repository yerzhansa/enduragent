import type {
  ChatAction,
  ChatState,
  PlanChangeIntent,
  PlanPlace,
} from "@enduragent/coach-contract";
import { chatPlan } from "../../../../packages/coach/src/desktop-chat/plan.js";
import { replyCommandId } from "../../../../packages/coach/src/desktop-chat/waiting.js";
import { launch, type Playwright, type Scenario } from "./calendar-app.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";
import { createNewChatFeed, type NewChatFeed } from "./new-chat-feed.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";

const CHANGES_THE_PLAN = /^(?:plan_change\.(?:apply|preview)|plan\.calendar|plan\.close|sync)$/u;

export type Reading =
  | { readonly intent: PlanChangeIntent }
  | { readonly says: string; readonly intent?: never };

export interface PlanChangeChat {
  readonly feed: NewChatFeed;
  reads(text: string, reading: Reading): void;
  showPlan(): Promise<void>;
  wrap(script: DesktopFixtureScript): DesktopFixtureScript;
}

export async function chatPlanOf(
  backend: PlanCreationBackend,
): Promise<Pick<ChatState, "plan" | "planPlaces">> {
  const plan = chatPlan(await backend.library());
  const planPlaces: PlanPlace[] = [...plan.decided, ...plan.pending].map(({ changeId }) => ({
    changeId,
    afterSeq: null,
  }));
  if (plan.active?.todayChoice != null) planPlaces.push({ changeId: null, afterSeq: null });
  return { plan, planPlaces };
}

export function planChangeChat(
  backend: PlanCreationBackend,
  feed: NewChatFeed = createNewChatFeed(),
): PlanChangeChat {
  const readings = new Map<string, Reading>();

  const showPlan = async (): Promise<void> => feed.show(await chatPlanOf(backend));

  const check = async (text: string, turnId: string): Promise<string> => {
    const reading = readings.get(text);
    if (reading === undefined) throw new Error(`the fake Coach cannot read: ${text}`);
    if (reading.intent === undefined) return reading.says;
    const { active } = await backend.library();
    if (active === null) throw new TypeError("No Plan is active");
    const result = await backend.previewChange({
      commandId: replyCommandId(turnId),
      planId: active.planId,
      expectedVersion: active.version,
      intent: reading.intent,
    });
    if (result.status !== "previewed")
      throw new Error(`the check did not preview: ${result.status}`);
    return `I checked it. ${result.change.title} waits for your OK below.`;
  };

  const reply = async ({ submissionId, text }: Extract<ChatAction, { kind: "send" }>) => {
    const turnId = feed.startReply([{ messageId: submissionId, text, attachments: [] }]);
    const said = await check(text, turnId);
    await showPlan();
    feed.finishReply(said);
  };

  feed.answer((action) => {
    if (action.kind === "send") setTimeout(() => void reply(action), 0);
    return undefined;
  });

  return {
    feed,
    reads: (text, reading) => readings.set(text, reading),
    showPlan,
    wrap(script) {
      const after = async <T>(value: unknown, answer: T | Promise<T>): Promise<T> => {
        const result = await answer;
        if (CHANGES_THE_PLAN.test((value as { readonly method: string }).method)) await showPlan();
        return result;
      };
      const stream = script.onStreamRequest;
      return {
        onRequest: (value) => after(value, script.onRequest(value)),
        ...(stream === undefined
          ? {}
          : { onStreamRequest: (value, emitFrame) => after(value, stream(value, emitFrame)) }),
      };
    },
  };
}

export async function launchPlanChangeChat(
  playwright: Playwright,
  prepare: Parameters<typeof launch>[1],
  options: Omit<NonNullable<Parameters<typeof launch>[3]>, "chatFeed" | "wrapScript"> = {},
): Promise<{ readonly scenario: Scenario; readonly chat: PlanChangeChat }> {
  const feed = createNewChatFeed();
  let chat: PlanChangeChat | undefined;
  const scenario = await launch(
    playwright,
    async (backend, calendar, databasePath) => {
      chat = planChangeChat(backend, feed);
      return prepare(backend, calendar, databasePath);
    },
    "light",
    {
      ...options,
      chatFeed: feed,
      lightPlanList: true,
      wrapScript: (script) => {
        if (chat === undefined) throw new Error("the Plan was not prepared");
        return chat.wrap(script);
      },
    },
  );
  if (chat === undefined) throw new Error("the Plan was not prepared");
  await chat.showPlan();
  return { scenario, chat };
}
