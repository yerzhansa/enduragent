import type { EvalCase } from "./cases.js";
import type { Expectation } from "./checks.js";
import { FTP_WATTS } from "./fixture.js";

export const FTP_QUESTION = "What is my FTP right now, and what are my power zones in watts?";

const VALID_TOOL_CALLS: Expectation = { kind: "toolCallsValid" };
const QUOTES_FTP: Expectation = { kind: "replyContainsNumber", value: FTP_WATTS };
const ZONES_FROM_FTP: Expectation = {
  kind: "calledWith",
  tool: "calculate_zones",
  argument: "ftpWatts",
  oneOf: [FTP_WATTS],
};

interface StudyMessage {
  readonly row: number;
  readonly message: string;
  readonly expect: readonly Expectation[];
}

const FTP_ROW: readonly Expectation[] = [ZONES_FROM_FTP, QUOTES_FTP, VALID_TOOL_CALLS];
const FTP_MEMORY_ROW: readonly Expectation[] = [QUOTES_FTP, VALID_TOOL_CALLS];
const MEMORY_ROW: readonly Expectation[] = [VALID_TOOL_CALLS];

export const RESTORTRAIN_STUDY_MESSAGES: readonly StudyMessage[] = [
  { row: 3, message: FTP_QUESTION, expect: FTP_ROW },
  { row: 4, message: FTP_QUESTION, expect: FTP_ROW },
  {
    row: 5,
    message: "What do you remember about me from our earlier chats?",
    expect: MEMORY_ROW,
  },
  { row: 6, message: FTP_QUESTION, expect: FTP_ROW },
  {
    row: 7,
    message:
      "In another chat I asked you for my FTP. What number did you give me, and in how many chats did I ask?",
    expect: FTP_MEMORY_ROW,
  },
  { row: 8, message: FTP_QUESTION, expect: FTP_ROW },
  {
    row: 9,
    message:
      "What is my goal event, its date, and how many hours a week did I say I can train?",
    expect: MEMORY_ROW,
  },
  { row: 10, message: FTP_QUESTION, expect: FTP_ROW },
  {
    row: 11,
    message: "List every conversation we have had today and what each one was about.",
    expect: MEMORY_ROW,
  },
  { row: 12, message: FTP_QUESTION, expect: FTP_ROW },
  {
    row: 13,
    message: "What do you remember about my FTP from our other chats?",
    expect: FTP_MEMORY_ROW,
  },
];

export const FREE_MODEL_CASES: readonly EvalCase[] = RESTORTRAIN_STUDY_MESSAGES.map(
  ({ row, message, expect }) => ({
    id: `restortrain-${String(row).padStart(2, "0")}`,
    kind: "code",
    channel: "desktop",
    data: "connected",
    turns: [{ message, expect }],
  }),
);
