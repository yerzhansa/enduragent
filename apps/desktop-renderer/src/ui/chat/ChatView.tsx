import { chatFeedbackMessage } from "./copy";
import { usePhrasebook } from "@enduragent/i18n/react";
import { PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactElement,
} from "react";
import { CHAT_AUTO_LOAD_EARLIER_THRESHOLD, chatScrollAnchor } from "../../state/chat-stream";
import {
  planChangeOpenForActivePlan,
  planChangePendingCheck,
  planChangePendingInLibrary,
  type ChatMessageView,
  type ChatQueuedView,
} from "../../state/chat-slice";
import { useEnduragentStore } from "../../state/store";
import { Button, cn } from "@enduragent/ui";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
  DialogTrigger,
} from "@enduragent/ui";
import { Composer, type ComposerHandle } from "./Composer";
import { AttachmentPanel } from "./AttachmentPanel";
import { ConversationTimeline } from "./ConversationTimeline";
import { FreeModelNotice, KeyNotice, Notice } from "./Notice";
import { QueuedMessages } from "./QueuedMessages";
import { SpendNotice } from "./SpendNotice";
import { TrainingContextPanel } from "./TrainingContextPanel";
import { PlanChangeNotice } from "./PlanChangeCards";
import {
  PlanCreationActivateDialog,
  PlanCreationDiscardDialog,
  PlanCreationHeaderActions,
  PlanCreationSubtitle,
} from "./plan-creation/chrome";
import {
  compensateScrollTop,
  destinationScrollTop,
  pendingNavigations,
  sourceActionIsAbove,
  type PendingNavigation,
} from "./conversation-timeline";
import { FloatingPillButton } from "../kit-next/timeline";
import { TimelineSearchMarksContext } from "./search-marks";
import {
  CoachFindBar,
  TimelineNavigationActions,
  useTimelineNavigation,
} from "./TimelineNavigation";

const COMPACT_CHAT_WIDTH = 900;

type PlanChangeDraftState =
  | { readonly kind: "none" }
  | { readonly kind: "clean"; readonly earlierDraft: string | null; readonly revision: number };

function pendingElement(
  conversation: HTMLElement,
  part: "card" | "heading" | "source",
  key: PendingNavigation["key"],
): HTMLElement | null {
  return conversation.querySelector<HTMLElement>(`[data-pending-navigation-${part}="${key}"]`);
}

function sameKeys(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((key, index) => key === right[index]);
}

export function sentAthleteMessageKeys(
  messages: readonly ChatMessageView[],
  queued: readonly ChatQueuedView[],
): string {
  return [
    ...messages.flatMap((message) =>
      message.role === "athlete" && !message.historical ? [`message:${message.id}`] : [],
    ),
    ...queued.map((item) => `queued:${item.id}`),
  ].join("\n");
}

export function usePlanChangeNoticeVisible(notice: string | null, sentKeys: string): boolean {
  const [shown, setShown] = useState({ notice, sentKeys: new Set(sentKeys.split("\n")) });
  if (shown.notice !== notice) {
    setShown({ notice, sentKeys: new Set(sentKeys.split("\n")) });
    return notice !== null;
  }
  return notice !== null && sentKeys.split("\n").every((key) => shown.sentKeys.has(key));
}

function FollowLatest(): null {
  const surface = useEnduragentStore((state) => state.chat);
  const appliedRevision = useRef(0);
  const appliedAthleteMessages = useRef<ReadonlySet<string>>(new Set());

  useLayoutEffect(() => {
    const hydrationChanged = surface.hydrationRevision !== appliedRevision.current;
    appliedRevision.current = surface.hydrationRevision;
    const athleteMessages = new Set(
      surface.messages
        .filter((message) => message.role === "athlete" && !message.historical)
        .map((message) => message.id),
    );
    const athleteSent = [...athleteMessages].some((id) => !appliedAthleteMessages.current.has(id));
    appliedAthleteMessages.current = athleteMessages;
    chatScrollAnchor.apply({
      hydrationChanged,
      hydrationChange: surface.hydrationChange,
      athleteSent,
    });
  });

  return null;
}

