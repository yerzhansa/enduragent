import type { CoachLanguage } from "@enduragent/i18n";
import type { Memory } from "../memory/store.js";
import type { CoachEngine, SettleRequest, UsageEvent } from "@enduragent/coach-contract";
import type { AthleteDataReader, PlatformCalendarMutations } from "../athlete-data.js";
import type { AcceptedModelCatalogRecord } from "../model-catalog.js";
import type { ModelTransportDecorator, EngineResolvedModelProfiles } from "@enduragent/engine";

export interface LocalCoachEngine extends CoachEngine {
  getMemory(): Memory;
  settle(request?: SettleRequest): Promise<void>;
}

export type LegacyEngineOverrides = {
  readonly language?: CoachLanguage;
  readonly athleteData?: AthleteDataReader;
  readonly calendarMutations?: PlatformCalendarMutations;
  readonly modelTransportDecorator?: ModelTransportDecorator;
  readonly onToolsAssembled?: (names: readonly string[]) => void;
  readonly onCoachReplyFinished?: (event: UsageEvent) => void;
} & (
  | { readonly catalog: AcceptedModelCatalogRecord }
  | { readonly models: EngineResolvedModelProfiles }
);
