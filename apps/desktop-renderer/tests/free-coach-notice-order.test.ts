import type {
  AiFailedHold,
  ChatState,
  FreeCoachState,
  FreeCoachView,
  StoppedReply,
} from "@enduragent/coach-contract";
import { describe, expect, it } from "vitest";
import { chatNotice, type ChatNotice } from "../src/coach-chat/notice";
import { EMPTY_CHAT, type ChatSurface } from "../src/coach-chat/state";
import { FREE_COACH_SIGNED_OUT } from "../src/free-coach/view";
import { chatState } from "./coach-chat-harness";

type Sending = ChatState["sending"];
type Kind = ChatNotice["kind"];

const FREE = "enduragent-free";
const SENDINGS: readonly Sending[] = [
  { kind: "ready", capReachedUsd: null },
  { kind: "ready", capReachedUsd: 0.5 },
  { kind: "no-ai" },
  { kind: "spend-cap", capUsd: 0.5, opensAt: "1998-05-15T00:00:00.000Z" },
  { kind: "ai-refused", failure: "auth", provider: "anthropic" },
  { kind: "ai-refused", failure: "billing", provider: FREE },
  { kind: "ai-refused", failure: "auth", provider: FREE },
  { kind: "ai-refused", failure: "model", provider: FREE },
];
const KEY_NOTICES: readonly (AiFailedHold | null)[] = [
  null,
  { kind: "ai-failed", errorKind: "auth", provider: "anthropic", access: "a" },
  { kind: "ai-failed", errorKind: "billing", provider: FREE, access: "a" },
  { kind: "ai-failed", errorKind: "model", provider: FREE, access: "a" },
];
const STOPPED_REASONS: readonly (StoppedReply["reason"] | null)[] = [
  null,
  "stopped",
  "free-coach-unavailable",
];
const STATES: readonly FreeCoachState[] = [
  "signed-out",
  "signing-in",
  "paused",
  "connected",
  "low",
  "out-of-credits",
  "other-device",
  "deleting",
];
const CREDITS: readonly (number | null)[] = [null, 0, 2, 8, 42];
const MODEL_UPDATES: readonly FreeCoachView["modelUpdate"][] = [null, "applying", "failed"];

const FEEDS: readonly (FreeCoachView | undefined)[] = [
  undefined,
  ...STATES.flatMap((state) =>
    [true, false].flatMap((selected) =>
      CREDITS.flatMap((credits) =>
        MODEL_UPDATES.map((modelUpdate): FreeCoachView => ({
          ...FREE_COACH_SIGNED_OUT,
          state,
          selected,
          credits,
          modelUpdate,
        })),
      ),
    ),
  ),
];

const RANK: Readonly<Record<Kind, number>> = {
  "free-coach-out": 1,
  "free-coach-other-device": 2,
  key: 3,
  "spend-cap": 4,
  stopped: 5,
  "ai-check": 6,
  "free-coach-held": 7,
  "free-model": 8,
  "free-coach-low": 9,
  connecting: 10,
};

interface Mix {
  readonly sending: Sending;
  readonly keyNotice: AiFailedHold | null;
  readonly stopped: StoppedReply["reason"] | null;
  readonly freeModelInUse: boolean;
  readonly feed: FreeCoachView | undefined;
  readonly lost: boolean;
}

function surface(mix: Mix): ChatSurface {
  const stopped =
    mix.stopped === null ? null : { turnId: "t", messages: [], text: "", reason: mix.stopped };
  const state = chatState({ sending: mix.sending, stopped, freeCoach: mix.feed });
  return { ...EMPTY_CHAT, link: mix.lost ? "lost" : "open", state };
}

function present(mix: Mix): Set<Kind> {
  const { sending, keyNotice, feed } = mix;
  const freeHold = sending.kind === "ai-refused" && sending.provider === FREE ? sending : null;
  const shown = feed?.selected === true ? feed : null;
  const sources = new Set<Kind>();
  if (freeHold?.failure === "billing" || shown?.state === "out-of-credits") {
    sources.add("free-coach-out");
  }
  if (freeHold?.failure === "auth" || shown?.state === "other-device") {
    sources.add("free-coach-other-device");
  }
  if (keyNotice !== null && keyNotice.provider !== FREE) sources.add("key");
  if (sending.kind === "spend-cap" || (sending.kind === "ready" && sending.capReachedUsd !== null))
    sources.add("spend-cap");
  if (mix.stopped !== null) sources.add("stopped");
  if (freeHold?.failure === "model" && feed?.modelUpdate !== "applying") {
    sources.add("free-coach-held");
  }
  if (mix.freeModelInUse) sources.add("free-model");
  if (shown?.state === "low" && shown.credits !== null) sources.add("free-coach-low");
  if (mix.lost) sources.add("connecting");
  return sources;
}

function* everyMix(): Generator<Mix> {
  for (const sending of SENDINGS)
    for (const keyNotice of KEY_NOTICES)
      for (const stopped of STOPPED_REASONS)
        for (const freeModelInUse of [false, true])
          for (const feed of FEEDS)
            for (const lost of [false, true])
              yield { sending, keyNotice, stopped, freeModelInUse, feed, lost };
}

describe("the Free Coach notice order (FR-047, D-017)", () => {
  it("always picks the first source in the FR-047 order, for every mix of sources", () => {
    let checked = 0;
    for (const mix of everyMix()) {
      const sources = present(mix);
      const expected = [...sources].sort((a, b) => RANK[a] - RANK[b])[0] ?? null;
      const notice = chatNotice(surface(mix), mix);
      expect(notice?.kind ?? null, JSON.stringify(mix)).toBe(expected);
      checked += 1;
    }
    expect(checked).toBe(
      SENDINGS.length * KEY_NOTICES.length * STOPPED_REASONS.length * 2 * FEEDS.length * 2,
    );
  });

  it("out of credits beats low, also with 1 or 2 credits left (EC-17, CL-004)", () => {
    for (const mix of everyMix()) {
      const notice = chatNotice(surface(mix), mix);
      if (notice?.kind !== "free-coach-low") continue;
      expect(present(mix).has("free-coach-out")).toBe(false);
      expect(mix.feed?.state).toBe("low");
    }
  });

  it("shows no feed-derived Free Coach notice while Free Coach is not the selected AI (P1-3)", () => {
    for (const mix of everyMix()) {
      if (mix.feed?.selected === true) continue;
      const kind = chatNotice(surface(mix), mix)?.kind;
      const freeHold = mix.sending.kind === "ai-refused" && mix.sending.provider === FREE;
      expect(kind).not.toBe("free-coach-low");
      if (!freeHold) {
        expect(kind).not.toBe("free-coach-out");
        expect(kind).not.toBe("free-coach-other-device");
        expect(kind).not.toBe("free-coach-held");
      }
    }
  });

  it("never shows a Free Coach hold as another lane's key notice (FR-044, C-006)", () => {
    for (const mix of everyMix()) {
      const notice = chatNotice(surface(mix), mix);
      if (notice?.kind === "key") expect(notice.problem.provider).not.toBe(FREE);
    }
  });

  it("shows nothing for a Free Coach model hold while the new model is being applied (FR-024)", () => {
    for (const mix of everyMix()) {
      const notice = chatNotice(surface(mix), mix);
      if (mix.feed?.modelUpdate === "applying") expect(notice?.kind).not.toBe("free-coach-held");
    }
  });
});
