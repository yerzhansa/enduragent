import type { RendererUsageEvent } from "../usage-events/types";
import {
  chatTextBytes,
  MAX_CHAT_TURN_TEXT_BYTES,
  type AttachmentAdmissionReadModel,
  type ChatActParams,
  type ChatActResult,
  type ChatRefusal,
  type ChatWatchEvent,
  type GetTimelinePageRpcParams,
  type GetTimelinePageRpcResult,
} from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../coach-client";
import { FREE_COACH_FOCUS_ACTION } from "../free-coach/bridge";
import type { CoachChatActions } from "../state/coach-chat-slice";
import { attachmentUsage } from "./attachment-usage";
import { createDraft } from "./draft";
import { createChatFeed } from "./feed";
import { createOlderMessages } from "./older";
import { createOutbox } from "./outbox";
import { CHECK_AI, type ChatSurface } from "./state";

type AddedFiles = readonly AttachmentAdmissionReadModel[];
type DroppedFiles =
  | { readonly phase: "started" }
  | { readonly phase: "settled"; readonly results: AddedFiles | null };

export interface CoachChat {
  readonly actions: CoachChatActions;
  ready(): void;
  focused(): void;
  dropped(event: DroppedFiles): boolean | void;
  close(): void;
}

export function isTooLong(text: string): boolean {
  return chatTextBytes(text) > MAX_CHAT_TURN_TEXT_BYTES;
}

