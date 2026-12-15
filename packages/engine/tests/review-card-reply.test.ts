import { afterEach, describe, expect, it, vi } from "vitest";
import type { TurnEvent } from "@enduragent/coach-contract";
import type { GenerateOptions } from "../src/sport.js";
import { TURN_WALL_CLOCK_MS } from "../src/agent/turn-budget.js";
import {
  callTool,
  desktopPolicy,
  easyRide,
  modeChat,
  removeModeChats,
} from "./helpers/mode-chat.js";

afterEach(() => {
  vi.restoreAllMocks();
  removeModeChats();
});

const TODAY = new Date().toISOString().slice(0, 10);
const CLAIM = "Your easy hour is ready on the workout card.";
const FAILED = "I couldn't prepare this workout review. No changes were applied.";
const easyHour = {
  preparation: {
    kind: "complete",
    changes: [{ kind: "add-cycling", date: TODAY, workout: easyRide }],
  },
};

type ChatInput = Parameters<typeof modeChat>[0];

async function replyTo(message: string, input: ChatInput) {
  const chat = modeChat({ policy: desktopPolicy, ...input });
  const events: TurnEvent[] = [];
  const text = await chat.agent.chat("desktop", message, undefined, (event) => events.push(event));
  return { chat, text, streamed: streamedText(events), events };
}

function streamedText(events: readonly TurnEvent[]): string {
  return events.map((event) => (event.type === "text_delta" ? event.delta : "")).join("");
}

