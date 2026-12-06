export type FeedbackStatus = "new" | "read" | "replied" | "closed";
export type FeedbackTargetStatus = "read" | "closed";
export type FeedbackQueueState = "pending" | "conflict";

export type FeedbackStatusOperation = {
  operationId: string;
  feedbackId: string;
  baseStatus: FeedbackStatus;
  targetStatus: FeedbackTargetStatus;
  createdAt: string;
  state: FeedbackQueueState;
  lastError?: string;
};

const STATUSES = new Set<FeedbackStatus>(["new", "read", "replied", "closed"]);
const TARGETS = new Set<FeedbackTargetStatus>(["read", "closed"]);

export function normalizeFeedbackStatusQueue(value: unknown): FeedbackStatusOperation[] {
  if (!Array.isArray(value)) return [];
  return value.flatMap((item): FeedbackStatusOperation[] => {
    if (!item || typeof item !== "object") return [];
    const operation = item as Partial<FeedbackStatusOperation>;
    const valid = typeof operation.operationId === "string" && operation.operationId.length <= 300
      && typeof operation.feedbackId === "string" && operation.feedbackId.length > 0 && operation.feedbackId.length <= 160
      && STATUSES.has(operation.baseStatus as FeedbackStatus)
      && TARGETS.has(operation.targetStatus as FeedbackTargetStatus)
      && typeof operation.createdAt === "string" && Number.isFinite(Date.parse(operation.createdAt))
      && (operation.state === "pending" || operation.state === "conflict");
    if (!valid) return [];
    return [{
      operationId: operation.operationId!,
      feedbackId: operation.feedbackId!,
      baseStatus: operation.baseStatus!,
      targetStatus: operation.targetStatus!,
      createdAt: operation.createdAt!,
      state: operation.state!,
      ...(typeof operation.lastError === "string" ? { lastError: operation.lastError.slice(0, 240) } : {}),
    }];
  });
}

function canTransition(baseStatus: FeedbackStatus, targetStatus: FeedbackTargetStatus): boolean {
  return (baseStatus === "new" && (targetStatus === "read" || targetStatus === "closed"))
    || (baseStatus === "read" && targetStatus === "closed")
    || (baseStatus === "replied" && targetStatus === "closed")
    || (baseStatus === "closed" && targetStatus === "read");
}

export function upsertFeedbackStatusOperation(
  queue: FeedbackStatusOperation[],
  input: { feedbackId: string; baseStatus: FeedbackStatus; targetStatus: FeedbackTargetStatus; createdAt: string },
): FeedbackStatusOperation[] {
  const prior = queue.find((operation) => operation.feedbackId === input.feedbackId);
  if (prior?.state === "conflict") throw new Error("This feedback update has a conflict and needs a live refresh before another change.");
  const operation: FeedbackStatusOperation = {
    operationId: prior?.operationId ?? `${input.feedbackId}:${input.createdAt}`,
    feedbackId: input.feedbackId,
    baseStatus: prior?.baseStatus ?? input.baseStatus,
    targetStatus: input.targetStatus,
    createdAt: prior?.createdAt ?? input.createdAt,
    state: "pending",
  };
  if (operation.baseStatus === operation.targetStatus) return queue.filter((item) => item.feedbackId !== input.feedbackId);
  if (!canTransition(operation.baseStatus, operation.targetStatus)) {
    throw new Error("This queued status change is not valid from the message’s original server status. Reconnect and refresh before changing it again.");
  }
  return [...queue.filter((item) => item.feedbackId !== input.feedbackId), operation];
}

/** Replay only when the server still has the exact base value; success already reflected remotely is an idempotent acknowledgement. */
export function feedbackStatusReplayDecision(
  currentStatus: string | undefined,
  operation: FeedbackStatusOperation,
): "acknowledge" | "apply" | "conflict" {
  if (currentStatus === operation.targetStatus) return "acknowledge";
  if (currentStatus === operation.baseStatus) return "apply";
  return "conflict";
}

export function markFeedbackOperationConflict(
  operation: FeedbackStatusOperation,
  reason: string,
): FeedbackStatusOperation {
  return { ...operation, state: "conflict", lastError: reason.slice(0, 240) };
}