export function createCoachChat(input: {
  readonly clients: DesktopCoachClientProvider;
  readonly storage: Storage;
  readonly read: () => ChatSurface;
  readonly show: (change: Partial<ChatSurface>) => void;
  readonly readPage: (request: GetTimelinePageRpcParams) => Promise<GetTimelinePageRpcResult>;
  readonly moveOldMessages: () => Promise<unknown>;
  readonly pickFiles: (from: "choose" | "paste") => Promise<AddedFiles>;
  readonly record?: (event: RendererUsageEvent) => void;
}): CoachChat {
  const { clients, storage, read, show } = input;
  const readState = () => read().state;

  const mark = (key: string, mark: "busy" | ChatRefusal | null): void => {
    const { [key]: _, ...others } = read().actions;
    show({ actions: mark === null ? others : { ...others, [key]: mark } });
  };

  const request = (action: ChatActParams["action"]): Promise<ChatActResult> => {
    const params: ChatActParams = { chatId: "desktop", actionId: crypto.randomUUID(), action };
    const send = async () => (await clients.getClient()).call("chat.act", params);
    return send().catch(send);
  };

  const draft = createDraft({
    storage,
    save: async (text) => {
      const client = await clients.getClient();
      await client.call("saveChatAttachmentDraftText", { chatId: "desktop", text });
    },
    show: (text) => show({ text }),
  });
  const outbox = createOutbox({
    storage,
    act: request,
    show: (outbox) => show({ outbox }),
    refused: ({ submissionId, text, removed }, reason) => {
      if (removed) mark(`remove:${submissionId}`, reason);
      else {
        draft.add(text);
        mark("send", reason);
      }
    },
  });
  const older = createOlderMessages({ readPage: input.readPage, read: readState, show });

  const act: CoachChatActions["act"] = async (key, action) => {
    mark(key, "busy");
    const result = await request(action).catch(
      () => ({ status: "refused", reason: "failed" }) as const,
    );
    mark(key, result.status === "accepted" ? null : result.reason);
    return result.status === "accepted";
  };
  let checkAnswered = false;
  const endCheck = (): void => {
    if (!checkAnswered || readState()?.aiCheck?.status === "checking") return;
    checkAnswered = false;
    mark(CHECK_AI, null);
  };
  const checkAi = async (): Promise<void> => {
    mark(CHECK_AI, "busy");
    const result = await request({ kind: "recheck-ai" }).catch(
      () => ({ status: "refused", reason: "failed" }) as const,
    );
    if (result.status !== "accepted") return mark(CHECK_AI, result.reason);
    checkAnswered = true;
    endCheck();
  };
  const addedFiles = (how: "choose" | "paste" | "drop", results: AddedFiles | null): void => {
    mark("files", results === null ? "failed" : null);
    const notAdded = results?.filter(({ status }) => status !== "accepted" && status !== "removed");
    if (notAdded !== undefined) show({ notAdded });
    for (const event of attachmentUsage(how, results ?? [])) input.record?.(event);
  };
  const recheckAi = (): void => {
    if (readState()?.sending.kind === "ai-refused") void act("recheck-ai", { kind: "recheck-ai" });
  };
  const focused = (): void => {
    recheckAi();
    if (readState()?.freeCoach?.selected === true) {
      void request(FREE_COACH_FOCUS_ACTION).catch(
        () => ({ status: "refused", reason: "failed" }) as const,
      );
    }
  };
  const heard = (event: ChatWatchEvent): void => {
    const kind = event.kind === "change" ? event.change.kind : event.kind;
    const state = readState();
    if (state === null) return;
    endCheck();
    const everything = kind === "state" || kind === "erased";
    if (state.composer !== null && (everything || kind === "composer" || kind === "tick")) {
      draft.saved(state.composer.draft?.text ?? "");
    }
    if (everything || kind === "queue" || kind === "reply") outbox.told(state, everything);
    if (kind === "state") {
      outbox.connected();
      recheckAi();
    }
  };
  const feed = createChatFeed({
    clients,
    read: readState,
    show: (state) => show({ state }),
    link: (link) => show({ link }),
    heard,
  });

  const ask: CoachChatActions["ask"] = async (key, ask) => {
    mark(key, "busy");
    try {
      const answer = await ask(await clients.getClient());
      mark(key, null);
      return answer;
    } catch {
      mark(key, "failed");
      return null;
    }
  };

  return {
    actions: {
      type(text) {
        if (read().actions.send !== undefined) mark("send", null);
        draft.type(text);
      },
      addText: draft.add,
      send(text, attachmentIds) {
        if (isTooLong(text) || (text.trim() === "" && attachmentIds.length === 0)) return false;
        const question = readState()?.question;
        const kept = outbox.send({
          submissionId: crypto.randomUUID(),
          text: text.trim(),
          attachmentIds,
          seenQuestionId: question?.answer === "open" ? question.questionId : null,
        });
        mark("send", kept ? null : "failed");
        if (kept && text === draft.text()) draft.type("");
        return kept;
      },
      remove(submissionId) {
        mark(`remove:${submissionId}`, null);
        outbox.remove(submissionId);
      },
      act,
      checkAi,
      ask,
      readPlanChange: (changeId) =>
        ask(`plan-change:${changeId}`, (client) => client.call("plan_change.read", { changeId })),
      startPlanCreation() {
        const commandId = crypto.randomUUID();
        void ask("plan-creation", (client) => client.call("plan_creation.start", { commandId }));
      },
      addFiles(from) {
        mark("files", "busy");
        input.pickFiles(from).then(
          (results) => addedFiles(from, results),
          () => addedFiles(from, null),
        );
      },
      dismissFile(selectionId) {
        show({ notAdded: read().notAdded.filter((file) => file.selectionId !== selectionId) });
      },
      loadOlder: older.load,
      loadTo: older.loadTo,
      open: feed.open,
      moveOldMessages: () => void ask("move", input.moveOldMessages),
      record: (event) => input.record?.(event),
    },
    ready() {
      if (read().link !== "open") feed.open();
    },
    focused,
    dropped(event) {
      if (event.phase === "settled") return addedFiles("drop", event.results);
      if (read().actions.files === "busy") return false;
      mark("files", "busy");
      return true;
    },
    close() {
      feed.close();
      outbox.close();
      draft.close();
    },
  };
}
