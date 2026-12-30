import type { RunningReply, TimelinePageItem } from "@enduragent/coach-contract";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, ChatTurn, MessageContent } from "@enduragent/ui";
import { Clock, LoaderCircle } from "lucide-react";
import { memo, useMemo, type ReactElement } from "react";
import { chatNotice, noticeTellsOfPart } from "../../coach-chat/notice";
import { coachMarkdown, withoutUnfinishedBlock } from "../../coach-chat/markdown";
import { waitingMessages, type ChatSurface, type WaitingMessage } from "../../coach-chat/state";
import { coachSetup } from "../../state/onboarding-slice";
import { useEnduragentStore } from "../../state/store";
import { CoachCard } from "./cards/CoachCards";
import { PlanHandoff } from "./cards/PlanCards";
import { PlanReference } from "./plan-change/PlanReference";
import { QuestionCard } from "./QuestionCard";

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

export function CoachMessage(props: {
  readonly text: string;
  readonly notComplete?: boolean;
}): ReactElement | null {
  const { say } = usePhrasebook();
  const { text, notComplete = false } = props;
  if (!/\S/u.test(text)) return null;
  return (
    <ChatTurn speaker="coach" label={say("coachChat.message.coach")}>
      <CoachText text={text} />
      {notComplete ? (
        <p className="m-0 mt-1 text-xs text-ink-2">{say("coachChat.reply.notComplete")}</p>
      ) : null}
    </ChatTurn>
  );
}

function useNoNoticeTellsOf(turnId: string | null): boolean {
  return useEnduragentStore((state) => {
    if (turnId === null) return false;
    const notice = chatNotice(state.coachChat, coachSetup(state));
    if (notice?.kind !== "stopped" || notice.stopped.turnId !== turnId) return true;
    return !noticeTellsOfPart(notice.stopped);
  });
}

export const Entry = memo(function Entry(props: {
  readonly item: TimelinePageItem;
}): ReactElement | null {
  const { entry } = props.item;
  switch (entry.kind) {
    case "decision-continuation-completed":
      return <CoachMessage text={entry.coachText} />;
    case "card":
    case "card-resolved":
      return <CoachCard item={props.item} />;
    default:
      return <QuestionCard item={props.item} />;
  }
});

type Saved = Extract<TimelinePageItem["entry"], { kind: "turn" | "decision-requested" }>;

export function savedExchange(item: TimelinePageItem | null): Saved | null {
  const entry = item?.entry;
  return entry?.kind === "turn" || entry?.kind === "decision-requested" ? entry : null;
}

export const Exchange = memo(function Exchange({
  item,
  live,
}: {
  readonly item: TimelinePageItem | null;
  readonly live: "waiting" | "reply" | "stopped" | null;
}): ReactElement | null {
  const saved = savedExchange(item);
  const running = useEnduragentStore((state) =>
    saved === null && live === "reply" ? (state.coachChat.state?.reply ?? null) : null,
  );
  const stopped = useEnduragentStore((state) => {
    const reply = live === "stopped" ? (state.coachChat.state?.stopped ?? null) : null;
    return saved === null || reply?.reason === "not-saved" ? reply : null;
  });
  const chat = useEnduragentStore((state) => (live === "waiting" ? state.coachChat : null));
  const head = chat === null ? null : waitingMessages(chat).head;
  const turn = saved?.kind === "turn" ? saved : null;
  const unsaved = running ?? stopped;
  const isHalf = turn?.delivery === "interrupted" && unsaved === null;
  const notComplete = useNoNoticeTellsOf(isHalf ? turn.turnId : null);
  if (saved === null && unsaved === null && head === null) return null;
  const athleteText =
    saved?.athleteText ?? unsaved?.messages.map(({ text }) => text).join("\n\n") ?? head?.text;
  const files =
    turn?.attachments?.map(({ displayName }) => displayName) ??
    unsaved?.messages.flatMap(({ attachments }) =>
      attachments.map(({ displayName }) => displayName),
    ) ??
    head?.files;
  return (
    <>
      <div className="grid justify-items-end gap-1 empty:hidden">
        <AthleteMessage text={athleteText ?? ""} files={files ?? []} />
        {chat !== null && head !== null ? <MessageStatus chat={chat} head={head} /> : null}
      </div>
      {saved?.kind === "decision-requested" && item !== null ? (
        <QuestionCard item={item} />
      ) : live === "waiting" ? null : (
        <Reply
          text={unsaved?.text ?? turn?.coachText ?? ""}
          running={running}
          notComplete={notComplete}
        />
      )}
      {turn?.planReference === undefined ? null : <PlanReference reference={turn.planReference} />}
      {turn?.planHandoff === undefined ? null : <PlanHandoff handoff={turn.planHandoff} />}
    </>
  );
});

function Reply({
  text,
  running,
  notComplete,
}: {
  readonly text: string;
  readonly running: RunningReply | null;
  readonly notComplete: boolean;
}): ReactElement {
  const { say } = usePhrasebook();
  const coachText = running === null ? text : withoutUnfinishedBlock(text);
  const doing = running?.activity === "reading-data" ? "readingData" : "thinking";
  return (
    <div
      aria-busy={running === null ? undefined : true}
      className={running === null ? "contents" : "grid gap-2"}
      data-chat-reply={running === null ? undefined : ""}
    >
      {running === null || /\S/u.test(coachText) ? (
        <CoachMessage text={coachText} notComplete={notComplete} />
      ) : (
        <p role="status" className="m-0 flex items-center gap-2 text-sm text-ink-2">
          <LoaderCircle
            aria-hidden="true"
            className="size-3.5 shrink-0 animate-spin motion-reduce:animate-none"
          />
          {say(`coachChat.reply.${doing}`)}
        </p>
      )}
      {running?.stopError ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {say("coachChat.reply.stopFailed")}
        </p>
      ) : null}
    </div>
  );
}

function MessageStatus({
  chat,
  head,
}: {
  readonly chat: ChatSurface;
  readonly head: WaitingMessage;
}): ReactElement {
  const { say } = usePhrasebook();
  const choosing = useEnduragentStore((state) => coachSetup(state).freeOffer !== null);
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const { submissionId } = head;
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
    <>
      <div className="flex min-h-4 max-w-full flex-wrap items-center justify-end gap-x-1 gap-y-1">
        <p role="status" className="m-0 flex items-center gap-1 text-xs text-ink-2">
          {waitsFor === null ? null : <Clock aria-hidden="true" className="size-3 shrink-0" />}
          {say(`coachChat.message.${waitsFor ?? "sent"}`)}
        </p>
        {waitsFor === null ? null : (
          <Button
            variant="ghost"
            size="xs"
            data-usage="chat.message.remove-waiting"
            onClick={() => actions?.remove(submissionId)}
          >
            {say("coachChat.message.remove")}
          </Button>
        )}
      </div>
      {removeFailed ? (
        <p role="alert" className="m-0 text-xs text-danger">
          {say("coachChat.waiting.removeFailed")}
        </p>
      ) : null}
    </>
  );
}
