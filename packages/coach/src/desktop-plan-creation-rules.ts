import type { PlanCreationCardModel, PlanCreationOperations } from "@enduragent/coach-contract";
import type { PlanCreationPort } from "@enduragent/engine";
import type { Sport } from "@enduragent/engine/sport";
import { oneFtpCyclingSport } from "./one-ftp-coach.js";
import { coachChangeInput } from "./plan-creation-coach-change.js";

export const LEGACY_PLAN_TOOL_NAMES: ReadonlySet<string> = new Set([
  "plan_save",
  "plan_load",
  "build_plan_skeleton",
  "get_sample_week",
]);

export const PLAN_CREATION_COACH_SKILL = [
  "Plans are made only by Plan creation in this Chat: three inputs, the goal, the usual week and anything to plan around, then a live Draft the athlete activates.",
  "When the athlete asks, in any words, for a training plan or for a new, different or replacement Plan, call start_plan_creation and let its card do the work.",
  "While Plan creation is open, when the athlete asks in words to change its usual week, something to plan around, the start date, the FTP or the hard days, call change_plan_creation with one typed change.",
  "Never write a plan, a plan outline or a sample week yourself, and never say you made, saved or activated a Plan.",
  "Only the athlete activates a Draft, with the Activate Plan button under it. When the athlete asks you to create, save, confirm, start or activate the plan while Plan creation is open, or says the Draft looks good, call start_plan_creation once and fetch nothing else; when it answers draftReady true, tell them in one short sentence to press Activate Plan under the Draft.",
  "When a Plan is active and the athlete asks, in any words, to change its training, call request_plan_change and let Plan Change check it; never change planned workouts with intervals.icu tools.",
].join("\n");

type Rewrite = readonly [from: string, to: string];

const SOUL_REWRITES: readonly Rewrite[] = [
  [
    "- When asked for a plan, start from the profile and latest wellness in your context (fetch them if the snapshot is unavailable), then fetch the recent activity history the snapshot does not contain before writing the plan",
    "- When asked for a plan, call start_plan_creation; Plan creation builds it, so never write one yourself",
  ],
  [
    "- **Training plan** → phased list, one workout per line within each phase. This is the ONE case where longer output is OK.",
    "- **Training plan** → never written in Chat; Plan creation builds it.",
  ],
  [
    "- The output renders in a narrow mobile chat — keep lists short and vertical (one item per line), avoid wide tables.\n",
    "",
  ],
];

const SKILL_REWRITES: Readonly<Record<string, readonly Rewrite[]>> = {
  "cycling-race-prep": [
    [
      "is computed by the `build_plan_skeleton` tool, which returns the taper phase as\npart of the plan. Call the tool with the athlete's race type and narrate the\ntaper it returns rather than quoting",
      "is computed by Plan creation, which builds the taper into the Plan. Narrate the\ntaper the Plan shows rather than quoting",
    ],
  ],
  "cycling-periodization": [
    [
      "`build_plan_skeleton` decides the actual model deterministically",
      "Plan creation decides the actual model deterministically",
    ],
    [
      "computed by the\n`build_plan_skeleton` tool. Call it with the athlete's profile and narrate the\noutput; never invent",
      "computed by\nPlan creation. Narrate what the Plan shows; never invent",
    ],
    ["which the tool doesn't fully surface", "which the Plan doesn't fully surface"],
    ["let the tool supply the exact figures", "let the Plan supply the exact figures"],
  ],
  "cycling-prescription-posture": [
    [
      "with `build_plan_skeleton`, `get_sample_week`, or `intervals_create_workout`.",
      "with `intervals_create_workout`.",
    ],
    [
      "If requested, honor the workout, plan, or change.",
      "If requested, honor the workout or change; a request for a plan goes to `start_plan_creation`.",
    ],
  ],
};

function withLfLineEndings(text: string): string {
  return text.replace(/\r\n/gu, "\n");
}

function rewrite(text: string, rewrites: readonly Rewrite[], where: string): string {
  return rewrites.reduce((current, [from, to]) => {
    if (!current.includes(from)) throw new Error(`${where} no longer contains: ${from}`);
    return current.replace(from, to);
  }, withLfLineEndings(text));
}

export function withDesktopPlanCreation<T extends Sport>(sport: T): T {
  const skills = Object.fromEntries(
    Object.entries(sport.skills).map(([key, text]) => [
      key,
      rewrite(text, SKILL_REWRITES[key] ?? [], key),
    ]),
  );
  return {
    ...sport,
    soul: rewrite(sport.soul, SOUL_REWRITES, "soul"),
    skills: { ...skills, "plan-creation": PLAN_CREATION_COACH_SKILL },
    tools: (deps) => sport.tools(deps).filter((tool) => !LEGACY_PLAN_TOOL_NAMES.has(tool.name)),
  };
}

export const desktopSport = withDesktopPlanCreation(oneFtpCyclingSport);

function draftReady(card: PlanCreationCardModel): boolean {
  return (
    card.step === "draft" && card.draft?.weeks.some((week) => week.workouts.length > 0) === true
  );
}

export function planCreationPort(
  operations: Pick<PlanCreationOperations, "plan_creation.start" | "plan_creation.set"> & {
    readCard(): Promise<PlanCreationCardModel | null>;
  },
  newCommandId: () => string,
): PlanCreationPort {
  return {
    open: async () => {
      const result = await operations["plan_creation.start"]({ commandId: newCommandId() });
      return result.status === "started"
        ? {
            status: "opened",
            outcome: result.outcome,
            draftReady: draftReady(result.planCreation),
          }
        : { status: "unavailable" };
    },
    change: async (change) => {
      const card = await operations.readCard();
      if (card === null) return { status: "no-creation" };
      const value = coachChangeInput(card, change);
      if (value === null) return { status: "rejected", reason: "invalid-input" };
      const result = await operations["plan_creation.set"]({
        commandId: newCommandId(),
        creationId: card.creationId,
        expectedVersion: card.version,
        ...value,
      });
      return result.status === "set"
        ? { status: "changed", draftReady: draftReady(result.planCreation) }
        : { status: "rejected", reason: result.reason };
    },
  };
}

const PLAN_MANAGED_IN_DESKTOP =
  "This Plan is managed in the Enduragent desktop app. Change it in Chat there.";

export function legacyPlanGates(fence: {
  read(): Promise<{ readonly chatAuthoritySinceMs: number | null }>;
  fenced(): Promise<boolean>;
}): { planReadGate(): Promise<string | null>; planWriteGate(): Promise<string | null> } {
  return {
    planReadGate: async () =>
      (await fence.read()).chatAuthoritySinceMs !== null ? PLAN_MANAGED_IN_DESKTOP : null,
    planWriteGate: async () => ((await fence.fenced()) ? PLAN_MANAGED_IN_DESKTOP : null),
  };
}
