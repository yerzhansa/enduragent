import { parentPort, workerData } from "node:worker_threads";
import { lapsInFile } from "./ride-file-parse.js";

const input: unknown = workerData;
if (
  typeof input !== "object" ||
  input === null ||
  !("bytes" in input) ||
  !(input.bytes instanceof Uint8Array) ||
  !("rideStartS" in input) ||
  typeof input.rideStartS !== "number"
) {
  throw new TypeError("The ride file worker needs the file and the ride's start.");
}
parentPort?.postMessage({ laps: await lapsInFile(input.bytes, input.rideStartS) });
