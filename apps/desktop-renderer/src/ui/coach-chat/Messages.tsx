import type { RunningReply, TimelinePageItem } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, ChatTurn, MessageContent } from "@enduragent/ui";
import { Clock, LoaderCircle } from "lucide-react";
import { memo, useMemo, type ReactElement } from "react";
import { coachMarkdown, withoutUnfinishedBlock } from "../../coach-chat/markdown";
import { waitingMessages } from "../../coach-chat/state";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { CoachCard } from "./cards/CoachCards";
import { PlanHandoff } from "./cards/PlanCards";
import { PlanReference } from "./plan-change/PlanReference";
import { QuestionCard } from "./QuestionCard";

type Turn = Extract<TimelinePageItem["entry"], { kind: "turn" }>;

export function AthleteMessage(props: {
  readonly text: string;
  readonly files?: readonly string[];
}): ReactElement | null {
  const { say } = usePhrasebook();
  const { text, files = [] } = props;
  if (text === "" && files.length === 0) return null;
  return (
    <ChatTurn speaker="athlete" label={say("coachChat.message.athlete")}>
      {text === "" ? null : <MessageContent>{text}</MessageContent>}
      {files.length === 0 ? null : (
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0 not-first:mt-2">
          {files.map((name, index) => (
            <li
              key={index}
              className="max-w-full truncate rounded-full bg-sunk px-2 text-xs leading-5 text-ink-2"
              title={name}
            >
              {name}
            </li>
          ))}
        </ul>
      )}
    </ChatTurn>
  );
}

const CoachText = memo(function CoachText({ text }: { readonly text: string }): ReactElement {
  const content = useMemo(() => coachMarkdown(text), [text]);
  return <MessageContent>{content}</MessageContent>;
});

export function CoachMessage({ text }: { readonly text: string }): ReactElement | null {
  const { say } = usePhrasebook();
  if (!/\S/u.test(text)) return null;
  return (
    <ChatTurn speaker="coach" label={say("coachChat.message.coach")}>
      <CoachText text={text} />
    </ChatTurn>
  );
}

export const Entry = memo(function Entry(props: {
  readonly item: TimelinePageItem;
}): ReactElement | null {
  const { entry } = props.item;
  switch (entry.kind) {
    case "turn":
      return <TurnEntry turn={entry} />;
    case "decision-requested":
      return (
        <>
          <AthleteMessage text={entry.athleteText} />
          <QuestionCard item={props.item} />
        </>
      );
    case "decision-continuation-completed":
      return <CoachMessage text={entry.coachText} />;
    case "card":
    case "card-resolved":
      return <CoachCard item={props.item} />;
    default:
      return <QuestionCard item={props.item} />;
  }
});

function TurnEntry({ turn }: { readonly turn: Turn }): ReactElement {
  const files = turn.attachments?.map(({ displayName }) => displayName);
  return (
    <>
      <AthleteMessage text={turn.athleteText} files={files ?? []} />
      <CoachMessage text={turn.coachText} />
      {turn.planReference === undefined ? null : <PlanReference reference={turn.planReference} />}
      {turn.planHandoff === undefined ? null : <PlanHandoff handoff={turn.planHandoff} />}
    </>
  );
}

function MessagesOf({ messages }: Pick<RunningReply, "messages">): ReactElement {
  return (
    <AthleteMessage
      text={messages.map(({ text }) => text).join("\n\n")}
      files={messages.flatMap(({ attachments }) =>
        attachments.map(({ displayName }) => displayName),
      )}
    />
  );
}

export function StoppedTurn({ turn }: { readonly turn: Turn | null }): ReactElement | null {
  const stopped = useEnduragentStore((state) => state.coachChat.state?.stopped ?? null);
  if (turn !== null) return <TurnEntry turn={turn} />;
  if (stopped === null) return null;
  return (
    <>
      <MessagesOf messages={stopped.messages} />
      <CoachMessage text={stopped.text} />
    </>
  );
}

export function RunningTurn(): ReactElement | null {
  const { say } = usePhrasebook();
  const reply = useEnduragentStore((state) => state.coachChat.state?.reply ?? null);
  if (reply === null) return null;
  const { messages, activity, stopError } = reply;
  const text = withoutUnfinishedBlock(reply.text);
  const doing = activity === "reading-data" ? "readingData" : "thinking";
  return (
    <>
      <MessagesOf messages={messages} />
      <div aria-busy="true" className="grid gap-2" data-chat-reply="">
        {/\S/u.test(text) ? (
          <CoachMessage text={text} />
        ) : (
          <p role="status" className="m-0 flex items-center gap-2 text-sm text-ink-2">
            <LoaderCircle
              aria-hidden="true"
              className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
            />
            {say(`coachChat.reply.${doing}`)}
          </p>
        )}
        {stopError ? (
          <p role="alert" className="m-0 text-xs text-danger">
            {say("coachChat.reply.stopFailed")}
          </p>
        ) : null}
      </div>
    </>
  );
}

export function NextMessage(): ReactElement | null {
  const { say } = usePhrasebook();
  const chat = useEnduragentStore((state) => state.coachChat);
  const choosing = useEnduragentStore((state) => coachSetup(state).freeOffer !== null);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const { head } = waitingMessages(chat);
  if (head === null) return null;
  const { submissionId, text, files } = head;
  const sending = chat.state?.sending.kind;
  const waitsFor =
    sending === "no-ai"
      ? "noAi"
      : sending === "ai-refused"
        ? choosing
          ? "choice"
          : "aiRefused"
        : null;
  const removeFailed = chat.actions[`remove:${submissionId}`] !== undefined;
  return (
    <div className="grid justify-items-end gap-1">
      <AthleteMessage text={text} files={files} />
      <div className="flex min-h-4 max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-1">
        <p role="status" className="m-0 flex items-center gap-1 text-xs text-ink-2">
          {waitsFor === null ? null : <Clock aria-hidden="true" className="size-3 shrink-0" />}
          {say(`coachChat.message.${waitsFor ?? "sent"}`)}
        </p>
        {waitsFor === null ? null : (
          <Button variant="ghost" size="xs" onClick={() => actions?.remove(submissionId)}>
            {say("coachChat.message.remove")}
          </Button>
        )}
      </div>
      {removeFailed ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {say("coachChat.waiting.removeFailed")}
        </p>
      ) : null}
    </div>
  );
}
