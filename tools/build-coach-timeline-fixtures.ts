import { createHash } from "node:crypto";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import type { ModelMessage } from "ai";
import { ChatQueueStore } from "../packages/core/src/agent/chat-queue-store.js";
import { ChatStore } from "../packages/core/src/agent/chat-store.js";
import { ConversationStore } from "../packages/core/src/agent/conversation-store.js";
import { TranscriptStore } from "../packages/core/src/agent/transcript-store.js";
import { makeSummaryMessage } from "../packages/engine/src/agent/history-limit.js";
import { appendCurrentTimeLine } from "../packages/engine/src/sport/user-time.js";
import { canonicalJson } from "../packages/coach/src/coach-timeline/canonical-json.js";
import type { ChatAttachmentReference } from "../packages/coach-contract/src/chat-attachment.js";
import type { TranscriptPageTurn } from "../packages/coach-contract/src/transcript-page.js";

const REPO_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
export const COACH_TIMELINE_FIXTURE_DIR = resolve(
  REPO_ROOT,
  "packages/coach/tests/fixtures/coach-timeline",
);
const CHAT = "desktop";
const TIMEZONE = "Europe/Madrid";
const LINEAGE = {
  templateHash: "fixture-template",
  assembledHash: "fixture-assembled",
  provider: "fixture-provider",
  model: "fixture-model",
  lineageVersion: "1",
} as const;

export type FixturePlatform = "darwin" | "win32";

export interface FixtureAttachmentSeed {
  readonly attachmentId: string;
  readonly messageId: string;
  readonly displayName: string;
  readonly createdAt: string;
}

export interface FixtureSeed {
  readonly platform: FixturePlatform;
  readonly timezone: string;
  readonly attachments: readonly FixtureAttachmentSeed[];
}

export interface GoldenTurn {
  readonly id: string;
  readonly kind: "turn" | "turn-interrupted";
  readonly sha256: string;
}

export interface FixtureGolden {
  readonly fixture: string;
  readonly turns: readonly GoldenTurn[];
  readonly hiddenTurns: readonly GoldenTurn[];
}

export const sha256Hex = (value: string | Buffer): string =>
  createHash("sha256").update(value).digest("hex");

export function goldenTurn(turn: TranscriptPageTurn): GoldenTurn {
  return {
    id: turn.turnId,
    kind: turn.delivery === "interrupted" ? "turn-interrupted" : "turn",
    sha256: sha256Hex(canonicalJson(turn)),
  };
}

function withFrozenClock<T>(iso: string, work: () => T): T {
  const frozenMs = Date.parse(iso);
  const RealDate = Date;
  class FrozenDate extends RealDate {
    constructor(...args: [] | [string | number | Date]) {
      if (args.length === 0) super(frozenMs);
      else super(args[0]);
    }
    static override now(): number {
      return frozenMs;
    }
  }
  globalThis.Date = FrozenDate as DateConstructor;
  try {
    return work();
  } finally {
    globalThis.Date = RealDate;
  }
}

class HomeWriter {
  readonly store: ConversationStore;
  private resets = 0;
  readonly attachments: FixtureAttachmentSeed[] = [];

  constructor(
    readonly name: string,
    readonly home: string,
    readonly platform: FixturePlatform,
  ) {
    mkdirSync(home, { recursive: true, mode: 0o700 });
    this.store = new ConversationStore(
      new ChatStore(home, 0, { platform }),
      new TranscriptStore(home, { platform }),
      () => sha256Hex(`${name}:reset:${++this.resets}`),
      new ChatQueueStore(home, platform),
    );
  }

  turn(input: {
    readonly id: string;
    readonly at: string;
    readonly athlete: string;
    readonly coach: string;
    readonly shownCoach?: string;
    readonly interrupted?: boolean;
    readonly sessionLine?: boolean;
    readonly attachments?: readonly string[];
  }): void {
    withFrozenClock(input.at, () => {
      if (input.sessionLine !== false) {
        this.store.appendTurn(
          CHAT,
          appendCurrentTimeLine(input.athlete, TIMEZONE, Date.parse(input.at)),
          input.coach,
          LINEAGE,
        );
      }
      const attachments = (input.attachments ?? []).map((attachmentId, index) => {
        this.attachments.push({
          attachmentId,
          messageId: input.id,
          displayName: `notes-${index + 1}.txt`,
          createdAt: input.at,
        });
        return {
          attachmentId,
          displayName: `notes-${index + 1}.txt`,
          kind: "document",
          extension: "txt",
        } satisfies ChatAttachmentReference;
      });
      const record = {
        chatId: CHAT,
        turnId: input.id,
        completedAt: input.at,
        athleteText: input.athlete,
        coachText: input.shownCoach ?? input.coach,
        ...(attachments.length === 0 ? {} : { attachments }),
      };
      if (input.interrupted === true) this.store.appendInterruptedTurn(record);
      else this.store.appendCompletedTurn(record);
    });
  }

