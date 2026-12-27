import type {
  AttachmentAdmissionReadModel,
  ChatAttachmentComposerItem,
} from "@enduragent/coach-contract";
import type { CatalogKey } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Button, cn } from "@enduragent/ui";
import { Activity, AlertTriangle, CalendarDays, FileText, Image } from "lucide-react";
import { useEffect, useRef, type ReactElement, type ReactNode, type Ref } from "react";
import { draftFiles } from "../../coach-chat/state";
import { useEnduragentStore } from "../../state/store";

type Say = ReturnType<typeof usePhrasebook>["say"];
type Ready = Extract<ChatAttachmentComposerItem, { status: "ready" }>;
type NotAdded = Extract<AttachmentAdmissionReadModel, { status: "rejected" | "storage_failed" }>;

const ICONS = { activity: Activity, workout: CalendarDays, image: Image, document: FileText };

function useFileText() {
  const { say, format } = usePhrasebook();
  const whole = (value: number) => format.number(value, { useGrouping: false });
  const tenth = (value: number) =>
    format.number(value, {
      useGrouping: false,
      minimumFractionDigits: 1,
      maximumFractionDigits: 1,
    });
  return {
    say,
    size: (bytes: number) =>
      bytes >= 1_048_576
        ? say("coachChat.attachment.megabytes", { number: tenth(bytes / 1_048_576) })
        : say("coachChat.attachment.kilobytes", {
            number: whole(Math.max(1, Math.round(bytes / 1_024))),
          }),
    duration(seconds: number) {
      const minutes = Math.round(seconds / 60);
      const hours = Math.floor(minutes / 60);
      if (hours === 0) return say("coachChat.attachment.minutes", { minutes: whole(minutes) });
      return minutes % 60 === 0
        ? say("coachChat.attachment.hours", { number: whole(hours) })
        : say("coachChat.attachment.hoursMinutes", {
            hours: whole(hours),
            minutes: whole(minutes % 60),
          });
    },
    distance: (meters: number) =>
      say("coachChat.attachment.kilometers", { number: tenth(meters / 1_000) }),
  };
}

function Row(props: {
  readonly ref?: Ref<HTMLDivElement>;
  readonly name: string;
  readonly label?: string;
  readonly kind: ChatAttachmentComposerItem["kind"] | "problem";
  readonly detail: ReactNode;
  readonly problem?: boolean;
  readonly actions: ReactNode;
  readonly children?: ReactNode;
}): ReactElement {
  const Icon = props.kind === "problem" ? AlertTriangle : ICONS[props.kind];
  return (
    <div
      ref={props.ref}
      data-chat-attachment={props.name}
      role={props.problem === true ? "alert" : "region"}
      aria-label={props.label}
      className="flex flex-col gap-2 py-2 pr-1 pl-4"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span
          aria-hidden="true"
          className={cn(
            "grid size-10 shrink-0 place-items-center rounded-ctl bg-sunk",
            props.problem === true ? "text-danger" : "text-ink-2",
          )}
        >
          <Icon className="size-4" />
        </span>
        <span className="flex min-w-0 flex-1 basis-40 flex-col">
          <span className="truncate text-sm font-medium" title={props.name}>
            {props.name}
          </span>
          <span
            className={cn(
              "text-xs wrap-anywhere",
              props.problem === true ? "text-danger" : "text-ink-2",
            )}
          >
            {props.detail}
          </span>
        </span>
        <span className="ml-auto flex shrink-0 gap-1">{props.actions}</span>
      </div>
      {props.children}
    </div>
  );
}

function readyDetail(file: Ready, text: ReturnType<typeof useFileText>): string {
  const { preview } = file;
  switch (preview.kind) {
    case "document":
      return text.say("coachChat.attachment.readable");
    case "image":
      return text.say("coachChat.attachment.imageReady");
    case "activity": {
      const [session] = preview.sessions;
      return [
        session === undefined || session.durationSeconds < 60
          ? null
          : text.duration(session.durationSeconds),
        session?.distanceMeters == null ? null : text.distance(session.distanceMeters),
        text.say("coachChat.attachment.imported"),
      ]
        .filter((part) => part !== null)
        .join(" · ");
    }
    case "workout": {
      const picked = preview.workouts.find(
        ({ workoutId }) => workoutId === preview.selectedWorkoutId,
      );
      return picked === undefined
        ? text.say("coachChat.attachment.selectWorkout")
        : text.say("coachChat.attachment.selected", { title: picked.title });
    }
  }
}

