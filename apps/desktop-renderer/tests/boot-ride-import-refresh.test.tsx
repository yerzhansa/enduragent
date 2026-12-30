import { afterEach, describe, expect, it, vi } from "vitest";
import { bootRenderer, type Disposer } from "../src/boot";
import { rendererPlatformProjection } from "../src/platform-copy";
import type { RideImportController, RideImportTransport } from "../src/ride-import";
import type { TrainingContextController } from "../src/training-context/controller";

const built = vi.hoisted(() => ({
  importFiles: null as RideImportTransport["importFiles"] | null,
  imports: null as RideImportController | null,
  training: null as TrainingContextController | null,
}));

vi.mock("../src/ride-import", async (load) => {
  const real = await load<typeof import("../src/ride-import")>();
  return {
    ...real,
    createRideImportController: (transport: RideImportTransport) => {
      built.imports = real.createRideImportController({
        chooseImportFiles: transport.chooseImportFiles,
        importFiles: (...input) => (built.importFiles ?? transport.importFiles)(...input),
      });
      return built.imports;
    },
  };
});

vi.mock("../src/training-context/controller", async (load) => {
  const real = await load<typeof import("../src/training-context/controller")>();
  return {
    ...real,
    createTrainingContextController: (
      input: Parameters<typeof real.createTrainingContextController>[0],
    ) => {
      const controller = real.createTrainingContextController(input);
      built.training = { ...controller, refresh: vi.fn(async () => {}) };
      return built.training;
    },
  };
});

const PLATFORM = rendererPlatformProjection();
const pending = (): Promise<never> => new Promise(() => {});

function quietBridge(): Window["enduragentAuth"] {
  return new Proxy({} as Window["enduragentAuth"], {
    get: (_target, name) =>
      name === "platform" ? PLATFORM : String(name).startsWith("on") ? () => () => {} : pending,
  });
}

function imported(count: number): Awaited<ReturnType<RideImportTransport["importFiles"]>> {
  return {
    schemaVersion: 2,
    files: { total: 1, imported: count, quarantined: 1 - count },
    changes: {
      rawFilesInserted: count,
      sourceRecordsInserted: count,
      sourceRecordsUpdated: 0,
      relinkedSourceRecords: 0,
    },
    publication: { scope: "activities-and-streams", status: "available" },
  };
}

describe("training data after a ride import", () => {
  let dispose: Disposer | undefined;

  afterEach(() => {
    dispose?.();
    dispose = undefined;
    built.importFiles = null;
    vi.unstubAllGlobals();
  });

  it("is read again once an import worked, and only then", async () => {
    vi.stubGlobal("enduragentAuth", quietBridge());
    dispose = bootRenderer();
    const { imports, training } = built;
    if (imports === null || training === null) throw new Error("the window did not start");

    built.importFiles = async () => imported(0);
    await expect(imports.importPaths("onboarding", ["/synthetic/bad.fit"])).resolves.toBe("failed");
    expect(training.refresh).not.toHaveBeenCalled();

    built.importFiles = async () => imported(1);
    await expect(imports.importPaths("onboarding", ["/synthetic/ride.fit"])).resolves.toBe(
      "succeeded",
    );
    expect(training.refresh).toHaveBeenCalledOnce();

    dispose();
    await imports.importPaths("onboarding", ["/synthetic/later.fit"]);
    expect(training.refresh).toHaveBeenCalledOnce();
  });
});
