export type QrFeedbackStatus = "new" | "read" | "replied" | "closed";

/** Only explicit inbox actions are accepted: mark unread messages read, close open messages, or reopen closed messages as read. */
export function nextQrFeedbackStatus(current: string, requested: string): QrFeedbackStatus {
  if (!(["new", "read", "replied", "closed"] as string[]).includes(current)) {
    throw new Error("This parent message has an invalid status.");
  }
  if (requested === "read" && current === "new") return "read";
  if (requested === "closed" && current !== "closed") return "closed";
  if (requested === "read" && current === "closed") return "read";
  throw new Error("That status transition is not allowed. Refresh the inbox and try again.");
}
