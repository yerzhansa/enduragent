import { thresholdGroup, type Threshold, type ThresholdSource } from "./threshold.js";

type Published = Extract<ThresholdSource, { readonly kind: "published" }>;

const draft = (reason: string): ThresholdSource => ({ kind: "researcher-draft", reason });

const TRAINING_PLAN_GUIDE: Published = {
  kind: "published",
  author: "TrainingPeaks",
  year: 2021,
  title: "The comprehensive guide to creating an annual training plan",
  url: "https://www.trainingpeaks.com/learn/articles/the-comprehensive-guide-to-creating-an-annual-training-plan/",
  supports: "value",
};

const CONSTANT_TRAINING: Published = {
  kind: "published",
  author: "Hickson and others",
  year: 1981,
  title: "Time course of the adaptive responses of aerobic power and heart rate to training",
  url: "https://pubmed.ncbi.nlm.nih.gov/7219130/",
  supports: "method",
};

const TAPER_REVIEW: Published = {
  kind: "published",
  author: "Bosquet and others",
  year: 2007,
  title: "Effects of tapering on performance: a meta-analysis",
  url: "https://pubmed.ncbi.nlm.nih.gov/17762369/",
  supports: "value",
};

const TAPER_FREQUENCY: Published = { ...TAPER_REVIEW, supports: "method" };

const CENTURY_PLANS: Published = {
  kind: "published",
  author: "TrainingPeaks",
  year: 2026,
  title: "Best cycling training plans for centuries and gran fondos",
  url: "https://www.trainingpeaks.com/blog/best-cycling-training-plans-for-centuries-and-grand-fondos/",
  supports: "value",
};

const MONOTONY: Published = {
  kind: "published",
  author: "Foster",
  year: 1998,
  title: "Monitoring training in athletes with reference to overtraining syndrome",
  url: "https://pubmed.ncbi.nlm.nih.gov/9662690/",
  supports: "method",
};

const RECOVERY_AFTER_HARD_WORK: Published = {
  kind: "published",
  author: "Stanley, Peake and Buchheit",
  year: 2013,
  title:
    "Cardiac parasympathetic reactivation following exercise: implications for training prescription",
  url: "https://pubmed.ncbi.nlm.nih.gov/23912805/",
  supports: "value",
};

const LONGEST_RUN_AND_INJURY: Published = {
  kind: "published",
  author: "Schuster Brandt Frandsen and others",
  year: 2025,
  title:
    "How much running is too much? Identifying high-risk running sessions in a 5200-person cohort study",
  url: "https://pmc.ncbi.nlm.nih.gov/articles/PMC12421110",
  supports: "method",
};

const HARD_DAYS: Published = {
  kind: "published",
  author: "TrainerRoad",
  year: 2026,
  title: "How many hard days a week: two vs three for cyclists",
  url: "https://www.trainerroad.com/blog/how-many-hard-days-a-week-two-vs-three-for-cyclists/",
  supports: "method",
};

const HARD_DAYS_WITH_LESS_RECOVERY: Published = {
  kind: "published",
  author: "TrainerRoad",
  year: 2023,
  title: "What are Masters Plans",
  url: "https://support.trainerroad.com/hc/en-us/articles/19485515014683-What-are-Masters-Plans",
  supports: "method",
};

