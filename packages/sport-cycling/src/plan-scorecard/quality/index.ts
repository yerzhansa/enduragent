import type { PlanCheck } from "../result.js";
import { daysNotAlike } from "./days-not-alike.js";
import { easyRidesStayEasy, enoughHardWork } from "./easy-share.js";
import { firstWeekFits } from "./first-week-fits.js";
import { noTestBeforeEvent, testsOftenEnough } from "./fitness-tests.js";
import { hardDaysAWeek, hardestDaysApart } from "./hard-days.js";
import { hardSessionTypes } from "./hard-session-types.js";
import { keySessionsProgress } from "./key-sessions-progress.js";
import { keySessionsSayWhy } from "./key-sessions-say-why.js";
import { labelsMatchContent } from "./labels-match-content.js";
import { laterBlocksBringNewWork } from "./later-blocks-bring-new-work.js";
import { loadRamp } from "./load-ramp.js";
import { loadRises } from "./load-rises.js";
import { longRideGrows, longRidePeak } from "./long-ride-progress.js";
import { longRideJump, longRideStart } from "./long-ride-size.js";
import {
  firstWeekHardDays,
  fitnessBelowCeiling,
  goalInReach,
  longRideBelowEventCap,
} from "./not-measurable.js";
import { phasesDiffer } from "./phases-differ.js";
import { recoveryWeekDepth, recoveryWeeksExist } from "./recovery-weeks.js";
import { specificWorkLate } from "./specific-work-late.js";
import { taperKeepsIntensity, taperKeepsRides } from "./taper-content.js";
import { taperCut, taperLength } from "./taper-size.js";
import { weeksNotCopied } from "./weeks-not-copied.js";

export const QUALITY_CHECKS: readonly PlanCheck[] = [
  weeksNotCopied,
  laterBlocksBringNewWork,
  keySessionsProgress,
  hardSessionTypes,
  phasesDiffer,
  labelsMatchContent,
  loadRamp,
  loadRises,
  recoveryWeeksExist,
  recoveryWeekDepth,
  firstWeekFits,
  firstWeekHardDays,
  taperCut,
  taperLength,
  taperKeepsIntensity,
  taperKeepsRides,
  longRideStart,
  longRideJump,
  longRideGrows,
  longRidePeak,
  longRideBelowEventCap,
  easyRidesStayEasy,
  enoughHardWork,
  daysNotAlike,
  testsOftenEnough,
  noTestBeforeEvent,
  hardDaysAWeek,
  hardestDaysApart,
  fitnessBelowCeiling,
  specificWorkLate,
  keySessionsSayWhy,
  goalInReach,
];