describe("a reply in a chat with the workout card", () => {
  it("streams an ordinary reply and makes exactly one AI call", async () => {
    const events: TurnEvent[] = [];
    const seenBeforeTheEnd: string[] = [];
    const chat = modeChat({
      policy: desktopPolicy,
      coachTexts: [" Keep them easy."],
      onCoachCall: async (options) => {
        options.onTextDelta?.("Two rides this week.");
        seenBeforeTheEnd.push(streamedText(events));
      },
    });
    await chat.agent.chat("desktop", "How was my week?", undefined, (event) => events.push(event));
    expect(seenBeforeTheEnd).toEqual(["Two rides this week."]);
    expect(streamedText(events)).toBe("Two rides this week. Keep them easy.");
    expect(chat.coachCalls).toHaveLength(1);
    expect(chat.checks).toEqual([]);
  });

  it("keeps the part already written when the athlete presses Stop", async () => {
    const events: TurnEvent[] = [];
    const chat = modeChat({
      policy: desktopPolicy,
      onCoachCall: async (options) => {
        await callTool(options, "prepare_workout_changes", easyHour);
        options.onTextDelta?.("Your easy hour");
        expect(chat.agent.stopChat("desktop", "turn-1")).toBe(true);
        options.signal?.throwIfAborted();
      },
    });
    const text = await chat.agent.chat(
      "desktop",
      "Add an easy hour",
      undefined,
      (event) => events.push(event),
      undefined,
      "turn-1",
    );
    expect(text).toBe("Your easy hour");
    expect(events.at(-1)).toMatchObject({ type: "interrupted", text: "Your easy hour" });
    expect(chat.settleTurn).toHaveBeenCalledExactlyOnceWith(
      expect.objectContaining({ outcome: "abandon" }),
    );
    expect(chat.checks).toEqual([]);
  });

  it("corrects a false claim that a workout is ready, with one more call that makes the card", async () => {
    const { chat, text, streamed } = await replyTo("Add an easy hour", {
      coachTexts: [CLAIM, "It is on the card now."],
      check: () => "requires_preparation",
      onCoachCall: async (options) => {
        if (alreadyClaimed(options.messages)) {
          await callTool(options, "prepare_workout_changes", easyHour);
        }
      },
    });
    expect(text).toBe(`${CLAIM}\n\nIt is on the card now.`);
    expect(streamed).toBe(text);
    expect(chat.checks).toHaveLength(1);
    expect(chat.coachCalls).toHaveLength(2);
    expect(chat.settleTurn).toHaveBeenCalledWith(expect.objectContaining({ outcome: "commit" }));
  });

  it("adds a line below a false claim when the correction makes no card either", async () => {
    const { text, streamed, chat } = await replyTo("Add an easy hour", {
      coachTexts: [CLAIM, CLAIM],
      check: () => "requires_preparation",
    });
    expect(text).toBe(`${CLAIM}\n\n${FAILED}`);
    expect(streamed).toBe(text);
    expect(chat.settleTurn).toHaveBeenCalledWith(expect.objectContaining({ outcome: "abandon" }));
  });

  it("checks a reply that looked at the waiting card and prepared nothing", async () => {
    const { chat, text } = await replyTo("Añade una hora suave", {
      coachTexts: ["Listo."],
      check: () => "no_preparation_required",
      onCoachCall: async (options) => {
        await callTool(options, "get_pending_workout_changes", {});
      },
    });
    expect(text).toBe("Listo.");
    expect(chat.checks).toHaveLength(1);
  });

  it("adds a line below a false claim after the workout tool failed", async () => {
    const { chat, text, streamed } = await replyTo("Add an easy hour", {
      coachTexts: ["All set."],
      check: () => "false_claim",
      onCoachCall: async (options) => {
        await expect(
          callTool(options, "prepare_workout_changes", { preparation: { kind: "complete" } }),
        ).rejects.toThrow();
      },
    });
    expect(text).toBe(`All set.\n\n${FAILED}`);
    expect(streamed).toBe(text);
    expect(chat.checks).toHaveLength(1);
    expect(chat.coachCalls).toHaveLength(1);
  });

  it.each([
    ["unclear", () => "The reply is fine."],
    ["failed", failCheck],
  ])("leaves a correct reply as it is after a check that is %s", async (_name, check) => {
    const answer = "Your calendar has three easy rides this week.";
    const { chat, text, streamed, events } = await replyTo("What is planned?", {
      coachTexts: [answer],
      check,
    });
    expect(chat.checks).toHaveLength(1);
    expect(text).toBe(answer);
    expect(streamed).toBe(answer);
    expect(events.at(-1)).toMatchObject({ type: "final-text", text: answer });
  });

  it("adds a line when the workout tool failed and the check is unclear", async () => {
    const { text, streamed } = await replyTo("Add an easy hour", {
      coachTexts: ["All set."],
      check: () => "The reply is fine.",
      onCoachCall: async (options) => {
        await expect(
          callTool(options, "prepare_workout_changes", { preparation: { kind: "complete" } }),
        ).rejects.toThrow();
      },
    });
    expect(text).toBe("All set.\n\nThe coaching response could not be verified. Please try again.");
    expect(streamed).toBe(text);
  });

  it("keeps and saves the reply after 20 seconds when the check never answers", async () => {
    const answer = "Your calendar has three easy rides this week.";
    const clock = silentProvider();
    const { chat, text, events } = await replyTo("What is planned?", {
      coachTexts: [answer, "Rest."],
      check: clock.neverAnswers,
      ports: { now: clock.now },
    });
    expect(clock.now()).toBe(20_000);
    expect(text).toBe(answer);
    expect(events.at(-1)).toMatchObject({ type: "final-text", text: answer });
    expect(await chat.agent.chat("desktop", "And tomorrow?")).toBe("Rest.");
    expect(JSON.stringify(chat.coachCalls[1]?.messages)).toContain(answer);
  });

  it("saves the reply before the turn ends when the call that makes the card never answers", async () => {
    const clock = silentProvider();
    const { chat, text, streamed } = await replyTo("Add an easy hour", {
      coachTexts: [CLAIM, "", "Rest."],
      check: () => "requires_preparation",
      ports: { now: clock.now },
      onCoachCall: async (options) => {
        const asksForCard = JSON.stringify(options.messages?.at(-1)).includes("Host correction");
        if (asksForCard) await clock.neverAnswers(options);
      },
    });
    expect(clock.now()).toBeLessThan(TURN_WALL_CLOCK_MS);
    expect(text).toBe(`${CLAIM}\n\n${FAILED}`);
    expect(streamed).toBe(text);
    expect(await chat.agent.chat("desktop", "And tomorrow?")).toBe("Rest.");
    expect(JSON.stringify(chat.coachCalls[2]?.messages)).toContain(CLAIM);
  });

  it("saves the line it shows when the Coach wrote nothing", async () => {
    const saved = vi.fn();
    const { text, streamed } = await replyTo("Añade una hora suave", {
      coachTexts: [""],
      ports: {
        transcriptWriter: { appendCompletedTurn: saved },
        language: {
          resolveFor: async () => ({ language: "es", source: "message", locale: "es-ES" }),
        },
      },
      onCoachCall: async (options) => {
        await expect(
          callTool(options, "prepare_workout_changes", { preparation: { kind: "complete" } }),
        ).rejects.toThrow();
      },
    });
    expect(streamed).toBe(
      "No pude preparar esta revisión de entrenamientos. No se aplicó ningún cambio.",
    );
    expect(text).toBe(streamed);
    expect(saved).toHaveBeenCalledWith(expect.objectContaining({ coachText: streamed }));
  });

  it("writes the added line in the language of the reply", async () => {
    const claim = "Tu hora suave está en la tarjeta.";
    const { text, streamed } = await replyTo("Añade una hora suave", {
      coachTexts: [claim, claim],
      check: () => "requires_preparation",
      ports: {
        language: {
          resolveFor: async () => ({ language: "es", source: "message", locale: "es-ES" }),
        },
      },
    });
    expect(text).toBe(
      `${claim}\n\nNo pude preparar esta revisión de entrenamientos. No se aplicó ningún cambio.`,
    );
    expect(streamed).toBe(text);
  });

  it("makes no check after a prepared workout or a Plan change", async () => {
    const prepared = await replyTo("Add an easy hour", {
      coachTexts: [CLAIM],
      onCoachCall: async (options) => {
        await callTool(options, "prepare_workout_changes", easyHour);
      },
    });
    expect(prepared.text).toBe(CLAIM);
    expect(prepared.streamed).toBe(CLAIM);
    expect(prepared.chat.checks).toEqual([]);

    const planChange = await replyTo("Make Thursday easier", {
      coachTexts: ["I am checking it. Your calendar stays the same until then."],
      ports: {
        planChangeInReply: {
          check: async () => ({
            status: "card",
            changeId: "change-1",
            title: "Easier Thursday",
            summary: "Thursday becomes an easy ride.",
          }),
        },
      },
      onCoachCall: async (options) => {
        await callTool(options, "request_plan_change", {});
      },
    });
    expect(planChange.chat.checks).toEqual([]);
    expect(planChange.chat.coachCalls).toHaveLength(1);
  });

  it.each([
    "I put it on your calendar.",
    "I sent it to intervals.icu.",
    "El entrenamiento está en la tarjeta.",
    "Das Training ist auf der Karte.",
    "La séance est sur la carte.",
    "L'allenamento è nella scheda.",
    "O treino está no cartão.",
    "De training staat op de kaart.",
    "Trening jest na karcie.",
    "Passet finns på kortet.",
    "Harjoitus on kortilla.",
    "ワークアウトはカードにあります。",
    "운동이 카드에 있습니다.",
    "训练已在卡片上。",
    "訓練已加到日曆。",
  ])("looks closer at a reply that claims a place for the workout: %s", async (claim) => {
    const { chat } = await replyTo("Add an easy hour", { coachTexts: [claim] });
    expect(chat.checks).toHaveLength(1);
  });

  it.each([
    "Keep your cardio easy tomorrow.",
    "Ett kort pass räcker i dag.",
    "Een korte rit is genoeg.",
    "Your FTP is 268 W, so ride 60 min at 170 W.",
  ])("spends no extra call on ordinary advice: %s", async (advice) => {
    const { chat } = await replyTo("What should I ride?", { coachTexts: [advice] });
    expect(chat.checks).toEqual([]);
  });

  it("still holds the text and checks it where the host has no policy", async () => {
    const { chat, events } = await replyTo("How was my week?", { policy: undefined });
    expect(events.filter((event) => event.type === "text_delta")).toHaveLength(1);
    expect(chat.checks).toHaveLength(1);
  });
});

function silentProvider() {
  let clock = 0;
  const deadlines: { readonly ms: number; readonly controller: AbortController }[] = [];
  vi.spyOn(AbortSignal, "timeout").mockImplementation((ms) => {
    const controller = new AbortController();
    deadlines.push({ ms, controller });
    return controller.signal;
  });
  return {
    now: () => clock,
    neverAnswers: async (options: GenerateOptions): Promise<string> => {
      const deadline = deadlines.at(-1);
      clock += deadline?.ms ?? 0;
      deadline?.controller.abort(new DOMException("The call timed out", "TimeoutError"));
      options.signal?.throwIfAborted();
      throw new Error("The call has no deadline");
    },
  };
}

function failCheck(): string {
  throw new Error("The check is down");
}

function alreadyClaimed(messages: readonly { readonly content: unknown }[] | undefined): boolean {
  return JSON.stringify(messages ?? []).includes(CLAIM);
}
