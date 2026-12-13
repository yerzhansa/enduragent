import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test, type Page, type TestInfo } from "@playwright/test";
import type { ChatAttachmentComposerItem, ChatState } from "@enduragent/coach-contract";
import {
  attachmentCapabilities,
  ChatAttachmentBackend,
} from "../helpers/chat-attachment-backend.js";
import {
  chatRpcDefault,
  openHiddenChatApp,
  rpcReply,
  type ChatRpcRequest,
  type HiddenChatApp,
} from "../helpers/hidden-chat-app.js";
import { createNewChatFeed, type NewChatFeed } from "../helpers/new-chat-feed.js";
import { newChatPage } from "../helpers/new-chat-page.js";

test.describe.configure({ timeout: 120_000 });

const COMPOSER_CHANGES = new Set([
  "admitChatAttachment",
  "admitPastedChatAttachment",
  "saveChatAttachmentDraftText",
  "removeChatAttachment",
  "retryChatAttachment",
  "selectChatAttachmentWorkout",
  "clearChatAttachmentDraft",
]);

interface Files {
  readonly app: HiddenChatApp;
  readonly page: Page;
  readonly feed: NewChatFeed;
  readonly scratch: string;
  pick(names: readonly string[], content?: string): Promise<void>;
}

async function withFiles(
  playwright: Parameters<typeof openHiddenChatApp>[0]["playwright"],
  testInfo: TestInfo,
  run: (files: Files) => Promise<void>,
): Promise<void> {
  const scratch = await mkdtemp(join(await realpath(tmpdir()), "coach-chat-files-"));
  const feed = createNewChatFeed();
  const backend = new ChatAttachmentBackend({
    databasePath: join(scratch, "attachments.sqlite"),
    archiveDir: join(scratch, "archive"),
    capabilities: attachmentCapabilities(false),
    base: { onRequest: (value) => chatRpcDefault(value as ChatRpcRequest) },
  });
  await backend.open();
  const composerOf = async (): Promise<ChatState["composer"]> => {
    const [answer] = await backend.script.onRequest({
      method: "getChatAttachmentComposer",
      params: { chatId: "desktop" },
    });
    return JSON.parse(answer ?? "null") as ChatState["composer"];
  };
  let app: HiddenChatApp | undefined;
  try {
    feed.show({ composer: await composerOf() });
    app = await openHiddenChatApp({
      playwright,
      testInfo,
      token: "coach-chat-files-e2e-0123456789abcdefghijxx",
      newChat: feed,
      script: {
        async onRequest(value) {
          const answer = await backend.script.onRequest(value);
          const { method } = value as ChatRpcRequest;
          if (COMPOSER_CHANGES.has(method)) feed.show({ composer: await composerOf() });
          return answer;
        },
      },
      launch: { inspectMain: true, routeChatAttachmentOperations: true },
    });
    const opened = app;
    await run({
      app: opened,
      page: opened.page,
      feed,
      scratch,
      async pick(names, content = "Synthetic training notes from 1998.") {
        const paths = names.map((name) => join(scratch, name));
        await Promise.all(paths.map((path) => writeFile(path, content)));
        await opened.fixture.evaluateMain(`
          const require = process.getBuiltinModule("module").createRequire(
            process.cwd() + "/package.json",
          );
          require("electron").dialog.showOpenDialog = async () => ({
            canceled: false,
            filePaths: ${JSON.stringify(paths)},
          });
          return true;
        `);
        await opened.page.getByRole("button", { name: "Attach files" }).click();
      },
    });
  } finally {
    await app?.close();
    await backend.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  }
}

const fileRows = (page: Page) => page.locator(".composer-shell [data-chat-attachment]");
const row = (page: Page, name: string) => page.locator(`[data-chat-attachment="${name}"]`);

