import { screen } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { READY_ONBOARDING } from "../src/state/onboarding-slice";
import { useEnduragentStore } from "../src/state/store";
import { SettingsSetupPanel } from "../src/ui/onboarding/SettingsSetupPanel";
import { renderWithCatalog } from "./language-harness";
import { CoachSetupHost, resetOnboardingStore } from "./onboarding-harness";

afterEach(resetOnboardingStore);

it("reads setup headings, actions, and accessible labels from the selected catalog", async () => {
  resetOnboardingStore();
  useEnduragentStore.setState((state) => ({
    onboarding: READY_ONBOARDING,
    settings: { ...state.settings, language: { status: "ready", value: "it" } },
  }));
  await renderWithCatalog(<SettingsSetupPanel />, {
    setup: {
      settingsHeading: "Configurazione",
      ai: { title: "Intelligenza del tuo allenatore", trigger: { unset: "Scegli intelligenza" } },
      training: { trigger: { disconnected: "Collega allenamenti" } },
    },
  });
  expect(screen.getByRole("heading", { name: "Configurazione" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Scegli intelligenza" })).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Collega allenamenti" })).toBeInTheDocument();
});

it("reads the Coach Setup card from the selected catalog", async () => {
  resetOnboardingStore();
  useEnduragentStore.setState((state) => ({
    onboarding: {
      ...READY_ONBOARDING,
      readiness: { provider: false, trainingData: false },
    },
    settings: { ...state.settings, language: { status: "ready", value: "it" } },
  }));
  await renderWithCatalog(<CoachSetupHost />, {
    setup: {
      coach: {
        title: "Collega un'intelligenza per ricevere risposte",
        ai: { title: "Intelligenza dell'allenatore", choose: "Scegli intelligenza" },
        training: { title: "Dati di allenamento" },
      },
    },
  });
  expect(
    screen.getByRole("heading", { name: "Collega un'intelligenza per ricevere risposte" }),
  ).toBeInTheDocument();
  expect(screen.getByText("Intelligenza dell'allenatore")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Scegli intelligenza" })).toBeInTheDocument();
  expect(screen.getByText("Dati di allenamento")).toBeInTheDocument();
});
