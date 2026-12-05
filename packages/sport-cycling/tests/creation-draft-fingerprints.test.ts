import { describe, expect, it } from "vitest";
import {
  buildCreationDraft,
  creationStart,
  ftpTestPlacement,
  type CreationDraftInput,
} from "../src/creation-draft-builder.js";

type Answers = CreationDraftInput["answers"];

const FLEXIBLE: Answers["availability"] = {
  mode: "flexible",
  weeklyHoursLimit: 6,
  longestWorkoutHours: 2,
};
const FIXED: Answers["availability"] = {
  mode: "fixed",
  weeklyHoursLimit: 8,
  longestWorkoutHours: 3,
  usableWeekdays: [2, 4, 6, 7],
};

function variant(answers: Partial<Answers>, today = "1998-08-24"): CreationDraftInput {
  return {
    today,
    ftp: null,
    answers: {
      goal: { kind: "fitness", weeks: 8 },
      availability: FLEXIBLE,
      startTiming: { kind: "as-soon-as-possible" },
      restriction: { kind: "none" },
      commitments: { kind: "none" },
      baseline: "regular",
      success: { kind: "fitness-choice", choice: "train-consistently" },
      ...answers,
    },
  };
}

function confirmed(
  rules: Extract<Answers["commitments"], { kind: "interpreted" }>["rules"],
  status: "confirmed" | "clarify" = "confirmed",
): Answers["commitments"] {
  return { kind: "interpreted", text: "Scheduling limits", status, rules };
}

const EVENT: Answers["goal"] = { kind: "event", name: "Autumn ride", date: "1998-11-07" };

const VARIANTS: Readonly<Record<string, CreationDraftInput>> = {
  "flexible fitness": variant({}),
  "fixed fitness": variant({ availability: FIXED }),
  "fixed event": variant({ goal: EVENT, availability: FIXED }),
  "flexible event": variant({ goal: EVENT }),
  "far event base plan": variant({
    goal: { kind: "event", name: "Spring ride", date: "1999-04-03" },
    availability: FIXED,
  }),
  "no training until": variant({ restriction: { kind: "no-training", endDate: "1998-08-30" } }),
  "no training open": variant({ restriction: { kind: "no-training" } }),
  "no hard training until": variant({
    availability: FIXED,
    restriction: { kind: "no-hard-training", endDate: "1998-09-05" },
  }),
  "no hard training open": variant({ restriction: { kind: "no-hard-training" } }),
  "max duration until": variant({
    availability: FIXED,
    restriction: { kind: "max-duration", hours: 1.25, endDate: "1998-09-10" },
  }),
  "max duration fractional open": variant({
    restriction: { kind: "max-duration", hours: 4 / 3 },
  }),
  "confirmed commitments": variant({
    availability: FIXED,
    commitments: confirmed([
      { kind: "weekday-duration", day: 4, minutes: 37.5 },
      { kind: "weekday-unavailable", day: 2 },
      { kind: "hard-weekday", day: 6 },
      { kind: "time-off", start: "1998-09-08", end: "1998-09-12" },
    ]),
  }),
  "confirmed commitments flexible": variant({
    commitments: confirmed([
      { kind: "weekday-duration", day: 3, minutes: 20 },
      { kind: "weekday-duration", day: 3, minutes: 50 },
      { kind: "time-off", start: "1998-08-24", end: "1998-08-26" },
    ]),
  }),
  "clarify commitments": variant({
    availability: FIXED,
    commitments: confirmed([{ kind: "weekday-unavailable", day: 2 }], "clarify"),
  }),
  "commitments and restriction": variant({
    availability: FIXED,
    restriction: { kind: "max-duration", hours: 0.75, endDate: "1998-09-20" },
    commitments: confirmed([{ kind: "weekday-duration", day: 6, minutes: 30 }]),
  }),
  "test first fixed": variant({ availability: FIXED, ftp: { kind: "test-first" } }),
  "test first event no hard": variant({
    goal: EVENT,
    availability: FIXED,
    restriction: { kind: "no-hard-training", endDate: "1998-09-01" },
    ftp: { kind: "test-first" },
  }),
  "test first flexible commitments": variant({
    ftp: { kind: "test-first" },
    commitments: confirmed([{ kind: "hard-weekday", day: 1 }]),
  }),
  "starting again high volume": variant({
    goal: { kind: "fitness", weeks: 12 },
    availability: { ...FIXED, weeklyHoursLimit: 11, longestWorkoutHours: 4 },
    baseline: "starting-again",
  }),
  "picked start in the past": variant({
    availability: FIXED,
    startTiming: { kind: "earliest", date: "1998-08-10" },
  }),
  "picked start ahead under time off": variant({
    availability: FIXED,
    startTiming: { kind: "earliest", date: "1998-09-01" },
    commitments: confirmed([{ kind: "time-off", start: "1998-09-01", end: "1998-09-04" }]),
  }),
};

