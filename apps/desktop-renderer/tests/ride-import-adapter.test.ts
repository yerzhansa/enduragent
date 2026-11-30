import type { ImportFilesRpcResult } from "@enduragent/coach-contract";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createRideImportController,
  type RideImportOwner,
  type RideImportState,
  type RideImportTransport,
} from "../src/ride-import";
import { createRideImportAdapter } from "../src/state/adapters/ride-import";
import { IDLE_RIDE_IMPORT } from "../src/state/ride-import-slice";
import { useEnduragentStore } from "../src/state/store";

const PATHS: readonly string[] = ["/rides/tuesday.fit"];

function importResult(imported: number, quarantined = 0): ImportFilesRpcResult {
  return {
    schemaVersion: 2,
    files: { total: imported + quarantined, imported, quarantined },
    changes: {
      rawFilesInserted: imported,
      sourceRecordsInserted: imported,
      sourceRecordsUpdated: 0,
      relinkedSourceRecords: 0,
    },
    publication: { scope: "activities-and-streams", status: "available" },
  };
}

function harness(
  options: {
    readonly importFiles?: RideImportTransport["importFiles"];
    readonly onSucceeded?: () => void;
  } = {},
) {
  const chooseImportFiles = vi.fn<RideImportTransport["chooseImportFiles"]>(async () => [...PATHS]);
  const importFiles = vi.fn<RideImportTransport["importFiles"]>(
    options.importFiles ?? (async () => importResult(1)),
  );
  const controller = createRideImportController({
    chooseImportFiles,
    importFiles,
  });
  const owners: (RideImportOwner | null)[] = [];
  const published: RideImportState[] = [];
  const adapter = createRideImportAdapter({
    imports: controller,
    ...(options.onSucceeded === undefined ? {} : { onSucceeded: options.onSucceeded }),
    publish: (next) => {
      published.push(next);
      owners.push(next.owner);
      useEnduragentStore.getState().setRideImport(next);
    },
  });
  useEnduragentStore.getState().bindRideImportActions(adapter.port);
  return {
    adapter,
    chooseImportFiles,
    controller,
    importFiles,
    owners,
    published,
  };
}

beforeEach(() => {
  useEnduragentStore.setState({
    rideImport: IDLE_RIDE_IMPORT,
    rideImportSuppressed: false,
    rideImportActions: null,
  });
});

afterEach(() => {
  vi.restoreAllMocks();
  useEnduragentStore.setState({
    rideImport: IDLE_RIDE_IMPORT,
    rideImportSuppressed: false,
    rideImportActions: null,
  });
});

describe("resident ride import glue", () => {
  it("asks for a training refresh once after a file-only onboarding import succeeds", async () => {
    const onSucceeded = vi.fn();
    const subject = harness({ onSucceeded });

    await subject.controller.importPaths("onboarding", [...PATHS]);

    expect(onSucceeded).toHaveBeenCalledOnce();
    expect(useEnduragentStore.getState().rideImport).toEqual({
      status: "succeeded",
      owner: "onboarding",
      progress: null,
      result: importResult(1),
    });
  });

  it("publishes the controller state into the store from the first subscription", () => {
    const subject = harness();

    expect(subject.published).toEqual([IDLE_RIDE_IMPORT]);
    expect(useEnduragentStore.getState().rideImport).toEqual(IDLE_RIDE_IMPORT);
  });

  it("walks the picker, import and success stages into the store", async () => {
    const subject = harness();

    useEnduragentStore.getState().rideImportActions?.choose();

    await vi.waitFor(() => {
      expect(useEnduragentStore.getState().rideImport.status).toBe("succeeded");
    });
    expect(subject.chooseImportFiles).toHaveBeenCalledTimes(1);
    expect(subject.importFiles).toHaveBeenCalledTimes(1);
    expect(subject.importFiles.mock.calls[0]?.[0]).toEqual([...PATHS]);
    expect(useEnduragentStore.getState().rideImport).toMatchObject({
      owner: "resident",
      result: importResult(1),
    });
    expect(subject.owners).toEqual([null, "resident", "resident", "resident"]);
    expect(subject.published.map((state) => state.status)).toEqual([
      "idle",
      "running",
      "running",
      "succeeded",
    ]);
  });

  it("claims the import for the resident owner even while onboarding suppresses the status", async () => {
    const subject = harness();

    await subject.controller.importPaths("onboarding", [...PATHS]);
    expect(subject.published.at(-1)?.owner).toBe("onboarding");

    subject.adapter.port.choose();
    await vi.waitFor(() => expect(subject.importFiles).toHaveBeenCalledTimes(2));
    await vi.waitFor(() =>
      expect(subject.published.at(-1)).toMatchObject({
        status: "succeeded",
        owner: "resident",
      }),
    );
  });

  it("reports a failed import through the same publication path", async () => {
    const subject = harness({ importFiles: async () => importResult(0, 1) });

    subject.adapter.port.choose();

    await vi.waitFor(() => {
      expect(useEnduragentStore.getState().rideImport.status).toBe("failed");
    });
    expect(subject.published.at(-1)?.owner).toBe("resident");
    expect(useEnduragentStore.getState().rideImport.owner).toBe("resident");
  });

  it("stops publishing and stops reaching the controller once the adapter is disposed", async () => {
    const subject = harness();

    subject.adapter.dispose();
    const published = subject.published.length;
    subject.adapter.port.choose();
    await subject.controller.importPaths("resident", [...PATHS]);

    expect(subject.chooseImportFiles).not.toHaveBeenCalled();
    expect(subject.published).toHaveLength(published);
    expect(useEnduragentStore.getState().rideImport).toEqual(IDLE_RIDE_IMPORT);
  });
});
