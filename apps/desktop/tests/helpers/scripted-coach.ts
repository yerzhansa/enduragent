import { expect } from "@playwright/test";
import { newChatPage } from "./new-chat-page.js";
import { realCoachAppTest, type RealCoachApp, type StubReply } from "./real-coach-app.js";

interface ModelMessage {
  readonly role: string;
  readonly content: unknown;
  readonly tool_call_id?: string;
  readonly tool_calls?: readonly {
    readonly id: string;
    readonly function: { readonly name: string };
  }[];
}

export type CoachStep = (body: string) => StubReply;

function messagesOf(body: string): readonly ModelMessage[] {
  return (JSON.parse(body) as { readonly messages: ModelMessage[] }).messages;
}

function textOf(content: unknown): string {
  return typeof content === "string" ? content : JSON.stringify(content);
}

export function systemText(body: string): string {
  return messagesOf(body)
    .filter(({ role }) => role === "system")
    .map(({ content }) => textOf(content))
    .join("\n");
}

export function toolAnswer(body: string, tool: string): string {
  const messages = messagesOf(body);
  const call = messages
    .flatMap((message) => message.tool_calls ?? [])
    .filter((entry) => entry.function.name === tool)
    .at(-1);
  const answer = messages.find(
    (message) => message.role === "tool" && message.tool_call_id === call?.id,
  );
  if (answer === undefined) throw new Error(`the model was never given an answer of ${tool}`);
  return textOf(answer.content);
}

export function scriptedCoachTest() {
  const scripts = new Map<string, CoachStep[]>();
  const test = realCoachAppTest({
    timezone: "UTC",
    reply: (body) => {
      const question = messagesOf(body)
        .filter(({ role }) => role === "user")
        .at(-1);
      const asked = [...scripts.keys()].find((text) => textOf(question?.content).includes(text));
      return (asked === undefined ? undefined : scripts.get(asked)?.shift()?.(body)) ?? "Noted.";
    },
  });
  const say = async (
    app: RealCoachApp,
    text: string,
    steps: readonly CoachStep[],
  ): Promise<void> => {
    scripts.set(text, [...steps]);
    const chat = newChatPage(app.page);
    const answered = await chat.coachMessages.count();
    await chat.say(text);
    await expect(chat.coachMessages).toHaveCount(answered + 1, { timeout: 30_000 });
    await expect(chat.stop).toHaveCount(0);
  };
  return { test, say };
}
