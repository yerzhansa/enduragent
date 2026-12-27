import {
  ActivityAttachmentExtensionSchema,
  DocumentAttachmentExtensionSchema,
  ImageAttachmentExtensionSchema,
  WorkoutAttachmentExtensionSchema,
  type AttachmentAdmissionReadModel,
} from "@enduragent/coach-contract";
import type { RendererUsageEvent } from "../usage-events/types";

type Added = Extract<RendererUsageEvent, { readonly name: "attachment_added" }>["properties"];
type Failed = Extract<RendererUsageEvent, { readonly name: "attachment_failed" }>["properties"];

const KINDS = [
  ["image", ImageAttachmentExtensionSchema],
  ["document", DocumentAttachmentExtensionSchema],
  ["activity", ActivityAttachmentExtensionSchema],
  ["workout", WorkoutAttachmentExtensionSchema],
] as const;

function kindOf(fileName: string): Added["kind"] | undefined {
  const extension = fileName.slice(fileName.lastIndexOf(".") + 1).toLowerCase();
  return KINDS.find(([, extensions]) => extensions.safeParse(extension).success)?.[0];
}

function failureOf(
  file: Extract<AttachmentAdmissionReadModel, { status: "rejected" | "storage_failed" }>,
): Failed["reason"] {
  if (file.status === "storage_failed" || file.reason === "storage_full") return "storage";
  return file.reason === "message_limit" ? "limit" : "rejected";
}

export function attachmentUsage(
  how: Added["how"],
  results: readonly AttachmentAdmissionReadModel[],
): readonly RendererUsageEvent[] {
  return results.flatMap((file): RendererUsageEvent[] => {
    if (file.status === "accepted") {
      const kind = kindOf(file.displayName);
      return kind === undefined ? [] : [{ name: "attachment_added", properties: { how, kind } }];
    }
    return file.status === "rejected" || file.status === "storage_failed"
      ? [{ name: "attachment_failed", properties: { reason: failureOf(file) } }]
      : [];
  });
}
