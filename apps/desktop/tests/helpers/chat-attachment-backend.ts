import { Buffer } from "node:buffer";
import { mkdir } from "node:fs/promises";
import {
  CHAT_ATTACHMENT_LIMITS,
  type AdmitChatAttachmentRequest,
  type AdmitPastedChatAttachmentRequest,
  type AttachmentCapabilitiesReadModel,
  type ChatAttachmentActivityPreview,
} from "@enduragent/coach-contract";
import {
  createChatAttachmentRepository,
  runMigrations,
  type ChatAttachmentRepository,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { createManagedChatAttachmentStore } from "@enduragent/kernel-node/chat-attachments";
import { openSqliteStorage } from "@enduragent/kernel-node/sqlite";
import {
  createAttachmentComposerOperations,
  type AttachmentComposerOperations,
} from "../../../../packages/coach/src/attachment-composer-operations.js";
import {
  createManagedChatAttachmentOperations,
  type ManagedChatAttachmentOperations,
} from "../../../../packages/coach/src/attachment-operations.js";
import { createBaseFixtureScript } from "./base-fixture-script.js";
import type { DesktopFixtureScript } from "./desktop-fixture.js";

const CHAT_ID = "desktop";

export function attachmentCapabilities(images: boolean): AttachmentCapabilitiesReadModel {
  const shared = {
    schemaVersion: 1 as const,
    active: { provider: "test", model: images ? "native-inputs" : "text-only", transport: "test" },
    documents: {
      enabled: true as const,
      extensions: ["pdf", "txt", "csv", "docx"] as ["pdf", "txt", "csv", "docx"],
    },
    completedActivities: {
      enabled: true as const,
      extensions: ["fit", "tcx", "gpx"] as ["fit", "tcx", "gpx"],
    },
    plannedWorkouts: {
      enabled: true as const,
      extensions: ["zwo", "erg", "mrc"] as ["zwo", "erg", "mrc"],
    },
  };
  const checkedAt = "1998-08-22T08:00:00.000Z";
  return images
    ? {
        ...shared,
        images: {
          enabled: true,
          mediaTypes: ["image/png", "image/jpeg", "image/webp"],
          reason: "supported",
          source: "maintained_catalogue",
          checkedAt,
        },
      }
    : {
        ...shared,
        images: {
          enabled: false,
          mediaTypes: [],
          reason: "model_incompatible",
          source: "maintained_catalogue",
          checkedAt,
        },
      };
}

export interface AttachmentScriptRequest {
  readonly method: string;
  readonly params: Record<string, unknown>;
}

function response(value: unknown): readonly string[] {
  return [JSON.stringify(value)];
}

export class ChatAttachmentBackend {
  readonly calls: AttachmentScriptRequest[] = [];
  readonly generatedIds: string[] = [];
  readonly script: DesktopFixtureScript;
  private store: (SqlStore & MigratorStore) | undefined;
  private attachments: ManagedChatAttachmentOperations | undefined;
  private composer: AttachmentComposerOperations | undefined;
  private instant = Date.UTC(1998, 7, 22, 8);

  constructor(
    private readonly options: {
      readonly databasePath: string;
      readonly archiveDir: string;
      readonly capabilities: AttachmentCapabilitiesReadModel;
      readonly activityPreview?: ChatAttachmentActivityPreview;
      readonly base?: DesktopFixtureScript;
    },
  ) {
    const base = options.base ?? createBaseFixtureScript();
    this.script = {
      onRequest: async (value) => {
        const request = value as AttachmentScriptRequest;
        this.calls.push(request);
        if (request.method === "admitChatAttachment") {
          return response(
            await this.requireAttachments().admit(request.params as AdmitChatAttachmentRequest),
          );
        }
        if (request.method === "admitPastedChatAttachment") {
          const input = request.params as AdmitPastedChatAttachmentRequest;
          const bytes = Buffer.from(input.dataBase64, "base64");
          if (bytes.byteLength === 0 || bytes.toString("base64") !== input.dataBase64) {
            return response({
              selectionId: input.selectionId,
              displayName: input.displayName,
              status: "rejected",
              reason: "validation_failed",
            });
          }
          return response(
            await this.requireAttachments().admitPasted({
              chatId: input.chatId,
              selectionId: input.selectionId,
              displayName: input.displayName,
              bytes,
            }),
          );
        }
        if (request.method === "getChatAttachmentComposer") {
          return response(await this.requireComposer().read(String(request.params.chatId)));
        }
        if (request.method === "saveChatAttachmentDraftText") {
          return response(
            await this.requireComposer().saveText(
              String(request.params.chatId),
              String(request.params.text),
            ),
          );
        }
        if (request.method === "removeChatAttachment") {
          return response(
            await this.requireComposer().remove(
              String(request.params.chatId),
              String(request.params.attachmentId),
            ),
          );
        }
        if (request.method === "retryChatAttachment") {
          return response(
            await this.requireComposer().retry(
              String(request.params.chatId),
              String(request.params.attachmentId),
            ),
          );
        }
        if (request.method === "selectChatAttachmentWorkout") {
          return response(
            await this.requireComposer().selectWorkout(
              String(request.params.chatId),
              String(request.params.attachmentId),
              String(request.params.workoutId),
            ),
          );
        }
        if (request.method === "clearChatAttachmentDraft") {
          return response(await this.requireComposer().clear(String(request.params.chatId)));
        }
        if (request.method === "resumePlanningRequests") return response({ deliveries: [] });
        if (request.method === "listPlanningRequests") {
          return response({ deliveries: [], planCreation: null });
        }
        return base.onRequest(value);
      },
    };
  }

  async open(): Promise<void> {
    await mkdir(this.options.archiveDir, { recursive: true, mode: 0o700 });
    const store = openSqliteStorage(this.options.databasePath);
    await runMigrations(store, MIGRATIONS);
    this.store = store;
    const repository: ChatAttachmentRepository = createChatAttachmentRepository(store);
    const objects = createManagedChatAttachmentStore({
      archiveDir: this.options.archiveDir,
      kindByteLimits: {
        document: CHAT_ATTACHMENT_LIMITS.documentBytes,
        activity: CHAT_ATTACHMENT_LIMITS.activityBytes,
        workout: CHAT_ATTACHMENT_LIMITS.workoutBytes,
        image: CHAT_ATTACHMENT_LIMITS.imageBytes,
      },
    });
    const attachments = createManagedChatAttachmentOperations({
      repository,
      objects,
      runExclusive: (work) => work(),
      now: () => ++this.instant,
      randomId: () => {
        const id = `native-input-id-${this.generatedIds.length + 1}`;
        this.generatedIds.push(id);
        return id;
      },
      onAdmitted: async ({ attachment }) => {
        const stateJson =
          attachment.kind === "image"
            ? JSON.stringify({ mediaType: attachment.media_type, width: 1, height: 1 })
            : JSON.stringify({ extractedTextChars: 32, visualPageNumbers: [] });
        await repository.transitionAttachment({
          conversationId: attachment.conversation_id,
          attachmentId: attachment.id,
          from: ["preprocessing"],
          to: "ready",
          stateJson,
          messageId: null,
          updatedAtMs: ++this.instant,
        });
      },
    });
    this.attachments = attachments;
    const activityPreview = this.options.activityPreview;
    this.composer = createAttachmentComposerOperations({
      repository,
      attachments,
      activities: {
        readPreview: async () => {
          if (activityPreview === undefined) {
            throw new TypeError("activity preview is outside this fixture");
          }
          return activityPreview;
        },
      },
      workouts: {
        readWorkoutSet: async () => {
          throw new TypeError("Workout preview is outside this fixture");
        },
        selectWorkout: async () => {
          throw new TypeError("Workout selection is outside this fixture");
        },
      },
      capabilities: async () => this.options.capabilities,
    });
  }

  async snapshot() {
    const composer = await this.requireComposer().read(CHAT_ID);
    return {
      composer,
      attachmentIds: composer.draft?.attachments.map((attachment) => attachment.attachmentId) ?? [],
    };
  }

  async close(): Promise<void> {
    const store = this.store;
    this.store = undefined;
    this.attachments = undefined;
    this.composer = undefined;
    if (store !== undefined) await store.close();
  }

  private requireAttachments(): ManagedChatAttachmentOperations {
    if (this.attachments === undefined) throw new TypeError("attachment operations are closed");
    return this.attachments;
  }

  private requireComposer(): AttachmentComposerOperations {
    if (this.composer === undefined) throw new TypeError("attachment composer is closed");
    return this.composer;
  }
}