test("a sixth file says the limit is 5, and the 5 can be sent", async ({
  playwright,
}, testInfo) => {
  await withFiles(playwright, testInfo, async ({ page, feed, pick }) => {
    await pick(["n1.txt", "n2.txt", "n3.txt", "n4.txt", "n5.txt", "n6.txt"]);
    const limit = row(page, "Up to 5 files per message");
    await expect(limit).toContainText("Send these first, then add n6.txt.");
    await expect(fileRows(page)).toHaveCount(6);
    await page.screenshot({ path: testInfo.outputPath("limit.png") });
    const chat = newChatPage(page);
    await chat.box.fill("Compare these notes");
    await expect(chat.send).toBeEnabled();
    await chat.send.click();
    await expect
      .poll(() => feed.actions.filter(({ kind }) => kind === "send"))
      .toEqual([
        expect.objectContaining({
          text: "Compare these notes",
          attachmentIds: expect.arrayContaining([expect.any(String)]),
        }),
      ]);
    const [sent] = feed.actions.filter((action) => action.kind === "send");
    expect(sent?.kind === "send" ? sent.attachmentIds : []).toHaveLength(5);
  });
});

test("a file that cannot be read says why and can be removed", async ({ playwright }, testInfo) => {
  await withFiles(playwright, testInfo, async ({ page, pick }) => {
    await pick(["good.txt"]);
    await expect(row(page, "good.txt")).toBeVisible();
    await pick(["empty-ride.fit"], "");
    const empty = row(page, "empty-ride.fit");
    await expect(empty).toHaveAttribute("role", "alert");
    await expect(empty).toContainText("This file is empty.");
    await empty.getByRole("button", { name: "Remove empty-ride.fit" }).click();
    await expect(empty).toHaveCount(0);
    await expect(row(page, "good.txt")).toBeVisible();
    await expect(newChatPage(page).send).toBeEnabled();
  });
});

test("a file with several workouts asks for one", async ({ playwright }, testInfo) => {
  const block: ChatAttachmentComposerItem = {
    schemaVersion: 1,
    attachmentId: "block",
    displayName: "january-block.zwo",
    kind: "workout",
    extension: "zwo",
    byteSize: 6_144,
    status: "ready",
    preview: {
      kind: "workout",
      sourceFormat: "zwo",
      selectedWorkoutId: null,
      workouts: [
        {
          workoutId: "a",
          title: "Over-unders",
          durationSeconds: 3900,
          target: "FTP",
          purpose: null,
        },
        { workoutId: "b", title: "Easy spin", durationSeconds: 2700, target: "Z2", purpose: null },
      ],
    },
  };
  const feed = createNewChatFeed();
  const picked: unknown[] = [];
  const app = await openHiddenChatApp({
    playwright,
    testInfo,
    token: "coach-chat-files-workouts-0123456789abcdefx",
    newChat: feed,
    script: {
      async onRequest(value) {
        const request = value as ChatRpcRequest;
        if (request.method !== "selectChatAttachmentWorkout") return chatRpcDefault(request);
        picked.push(request.params);
        const preview = { ...block.preview, selectedWorkoutId: "a" };
        feed.showDraft("Is this one right for Thursday?", [
          { ...block, preview } as ChatAttachmentComposerItem,
        ]);
        return rpcReply({});
      },
    },
  });
  try {
    feed.showDraft("Is this one right for Thursday?", [block]);
    const chat = newChatPage(app.page);
    await expect(row(app.page, "january-block.zwo")).toContainText("Select a workout");
    await chat.box.fill("Is this one right for Thursday?");
    await expect(chat.send).toBeDisabled();
    await app.page.getByRole("button", { name: "Over-unders · 1h 5m" }).click();
    await expect(row(app.page, "january-block.zwo")).toContainText("Over-unders selected");
    expect(picked).toEqual([{ chatId: "desktop", attachmentId: "block", workoutId: "a" }]);
    await expect(chat.send).toBeEnabled();
  } finally {
    await app.close();
  }
});

test("text and files are there after a restart", async ({ playwright }, testInfo) => {
  await withFiles(playwright, testInfo, async ({ page, pick }) => {
    await pick(["saturday-notes.txt"]);
    const chat = newChatPage(page);
    await chat.box.fill("Can you look at Saturday’s notes?");
    await expect(row(page, "saturday-notes.txt")).toBeVisible();
    await page.waitForTimeout(1_000);
    await page.reload();
    await expect(row(page, "saturday-notes.txt")).toBeVisible();
    await expect(newChatPage(page).box).toHaveValue("Can you look at Saturday’s notes?");
  });
});
