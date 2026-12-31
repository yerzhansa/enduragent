import { usePhrasebook } from "@enduragent/i18n/react";
import { Suspense, useEffect, useLayoutEffect, useRef, type ReactElement } from "react";
import { useEnduragentStore } from "../state/store";
import { ChatView } from "../ui/coach-chat/ChatView";
import { moveFocus } from "../ui/focus-landing";
import { clearTrainingRestrictionFocusRequest } from "../ui/settings/restriction-focus";
import { Sidebar } from "../ui/sidebar/Sidebar";
import { REACT_CHAT_REGION, VIEWS } from "./views";
import { languageCheckPending, languageRequired, languageSaveFailed } from "../language";
import { LanguageGate } from "../ui/onboarding/LanguageGate";
import { rendererPlatformProjection } from "../platform-copy";
import { storeInstallCall } from "../update/controller";
import { InstallWindow } from "./InstallWindow";

export function ViewLoading(props: { readonly text: string }): ReactElement {
  const line = useRef<HTMLParagraphElement>(null);
  useLayoutEffect(() => moveFocus(line.current), []);
  return (
    <p ref={line} tabIndex={-1} className="px-8 py-7 text-ink-2 focus:outline-none">
      {props.text}
    </p>
  );
}

export function Shell(props: { readonly onReady: () => void }): ReactElement {
  const { say, tag } = usePhrasebook();
  const activeView = useEnduragentStore((state) => state.activeView);
  const saveFailed = useEnduragentStore(languageSaveFailed);
  const needsLanguage = useEnduragentStore(languageRequired);
  const languagePending = useEnduragentStore(languageCheckPending);
  const onboardingStartupSettled = useEnduragentStore((state) => state.onboardingStartupSettled);
  const installCall = useEnduragentStore((state) => storeInstallCall(state.settings.update.state));
  const opening = useEnduragentStore(
    (state) =>
      state.settings.update.pendingAction === "hydrating" &&
      rendererPlatformProjection().platform === "win32",
  );
  const onReady = props.onReady;
  const onboardingState = onboardingStartupSettled ? "settled" : "pending";
  const page = needsLanguage ? "language" : languagePending ? "unknown" : "app";
  const shell = installCall !== null ? "installing" : opening ? "opening" : page;

  useEffect(() => {
    onReady();
  }, [onReady]);

  useEffect(() => {
    if (activeView !== "settings") clearTrainingRestrictionFocusRequest();
  }, [activeView]);

  return (
    <div
      className={`fixed inset-0 grid bg-bg font-sans text-sm text-ink ${
        shell === "app"
          ? "grid-cols-[260px_minmax(0,1fr)] max-[1100px]:grid-cols-[208px_minmax(0,1fr)] max-[860px]:grid-cols-[184px_minmax(0,1fr)]"
          : "grid-cols-[minmax(0,1fr)]"
      }`}
      data-view={activeView}
      data-onboarding={onboardingState}
      data-shell={shell}
    >
      {installCall !== null ? (
        <InstallWindow installCall={installCall} />
      ) : shell === "opening" ? null : shell === "unknown" ? (
        <div
          className="col-span-full flex items-center justify-center text-sm text-ink-2"
          role="status"
          aria-live="polite"
          aria-busy="true"
          lang={tag}
        >
          {say("shell.checkingSetup")}
        </div>
      ) : shell === "language" ? (
        <LanguageGate saveFailed={saveFailed} />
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
                  <Suspense key={view.id} fallback={<ViewLoading text={say(view.loading)} />}>
                    <Page />
                  </Suspense>
                );
              })}
            </div>
          </div>
        </>
      )}
    </div>
  );
}
