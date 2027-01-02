import type { Brain } from "../brain/loader";
import { SEQUENCE_LIMITS } from "../domain/constants";
import { countWords, findBannedPhrases, findProducts, splitSentences } from "../drafting/text";
import type { ResearchBrief } from "../drafting/types";
import { getWorkspaceVoiceSettings } from "../drafting/voice-learning";
import type { Repository } from "../db";
import { getActiveWorkspaceId } from "../workspace/context";

export type FollowUpDraft = { delayDays: number; subject: string; body: string };
export type FollowUpCheck = { ok: true } | { ok: false; detail: string };

const GUILT_PHRASES = ["just bumping this", "just bumping", "bumping this", "circling back", "did you see this", "any update on this", "following up again"];

function pitchTerms(brain: Brain, repo?: Repository): string[] {
  const workspace = repo?.getWorkspace(getActiveWorkspaceId());
  return [...new Set([...brain.proof.coming_soon, ...brain.voice.never_pitch, ...(workspace?.doNotPitch ?? [])])];
}

function banned(brain: Brain, repo?: Repository): string[] {
  const extra = repo ? getWorkspaceVoiceSettings(getActiveWorkspaceId(), { repo }).extraBannedPhrases : [];
  return [...new Set([...brain.voice.banned_phrases, ...extra, ...GUILT_PHRASES])];
}

export function replySubject(subject: string): string {
  const trimmed = subject.trim();
  return /^re:\s/i.test(trimmed) ? trimmed.replace(/^re:\s/i, "Re: ") : `Re: ${trimmed}`;
}

/** Short, compliant Touch 2 and Touch 3 copy. The operator still has to approve both. */
export function generateFollowUpDrafts(
  initial: { subject: string },
  brief: ResearchBrief,
  brain: Brain,
  repo?: Repository,
): [FollowUpDraft, FollowUpDraft] {
  const company = brief.company.name;
  const touch2: FollowUpDraft = {
    delayDays: SEQUENCE_LIMITS.touch2DelayDays,
    subject: replySubject(initial.subject),
    body: `The note on ${company} is still relevant if a short look would help. Worth a reply?`,
  };
  const touch3: FollowUpDraft = {
    delayDays: SEQUENCE_LIMITS.touch3DelayDays,
    subject: replySubject(initial.subject),
    body: `Closing this out. If timing is better later, reply and I will pick it up.`,
  };
  for (const draft of [touch2, touch3]) {
    const check = validateFollowUp(draft, draft === touch2 ? 2 : 3, brain, repo);
    if (!check.ok) throw new Error(check.detail);
  }
  return [touch2, touch3];
}

export function validateFollowUp(draft: { subject: string; body: string }, stepNumber: 2 | 3, brain: Brain, repo?: Repository): FollowUpCheck {
  const subject = draft.subject.trim();
  const body = draft.body.trim();
  if (!subject || !body) return { ok: false, detail: "follow-up subject and body are required" };
  if (!/^re:\s/i.test(subject)) return { ok: false, detail: "follow-up subject must start with Re:" };
  const settings = repo ? getWorkspaceVoiceSettings(getActiveWorkspaceId(), { repo }) : null;
  if (settings?.noExclamationMarks && (subject.includes("!") || body.includes("!"))) {
    return { ok: false, detail: "follow-up cannot contain exclamation marks" };
  }
  const maxWords = stepNumber === 2 ? SEQUENCE_LIMITS.touch2MaxWords : SEQUENCE_LIMITS.touch3MaxWords;
  const words = countWords(body);
  if (words > maxWords) return { ok: false, detail: `follow-up is ${words} words; Touch ${stepNumber} allows ${maxWords}` };
  const sentences = splitSentences(body).length;
  if (sentences < 1 || sentences > SEQUENCE_LIMITS.followUpMaxSentences) {
    return { ok: false, detail: `follow-up must be 1–2 sentences` };
  }
  const text = `${subject}\n${body}`;
  const hits = findBannedPhrases(text, banned(brain, repo));
  if (hits.length) return { ok: false, detail: `banned phrase: ${hits[0]}` };
  const pitched = findProducts(text, pitchTerms(brain, repo));
  if (pitched.length) return { ok: false, detail: `do_not_pitch: ${pitched[0]}` };
  return { ok: true };
}
