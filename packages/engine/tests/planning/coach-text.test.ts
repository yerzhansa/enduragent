import { describe, expect, it } from "vitest";
import {
  coachTextMarker,
  coachTextStep,
  COACH_TEXT_NOT_WRITTEN,
  type CoachText,
  type CoachTextBasis,
  type CoachTextData,
  type CoachTextEvent,
  type CoachTextFrom,
  type CoachTextMatch,
} from "../../src/planning/coach-text.js";
import { walk, type Step } from "./state-walk.js";

type Match = "pending" | "workout:thu" | "no-workout";

interface World {
  readonly match: Match;
  readonly page: "open" | "closed";
  readonly text: CoachText;
  readonly replies: number;
  readonly asks: number;
  readonly model: "up" | "down";
  readonly spentOnOpenAfterModelFailure: boolean;
  readonly file: boolean;
  readonly streams: "none" | "in";
  readonly laps: "none" | "in";
  readonly gaveUp: boolean;
  readonly startedFrom: CoachTextFrom | null;
}

const THURSDAY: CoachTextMatch = { kind: "workout", planWorkoutId: "thu" };
const NO_WORKOUT: CoachTextMatch = { kind: "no-workout" };

function dataOf(world: Pick<World, "file" | "streams" | "laps" | "gaveUp">): CoachTextData {
  if (!world.file) return "summary";
  if (world.streams === "none") return world.gaveUp ? "summary" : "waiting-for-file";
  return world.laps === "in" ? "laps" : "file";
}

function basis(match: Match, data: CoachTextData = "file"): CoachTextBasis {
  if (match === "pending") return { kind: "waiting-for-match" };
  return { kind: "decided", match: match === "no-workout" ? NO_WORKOUT : THURSDAY, data };
}

function basisOf(world: World): CoachTextBasis {
  return basis(world.match, dataOf(world));
}

function matchName(match: CoachTextMatch): Match {
  return match.kind === "no-workout" ? "no-workout" : "workout:thu";
}

function apply(world: World, event: CoachTextEvent, asked: "asked" | "not-asked"): World {
  const step = coachTextStep(world.text, event);
  const data = dataOf(world);
  const writes = step.effect.kind === "write";
  return {
    ...world,
    text: step.text,
    replies: world.replies + (writes ? 1 : 0),
    asks: world.asks + (asked === "asked" ? 1 : 0),
    startedFrom: writes && data !== "waiting-for-file" ? data : world.startedFrom,
  };
}

function finished(world: World): World {
  return apply(world, { type: "writing-finished", from: world.startedFrom ?? "file" }, "not-asked");
}

function next(world: World): readonly Step<World>[] {
  const steps: Step<World>[] = [];
  if (world.page === "closed") {
    const opened = apply(world, { type: "athlete-opens", basis: basisOf(world) }, "asked");
    steps.push([
      "the athlete opens it",
      {
        ...opened,
        page: "open",
        spentOnOpenAfterModelFailure:
          world.spentOnOpenAfterModelFailure ||
          (world.text.kind === "failed" &&
            world.text.failedBy === "model" &&
            opened.replies > world.replies),
      },
    ]);
  } else {
    steps.push(["the athlete leaves", { ...world, page: "closed" }]);
    if (world.match !== "pending" && (world.text.kind === "kept" || world.text.kind === "failed")) {
      steps.push([
        "the athlete presses Write again",
        apply(world, { type: "athlete-asks-again", basis: basisOf(world) }, "asked"),
      ]);
    }
  }
  if (world.match === "pending") {
    for (const decided of ["workout:thu", "no-workout"] as const) {
      steps.push([
        `the athlete decides the match: ${decided}`,
        apply(
          { ...world, match: decided },
          { type: "match-decided", basis: basis(decided, dataOf(world)), page: world.page },
          "not-asked",
        ),
      ]);
    }
  } else {
    const other = world.match === "workout:thu" ? "no-workout" : "workout:thu";
    steps.push([`the athlete changes the match later to ${other}`, { ...world, match: other }]);
  }
  const arrives = (label: string, arrived: World): void => {
    steps.push([
      label,
      world.page === "open"
        ? apply(arrived, { type: "athlete-opens", basis: basisOf(arrived) }, "not-asked")
        : arrived,
    ]);
  };
  if (world.file && world.streams === "none") {
    arrives("the file's data arrives", { ...world, streams: "in" });
    if (!world.gaveUp) {
      arrives("3 days pass and a check finds no file data", { ...world, gaveUp: true });
    }
  }
  if (!world.file) {
    steps.push(["a record with the ride's file joins it", { ...world, file: true, streams: "in" }]);
  }
  if (world.file && world.laps === "none" && world.match === "workout:thu") {
    steps.push(["the laps arrive", { ...world, laps: "in" }]);
  }
  if (world.text.kind === "writing") {
    steps.push(
      world.model === "up"
        ? ["the coach finishes", finished(world)]
        : ["the coach fails", apply(world, { type: "writing-failed" }, "not-asked")],
    );
    steps.push([
      "the app quits while the coach writes",
      { ...apply(world, { type: "writing-abandoned" }, "not-asked"), page: "closed" },
    ]);
  }
  steps.push([
    "the model goes up or down",
    { ...world, model: world.model === "up" ? "down" : "up" },
  ]);
  return steps;
}

