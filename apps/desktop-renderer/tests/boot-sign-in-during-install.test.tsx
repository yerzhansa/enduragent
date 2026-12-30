import { act, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { desktopPlatformProjection } from "../../desktop/src/main/platform-copy";
import { Shell } from "../src/app/Shell";
import { bootRenderer, type Disposer } from "../src/boot";
import { useEnduragentStore } from "../src/state/store";
import { renderWithLanguage } from "./language-harness";

const pending = (): Promise<never> => new Promise(() => {});

vi.mock("../src/coach-client", async (load) => ({
  ...(await load<typeof import("../src/coach-client")>()),
  createDesktopCoachClientProvider: () => ({
    getClient: async () => ({
      handshake: {},
      call: async (method: string) => {
        if (method === "getSetupStatus") return { schemaVersion: 1, durableTrainingData: true };
        if (method === "getRuntimeConfig") throw new Error("synthetic failure");
        return pending();
      },
    }),
    reconnect: pending,
    onConnectionOpen: () => () => {},
    close: async () => {},
  }),
}));

const START = useEnduragentStore.getState();
const intervals = (runtimeState: "waiting" | "active") =>
  ({ slot: "intervals-icu", state: "configured", runtimeState }) as const;

let dispose: Disposer | undefined;

beforeEach(() => {
  vi.spyOn(navigator, "languages", "get").mockReturnValue(["en"]);
  vi.spyOn(navigator, "language", "get").mockReturnValue("en-US");
});

afterEach(() => {
  dispose?.();
  dispose = undefined;
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useEnduragentStore.setState(START, true);
});

it("keeps only the install text when a waiting sign-in ends during a Store install", async () => {
  let settled: (() => void) | undefined;
  const credentialStatuses = vi.fn(async () => [intervals("waiting")] as readonly unknown[]);
  const known = {
    platform: desktopPlatformProjection("win32"),
    getUpdateState: async () => ({ status: "installing", installCall: "silent" }),
    getDaemonConnection: async () => ({ generation: 1 }),
    credentialStatuses,
    chatgptStatus: async () => ({ state: "absent", runtimeReady: false }),
    llmConfiguration: async () => ({ schemaVersion: 1, active: null, providers: [] }),
    onIntervalsSignInSettled: (listener: () => void) => {
      settled = listener;
      return () => {};
    },
  };
  vi.stubGlobal(
    "enduragentAuth",
    new Proxy(known, {
      get: (target, name) =>
        Reflect.get(target, name) ?? (String(name).startsWith("on") ? () => () => {} : pending),
    }),
  );
  await renderWithLanguage(<Shell onReady={() => {}} />);
  act(() => {
    dispose = bootRenderer();
  });
  const runtimeState = () =>
    useEnduragentStore.getState().onboarding.wizard.credentialRuntimeStatus["intervals-icu"];
  await waitFor(() => expect(runtimeState()).toBe("waiting"));
  const expectOnlyTheInstall = (): void => {
    expect(document.querySelector("[data-shell]")).toHaveAttribute("data-shell", "installing");
    expect(document.body.textContent).toBe("Restarting to install the update");
    expect(screen.getByText("Restarting to install the update")).toHaveFocus();
  };
  expectOnlyTheInstall();

  credentialStatuses.mockResolvedValue([intervals("active")]);
  act(() => settled?.());

  await waitFor(() => expect(runtimeState()).toBe("active"));
  expectOnlyTheInstall();
});
