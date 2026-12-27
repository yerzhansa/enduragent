import type {
  ChatActParams,
  ChatActResult,
  ChatState,
  ChatWatchEvent,
  ChatWatchResult,
  GetTimelinePageRpcParams,
  GetTimelinePageRpcResult,
  TimelinePageItem,
} from "@enduragent/coach-contract";
import { createCoachChat } from "../src/coach-chat/actions";
import { EMPTY_CHAT, type ChatSurface } from "../src/coach-chat/state";
import type { DesktopCoachClient, DesktopCoachClientProvider } from "../src/coach-client";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { recordUsage } from "../src/usage-events/record";

export const EMPTY_CHAT_STATE: ChatState = {
  today: "2031-05-14",
  items: [],
  reachedStart: true,
  migration: "ready",
  waiting: [],
  reply: null,
  stopped: null,
  sending: { kind: "ready", capReachedUsd: null },
  question: null,
  workout: null,
  plan: null,
  planPlaces: [],
  composer: null,
  waitingCards: [],
  unread: [],
};

export const OPEN_CHAT: ChatSurface = { ...EMPTY_CHAT, link: "open", state: EMPTY_CHAT_STATE };

export function chatState(values: Partial<ChatState> = {}): ChatState {
  return { ...EMPTY_CHAT_STATE, ...values };
}

export function turnItem(
  seq: number,
  values: { readonly athleteText?: string; readonly coachText?: string } = {},
): TimelinePageItem {
  return {
    seq,
    localDay: "2031-05-14",
    entry: {
      kind: "turn",
      turnId: `turn-${seq}`,
      completedAt: "2031-05-14T08:00:00.000Z",
      athleteText: values.athleteText ?? `Question ${seq}`,
      coachText: values.coachText ?? `Answer ${seq}`,
    },
  };
}

export interface FakeWatch {
  send(event: ChatWatchEvent): void;
  end(ended: ChatWatchResult["ended"]): void;
  fail(error: unknown): void;
}

type Answer = unknown;

export interface FakeCoach {
  readonly clients: DesktopCoachClientProvider;
  readonly watches: FakeWatch[];
  readonly actions: ChatActParams["action"][];
  readonly calls: { readonly method: string; readonly params: unknown }[];
  act: (action: ChatActParams["action"]) => Promise<ChatActResult> | ChatActResult;
  answer: (method: string, params: unknown) => Promise<Answer> | Answer;
  offline: boolean;
  connectionOpens(): void;
}

export function fakeCoach(): FakeCoach {
  const listeners = new Set<() => void>();
  const refused = (): never => {
    throw new Error("The coach process is not there");
  };
  const call = async (
    method: string,
    params: unknown,
    options?: { readonly onEvent?: (event: ChatWatchEvent) => void },
  ): Promise<Answer> => {
    if (coach.offline) refused();
    if (method === "chat.watch") {
      return new Promise((resolve, reject) => {
        coach.watches.push({
          send: (event) => options?.onEvent?.(event),
          end: (ended) => resolve({ ended }),
          fail: reject,
        });
      });
    }
    if (method === "chat.act") {
      const { action } = params as ChatActParams;
      coach.actions.push(action);
      return coach.act(action);
    }
    coach.calls.push({ method, params });
    return coach.answer(method, params);
  };
  const client = { call } as unknown as DesktopCoachClient;
  const coach: FakeCoach = {
    clients: {
      getClient: async () => (coach.offline ? refused() : client),
      reconnect: async () => client,
      onConnectionOpen: (listener) => {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      close: async () => {},
    },
    watches: [],
    actions: [],
    calls: [],
    act: () => ({ status: "accepted" }),
    answer: () => ({}),
    offline: false,
    connectionOpens: () => {
      for (const listener of listeners) listener();
    },
  };
  return coach;
}

export function memoryStorage(values: Record<string, string> = {}): Storage {
  const kept = new Map(Object.entries(values));
  return {
    get length() {
      return kept.size;
    },
    clear: () => kept.clear(),
    getItem: (key) => kept.get(key) ?? null,
    key: (index) => [...kept.keys()][index] ?? null,
    removeItem: (key) => void kept.delete(key),
    setItem: (key, value) => void kept.set(key, value),
  };
}

type PickFiles = Parameters<typeof createCoachChat>[0]["pickFiles"];

export function startChat(
  storage = memoryStorage(),
  surface: { read: () => ChatSurface; show: (change: Partial<ChatSurface>) => void } = kept(),
  pickFiles: PickFiles = async () => [],
) {
  const coach = fakeCoach();
  let pages: (
    request: GetTimelinePageRpcParams,
  ) => Promise<GetTimelinePageRpcResult> = async () => ({
    schemaVersion: 1,
    status: "restart-required",
  });
  const chat = createCoachChat({
    clients: coach.clients,
    storage,
    ...surface,
    readPage: (request) => pages(request),
    moveOldMessages: async () => undefined,
    pickFiles,
    record: recordUsage,
  });
  return {
    chat,
    coach,
    storage,
    surface: surface.read,
    answerPages: (next: typeof pages) => (pages = next),
    send: (event: ChatWatchEvent) => coach.watches.at(-1)?.send(event),
    async show(state: ChatState) {
      chat.ready();
      await Promise.resolve();
      await Promise.resolve();
      coach.watches.at(-1)?.send({ kind: "state", epoch: "a", seq: 0, state });
    },
  };
}

function kept() {
  let surface = EMPTY_CHAT;
  return {
    read: () => surface,
    show: (change: Partial<ChatSurface>) => void (surface = { ...surface, ...change }),
  };
}

export function startChatOnScreen(storage = memoryStorage(), pickFiles?: PickFiles) {
  const { getState, setState } = useEnduragentStore;
  setState({ coachChat: EMPTY_CHAT, onboarding: READY_ONBOARDING, activeView: "chat" });
  const started = startChat(
    storage,
    { read: () => getState().coachChat, show: getState().showCoachChat },
    pickFiles,
  );
  getState().bindCoachChatActions(started.chat.actions);
  return {
    ...started,
    close() {
      started.chat.close();
      setState({ coachChat: EMPTY_CHAT, coachChatActions: null, composerPrefill: null });
    },
  };
}
