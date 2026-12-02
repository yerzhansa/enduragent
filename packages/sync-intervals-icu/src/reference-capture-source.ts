import { canonicalJson, type ArchiveWriteResult } from "@enduragent/kernel/archive";
import {
  REFERENCE_CAPTURE_STREAM_TYPES,
  selectReferenceCaptureStreamIds,
  validateReferenceCapturePlan,
  type DerivedCaptureMember,
  type DerivedCaptureMembers,
  type ReferenceCaptureEndpointPayload,
  type ReferenceCapturePlan,
} from "@enduragent/kernel/reference/capture";
import {
  assertProjectionEvidenceEqual,
  parseCanonicalProjectionValue,
  RowRejection,
} from "@enduragent/kernel/reference/local-bundle";
import type { SyncBudget } from "@enduragent/kernel/store";
import {
  activityIdentity,
  landWellnessRow,
  mapActivityLanding,
  mapSettingsLanding,
  normalizeStreamLanding,
  type WellnessLanding,
} from "./landing.js";
import { civilDateEpochSeconds } from "./cursor.js";
import { createRequester, SyncBudgetExceededError } from "./http.js";
import {
  attempt,
  LaneTally,
  type CaptureReport,
  type RowOutcome,
  type RowSite,
} from "./lane-report.js";
import {
  endpointUrl,
  fetchJson,
  nonempty,
  objectRow,
  rangeUrl,
  rowInstant,
  settingEpoch,
  settingsIdentity,
  streamUrl,
} from "./source-requests.js";
import type {
  IntervalsIcuCaptureSource,
  IntervalsIcuSourceOptions,
  ReferenceCaptureActivityRecord,
  ReferenceCaptureBatch,
  ReferenceCaptureEndpoint,
  ReferenceCaptureSettingsRecord,
  ReferenceCaptureStreamRecord,
  ReferenceCaptureWellnessRecord,
} from "./types.js";
import { inventoryActivityWindow } from "./activity-inventory.js";

