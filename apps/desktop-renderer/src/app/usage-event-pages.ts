import {
  USAGE_EVENT_PAGE_CATALOG,
  type UsageEventPage,
  type UsageEventPageCatalogEntry,
} from "@enduragent/coach-contract";
import type { ViewId } from "./views";

type SameUnion<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;

export const VIEW_IDS_MATCH_USAGE_EVENT_PAGES: SameUnion<ViewId, UsageEventPage> = true;

export const VIEW_USAGE_EVENTS: Readonly<Record<ViewId, UsageEventPageCatalogEntry>> =
  USAGE_EVENT_PAGE_CATALOG;
