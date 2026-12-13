import { existsSync, readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const SOURCE = fileURLToPath(new URL("../src/", import.meta.url));
const UI = "ui/coach-chat/";

const ROWS: Readonly<Record<string, { readonly limit: number; readonly files: RegExp }>> = {
  control: {
    limit: 1_400,
    files:
      /^coach-chat\/(feed|state|actions|outbox|draft|older|notice)\.ts$|^state\/coach-chat-slice\.ts$/u,
  },
  planCreation: {
    limit: 2_900,
    files: /^ui\/coach-chat\/plan-creation\/|^coach-chat\/plan-creation\.ts$/u,
  },
  conversation: {
    limit: 1_250,
    files:
      /^ui\/coach-chat\/(ChatView|Conversation|Composer|WaitingMessages|Messages|WaitingLine|StarterPrompts)\.tsx$|^ui\/coach-chat\/copy\.ts$|^coach-chat\/rows\.ts$/u,
  },
  planChange: { limit: 780, files: /^ui\/coach-chat\/plan-change\//u },
  notices: { limit: 470, files: /^ui\/coach-chat\/(NoticePlace|SetupCard)\.tsx$/u },
  coachCards: { limit: 560, files: /^ui\/coach-chat\/cards\//u },
  attachments: { limit: 330, files: /^ui\/coach-chat\/Attachments\.tsx$/u },
  markdown: { limit: 490, files: /^coach-chat\/markdown\.ts$/u },
  question: { limit: 180, files: /^ui\/coach-chat\/QuestionCard\.tsx$/u },
  workout: { limit: 640, files: /^ui\/coach-chat\/workout\//u },
};
const TOTAL = 9_000;
const ONE_FILE = 800;

function filesIn(folder: string): string[] {
  if (!existsSync(`${SOURCE}${folder}`)) return [];
  return readdirSync(`${SOURCE}${folder}`, { recursive: true, encoding: "utf8" })
    .map((file) => `${folder}${file.replaceAll("\\", "/")}`)
    .filter((file) => /\.(ts|tsx|css)$/u.test(file));
}

function linesOf(file: string): number {
  return readFileSync(`${SOURCE}${file}`, "utf8").split("\n").length - 1;
}

describe("the size of the new Chat", () => {
  const files = [...filesIn("coach-chat/"), ...filesIn(UI), "state/coach-chat-slice.ts"].map(
    (file) => ({ file, lines: linesOf(file) }),
  );
  const sum = (counted: typeof files): number =>
    counted.reduce((total, { lines }) => total + lines, 0);

  it("the rows, the total and the 800 lines hold", () => {
    const over = Object.entries(ROWS).flatMap(([row, { limit, files: pattern }]) => {
      const lines = sum(files.filter(({ file }) => pattern.test(file)));
      return lines > limit ? [`${row}: ${lines} of ${limit}`] : [];
    });
    expect(over).toEqual([]);
    expect(sum(files)).toBeLessThanOrEqual(TOTAL);
    expect(files.filter(({ lines }) => lines > ONE_FILE)).toEqual([]);
  });

  it("the rows add up to the total", () => {
    const limits = Object.values(ROWS).map(({ limit }) => limit);
    expect(limits.reduce((total, limit) => total + limit)).toBe(TOTAL);
  });
});
