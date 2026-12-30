import { z } from "zod";

export const UnusableKeyFolderSchema = z.enum(["key-folder-unusable", "telegram-folder-unusable"]);
export type UnusableKeyFolder = z.infer<typeof UnusableKeyFolderSchema>;