const RULES = {
  NoReplyWithoutAsking: (world: World) => world.replies <= world.asks,
  NoTextBeforeTheMatch: (world: World) =>
    world.text.kind !== "writing" || world.match !== "pending",
  KeptTextIsHonest: (world: World) => {
    if (world.text.kind !== "kept") return true;
    const marker = coachTextMarker(world.text, basisOf(world)).kind;
    if (matchName(world.text.writtenFor) !== world.match) {
      return marker === "written-for-another-match";
    }
    if (world.file && world.text.writtenFrom === "summary") {
      return world.streams === "in" ? marker === "written-before-file" : world.gaveUp;
    }
    if (world.text.writtenFrom === "file" && dataOf(world) === "laps") {
      return marker === "written-before-laps";
    }
    return marker === "current";
  },
  NeverStuckWriting: (world: World) =>
    world.page !== "closed" ||
    world.text.kind !== "failed" ||
    world.text.failedBy !== "interrupted" ||
    world.match === "pending" ||
    dataOf(world) === "waiting-for-file" ||
    coachTextStep(world.text, { type: "athlete-opens", basis: basisOf(world) }).effect.kind ===
      "write",
  OpenAfterModelFailureSpendsNothing: (world: World) => !world.spentOnOpenAfterModelFailure,
};

const STARTS: readonly World[] = (["pending", "no-workout"] as const).flatMap((match) =>
  (["up", "down"] as const).flatMap((model) =>
    [true, false].map((file) => ({
      match,
      page: "closed" as const,
      text: COACH_TEXT_NOT_WRITTEN,
      replies: 0,
      asks: 0,
      model,
      spentOnOpenAfterModelFailure: false,
      file,
      streams: "none" as const,
      laps: "none" as const,
      gaveUp: false,
      startedFrom: null,
    })),
  ),
);