  decision(input: {
    readonly id: string;
    readonly turnId: string;
    readonly at: string;
    readonly athlete: string;
    readonly question: string;
  }): void {
    const options = [
      {
        id: `${input.id}-keep`,
        label: "Keep the plan",
        description: "Ride the session as written.",
        recommended: true,
        consequence: "The session stays as planned.",
      },
      {
        id: `${input.id}-ease`,
        label: "Make it easier",
        description: "Swap the intervals for steady riding.",
        recommended: false,
        consequence: "The session becomes an easy ride.",
      },
    ];
    withFrozenClock(input.at, () => {
      this.store.appendDecisionRequested({
        decision: {
          decisionId: input.id,
          chatId: CHAT,
          messageId: `${input.id}-message`,
          question: input.question,
          options,
          status: "unanswered",
        },
        turnId: input.turnId,
        toolCallId: `${input.id}-tool-call`,
        athleteText: input.athlete,
        requestedAt: input.at,
      });
      this.store.persistDecisionContext({
        chatId: CHAT,
        decisionId: input.id,
        athleteText: input.athlete,
        request: { question: input.question, options: options.map(({ id: _id, ...rest }) => rest) },
      });
    });
  }

  answer(input: {
    readonly decisionId: string;
    readonly answeredAt: string;
    readonly continuationTurnId: string;
    readonly completedAt: string;
    readonly coach: string;
  }): void {
    const continuationId = `${input.decisionId}-continuation`;
    const answer = { kind: "option" as const, optionId: `${input.decisionId}-keep` };
    const consequence = "The session stays as planned.";
    withFrozenClock(input.answeredAt, () =>
      this.store.answerDecision({
        chatId: CHAT,
        decisionId: input.decisionId,
        answer,
        consequence,
        continuationId,
        answeredAt: input.answeredAt,
      }),
    );
    withFrozenClock(input.completedAt, () => {
      const decision = this.store.completeDecisionContinuation({
        chatId: CHAT,
        decisionId: input.decisionId,
        continuationId,
        turnId: input.continuationTurnId,
        coachText: input.coach,
        lineage: LINEAGE,
        completedAt: input.completedAt,
      });
      this.store.persistDecisionContext({
        chatId: CHAT,
        decisionId: input.decisionId,
        athleteText: this.store.getDecisionAthleteText(CHAT, input.decisionId) ?? "",
        request: {
          question: decision.question,
          options: decision.options.map(({ id: _id, ...rest }) => rest),
        },
        result: { status: "answered", decisionId: input.decisionId, answer, consequence },
        coachText: input.coach,
        continuationId,
        lineage: LINEAGE,
      });
    });
  }

  skip(decisionId: string, at: string): void {
    withFrozenClock(at, () => {
      const decision = this.store.skipDecision({ chatId: CHAT, decisionId, skippedAt: at });
      this.store.persistDecisionContext({
        chatId: CHAT,
        decisionId,
        athleteText: this.store.getDecisionAthleteText(CHAT, decisionId) ?? "",
        request: {
          question: decision.question,
          options: decision.options.map(({ id: _id, ...rest }) => rest),
        },
        result: { status: "skipped", decisionId },
      });
    });
  }

  reset(reason: "explicit-reset" | "stale-reset", at: string): string {
    withFrozenClock(at, () =>
      this.store.resetConversation({ chatId: CHAT, boundaryAt: at, reason }),
    );
    return sha256Hex(`${this.name}:reset:${this.resets}`);
  }