export function createReferenceCapture(
  options: IntervalsIcuSourceOptions,
  athleteId: string,
): Pick<IntervalsIcuCaptureSource, "captureReference" | "deriveReferenceCaptureMembers"> {
  const placeholderArchive: ArchiveWriteResult = Object.freeze({
    address: "0".repeat(64),
    relPath: `1970/01/${"0".repeat(64)}.json.gz`,
    deduped: false,
  });

  async function landSettingRow(
    payload: unknown,
    payloadIndex: number,
  ): Promise<RowOutcome<DerivedCaptureMember>> {
    const site: RowSite = { lane: "settings", payloadIndex };
    const decoded = await attempt("decode", site, payload, () => {
      const row = objectRow(payload, "sport setting");
      settingsIdentity(row);
      const copy = structuredClone(row);
      options.acl.assertClean(copy);
      return { row, copy };
    });
    if (!decoded.ok) return decoded;
    return attempt("landing", site, payload, async () => ({
      endpoint_ordinal: 0,
      payload_index: payloadIndex,
      external_id: (await mapSettingsLanding(decoded.value.copy)).sourceRecordExternalId,
      payload: decoded.value.row,
    }));
  }

  async function landActivityRow(
    payload: unknown,
    payloadIndex: number,
  ): Promise<RowOutcome<DerivedCaptureMember>> {
    const site: RowSite = { lane: "activities", payloadIndex };
    const decoded = await attempt("decode", site, payload, () => {
      const row = objectRow(payload, "activity row");
      nonempty(row.type, "activity type");
      for (const [field, label] of [
        ["moving_time", "moving time"],
        ["elapsed_time", "elapsed time"],
      ] as const) {
        const item = row[field];
        if (typeof item !== "number" || !Number.isSafeInteger(item) || item < 0)
          throw new TypeError(`activity ${label} is invalid`);
      }
      const identity = activityIdentity(row);
      const normalized = options.acl.activity(structuredClone(row));
      options.acl.assertClean(normalized);
      return { row, identity, normalized };
    });
    if (!decoded.ok) return decoded;
    const { row, identity, normalized } = decoded.value;
    return attempt("landing", site, payload, async () => {
      await mapActivityLanding({
        normalized,
        archiveInstant: rowInstant(identity.startUtc),
        archive: placeholderArchive,
      });
      return {
        endpoint_ordinal: 1,
        payload_index: payloadIndex,
        external_id: identity.externalId,
        payload: row,
      };
    });
  }

  function landWellnessMember(
    payload: unknown,
    payloadIndex: number,
  ): Promise<RowOutcome<WellnessLanding>> {
    return attempt(
      "decode",
      { lane: "wellness", payloadIndex },
      payload,
      () => landWellnessRow(payload),
      (error) => !(error instanceof RowRejection),
    );
  }

  async function landStreamEndpoint(
    endpoint: ReferenceCaptureEndpointPayload,
  ): Promise<RowOutcome<DerivedCaptureMember>> {
    const activityId = endpoint.request.activity_id;
    const site: RowSite = {
      lane: "streams",
      payloadIndex: null,
      ...(typeof activityId === "string" ? { activityId } : {}),
    };
    const decoded = await attempt("decode", site, endpoint.payload, () => {
      if (
        endpoint.lane !== "streams" ||
        endpoint.endpoint !== "activity-streams" ||
        activityId === null
      ) {
        throw new TypeError("stream endpoint is invalid");
      }
      const normalized = options.acl.streams(structuredClone(endpoint.payload));
      options.acl.assertClean(normalized);
      return { activityId, normalized };
    });
    if (!decoded.ok) return decoded;
    return attempt("landing", site, endpoint.payload, () => {
      normalizeStreamLanding(decoded.value.normalized);
      return {
        endpoint_ordinal: endpoint.ordinal,
        payload_index: null,
        external_id: `streams:${decoded.value.activityId}`,
        payload: endpoint.payload,
      };
    });
  }

  interface CaptureDerivation {
    readonly members: DerivedCaptureMembers;
    readonly report: Omit<CaptureReport, "streams">;
    readonly wellnessLandings: readonly WellnessLanding[];
  }

  async function deriveWithReport(
    capturePlan: ReferenceCapturePlan,
    endpointPayloads: readonly ReferenceCaptureEndpointPayload[],
  ): Promise<CaptureDerivation> {
    const plan = validateReferenceCapturePlan(capturePlan);
    if (!Array.isArray(endpointPayloads) || endpointPayloads.length < 3)
      throw new TypeError("capture endpoints are invalid");
    for (let index = 0; index < endpointPayloads.length; index += 1) {
      const endpoint = endpointPayloads[index];
      if (endpoint === null || typeof endpoint !== "object" || endpoint.ordinal !== index) {
        throw new TypeError("capture endpoint order is invalid");
      }
    }
    const [profileEndpoint, activityEndpoint, wellnessEndpoint, ...streamEndpoints] =
      endpointPayloads;
    const profile = objectRow(profileEndpoint?.payload, "athlete settings");
    const sourceSettings = profile.sportSettings === undefined ? [] : profile.sportSettings;
    if (!Array.isArray(sourceSettings)) throw new TypeError("sport settings response is invalid");
    const activityPayload = activityEndpoint?.payload;
    if (!Array.isArray(activityPayload)) throw new TypeError("activities response is invalid");
    const wellnessPayload = wellnessEndpoint?.payload;
    if (!Array.isArray(wellnessPayload)) throw new TypeError("wellness response is invalid");

    const tally = {
      settings: new LaneTally("settings"),
      activities: new LaneTally("activities"),
      wellness: new LaneTally("wellness"),
    };
    const settings: DerivedCaptureMember[] = [];
    for (const [index, entry] of sourceSettings.entries()) {
      const member = tally.settings.take(await landSettingRow(entry, index));
      if (member !== undefined) settings.push(member);
    }
    const activities: DerivedCaptureMember[] = [];
    for (const [index, entry] of activityPayload.entries()) {
      const member = tally.activities.take(await landActivityRow(entry, index));
      if (member !== undefined) activities.push(member);
    }
    const wellness: DerivedCaptureMember[] = [];
    const wellnessLandings: WellnessLanding[] = [];
    for (const [index, entry] of wellnessPayload.entries()) {
      const landing = tally.wellness.take(await landWellnessMember(entry, index));
      if (landing === undefined) continue;
      wellness.push({
        endpoint_ordinal: 2,
        payload_index: index,
        external_id: landing.externalId,
        payload: landing.wire,
      });
      wellnessLandings.push(landing);
    }
    const streams: DerivedCaptureMember[] = [];
    for (const endpoint of streamEndpoints) {
      const landed = await landStreamEndpoint(endpoint);
      if (landed.ok) streams.push(landed.value);
    }
    for (const [lane, members] of Object.entries({ settings, activities, wellness, streams })) {
      const ids = members.map((member) => member.external_id);
      if (new Set(ids).size !== ids.length) throw new TypeError(`duplicate retained ${lane} ID`);
    }
    return {
      members: Object.freeze({
        settings: Object.freeze(settings),
        activities: Object.freeze(activities),
        wellness: Object.freeze(wellness),
        streams: Object.freeze(streams),
        selected_stream_ids: Object.freeze(
          selectReferenceCaptureStreamIds(
            activities.map((member) => member.payload),
            plan,
          ),
        ),
      }),
      report: Object.freeze({
        settings: tally.settings.report(),
        activities: tally.activities.report(),
        wellness: tally.wellness.report(),
      }),
      wellnessLandings: Object.freeze(wellnessLandings),
    };
  }

  async function deriveReferenceCaptureMembers(
    capturePlan: ReferenceCapturePlan,
    endpointPayloads: readonly ReferenceCaptureEndpointPayload[],
  ): Promise<DerivedCaptureMembers> {
    return (await deriveWithReport(capturePlan, endpointPayloads)).members;
  }

  async function captureReference(
    inputPlan: ReferenceCapturePlan,
    budget: SyncBudget,
  ): Promise<ReferenceCaptureBatch> {
    const plan = validateReferenceCapturePlan(inputPlan);
    const requester = createRequester({
      http: options.httpFactory({
        outer: budget.signal,
        perRequestTimeoutMs: budget.perRequestTimeoutMs,
      }),
      budget,
      minRequestIntervalMs: options.minRequestIntervalMs,
      wallClock: { now: () => plan.capture_epoch_ms },
      sleep: options.sleep,
      attemptLedger: options.attemptLedger,
    });
    if (!requester.canRequest(3)) throw new SyncBudgetExceededError();
    const required: ReferenceCaptureEndpointPayload[] = [
      {
        ordinal: 0,
        lane: "settings",
        endpoint: "athlete-profile",
        request: {
          oldest: null,
          newest: null,
          activity_id: null,
          stream_types: [],
          include_defaults: null,
        },
        payload: await fetchJson(requester, "settings", {
          method: "GET",
          url: endpointUrl(`/api/v1/athlete/${encodeURIComponent(athleteId)}`),
        }),
      },
      {
        ordinal: 1,
        lane: "activities",
        endpoint: "activities",
        request: {
          oldest: plan.window.oldest,
          newest: plan.window.newest,
          activity_id: null,
          stream_types: [],
          include_defaults: null,
        },
        payload: await fetchJson(requester, "activities", {
          method: "GET",
          url: rangeUrl(athleteId, "activities", {
            v: 1,
            cycle: 0,
            window_start: plan.window.oldest,
            window_end: plan.window.newest,
            last_key: null,
            complete: false,
          }),
        }),
      },
      {
        ordinal: 2,
        lane: "wellness",
        endpoint: "wellness",
        request: {
          oldest: plan.window.oldest,
          newest: plan.window.newest,
          activity_id: null,
          stream_types: [],
          include_defaults: null,
        },
        payload: await fetchJson(requester, "wellness", {
          method: "GET",
          url: rangeUrl(athleteId, "wellness", {
            v: 1,
            cycle: 0,
            window_start: plan.window.oldest,
            window_end: plan.window.newest,
            last_key: null,
            complete: false,
          }),
        }),
      },
    ];
    const requiredMembers = (await deriveWithReport(plan, required)).members;
    const selectedIds = [...requiredMembers.selected_stream_ids];
    const requiredUnits =
      3 +
      requiredMembers.settings.length +
      requiredMembers.activities.length +
      requiredMembers.wellness.length +
      selectedIds.length;
    if (requiredUnits > budget.maxArtifacts) throw new SyncBudgetExceededError();
    if (selectedIds.length > 0 && !requester.canRequest(selectedIds.length))
      throw new SyncBudgetExceededError();

    const successfulStreams: ReferenceCaptureEndpointPayload[] = [];
    const capturedStreamIds: string[] = [];
    const streamTally = new LaneTally("streams");
    for (const activityId of selectedIds) {
      requester.assertActive();
      const fetched = await attempt(
        "fetch",
        { lane: "streams", payloadIndex: null, activityId },
        undefined,
        () => fetchJson(requester, "streams", { method: "GET", url: streamUrl(activityId) }),
        (error) => error instanceof SyncBudgetExceededError || budget.signal.aborted,
      );
      if (!fetched.ok) {
        requester.assertActive();
        streamTally.missed(fetched.drop);
        continue;
      }
      const endpoint: ReferenceCaptureEndpointPayload = {
        ordinal: 3 + successfulStreams.length,
        lane: "streams",
        endpoint: "activity-streams",
        request: {
          oldest: null,
          newest: null,
          activity_id: activityId,
          stream_types: [...REFERENCE_CAPTURE_STREAM_TYPES],
          include_defaults: false,
        },
        payload: fetched.value,
      };
      if (streamTally.take(await landStreamEndpoint(endpoint)) !== undefined) {
        successfulStreams.push(endpoint);
        capturedStreamIds.push(activityId);
      }
    }
    const endpointPayloads = [...required, ...successfulStreams];
    const derivation = await deriveWithReport(plan, endpointPayloads);
    const members = derivation.members;
    if (members.streams.length !== successfulStreams.length)
      throw new Error("captured stream attribution is invalid");

    const activityInstantById = new Map<string, number>();
    for (const member of members.activities) {
      const identity = activityIdentity(member.payload as Record<string, unknown>);
      activityInstantById.set(member.external_id, identity.startUtc);
    }
    const requiredInstants = [
      civilDateEpochSeconds(plan.window.newest),
      civilDateEpochSeconds(plan.window.oldest),
      civilDateEpochSeconds(plan.window.oldest),
    ];
    const endpoints: ReferenceCaptureEndpoint[] = [];
    for (const endpoint of endpointPayloads) {
      const activityId = endpoint.request.activity_id;
      const epochSeconds =
        endpoint.ordinal < 3
          ? requiredInstants[endpoint.ordinal]
          : activityId === null
            ? undefined
            : activityInstantById.get(activityId);
      if (epochSeconds === undefined) throw new Error("stream activity instant is absent");
      const archiveInstant = rowInstant(epochSeconds);
      const archive = await options.archive.writeSnapshot(endpoint.payload, archiveInstant);
      endpoints.push({ ...endpoint, archiveInstant, archive });
    }

    const settings: ReferenceCaptureSettingsRecord[] = [];
    for (const member of members.settings) {
      const row = member.payload as Record<string, unknown>,
        archiveInstant = rowInstant(settingEpoch(row));
      const archive = await options.archive.writeSnapshot(row, archiveInstant);
      const normalizedSetting = structuredClone(row);
      options.acl.assertClean(normalizedSetting);
      const mappedSetting = await mapSettingsLanding(normalizedSetting);
      assertProjectionEvidenceEqual(
        parseCanonicalProjectionValue(mappedSetting.normalizedPayloadJson, "settings"),
        normalizedSetting,
        "settings",
      );
      settings.push({
        endpointOrdinal: member.endpoint_ordinal,
        payloadIndex: member.payload_index,
        externalId: member.external_id,
        payload: row,
        archiveInstant,
        archive,
        landing: {
          kind: "settings",
          sourceRecordExternalId: mappedSetting.sourceRecordExternalId,
          normalizedPayloadJson: mappedSetting.normalizedPayloadJson,
          anchors: mappedSetting.anchors,
          zones: mappedSetting.zones,
        },
      });
    }
    const activities: ReferenceCaptureActivityRecord[] = [];
    for (const member of members.activities) {
      const row = member.payload as Record<string, unknown>,
        identity = activityIdentity(row);
      const archiveInstant = rowInstant(identity.startUtc),
        archive = await options.archive.writeSnapshot(row, archiveInstant);
      const normalized = options.acl.activity(structuredClone(row));
      options.acl.assertClean(normalized);
      const platform = await mapActivityLanding({ normalized, archiveInstant, archive });
      activities.push({
        endpointOrdinal: member.endpoint_ordinal,
        payloadIndex: member.payload_index,
        externalId: member.external_id,
        payload: row,
        archiveInstant,
        archive,
        landing: { kind: "activity", platform },
      });
    }
    const wellness: ReferenceCaptureWellnessRecord[] = [];
    for (const [index, member] of members.wellness.entries()) {
      const landing = derivation.wellnessLandings[index];
      if (landing === undefined) throw new Error("captured wellness attribution is invalid");
      const archive = await options.archive.writeSnapshot(landing.wire, landing.instant);
      wellness.push({
        endpointOrdinal: member.endpoint_ordinal,
        payloadIndex: member.payload_index,
        externalId: member.external_id,
        payload: landing.wire,
        archiveInstant: landing.instant,
        archive,
        landing: { kind: "wellness", row: landing.row },
      });
    }
    const streams: ReferenceCaptureStreamRecord[] = [];
    for (let index = 0; index < members.streams.length; index += 1) {
      const member = members.streams[index],
        endpoint = endpoints[3 + index];
      const normalized = options.acl.streams(structuredClone(member.payload));
      options.acl.assertClean(normalized);
      const streamLanding = normalizeStreamLanding(normalized);
      const normalizedPayloadJson = canonicalJson(streamLanding);
      assertProjectionEvidenceEqual(
        parseCanonicalProjectionValue(normalizedPayloadJson, "streams"),
        streamLanding,
        "streams",
      );
      streams.push({
        endpointOrdinal: member.endpoint_ordinal,
        payloadIndex: null,
        externalId: member.external_id,
        payload: member.payload,
        archiveInstant: endpoint.archiveInstant,
        archive: endpoint.archive,
        landing: {
          kind: "streams",
          sourceRecordExternalId: member.external_id,
          normalizedPayloadJson,
        },
      });
    }
    return Object.freeze({
      plan,
      endpoints: Object.freeze(endpoints),
      records: Object.freeze({
        settings: Object.freeze(settings),
        activities: Object.freeze(activities),
        wellness: Object.freeze(wellness),
        streams: Object.freeze(streams),
      }),
      selected_stream_ids: Object.freeze(selectedIds),
      captured_stream_ids: Object.freeze(capturedStreamIds),
      activity_inventory: inventoryActivityWindow(
        plan.window,
        required.find((endpoint) => endpoint.lane === "activities")?.payload,
      ),
      report: Object.freeze({ ...derivation.report, streams: streamTally.report() }),
    });
  }

  return { captureReference, deriveReferenceCaptureMembers };
}
