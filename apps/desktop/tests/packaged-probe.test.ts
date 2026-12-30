import { afterEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  exit: vi.fn(),
  keychain: vi.fn(async () => {}),
  store: vi.fn(async () => {}),
}));

vi.mock("electron", () => ({ app: { exit: mocks.exit } }));
vi.mock("../src/main/keychain-binding-probe.js", () => ({
  runKeychainBindingProbe: mocks.keychain,
}));
vi.mock("../src/main/windows-store-binding-probe.js", () => ({
  runWindowsStoreBindingProbe: mocks.store,
}));

import { startRequestedPackagedProbe } from "../src/main/packaged-probe.js";

afterEach(() => vi.clearAllMocks());

describe("packaged probes", () => {
  it("runs no probe in a normal start", () => {
    expect(startRequestedPackagedProbe(["Enduragent", "--hidden"])).toBe(false);
    expect(mocks.keychain).not.toHaveBeenCalled();
    expect(mocks.store).not.toHaveBeenCalled();
  });

  it.each([
    ["--desktop-keychain-binding-probe", mocks.keychain, mocks.store],
    ["--desktop-windows-store-binding-probe", mocks.store, mocks.keychain],
  ])("runs only the probe that %s names", (argument, requested, other) => {
    expect(startRequestedPackagedProbe(["Enduragent", argument])).toBe(true);
    expect(requested).toHaveBeenCalledOnce();
    expect(other).not.toHaveBeenCalled();
    expect(mocks.exit).not.toHaveBeenCalled();
  });

  it("exits with an error when the probe fails", async () => {
    mocks.store.mockRejectedValueOnce(new Error("synthetic probe failure"));
    startRequestedPackagedProbe(["Enduragent", "--desktop-windows-store-binding-probe"]);
    await vi.waitFor(() => expect(mocks.exit).toHaveBeenCalledExactlyOnceWith(1));
  });
});
