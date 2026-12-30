import type { SpendCapMode } from "@enduragent/coach-contract";
import type { SpendMeterState, SpendMeterView } from "../../spend-meter/controller";
import type { SpendSettingsPort } from "../settings-slice";

export interface SpendSettingsAdapter {
  readonly view: SpendMeterView;
  readonly port: SpendSettingsPort;
}

export function createSpendSettingsAdapter(input: {
  readonly publish: (next: SpendMeterState) => void;
}): SpendSettingsAdapter {
  let handlers:
    | {
        readonly onChangeCap: (value: string) => void;
        readonly onCommitCap: () => void;
        readonly onRetryCap: () => void;
        readonly onSetMode: (mode: SpendCapMode) => void;
      }
    | undefined;
  let disposed = false;

  return {
    view: {
      bind(next) {
        handlers = next;
      },
      render(state: SpendMeterState) {
        if (disposed) return;
        input.publish(state);
      },
      dispose() {
        disposed = true;
        handlers = undefined;
      },
    },
    port: {
      changeCap(value) {
        handlers?.onChangeCap(value);
      },
      commitCap() {
        handlers?.onCommitCap();
      },
      retryCap() {
        handlers?.onRetryCap();
      },
      setMode(mode) {
        handlers?.onSetMode(mode);
      },
    },
  };
}
