import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ChatStore } from "../src/agent/chat-store.js";
import { addSender, listSenders } from "../src/channels/allowed-senders.js";
import { notifyNpmTelegramUpdate } from "../src/channels/npm-telegram-host.js";
import { enumerateTelegramSessions } from "../src/channels/telegram-sessions.js";
import { createNpmCoachLanguage } from "../src/language-preference.js";
import { cyclingBinary } from "./helpers/cycling-binary-fixture.js";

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
  vi.restoreAllMocks();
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

  it("sends the update notice to an allowed sender's Windows session", async () => {
    addSender(dataDir, "12345", windows);
    writeWindowsTelegramTurn("12345");
    const sentTo: string[] = [];
    const sendMessage = vi.fn(async (chatId: string) => {
      sentTo.push(chatId);
    });

    await notifyNpmTelegramUpdate(
      { sendMessage },
      dataDir,
      cyclingBinary,
      createNpmCoachLanguage(dataDir),
      {
        ...windows,
        checkForUpdateWithDailyTelemetry: vi.fn(async () => ({
          current: "2026.5.5",
          latest: "2026.5.10",
          updateAvailable: true,
        })),
      },
    );

    expect(sentTo).toEqual(["12345"]);
  });
});