export function ChatView(): ReactElement {
  const { say } = usePhrasebook();
  const surface = useRef<HTMLElement>(null);
  const pinnedRow = useRef<HTMLDivElement>(null);
  const conversation = useRef<HTMLElement>(null);
  const composer = useRef<ComposerHandle>(null);
  const composerDraft = useRef("");
  const [planChangeDraft, setPlanChangeDraftState] = useState<PlanChangeDraftState>({
    kind: "none",
  });
  const planChangeDraftRef = useRef<PlanChangeDraftState>(planChangeDraft);
  const draftSetAsideRef = useRef(false);
  const planChangeDraftRevision = useRef(0);
  const setPlanChangeDraft = useCallback((next: PlanChangeDraftState): void => {
    planChangeDraftRef.current = next;
    draftSetAsideRef.current = next.kind === "clean" && next.earlierDraft !== null;
    setPlanChangeDraftState(next);
  }, []);
  const [contextOpen, setContextOpen] = useState(true);
  const [contextDrawerOpen, setContextDrawerOpen] = useState(false);
  const [compact, setCompact] = useState(false);
  const [decisionCustomOpen, setDecisionCustomOpen] = useState(false);
  const [planChangeEditorOpen, setPlanChangeEditorOpen] = useState(false);
  const [prefillReveal, setPrefillReveal] = useState(0);
  const revealedPrefill = useRef(0);
  const [visiblePendingKeys, setVisiblePendingKeys] = useState<readonly string[]>([]);
  const [farFromLatest, setFarFromLatest] = useState(false);
  const [navigatingKey, setNavigatingKey] = useState<PendingNavigation["key"] | null>(null);
  const activeView = useEnduragentStore((state) => state.activeView);
  const status = useEnduragentStore((state) => state.chat.status);
  const announcement = useEnduragentStore((state) => state.chat.announcement);
  const announcementMessage = announcement === null ? null : chatFeedbackMessage(announcement);
  const announcementText =
    announcementMessage === null ? (announcement ?? "") : say(announcementMessage);
  const composerStatus = useEnduragentStore((state) => state.chat.composerStatus);
  const composerStatusMessage =
    composerStatus === null ? null : chatFeedbackMessage(composerStatus);
  const hydrationStatus = useEnduragentStore((state) => state.chat.hydrationStatus);
  const hasEarlier = useEnduragentStore((state) => state.chat.hydrationHasEarlier);
  const hasLater = useEnduragentStore((state) => state.chat.hydrationHasLater);
  const navigation = useTimelineNavigation(conversation);
  const hydrationRevision = useEnduragentStore((state) => state.chat.hydrationRevision);
  const workBlocked = useEnduragentStore((state) => state.chat.workBlocked);
  const planCreationFocusRequest = useEnduragentStore(
    (state) => state.chat.planCreationFocusRequest,
  );
  const actions = useEnduragentStore((state) => state.chatActions);
  const prefill = useEnduragentStore((state) => state.composerPrefill);
  const clearPrefill = useEnduragentStore((state) => state.clearComposerPrefill);
  const planCreation = useEnduragentStore((state) => state.chat.planCreation);
  const sentMessageKeys = useEnduragentStore((state) =>
    sentAthleteMessageKeys(state.chat.messages, state.chat.queued),
  );
  const decision = useEnduragentStore((state) => state.chat.decision);
  const planLibrary = useEnduragentStore((state) => state.planLibrary.value);
  const planChangeOpen = useEnduragentStore((state) => state.planChange.open);
  const planChangeTextRouting = useEnduragentStore((state) => state.planChange.textRouting);
  const planChangePlanId = useEnduragentStore((state) => state.planChange.planId);
  const planChangeNotice = useEnduragentStore((state) => state.planChange.notice);
  const planChangeFocusRequest = useEnduragentStore((state) => state.planChange.focusRequest);
  const planChangeBusy = useEnduragentStore((state) => state.planChange.busy);
  const planChangeCheckPending = useEnduragentStore(
    (state) => planChangePendingCheck(state.planChange, state.planLibrary.value) !== null,
  );
  const spendWarning = useEnduragentStore((state) => state.settings.spend.warning);
  const calendar = useEnduragentStore((state) => state.calendarActions);
  const changeSurfaceVisible = useEnduragentStore(
    (state) =>
      state.planLibrary.value?.active != null &&
      (planChangeOpenForActivePlan(state.planChange, state.planLibrary.value) ||
        planChangePendingInLibrary(state.planLibrary.value)),
  );
  const applyComposerDraft = useCallback(
    (next: string, persist: boolean): void => {
      composerDraft.current = next;
      composer.current?.replace(next);
      if (persist) actions?.saveAttachmentDraftText(next);
    },
    [actions],
  );
  const restorePlanChangeDraft = useCallback((): void => {
    const current = planChangeDraftRef.current;
    if (current.kind !== "clean") return;
    const next = current.earlierDraft ?? "";
    setPlanChangeDraft({ kind: "none" });
    applyComposerDraft(next, true);
  }, [applyComposerDraft, setPlanChangeDraft]);
  const cancelPlanChange = useCallback((): void => {
    if (planChangeBusy) return;
    actions?.closePlanChange();
    restorePlanChangeDraft();
    composer.current?.focus();
  }, [actions, planChangeBusy, restorePlanChangeDraft]);
  const onPlanChangeDraftSubmitted = useCallback(
    (revision: number): string | null => {
      const current = planChangeDraftRef.current;
      if (current.kind !== "clean" || current.revision !== revision) return null;
      setPlanChangeDraft({ kind: "none" });
      return current.earlierDraft;
    },
    [setPlanChangeDraft],
  );
  const activePlanId = planLibrary?.active?.planId ?? null;
  const planChangeRouting =
    planChangeOpen &&
    planChangeTextRouting &&
    (planChangePlanId === null || planChangePlanId === activePlanId);
  const wasPlanChangeRouting = useRef(planChangeRouting);
  useEffect(() => {
    const wasRouting = wasPlanChangeRouting.current;
    wasPlanChangeRouting.current = planChangeRouting;
    if (wasRouting && !planChangeRouting) {
      restorePlanChangeDraft();
    }
  }, [planChangeRouting, restorePlanChangeDraft]);
  useEffect(() => {
    if (prefill === null) return;
    clearPrefill(prefill.revision);
    setPrefillReveal((current) => current + 1);
    const inFlight = composer.current?.sending() ?? null;
    const current = composerDraft.current === inFlight ? "" : composerDraft.current;
    if (prefill.mode === "plan-change") {
      const entering = planChangeDraftRef.current.kind === "none";
      const earlierDraft =
        planChangeDraftRef.current.kind === "clean"
          ? planChangeDraftRef.current.earlierDraft
          : current.trim().length > 0
            ? current
            : null;
      const revision = planChangeDraftRevision.current + 1;
      planChangeDraftRevision.current = revision;
      setPlanChangeDraft({ kind: "clean", earlierDraft, revision });
      if (entering && earlierDraft !== null) actions?.saveAttachmentDraftText(earlierDraft);
      applyComposerDraft(prefill.text, earlierDraft === null);
      return;
    }
    const base =
      planChangeDraftRef.current.kind === "clean"
        ? (planChangeDraftRef.current.earlierDraft ?? "")
        : current;
    if (planChangeDraftRef.current.kind === "clean") {
      setPlanChangeDraft({ kind: "none" });
    }
    if (base.trimEnd().endsWith(prefill.text)) {
      if (base !== current) applyComposerDraft(base, true);
      return;
    }
    const next = base.trim().length === 0 ? prefill.text : `${base}\n\n${prefill.text}`;
    applyComposerDraft(next, true);
  }, [prefill, clearPrefill, actions, applyComposerDraft, setPlanChangeDraft]);
  useEffect(() => {
    if (activeView !== "chat" || revealedPrefill.current === prefillReveal) return;
    revealedPrefill.current = prefillReveal;
    const target = conversation.current;
    if (target !== null) target.scrollTop = target.scrollHeight;
    composer.current?.revealEnd();
  }, [activeView, prefillReveal]);
  const mountedView = useRef(activeView);
  const previousConversationTop = useRef<number | null>(null);
  const pending = useMemo(
    () =>
      pendingNavigations({
        planCreation:
          planCreation === null
            ? null
            : { creationId: planCreation.creationId, hasDraft: planCreation.draft !== null },
        planChanges: planLibrary?.changes ?? [],
        decision,
      }),
    [decision, planCreation, planLibrary?.changes],
  );
  const visiblePending = pending.filter(
    (item) => visiblePendingKeys.includes(item.key) && item.key !== navigatingKey,
  );
  const hasPendingPlanChange = planChangePendingInLibrary(planLibrary);
  const planChangesPaused = planLibrary?.changesPaused != null;
  const planChangeNoticeVisible = usePlanChangeNoticeVisible(planChangeNotice, sentMessageKeys);
  const planChangeNoticeShown =
    planLibrary?.active != null && (planChangesPaused || planChangeNoticeVisible);
  const persistentNoticeVisible = spendWarning !== null || planChangeNoticeShown;
  const pinnedVisible = persistentNoticeVisible || visiblePending.length > 0;

  const updatePendingNavigation = useCallback((): void => {
    const target = conversation.current;
    if (target === null) return;
    const conversationTop = target.getBoundingClientRect().top;
    const next = pending
      .filter((item) => {
        if (item.key === navigatingKey) return false;
        const source = pendingElement(target, "source", item.key);
        const sourceRect = source?.getBoundingClientRect();
        return (
          source !== null &&
          sourceRect !== undefined &&
          !(
            source.getClientRects().length === 0 &&
            sourceRect.top === 0 &&
            sourceRect.bottom === 0
          ) &&
          sourceActionIsAbove(sourceRect.bottom, conversationTop)
        );
      })
      .map((item) => item.key);
    setVisiblePendingKeys((current) => (sameKeys(current, next) ? current : next));
  }, [navigatingKey, pending]);

  useLayoutEffect(() => {
    chatScrollAnchor.attach(conversation.current);
    return () => {
      chatScrollAnchor.attach(null);
    };
  }, []);

  useLayoutEffect(() => {
    if (activeView !== "chat") return;
    const target = conversation.current;
    if (target === null) return;
    const nextTop = target.getBoundingClientRect().top;
    const previousTop = previousConversationTop.current;
    if (previousTop !== null && previousTop !== nextTop) {
      target.scrollTop = compensateScrollTop(target.scrollTop, previousTop, nextTop);
    }
    previousConversationTop.current = nextTop;
  });

  useLayoutEffect(() => {
    updatePendingNavigation();
  }, [updatePendingNavigation]);

  useEffect(() => {
    const target = pinnedRow.current;
    if (target === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(() => {
      updatePendingNavigation();
    });
    observer.observe(target);
    return () => {
      observer.disconnect();
    };
  }, [updatePendingNavigation]);

  useLayoutEffect(() => {
    if (navigatingKey === null) return;
    const target = conversation.current;
    const card = target === null ? null : pendingElement(target, "card", navigatingKey);
    const heading = target === null ? null : pendingElement(target, "heading", navigatingKey);
    if (target !== null && card !== null && heading !== null) {
      heading.focus({ preventScroll: true });
      target.scrollTop = destinationScrollTop({
        scrollTop: target.scrollTop,
        cardTop: card.getBoundingClientRect().top,
        conversationTop: target.getBoundingClientRect().top,
      });
    }
    setNavigatingKey(null);
  }, [navigatingKey]);

  useEffect(() => {
    const host = surface.current;
    if (host === null || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width;
      if (width === undefined) return;
      const nextCompact = width <= COMPACT_CHAT_WIDTH;
      setCompact(nextCompact);
      if (!nextCompact) setContextDrawerOpen(false);
    });
    observer.observe(host);
    return () => {
      observer.disconnect();
    };
  }, []);

  useLayoutEffect(() => {
    if (activeView !== "chat") return;
    chatScrollAnchor.reanchor();
  }, [activeView]);

  useEffect(() => {
    if (mountedView.current === "chat") composer.current?.focus();
  }, []);

  useEffect(() => {
    if (planCreationFocusRequest?.target !== "start") return;
    queueMicrotask(() => composer.current?.focus());
  }, [planCreationFocusRequest?.revision, planCreationFocusRequest?.target]);

  useEffect(() => {
    if (
      activeView !== "chat" ||
      planChangeFocusRequest?.target !== "change" ||
      planChangeBusy ||
      hasPendingPlanChange ||
      planChangeCheckPending
    ) {
      return;
    }
    queueMicrotask(() => {
      if (planChangesPaused) document.getElementById("plan-changes-notice")?.focus();
      else composer.current?.focus();
    });
  }, [
    activeView,
    hasPendingPlanChange,
    planChangeBusy,
    planChangeFocusRequest?.revision,
    planChangeFocusRequest?.target,
    planChangeCheckPending,
    planChangesPaused,
  ]);

  useEffect(() => {
    const target = conversation.current;
    if (target === null) return;
    const onScroll = (): void => {
      updatePendingNavigation();
      if (target.offsetParent === null) return;
      setFarFromLatest(
        target.scrollHeight - target.scrollTop - target.clientHeight > target.clientHeight,
      );
      const loadable =
        hydrationStatus !== "loading" && hydrationStatus !== "failed" && !workBlocked;
      if (target.scrollTop <= CHAT_AUTO_LOAD_EARLIER_THRESHOLD && hasEarlier && loadable) {
        actions?.loadEarlier();
      }
      const below = target.scrollHeight - target.scrollTop - target.clientHeight;
      if (below <= CHAT_AUTO_LOAD_EARLIER_THRESHOLD && hasLater && loadable) actions?.loadLater();
    };
    target.addEventListener("scroll", onScroll);
    return () => {
      target.removeEventListener("scroll", onScroll);
    };
  }, [actions, hasEarlier, hasLater, hydrationStatus, updatePendingNavigation, workBlocked]);

  useEffect(() => {
    const target = conversation.current;
    if (
      target === null ||
      target.offsetParent === null ||
      !hasEarlier ||
      hydrationStatus !== "ready" ||
      workBlocked ||
      target.scrollHeight > target.clientHeight + CHAT_AUTO_LOAD_EARLIER_THRESHOLD
    ) {
      return;
    }
    actions?.loadEarlier();
  }, [actions, activeView, hasEarlier, hydrationRevision, hydrationStatus, workBlocked]);

  const jumpToLatest = (): void => {
    const target = conversation.current;
    if (hasLater) actions?.loadTimelineWindow({ kind: "latest" });
    if (target === null) return;
    target.scrollTop = target.scrollHeight;
    setFarFromLatest(false);
  };

  const hasSetAsideDraft =
    planChangeDraft.kind === "clean" && planChangeDraft.earlierDraft !== null;
  const inlineEditorOpen = decisionCustomOpen || planChangeEditorOpen;
  const composerLockedPlaceholder = inlineEditorOpen
    ? say("chat.composer.finishAnswer")
    : undefined;
  const planChangeBarVisible =
    !inlineEditorOpen &&
    (hasSetAsideDraft || (planChangeRouting && !planChangeCheckPending && !hasPendingPlanChange));
  const contextExpanded = compact ? contextDrawerOpen : contextOpen;
  const toggleContext = (): void => {
    if (compact) setContextDrawerOpen(true);
    else setContextOpen((open) => !open);
  };
  const setCustomDecisionOpen = useCallback((open: boolean): void => {
    setDecisionCustomOpen(open);
  }, []);
  const subtitleId = useId();

  return (
    <section
      ref={surface}
      className="chat-surface grid min-h-0 min-w-0 flex-1 grid-rows-[52px_auto_minmax(0,1fr)] bg-bg"
      aria-label={say("chat.view.title")}
      aria-describedby={planCreation === null ? undefined : subtitleId}
    >
      <header
        className="flex min-w-0 items-center justify-between gap-4 border-b border-line px-[calc(var(--inset)*3)] max-md:px-[calc(var(--inset)*2)]"
        data-page-header=""
      >
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <h1 className="m-0 shrink-0 whitespace-nowrap text-sm font-semibold">
            {say("chat.view.title")}
          </h1>
          <PlanCreationSubtitle id={subtitleId} />
        </div>
        <div
          className="flex shrink-0 flex-nowrap items-center gap-2 whitespace-nowrap"
          data-page-header-actions=""
        >
          <PlanCreationHeaderActions />
          {planLibrary?.active == null ? null : (
            <Button
              type="button"
              variant="ghost"
              size="xs"
              onClick={() => calendar?.openThisWeek()}
            >
              {say("chat.planChange.openPlan")}
            </Button>
          )}
          <TimelineNavigationActions navigation={navigation} />
          {compact ? (
            <Dialog open={contextDrawerOpen} onOpenChange={setContextDrawerOpen}>
              <DialogTrigger
                render={
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    aria-label={
                      contextExpanded ? say("chat.view.hideContext") : say("chat.view.showContext")
                    }
                  />
                }
              >
                <PanelRightOpen />
              </DialogTrigger>
              <DialogContent className="top-0 right-0 left-auto h-full max-h-none w-[min(320px,calc(100%-32px))] max-w-none translate-x-0 translate-y-0 grid-rows-[1fr] overflow-auto [scrollbar-width:none] rounded-none rounded-l-card border-y-0 border-r-0 bg-surface-2 p-0">
                <DialogTitle className="sr-only">{say("chat.view.contextTitle")}</DialogTitle>
                <DialogDescription className="sr-only">
                  {say("chat.view.contextDetail")}
                </DialogDescription>
                <TrainingContextPanel className="h-full border-l-0 pt-12" />
              </DialogContent>
            </Dialog>
          ) : (
            <Button
              type="button"
              variant="ghost"
              size="icon"
              aria-label={
                contextExpanded ? say("chat.view.hideContext") : say("chat.view.showContext")
              }
              aria-expanded={contextExpanded}
              onClick={toggleContext}
            >
              {contextExpanded ? <PanelRightClose /> : <PanelRightOpen />}
            </Button>
          )}
        </div>
      </header>
      <CoachFindBar navigation={navigation} />
      <div
        className={`chat-layout row-start-3 grid min-h-0 min-w-0 ${contextOpen && !compact ? "grid-cols-[minmax(0,1fr)_252px]" : "grid-cols-[minmax(0,1fr)]"}`}
      >
        <div className="chat-reading-column grid min-h-0 min-w-0 grid-rows-[auto_minmax(0,1fr)_auto] px-6 max-md:px-4">
          <div
            ref={pinnedRow}
            className="chat-pinned-row mx-auto grid w-full max-w-[720px] gap-inset py-inset"
            hidden={!pinnedVisible}
          >
            {spendWarning === null ? null : <SpendNotice />}
            {planChangeNoticeShown ? <PlanChangeNotice /> : null}
            {visiblePending.map((item) => {
              const description =
                item.kind === "plan-creation"
                  ? say("chat.view.pendingDraft")
                  : item.kind === "plan-change"
                    ? say("chat.planChange.reviewNotice")
                    : say("chat.coachDecision.eyebrow");
              const action =
                item.kind === "plan-creation"
                  ? say("chat.view.reviewDraft")
                  : item.kind === "plan-change"
                    ? say("chat.view.reviewChange")
                    : say("chat.view.reviewChoices");
              return (
                <div
                  key={item.key}
                  className="flex items-center justify-between gap-inset rounded-ctl bg-surface-2 p-row"
                  role="status"
                >
                  <span className="text-xs leading-4 text-ink-2">{description}</span>
                  <Button
                    type="button"
                    variant="outline"
                    size="xs"
                    onClick={() => setNavigatingKey(item.key)}
                  >
                    {action}
                  </Button>
                </div>
              );
            })}
          </div>
          <main
            className="conversation relative row-start-2 overflow-auto [scrollbar-width:none] pt-[calc(var(--inset)*4)] pb-3 [overflow-anchor:none] max-md:pt-5.5"
            aria-label={say("chat.view.conversation")}
            data-chat-status={status}
            ref={conversation}
          >
            <div className="thread mx-auto grid w-full max-w-[720px] gap-7">
              <TimelineSearchMarksContext.Provider value={navigation.marks}>
                <ConversationTimeline
                  onDecisionEditorOpenChange={setCustomDecisionOpen}
                  onPlanChangeEditorOpenChange={setPlanChangeEditorOpen}
                />
              </TimelineSearchMarksContext.Provider>
            </div>
          </main>
          <div className="composer-wrap relative z-2 row-start-3 mx-auto grid max-h-full min-h-0 w-full max-w-[720px] grid-rows-[auto_auto_auto] bg-bg pb-3.5">
            <div className="composer-feedback empty:hidden">
              {planCreation === null ? <Notice className="mb-4" /> : null}
              {planCreation === null ? <KeyNotice className="mb-4" /> : null}
              {planCreation === null ? <FreeModelNotice className="mb-4" /> : null}
              <div className="chat-notice-host empty:hidden">
                <p
                  className={cn(
                    "chat-announcement m-0 text-sm text-ink-2",
                    announcementText === "" ? undefined : "px-3.5 pb-inset",
                  )}
                  role="status"
                  aria-live="polite"
                >
                  {announcementText}
                </p>
                {composerStatus === null ? null : (
                  <p
                    className="composer-send-hold m-0 text-sm text-ink-2 not-empty:px-3.5 not-empty:pb-inset"
                    role="status"
                    aria-live="polite"
                  >
                    {composerStatusMessage === null ? composerStatus : say(composerStatusMessage)}
                  </p>
                )}
              </div>
              {planChangeBarVisible ? (
                <div
                  className="flex items-center justify-between gap-inset px-3.5 pb-inset"
                  data-plan-change-composer-bar=""
                >
                  <p className="m-0 text-xs leading-4 text-ink-2" role="status" aria-live="polite">
                    {hasSetAsideDraft
                      ? say("chat.planChange.draftSetAside")
                      : say("chat.planChange.title")}
                  </p>
                  <Button
                    type="button"
                    variant="ghost"
                    size="xs"
                    disabled={planChangeBusy}
                    onClick={cancelPlanChange}
                  >
                    {say("common.cancel")}
                  </Button>
                </div>
              ) : null}
            </div>
            <div className="composer-shell relative grid max-h-full min-h-0 grid-rows-[minmax(0,1fr)_auto] rounded-card border border-line-2 bg-surface shadow-elev-2 transition-[border-color,box-shadow] duration-120 motion-reduce:transition-none focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/20">
              {farFromLatest || hasLater ? (
                <div className="pointer-events-none absolute inset-x-0 bottom-full z-1 flex translate-y-1/2 justify-center">
                  <FloatingPillButton className="pointer-events-auto" onClick={jumpToLatest}>
                    {say("chat.history.jumpToLatest")}
                  </FloatingPillButton>
                </div>
              ) : null}
              <div className="composer-adjacent max-h-[min(40vh,320px)] min-h-0 overflow-y-auto border-b border-line [scrollbar-width:none] overscroll-contain empty:hidden">
                <AttachmentPanel />
                <QueuedMessages />
              </div>
              <Composer
                handle={composer}
                draftMemory={composerDraft}
                draftSetAside={hasSetAsideDraft}
                draftSetAsideRef={draftSetAsideRef}
                planChangeDraftRevision={
                  planChangeDraft.kind === "clean" ? planChangeDraft.revision : null
                }
                onPlanChangeDraftSubmitted={onPlanChangeDraftSubmitted}
                lockedPlaceholder={composerLockedPlaceholder}
              />
            </div>
            <p className="mt-inset mb-0 text-center text-xs text-ink-3 max-md:hidden">
              {changeSurfaceVisible ? say("chat.view.confirmation") : say("chat.view.disclaimer")}
            </p>
          </div>
        </div>
        {contextOpen && !compact ? <TrainingContextPanel /> : null}
      </div>
      <PlanCreationDiscardDialog />
      <PlanCreationActivateDialog />
      <FollowLatest />
    </section>
  );
}
