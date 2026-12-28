import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { ChatStore } from "../src/agent/chat-store.js";
import { addSender, listSenders } from "../src/channels/allowed-senders.js";
import { enumerateTelegramSessions } from "../src/channels/telegram-sessions.js";

const windows = { platform: "win32" as const };
const LINEAGE = {
  templateHash: "t",
  assembledHash: "h",
  provider: "p",
  model: "m",
  lineageVersion: "1",
};

let dataDir: string;

beforeEach(() => {
  dataDir = mkdtempSync(join(tmpdir(), "telegram-sessions-"));
});

afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true });
});

function writeWindowsTelegramTurn(chatId: string): void {
  new ChatStore(dataDir, 0, windows).appendTurn(
    `telegram:${chatId}`,
    "synthetic athlete",
    "synthetic coach",
    LINEAGE,
  );
}

describe("Telegram sessions written under Windows file names", () => {
  it("finds the session ChatStore wrote for a known sender", () => {
    writeWindowsTelegramTurn("12345");

    const sessions = enumerateTelegramSessions(dataDir, {
      ...windows,
      senders: { allowFrom: ["12345", "67890"], primaryOperator: "12345" },
    });

    expect(sessions.map((session) => session.chatId)).toEqual(["12345"]);
  });

  it("lists an allowed sender's session as a session candidate", async () => {
    addSender(dataDir, "12345", windows);
    writeWindowsTelegramTurn("12345");

    const { sessionCandidates } = await listSenders(dataDir, windows);

    expect(sessionCandidates).toMatchObject([{ chatId: "12345", lineCount: 2 }]);
  });
});
