export const SHARED_INBOXES = new Set([
  "info", "hello", "support", "admin", "contact", "sales", "security", "team", "hi", "noreply",
  "no-reply", "help", "office", "billing", "press", "careers", "jobs", "marketing", "enquiries", "inquiries",
]);

export function isSharedInbox(email: string): boolean {
  const local = email.trim().toLowerCase().split("@")[0].split("+")[0];
  return SHARED_INBOXES.has(local);
}
