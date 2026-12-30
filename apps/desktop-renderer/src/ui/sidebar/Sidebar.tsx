import { usePhrasebook } from "@enduragent/i18n/react";
import { MessageSquareWarning } from "lucide-react";
import { useRef, type ReactElement } from "react";
import { Button } from "@enduragent/ui";
import { cn } from "@enduragent/ui";
import { VIEWS } from "../../app/views";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { FeedbackDialog } from "../feedback/FeedbackDialog";
import { FEEDBACK_BUTTON } from "./copy";
import { SyncChip } from "./SyncChip";
import { UpdateAvailableButton } from "./UpdateAvailableButton";

export function Sidebar(): ReactElement {
  const { say } = usePhrasebook();
  const activeView = useEnduragentStore((state) => state.activeView);
  const setActiveView = useEnduragentStore((state) => state.setActiveView);
  const settingsBusy = useEnduragentStore((state) => settingsMutationActive(state.settings));
  const activePage = useRef<HTMLButtonElement>(null);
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
              data-usage="sidebar.view.open"
              key={view.id}
              ref={active ? activePage : undefined}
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
      <div className="mt-auto flex flex-col p-inset" data-feedback-entry="">
        <FeedbackDialog
          trigger={
            <Button
              data-usage="feedback.form.open"
              variant="ghost"
              className="w-full justify-start gap-2 px-row text-ink-2 hover:text-ink aria-expanded:bg-transparent aria-expanded:text-ink-2"
            >
              <MessageSquareWarning
                className="text-ink-3 group-hover/button:text-ink-2"
                size={16}
                aria-hidden="true"
              />
              {say(FEEDBACK_BUTTON)}
            </Button>
          }
        />
      </div>
      <div className="grid gap-0.5 border-t border-line p-inset">
        <UpdateAvailableButton locked={navigationLocked} activePage={activePage} />
        <SyncChip />
      </div>
    </aside>
  );
}