  deleteArchived(boundaryRef: string): void {
    const lines = readFileSync(this.transcriptPath(), "utf8").split("\n");
    const boundary = lines.findIndex((line) => line.includes(`"resetId":"${boundaryRef}"`));
    if (boundary < 0) throw new Error(`No archived conversation ${boundaryRef}.`);
    const previous = lines
      .slice(0, boundary)
      .map((line) => line.includes('"kind":"conversation-boundary"'))
      .lastIndexOf(true);
    lines.splice(previous + 1, boundary - previous);
    writeFileSync(this.transcriptPath(), lines.join("\n"));
    const sessions = dirname(this.sessionPath());
    for (const name of readdirSync(sessions)) {
      if (name.endsWith(`.${boundaryRef}`)) rmSync(join(sessions, name));
    }
  }

  compactSession(at: string, summary: string): void {
    withFrozenClock(at, () => {
      const { messages } = this.store.load(CHAT);
      const kept: ModelMessage[] = messages.slice(-2);
      this.store.archivePreCompact(CHAT);
      this.store.overwriteHistory(CHAT, [makeSummaryMessage(summary), ...kept]);
    });
  }

  sessionPath(): string {
    const name = this.platform === "win32" ? sha256Hex(CHAT) : CHAT;
    return join(this.home, "sessions", `${name}.jsonl`);
  }

  transcriptPath(): string {
    return join(this.home, "transcripts", `${sha256Hex(CHAT)}.jsonl`);
  }

  seed(): FixtureSeed {
    return { platform: this.platform, timezone: TIMEZONE, attachments: this.attachments };
  }
}

function buildThreeConversations(home: string): FixtureSeed {
  const w = new HomeWriter("three-conversations", home, "darwin");
  w.turn({
    id: "turn-a01",
    at: "1998-03-02T07:10:00.000Z",
    athlete: "Here are my notes from the weekend rides.",
    coach: "Thanks, the notes show steady pacing on both days.",
    attachments: ["att-a01"],
  });
  w.decision({
    id: "dec-a01",
    turnId: "turn-a02",
    at: "1998-03-02T18:30:00.000Z",
    athlete: "My legs feel heavy, should I still do the intervals?",
    question: "Keep the intervals today?",
  });
  w.answer({
    decisionId: "dec-a01",
    answeredAt: "1998-03-02T18:32:00.000Z",
    continuationTurnId: "turn-a03",
    completedAt: "1998-03-02T18:33:00.000Z",
    coach: "Good, keep the intervals and stop if the legs stay heavy.",
  });
  w.turn({
    id: "turn-a04",
    at: "1998-03-03T06:45:00.000Z",
    athlete: "Two more files from the trainer sessions.",
    coach: "Both trainer sessions held the target power.",
    attachments: ["att-a02", "att-a03"],
  });
  w.decision({
    id: "dec-a02",
    turnId: "turn-a05",
    at: "1998-03-03T19:00:00.000Z",
    athlete: "Rain tomorrow. Move the long ride?",
    question: "Move the long ride to Sunday?",
  });
  w.skip("dec-a02", "1998-03-03T19:05:00.000Z");
  w.reset("explicit-reset", "1998-03-03T20:00:00.000Z");

  w.turn({
    id: "turn-b01",
    at: "1998-03-10T07:00:00.000Z",
    athlete: "Back from the training camp.",
    coach: "Welcome back. Take two easy days first.",
  });
  w.turn({
    id: "turn-b02",
    at: "1998-03-10T07:20:00.000Z",
    athlete: "What should Thursday look like?",
    coach: "Thursday can be a tempo ride of",
    interrupted: true,
  });
  w.decision({
    id: "dec-b01",
    turnId: "turn-b03",
    at: "1998-03-10T20:00:00.000Z",
    athlete: "Should I race on Saturday?",
    question: "Race on Saturday?",
  });
  w.reset("stale-reset", "1998-03-11T04:30:00.000Z");

  w.turn({
    id: "turn-c01",
    at: "1998-03-11T07:00:00.000Z",
    athlete: "Morning, slept badly.",
    coach: "Keep today easy then.",
    shownCoach: "Started a fresh session. Keep today easy then.",
  });
  w.turn({
    id: "turn-c02",
    at: "1998-03-11T19:00:00.000Z",
    athlete: "Easy ride done, 45 minutes.",
    coach: "Good call, that keeps the week on track.",
  });
  w.turn({
    id: "turn-c03",
    at: "1998-03-12T07:00:00.000Z",
    athlete: "Feeling fresher today.",
    coach: "Then the planned endurance ride fits.",
  });
  w.compactSession(
    "1998-03-12T07:01:00.000Z",
    "The athlete slept badly on 11 Mar, rode easy for 45 minutes and felt fresher on 12 Mar.",
  );
  w.turn({
    id: "turn-c04",
    at: "1998-03-12T18:00:00.000Z",
    athlete: "Endurance ride done, 2 hours.",
    coach: "Nice, that was the key ride of the week.",
  });
  w.turn({
    id: "turn-c05",
    at: "1998-03-13T07:00:00.000Z",
    athlete: "Plan for the weekend?",
    coach: "Saturday is a group ride and Sunday",
    interrupted: true,
  });
  w.decision({
    id: "dec-c01",
    turnId: "turn-c06",
    at: "1998-03-13T07:05:00.000Z",
    athlete: "Group ride or solo on Saturday?",
    question: "Ride with the group on Saturday?",
  });
  w.answer({
    decisionId: "dec-c01",
    answeredAt: "1998-03-13T07:06:00.000Z",
    continuationTurnId: "turn-c07",
    completedAt: "1998-03-13T07:07:00.000Z",
    coach: "Then ride with the group and stay in the second half of the pack.",
  });
  w.turn({
    id: "turn-c08",
    at: "1998-03-14T08:00:00.000Z",
    athlete: "The upload failed halfway.",
    coach: "I saved what arrived; send the file again when you can.",
    sessionLine: false,
  });
  appendFileSync(w.sessionPath(), "{not a session line\n");
  insertCorruptLineBefore(w.transcriptPath(), "turn-b01");
  return w.seed();
}

