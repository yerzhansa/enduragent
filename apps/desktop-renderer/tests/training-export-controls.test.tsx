import { screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { useEnduragentStore } from "../src/state/store";
import { IDLE_TRAINING_EXPORT } from "../src/training-export/controller";
import { WorkoutArchiveExportControl } from "../src/ui/calendar/TrainingExportControls";
import { renderLocalized, renderWithCatalog } from "./language-harness";

const initialSettings = useEnduragentStore.getState().settings;

function bindExport() {
  const exportWorkoutArchive = vi.fn(async () => undefined);
  useEnduragentStore.setState({
    trainingExportActions: {
      exportActivity: vi.fn(async () => undefined),
      exportWorkoutArchive,
    },
  });
  return exportWorkoutArchive;
}

beforeEach(() => {
  useEnduragentStore.setState({
    trainingExport: IDLE_TRAINING_EXPORT,
    trainingExportActions: null,
  });
});

afterEach(() => {
  useEnduragentStore.setState({
    settings: initialSettings,
    trainingExport: IDLE_TRAINING_EXPORT,
    trainingExportActions: null,
  });
});

describe("workout archive export control", () => {
  it("offers every workout format and exports the given date range in the chosen format", async () => {
    const user = userEvent.setup();
    const exportWorkoutArchive = bindExport();
    renderLocalized(<WorkoutArchiveExportControl oldest="1998-07-11" newest="1998-07-17" />);

    expect(
      screen.getByText(
        "Save the visible planned workouts as a ZIP. Exporting does not change your plan.",
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("combobox", { name: "Workout format" }));
    expect((await screen.findAllByRole("option")).map((option) => option.textContent)).toEqual([
      "ZWO",
      "MRC",
      "ERG",
      "FIT",
    ]);
    await user.click(screen.getByRole("option", { name: "FIT" }));
    await user.click(screen.getByRole("button", { name: "Export workouts" }));

    expect(exportWorkoutArchive).toHaveBeenCalledExactlyOnceWith({
      oldest: "1998-07-11",
      newest: "1998-07-17",
      format: "fit",
    });
  });

  it("disables the export controls and reports status while a workout archive runs", () => {
    bindExport();
    useEnduragentStore.setState({
      trainingExport: { status: "running", target: "workout-archive" },
    });
    renderLocalized(<WorkoutArchiveExportControl oldest="1998-07-17" newest="1998-07-17" />);

    expect(screen.getByRole("combobox", { name: "Workout format" })).toBeDisabled();
    const exportButton = screen.getByRole("button", { name: "Export workouts" });
    expect(exportButton).toBeDisabled();
    expect(exportButton).toHaveAttribute("aria-busy", "true");
    expect(screen.getByRole("status")).toHaveTextContent("Choose where to save the file.");
  });

  it("shows the workout-archive outcome in its status region", () => {
    bindExport();
    useEnduragentStore.setState({
      trainingExport: { status: "cancelled", target: "workout-archive" },
    });
    renderLocalized(<WorkoutArchiveExportControl oldest="1998-07-17" newest="1998-07-17" />);

    expect(screen.getByRole("status")).toHaveTextContent("Export cancelled. No file was changed.");
  });

  it("uses the prototype label weight for workout archive export", () => {
    renderLocalized(<WorkoutArchiveExportControl oldest="1998-07-06" newest="1998-07-12" />);

    expect(screen.getByText("Workout format")).toHaveClass("font-medium");
  });

  it("reads workout export controls from the supplied catalog", async () => {
    useEnduragentStore.setState((state) => ({
      settings: {
        ...state.settings,
        language: { ...state.settings.language, status: "ready", value: "it" },
      },
    }));
    await renderWithCatalog(
      <WorkoutArchiveExportControl oldest="1998-07-06" newest="1998-07-12" />,
      {
        training: {
          export: { formatLabel: "Formato allenamento", saveWorkouts: "Esporta allenamenti" },
        },
      },
    );
    expect(screen.getByRole("combobox", { name: "Formato allenamento" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Esporta allenamenti" })).toBeInTheDocument();
  });
});