const STEP_UP = draft(
  "growth of 5 to 20 percent from one loading week to the next is a gentle default, and a trial used 20 to 33 percent, so growth below 5 percent is no step",
);
const STEP_DOWN = draft(
  "a session that is up to 10 percent smaller, such as 3 x 10 after 3 x 11 minutes, is the same session with a small change",
);
const SAME_POWER = draft(
  "a target that moves by 2 points of FTP or less is inside the error of a power meter",
);
const STEADY_INTERVALS = draft(
  "a warm-up or a primer can hold a few hard minutes, so a session is steady when one target holds at least 80 percent of its hard minutes",
);
const SMALL_EASY_CHANGE = draft(
  "a ride that is 1 to 3 minutes longer or shorter is the same ride with a small change",
);
const LATER_IN_THE_RIDE = draft(
  "a warm-up takes 10 to 25 minutes, so work that starts 30 minutes later is work on tired legs",
);
const LAST_WEEKS = draft(
  "a rest lasts up to 3 weeks, and after more low weeks the body is used to the lower load, so a week is compared with the last 4",
);
const PLAN_WITH_PHASES = draft(
  "8 weeks is the shortest plan that leaves room for a base and a build phase",
);
const PARTS_OF_A_PLAN = draft("early and late work is read from the first and the last third");
const HARD_TYPES = draft("a plan with two or more phases has at least two kinds of hard session");
const PHASE_MIX = draft(
  "phases differ clearly when a quarter of the hard minutes moves to another kind of work",
);
const LOAD_RAMP = draft(
  "load grows by up to 10 percent from one loading week to the next, and above 15 percent is a warning",
);
const BLOCK_GROWTH = draft(
  "the first week of a block carries 3 to 10 percent more than the first week of the block before it",
);
const HOURS_AT_THE_LIMIT = draft(
  "rides are planned in steps of 5 minutes, so a week from 95 percent of the athlete's hours cannot grow",
);
const FEW_HOURS = draft("a plan with flat hours is normal up to about 6 hours a week");
const EASY_BASE = draft("a block without key sessions can carry one more loading week");
const FLAT_HOURS_RUN = draft("a rider with flat hours takes a lighter week every 5 to 7 weeks");
const RECOVERY_DEPTH = draft(
  "an easier week is 30 to 55 percent lighter than the loading week before it",
);
const FIRST_WEEK = draft(
  "week 1 carries 85 to 110 percent of the average of the last 4 to 6 weeks",
);
const SHORT_EVENT_TAPER = draft(
  "a criterium or a time trial takes 4 to 7 easier days with 30 to 50 percent less riding",
);
const DAY_EVENT_TAPER = draft("a century, a gran fondo or a road race takes 7 to 14 easier days");
const LONG_EVENT_TAPER = draft(
  "an ultra or a stage race takes 14 to 21 easier days, first about 25 and then about 50 percent less",
);
const REST_BEFORE_EVENT = draft("a plan may keep the day before the event free");
const LONG_RIDE_GROWTH = draft(
  "the long ride grows by 10 to 15 percent, or 15 to 30 minutes, from one loading week to the next",
);
const LONG_RIDE_PEAK = draft("the longest ride is 2 to 3 weeks before the event");
const EASY_SHARE = draft(
  "time below the first threshold is 60 to 75 percent under 6 hours a week, 75 to 80 percent up to 10 hours and 80 to 90 percent above, 5 points either side",
);
const CHECKPOINTS = draft("a test or an estimate every 4 to 8 weeks, none in the last 10 days");
const SPECIFIC_WORK = draft(
  "half of the key sessions of the last 4 to 6 weeks match the goal, and less than a quarter in the first third",
);
const SAME_REASON = draft("no more than two key sessions of a week share one reason");

const percent = (value: number, source: ThresholdSource): Threshold => ({
  value,
  unit: "percent",
  source,
  status: "provisional",
});
const minutes = (value: number, source: ThresholdSource): Threshold => ({
  value,
  unit: "minutes",
  source,
  status: "provisional",
});
const days = (value: number, source: ThresholdSource): Threshold => ({
  value,
  unit: "days",
  source,
  status: "provisional",
});
const weeks = (value: number, source: ThresholdSource): Threshold => ({
  value,
  unit: "weeks",
  source,
  status: "provisional",
});
const sessions = (value: number, source: ThresholdSource): Threshold => ({
  value,
  unit: "sessions",
  source,
  status: "provisional",
});

