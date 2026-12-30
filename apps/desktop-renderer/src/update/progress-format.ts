import type { Phrasebook } from "@enduragent/i18n/messages";
import type { DesktopUpdateDownloadProgress } from "./controller";

const BYTES_PER_MEGABYTE = 1_048_576;
const ANNOUNCEMENT_STEP_PERCENT = 25;

function formatDecimal(value: number, format: Phrasebook["format"]): string {
  return format.number(Number(value.toFixed(1)), {
    useGrouping: false,
    minimumFractionDigits: 1,
    maximumFractionDigits: 1,
  });
}

export function formatUpdateDownloadDetail(
  version: string | undefined,
  progress: DesktopUpdateDownloadProgress,
  phrasebook: Pick<Phrasebook, "say" | "format">,
): string {
  const { say, format } = phrasebook;
  const percent = format.number(progress.percent, {
    useGrouping: false,
    maximumFractionDigits: 0,
  });
  const transferred = formatDecimal(progress.transferredBytes / BYTES_PER_MEGABYTE, format);
  const total = formatDecimal(progress.totalBytes / BYTES_PER_MEGABYTE, format);
  const speedMegabytes = progress.bytesPerSecond / BYTES_PER_MEGABYTE;
  const numbers = { percent, transferred, total };
  if (Math.round(speedMegabytes * 10) >= 1) {
    const speed = formatDecimal(speedMegabytes, format);
    return version === undefined
      ? say("settings.application.downloadingUpdateProgressWithSpeed", { ...numbers, speed })
      : say("settings.application.downloadingProgressWithSpeed", { version, ...numbers, speed });
  }
  return version === undefined
    ? say("settings.application.downloadingUpdateProgress", numbers)
    : say("settings.application.downloadingProgress", { version, ...numbers });
}

export function formatUpdateDownloadAnnouncement(
  version: string | undefined,
  progress: DesktopUpdateDownloadProgress | undefined,
  { say, format }: Pick<Phrasebook, "say" | "format">,
): string {
  const milestone =
    progress === undefined
      ? 0
      : Math.floor(progress.percent / ANNOUNCEMENT_STEP_PERCENT) * ANNOUNCEMENT_STEP_PERCENT;
  if (milestone < ANNOUNCEMENT_STEP_PERCENT) {
    return version === undefined
      ? say("settings.application.downloadingUpdate")
      : say("settings.application.downloading", { version });
  }
  const percent = format.number(milestone, { useGrouping: false, maximumFractionDigits: 0 });
  return version === undefined
    ? say("settings.application.downloadingUpdateMilestone", { percent })
    : say("settings.application.downloadingMilestone", { version, percent });
}