function buildDeletedPastChatWindows(home: string): FixtureSeed {
  const w = new HomeWriter("deleted-past-chat-windows", home, "win32");
  w.turn({
    id: "turn-w01",
    at: "1998-05-04T07:00:00.000Z",
    athlete: "First week of base training.",
    coach: "Keep every ride conversational this week.",
  });
  w.turn({
    id: "turn-w02",
    at: "1998-05-04T19:00:00.000Z",
    athlete: "Done, all easy.",
    coach: "Perfect.",
  });
  w.reset("explicit-reset", "1998-05-05T20:00:00.000Z");
  w.turn({
    id: "turn-w03",
    at: "1998-05-06T07:00:00.000Z",
    athlete: "This chat will be deleted.",
    coach: "Understood.",
  });
  const deleted = w.reset("explicit-reset", "1998-05-06T20:00:00.000Z");
  w.deleteArchived(deleted);
  w.turn({
    id: "turn-w04",
    at: "1998-05-07T07:00:00.000Z",
    athlete: "New week, new goals.",
    coach: "Let's set the goals for May.",
  });
  w.turn({
    id: "turn-w05",
    at: "1998-05-07T07:30:00.000Z",
    athlete: "Goal is the club race on 30 May.",
    coach: "Then we build towards 30 May.",
  });
  return w.seed();
}

function buildNeverReset(home: string): FixtureSeed {
  const w = new HomeWriter("never-reset", home, "darwin");
  w.turn({
    id: "turn-n01",
    at: "1999-01-04T07:00:00.000Z",
    athlete: "Hello coach.",
    coach: "Hello, tell me about your riding.",
  });
  w.turn({
    id: "turn-n02",
    at: "1999-01-04T07:05:00.000Z",
    athlete: "Three rides a week, mostly hills.",
    coach: "Good base. We will add one long ride.",
  });
  return w.seed();
}

function insertCorruptLineBefore(path: string, turnId: string): void {
  const lines = readFileSync(path, "utf8").split("\n");
  const index = lines.findIndex((line) => line.includes(`"turnId":"${turnId}"`));
  if (index < 0) throw new Error(`No transcript line for ${turnId}.`);
  lines.splice(index, 0, '{"version":1,"kind":"turn-completed","chatId":"desktop"');
  writeFileSync(path, lines.join("\n"));
}

export const COACH_TIMELINE_FIXTURES: Readonly<Record<string, (home: string) => FixtureSeed>> = {
  "three-conversations": buildThreeConversations,
  "deleted-past-chat-windows": buildDeletedPastChatWindows,
  "never-reset": buildNeverReset,
};