export const QUALITY_THRESHOLDS = thresholdGroup({
  copiesUpTo: weeks(0, CONSTANT_TRAINING),
  stepUpFrom: percent(5, STEP_UP),
  stepDownAbove: percent(10, STEP_DOWN),
  targetMovesAbove: percent(2, SAME_POWER),
  steadyShareFrom: percent(80, STEADY_INTERVALS),
  smallEasyChangeUpTo: minutes(3, SMALL_EASY_CHANGE),
  laterInTheRideFrom: minutes(30, LATER_IN_THE_RIDE),
  phasesFrom: weeks(8, PLAN_WITH_PHASES),
  partsOfAPlan: { value: 3, unit: "ratio", source: PARTS_OF_A_PLAN, status: "provisional" },
  fewestHardTypes: { value: 2, unit: "types", source: HARD_TYPES, status: "provisional" },
  phaseMixShiftFrom: percent(25, PHASE_MIX),
  loadRampUpTo: percent(15, LOAD_RAMP),
  loadRampLooksBack: weeks(4, LAST_WEEKS),
  loadGrowthInBlockFrom: percent(0, LOAD_RAMP),
  blockGrowthFrom: percent(3, BLOCK_GROWTH),
  blockGrowthUpTo: percent(10, BLOCK_GROWTH),
  atHoursLimitFrom: percent(95, HOURS_AT_THE_LIMIT),
  flatHoursUpTo: minutes(360, FEW_HOURS),
  loadingWeeksInARow: weeks(3, TRAINING_PLAN_GUIDE),
  easyLoadingWeeksInARow: weeks(4, EASY_BASE),
  flatLoadingWeeksInARow: weeks(6, FLAT_HOURS_RUN),
  recoveryBelowLoadingUpTo: percent(55, RECOVERY_DEPTH),
  firstWeekFrom: percent(85, FIRST_WEEK),
  firstWeekUpTo: percent(110, FIRST_WEEK),
  shortEventCutFrom: percent(30, SHORT_EVENT_TAPER),
  shortEventCutUpTo: percent(50, SHORT_EVENT_TAPER),
  shortEventTaperUpTo: days(7, SHORT_EVENT_TAPER),
  taperCutFrom: percent(40, CENTURY_PLANS),
  taperCutUpTo: percent(60, TAPER_REVIEW),
  dayEventTaperUpTo: days(14, DAY_EVENT_TAPER),
  longEventFirstCutFrom: percent(15, LONG_EVENT_TAPER),
  longEventFirstCutUpTo: percent(35, LONG_EVENT_TAPER),
  longEventTaperUpTo: days(21, LONG_EVENT_TAPER),
  freeDaysBeforeEvent: days(1, REST_BEFORE_EVENT),
  taperRidesWithin: sessions(1, TAPER_FREQUENCY),
  longRideStartUpTo: percent(110, LONGEST_RUN_AND_INJURY),
  longRideGrowthFrom: percent(10, LONG_RIDE_GROWTH),
  longRideGrowthUpTo: percent(15, LONG_RIDE_GROWTH),
  longRideStepFrom: minutes(15, LONG_RIDE_GROWTH),
  longRideStepUpTo: minutes(30, LONG_RIDE_GROWTH),
  longRidePeakFrom: days(14, LONG_RIDE_PEAK),
  longRidePeakUpTo: days(21, LONG_RIDE_PEAK),
  easyShareFewHoursFrom: percent(55, EASY_SHARE),
  easyShareFewHoursUpTo: percent(80, EASY_SHARE),
  easyShareSomeHoursFrom: percent(70, EASY_SHARE),
  easyShareSomeHoursUpTo: percent(85, EASY_SHARE),
  easyShareManyHoursFrom: percent(75, EASY_SHARE),
  easyShareManyHoursUpTo: percent(95, EASY_SHARE),
  someHoursFrom: minutes(360, EASY_SHARE),
  manyHoursAbove: minutes(600, EASY_SHARE),
  monotonyUpTo: { value: 2, unit: "ratio", source: MONOTONY, status: "provisional" },
  weeksBetweenTestsFrom: weeks(4, CHECKPOINTS),
  weeksBetweenTestsUpTo: weeks(8, CHECKPOINTS),
  daysWithoutTestBeforeEvent: days(10, CHECKPOINTS),
  hardDaysAWeek: sessions(3, HARD_DAYS),
  hardDaysAWeekWhenNew: sessions(2, HARD_DAYS_WITH_LESS_RECOVERY),
  daysBetweenHardestSessions: days(2, RECOVERY_AFTER_HARD_WORK),
  lateWeeks: weeks(4, SPECIFIC_WORK),
  lateSpecificFrom: percent(50, SPECIFIC_WORK),
  earlySpecificBelow: percent(25, SPECIFIC_WORK),
  sameReasonUpTo: sessions(2, SAME_REASON),
});