export function readyToSend(file: ChatAttachmentComposerItem): boolean {
  if (file.status !== "ready") return false;
  return file.preview.kind !== "workout" || file.preview.selectedWorkoutId !== null;
}

function problemOf(file: ChatAttachmentComposerItem): CatalogKey | null {
  if (file.status === "blocked") {
    switch (file.reason) {
      case "encrypted_pdf":
        return "coachChat.attachment.password";
      case "model_incompatible":
      case "visual_pdf_unsupported":
        return "coachChat.attachment.modelCannotView";
      default:
        return "coachChat.attachment.failed";
    }
  }
  if (file.status !== "failed") return null;
  return file.stage === "storage"
    ? "coachChat.attachment.notStored"
    : "coachChat.attachment.failed";
}

function useFileCall() {
  const actions = useEnduragentStore((state) => state.coachChatActions);
  return (method: "removeChatAttachment" | "retryChatAttachment", attachmentId: string) =>
    void actions?.ask(`file:${attachmentId}`, (client) =>
      client.call(method, { chatId: "desktop", attachmentId }),
    );
}

function WorkoutPick(props: { readonly file: Ready }): ReactElement | null {
  const text = useFileText();
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const { file } = props;
  if (file.preview.kind !== "workout") return null;
  const { workouts, selectedWorkoutId } = file.preview;
  return (
    <fieldset className="m-0 mr-3 mb-1 ml-13 grid gap-0.5 rounded-ctl border border-line p-1">
      <legend className="sr-only">{text.say("coachChat.attachment.selectWorkout")}</legend>
      {workouts.map((workout) => {
        const picked = workout.workoutId === selectedWorkoutId;
        return (
          <button
            key={workout.workoutId}
            type="button"
            data-usage="chat.attachment.pick-workout"
            aria-pressed={picked}
            onClick={() =>
              void actions?.ask(`file:${file.attachmentId}`, (client) =>
                client.call("selectChatAttachmentWorkout", {
                  chatId: "desktop",
                  attachmentId: file.attachmentId,
                  workoutId: workout.workoutId,
                }),
              )
            }
            className={cn(
              "flex min-h-8 items-center gap-2 rounded-chip px-2 text-left text-sm wrap-anywhere transition-colors hover:bg-sunk focus-visible:outline-2 focus-visible:outline-ring motion-reduce:transition-none",
              picked && "bg-brand-soft",
            )}
          >
            <span
              aria-hidden="true"
              className={cn(
                "grid size-3.5 shrink-0 place-items-center rounded-full border",
                picked ? "border-brand" : "border-ink-3",
              )}
            >
              {picked ? <span className="size-1.5 rounded-full bg-brand" /> : null}
            </span>
            {text.say("coachChat.attachment.workoutOption", {
              title: workout.title,
              duration: text.duration(workout.durationSeconds),
            })}
          </button>
        );
      })}
    </fieldset>
  );
}

