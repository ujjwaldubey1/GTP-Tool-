import type { EmailVerificationStatus } from "./constants";

export type Contactability = "ELIGIBLE" | "HOLD" | "DROP_EMAIL" | "NOT_READY" | "BLOCKED";

export type ContactabilityResult = { status: Contactability; reason: string };

export type ContactablePerson = {
  email: string | null;
  emailVerificationStatus: EmailVerificationStatus;
  droppedEmail?: string | null;
};

/** Single source of truth for whether a person can be contacted. ELIGIBLE still needs human approval before any send. */
export function getContactability(person: ContactablePerson, suppressed = false): ContactabilityResult {
  if (suppressed) return { status: "BLOCKED", reason: "on suppression list" };
  if (!person.email) {
    return person.droppedEmail
      ? { status: "DROP_EMAIL", reason: "invalid email was dropped" }
      : { status: "NOT_READY", reason: "no email" };
  }
  switch (person.emailVerificationStatus) {
    case "valid":
      return { status: "ELIGIBLE", reason: "email verified valid" };
    case "catch_all":
      return { status: "HOLD", reason: "catch_all email" };
    case "invalid":
      return { status: "DROP_EMAIL", reason: "invalid email" };
    case "unknown":
      return { status: "HOLD", reason: "email verification unknown" };
    case "unchecked":
      return { status: "NOT_READY", reason: "email not verified" };
    default:
      return { status: "HOLD", reason: "unrecognized verification status" };
  }
}

export type ContactDecision = {
  decision: "ELIGIBLE" | "HOLD" | "BLOCKED";
  reason: string;
};

/** Queue-oriented view of getContactability used by outreach opportunities. */
export function evaluateContactability(person: ContactablePerson, suppressed: boolean): ContactDecision {
  const { status, reason } = getContactability(person, suppressed);
  if (status === "ELIGIBLE" || status === "BLOCKED") return { decision: status, reason };
  if (status === "DROP_EMAIL" && person.email) return { decision: "BLOCKED", reason };
  return { decision: "HOLD", reason };
}
