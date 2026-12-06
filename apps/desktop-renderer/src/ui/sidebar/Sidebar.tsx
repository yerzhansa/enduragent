import { usePhrasebook } from "@enduragent/i18n/react";
import type { ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { cn } from "@enduragent/ui";
import { VIEWS } from "../../app/views";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { SyncChip } from "./SyncChip";
import { UpdateAvailableButton } from "./UpdateAvailableButton";

export function Sidebar(): ReactElement {
  const { say } = usePhrasebook();
  const activeView = useEnduragentStore((state) => state.activeView);
  const setActiveView = useEnduragentStore((state) => state.setActiveView);
  const settingsBusy = useEnduragentStore((state) => settingsMutationActive(state.settings));
  const navigationLocked = activeView === "settings" && settingsBusy;

  return (
    <aside className="flex min-h-0 flex-col border-r border-line bg-rail">
      <div className="px-inset pt-3.5">
        <div className="px-row pb-3.5 text-sm font-semibold tracking-normal">Enduragent</div>
      </div>
      <nav className="flex flex-col gap-0.5 px-inset pt-3" aria-label={say("sidebar.navigation")}>
        {VIEWS.map((view) => {
          const active = view.id === activeView;
          return (
            <Button
              key={view.id}
              type="button"
              variant="ghost"
              size="default"
              className={cn(
                "w-full justify-start gap-2 px-row text-ink-2 hover:text-ink",
                active && "bg-surface font-medium text-ink hover:bg-surface",
              )}
              aria-current={active ? "page" : undefined}
              disabled={navigationLocked && view.id !== activeView}
              onClick={() => setActiveView(view.id)}
            >
              <view.icon
                className="text-ink-3 group-hover/button:text-ink-2"
                size={16}
                aria-hidden="true"
              />
              {say(view.label)}
            </Button>
          );
        })}
      </nav>
      <div className="mt-auto grid gap-0.5 border-t border-line p-inset">
        <UpdateAvailableButton locked={navigationLocked} />
        <SyncChip />
      </div>
    </aside>
  );
}
