import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  createPlanCleanupHoldRepository,
  createPlanCreationRepository,
  type PlanCreationCommandStamp,
  type PlanCreationRepository,
} from "@enduragent/kernel/planning";
import {
  dumpStore,
  runMigrations,
  type MigratorStore,
  type SqlStore,
} from "@enduragent/kernel/store";
import { MIGRATIONS } from "@enduragent/kernel/store/migrations";
import { openSqliteStorage } from "../src/sqlite/index.js";

const id = (value: string) => value.padStart(26, "0");
const nowMs = 883_612_800_000;
const fingerprint = "f".repeat(64);
const stamp = (commandId: string, offset = 0): PlanCreationCommandStamp => ({
  commandId,
  requestDigest: "a".repeat(64),
  nowMs: nowMs + offset,
  deviceId: "test-device-1998",
  hlcPhysicalMs: nowMs + offset,
  hlcCounter: 0,
});
const datedWorkout = { name: "Endurance ride", date: "1998-01-01" };
const poolWorkout = { name: "Flexible ride", date: null };
const draft = {
  outputFingerprint: fingerprint,
  weeks: [{ workouts: [datedWorkout, poolWorkout] }, { workouts: [] }],
};

const activationInput = (
  key = "1",
  incumbent: Parameters<PlanCreationRepository["activate"]>[0]["incumbent"] = null,
  output: object = draft,
) => {
  const command = stamp(`activate-${key}`, Number(key) * 10 + 2);
  const planId = id(`1${key}`);
  return {
    command,
    creationId: id(key),
    expectedVersion: 1,
    incumbent,
    activatedAt: "1998-01-01",
    todayDateKey: 19980101,
    mirrorJobId: id(`5${key}`),
    revisionId: id(`2${key}`),
    draft: {
      id: id(`4${key}`),
      inputSnapshotJson: "{}",
      inputFingerprint: "e".repeat(64),
      outputSnapshotJson: JSON.stringify(output),
      builderId: "cycling",
      builderVersion: "1",
      activationFingerprint: fingerprint,
    },
    materialize: () => ({
      plan: {
        id: planId,
        originId: null,
        name: "Improve fitness",
        primaryGoal: "Ride well",
        startDateKey: 19980101,
        targetDateKey: 19980114,
        status: "active" as const,
        kind: "short_race_preparation" as const,
        totalWeeks: 2,
        weekStartDay: 4,
        structureJson: JSON.stringify({ source: "plan-creation", creationId: id(key) }),
        createdAtMs: command.nowMs,
        updatedAtMs: command.nowMs,
        deviceId: command.deviceId,
        hlcPhysicalMs: command.hlcPhysicalMs,
        hlcCounter: command.hlcCounter,
      },
      workouts: [
        {
          id: id(`3${key}`),
          planId,
          dateKey: 19980101,
          sport: "Ride",
          name: datedWorkout.name,
          durationS: 3600,
          structureJson: JSON.stringify(datedWorkout),
          origin: "coach" as const,
          deviceId: command.deviceId,
          hlcPhysicalMs: command.hlcPhysicalMs,
          hlcCounter: command.hlcCounter,
        },
      ],
      snapshotJson: JSON.stringify(draft),
    }),
  } satisfies Parameters<PlanCreationRepository["activate"]>[0];
};