export function readHiddenTurns(home: string, visible: readonly GoldenTurn[]): GoldenTurn[] {
  const seen = new Set(visible.map((turn) => turn.id));
  const hidden: GoldenTurn[] = [];
  for (const line of readFileSync(join(home, "transcripts", `${sha256Hex(CHAT)}.jsonl`), "utf8")
    .split("\n")
    .filter((text) => text !== "")) {
    let record: Record<string, unknown>;
    try {
      record = JSON.parse(line) as Record<string, unknown>;
    } catch {
      continue;
    }
    if (record.kind !== "turn-completed" && record.kind !== "turn-interrupted") continue;
    if (typeof record.turnId !== "string" || seen.has(record.turnId)) continue;
    hidden.push(
      goldenTurn({
        turnId: record.turnId,
        completedAt: record.completedAt as string,
        athleteText: record.athleteText as string,
        coachText: record.coachText as string,
        ...(record.attachments === undefined
          ? {}
          : { attachments: record.attachments as ChatAttachmentReference[] }),
        ...(record.kind === "turn-interrupted" ? { delivery: "interrupted" as const } : {}),
      }),
    );
  }
  return hidden;
}

export const MAX_FIXTURE_PATH_LENGTH = 200;
const LONGEST_KEPT_NAME = 160;
const STORED_NAMES = "stored-names.json";

function storeLongNames(fixtureDir: string, home: string): void {
  const committed = join(COACH_TIMELINE_FIXTURE_DIR, basename(fixtureDir), "home");
  const names: Record<string, string> = {};
  for (const path of [...listHomeFiles(home).keys()].sort()) {
    if (relative(REPO_ROOT, join(committed, path)).length <= LONGEST_KEPT_NAME) continue;
    const stored = `${dirname(path)}/stored-${Object.keys(names).length + 1}`;
    renameSync(join(home, path), join(home, stored));
    names[stored] = path;
  }
  rmSync(join(fixtureDir, STORED_NAMES), { force: true });
  if (Object.keys(names).length > 0) {
    writeFileSync(join(fixtureDir, STORED_NAMES), `${JSON.stringify(names, null, 2)}\n`);
  }
}

export function buildFixture(name: string, fixtureDir: string): void {
  const build = COACH_TIMELINE_FIXTURES[name];
  if (build === undefined) throw new Error(`Unknown fixture ${name}.`);
  const home = join(fixtureDir, "home");
  rmSync(home, { recursive: true, force: true });
  const seed = build(home);
  writeFileSync(join(fixtureDir, "seed.json"), `${JSON.stringify(seed, null, 2)}\n`);
  storeLongNames(fixtureDir, home);
}

export function readFixtureHome(fixtureDir: string): Map<string, Buffer> {
  const namesPath = join(fixtureDir, STORED_NAMES);
  const names = existsSync(namesPath)
    ? (JSON.parse(readFileSync(namesPath, "utf8")) as Record<string, string>)
    : {};
  const files = new Map<string, Buffer>();
  for (const [path, bytes] of listHomeFiles(join(fixtureDir, "home"))) {
    files.set(names[path] ?? path, bytes);
  }
  return files;
}

export function listHomeFiles(root: string, prefix = ""): Map<string, Buffer> {
  const files = new Map<string, Buffer>();
  for (const entry of readdirSync(join(root, prefix), { withFileTypes: true })) {
    const relative = prefix === "" ? entry.name : `${prefix}/${entry.name}`;
    if (entry.isDirectory()) {
      for (const [path, bytes] of listHomeFiles(root, relative)) files.set(path, bytes);
    } else {
      files.set(relative, readFileSync(join(root, relative)));
    }
  }
  return files;
}

function main(argv: readonly string[]): void {
  const outIndex = argv.indexOf("--out");
  const out = outIndex >= 0 ? resolve(argv[outIndex + 1] ?? "") : COACH_TIMELINE_FIXTURE_DIR;
  for (const name of Object.keys(COACH_TIMELINE_FIXTURES)) buildFixture(name, join(out, name));
  console.error(`Wrote ${Object.keys(COACH_TIMELINE_FIXTURES).length} fixture homes to ${out}`);
}

if (process.argv[1] !== undefined && import.meta.url === `file://${process.argv[1]}`) {
  main(process.argv.slice(2));
}