const CAPTURED_ON_0E37FEAED: Readonly<Record<string, ReturnType<typeof observed>>> = {
  "flexible fitness": {
    built: {
      inputFingerprint: "2fa99a9ccd8a6d0ffaf0e00f6a89d6dd68272c21c273681a227ce10efac28f19",
      outputFingerprint: "3e689868db737782b154aa2ad562a2e609bba1c8da7df7c2b74a787a10b28a83",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "placed",
      date: "1998-08-24",
    },
  },
  "fixed fitness": {
    built: {
      inputFingerprint: "0387b5383074ef31471bdb9c408a90fd887623e5f4a328d8839afea43dec17c5",
      outputFingerprint: "76da0ca7ad9cd0b1f76c253012c56fca8d4376aac2e3c94e2cacb82d4339c7bd",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "fixed event": {
    built: {
      inputFingerprint: "3804f856cc0e97ea5c7a52872dc18ebb0020da13d1cc7386e486aebea018cddd",
      outputFingerprint: "5f9ea954890b40505bcd6000feed4e74e5158f15f6eff451e670ba6bbb7d9bed",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "flexible event": {
    built: {
      inputFingerprint: "3294d197c7a5a8e8ca9652e3821532839b6c4fd3b331177a629e22d875be3c5d",
      outputFingerprint: "f5523c26c57787c08b749c907df1e8253e1d1ce613805edf63d695fbcc1f8294",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "placed",
      date: "1998-08-24",
    },
  },
  "far event base plan": {
    built: {
      inputFingerprint: "53a574c49e93e43e1e9a9504c088966905f8b70d86739c380203db6922774152",
      outputFingerprint: "6553e11025d4d5f2a3f5a42673982194af2ee4a8f2aa60b126c3786ba102298f",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "no training until": {
    built: {
      inputFingerprint: "35e32a9277d5256f2b5f338d57067165990979b31e569f2bdac7a1c3cb4274a6",
      outputFingerprint: "c1e4554705f3b1677cb0748f591f2bc213940518ebe55a0fbca3b8c4c1a733b8",
    },
    start: "1998-08-31",
    ftpTest: {
      kind: "placed",
      date: "1998-08-31",
    },
  },
  "no training open": {
    built: {
      kind: "no-workouts",
      explanation:
        "No Workouts fit anywhere in this Plan under your confirmed limits. Edit those limits to continue.",
    },
    start: null,
    ftpTest: {
      kind: "none",
      reason: "no-time",
    },
  },
  "no hard training until": {
    built: {
      inputFingerprint: "554882caef9e024a87d915d96fb4616a985b6ab73dbfb3440a1bf4460f2dd4e9",
      outputFingerprint: "2e3b389fbca270565fc7cee5790fd5dde86e25a545c450a10683836ef110296c",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-09-06",
    },
  },
  "no hard training open": {
    built: {
      inputFingerprint: "795c531ffbdce93c933064b2fb0b9e46d56da223fff0ccf45ecb011485f88bbf",
      outputFingerprint: "d9d340f3dc5434359441d1433f81162516967edd008468bc93149749a5f2aa76",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "none",
      reason: "restriction",
    },
  },
  "max duration until": {
    built: {
      inputFingerprint: "9f01fc09477115fade5e5ddfd15d4de3acc72c77623e48dbaa0df6efacb317b9",
      outputFingerprint: "341013ab252e3cd6de1835151fec8460ab45ec69b8a92a51dc42ed87b9d837b5",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "max duration fractional open": {
    built: {
      inputFingerprint: "3801bd77bf52047eff069109ee48f7aa2e0c346f1b5452f93f9cec7482c127cd",
      outputFingerprint: "e93c9bf5d2b9284eba4e8fa87655a204f8fa4f79d7ee780f00333f19a401b35b",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "placed",
      date: "1998-08-24",
    },
  },
  "confirmed commitments": {
    built: {
      inputFingerprint: "c96a61855fdbb35dd4a28ac8b3dae2e631a71d267486050f32e3bd5378f5082b",
      outputFingerprint: "52cc896f81624fbafe3c5e9d39b8cdafcfbe918dd5e8c4e4dec60afff8d840d6",
    },
    start: "1998-08-27",
    ftpTest: {
      kind: "placed",
      date: "1998-08-30",
    },
  },
  "confirmed commitments flexible": {
    built: {
      inputFingerprint: "32924b79caa48fcb8b5d23248724656bbdfdf49569274986c974de89b4bdc874",
      outputFingerprint: "378ff2315f6af4a2eebe656e60b85dc8c112eb1ea88f2e77b682035d2c0bc6f5",
    },
    start: "1998-08-27",
    ftpTest: {
      kind: "placed",
      date: "1998-08-27",
    },
  },
  "clarify commitments": {
    built: {
      inputFingerprint: "7125ccdad4928213ea360729c32fcc43374f33ba62dd8fb2b085ad0dd84ca802",
      outputFingerprint: "76da0ca7ad9cd0b1f76c253012c56fca8d4376aac2e3c94e2cacb82d4339c7bd",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "commitments and restriction": {
    built: {
      inputFingerprint: "b01abeccc4e93c7f3f47dfe3765d767faaefad49be80866c27e4493fe090e917",
      outputFingerprint: "f4c2d48c75683690c0a9fa708589d93947040662acf7a6bb538b693689e61af6",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-09-22",
    },
  },
  "test first fixed": {
    built: {
      inputFingerprint: "e5916cf136695d91fe2708a7470c4d00fcf13751f3bd595d243395dee1c9678b",
      outputFingerprint: "9ff2ef27dfd3ca509f0b753a266d96795011da5bef32dc825135775919381500",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "test first event no hard": {
    built: {
      inputFingerprint: "d85b1b11e01a01b0b1b97f50fbd1d210d2a556869fba1ba2b34f65832e51319c",
      outputFingerprint: "f9236bc8f9a42119404aadb13b9ca8fda20dad0a0a07ff684f4a0124e835a39f",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-09-03",
    },
  },
  "test first flexible commitments": {
    built: {
      inputFingerprint: "29d24060793fb321a1036402d334c172b3400939b0fb8871c0e97ba640c2f655",
      outputFingerprint: "1f28a9cf4f2f3ab8daf83aa76d668323c02faa2b453b4ec128f5cbb9d0e1d779",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "starting again high volume": {
    built: {
      inputFingerprint: "315e3dd0660f90c90abab3ca693f64a08826c925061de2763a8794a0dd242dfa",
      outputFingerprint: "e7d7f5c5fbc5f29f5ad882e79187a9ab522f88680770ad12a09a408a3ea66cc1",
    },
    start: "1998-08-25",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "picked start in the past": {
    built: {
      inputFingerprint: "95e522ddd52a8b65e1fd3ef8f31d96bf745a4abc2a41e7bcb5c14f821f4af790",
      outputFingerprint: "15e38c44e1af73728c67321d1c34ad79338d32d52224ce396c6d84a9f3281c3e",
    },
    start: "1998-08-24",
    ftpTest: {
      kind: "placed",
      date: "1998-08-25",
    },
  },
  "picked start ahead under time off": {
    built: {
      inputFingerprint: "e6504ca812e6c7d3aa9d5ed5caaa6e61359940d4aa85bf79087027de0eb224bd",
      outputFingerprint: "d7fb199aaf2e5cf1442a9b131abf4e37fe7b34b6c2b61c8f379894ce70e04144",
    },
    start: "1998-09-01",
    ftpTest: {
      kind: "placed",
      date: "1998-09-05",
    },
  },
};

function observed(value: CreationDraftInput) {
  const built = buildCreationDraft(value);
  return {
    built:
      built.kind === "draft"
        ? { inputFingerprint: built.inputFingerprint, outputFingerprint: built.outputFingerprint }
        : built,
    start: creationStart(value),
    ftpTest: ftpTestPlacement(value),
  };
}

describe("v1 Draft fingerprints across the Athlete Rule move", () => {
  it("covers every captured variant", () => {
    expect(Object.keys(CAPTURED_ON_0E37FEAED)).toEqual(Object.keys(VARIANTS));
  });

  it.each(Object.entries(VARIANTS))("builds %s exactly as base 0e37feaed did", (name, value) => {
    expect(observed(value)).toEqual(CAPTURED_ON_0E37FEAED[name]);
  });
});
