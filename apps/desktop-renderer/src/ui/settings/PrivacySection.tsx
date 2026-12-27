import { usePhrasebook } from "@enduragent/i18n/react";
import type { Message } from "@enduragent/i18n";
import { cn } from "@enduragent/ui";
import { Ban, Send, type LucideIcon } from "lucide-react";
import { useEffect, useRef, type ReactElement } from "react";
import { freeCoachOffered } from "../../state/free-coach-slice";
import { useEnduragentStore } from "../../state/store";
import { recordUsage } from "../../usage-events/record";
import { SettingSwitch } from "../calendar/SettingSwitch";
import { PrivacyAccountRow } from "../free-coach/PrivacyAccountRow";
import {
  PRIVACY_COPY,
  privacyNeverItems,
  privacySentItems,
  privacyUsageManaged,
  privacyUsageManagedNoCheckIn,
  privacyUsageOffNoCheckIn,
  USAGE_LINK_CLASS,
  USAGE_PRIVACY_HREF,
} from "../usage/copy";
import { VariableText } from "../usage/VariableText";
import { settingsStyles as styles } from "./styles";
import { followFocus } from "../focus-landing";

function PrivacyList(props: {
  readonly title: Message;
  readonly items: readonly Message[];
  readonly icon: LucideIcon;
  readonly iconClass: string;
}): ReactElement {
  const { say } = usePhrasebook();
  const Icon = props.icon;
  return (
    <div className="flex min-w-0 flex-col gap-1.5 rounded-card border border-line bg-surface-2 px-3 py-2.5">
      <h3 className="m-0 flex items-center gap-1.5 text-xs leading-normal font-semibold text-ink">
        <Icon className={cn("size-4 flex-none", props.iconClass)} aria-hidden="true" />
        {say(props.title)}
      </h3>
      <ul className="m-0 flex list-disc flex-col gap-1 pl-4">
        {props.items.map((item) => (
          <li key={item.key} className="text-xs leading-normal text-ink-2">
            {say(item)}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function PrivacySection(): ReactElement {
  const { say } = usePhrasebook();
  const view = useEnduragentStore((state) => state.usage.view);
  const busy = useEnduragentStore((state) => state.usage.busy);
  const actions = useEnduragentStore((state) => state.usageActions);
  const freeCoachShown = useEnduragentStore(freeCoachOffered);
  const privacyFocusRequested = useEnduragentStore((state) => state.privacyFocusRequested);
  const consumePrivacyFocusRequest = useEnduragentStore(
    (state) => state.consumePrivacyFocusRequest,
  );
  const heading = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!privacyFocusRequested) return;
    consumePrivacyFocusRequest();
    heading.current?.scrollIntoView({ block: "start" });
    followFocus(heading.current);
  }, [consumePrivacyFocusRequest, privacyFocusRequested]);
  const lock = view?.lock ?? null;
  const checkInOffBy = view?.checkInOffBy ?? null;
  const sharing = view !== null && lock === null && view.sharing;
  const detail =
    lock !== null ? (
      <VariableText
        text={say(
          checkInOffBy === null
            ? privacyUsageManaged(lock.variable)
            : privacyUsageManagedNoCheckIn(lock.variable, checkInOffBy),
        )}
        variables={checkInOffBy === null ? [lock.variable] : [lock.variable, checkInOffBy]}
        mono
      />
    ) : sharing || view === null ? (
      say(PRIVACY_COPY.usageOn)
    ) : checkInOffBy === null ? (
      say(PRIVACY_COPY.usageOff)
    ) : (
      <VariableText
        text={say(privacyUsageOffNoCheckIn(checkInOffBy))}
        variables={[checkInOffBy]}
        mono
      />
    );
  return (
    <>
      <h2 id="settings-privacy" tabIndex={-1} ref={heading} className={styles.heading}>
        {say(PRIVACY_COPY.title)}
      </h2>
      <section
        className={styles.group}
        aria-label={say(PRIVACY_COPY.title)}
        data-settings-privacy=""
        data-state={lock !== null ? "managed" : sharing ? "on" : "off"}
      >
        <div className={cn(styles.row, "flex-col! items-stretch! gap-3!")}>
          <div className={styles.bareRow}>
            <div className={styles.label}>
              <span className={styles.rowTitle}>{say(PRIVACY_COPY.usageTitle)}</span>
              <span className={styles.rowDetail}>{detail}</span>
            </div>
            <SettingSwitch
              label={say(PRIVACY_COPY.usageTitle)}
              usage="settings.privacy.share-usage"
              checked={sharing}
              disabled={view === null || lock !== null || busy || actions === null}
              onChange={(checked) => actions?.setSharing(checked)}
            />
          </div>
          <div className="grid grid-cols-2 gap-3 max-[720px]:grid-cols-1">
            <PrivacyList
              title={PRIVACY_COPY.sentTitle}
              items={privacySentItems(freeCoachShown, checkInOffBy === null)}
              icon={Send}
              iconClass="text-brand"
            />
            <PrivacyList
              title={PRIVACY_COPY.neverTitle}
              items={privacyNeverItems(freeCoachShown)}
              icon={Ban}
              iconClass="text-ink-2"
            />
          </div>
          <p className="m-0 text-xs leading-normal text-ink-2">
            {say(PRIVACY_COPY.ip)} {say(PRIVACY_COPY.where)} {say(PRIVACY_COPY.bot)}{" "}
            <a
              data-usage="settings.privacy.learn-more"
              onClick={() =>
                recordUsage({
                  name: "external_link_opened",
                  properties: { target: "privacy-page" },
                })
              }
              className={USAGE_LINK_CLASS}
              href={USAGE_PRIVACY_HREF}
              target="_blank"
              rel="noopener noreferrer"
            >
              {say(PRIVACY_COPY.more)}
            </a>
          </p>
        </div>
        <PrivacyAccountRow />
      </section>
    </>
  );
}