function FileRow({ file }: { readonly file: ChatAttachmentComposerItem }): ReactElement {
  const text = useFileText();
  const call = useFileCall();
  const facts = text.say("coachChat.attachment.facts", {
    format: file.extension.toUpperCase(),
    size: text.size(file.byteSize),
  });
  const problem = problemOf(file);
  const remove = (
    <Button
      variant="ghost"
      size="xs"
      data-usage="chat.attachment.remove"
      aria-label={text.say("coachChat.attachment.removeLabel", { name: file.displayName })}
      onClick={() => call("removeChatAttachment", file.attachmentId)}
    >
      {text.say("coachChat.attachment.remove")}
    </Button>
  );
  if (problem !== null) {
    const retry =
      file.status === "failed" && file.retryable ? (
        <Button
          variant="outline"
          size="xs"
          data-usage="chat.attachment.retry"
          onClick={() => call("retryChatAttachment", file.attachmentId)}
        >
          {text.say("coachChat.attachment.retry")}
        </Button>
      ) : null;
    const settings =
      problem === "coachChat.attachment.modelCannotView" ? (
        <Button
          variant="outline"
          size="xs"
          data-usage="chat.attachment.open-settings"
          onClick={() => useEnduragentStore.getState().setActiveView("settings")}
        >
          {text.say("coachChat.attachment.settings")}
        </Button>
      ) : null;
    const choose =
      problem === "coachChat.attachment.password" ? (
        <Button
          variant="outline"
          size="xs"
          data-usage="chat.attachment.choose-another"
          onClick={() => useEnduragentStore.getState().coachChatActions?.addFiles("choose")}
        >
          {text.say("coachChat.attachment.chooseFile")}
        </Button>
      ) : null;
    return (
      <Row
        name={file.displayName}
        kind="problem"
        problem
        detail={text.say(problem)}
        actions={
          <>
            {retry}
            {settings}
            {choose}
            {remove}
          </>
        }
      />
    );
  }
  const detail =
    file.status === "ready"
      ? `${facts} · ${readyDetail(file, text)}`
      : `${facts} · ${text.say("coachChat.attachment.processing")}`;
  return (
    <Row
      name={file.displayName}
      label={text.say("coachChat.attachment.label", { name: file.displayName })}
      kind={file.kind}
      detail={detail}
      actions={remove}
    >
      {file.status === "ready" ? <WorkoutPick file={file} /> : null}
    </Row>
  );
}

function notAddedText(file: NotAdded, say: Say): string {
  if (file.status === "storage_failed") return say("coachChat.attachment.notStored");
  switch (file.reason) {
    case "empty_file":
      return say("coachChat.attachment.empty");
    case "file_too_large":
    case "storage_full":
      return say("coachChat.attachment.tooBig");
    case "validation_failed":
      return say("coachChat.attachment.failed");
    default:
      return say("coachChat.attachment.unsupported");
  }
}

function NotAddedRow(props: {
  readonly file: NotAdded;
  readonly filesAbove: number;
}): ReactElement {
  const { file, filesAbove } = props;
  const { say } = usePhrasebook();
  const actions = useEnduragentStore((state) => state.coachChatActions);
  const dismiss = () => actions?.dismissFile(file.selectionId);
  const shown = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const row = shown.current;
    const tray = row?.parentElement;
    if (row == null || tray == null) return;
    const below = row.getBoundingClientRect().bottom - tray.getBoundingClientRect().bottom;
    if (below > 0) tray.scrollTop += below;
  }, [filesAbove]);
  if (file.status === "rejected" && file.reason === "message_limit") {
    return (
      <Row
        ref={shown}
        name={say("coachChat.attachment.limit")}
        kind="problem"
        problem
        detail={say("coachChat.attachment.limitDetail", { name: file.displayName })}
        actions={
          <Button
            variant="ghost"
            size="xs"
            data-usage="chat.attachment.dismiss-limit"
            onClick={dismiss}
          >
            {say("coachChat.attachment.dismiss")}
          </Button>
        }
      />
    );
  }
  return (
    <Row
      ref={shown}
      name={file.displayName}
      kind="problem"
      problem
      detail={notAddedText(file, say)}
      actions={
        <>
          {file.status === "storage_failed" && file.retryable ? (
            <Button
              variant="outline"
              size="xs"
              data-usage="chat.attachment.choose-again"
              onClick={() => {
                dismiss();
                actions?.addFiles("choose");
              }}
            >
              {say("coachChat.attachment.retry")}
            </Button>
          ) : null}
          <Button
            variant="ghost"
            size="xs"
            data-usage="chat.attachment.dismiss-problem"
            aria-label={say("coachChat.attachment.removeLabel", { name: file.displayName })}
            onClick={dismiss}
          >
            {say("coachChat.attachment.remove")}
          </Button>
        </>
      }
    />
  );
}

export function Attachments(): ReactElement {
  const chat = useEnduragentStore((state) => state.coachChat);
  const files = draftFiles(chat);
  const notAdded = chat.notAdded.filter(
    (file): file is NotAdded => file.status === "rejected" || file.status === "storage_failed",
  );
  return (
    <>
      {files.map((file) => (
        <FileRow key={file.attachmentId} file={file} />
      ))}
      {notAdded.map((file) => (
        <NotAddedRow key={file.selectionId} file={file} filesAbove={files.length} />
      ))}
    </>
  );
}
