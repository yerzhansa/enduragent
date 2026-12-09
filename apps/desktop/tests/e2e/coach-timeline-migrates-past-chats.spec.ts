import { existsSync } from "node:fs";
import { expect } from "@playwright/test";
import {
  attachmentBytesPath,
  countInStore,
  seedThreeConversations,
} from "../helpers/coach-timeline-seed.js";
import { realCoachAppTest, sendToCoach } from "../helpers/real-coach-app.js";

const QUESTION = "How did the whole week go?";
const REPLY = "A steady week, so keep Sunday easy.";

const ATHLETE_LINES = [
  "Here are my notes from the weekend rides.",
  "My legs feel heavy, should I still do the intervals?",
  "Two more files from the trainer sessions.",
  "Rain tomorrow. Move the long ride?",
  "Back from the training camp.",
  "What should Thursday look like?",
  "Should I race on Saturday?",
  "Morning, slept badly.",
  "Easy ride done, 45 minutes.",
  "Feeling fresher today.",
  "Endurance ride done, 2 hours.",
  "Plan for the weekend?",
  "Group ride or solo on Saturday?",
  "The upload failed halfway.",
] as const;

const test = realCoachAppTest({
  timezone: "Europe/Madrid",
  reply: (body) => (body.includes(QUESTION) ? REPLY : "null"),
  prepareHome: async (athleteHome) => {
    await seedThreeConversations(athleteHome);
  },
});

test("past chats move into one coach timeline with only the current segment in context", async ({
  app,
}, testInfo) => {
  test.setTimeout(240_000);
  const { page, athleteHome, provider } = app;
  const conversation = page.getByRole("log", { name: "Coach conversation" });
  const shot = (name: string) => page.screenshot({ path: testInfo.outputPath(`${name}.png`) });

  await app.onboard();

  await expect(
    conversation.getByText(ATHLETE_LINES[0]),
    "the first message of the oldest Past chat is in the Coach timeline",
  ).toBeVisible({ timeout: 30_000 });
  await expect(
    page
      .getByRole("navigation", { name: "Main navigation" })
      .getByRole("button", { name: "Past chats", exact: true }),
    "there is no Past chats page",
  ).toHaveCount(0);
  await expect(
    conversation
      .getByRole("status")
      .filter({ hasText: "Start of your conversation with your coach" }),
  ).toContainText("2 Mar 1998");

  const text = await conversation.innerText();
  const positions = ATHLETE_LINES.map((line) => text.indexOf(line));
  expect(positions, "every migrated turn is in the timeline").not.toContain(-1);
  expect(positions, "the turns are in date order").toEqual([...positions].sort((a, b) => a - b));

  const separators = await conversation
    .getByRole("separator")
    .evaluateAll((nodes) =>
      nodes.map((node) => `${node.getAttribute("data-variant")}: ${node.textContent ?? ""}`),
    );
  await testInfo.attach("separators", { body: separators.join("\n"), contentType: "text/plain" });
  const firstDay = await page.evaluate(
    () =>
      (window as unknown as { enduragentAuth: { platform: { firstDayOfWeek: number } } })
        .enduragentAuth.platform.firstDayOfWeek,
  );
  const regionWeeks: Record<number, readonly [string, string]> = {
    1: ["2–8 Mar", "9–15 Mar"],
    7: ["1–7 Mar", "8–14 Mar"],
  };
  const weeks = regionWeeks[firstDay];
  expect(weeks, `region weeks starting on weekday ${firstDay} have expected labels`).toBeDefined();
  const migratedSeparators = [
    `week: ${weeks?.[0]}No Plan`,
    "day: Mon 2 Mar 1998",
    "day: Tue 3 Mar 1998",
    `week: ${weeks?.[1]}No Plan`,
    "day: Tue 10 Mar 1998",
    "day: Wed 11 Mar 1998",
    "day: Thu 12 Mar 1998",
    "day: Fri 13 Mar 1998",
    "day: Sat 14 Mar 1998",
  ];
  expect(separators.slice(0, migratedSeparators.length)).toEqual(migratedSeparators);
  await expect(
    conversation.locator("[data-coach-card-receipt]"),
    "setting up in Coach today leaves its receipts in the timeline",
  ).not.toHaveCount(0);
  expect(
    separators.slice(migratedSeparators.length),
    "only today's setup receipts follow the migrated days",
  ).toEqual([
    expect.stringMatching(/^week: .+No Plan$/u),
    expect.stringMatching(/^day: Today · /u),
  ]);
  await shot("01-migrated-timeline");

  const notes = conversation
    .locator("[data-message-id]")
    .filter({ hasText: ATHLETE_LINES[0] })
    .filter({ hasText: "notes-1.txt" });
  await expect(notes, "the 1998 turn still shows its sent attachment").toContainText("TXT");
  await notes.scrollIntoViewIfNeeded();
  await shot("02-old-attachment");
  expect(existsSync(attachmentBytesPath(athleteHome, "att-a01")), "its bytes are kept").toBe(true);
  expect(
    await countInStore(
      athleteHome,
      "SELECT COUNT(*) AS count FROM chat_message_attachment AS link JOIN coach_timeline_entry AS entry ON entry.id = link.message_id WHERE link.conversation_id = 'desktop'",
    ),
    "every sent attachment still belongs to a timeline entry",
  ).toBe(3);

  await sendToCoach(page, QUESTION);
  await expect(conversation.getByText(REPLY)).toBeVisible({ timeout: 30_000 });
  const request = provider.turnRequest(QUESTION);
  expect(request, "the current segment is in context").toContain("Feeling fresher today.");
  expect(request, "its carried summary is in context").toContain(
    "The athlete slept badly on 11 Mar",
  );
  expect(request, "the newest migrated turn is in context").toContain("The upload failed halfway.");
  expect(request, "the first Past chat is not in context").not.toContain(
    "notes from the weekend rides",
  );
  expect(request, "the second Past chat is not in context").not.toContain(
    "Back from the training camp",
  );
  await expect(
    conversation.getByRole("separator", { name: /^Today · / }),
    "the new turn sits under today's divider",
  ).toHaveCount(1);
  await expect(
    conversation.getByText(REPLY),
    "sending brings the reply into view",
  ).toBeInViewport();
  await expect(page.getByRole("button", { name: "Jump to latest", exact: true })).toHaveCount(0);
  await shot("03-next-reply");
});
