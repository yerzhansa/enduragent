import { sortKeys } from "../store/canonical-json.js";
import type { ConcernValue, LapConcern, SwimLengthConcern } from "./canonical-pick.js";
import type { ImportReportDeps, PlannedLogicalSession } from "./import-report.js";
import { rescalePoolDistances } from "./pool-size-rescale.js";
import { encodeStream } from "./stream-codec.js";

function compareText(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}
function canonical(value: unknown): string {
  return JSON.stringify(sortKeys(value));
}

function present<T>(value: T | null | undefined, what: string): T {
  if (value === null || value === undefined) throw new Error(`${what} is absent`);
  return value;
}

function winnerMap(session: PlannedLogicalSession): Map<string, ConcernValue> {
  return new Map(session.pick.winners.map((winner) => [winner.concern, winner.value]));
}

function optionalNumber(winners: ReadonlyMap<string, ConcernValue>, key: string): number | null {
  const value = winners.get(key);
  return value === undefined ? null : (value as number);
}

interface SelectedStream {
  readonly timestamps: readonly number[];
  readonly values: readonly (number | null)[];
}

function validateSelectedStream(value: ConcernValue, channel: string): SelectedStream {
  if (value === null || typeof value !== "object" || Array.isArray(value))
    throw new Error(`invalid winning stream: ${channel}`);
  const stream = value as SelectedStream;
  if (
    !Array.isArray(stream.timestamps) ||
    !Array.isArray(stream.values) ||
    stream.timestamps.length === 0 ||
    stream.timestamps.length !== stream.values.length
  ) {
    throw new Error(`invalid winning stream: ${channel}`);
  }
  for (let index = 0; index < stream.timestamps.length; index += 1) {
    const timestamp = present(stream.timestamps[index], "stream timestamp"),
      sample = stream.values[index] as number | null;
    if (
      !Number.isFinite(timestamp) ||
      (index > 0 && timestamp <= present(stream.timestamps[index - 1], "stream timestamp"))
    ) {
      throw new Error(`invalid winning stream timeline: ${channel}`);
    }
    if (sample !== null && !Number.isFinite(sample))
      throw new Error(`invalid winning stream sample: ${channel}`);
  }
  if (channel === "time") {
    if (stream.values.some((sample, index) => sample !== stream.timestamps[index]))
      throw new Error("winning time stream is not canonical");
  } else if (stream.values.every((sample) => sample === null))
    throw new Error(`winning stream is empty: ${channel}`);
  return stream;
}

