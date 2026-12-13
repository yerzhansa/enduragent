import type { ChatAction, ChatQueueSnapshot } from "@enduragent/coach-contract";
import type { Preparation, PreparationResult, PreparedChange } from "@enduragent/engine";
import { cyclingWorkoutPreparation } from "@enduragent/sport-cycling";
import {
  filledCalendar,
  type FilledCalendar,
} from "../../../core/tests/helpers/filled-calendar.js";
import { createInvocationCoordinator } from "../../src/daemon/invocation-coordinator.js";
import { createWorkoutCard, type WorkoutCard } from "../../src/desktop-chat/workout-card.js";
import { createChatSignals } from "../../src/desktop-chat/wire.js";
import type { DesktopChatPorts } from "../../src/desktop-chat/ports.js";
import { desktopChatPorts } from "./desktop-chat-ports.js";

export type Press = Extract<ChatAction, { kind: "workout" }>["press"];

const NO_QUEUE: ChatQueueSnapshot = { schemaVersion: 1, revision: 0, items: [] };

export const ride = (change: Partial<Extract<PreparedChange, { kind: "add" }>> = {}) =>
  ({
    kind: "add",
    sport: "cycling",
    date: "1998-03-05",
    name: "Steady 50",
    durationSeconds: 3_000,
    description: "- 50m 120w",
    effort: "120 W",
    structure: null,
    trainingLoad: null,
    ...change,
  }) as const satisfies PreparedChange;

/** The real card on the real conversation, with a calendar that acts like intervals.icu. */
export async function desktopWorkoutCard(calendar: FilledCalendar = filledCalendar()) {
  const h = await desktopChatPorts();
  let ports: DesktopChatPorts;
  let card: WorkoutCard;
  let attempts = 0;
  let minute = 0;

  const open = () => {
    const opened: DesktopChatPorts = {
      ...h.ports,
      invocations: createInvocationCoordinator(),
      signals: createChatSignals(),
      intervals: calendar.client,
      accountId: () => calendar.now.account ?? "none",
    };
    ports = opened;
    card = createWorkoutCard(() => opened, h.dataDir);
  };
  open();

  const port = () => {
    const { workoutPreparation } = card.enginePorts;
    if (workoutPreparation === undefined) throw new Error("Chat cannot prepare workouts.");
    return workoutPreparation;
  };
  const view = async () => {
    const shown = await card.view();
    if (shown === null) throw new Error("No workout card is open.");
    return shown;
  };
  /** One run of a turn, up to the commit. */
  const attempt = (turnId: string) => {
    const attemptId = `attempt-${++attempts}`;
    return {
      prepare: (preparation: Preparation) =>
        port().prepare({ chatId: "desktop", turnId, attemptId, preparation }),
      settle: (outcome: "commit" | "abandon") =>
        port().settleTurn({ chatId: "desktop", turnId, attemptId, outcome }),
    };
  };
  const prepared = async (turnId: string, preparation: Preparation) => {
    const run = attempt(turnId);
    const result = await run.prepare(preparation);
    await run.settle("commit");
    return result;
  };
  const storeTurn = async (turnId: string) => {
    minute += 1;
    await h.turn(turnId, new Date(Date.parse("1998-03-03T09:00:00Z") + minute * 60_000).toJSON());
    h.now.queue = NO_QUEUE;
    await card.turnEnded(turnId, "stored");
  };

  return {
    h,
    calendar,
    card: () => card,
    ports: () => ports,
    view,
    attempt,
    prepared,
    storeTurn,
    async reply(turnId: string, changes: readonly PreparedChange[]): Promise<PreparationResult> {
      const result = await prepared(turnId, { kind: "complete", changes });
      await storeTurn(turnId);
      return result;
    },
    /** The message of this turn waits for Retry or Discard, as after a quit. */
    stopTurn(turnId: string) {
      h.now.queue = {
        schemaVersion: 1,
        revision: 1,
        items: [{ queuedMessageId: `queued-${turnId}`, messageId: `message-${turnId}` }],
        retryRequired: {
          claimId: `claim-${turnId}`,
          queuedMessageIds: [`queued-${turnId}`],
          turnId,
          status: "retry-required",
        },
      } as unknown as ChatQueueSnapshot;
    },
    async leaveTurn(turnId: string) {
      h.now.queue = NO_QUEUE;
      await card.turnEnded(turnId, "discarded");
    },
    /** A press on the card as it is on the screen, until everything it started has ended. */
    async press(press: Press, seen?: { readonly setId: string; readonly revision: number }) {
      const { setId, revision } = seen ?? (await view());
      const result = await card.press({ kind: "workout", setId, revision, press });
      await this.settled();
      return result;
    },
    async settled() {
      await ports.invocations.invoke({ key: "desktop-workout" }, async () => undefined);
    },
    restart: open,
    async entries() {
      const rows = await h.ports.timeline.readVisibleAfter({ occurredAtMs: 0, seq: 0 }, 100);
      return rows.map(({ kind, displayJson }) => {
        const entry = JSON.parse(displayJson);
        if (kind === "card") return `card: ${entry.card.workouts[0].name}`;
        if (kind === "card-resolved") return entry.resolution.answer as string;
        return `${kind}: ${entry.turnId as string}`;
      });
    },
    async results() {
      const rows = await h.ports.timeline.readVisibleAfter({ occurredAtMs: 0, seq: 0 }, 100);
      return rows
        .filter(({ kind }) => kind === "card-resolved")
        .map(({ displayJson }) => JSON.parse(displayJson).resolution);
    },
    /** The preparation that the Coach's own tool makes from its input. */
    async toolInput(input: unknown): Promise<Preparation> {
      let made: Preparation | undefined;
      const registration = cyclingWorkoutPreparation.createTool(
        async (preparation) => {
          made = preparation;
          return { kind: "prepared", changeCount: 1 };
        },
        { askedDuration: true },
      );
      await registration.tool.execute?.(input as never, { toolCallId: "call", messages: [] });
      if (made === undefined) throw new Error("The tool prepared nothing.");
      return made;
    },
    async close() {
      await card.view().catch(() => null);
      await h.close();
    },
  };
}

export type DesktopWorkoutCardHarness = Awaited<ReturnType<typeof desktopWorkoutCard>>;
