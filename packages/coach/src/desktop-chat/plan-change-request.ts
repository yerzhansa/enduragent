import type { IntentTranslationPort } from "@enduragent/engine";
import type { CoachTimelineEntry } from "@enduragent/kernel/store";
import type { TimelineContentRecord } from "../coach-timeline/records.js";
import type { DesktopChatPorts } from "./ports.js";

type Conversation = NonNullable<
  Parameters<IntentTranslationPort["translateIntent"]>[2]["conversation"]
>;
type Message = { readonly athlete: string; readonly coach: string };

const ENTRIES_READ = 50;
const COACH_CHARS = 1_000;

async function recentEntries(timeline: DesktopChatPorts["timeline"]) {
  const state = await timeline.readContextState();
  if (state === undefined) return [];
  return (await timeline.readVisibleBefore(null, ENTRIES_READ))
    .filter(
      ({ seq, kind }) => seq >= state.originSeq && kind !== "card" && kind !== "card-resolved",
    )
    .sort((a, b) => a.seq - b.seq);
}

async function messagesSeen(
  { conversation }: Pick<DesktopChatPorts, "conversation">,
  entries: readonly CoachTimelineEntry[],
): Promise<Map<string, Message>> {
  const messages = new Map<string, Message>();
  const add = (id: string, athlete: string, coach: string) => {
    const before = messages.get(id);
    messages.set(id, { athlete: athlete === "" ? (before?.athlete ?? "") : athlete, coach });
  };
  for (const entry of entries) {
    const record = JSON.parse(entry.displayJson) as TimelineContentRecord;
    switch (record.kind) {
      case "turn-completed":
      case "turn-interrupted":
        if (entry.modelJson !== null) add(record.turnId, record.athleteText, record.coachText);
        break;
      case "decision-requested":
        add(record.turnId ?? record.decisionId, record.athleteText, record.question);
        break;
      case "decision-answered": {
        const { answer } = record;
        if (answer.kind === "option") {
          const decision = await conversation.getDecision(record.decisionId);
          const option = decision?.options.find(({ id }) => id === answer.optionId);
          add(record.continuationId, option?.label ?? "", "");
        } else if (answer.kind === "custom") add(record.continuationId, answer.text, "");
        break;
      }
      case "decision-continuation-completed":
        add(record.continuationId, "", record.coachText);
    }
  }
  return messages;
}

export async function requestOf(
  ports: Pick<DesktopChatPorts, "timeline" | "conversation">,
  reply: { readonly turnId: string; readonly text: string; readonly messages: number },
): Promise<{ readonly text: string; readonly conversation?: Conversation }> {
  if (reply.messages === 1 && /\S/u.test(reply.text)) return { text: reply.text };
  const seen = await messagesSeen(ports, await recentEntries(ports.timeline));
  const newest = /\S/u.test(reply.text) ? reply.text : (seen.get(reply.turnId)?.athlete ?? "");
  seen.delete(reply.turnId);
  const earlier = reply.messages === 1 ? [] : [...seen.values()].slice(1 - reply.messages);
  const text = [...earlier.map(({ athlete }) => athlete), newest]
    .filter((message) => /\S/u.test(message))
    .join("\n");
  if (earlier.length === 0) return { text };
  const conversation = earlier.flatMap(({ athlete, coach }): Conversation => [
    { from: "athlete", text: athlete },
    { from: "coach", text: coach.slice(-COACH_CHARS) },
  ]);
  return {
    text,
    conversation: [...conversation, { from: "athlete" as const, text: newest }].filter((said) =>
      /\S/u.test(said.text),
    ),
  };
}
