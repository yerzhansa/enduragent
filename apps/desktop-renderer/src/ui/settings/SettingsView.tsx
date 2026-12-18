import { usePhrasebook } from "@enduragent/i18n/react";
import { useEffect, useRef, type ReactElement } from "react";
import { settingsMutationActive } from "../../state/settings-slice";
import { useEnduragentStore } from "../../state/store";
import { Page } from "../Page";
import { SettingsSetupPanel } from "../onboarding/SettingsSetupPanel";
import { ApplicationSection } from "./ApplicationSection";
import { CalendarSection } from "./CalendarSection";
import { CoachSection } from "./CoachSection";
import { ConversationSection } from "./ConversationSection";
import { PreferencesSection } from "./PreferencesSection";
import { PrivacySection } from "./PrivacySection";
import { takeTrainingRestrictionFocusRequest } from "./restriction-focus";
import { SpendSection } from "./SpendSection";
import { TelegramSection } from "./TelegramSection";
import { TrainingRestrictionCard } from "./TrainingRestrictionCard";
import { followFocus } from "../focus-landing";

export function SettingsView(): ReactElement {
  const { say } = usePhrasebook();
  const ports = useEnduragentStore((store) => store.settingsPorts);
  const busy = useEnduragentStore((store) => settingsMutationActive(store.settings));
  const closeSettingsPanes = useEnduragentStore((store) => store.closeSettingsPanes);
  const restrictionCard = useRef<HTMLDivElement>(null);
  const title = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (takeTrainingRestrictionFocusRequest()) {
      followFocus(restrictionCard.current ?? title.current);
    }
  }, []);

  useEffect(() => {
    if (ports === null) return;
    ports.panes.activate();
    return () => {
      closeSettingsPanes();
    };
  }, [closeSettingsPanes, ports]);

  return (
    <Page
      title={say("settings.title")}
      titleRef={title}
      subtitle={busy ? say("settings.saving") : undefined}
      busy={busy}
    >
      <SettingsSetupPanel />
      <TelegramSection />
      <CoachSection />
      <TrainingRestrictionCard restrictionCard={restrictionCard} />
      <CalendarSection />
      <ConversationSection />
      <SpendSection />
      <PreferencesSection />
      <PrivacySection />
      <ApplicationSection />
    </Page>
  );
}
