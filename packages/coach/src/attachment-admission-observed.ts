import {
  CHAT_ATTACHMENT_LIMITS,
  type AdmitChatAttachmentRequest,
  type AdmitPastedChatAttachmentRequest,
  type AttachmentAdmissionReadModel,
} from "@enduragent/coach-contract";
import type { AttachmentObservation } from "./attachment-observability.js";
import type { ManagedChatAttachmentOperations } from "./attachment-operations.js";

export interface ObservedAttachmentAdmission {
  admitChatAttachment(request: AdmitChatAttachmentRequest): Promise<AttachmentAdmissionReadModel>;
  admitPastedChatAttachment(
    request: AdmitPastedChatAttachmentRequest,
  ): Promise<AttachmentAdmissionReadModel>;
}

export function observedAttachmentAdmission(
  attachmentOperations: Pick<ManagedChatAttachmentOperations, "admit" | "admitPasted">,
  observeAttachment: (observation: AttachmentObservation) => void,
  now: () => number,
): ObservedAttachmentAdmission {
  return {
    admitChatAttachment: async (request) => {
      const startedAt = now();
      const result = await attachmentOperations.admit(request);
      if (result.status !== "accepted") {
        observeAttachment({
          operation: "admission",
          kind: "unknown",
          result:
            result.status === "rejected"
              ? result.reason
              : result.status === "storage_failed"
                ? result.failureCode
                : "failed",
          durationMs: now() - startedAt,
          count: 1,
        });
      }
      return result;
    },
    admitPastedChatAttachment: async (request) => {
      const startedAt = now();
      const bytes = Buffer.from(request.dataBase64, "base64");
      if (
        bytes.byteLength === 0 ||
        bytes.toString("base64") !== request.dataBase64 ||
        bytes.byteLength > CHAT_ATTACHMENT_LIMITS.imageBytes
      ) {
        observeAttachment({
          operation: "admission",
          kind: "unknown",
          result: "validation_failed",
          byteSize: bytes.byteLength,
          durationMs: now() - startedAt,
          count: 1,
        });
        return {
          selectionId: request.selectionId,
          displayName: request.displayName,
          status: "rejected" as const,
          reason:
            bytes.byteLength > CHAT_ATTACHMENT_LIMITS.imageBytes
              ? ("file_too_large" as const)
              : ("validation_failed" as const),
        };
      }
      const result = await attachmentOperations.admitPasted({
        chatId: request.chatId,
        selectionId: request.selectionId,
        displayName: request.displayName,
        bytes,
      });
      if (result.status !== "accepted") {
        observeAttachment({
          operation: "admission",
          kind: "image",
          result:
            result.status === "rejected"
              ? result.reason
              : result.status === "storage_failed"
                ? result.failureCode
                : "failed",
          byteSize: bytes.byteLength,
          durationMs: now() - startedAt,
          count: 1,
        });
      }
      return result;
    },
  };
}
