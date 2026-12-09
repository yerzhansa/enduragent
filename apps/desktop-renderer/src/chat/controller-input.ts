import type {
  AttachmentAdmissionReadModel,
  ChatQueueSnapshot,
  ListPlansResult,
  SubmitFeedbackResult,
} from "@enduragent/coach-contract";
import type { DesktopCoachClientProvider } from "../coach-client";
import type { PlanChangeSurfaceState } from "../state/chat-slice";
import type { ChatView } from "./controller-helpers";
import type { ConversationMigrationPort, TimelinePageReader } from "./hydration";

export interface ChatControllerInput {
  readonly clients: DesktopCoachClientProvider;
  readonly view: ChatView;
  readonly now?: () => number;
  readonly refreshTrainingContext: () => Promise<void>;
  readonly refreshSpend: () => Promise<void>;
  readonly refreshPlan?: () => Promise<void>;
  readonly readPlanLibrary?: () => ListPlansResult | null;
  readonly readPlanChange?: () => PlanChangeSurfaceState;
  readonly publishPlanChange?: (next: PlanChangeSurfaceState) => void;
  readonly refreshPlanLibrary?: () => Promise<void>;
  readonly openChat?: () => void;
  readonly readTimelinePage?: TimelinePageReader;
  readonly migration?: ConversationMigrationPort;
  readonly canType?: () => boolean;
  readonly canDrain?: () => boolean;
  readonly initialQueueSnapshot?: ChatQueueSnapshot;
  readonly nativeAttachments?: {
    readonly choose: () => Promise<readonly AttachmentAdmissionReadModel[]>;
    readonly paste: () => Promise<readonly AttachmentAdmissionReadModel[]>;
  };
  readonly submitAthleteFeedback?: (text: string) => Promise<SubmitFeedbackResult>;
}