describe("the coach's text for an Activity or a missed workout", () => {
  it("keeps every rule on every path with at most two asks", () => {
    const result = walk({
      initial: STARTS,
      next,
      key: (world) => JSON.stringify(world),
      rules: RULES,
      maxDepth: 12,
      within: (world) => world.asks <= 2 && world.replies <= 2,
    });
    expect(result.broken).toEqual([]);
    expect(result.states).toBeGreaterThan(500);
  });

  it("says which match a kept review was written for after the match changes", () => {
    const opened = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("no-workout"),
    });
    expect(opened.effect).toEqual({ kind: "write", for: NO_WORKOUT });
    const kept = coachTextStep(opened.text, { type: "writing-finished", from: "file" }).text;
    expect(coachTextMarker(kept, basis("no-workout"))).toEqual({ kind: "current" });
    expect(coachTextMarker(kept, basis("workout:thu"))).toEqual({
      kind: "written-for-another-match",
      writtenFor: NO_WORKOUT,
    });
  });

  it("waits for Confirm or Not this one before writing", () => {
    const opened = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("pending"),
    });
    expect(opened.effect).toEqual({ kind: "none" });
    const decided = coachTextStep(opened.text, {
      type: "match-decided",
      basis: basis("workout:thu"),
      page: "open",
    });
    expect(decided.effect).toEqual({ kind: "write", for: THURSDAY });
  });

  it("writes a synced ride's first verdict once, and never while its match waits", () => {
    expect(
      coachTextStep(COACH_TEXT_NOT_WRITTEN, { type: "ride-synced", basis: basis("pending") })
        .effect,
    ).toEqual({ kind: "none" });
    expect(
      coachTextStep(COACH_TEXT_NOT_WRITTEN, {
        type: "ride-synced",
        basis: basis("workout:thu", "waiting-for-file"),
      }).effect,
    ).toEqual({ kind: "none" });
    const synced = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "ride-synced",
      basis: basis("no-workout"),
    });
    expect(synced.effect).toEqual({ kind: "write", for: NO_WORKOUT });
    for (const text of [
      synced.text,
      { kind: "kept", writtenFor: NO_WORKOUT, writtenFrom: "file" },
      { kind: "failed", startedFor: NO_WORKOUT, failedBy: "interrupted" },
    ] as const) {
      expect(
        coachTextStep(text, { type: "ride-synced", basis: basis("no-workout") }).effect,
      ).toEqual({ kind: "none" });
    }
  });

  it("never rewrites a kept text by itself", () => {
    const kept: CoachText = { kind: "kept", writtenFor: NO_WORKOUT, writtenFrom: "file" };
    expect(
      coachTextStep(kept, { type: "athlete-opens", basis: basis("workout:thu") }).effect,
    ).toEqual({ kind: "none" });
    expect(
      coachTextStep(kept, { type: "match-decided", basis: basis("workout:thu"), page: "open" })
        .effect,
    ).toEqual({ kind: "none" });
  });

  it("tries a text the model failed again only when the athlete asks", () => {
    const failed: CoachText = { kind: "failed", startedFor: NO_WORKOUT, failedBy: "model" };
    expect(
      coachTextStep(failed, { type: "match-decided", basis: basis("no-workout"), page: "open" })
        .effect,
    ).toEqual({ kind: "none" });
    expect(
      coachTextStep(failed, { type: "athlete-opens", basis: basis("no-workout") }).effect,
    ).toEqual({ kind: "none" });
    expect(
      coachTextStep(failed, { type: "athlete-asks-again", basis: basis("no-workout") }).effect,
    ).toEqual({ kind: "write", for: NO_WORKOUT });
  });

  it("records whether the model failed or the write was interrupted", () => {
    const writing = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("no-workout"),
    }).text;
    expect(coachTextStep(writing, { type: "writing-failed" }).text).toEqual({
      kind: "failed",
      startedFor: NO_WORKOUT,
      failedBy: "model",
    });
    expect(coachTextStep(writing, { type: "writing-abandoned" }).text).toEqual({
      kind: "failed",
      startedFor: NO_WORKOUT,
      failedBy: "interrupted",
    });
  });

  it("recovers a text left writing when the app quit, on the next open", () => {
    const writing = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("no-workout"),
    }).text;
    const recovered = coachTextStep(writing, { type: "writing-abandoned" }).text;
    expect(recovered).toEqual({ kind: "failed", startedFor: NO_WORKOUT, failedBy: "interrupted" });
    expect(
      coachTextStep(recovered, { type: "athlete-opens", basis: basis("no-workout") }).effect,
    ).toEqual({
      kind: "write",
      for: NO_WORKOUT,
    });
  });

  it("waits for the ride's file data before the first verdict, then writes it on the open", () => {
    const waiting = basis("workout:thu", "waiting-for-file");
    for (const event of [
      { type: "athlete-opens", basis: waiting },
      { type: "match-decided", basis: waiting, page: "open" },
      { type: "athlete-asks-again", basis: waiting },
    ] as const) {
      expect(coachTextStep(COACH_TEXT_NOT_WRITTEN, event).effect).toEqual({ kind: "none" });
    }
    const opened = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("workout:thu", "file"),
    });
    expect(opened.effect).toEqual({ kind: "write", for: THURSDAY });
  });

  it("writes a typed-in ride's verdict from its summary", () => {
    const opened = coachTextStep(COACH_TEXT_NOT_WRITTEN, {
      type: "athlete-opens",
      basis: basis("workout:thu", "summary"),
    });
    expect(opened.effect).toEqual({ kind: "write", for: THURSDAY });
    const kept = coachTextStep(opened.text, { type: "writing-finished", from: "summary" }).text;
    expect(kept).toEqual({ kind: "kept", writtenFor: THURSDAY, writtenFrom: "summary" });
    expect(coachTextMarker(kept, basis("workout:thu", "summary"))).toEqual({ kind: "current" });
  });

  it("says a kept verdict was written before the ride's laps arrived", () => {
    const kept: CoachText = { kind: "kept", writtenFor: THURSDAY, writtenFrom: "file" };
    expect(coachTextMarker(kept, basis("workout:thu", "file"))).toEqual({ kind: "current" });
    expect(coachTextMarker(kept, basis("workout:thu", "laps"))).toEqual({
      kind: "written-before-laps",
    });
    expect(coachTextMarker(kept, basis("no-workout", "laps"))).toEqual({
      kind: "written-for-another-match",
      writtenFor: THURSDAY,
    });
    const again = coachTextStep(kept, {
      type: "athlete-asks-again",
      basis: basis("workout:thu", "laps"),
    });
    const rewritten = coachTextStep(again.text, { type: "writing-finished", from: "laps" }).text;
    expect(coachTextMarker(rewritten, basis("workout:thu", "laps"))).toEqual({ kind: "current" });
  });

  it("says a verdict written from a ride's summary was written before its file arrived", () => {
    const kept: CoachText = { kind: "kept", writtenFor: THURSDAY, writtenFrom: "summary" };
    expect(coachTextMarker(kept, basis("workout:thu", "summary"))).toEqual({ kind: "current" });
    const arrived: readonly CoachTextData[] = ["file", "laps"];
    for (const data of arrived) {
      expect(coachTextMarker(kept, basis("workout:thu", data))).toEqual({
        kind: "written-before-file",
      });
    }
    const again = coachTextStep(kept, {
      type: "athlete-asks-again",
      basis: basis("workout:thu", "file"),
    });
    expect(again.effect).toEqual({ kind: "write", for: THURSDAY });
    const rewritten = coachTextStep(again.text, { type: "writing-finished", from: "file" }).text;
    expect(coachTextMarker(rewritten, basis("workout:thu", "file"))).toEqual({ kind: "current" });
  });
});