describe("Plan Creation activation repository", () => {
  let store: SqlStore & MigratorStore;
  let repository: PlanCreationRepository;
  beforeEach(async () => {
    store = openSqliteStorage(":memory:");
    await runMigrations(store, MIGRATIONS);
    repository = createPlanCreationRepository(store);
  });
  afterEach(async () => store.close());
  const start = (key = "1") =>
    repository.start({
      command: stamp(`start-${key}`, Number(key) * 10),
      creationId: id(key),
      seed: { schemaVersion: 1, eventCandidates: [] },
    });
  it("activates an in-progress creation with its Draft and retains undated Workouts only in its immutable revision", async () => {
    await start();
    const input = activationInput();
    await expect(repository.activate(input)).resolves.toEqual({
      creationId: id("1"),
      planId: id("11"),
      closedPlanId: null,
      activatedAt: "1998-01-01",
    });
    await expect(repository.readUnfinished()).resolves.toBeUndefined();
    await expect(start()).resolves.toMatchObject({
      outcome: "replayed",
      snapshot: {
        id: id("1"),
        status: "activated",
        version: 2,
        currentDraft: { revisionNumber: 1 },
      },
    });
    expect(
      await store.get(
        "SELECT status,version,current_draft_revision_number,activated_plan_id,terminal_at_ms FROM plan_creation",
      ),
    ).toEqual({
      status: "activated",
      version: 2,
      current_draft_revision_number: 1,
      activated_plan_id: id("11"),
      terminal_at_ms: input.command.nowMs,
    });
    expect(
      await store.all(
        "SELECT id,revision_number,parent_revision_number,input_version,output_snapshot_json,activation_fingerprint,created_at_ms FROM plan_creation_draft_revision",
      ),
    ).toEqual([
      {
        id: id("41"),
        revision_number: 1,
        parent_revision_number: null,
        input_version: 1,
        output_snapshot_json: JSON.stringify(draft),
        activation_fingerprint: fingerprint,
        created_at_ms: input.command.nowMs,
      },
    ]);
    expect(
      await store.get(
        "SELECT status,version,current_revision_number,activated_at_ms FROM planning_plan",
      ),
    ).toEqual({
      status: "active",
      version: 1,
      current_revision_number: 1,
      activated_at_ms: input.command.nowMs,
    });
    expect(await store.all("SELECT id,status FROM plan")).toEqual([
      { id: id("11"), status: "active" },
    ]);
    expect(await store.all("SELECT * FROM plan_reconciliation_job")).toEqual([
      {
        id: input.mirrorJobId,
        plan_id: id("11"),
        kind: "mirror",
        status: "pending",
        window_start_date_key: 19980101,
        window_end_date_key: 19980107,
        attempt_count: 0,
        failure_count: 0,
        resumed_count: 0,
        last_resumed_attempt: null,
        last_error_code: null,
        last_error_reason: null,
        last_failed_workouts: null,
        background_failed_at_ms: null,
        removed_workouts: null,
        kept_workouts: null,
        created_at_ms: input.command.nowMs,
        updated_at_ms: input.command.nowMs,
        completed_at_ms: null,
      },
    ]);
    expect(await store.all("SELECT date_key,origin,structure_json FROM plan_workout")).toEqual([
      { date_key: 19980101, origin: "coach", structure_json: JSON.stringify(datedWorkout) },
    ]);
    expect(
      await store.get(
        "SELECT revision_number,parent_revision_number,source_kind,source_id,snapshot_json,fingerprint FROM plan_revision",
      ),
    ).toEqual({
      revision_number: 1,
      parent_revision_number: null,
      source_kind: "activation",
      source_id: id("1"),
      snapshot_json: JSON.stringify(draft),
      fingerprint,
    });
    await expect(
      store.run("UPDATE plan_revision SET fingerprint=?", ["e".repeat(64)]),
    ).rejects.toThrow();
    expect(
      await store.all(
        "SELECT status FROM planning_command WHERE command_name='plan_creation.activate'",
      ),
    ).toEqual([{ status: "succeeded" }]);
  });

  it("closes both incumbent rows and replays the original result after another activation", async () => {
    await start();
    const first = await repository.activate(activationInput());
    await store.run("UPDATE planning_plan SET pending_check_json='{}' WHERE plan_id=?", [
      first.planId,
    ]);
    await start("2");
    const second = await repository.activate(
      activationInput("2", { planId: id("11"), version: 1 }),
    );
    expect(second.closedPlanId).toBe(first.planId);
    expect(
      await store.get("SELECT pending_check_json FROM planning_plan WHERE plan_id=?", [
        first.planId,
      ]),
    ).toEqual({ pending_check_json: null });
    expect(
      await store.get(
        "SELECT status,version,close_reason,close_actor,closed_at_ms FROM planning_plan WHERE plan_id=?",
        [first.planId],
      ),
    ).toEqual({
      status: "closed",
      version: 2,
      close_reason: "stopped",
      close_actor: "test-device-1998",
      closed_at_ms: nowMs + 22,
    });
    expect(await store.all("SELECT id,status FROM plan ORDER BY id")).toEqual([
      { id: first.planId, status: "ended" },
      { id: second.planId, status: "active" },
    ]);
    expect(
      await store.all(
        "SELECT id,plan_id,kind,status,window_start_date_key,window_end_date_key FROM plan_reconciliation_job ORDER BY id",
      ),
    ).toEqual([
      {
        id: id("51"),
        plan_id: first.planId,
        kind: "mirror",
        status: "pending",
        window_start_date_key: 19980101,
        window_end_date_key: 19980107,
      },
      {
        id: id("52"),
        plan_id: second.planId,
        kind: "mirror",
        status: "pending",
        window_start_date_key: 19980101,
        window_end_date_key: 19980107,
      },
    ]);
    expect(
      await store.all(
        "SELECT plan_id,replacement_plan_id,released_at_ms FROM plan_cleanup_hold ORDER BY plan_id",
      ),
      "the old Plan's cleanup waits for the new Plan's first Approve",
    ).toEqual([
      { plan_id: first.planId, replacement_plan_id: second.planId, released_at_ms: null },
    ]);
    const before = await dumpStore(store);
    await expect(
      createPlanCreationRepository(store).activate({
        ...activationInput(),
        mirrorJobId: id("91"),
        materialize: () => {
          throw new Error("Replay must not materialize again");
        },
      }),
    ).resolves.toEqual(first);
    expect(await dumpStore(store)).toBe(before);
    await expect(
      repository.activate({
        ...activationInput(),
        command: { ...activationInput().command, requestDigest: "b".repeat(64) },
      }),
    ).rejects.toMatchObject({ code: "command-conflict" });
    expect(await dumpStore(store)).toBe(before);
  });

  it.each(["version", "closed", "different", "unexpected"])(
    "rejects a changed incumbent when it is %s without changing stored rows",
    async (change) => {
      await start();
      const first = await repository.activate(activationInput());
      await start("2");
      if (change === "version")
        await store.run("UPDATE planning_plan SET version=version+1 WHERE plan_id=?", [
          first.planId,
        ]);
      if (change === "closed") {
        await store.run(
          "UPDATE planning_plan SET status='closed',close_reason='stopped',close_actor=?,closed_at_ms=?,updated_at_ms=?,version=version+1 WHERE plan_id=?",
          ["test-device-1998", nowMs + 23, nowMs + 23, first.planId],
        );
        await store.run("UPDATE plan SET status='ended' WHERE id=?", [first.planId]);
      }
      const before = await dumpStore(store);
      await expect(
        repository.activate(
          activationInput(
            "2",
            change === "unexpected"
              ? null
              : {
                  planId: change === "different" ? id("99") : first.planId,
                  version: 1,
                },
          ),
        ),
      ).rejects.toMatchObject({ code: "version-conflict" });
      expect(await dumpStore(store)).toBe(before);
    },
  );

  it("uses civil-day windows and keeps cleanup nonempty after the incumbent's final day", async () => {
    await start();
    await repository.activate(activationInput());
    await start("2");
    await repository.activate({
      ...activationInput("2", { planId: id("11"), version: 1 }),
      activatedAt: "1998-01-31",
      todayDateKey: 19980131,
    });
    await createPlanCleanupHoldRepository(store).release(id("12"), {
      closedOnDateKey: 19980131,
      nowMs: nowMs + 30,
      newId: () => id("62"),
    });
    expect(
      await store.all(
        "SELECT kind,window_start_date_key,window_end_date_key FROM plan_reconciliation_job WHERE id IN (?,?) ORDER BY id",
        [id("52"), id("62")],
      ),
    ).toEqual([
      { kind: "mirror", window_start_date_key: 19980131, window_end_date_key: 19980206 },
      { kind: "cleanup", window_start_date_key: 19980201, window_end_date_key: 19980201 },
    ]);
  });

  it("points an older held cleanup at the newest replacement when a waiting Plan is replaced", async () => {
    await start();
    await repository.activate(activationInput());
    await start("2");
    await repository.activate(activationInput("2", { planId: id("11"), version: 1 }));
    await start("3");
    await repository.activate(activationInput("3", { planId: id("12"), version: 1 }));
    expect(
      await store.all(
        "SELECT plan_id,replacement_plan_id,released_at_ms FROM plan_cleanup_hold ORDER BY plan_id",
      ),
    ).toEqual([
      { plan_id: id("11"), replacement_plan_id: id("13"), released_at_ms: null },
      { plan_id: id("12"), replacement_plan_id: id("13"), released_at_ms: null },
    ]);
    expect(
      await store.all("SELECT plan_id FROM plan_reconciliation_job WHERE kind='cleanup'"),
    ).toEqual([]);
  });

  it("drops a stale End choice when the drain releases a hold whose replacement no longer waits", async () => {
    await start();
    await repository.activate(activationInput());
    await start("2");
    await repository.activate(activationInput("2", { planId: id("11"), version: 1 }));
    await store.run("UPDATE plan_week_delivery SET close_choice_json=? WHERE plan_id=?", [
      JSON.stringify({ kind: "remove-them", ticked: [], commandId: "an-unconfirmed-end" }),
      id("11"),
    ]);
    await store.run(
      "UPDATE plan_week_delivery SET state_kind='approved',state_json=? WHERE plan_id=?",
      [JSON.stringify({ kind: "approved", firstSetWeeks: [], approvedWeeks: [] }), id("12")],
    );
    expect(
      await createPlanCleanupHoldRepository(store).releaseOrphans({
        closedOnDateKey: 19980101,
        nowMs: nowMs + 30,
        newId: () => id("62"),
      }),
    ).toEqual([id("11")]);
    expect(
      await store.get("SELECT close_choice_json FROM plan_week_delivery WHERE plan_id=?", [
        id("11"),
      ]),
    ).toEqual({ close_choice_json: '{"kind":"keep-them"}' });
    expect(
      await store.get(
        "SELECT plan_id,kind,window_start_date_key FROM plan_reconciliation_job WHERE id=?",
        [id("62")],
      ),
    ).toEqual({ plan_id: id("11"), kind: "cleanup", window_start_date_key: 19980102 });
  });

  it("leaves a released hold aimed at the Plan it was released for when that Plan is replaced", async () => {
    await start();
    await repository.activate(activationInput());
    await start("2");
    await repository.activate(activationInput("2", { planId: id("11"), version: 1 }));
    await createPlanCleanupHoldRepository(store).release(id("12"), {
      closedOnDateKey: 19980101,
      nowMs: nowMs + 25,
      newId: () => id("62"),
    });
    await start("3");
    await repository.activate(activationInput("3", { planId: id("12"), version: 1 }));
    expect(
      await store.all(
        "SELECT plan_id,replacement_plan_id,released_at_ms FROM plan_cleanup_hold ORDER BY plan_id",
      ),
    ).toEqual([
      { plan_id: id("11"), replacement_plan_id: id("12"), released_at_ms: nowMs + 25 },
      { plan_id: id("12"), replacement_plan_id: id("13"), released_at_ms: null },
    ]);
  });

  it("activates a creation in review with the next Draft revision and leaves the earlier one unchanged", async () => {
    await start();
    await store.run(
      `INSERT INTO plan_creation_draft_revision (
id,creation_id,revision_number,parent_revision_number,input_version,input_snapshot_json,
input_fingerprint,builder_id,builder_version,output_snapshot_json,activation_fingerprint,
created_at_ms,device_id,hlc_physical_ms,hlc_counter
) VALUES (?,?,1,NULL,1,'{}',?,'cycling','1',?,?,?,'test-device-1998',?,0)`,
      [
        id("71"),
        id("1"),
        "e".repeat(64),
        JSON.stringify(draft),
        fingerprint,
        nowMs + 11,
        nowMs + 11,
      ],
    );
    await store.run(
      "UPDATE plan_creation SET status='review',current_draft_revision_number=1,version=2,updated_at_ms=? WHERE id=?",
      [nowMs + 11, id("1")],
    );
    await repository.recordAnswer({
      command: stamp("edited-answer", 11),
      creationId: id("1"),
      expectedVersion: 2,
      answerId: id("8"),
      answerKey: "success",
      valueJson: "{}",
    });
    await expect(repository.readUnfinished()).resolves.toMatchObject({
      status: "review",
      version: 3,
      currentDraft: { revisionNumber: 1, inputVersion: 1 },
    });
    const [earlier] = await store.all("SELECT * FROM plan_creation_draft_revision");
    const input = activationInput();
    const materialize = vi.fn(input.materialize);
    await repository.activate({ ...input, expectedVersion: 3, materialize });
    expect(materialize).toHaveBeenCalledWith(
      expect.objectContaining({ id: id("1"), status: "review", version: 3 }),
      2,
    );
    expect(
      await store.all("SELECT * FROM plan_creation_draft_revision ORDER BY revision_number"),
    ).toEqual([
      earlier,
      expect.objectContaining({
        id: id("41"),
        revision_number: 2,
        parent_revision_number: 1,
        input_version: 3,
      }),
    ]);
    expect(
      await store.get("SELECT status,version,current_draft_revision_number FROM plan_creation"),
    ).toEqual({ status: "activated", version: 4, current_draft_revision_number: 2 });
    await expect(
      store.run("UPDATE plan_creation_draft_revision SET builder_version='2'"),
    ).rejects.toThrow();
    await expect(store.run("DELETE FROM plan_creation_draft_revision")).rejects.toThrow();
  });

  it.each(["version", "empty", "fingerprint"])(
    "rejects %s Draft admission without changing any stored row",
    async (kind) => {
      await start();
      await repository.activate(activationInput());
      await start("2");
      const before = await dumpStore(store);
      await expect(
        repository.activate({
          ...activationInput(
            "2",
            { planId: id("11"), version: 1 },
            kind === "empty"
              ? { ...draft, weeks: [{ workouts: [] }] }
              : kind === "fingerprint"
                ? { ...draft, outputFingerprint: "d".repeat(64) }
                : draft,
          ),
          expectedVersion: kind === "version" ? 2 : 1,
        }),
      ).rejects.toMatchObject({
        code:
          kind === "version"
            ? "version-conflict"
            : kind === "fingerprint"
              ? "corrupt-record"
              : "not-ready",
      });
      expect(await dumpStore(store)).toBe(before);
    },
  );

  it("rejects activation when no unfinished creation exists", async () => {
    const before = await dumpStore(store);
    await expect(repository.activate(activationInput())).rejects.toMatchObject({
      code: "not-ready",
    });
    expect(await dumpStore(store)).toBe(before);
  });

  it("rolls back incumbent closure and every new row when the activation ledger fails", async () => {
    await start();
    await repository.activate(activationInput());
    await start("2");
    const before = await dumpStore(store);
    let closureObserved = false;
    const failing = createPlanCreationRepository({
      exec: (sql) => store.exec(sql),
      async run(sql, params) {
        if (sql.includes("INSERT INTO planning_command")) {
          expect(
            await store.get("SELECT status,close_reason FROM planning_plan WHERE plan_id=?", [
              id("11"),
            ]),
          ).toEqual({ status: "closed", close_reason: "stopped" });
          expect(await store.get("SELECT status FROM plan WHERE id=?", [id("11")])).toEqual({
            status: "ended",
          });
          expect(await store.get("SELECT status FROM plan_creation WHERE id=?", [id("2")])).toEqual(
            { status: "activated" },
          );
          expect(
            await store.get(
              "SELECT revision_number FROM plan_creation_draft_revision WHERE creation_id=?",
              [id("2")],
            ),
          ).toEqual({ revision_number: 1 });
          expect(
            await store.all(
              "SELECT id,plan_id,kind,status FROM plan_reconciliation_job WHERE id IN (?,?) ORDER BY id",
              [id("52"), id("62")],
            ),
          ).toEqual([{ id: id("52"), plan_id: id("12"), kind: "mirror", status: "pending" }]);
          expect(
            await store.all("SELECT plan_id,replacement_plan_id FROM plan_cleanup_hold"),
          ).toEqual([{ plan_id: id("11"), replacement_plan_id: id("12") }]);
          closureObserved = true;
          throw new Error("Synthetic activation ledger failure");
        }
        return store.run(sql, params);
      },
      get: (sql, params) => store.get(sql, params),
      all: (sql, params) => store.all(sql, params),
      close: () => store.close(),
      transaction: (operation) => store.transaction(operation),
    });
    await expect(
      failing.activate(activationInput("2", { planId: id("11"), version: 1 })),
    ).rejects.toThrow("Synthetic activation ledger failure");
    expect(closureObserved).toBe(true);
    expect(await dumpStore(store)).toBe(before);
    await expect(
      repository.activate(activationInput("2", { planId: id("11"), version: 1 })),
    ).resolves.toMatchObject({
      closedPlanId: id("11"),
    });
  });
});
