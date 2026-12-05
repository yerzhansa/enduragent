import { normalizeLocaleHint } from "@enduragent/i18n";
import { usePhrasebook } from "@enduragent/i18n/react";
import { Suspense, useEffect, useState, type ReactElement } from "react";
import { setupDisposition } from "../state/onboarding-slice";
import { useEnduragentStore } from "../state/store";
import { ChatView } from "../ui/chat/ChatView";
import { clearTrainingRestrictionFocusRequest } from "../ui/settings/restriction-focus";
import { Sidebar } from "../ui/sidebar/Sidebar";
import { SetupGate } from "./SetupGate";
import { REACT_CHAT_REGION, VIEWS } from "./views";
import { languageRequired } from "../language";
import { LanguageGate } from "../ui/onboarding/LanguageGate";
import { UsageNoticeCard } from "../ui/usage/UsageNoticeCard";

export function Shell(props: { readonly onReady: () => void }): ReactElement {
  const { say, tag } = usePhrasebook();
  const activeView = useEnduragentStore((state) => state.activeView);
  const disposition = useEnduragentStore(setupDisposition);
  const [languageSaveRequested, setLanguageSaveRequested] = useState(false);
  const languageSaveFailed = useEnduragentStore(
    (state) =>
      languageSaveRequested &&
      setupDisposition(state) === "required" &&
      state.settings.language.status === "unavailable" &&
      state.settings.language.value === null,
  );
  const needsLanguage = useEnduragentStore(languageRequired) || languageSaveFailed;
  const languageCheckPending = useEnduragentStore(
    (state) =>
      setupDisposition(state) === "required" &&
      state.settings.language.status === "loading" &&
      state.settings.language.value === null &&
      normalizeLocaleHint(navigator.languages) === undefined,
  );
  const effectiveDisposition = languageCheckPending ? "unknown" : disposition;
  const onboardingStartupSettled = useEnduragentStore((state) => state.onboardingStartupSettled);
  const onReady = props.onReady;
  const onboardingState = onboardingStartupSettled ? "settled" : "pending";

  useEffect(() => {
    onReady();
  }, [onReady]);

  useEffect(() => {
    if (activeView !== "settings") clearTrainingRestrictionFocusRequest();
  }, [activeView]);

  return (
    <div
      className={`fixed inset-0 grid bg-bg font-sans text-sm text-ink ${
        effectiveDisposition === "satisfied"
          ? "grid-cols-[260px_minmax(0,1fr)] max-[1100px]:grid-cols-[208px_minmax(0,1fr)] max-[860px]:grid-cols-[184px_minmax(0,1fr)]"
          : "grid-cols-[minmax(0,1fr)]"
      }`}
      data-view={activeView}
      data-onboarding={onboardingState}
      data-shell={
        needsLanguage
          ? "language"
          : effectiveDisposition === "unknown"
            ? "unknown"
            : effectiveDisposition === "required"
              ? "gate"
              : "app"
      }
    >
      {effectiveDisposition === "unknown" ? (
        <div
          className="col-span-full flex items-center justify-center text-sm text-ink-2"
          role="status"
          aria-live="polite"
          aria-busy="true"
          lang={tag}
        >
          {say("shell.checkingSetup")}
        </div>
      ) : effectiveDisposition === "required" ? (
        needsLanguage ? (
          <LanguageGate
            saveFailed={languageSaveFailed}
            onSave={() => setLanguageSaveRequested(true)}
          />
        ) : (
          <SetupGate />
        )
      ) : (
        <>
          <Sidebar />
          <div className="flex min-h-0 min-w-0 flex-col">
            <div className="flex min-h-0 min-w-0 flex-1 flex-col">
              <div className={activeView === "chat" ? "flex min-h-0 min-w-0 flex-1" : "hidden"}>
                <ChatView />
              </div>
              {VIEWS.filter(
                (view) => view.id === activeView && view.page !== REACT_CHAT_REGION,
              ).map((view) => {
                const Page = view.page as Exclude<typeof view.page, typeof REACT_CHAT_REGION>;
                return (
                  <Suspense
                    key={view.id}
                    fallback={<p className="px-8 py-7 text-ink-3">{say(view.loading)}</p>}
                  >
                    <Page />
                  </Suspense>
                );
              })}
            </div>
            {activeView === "chat" ? null : <UsageNoticeCard placement="page" />}
          </div>
        </>
      )}
    </div>
  );
}