export function createMaterializeClusterInTransaction(
  hashKey: ImportReportDeps["hashKey"],
): ImportReportDeps["materializeClusterInTransaction"] {
  return async (store, cluster) => {
    const ordered = [...cluster.sessions].sort((a, b) => a.session_seq - b.session_seq);
    if (ordered.length === 0 || ordered.some((session, index) => session.session_seq !== index))
      throw new Error("planned session sequence is invalid");
    const sessionData = await Promise.all(
      ordered.map(async (session) => ({
        session,
        winners: winnerMap(session),
        sessionKey: await hashKey(["session", cluster.workout_key, session.session_seq]),
      })),
    );
    const start = Math.min(
      ...sessionData.map(({ winners }) => winners.get("session.start_utc") as number),
    );
    const firstOffset = optionalNumber(
      present(sessionData[0], "first session").winners,
      "session.tz_offset_s",
    );
    await store.run(
      "INSERT INTO workout (workout_key,start_utc,tz_offset_s,name,notes,is_multisport,dedup_cluster_id) VALUES (?,?,?,?,?,?,?)",
      [
        cluster.workout_key,
        start,
        firstOffset,
        null,
        null,
        ordered.length > 1 ? 1 : 0,
        cluster.cluster_id,
      ],
    );
    for (const { session, winners, sessionKey } of [...sessionData].sort((a, b) =>
      compareText(a.sessionKey, b.sessionKey),
    )) {
      const winningStreams = session.pick.winners
        .filter((entry) => entry.concern.startsWith("stream:"))
        .map((winner) => ({
          channel: winner.concern.slice(7),
          value: validateSelectedStream(winner.value, winner.concern.slice(7)),
        }));
      const timeStream = winningStreams.find((stream) => stream.channel === "time");
      if (!timeStream) throw new Error("winning time stream is absent");
      for (const stream of winningStreams) {
        if (
          stream.value.timestamps.length !== timeStream.value.timestamps.length ||
          stream.value.timestamps.some(
            (timestamp, index) => timestamp !== timeStream.value.timestamps[index],
          )
        ) {
          throw new Error(`winning stream timeline mismatch: ${stream.channel}`);
        }
      }
      const laps = (winners.get("lap[]") as readonly LapConcern[] | undefined) ?? [];
      const lengths =
        (winners.get("swim_length[]") as readonly SwimLengthConcern[] | undefined) ?? [];
      const lapKeys = new Map<number, string>();
      for (const lap of laps)
        lapKeys.set(lap.lap_seq, await hashKey(["lap", sessionKey, lap.lap_seq]));
      let sessionDistance = optionalNumber(winners, "session.distance_m");
      const lengthRows = await Promise.all(
        lengths.map(async (length) => {
          const lapKey = lapKeys.get(length.lap_seq);
          if (!lapKey) throw new Error("swim length lap is absent");
          return {
            value: length,
            key: await hashKey(["swim_length", lapKey, length.length_seq]),
            lapKey,
          };
        }),
      );
      const sport = winners.get("session.sport") as string;
      const subSport = (winners.get("session.sub_sport") as string | undefined) ?? null;
      const overlay = await store.get(
        `SELECT corrected_pool_length_m FROM pool_size_correction_overlay WHERE target_session_key = ? ORDER BY hlc_physical_ms DESC, hlc_counter DESC, device_id DESC, id DESC LIMIT 1`,
        [sessionKey],
      );
      if (overlay !== undefined) {
        const correction = overlay.corrected_pool_length_m;
        if (typeof correction !== "number") throw new TypeError("invalid pool correction");
        if (sport !== "swimming" || subSport !== "lap_swimming" || lengthRows.length === 0) {
          throw new Error("pool correction targets a non-pool session");
        }
        const scaled = rescalePoolDistances({
          sourceSessionDistanceM: sessionDistance,
          lengths: lengthRows.map((row) => {
            if (row.value.length_type !== "active" && row.value.length_type !== "idle")
              throw new TypeError("invalid pool length type");
            return { lengthKey: row.key, lengthType: row.value.length_type };
          }),
          correctedPoolLengthM: correction,
        });
        sessionDistance = scaled.sessionDistanceM;
        const byKey = new Map(scaled.lengths.map((length) => [length.lengthKey, length.distanceM]));
        for (const row of lengthRows)
          row.value = { ...row.value, distance_m: byKey.get(row.key) ?? null };
      }
      await store.run(
        "INSERT INTO session (session_key,workout_key,session_seq,sport,sub_sport,start_utc,tz_offset_s,local_date_key,elapsed_s,timer_s,moving_s,distance_m,is_transition,summary_json) VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
        [
          sessionKey,
          cluster.workout_key,
          session.session_seq,
          sport,
          subSport,
          winners.get("session.start_utc") as number,
          optionalNumber(winners, "session.tz_offset_s"),
          winners.get("session.local_date_key") as number,
          optionalNumber(winners, "session.elapsed_s"),
          optionalNumber(winners, "session.timer_s"),
          optionalNumber(winners, "session.moving_s"),
          sessionDistance,
          winners.get("session.is_transition") === true ? 1 : 0,
          (winners.get("session.summary_json") as string | undefined) ?? null,
        ],
      );
      for (const lap of laps)
        await store.run(
          "INSERT INTO lap (lap_key,session_key,lap_seq,start_utc,elapsed_s,timer_s,distance_m,summary_json) VALUES (?,?,?,?,?,?,?,?)",
          [
            present(lapKeys.get(lap.lap_seq), "lap key"),
            sessionKey,
            lap.lap_seq,
            lap.start_utc,
            lap.elapsed_s,
            lap.timer_s,
            lap.distance_m,
            lap.summary_json,
          ],
        );
      for (const row of lengthRows)
        await store.run(
          "INSERT INTO swim_length (length_key,lap_key,length_seq,start_utc,elapsed_s,timer_s,strokes,stroke_type,length_type,distance_m) VALUES (?,?,?,?,?,?,?,?,?,?)",
          [
            row.key,
            row.lapKey,
            row.value.length_seq,
            row.value.start_utc,
            row.value.elapsed_s,
            row.value.timer_s,
            row.value.strokes,
            row.value.stroke_type,
            row.value.length_type,
            row.value.distance_m,
          ],
        );
      for (const { channel, value } of winningStreams) {
        const encoded = encodeStream(channel === "time" ? "time" : "value", value.values);
        const streamKey = await hashKey(["stream", sessionKey, channel]);
        await store.run(
          "INSERT INTO stream (stream_key,session_key,channel,encoding,sample_rate,n,data) VALUES (?,?,?,?,?,?,?)",
          [streamKey, sessionKey, channel, encoded.encoding, null, encoded.n, encoded.data],
        );
      }
      for (const event of session.repair_events) {
        const candidate = session.group.candidates.find((entry) => entry.id === event.candidate_id);
        if (!candidate || candidate.origin.kind !== "file")
          throw new Error("repair event source is invalid");
        const changed = JSON.parse(event.changed_indices_json) as unknown;
        const params = JSON.parse(event.params_json) as unknown;
        if (
          !Array.isArray(changed) ||
          changed.length !== event.changed_count ||
          params === null ||
          typeof params !== "object" ||
          Array.isArray(params)
        ) {
          throw new Error("repair event payload is invalid");
        }
        const repairKey = await hashKey([
          "repair_log",
          candidate.origin.rawSha256,
          sessionKey,
          event.channel,
          event.fixer,
        ]);
        await store.run(
          "INSERT INTO repair_log (repair_key,raw_sha256,session_key,channel,fixer,changed_count,changed_indices_json,params_json) VALUES (?,?,?,?,?,?,?,?) ON CONFLICT DO NOTHING",
          [
            repairKey,
            candidate.origin.rawSha256,
            sessionKey,
            event.channel,
            event.fixer,
            event.changed_count,
            event.changed_indices_json,
            event.params_json,
          ],
        );
        const selected = await store.get(
          "SELECT repair_key,raw_sha256,session_key,channel,fixer,changed_count,changed_indices_json,params_json FROM repair_log WHERE repair_key=?",
          [repairKey],
        );
        if (
          !selected ||
          canonical(selected) !==
            canonical({
              repair_key: repairKey,
              raw_sha256: candidate.origin.rawSha256,
              session_key: sessionKey,
              channel: event.channel,
              fixer: event.fixer,
              changed_count: event.changed_count,
              changed_indices_json: event.changed_indices_json,
              params_json: event.params_json,
            })
        )
          throw new Error("repair log invariant mismatch");
      }
    }
  };
}
