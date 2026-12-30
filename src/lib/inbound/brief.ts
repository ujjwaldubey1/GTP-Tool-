import { loadBrain } from "../brain/loader";
import type { InboundLead } from "../db";
import { findProducts } from "../drafting/text";
import { isPersonalEmailDomain } from "./routing";
import type { FiveLineBrief, InboundEnrichment, RoutingDecision } from "./types";

export const BRIEF_LABELS = ["Who:", "Company:", "Why now:", "Stack:", "Next:"] as const;

type BriefLead = Pick<InboundLead, "email" | "domain" | "receivedAt" | "enrichmentStatus" | "suppressionFlag">;
type BriefRouting = RoutingDecision & { calComUrl?: string | null; neverPitch?: string[] };

function oneLine(value: string, max = 240): string {
  const text = value.replace(/[\u0000-\u001f\u007f\u2028\u2029]+/g, " ").replace(/\s+/g, " ").trim();
  return text.length > max ? `${text.slice(0, max - 1).trimEnd()}…` : text;
}

/** Drops any evidence text that names a product this workspace must not pitch. */
function safe(value: string | null | undefined, banned: string[], max?: number): string | null {
  if (!value) return null;
  const text = oneLine(value, max);
  return text && findProducts(text, banned).length === 0 ? text : null;
}

function workspaceNeverPitch(explicit?: string[]): string[] {
  if (explicit?.length) return explicit;
  try {
    const brain = loadBrain();
    return [...brain.proof.coming_soon, ...brain.voice.never_pitch];
  } catch {
    return [];
  }
}

export function formatFiveLineBrief(lead: BriefLead, enrichment: InboundEnrichment | null, routing: BriefRouting): FiveLineBrief {
  const banned = workspaceNeverPitch(routing.neverPitch);
  const e = lead.suppressionFlag ? null : enrichment;

  const name = safe(e?.contact?.name, banned, 80);
  const role = safe(e?.contact?.role, banned, 80);
  const who = name ? `${name}${role ? `, ${role}` : ""} <${lead.email}>` : `${lead.email} (verify role manually)`;

  const companyName = safe(e?.companyName, banned, 100);
  const segment = safe(routing.segmentLabel ?? e?.segment, banned, 80) ?? "unsegmented";
  const personal = lead.enrichmentStatus === "skipped_personal_email" || isPersonalEmailDomain(lead.domain);
  const unknown = lead.suppressionFlag ? "Unknown — suppression review" : personal ? "Unknown — personal email" : "Unknown — lookup failed";
  const company = e && companyName ? `${companyName} (${e.domain}) · ${segment}` : unknown;

  const day = lead.receivedAt.slice(0, 10);
  const signalText = safe(e?.signal?.description, banned, 180);
  const fitText = safe(e?.fitSummary, banned, 180);
  let evidence = "no public signal found";
  const link = (url: string | null | undefined) => (url && url.length <= 300 && findProducts(url, banned).length === 0 ? url : null);
  if (e?.signal && signalText && e.signal.signalDate && link(e.signal.sourceUrl)) {
    evidence = `${e.signal.signalDate}: ${signalText} ${e.signal.sourceUrl}`;
  } else if (e && fitText && link(e.sourceUrl)) {
    evidence = `${e.sourceDate ? `${e.sourceDate}: ` : ""}${fitText} ${e.sourceUrl}`;
  }
  const whyNow = `Inbound request on ${day}; ${evidence}`;

  const items = (e?.stack ?? []).map((s) => safe(s, banned, 40)).filter((s): s is string => s !== null);
  const stack = items.length ? [...new Set(items)].slice(0, 8).join(", ") : "Unknown";

  const offer = safe(routing.offer, banned, 80);
  const owner = oneLine(routing.owner, 100);
  let next: string;
  if (routing.route === "fallback_human") {
    next = lead.suppressionFlag
      ? `${owner} to review the suppression match manually before any reply`
      : personal
        ? `${owner} to reply and ask for the company website`
        : `${owner} to research the company manually and reply`;
  } else {
    next = `${owner} to reply today${offer ? ` about ${offer}` : ""}`;
    const cal = link(routing.calComUrl);
    if (cal) next += ` and share ${cal}`;
  }

  const text = [`Who: ${who}`, `Company: ${company}`, `Why now: ${whyNow}`, `Stack: ${stack}`, `Next: ${next}`].join("\n");
  return { who, company, whyNow, stack, next, text };
}
