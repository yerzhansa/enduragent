import { randomUUID } from "node:crypto";
import { appendFileSync, cpSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, vi } from "vitest";
import type { ChatAction, ChatActResult, ChatState, UsageEvent } from "@enduragent/coach-contract";
import { RefreshTokenReusedError, withUsageTurnRecorder, type Config } from "@enduragent/core";
import type { EngineHostPorts, ModelTransportRequest } from "@enduragent/engine";
import type { AthleteHome } from "@enduragent/kernel-node/home";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import { copyOldDesktopHome, firstState, type OldDesktopHome } from "./old-desktop-homes.js";
import { homeAt, openCoach, type Reply } from "./record-old-desktop-home.js";

const START_MS = Date.parse("1998-03-03T14:00:00.000Z");
const WITHIN = { timeout: 4_000, interval: 5 };

export const NO_AI: Config["llm"] = {
  provider: "anthropic",
  model: "claude-sonnet-5",
  apiKey: "",
};

export const AI: Config["llm"] = { ...NO_AI, apiKey: "recorded-key" };

const apiError = (statusCode: number) =>
  Object.assign(new Error(`status ${statusCode}`), {
    [Symbol.for("vercel.ai.error")]: true,
    [Symbol.for("vercel.ai.error.AI_APICallError")]: true,
    name: "AI_APICallError",
    statusCode,
  });

export const steady = async () => "Ride easy.";
export const refuses: Reply = async () => Promise.reject(apiError(401));
export const hasNoCredit: Reply = async () => Promise.reject(apiError(402));
export const signsOut: Reply = async () =>
  Promise.reject(new RefreshTokenReusedError("openai-codex", null));
export const fails: Reply = async () => Promise.reject(new Error("The model broke."));

export const hangs: Reply = ({ options }) =>
  new Promise((_resolve, reject) => {
    const signal = options.signal;
    signal?.addEventListener("abort", () => reject(signal.reason as Error));
  });

async function askWhichDay({ coachDecisions }: EngineHostPorts, request: ModelTransportRequest) {
  const context = request.options.context as {
    readonly chatId: string;
    readonly turnId: string;
    readonly athleteText: string;
    readonly decision: { requested: unknown };
  };
  if (coachDecisions === undefined) throw new Error("The Coach cannot ask.");
  const option = (label: string, recommended: boolean) => ({
    id: randomUUID(),
    label,
    description: `${label} is free.`,
    recommended,
    consequence: `The long ride goes on ${label}.`,
  });
  context.decision.requested = await coachDecisions.appendDecisionRequested({
    turnId: context.turnId,
    toolCallId: randomUUID(),
    athleteText: context.athleteText,
    requestedAt: new Date().toISOString(),
    decision: {
      decisionId: randomUUID(),
      chatId: context.chatId,
      messageId: randomUUID(),
      question: "Which day suits the long ride?",
      options: [option("Saturday", true), option("Sunday", false)],
      status: "unanswered",
    },
  });
}

const textOf = (content: unknown): string =>
  typeof content === "string"
    ? content
    : Array.isArray(content)
      ? content.map((part: { readonly text?: string }) => part.text ?? "").join("\n")
      : "";

function lastMessageOf({ options }: ModelTransportRequest): string {
  const message = options.messages?.filter(({ role }) => role === "user").at(-1);
  return textOf(message?.content).replace(/\nCurrent time: .*$/su, "");
}

