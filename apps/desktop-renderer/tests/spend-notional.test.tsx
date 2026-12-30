import type { SpendRouteSummary, SpendSummary } from "@enduragent/coach-contract";
import { cleanup, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EMPTY_SETTINGS_SURFACE } from "../src/state/settings-slice";
import { useEnduragentStore } from "../src/state/store";
import { SpendSection } from "../src/ui/settings/SpendSection";
import { renderWithLanguage } from "./language-harness";

function route(overrides: Partial<SpendRouteSummary> = {}): SpendRouteSummary {
  return {
    provider: "claude-cli",
    model: "sonnet",
    generationCount: 3,
    pricedGenerationCount: 3,
    unpricedGenerationCount: 0,
    providerReportedGenerationCount: 0,
    knownSpendUsd: 0,
    notionalSpendUsd: 1.2345,
    cacheReadTokens: 0,
    cacheReadSavingsUsd: 0,
    caching: "provider-dependent",
    disclosure: null,
    ...overrides,
  };
}

function summary(overrides: Partial<SpendSummary> = {}): SpendSummary {
  return {
    localDate: "1998-07-06",
    timezone: "UTC",
    dailyCapUsd: 0.5,
    knownSpendUsd: 0,
    notionalSpendUsd: 1.2345,
    generationCount: 3,
    pricedGenerationCount: 3,
    unpricedGenerationCount: 0,
    malformedLineCount: 0,
    spendComplete: true,
    capStatus: "below",
    capMode: "warn",
    cacheReadTokens: 0,
    knownCacheReadSavingsUsd: 0,
    cacheSavingsComplete: true,
    routes: [route()],
    ...overrides,
  };
}

async function shown(next: SpendSummary): Promise<HTMLElement> {
  useEnduragentStore.getState().patchSettings({
    spend: { ...EMPTY_SETTINGS_SURFACE.spend, status: "ready", summary: next },
  });
  const { container } = await renderWithLanguage(<SpendSection />);
  return container;
}

afterEach(() => {
  useEnduragentStore.getState().patchSettings({ spend: EMPTY_SETTINGS_SURFACE.spend });
});

describe("notional spend copy", () => {
  it("renders subscription usage as a would-have-cost line, never as spend", async () => {
    const section = await shown(summary());

    expect(section).toHaveTextContent(
      "Subscription usage would have cost $1.23 on the API. No money moved, and it does not count toward your cap.",
    );
    expect(section).not.toHaveTextContent(/spent|you paid/iu);
  });

  it("stays silent when no notional usage was recorded", async () => {
    const { notionalSpendUsd: _omitted, ...rest } = summary({ routes: [] });
    for (const quiet of [summary({ notionalSpendUsd: 0, routes: [] }), rest as SpendSummary]) {
      expect(await shown(quiet)).not.toHaveTextContent("would have cost");
      cleanup();
    }
  });

  it("prices a notional route without claiming money moved", async () => {
    await shown(summary());
    expect(
      screen.getByText("would have cost $1.23 on the API · 3/3 generations priced"),
    ).toBeInTheDocument();
  });

  it("shows both real and notional amounts when one route carries each", async () => {
    await shown(summary({ routes: [route({ knownSpendUsd: 0.42 })] }));
    expect(
      screen.getByText("$0.42 · would have cost $1.23 on the API · 3/3 generations priced"),
    ).toBeInTheDocument();
  });

  it("keeps the plain spend line for routes that moved real money", async () => {
    const { notionalSpendUsd: _omitted, ...actual } = route({ knownSpendUsd: 0.42 });
    await shown(summary({ routes: [actual as SpendRouteSummary] }));
    expect(screen.getByText("$0.42 · 3/3 generations priced")).toBeInTheDocument();
  });
});
