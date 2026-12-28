import type { PlanCheck } from "../result.js";
import { hardSessionTypes } from "./hard-session-types.js";
import { keySessionsProgress } from "./key-sessions-progress.js";
import { laterBlocksBringNewWork } from "./later-blocks-bring-new-work.js";
import { weeksNotCopied } from "./weeks-not-copied.js";

export const QUALITY_CHECKS: readonly PlanCheck[] = [
  weeksNotCopied,
  laterBlocksBringNewWork,
  keySessionsProgress,
  hardSessionTypes,
];
