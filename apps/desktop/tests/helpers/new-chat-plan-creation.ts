import { expect, type Locator, type Page, type TestInfo } from "@playwright/test";
import type { ChatPlan, ChatState, ListPlansResult } from "@enduragent/coach-contract";
import type { PlanCreationChange, PlanCreationChangeResult } from "@enduragent/engine";
import { planCreationPort } from "../../../../packages/coach/src/desktop-plan-creation-rules.js";
import type { Playwright } from "./calendar-app.js";
import { createNewChatFeed, type NewChatFeed } from "./new-chat-feed.js";
import type { PlanCreationBackend } from "./plan-creation-backend.js";
import { launchFlow, stepCard, TODAY, type FlowScenario } from "./plan-creation-flow.js";

type LaunchOptions = NonNullable<Parameters<typeof launchFlow>[4]>;

export interface NewChatFlow extends FlowScenario {
  readonly feed: NewChatFeed;
  showPlan(): Promise<void>;
}

function chatPlan(list: ListPlansResult): Pick<ChatState, "plan" | "planPlaces" | "waitingCards"> {
  const { active, calendarConnected, changesPaused, creation, changes, decided } = list;
  const pending = changes.filter(({ status }) => status === "pending");
  let shown: ChatPlan["active"] = null;
  if (active !== null) {
    const { supportingEventCandidates: _candidates, ...plan } = active;
    shown = plan;
  }
  return {
    plan: { calendarConnected, changesPaused, creation, active: shown, pending, decided },
    planPlaces: [...decided, ...pending].map(({ changeId }) => ({ changeId, afterSeq: null })),
    waitingCards: creation === null ? [] : [{ seq: null, card: "plan-creation" }],
  };
}

export async function launchNewChatFlow(
  playwright: Playwright,
  testInfo: TestInfo,
  prepare: (backend: PlanCreationBackend, databasePath: string) => Promise<void> = async () =>
    undefined,
  extraEnv?: Readonly<Record<string, string>>,
  options: Omit<LaunchOptions, "chatFeed"> = {},
): Promise<NewChatFlow> {
  const feed = createNewChatFeed({ today: TODAY });
  let backend: PlanCreationBackend | undefined;
  let shown = Promise.resolve();
  const showPlan = (): Promise<void> => {
    shown = shown.then(async () => {
      if (backend !== undefined) feed.show(chatPlan(await backend.library()));
    });
    return shown;
  };
  const followed: NewChatFeed = {
    ...feed,
    chat: { ...feed.chat, changed: () => void showPlan() },
  };
  const scenario = await launchFlow(
    playwright,
    testInfo,
    async (opened, databasePath) => {
      backend = opened;
      await prepare(opened, databasePath);
      await showPlan();
    },
    extraEnv,
    { ...options, chatFeed: followed },
  );
  return Object.assign(scenario, { feed, showPlan });
}

function navigation(page: Page, name: string): Locator {
  return page
    .getByRole("navigation", { name: "Main navigation" })
    .getByRole("button", { name, exact: true });
}

export async function startCreationFromCalendar(page: Page): Promise<void> {
  await navigation(page, "Calendar").click();
  await page.getByRole("button", { name: "Start a Plan in Chat", exact: true }).click();
  await expect(
    stepCard(page, "goal").getByRole("heading", { name: /What are you training for\?/u }),
    "Plan creation opens on the Goal step",
  ).toBeVisible();
}

export function coachInFeed(scenario: NewChatFlow): {
  readonly results: PlanCreationChangeResult[];
  onMessage(text: string, reply: string, change?: PlanCreationChange): void;
} {
  const { backend, feed } = scenario;
  const call = async (method: string, params: unknown): Promise<never> =>
    JSON.parse((await backend.script.onRequest({ method, params }))[0] ?? "null") as never;
  let commands = 0;
  const port = planCreationPort(
    {
      "plan_creation.start": (params) => call("plan_creation.start", params),
      "plan_creation.set": (params) => call("plan_creation.set", params),
      readCard: async () =>
        ((await call("listPlanningRequests", {})) as { readonly planCreation: never }).planCreation,
    },
    () => `coach-in-feed-${++commands}`,
  );
  const results: PlanCreationChangeResult[] = [];
  const answers = new Map<
    string,
    { readonly reply: string; readonly change?: PlanCreationChange }
  >();
  feed.answer((action) => {
    const answer = action.kind === "send" ? answers.get(action.text) : undefined;
    if (action.kind !== "send" || answer === undefined) return undefined;
    const { submissionId, text } = action;
    return (async () => {
      feed.startReply([{ messageId: submissionId, text, attachments: [] }]);
      if (answer.change !== undefined) results.push(await port.change(answer.change));
      feed.finishReply(answer.reply);
      await scenario.showPlan();
      return { status: "accepted" } as const;
    })();
  });
  return {
    results,
    onMessage(text, reply, change) {
      answers.set(text, change === undefined ? { reply } : { reply, change });
    },
  };
}