export async function liveChat(
  name: OldDesktopHome,
  options: {
    readonly reply?: Reply;
    readonly llm?: Config["llm"];
    readonly prepare?: (home: AthleteHome) => void | Promise<void>;
    readonly sendsRealRequests?: boolean;
  } = {},
) {
  vi.useFakeTimers({ toFake: ["Date", "setInterval", "clearInterval"], now: START_MS });
  const copied = copyOldDesktopHome(name);
  await options.prepare?.(copied.home);
  const folders = [copied.remove];
  const ai = { reply: options.reply ?? steady, asked: [] as string[] };
  const events: UsageEvent[] = [];

  let ports: EngineHostPorts | undefined;
  const open = async (home: AthleteHome, llm = AI) => {
    const coach = await openCoach(
      home,
      async (request) => {
        if (request.options.caller === "chat") ai.asked.push(lastMessageOf(request));
        return ai.reply(request);
      },
      {
        now: () => Date.now(),
        llm,
        onPorts: (given) => (ports = given),
        sendsRealRequests: options.sendsRealRequests ?? false,
      },
    );
    const invocations = createInvocationCoordinator();
    const chat = coach.desktopChat?.({
      invocations,
      recorded: (target) =>
        withUsageTurnRecorder(target, { record: (event) => void events.push(event) }),
    });
    if (chat === undefined) throw new Error("The new Chat is off.");
    return { coach, chat, home, invocations };
  };
  let running = await open(copied.home, options.llm);

  const state = (): Promise<ChatState> => firstState(running.chat);
  const act = (action: ChatAction): Promise<ChatActResult> =>
    running.chat.act({ chatId: "desktop", actionId: randomUUID(), action });
  const shut = async () => {
    const turnId = (await state()).reply?.turnId;
    if (turnId !== undefined) {
      await act({ kind: "stop", turnId });
    }
    running.chat.close();
    await running.coach.shut();
  };
  const until = async <T>(read: (state: ChatState) => T, is: T): Promise<ChatState> => {
    await expect.poll(async () => read(await state()), WITHIN).toEqual(is);
    return state();
  };
  let sent = 0;
  return {
    ai,
    events,
    async asksWhichDay(request: ModelTransportRequest) {
      if (ports === undefined) throw new Error("The coach process is not open.");
      await askWhichDay(ports, request);
      return "Pick a day.";
    },
    state,
    until,
    get coach() {
      return running.coach;
    },
    get home() {
      return running.home;
    },
    get invocations() {
      return running.invocations;
    },
    act,
    async send(text: string, given: Partial<Extract<ChatAction, { kind: "send" }>> = {}) {
      const submissionId = given.submissionId ?? `sent-${++sent}`;
      const message = { submissionId, text, attachmentIds: [], seenQuestionId: null, ...given };
      expect(await act({ kind: "send", ...message })).toEqual({ status: "accepted" });
      return submissionId;
    },
    asked: (is: readonly string[]) => expect.poll(() => ai.asked, WITHIN).toEqual(is),
    askedTimes: (count: number) => expect.poll(() => ai.asked.length, WITHIN).toBe(count),
    quiet: () => until(({ reply }) => reply, null),
    waits: (ms: number) => vi.advanceTimersByTimeAsync(ms),
    nextDay: () => {
      vi.setSystemTime(Date.now() + 24 * 60 * 60_000);
      return vi.advanceTimersByTimeAsync(15_000);
    },
    async spendsMoreThan(capUsd: number) {
      const line = {
        ts: Date.now(),
        kind: "generate",
        provider: "anthropic",
        model: "claude-sonnet-5",
        durationMs: 10,
        inputTokens: 1_000,
        outputTokens: 100,
        providerReportedCostUsd: capUsd * 2,
      };
      appendFileSync(join(running.home.root, "usage-ledger.jsonl"), `${JSON.stringify(line)}\n`);
      await running.coach.spendMeter.setDailySpendCap(capUsd, "enforce");
    },
    useKey: (apiKey: string) =>
      running.coach.operations.configureRuntime(
        { llm: { provider: "anthropic", api_key: apiKey } },
        new AbortController().signal,
      ),
    async restart(llm?: Config["llm"], whileClosed?: () => void) {
      await shut();
      whileClosed?.();
      running = await open(running.home, llm);
    },
    async crash(llm?: Config["llm"]) {
      const root = realpathSync(mkdtempSync(join(tmpdir(), "crashed-desktop-home-")));
      folders.push(() => rmSync(root, { recursive: true, force: true }));
      cpSync(running.home.root, root, { recursive: true });
      return async () => {
        await shut();
        running = await open(homeAt(root), llm);
      };
    },
    async close() {
      await shut();
      for (const remove of folders) remove();
      vi.useRealTimers();
    },
  };
}

export type LiveChat = Awaited<ReturnType<typeof liveChat>>;

export function gate() {
  let open = (): void => undefined;
  const opened = new Promise<void>((resolve) => {
    open = resolve;
  });
  return { open, opened };
}
