import { appendFileSync } from "node:fs";
import { fakeIntervals } from "./fake-intervals.js";

const log = process.env.FAKE_INTERVALS_LOG;
if (log === undefined) throw new Error("FAKE_INTERVALS_LOG is not set.");
const fake = fakeIntervals({ stopsDuplicates: true });
globalThis.fetch = async (...request) => {
  const response = await fake.fetch(...request);
  appendFileSync(log, `${fake.requests.at(-1)}\nevents left: ${fake.events.size}\n`);
  return response;
};
